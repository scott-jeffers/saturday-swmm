from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from app.models.schemas import ProjectInfo
from app.services.blank_inp import render_blank_inp
from app.services.fs_utils import atomic_write_text

DEFAULT_PROJECT_CRS = "EPSG:25832"
from app.services import project_manifest

# Settings live in the project manifest (saturday-swmm-project.json); see project_manifest.py.
SETTINGS_NAME = project_manifest.MANIFEST
# Saved graphs (Graphs tab): kept in the project folder so they travel with it.
GRAPHS_NAME = "graphs.json"
# Saved profiles (Profile view): start, end and via nodes of each route.
PROFILES_NAME = "profiles.json"
# "auto": EPA SWMM 5.2 (the reference engine) for 1D models; OpenSWMM 6 only
# when the model needs its 2D surface. OpenSWMM 6 is still pre-release.
DEFAULT_SIMULATION_ENGINE = "auto"
VALID_SIMULATION_ENGINES = frozenset({"auto", "openswmm", "pyswmm", "flow_accum"})


def _normalize_epsg(crs: str) -> str:
    s = str(crs).strip()
    if not s:
        raise HTTPException(status_code=400, detail="CRS is required")
    if s.isdigit():
        return f"EPSG:{s}"
    if s.upper().startswith("EPSG:"):
        return f"EPSG:{s.split(':', 1)[1].strip()}"
    return s


def resolve_proj4(crs: str) -> str:
    """Return a proj4 string for the CRS (for the browser proj4.js registry)."""
    try:
        from pyproj import CRS
    except ImportError as exc:
        raise HTTPException(
            status_code=500, detail="pyproj is required for CRS support"
        ) from exc
    try:
        c = CRS.from_user_input(crs)
        proj4 = c.to_proj4()
        if not proj4:
            raise ValueError("empty proj4")
        return proj4
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail=f"Unrecognized CRS '{crs}': {exc}"
        ) from exc


