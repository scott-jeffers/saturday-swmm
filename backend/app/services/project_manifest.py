"""The project's own file, ``saturday-swmm-project.json``, at the top of every project folder.

It holds the project settings (CRS, engine choice, active scenario and storm, map style) and,
when the folder is packed into a .zip, what the package carries (format, app, results, runs).
The same file is written by Saturday-SWMM Online, Desktop and the project .zip, so a folder
and its .zip are the same thing.

Projects saved before December 2026 kept the settings in a hidden ``.saturday-swmm.json``.
That file is still read (the manifest wins where both name a key) and is removed the first
time the settings are written again.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.services.fs_utils import atomic_write_text

MANIFEST = "saturday-swmm-project.json"
LEGACY_SETTINGS = ".saturday-swmm.json"
FORMAT = 1


def _load(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def read(root: Path) -> dict[str, Any]:
    """The project's settings and manifest keys: the legacy file, overlaid by the manifest."""
    data = _load(root / LEGACY_SETTINGS)
    data.update(_load(root / MANIFEST))
    return data


def write(root: Path, data: dict[str, Any]) -> None:
    """Write ``data`` as the project's manifest and drop the legacy settings file."""
    out = {"format": FORMAT, **{k: v for k, v in data.items() if k != "format"}}
    atomic_write_text(root / MANIFEST, json.dumps(out, indent=2) + "\n")
    legacy = root / LEGACY_SETTINGS
    if legacy.is_file():
        try:
            legacy.unlink()
        except OSError:
            pass
