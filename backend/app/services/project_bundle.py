"""A whole project as one .zip, and opening one again.

The same file is written by Saturday-SWMM Online (``frontend/src/viewer/projectZip.ts``),
so a project moves between the two unchanged: the project folder under one top folder,
with a manifest (``saturday-swmm-project.json``), the map view (``view.json``) and, when
results are included, ``runs/<id>/`` (``run.json`` beside its .out and .rpt), the current
.out/.rpt next to each model, storm runs and 2D results.
"""

from __future__ import annotations

import json
import os
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

MANIFEST = "saturday-swmm-project.json"
VIEW_FILE = "view.json"
FORMAT = 1

#: Never packed: caches and Git's own folder.
SKIP_DIRS = {"__pycache__", ".git", ".saturday-swmm-runs"}
#: Folders that hold only results (saved runs, storm runs).
RESULT_DIRS = {"runs", "storm-runs", ".storms"}
#: Files that are results.
RESULT_SUFFIXES = (".out", ".rpt", ".ss2d", ".ss2d.gz", ".2d.h5", ".lidnodes.json")

#: Without results a project is model files, so a very large one is most likely a mistake.
MAX_MODEL_BYTES = 1_500_000_000
#: With results: the most a .zip may hold before the folder is the better way to share it.
MAX_TOTAL_BYTES = 8_000_000_000


def _is_result(rel: Path) -> bool:
    return any(part in RESULT_DIRS for part in rel.parts[:-1]) or rel.name.lower().endswith(RESULT_SUFFIXES)


def _auto_snapshots(root: Path) -> set[str]:
    out: set[str] = set()
    snap_dir = root / "snapshots"
    if snap_dir.is_dir():
        for meta in snap_dir.rglob("*.json"):
            try:
                if json.loads(meta.read_text(encoding="utf-8")).get("auto"):
                    out.add(meta.name.removesuffix(".json"))
            except (OSError, ValueError):
                continue
    return out


def package_files(root: Path, *, results: bool) -> list[Path]:
    """The files of the project folder that go into its .zip, sorted."""
    auto = _auto_snapshots(root)
    files: list[Path] = []
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(root)
        if any(part in SKIP_DIRS for part in rel.parts):
            continue
        if rel.as_posix() in (MANIFEST, ".saturday-swmm.json"):
            continue  # written fresh, with the settings folded in
        if not results and _is_result(rel):
            continue
        if "snapshots" in rel.parts and p.name.split(".")[0] in auto:
            continue
        files.append(p)
    return files


def write_package(root: Path, inp: Path, *, results: bool, crs: Optional[str] = None) -> Path:
    """Write the project's .zip to a temporary file and return its path (the caller deletes it)."""
    from app.version import APP_VERSION

    files = package_files(root, results=results)
    total = sum(p.stat().st_size for p in files)
    limit = MAX_TOTAL_BYTES if results else MAX_MODEL_BYTES
    if total > limit:
        gb = limit / 1e9
        raise HTTPException(
            status_code=413,
            detail=f"The project is over {gb:.1f} GB{'' if results else ' without results'}; share the folder instead"
            + (", or save it without results" if results else ""),
        )
    top = root.name or inp.stem
    from app.services import project_manifest

    # The folder's own manifest (settings) goes in, brought up to date with what this .zip holds.
    manifest = {
        **{k: v for k, v in project_manifest.read(root).items() if v is not None},
        "format": FORMAT,
        "app": "Saturday-SWMM Desktop",
        "app_version": APP_VERSION,
        "saved": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "model": inp.relative_to(root).as_posix() if inp.is_relative_to(root) else inp.name,
        **({"crs": crs} if crs else {}),
        "results": results,
        "runs": sum(1 for p in files if p.name == "run.json" and p.parent.parent == root / "runs"),
        "two_d": any(p.name.lower().endswith((".ss2d", ".ss2d.gz", ".2d.h5")) for p in files),
        "view": (root / VIEW_FILE).is_file(),
        "site_data": any(p.relative_to(root).parts[0] == "site-data" for p in files),
    }
    fd, name = tempfile.mkstemp(prefix="saturday-swmm-", suffix=".zip")
    os.close(fd)
    path = Path(name)
    try:
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as z:
            z.writestr(f"{top}/{MANIFEST}", json.dumps(manifest, indent=1))
            for p in files:
                # Results compress well; GeoTIFFs and packages that are already compressed don't.
                stored = p.name.lower().endswith((".gz", ".zip", ".png", ".jpg", ".tif", ".tiff"))
                z.write(p, f"{top}/{p.relative_to(root).as_posix()}", compress_type=zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED)
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path


def _free_folder(parent: Path, name: str) -> Path:
    name = "".join(c for c in name if c not in '<>:"/\\|?*').strip(" .") or "project"
    d = parent / name
    n = 2
    while d.exists():
        d = parent / f"{name} ({n})"
        n += 1
    return d


def unpack(zip_path: Path, dest_parent: Optional[Path] = None, *, name: Optional[str] = None) -> Path:
    """Unpack a project .zip (from here, Saturday-SWMM Online or any zipped project folder)
    into a new folder beside it, or in ``dest_parent``, and return that folder."""
    if not zip_path.is_file():
        raise HTTPException(status_code=404, detail=f"File not found: {zip_path}")
    try:
        z = zipfile.ZipFile(zip_path)
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=400, detail=f"{zip_path.name} isn’t a .zip file") from exc
    with z:
        infos = [i for i in z.infolist() if not i.is_dir()]
        names = [i.filename.replace("\\", "/") for i in infos]
        if not any(n.lower().endswith(".inp") for n in names):
            raise HTTPException(status_code=400, detail=f"{zip_path.name} has no SWMM model (.inp) in it")
        # One top folder that holds everything ("Drexel_Campus/…") is the project folder itself.
        tops = {n.split("/", 1)[0] if "/" in n else "" for n in names}
        strip = f"{next(iter(tops))}/" if len(tops) == 1 and "" not in tops else ""
        stem = name or strip.rstrip("/") or zip_path.stem.removesuffix("-project").removesuffix("-review")
        dest = _free_folder(dest_parent or zip_path.parent, stem)
        dest.mkdir(parents=True)
        base = dest.resolve()
        try:
            for info, n in zip(infos, names):
                rel = n[len(strip):]
                parts = [p for p in rel.split("/") if p not in ("", ".")]
                if not parts or ".." in parts or ":" in parts[0]:
                    continue  # nothing may land outside the new folder
                target = base.joinpath(*parts)
                if not target.resolve().is_relative_to(base):
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(info) as src, open(target, "wb") as out:
                    while chunk := src.read(1 << 20):
                        out.write(chunk)
        except BaseException:
            import shutil

            shutil.rmtree(dest, ignore_errors=True)
            raise
    return dest