class ProjectService:
    """In-memory active project for the single-user local MVP."""

    def __init__(self) -> None:
        self._root: Optional[Path] = None
        self._inp_path: Optional[Path] = None
        # Optional allowlist root; if unset, any absolute existing folder is OK.
        root_env = os.environ.get("PROJECTS_ROOT", "").strip()
        self._projects_root: Optional[Path] = (
            Path(root_env).resolve() if root_env else None
        )

    def _validate_folder(self, path: Path, *, must_exist: bool = True) -> Path:
        try:
            resolved = path.resolve()
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid path: {exc}") from exc

        if not resolved.is_absolute():
            raise HTTPException(status_code=400, detail="Path must be absolute")
        if must_exist:
            if not resolved.exists():
                raise HTTPException(status_code=404, detail=f"Folder not found: {resolved}")
            if not resolved.is_dir():
                raise HTTPException(status_code=400, detail="Path must be a directory")

        if self._projects_root is not None:
            try:
                resolved.relative_to(self._projects_root)
            except ValueError as exc:
                raise HTTPException(
                    status_code=403,
                    detail=f"Path must be under PROJECTS_ROOT ({self._projects_root})",
                ) from exc

        return resolved

    @staticmethod
    def _find_inp(folder: Path, preferred: Optional[str] = None) -> Path:
        if preferred:
            candidate = folder / preferred
            if candidate.is_file() and candidate.suffix.lower() == ".inp":
                return candidate
            raise HTTPException(
                status_code=404, detail=f"INP file not found: {candidate}"
            )

        # Hidden .inp files are the app's own run copies (.<model>.run.inp), never the model.
        inps = sorted(p for p in folder.glob("*.inp") if not p.name.startswith("."))
        if not inps:
            raise HTTPException(
                status_code=400, detail=f"No .inp file found in {folder}"
            )
        if len(inps) > 1:
            named = folder / f"{folder.name}.inp"
            if named in inps:
                return named
        return inps[0]

    def _settings_path(self) -> Path:
        return self.require_root() / SETTINGS_NAME

    def _read_settings(self) -> dict[str, Any]:
        return project_manifest.read(self.require_root())

    def _write_settings(self, data: dict[str, Any]) -> None:
        project_manifest.write(self.require_root(), data)

    def get_graphs(self) -> list[Any]:
        """The project's saved graphs (a list of graph definitions; the frontend owns their shape)."""
        path = self.require_root() / GRAPHS_NAME
        if not path.is_file():
            return []
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return []
        graphs = data.get("graphs") if isinstance(data, dict) else None
        return [g for g in graphs if isinstance(g, dict)] if isinstance(graphs, list) else []

    def set_graphs(self, graphs: list[Any]) -> list[Any]:
        path = self.require_root() / GRAPHS_NAME
        keep = [g for g in graphs if isinstance(g, dict)]
        if not keep and not path.is_file():
            return []
        atomic_write_text(path, json.dumps({"version": 1, "graphs": keep}, indent=1) + "\n")
        return keep

    def get_profiles(self) -> list[Any]:
        """The project's saved profiles (name, start, end, via); kept in profiles.json."""
        path = self.require_root() / PROFILES_NAME
        if not path.is_file():
            return []
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return []
        items = data.get("profiles") if isinstance(data, dict) else None
        return [p for p in items if isinstance(p, dict)] if isinstance(items, list) else []

    def set_profiles(self, profiles: list[Any]) -> list[Any]:
        path = self.require_root() / PROFILES_NAME
        keep = [p for p in profiles if isinstance(p, dict)]
        if not keep and not path.is_file():
            return []
        atomic_write_text(path, json.dumps({"version": 1, "profiles": keep}, indent=1) + "\n")
        return keep

    def get_crs(self) -> str:
        """Active project CRS, falling back to GIS manifest then default."""
        if self._root is None:
            return DEFAULT_PROJECT_CRS
        settings = self._read_settings()
        crs = settings.get("crs")
        if isinstance(crs, str) and crs.strip():
            return _normalize_epsg(crs)
        oswp = self._oswp_crs()
        if oswp:
            return oswp
        try:
            man_path = self._root / "gis" / "layers.json"
            if man_path.is_file():
                man = json.loads(man_path.read_text(encoding="utf-8"))
                pc = man.get("project_crs")
                if isinstance(pc, str) and pc.strip():
                    return _normalize_epsg(pc)
        except Exception:
            pass
        return DEFAULT_PROJECT_CRS

    def _oswp_crs(self) -> Optional[str]:
        """The CRS SWMMVis saved in the base model's .oswp sidecar, if any."""
        try:
            from app.services import oswp_sidecar

            return oswp_sidecar.read_crs(self.base_inp())
        except Exception:
            return None

    _crs_area_cache: dict[str, Optional[list[float]]] = {}

    def get_crs_area(self, code: Optional[str]) -> Optional[list[float]]:
        """The CRS's area of use, so an empty model opens over the right
        part of the world instead of at coordinate (0, 0) (for UTM 32N, the
        Gulf of Guinea)."""
        if not code:
            return None
        if code in self._crs_area_cache:
            return self._crs_area_cache[code]
        area = None
        try:
            from pyproj import CRS

            a = CRS.from_user_input(code).area_of_use
            if a is not None:
                area = [float(a.west), float(a.south), float(a.east), float(a.north)]
        except Exception:
            area = None
        self._crs_area_cache[code] = area
        return area

    def get_crs_proj4(self) -> Optional[str]:
        if self._root is None:
            return None
        settings = self._read_settings()
        cached = settings.get("crs_proj4")
        if isinstance(cached, str) and cached.strip():
            return cached
        try:
            return resolve_proj4(self.get_crs())
        except Exception:
            return None

    def set_crs(self, crs: str) -> ProjectInfo:
        code = _normalize_epsg(crs)
        proj4 = resolve_proj4(code)
        settings = self._read_settings()
        settings["crs"] = code
        settings["crs_proj4"] = proj4
        settings["crs_source"] = "user"
        self._write_settings(settings)
        try:  # and in the SWMMVis sidecar, so the model opens there in the same place
            from app.services import oswp_sidecar

            oswp_sidecar.write_crs(self.base_inp(), code)
        except Exception:
            pass
        try:
            from app.services.gis_service import gis_service

            gis_service.set_project_crs(code)
        except Exception:
            pass
        return self.current()

    def get_simulation_engine_choice(self) -> str:
        if self._root is None:
            return DEFAULT_SIMULATION_ENGINE
        settings = self._read_settings()
        eng = settings.get("simulation_engine")
        if isinstance(eng, str) and eng.strip().lower() in VALID_SIMULATION_ENGINES:
            return eng.strip().lower()
        return DEFAULT_SIMULATION_ENGINE

    def resolve_simulation_engine(self) -> tuple[str, str]:
        """(engine that will run, one-line reason)."""
        choice = self.get_simulation_engine_choice()
        if choice != "auto":
            return choice, "Chosen in Settings"
        has_mesh = False
        if self._inp_path is not None and self._inp_path.is_file():
            try:
                from app.services.twod_mesh_service import twod_mesh_service

                has_mesh = twod_mesh_service.has_2d_mesh(self._inp_path)
            except Exception:
                has_mesh = False
        if has_mesh:
            return "openswmm", "it has a 2D mesh, which only OpenSWMM 6 runs"
        if self._inp_path is not None and self._has_node_lids(self._inp_path):
            return "openswmm", "it has storage-node LIDs, which only OpenSWMM 6 runs"
        return "pyswmm", "it is a 1D model, so the reference engine runs it"

    @staticmethod
    def _has_node_lids(inp_path: Path) -> bool:
        """True if the model uses OpenSWMM storage-node LIDs ([LID_NODES] with rows)."""
        try:
            from app.services.inp_model_service import _is_comment, inp_model_service

            model = inp_model_service.load(inp_path)
        except Exception:
            return False
        return any(not _is_comment(raw) and raw.strip() for _, raw in model.sections.get("LID_NODES", []))

    def get_simulation_engine(self) -> str:
        return self.resolve_simulation_engine()[0]

    def set_simulation_engine(self, engine: str) -> ProjectInfo:
        eng = str(engine).strip().lower()
        if eng not in VALID_SIMULATION_ENGINES:
            raise HTTPException(
                status_code=400,
                detail=f"simulation_engine must be one of {sorted(VALID_SIMULATION_ENGINES)}",
            )
        settings = self._read_settings()
        settings["simulation_engine"] = eng
        self._write_settings(settings)
        return self.current()

    def _ensure_crs_settings(self) -> None:
        """Persist resolved CRS/proj4 when opening a project."""
        try:
            settings = self._read_settings()
            had_crs = isinstance(settings.get("crs"), str) and bool(settings["crs"].strip())
            code = self.get_crs()
            changed = False
            if settings.get("crs") != code or not settings.get("crs_proj4"):
                settings["crs"] = code
                settings["crs_proj4"] = resolve_proj4(code)
                changed = True
            if "crs_source" not in settings:
                # Older projects that already stored a CRS count as chosen.
                gis_has = (self.require_root() / "gis" / "layers.json").is_file()
                settings["crs_source"] = "user" if had_crs or gis_has or self._oswp_crs() else "default"
                changed = True
            if changed:
                self._write_settings(settings)
        except Exception:
            pass

    def crs_confirmed(self) -> bool:
        if self._root is None:
            return False
        return self._read_settings().get("crs_source", "user") != "default"

    def open_project(self, path: str, inp_name: Optional[str] = None) -> ProjectInfo:
        folder = self._validate_folder(Path(path))
        inp = self._find_inp(folder, inp_name)
        if self._root is not None and folder != self._root:
            try:
                from app.api.runs import running_engine
            except Exception:  # the in-browser backend has no run service
                def running_engine() -> Any:  # type: ignore[misc]
                    return None

            busy = running_engine()
            if busy:
                raise HTTPException(
                    status_code=409,
                    detail=f"A {busy} simulation is running on the current project. "
                    "Cancel it or wait for it to finish before switching projects.",
                )
        if self._root is not None and folder != self._root and self._inp_path is not None:
            # Leaving a project ends its editing session: its undo history must
            # never be replayed onto a file opened later from the same path.
            from app.services.edit_history import edit_history

            edit_history.forget_project(self._root)
        self._root = folder
        self._inp_path = inp
        self._base_inp_path = inp
        self._ensure_crs_settings()
        self._restore_active_scenario()
        info = self.current()
        try:
            from app.services.run_service import run_service

            run_service.note_project_outputs(
                inp_path=str(self._inp_path),
                rpt_path=info.rpt_path,
                out_path=info.out_path,
            )
        except Exception:
            pass
        return info

    def create_project(
        self,
        path: str,
        name: Optional[str] = None,
        *,
        flow_units: str = "CFS",
        infiltration: str = "HORTON",
        routing: str = "DYNWAVE",
        start_date: Optional[str] = None,
        crs: Optional[str] = None,
    ) -> ProjectInfo:
        folder = Path(path)
        if not folder.exists():
            try:
                folder.mkdir(parents=True, exist_ok=True)
            except OSError as exc:
                raise HTTPException(
                    status_code=400, detail=f"Could not create folder: {exc}"
                ) from exc
        folder = self._validate_folder(folder)

        existing = list(folder.glob("*.inp"))
        if existing:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Folder already contains an .inp file ({existing[0].name}). "
                    "Use Open project instead."
                ),
            )

        inp_name = (name or f"{folder.name}.inp").strip()
        if not inp_name.lower().endswith(".inp"):
            inp_name = f"{inp_name}.inp"
        inp_name = Path(inp_name).name
        if not inp_name or inp_name in (".", ".."):
            raise HTTPException(status_code=400, detail="Invalid INP file name")

        inp_path = folder / inp_name
        title = Path(inp_name).stem.replace("_", " ")
        text = render_blank_inp(title, flow_units, infiltration, routing, start_date)
        try:
            atomic_write_text(inp_path, text)
        except OSError as exc:
            raise HTTPException(
                status_code=500, detail=f"Could not write INP: {exc}"
            ) from exc

        from app.services.inp_model_service import inp_model_service

        inp_model_service.invalidate()
        info = self.open_project(str(folder), inp_name=inp_name)
        return self.set_crs(crs) if crs else info

    def current(self) -> ProjectInfo:
        if self._root is None or self._inp_path is None:
            raise HTTPException(status_code=404, detail="No project is open")
        files = sorted(
            p.name
            for p in self._root.iterdir()
            if p.is_file() and not p.name.startswith(".")
        )
        out = self.out_path()
        rpt = self.rpt_path()
        storm_id = self.active_storm_id()
        try:
            from app.services.storm_service import storm_service

            storm_name = storm_service.get(storm_id)["name"]
            stale = storm_service.cell_stale(self._inp_path, storm_id)
        except Exception:
            storm_name, stale = "Model rainfall", False

        has_2d_mesh = False
        has_2d_results = False
        twod_path: Optional[str] = None
        try:
            from app.services.twod_mesh_service import twod_mesh_service

            info = twod_mesh_service.info(self._inp_path, self.results_inp())
            has_2d_mesh = bool(info["has_mesh"])
            has_2d_results = bool(info["has_results"])
            twod_path = info.get("twod_path")
        except Exception:
            pass

        crs = self.get_crs()
        engine_now, engine_why = self.resolve_simulation_engine()
        has_flow_accum = False
        try:
            from app.services.flow_accum_service import has_flow_accum_results

            has_flow_accum = has_flow_accum_results(self._root)
        except Exception:
            pass

        return ProjectInfo(
            path=str(self._root),
            inp_name=self._inp_path.name,
            inp_path=str(self._inp_path),
            scenario_id=self.active_scenario_id(),
            flow_units=self._option("FLOW_UNITS"),
            infiltration=self._option("INFILTRATION"),
            scenario_name=self._scenario_name(),
            files=files,
            out_path=str(out) if out.is_file() else None,
            rpt_path=str(rpt) if rpt.is_file() else None,
            has_out=out.is_file(),
            has_rpt=rpt.is_file(),
            has_2d_mesh=has_2d_mesh,
            has_2d_results=has_2d_results,
            twod_path=twod_path,
            crs=crs,
            crs_confirmed=self.crs_confirmed(),
            crs_proj4=self.get_crs_proj4(),
            crs_area=self.get_crs_area(crs),
            simulation_engine=engine_now,  # type: ignore[arg-type]
            simulation_engine_choice=self.get_simulation_engine_choice(),  # type: ignore[arg-type]
            simulation_engine_reason=engine_why,
            has_flow_accum_results=has_flow_accum,
            results_stale=stale,
            storm_id=storm_id,
            storm_name=storm_name,
        )

    # ---------------------------------------------------------- scenarios
    def base_inp(self) -> Path:
        base = getattr(self, "_base_inp_path", None) or self._inp_path
        if base is None:
            raise HTTPException(status_code=404, detail="No project is open")
        return base

    def _option(self, key: str) -> Optional[str]:
        try:
            from app.services.inp_model_service import _is_comment, _tokenize, inp_model_service

            model = inp_model_service.load(self.require_inp())
            for _, raw in model.sections.get("OPTIONS", []):
                if not _is_comment(raw):
                    t = _tokenize(raw)
                    if len(t) > 1 and t[0].upper() == key:
                        return t[1].upper()
        except Exception:
            return None
        return None

    def _scenario_name(self) -> str:
        sid = self.active_scenario_id()
        try:
            from app.services.scenario_service import scenario_service

            for sc in scenario_service.list()["scenarios"]:
                if sc["id"] == sid:
                    return sc["name"]
        except Exception:
            pass
        return "Base" if sid == "base" else sid

    def active_scenario_id(self) -> str:
        if self._root is None:
            return "base"
        sid = self._read_settings().get("active_scenario")
        return sid if isinstance(sid, str) and sid else "base"

    def _restore_active_scenario(self) -> None:
        sid = self.active_scenario_id()
        if sid == "base":
            return
        try:
            from app.services.scenario_service import scenario_service

            inp = scenario_service.inp_path(sid)
            if inp.is_file():
                self._inp_path = inp
                return
        except HTTPException:
            pass
        settings = self._read_settings()
        settings["active_scenario"] = "base"
        self._write_settings(settings)

    def set_active_scenario(self, sid: str) -> ProjectInfo:
        try:
            from app.api.runs import running_engine
        except Exception:  # the in-browser backend has no run service; SWMM runs elsewhere there
            def running_engine() -> Any:  # type: ignore[misc]
                return None
        from app.services.inp_model_service import inp_model_service
        from app.services.scenario_service import scenario_service

        if running_engine():
            raise HTTPException(status_code=409, detail="Wait for the simulation to finish before switching scenarios.")
        inp = self.base_inp() if sid == "base" else scenario_service.inp_path(sid)
        if not inp.is_file():
            raise HTTPException(status_code=404, detail="That scenario's .inp file is missing.")
        settings = self._read_settings()
        settings["active_scenario"] = sid
        self._write_settings(settings)
        self._inp_path = inp
        inp_model_service.invalidate()
        for mod, name in (("app.services.output_service", "output_service"), ("app.services.twod_output_service", "twod_output_service")):
            try:
                getattr(__import__(mod, fromlist=[name]), name).invalidate()
            except Exception:
                pass
        try:
            from app.services.run_service import run_service

            info = self.current()
            run_service.note_project_outputs(inp_path=str(inp), rpt_path=info.rpt_path, out_path=info.out_path)
        except Exception:
            pass
        return self.current()

    def require_inp(self) -> Path:
        if self._inp_path is None or not self._inp_path.is_file():
            raise HTTPException(status_code=404, detail="No project is open")
        return self._inp_path

    def require_root(self) -> Path:
        if self._root is None:
            raise HTTPException(status_code=404, detail="No project is open")
        return self._root

    def read_inp(self) -> str:
        return self.require_inp().read_text(encoding="utf-8", errors="replace")

    def write_inp(self, text: str) -> None:
        atomic_write_text(self.require_inp(), text)

    def write_project_file(self, filename: str, content: str) -> ProjectInfo:
        """Write a text file into the open project folder (basename only)."""
        root = self.require_root()
        target = self._safe_project_file(root, filename)
        try:
            atomic_write_text(target, content)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Could not write file: {exc}") from exc
        return self.current()

    def read_project_file(self, filename: str, *, max_chars: int = 200_000) -> dict[str, Any]:
        root = self.require_root()
        target = self._safe_project_file(root, filename, must_exist=True)
        try:
            text = target.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Could not read file: {exc}") from exc
        truncated = len(text) > max_chars
        if truncated:
            text = text[:max_chars]
        return {
            "filename": target.name,
            "content": text,
            "truncated": truncated,
            "size_bytes": target.stat().st_size,
        }

    def delete_project_file(self, filename: str) -> ProjectInfo:
        root = self.require_root()
        target = self._safe_project_file(root, filename, must_exist=True)
        try:
            target.unlink()
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Could not delete file: {exc}") from exc
        return self.current()

    def list_dat_files(self) -> list[dict[str, Any]]:
        root = self.require_root()
        files: list[dict[str, Any]] = []
        for p in sorted(root.glob("*.dat")):
            if not p.is_file():
                continue
            files.append(
                {
                    "filename": p.name,
                    "size_bytes": p.stat().st_size,
                }
            )
        return files

    def rain_file_span(self, filename: str) -> dict[str, Any]:
        """Parse first/last timestamps from a SWMM rain FILE (.dat)."""
        import re

        root = self.require_root()
        target = self._safe_project_file(root, filename, must_exist=True)
        try:
            text = target.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Could not read file: {exc}") from exc

        # Station Year Month Day Hour Minute Value
        pat_sta = re.compile(
            r"^\s*\S+\s+(\d{4})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+([+-]?\d"
            r"+(?:\.\d+)?)\s*$"
        )
        # MM/DD/YYYY HH:MM[.SS] Value
        pat_dt = re.compile(
            r"^\s*(\d{1,2})/(\d{1,2})/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s+([+-]?\d+(?:\.\d+)?)\s*$"
        )

        first: tuple[int, int, int, int, int, int] | None = None
        last: tuple[int, int, int, int, int, int] | None = None
        records = 0
        for raw in text.splitlines():
            line = raw.strip()
            if not line or line.startswith(";"):
                continue
            m = pat_sta.match(line)
            if m:
                y, mo, d, h, mi = (int(m.group(i)) for i in range(1, 6))
                sec = 0
            else:
                m = pat_dt.match(line)
                if not m:
                    continue
                mo, d, y, h, mi = (int(m.group(i)) for i in range(1, 6))
                sec = int(m.group(6) or 0)
            stamp = (y, mo, d, h, mi, sec)
            if first is None:
                first = stamp
            last = stamp
            records += 1

        def fmt(stamp: tuple[int, int, int, int, int, int] | None) -> tuple[str | None, str | None]:
            if stamp is None:
                return None, None
            y, mo, d, h, mi, sec = stamp
            return (
                f"{mo:02d}/{d:02d}/{y:04d}",
                f"{h:02d}:{mi:02d}:{sec:02d}",
            )

        sd, st = fmt(first)
        ed, et = fmt(last)
        return {
            "filename": target.name,
            "start_date": sd,
            "start_time": st,
            "end_date": ed,
            "end_time": et,
            "start": f"{sd} {st}" if sd and st else None,
            "end": f"{ed} {et}" if ed and et else None,
            "records": records,
        }

    @staticmethod
    def _safe_project_file(
        root: Path, filename: str, *, must_exist: bool = False
    ) -> Path:
        name = Path(filename).name.strip()
        if (
            not name
            or name in (".", "..")
            or "/" in filename
            or "\\" in filename
            or ".." in name
        ):
            raise HTTPException(status_code=400, detail="Invalid filename")
        target = (root / name).resolve()
        try:
            target.relative_to(root.resolve())
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail="Path escapes project folder"
            ) from exc
        if must_exist and not target.is_file():
            raise HTTPException(status_code=404, detail=f"File not found: {name}")
        return target

    # ---------------------------------------------------------- storms
    def active_storm_id(self) -> str:
        if self._root is None:
            return "model"
        sid = self._read_settings().get("active_storm")
        if not isinstance(sid, str) or not sid:
            return "model"
        try:
            from app.services.storm_service import storm_service

            return sid if storm_service.exists(sid) else "model"
        except Exception:
            return "model"

    def set_active_storm(self, sid: str) -> ProjectInfo:
        try:
            from app.api.runs import running_engine
        except Exception:  # the in-browser backend has no run service
            def running_engine() -> Any:  # type: ignore[misc]
                return None
        from app.services.storm_service import storm_service

        if running_engine():
            raise HTTPException(status_code=409, detail="Wait for the simulation to finish before switching storms.")
        if not storm_service.exists(sid):
            raise HTTPException(status_code=404, detail=f"Storm not found: {sid}")
        settings = self._read_settings()
        settings["active_storm"] = sid
        self._write_settings(settings)
        for mod, name in (("app.services.output_service", "output_service"), ("app.services.twod_output_service", "twod_output_service")):
            try:
                getattr(__import__(mod, fromlist=[name]), name).invalidate()
            except Exception:
                pass
        return self.current()

    def _cell(self) -> tuple[Path, Path, Path]:
        from app.services.storm_service import storm_service

        return storm_service.cell_paths(self.require_inp(), self.active_storm_id())

    def results_inp(self) -> Path:
        """The input behind the current results: the model, or its run copy under the active storm."""
        return self._cell()[0]

    def run_inp(self) -> Path:
        """Write (if needed) and return the input to simulate for the active scenario and storm."""
        from app.services.storm_service import storm_service

        return storm_service.prepare_cell(self.require_inp(), self.active_storm_id())

    def rpt_path(self) -> Path:
        return self._cell()[2]

    def out_path(self) -> Path:
        return self._cell()[1]

    def twod_h5_path(self) -> Optional[Path]:
        """2D HDF5 results of the active scenario and storm, from [2D_OPTIONS] OUTPUT_FILE, or None."""
        from app.services.twod_mesh_service import twod_mesh_service

        return twod_mesh_service.resolve_h5_path(self.require_inp(), self.results_inp())


project_service = ProjectService()
