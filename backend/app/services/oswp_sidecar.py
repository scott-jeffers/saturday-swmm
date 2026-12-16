"""Caleb Buahin's SWMMVis project sidecar (``<model>.oswp``), read and written so a project
opens in either app with its coordinate system.

SWMMVis (HydroCouple openswmm.gui) keeps the model in a plain ``.inp`` and everything the
``.inp`` can't hold in a JSON file beside it with the same stem: schema version, one session
per model window (``inpPath``, ``engineVersion``, ``layer.crsAuthority``/``crsCode``), the
canvas (``crsAuthority``/``crsCode``/``extent``), basemaps and GIS layers. Paths in it are
relative to its own folder. See docs/manual/03_projects.md and
src/project/projectserializer.cpp in that repository.

Here only the CRS is exchanged. An existing sidecar is updated in place (every other key is
kept as SWMMVis wrote it); a missing one is created with just enough for SWMMVis to place
the model.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Optional

from app.services.fs_utils import atomic_write_text

#: The schema SWMMVis writes today (include/project/projectserializer.h, Dec 2026).
SCHEMA_VERSION = 6
_EPSG = re.compile(r"^EPSG:(\d+)$", re.I)


def path_for(inp: Path) -> Path:
    return inp.with_suffix(".oswp")


def _load(path: Path) -> Optional[dict[str, Any]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def _crs_of(obj: Any) -> Optional[str]:
    if not isinstance(obj, dict):
        return None
    auth, code = obj.get("crsAuthority"), obj.get("crsCode")
    if isinstance(auth, str) and auth.upper() == "EPSG" and isinstance(code, int) and code > 0:
        return f"EPSG:{code}"
    return None


def read_crs(inp: Path) -> Optional[str]:
    """The EPSG code SWMMVis saved for this model (its layer, else the canvas), or None."""
    data = _load(path_for(inp))
    if not data:
        return None
    for s in data.get("sessions") or []:
        if isinstance(s, dict) and str(s.get("inpPath", "")).replace("\\", "/").split("/")[-1].lower() == inp.name.lower():
            found = _crs_of(s.get("layer"))
            if found:
                return found
    return _crs_of(data.get("canvas"))


def write_crs(inp: Path, crs: Optional[str]) -> bool:
    """Record ``crs`` (an EPSG code) in the model's sidecar; returns True if the file was written."""
    m = _EPSG.match((crs or "").strip())
    if not m or not inp.is_file():
        return False
    code = int(m.group(1))
    path = path_for(inp)
    data = _load(path) if path.is_file() else None
    if data is None:
        if path.is_file():
            return False  # unreadable: never overwrite someone's file
        data = {"schemaVersion": SCHEMA_VERSION, "sessions": [], "canvas": {}}
    sessions = data.setdefault("sessions", [])
    if not isinstance(sessions, list):
        return False
    mine = next(
        (s for s in sessions if isinstance(s, dict) and str(s.get("inpPath", "")).replace("\\", "/").split("/")[-1].lower() == inp.name.lower()),
        None,
    )
    if mine is None:
        mine = {"inpPath": inp.name, "engineVersion": "6.0.0"}
        sessions.append(mine)
    layer = mine.setdefault("layer", {})
    canvas = data.setdefault("canvas", {})
    if not isinstance(layer, dict) or not isinstance(canvas, dict):
        return False
    if _crs_of(layer) == f"EPSG:{code}" and _crs_of(canvas) == f"EPSG:{code}":
        return False
    layer["crsAuthority"], layer["crsCode"] = "EPSG", code
    canvas["crsAuthority"], canvas["crsCode"] = "EPSG", code
    canvas.pop("crsWkt", None)  # SWMMVis prefers the WKT; a stale one would win over the code
    atomic_write_text(path, json.dumps(data, indent=4) + "\n")
    return True
