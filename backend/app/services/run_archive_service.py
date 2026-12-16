"""Keep every completed run so runs can be compared.

When a run started in this session completes, its ``.out`` and ``.rpt`` are
copied to ``<project>/runs/<id>/`` with a ``run.json`` describing the engine,
scenario and headline results. The newest :data:`KEEP_UNPINNED` unpinned runs
are kept; pinned runs are kept until the user deletes them.

``"current"`` stands for the project's live ``.out``/``.rpt`` wherever a run
id is accepted.
"""

from __future__ import annotations

import json
import re
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from app.services import rpt_service

KEEP_UNPINNED = 20
RUNS_DIR = "runs"
# "scen-<id>" names a scenario's latest results wherever a run id is accepted.
SCENARIO_PREFIX = "scen-"
# "cell-<scenario>~<storm>" names a scenario's results under a storm.
CELL_PREFIX = "cell-"
_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")

# rpt table → (id column, [(column, label)]) compared between two runs.
COMPARE_TABLES: dict[str, tuple[str, list[tuple[str, str]]]] = {
    "Node Flooding Summary": ("node", [("Total Flood Volume", "Flood volume"), ("Hours Flooded", "Hours flooded")]),
    "Node Depth Summary": ("node", [("Maximum Depth", "Max depth"), ("Maximum HGL", "Max HGL")]),
    "Link Flow Summary": ("link", [("Maximum Flow", "Max flow"), ("Maximum Velocity", "Max velocity"), ("Max/Full Flow", "Max/full flow")]),
    "Subcatchment Runoff Summary": ("subcatchment", [("Peak Runoff", "Peak runoff"), ("Total Runoff Volume", "Runoff volume")]),
}
# rpt table → (object kind, [(column, label)], elements missing from a run count as 0) for the
# worst case across runs (the "envelope"): each column's largest value over the runs, and the run
# that gave it.
ENVELOPE_TABLES: dict[str, tuple[str, list[tuple[str, str]], bool]] = {
    "Node Depth Summary": ("node", [("Maximum Depth", "Max depth"), ("Maximum HGL", "Max HGL")], False),
    "Node Flooding Summary": ("node", [("Total Flood Volume", "Flood volume"), ("Hours Flooded", "Hours flooded"), ("Max Rate", "Max flood rate")], True),
    "Node Surcharge Summary": ("node", [("Max Height Above Crown", "Above crown"), ("Hours Surcharged", "Hours surcharged")], True),
    "Storage Volume Summary": ("node", [("Max Pcnt Full", "Max % full"), ("Maximum Volume", "Max volume"), ("Maximum Outflow", "Max outflow")], False),
    "Link Flow Summary": ("link", [("Max/Full Flow", "Max/full flow"), ("Maximum Flow", "Max flow"), ("Maximum Velocity", "Max velocity"), ("Max/Full Depth", "Max/full depth")], False),
    "Conduit Surcharge Summary": ("link", [("Hours Capacity Limited", "Hours capacity limited"), ("Hours Full Both Ends", "Hours full")], True),
    "Subcatchment Runoff Summary": ("subcatchment", [("Peak Runoff", "Peak runoff"), ("Total Runoff Volume", "Runoff volume")], False),
}
SUMMARY_KEYS = (
    "flooded_nodes",
    "flood_volume",
    "surcharged_nodes",
    "surcharged_conduits",
    "runoff_continuity_pct",
    "routing_continuity_pct",
)


def engine_version(engine: str) -> Optional[str]:
    """The installed version of the engine package behind ``engine`` (``openswmm`` or ``pyswmm``)."""
    from importlib import metadata

    pkg = {"openswmm": "openswmm", "pyswmm": "pyswmm"}.get(engine)
    if not pkg:
        return None
    try:
        return metadata.version(pkg)
    except Exception:
        return None


def input_hashes(inp: Path, root: Path) -> dict[str, str]:
    """SHA-256 of the model and of every input file it names that exists, by path from ``root``.

    Two runs with the same hashes and engine version ran the same thing, wherever they ran."""
    import hashlib
    import re as _re

    from app.services.scenario_service import FILE_SECTIONS, _SECTION_RE

    def sha(f: Path) -> str:
        h = hashlib.sha256()
        with open(f, "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()

    def rel(f: Path) -> str:
        try:
            return f.resolve().relative_to(root.resolve()).as_posix()
        except ValueError:
            return f.name

    out = {rel(inp): sha(inp)}
    cur = None
    for raw in inp.read_text(encoding="utf-8", errors="replace").splitlines():
        m = _SECTION_RE.match(raw)
        if m:
            cur = m.group(1).strip().upper()
            continue
        if cur not in FILE_SECTIONS and not (cur == "2D_OPTIONS" and "MESH" in raw.upper()):
            continue
        line = raw.split(";", 1)[0].strip()
        for tok in _re.findall(r'"[^"]+"|\S+', line):
            f = Path(tok.strip('"'))
            f = f if f.is_absolute() else inp.parent / f
            if f.is_file() and f.resolve() != inp.resolve():
                out.setdefault(rel(f), sha(f))
    return out


def _slug(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "-", s).strip("-").lower()[:24] or "run"


class RunArchiveService:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pending: Optional[dict[str, Any]] = None

    # ------------------------------------------------------------ paths
    def _root(self) -> Path:
        from app.services.project_service import project_service

        return project_service.require_root() / RUNS_DIR

    def _dir(self, run_id: str) -> Path:
        if not _ID_RE.match(run_id) or run_id in (".", ".."):
            raise HTTPException(status_code=400, detail="Invalid run id")
        d = self._root() / run_id
        if not (d / "run.json").is_file():
            raise HTTPException(status_code=404, detail=f"Run not found: {run_id}")
        return d

    def paths(self, run_id: str) -> tuple[Path, Path]:
        """(.out, .rpt) for a run id or ``current``."""
        from app.services.project_service import project_service

        if run_id == "current":
            return project_service.out_path(), project_service.rpt_path()
        if run_id.startswith(CELL_PREFIX):
            from app.services.storm_service import storm_service

            sid, storm = self._cell_parts(run_id)
            _, out, rpt = storm_service.cell_paths(storm_service.scenario_inps()[sid], storm)
            return out, rpt
        if run_id.startswith(SCENARIO_PREFIX):
            # A scenario's own latest results, next to its .inp.
            from app.services.scenario_service import scenario_service

            inp = scenario_service.inp_path(run_id[len(SCENARIO_PREFIX):])
            return inp.with_suffix(".out"), inp.with_suffix(".rpt")
        d = self._dir(run_id)
        meta = json.loads((d / "run.json").read_text(encoding="utf-8"))
        return d / meta["out"], d / meta["rpt"]

    # --------------------------------------------------------- capture
    def note_started(self, engine: str) -> None:
        """Remember a run this session started; archived once it completes."""
        from app.services.project_service import project_service

        if engine == "flow_accum":
            return
        info = project_service.current()
        try:
            run_inp: Optional[Path] = project_service.results_inp()
        except Exception:
            run_inp = None
        self._pending = {
            "run_inp": run_inp,
            "storm_id": project_service.active_storm_id(),
            "engine": engine,
            "out": project_service.out_path(),
            "rpt": project_service.rpt_path(),
            "inp_name": project_service.require_inp().name,
            "scenario_id": getattr(info, "scenario_id", None) or "base",
            "scenario_name": getattr(info, "scenario_name", None) or "Base",
            "started": datetime.now().isoformat(timespec="seconds"),
        }

    def on_status(self, engine: Optional[str], status: str) -> None:
        """Called with the current run status; archives a finished run once."""
        p = self._pending
        if not p or engine != p["engine"] or status not in ("completed", "failed", "cancelled"):
            return
        with self._lock:
            if self._pending is not p:
                return
            self._pending = None
        if status != "completed":
            return
        try:
            self._archive(p)
        except Exception:  # never break status polling over an archive problem
            pass

    def _archive(self, p: dict[str, Any]) -> Optional[str]:
        out: Path = p["out"]
        rpt: Path = p["rpt"]
        if not out.is_file():
            return None
        root = self._root()
        root.mkdir(exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        run_id = f"{stamp}-{p['engine']}-{_slug(p['scenario_name'])}"
        d = root / run_id
        n = 2
        while d.exists():
            d = root / f"{run_id}-{n}"
            n += 1
        d.mkdir()
        shutil.copy2(out, d / out.name)
        if rpt.is_file():
            shutil.copy2(rpt, d / rpt.name)
        from app.services.lid_node_record import path_for as lid_layers_path

        if lid_layers_path(out).is_file():
            shutil.copy2(lid_layers_path(out), lid_layers_path(d / out.name))
        # The exact model that ran, beside its results, with its file references pointed at the
        # same rain, time-series and mesh files from here: it opens and reruns in EPA SWMM as is.
        inputs: dict[str, str] = {}
        run_inp: Optional[Path] = p.get("run_inp")
        if run_inp is not None and run_inp.is_file():
            from app.services.scenario_service import _rewrite_file_refs

            text = run_inp.read_text(encoding="utf-8", errors="replace")
            (d / run_inp.name).write_text(_rewrite_file_refs(text, run_inp.parent, d), encoding="utf-8")
            inputs = input_hashes(run_inp, root.parent)
        summary = rpt_service.summarize_file(d / rpt.name)
        meta = {
            "id": d.name,
            "label": "",
            "pinned": False,
            "engine": p["engine"],
            "scenario_id": p["scenario_id"],
            "scenario_name": p["scenario_name"],
            "inp_name": p["inp_name"],
            "started": p["started"],
            "finished": datetime.now().isoformat(timespec="seconds"),
            "finished_ns": time.time_ns(),
            "out": out.name,
            "rpt": rpt.name,
            **({"inp": run_inp.name} if run_inp is not None and (d / run_inp.name).is_file() else {}),
            "storm_id": p.get("storm_id") or "model",
            "engine_version": engine_version(p["engine"]),
            "ran_on": "this computer",
            "inputs": inputs,
            "summary": {k: summary.get(k) for k in (*SUMMARY_KEYS, "flood_volume_units")},
        }
        (d / "run.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        self._prune()
        return d.name

    @staticmethod
    def _release_readers() -> None:
        # Windows can't delete a .out the result reader still has open.
        from app.services.output_service import output_service

        output_service.invalidate()

    def _prune(self) -> None:
        runs = [r for r in self.list()["runs"] if not r.get("pinned")]
        if len(runs) > KEEP_UNPINNED:
            self._release_readers()
        for r in runs[KEEP_UNPINNED:]:
            shutil.rmtree(self._root() / r["id"], ignore_errors=True)

    # ------------------------------------------------------------ CRUD
    def list(self) -> dict[str, Any]:
        root = self._root()
        runs = []
        if root.is_dir():
            for d in root.iterdir():
                f = d / "run.json"
                if d.is_dir() and f.is_file():
                    try:
                        meta = json.loads(f.read_text(encoding="utf-8"))
                    except (OSError, ValueError):
                        continue
                    meta["id"] = d.name
                    meta["size_bytes"] = sum(x.stat().st_size for x in d.iterdir() if x.is_file())
                    runs.append(meta)
        runs.sort(key=lambda r: (r.get("finished", ""), r.get("finished_ns", 0)), reverse=True)
        return {"runs": runs, "keep_unpinned": KEEP_UNPINNED}

    @staticmethod
    def _cell_parts(run_id: str) -> tuple[str, str]:
        from app.services.storm_service import storm_service

        body = run_id[len(CELL_PREFIX):]
        sid, _, storm = body.partition("~")
        if sid not in storm_service.scenario_inps() or not storm_service.exists(storm or "model"):
            raise HTTPException(status_code=404, detail=f"Run not found: {run_id}")
        return sid, storm or "model"

    def cell_inp(self, run_id: str) -> Path:
        from app.services.storm_service import storm_service

        sid, storm = self._cell_parts(run_id)
        return storm_service.cell_paths(storm_service.scenario_inps()[sid], storm)[0]

    def _summary(self, rpt: Path) -> dict[str, Any]:
        """Headline numbers from a report, cached by its modification time."""
        cache = getattr(self, "_sum_cache", None)
        if cache is None:
            cache = self._sum_cache = {}
        try:
            key = (str(rpt), rpt.stat().st_mtime_ns)
        except OSError:
            return {}
        if key not in cache:
            data = rpt_service.summarize_file(rpt)
            cache[key] = {k: data.get(k) for k in (*SUMMARY_KEYS, "flood_volume_units")}
            cache[key]["warnings"] = len(data.get("warnings") or [])
        return cache[key]

    def matrix(self, storm_service: Any) -> dict[str, Any]:
        from app.services.project_service import project_service
        from app.services.scenario_service import scenario_service

        scen = scenario_service.list()
        storms = storm_service.list()["storms"]
        inps = storm_service.scenario_inps()
        cells = []
        for s in scen["scenarios"]:
            inp = inps.get(s["id"])
            if inp is None:
                continue
            for st in storms:
                _, out, rpt = storm_service.cell_paths(inp, st["id"])
                has = out.is_file() and rpt.is_file()
                cells.append({
                    "id": f"{CELL_PREFIX}{s['id']}~{st['id']}",
                    "scenario": s["id"],
                    "storm": st["id"],
                    "has_results": has,
                    "stale": has and storm_service.cell_stale(inp, st["id"]),
                    "finished": datetime.fromtimestamp(out.stat().st_mtime).isoformat(timespec="seconds") if has else None,
                    "summary": self._summary(rpt) if has else None,
                })
        return {
            "active": {"scenario": project_service.active_scenario_id(), "storm": project_service.active_storm_id()},
            "scenarios": [{k: s.get(k) for k in ("id", "name", "parent", "description")} for s in scen["scenarios"]],
            "storms": storms,
            "cells": cells,
        }

    def targets(self) -> dict[str, Any]:
        """What the current results can be compared with: every other
        scenario × storm that has results. Same storm first."""
        from app.services.project_service import project_service
        from app.services.storm_service import storm_service

        m = self.matrix(storm_service)
        active = m["active"]
        sname = {s["id"]: s["name"] for s in m["scenarios"]}
        kname = {s["id"]: s["name"] for s in m["storms"]}
        # A run is one scenario under one storm, and is named for both.
        label = lambda c: f"{sname.get(c['scenario'], c['scenario'])} · {kname.get(c['storm'], c['storm'])}"  # noqa: E731
        out = []
        for c in m["cells"]:
            if c["scenario"] == active["scenario"] and c["storm"] == active["storm"]:
                continue
            if not c["has_results"]:
                continue
            out.append({
                "id": c["id"],
                "kind": "scenario",
                "label": label(c),
                "scenario_id": c["scenario"],
                "storm_id": c["storm"],
                "finished": c["finished"],
                "has_results": True,
            })
        out.sort(key=lambda t: (t["storm_id"] != active["storm"], t["scenario_id"] != active["scenario"]))
        cur = {"scenario": active["scenario"], "storm": active["storm"]}
        return {
            "current": {"id": f"{CELL_PREFIX}{cur['scenario']}~{cur['storm']}", "label": label(cur), "scenario_id": cur["scenario"], "storm_id": cur["storm"]},
            "targets": out,
        }

    def update(self, run_id: str, label: Optional[str], pinned: Optional[bool]) -> dict[str, Any]:
        d = self._dir(run_id)
        f = d / "run.json"
        meta = json.loads(f.read_text(encoding="utf-8"))
        if label is not None:
            meta["label"] = label.strip()[:120]
        if pinned is not None:
            meta["pinned"] = bool(pinned)
        f.write_text(json.dumps(meta, indent=2), encoding="utf-8")
        return self.list()

    def delete(self, run_id: str) -> dict[str, Any]:
        d = self._dir(run_id)
        self._release_readers()
        shutil.rmtree(d)
        return self.list()

    # --------------------------------------------------------- compare
    def _report(self, run_id: str) -> dict[str, Any]:
        _, rpt = self.paths(run_id)
        if not rpt.is_file():
            raise HTTPException(status_code=404, detail=f"No report for run {run_id}")
        return rpt_service.parse_report(rpt.read_text(encoding="utf-8", errors="replace"))

    def compare(self, a: str, b: str, limit: int = 300) -> dict[str, Any]:
        ra, rb = self._report(a), self._report(b)
        summary = []
        for k in SUMMARY_KEYS:
            va, vb = ra.get(k), rb.get(k)
            d = (vb - va) if isinstance(va, (int, float)) and isinstance(vb, (int, float)) else None
            summary.append({"key": k, "a": va, "b": vb, "delta": d})
        tables = []
        by_a = {t["title"]: t for t in ra["tables"]}
        by_b = {t["title"]: t for t in rb["tables"]}
        for title, (kind, cols) in COMPARE_TABLES.items():
            ta, tb = by_a.get(title), by_b.get(title)
            if not ta and not tb:
                continue
            ref = ta or tb
            idx = {c: i for i, c in enumerate(ref["columns"])}
            units = {c: (ref["units"][idx[c]] if idx.get(c) is not None and idx[c] < len(ref["units"]) else "") for c, _ in cols}
            rows_a = {str(r[0]): r for r in (ta or {"rows": []})["rows"]}
            rows_b = {str(r[0]): r for r in (tb or {"rows": []})["rows"]}
            rows = []
            for oid in sorted(set(rows_a) | set(rows_b)):
                vals = []
                # The first column is the headline (flood volume, max depth, max flow): rank by it,
                # then by the next. Columns have different units, so they can't be mixed into one number.
                score: list[float] = []
                for c, _ in cols:
                    i = idx.get(c)
                    va = rows_a.get(oid, [None] * 99)[i] if i is not None else None
                    vb = rows_b.get(oid, [None] * 99)[i] if i is not None else None
                    fa = va if isinstance(va, (int, float)) else (0.0 if oid not in rows_a and title == "Node Flooding Summary" else None)
                    fb = vb if isinstance(vb, (int, float)) else (0.0 if oid not in rows_b and title == "Node Flooding Summary" else None)
                    d = (fb - fa) if fa is not None and fb is not None else None
                    score.append(abs(d) if d is not None else 0.0)
                    vals.append({"a": fa, "b": fb, "delta": d})
                rows.append({"id": oid, "values": vals, "_score": score})
            rows.sort(key=lambda r: r["_score"], reverse=True)
            for r in rows:
                r.pop("_score")
            tables.append(
                {
                    "title": title,
                    "object": kind,
                    "columns": [label for _, label in cols],
                    "units": [units[c] for c, _ in cols],
                    "rows": rows[:limit],
                    "total": len(rows),
                }
            )
        return {"a": a, "b": b, "summary": summary, "flood_volume_units": rb.get("flood_volume_units") or ra.get("flood_volume_units"), "tables": tables}

    def envelope(self, ids: list[str], limit: int = 2000) -> dict[str, Any]:
        """The worst case over several runs: for every element and column, the largest value any
        of the runs gave and which run gave it (the run that governs). Runs without a report are
        skipped and listed in ``missing``."""
        reports: list[tuple[str, dict[str, Any]]] = []
        missing: list[str] = []
        for rid in dict.fromkeys(i for i in ids if i):
            try:
                reports.append((rid, self._report(rid)))
            except HTTPException:
                missing.append(rid)
        return envelope_of(reports, missing, limit)

    def health(self, ids: list[str]) -> dict[str, Any]:
        """Elements the runs' status reports name as trouble; see ``health_of``."""
        reports: list[tuple[str, dict[str, Any]]] = []
        missing: list[str] = []
        for rid in dict.fromkeys(i for i in ids if i):
            try:
                reports.append((rid, self._report(rid)))
            except HTTPException:
                missing.append(rid)
        return health_of(reports, missing)


def envelope_of(reports: list[tuple[str, dict[str, Any]]], missing: list[str], limit: int = 2000) -> dict[str, Any]:
    """The envelope of parsed reports, ``[(run id, parse_report(...))]`` (see ``envelope``)."""
    summary = []
    for k in SUMMARY_KEYS[:4]:
        best: tuple[Optional[float], Optional[str]] = (None, None)
        for rid, rep in reports:
            v = rep.get(k)
            if isinstance(v, (int, float)) and (best[0] is None or v > best[0]):
                best = (v, rid)
        summary.append({"key": k, "value": best[0], "run": best[1]})
    tables = []
    for title, (kind, cols, zero) in ENVELOPE_TABLES.items():
        found = [(rid, t) for rid, rep in reports for t in rep.get("tables", []) if t.get("title") == title]
        if not found:
            continue
        ref = found[0][1]
        idx = {c: i for i, c in enumerate(ref["columns"])}
        units = [ref["units"][idx[c]] if c in idx and idx[c] < len(ref["units"]) else "" for c, _ in cols]
        best: dict[str, list[tuple[Optional[float], Optional[str]]]] = {}
        for rid, t in found:
            tidx = {c: i for i, c in enumerate(t["columns"])}
            for r in t["rows"]:
                oid = str(r[0])
                cur = best.setdefault(oid, [(None, None)] * len(cols))
                for j, (c, _) in enumerate(cols):
                    i = tidx.get(c)
                    v = r[i] if i is not None and i < len(r) else None
                    if isinstance(v, (int, float)) and (cur[j][0] is None or v > cur[j][0]):
                        cur[j] = (float(v), rid)
        if zero:
            # A run that doesn't list an element had none of it (no flooding, no surcharge).
            for cur in best.values():
                for j, (v, _) in enumerate(cur):
                    if v is None:
                        cur[j] = (0.0, None)
        rows = [{"id": oid, "values": [{"value": v, "run": r} for v, r in vals]} for oid, vals in best.items()]
        rows.sort(key=lambda r: [-(x["value"] if x["value"] is not None else float("-inf")) for x in r["values"]])
        tables.append(
            {
                "title": title,
                "object": kind,
                "columns": [label for _, label in cols],
                "units": units,
                "rows": rows[:limit],
                "total": len(rows),
            }
        )
    units = next((rep.get("flood_volume_units") for _, rep in reports if rep.get("flood_volume_units")), None)
    return {"runs": [rid for rid, _ in reports], "missing": missing, "summary": summary, "flood_volume_units": units, "tables": tables}


# Status-report notes that name elements → the issue each one is.
HEALTH_TITLES: dict[str, str] = {
    "Highest Continuity Errors": "continuity",
    "Highest Flow Instability Indexes": "instability",
    "Time-Step Critical Elements": "timestep",
    "Most Frequent Nonconverging Nodes": "nonconverging",
}
_HEALTH_LINE = re.compile(r"^(Node|Link)\s+(\S+)\s+\((-?[\d.]+)%?\)")


def health_of(reports: list[tuple[str, dict[str, Any]]], missing: list[str]) -> dict[str, Any]:
    """Elements the status reports name as trouble (continuity error, flow instability, time-step
    critical, not converging), across runs: for each issue its worst value, the run with it and
    how many runs name the element. Worst first: named by the most runs, then the biggest value."""
    found: dict[tuple[str, str], dict[str, Any]] = {}
    for rid, rep in reports:
        for d in rep.get("diagnostics", []):
            issue = HEALTH_TITLES.get(d.get("title", ""))
            if not issue:
                continue
            for ln in d.get("lines", []):
                m = _HEALTH_LINE.match(ln.strip())
                if not m:
                    continue
                kind = "node" if m.group(1) == "Node" else "link"
                val = float(m.group(3))
                e = found.setdefault((kind, m.group(2)), {"object_type": kind, "id": m.group(2), "runs": [], "issues": {}})
                if rid not in e["runs"]:
                    e["runs"].append(rid)
                cur = e["issues"].get(issue)
                if cur is None:
                    e["issues"][issue] = {"value": val, "run": rid, "count": 1}
                else:
                    cur["count"] += 1
                    if abs(val) > abs(cur["value"]):
                        cur["value"], cur["run"] = val, rid
    elements = sorted(
        found.values(),
        key=lambda e: (-len(e["runs"]), -len(e["issues"]), -max(abs(i["value"]) for i in e["issues"].values())),
    )
    return {"runs": [rid for rid, _ in reports], "missing": missing, "elements": elements}


run_archive_service = RunArchiveService()
