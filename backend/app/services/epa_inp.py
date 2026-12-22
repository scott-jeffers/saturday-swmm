"""Make an INP parseable by EPA SWMM 5 (PySWMM).

Handles these families of non-EPA content:

* OpenSWMM / Saturday-SWMM ``[2D_*]`` sections (stripped).
* OpenSWMM storage-node LIDs: ``[LID_NODES]``, ``[LID_NODE_OUTLETS]``,
  ``[LID_LAYER_TREATMENT]`` and ``[LID_RICHARDS]`` are stripped, and ``NODE``
  designs are dropped from ``[LID_CONTROLS]``. The storage nodes stay as plain
  storage, which is what OpenSWMM's own SWMM 5 export does.
* 1D-2D conventions: a subcatchment outlet of ``*`` means "runoff goes
  onto the 2D surface". EPA SWMM rejects it (ERROR 209), so those outlets are
  re-pointed at a single isolated dummy outfall (``SURFACE_OUTFALL_ID``).
* OpenSWMM user flags: ``[USER_FLAGS]`` and ``[USER_FLAG_VALUES]`` are stripped
  (they never change results, and EPA SWMM stops on them with ERROR 205).
* Graphics-only sections (``[POLYGONS]``, ``[VERTICES]``, ``[TAGS]`` …) are
  dropped — they can be hundreds of thousands of lines in exports from some SWMM tools and
  the engine never reads them.

"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Optional


# OpenSWMM / Saturday-SWMM 2D sections EPA SWMM5 does not understand.
_OPENSWMM_2D_SECTIONS = frozenset(
    {
        "2D_OPTIONS",
        "2D_VERTICES",
        "2D_TRIANGLES",
        "2D_VERTEX_NODE_MAP",
        "2D_BOUNDARY_CONDITIONS",
        "2D_MESH_FILE",
        "2D_INFILTRATION",
        "2D_ROUGHNESS",
        "2D_RAINFALL",
    }
)

# OpenSWMM-only markers EPA SWMM 5 rejects (ERROR 205 "invalid keyword").
_OPENSWMM_ONLY_SECTIONS = frozenset({"END"})

# OpenSWMM 6 [OPTIONS] keys EPA SWMM 5 rejects (ERROR 205 "invalid keyword").
OPENSWMM_ONLY_OPTIONS = frozenset({"QUALITY_SOLVER", "OUTFALL_BACKFLOW_QUALITY", "LINK_SEEPAGE"})

# OpenSWMM 6 storage-node LID sections (EPA SWMM 5 has no LID on nodes).
LID_NODE_SECTIONS = frozenset({"LID_NODES", "LID_NODE_OUTLETS", "LID_LAYER_TREATMENT", "LID_RICHARDS"})

# OpenSWMM 6 user flags (notes on objects; EPA SWMM 5 has no such sections).
USER_FLAG_SECTIONS = frozenset({"USER_FLAGS", "USER_FLAG_VALUES"})

# Map / GUI sections the SWMM engine ignores.
_GRAPHICS_SECTIONS = frozenset(
    {"POLYGONS", "VERTICES", "SYMBOLS", "LABELS", "BACKDROP", "MAP", "TAGS"}
)

# Tag some 1D-2D tools put on nodes connected to its 2D mesh.
CONNECT_2D_TAG = "connect2d"

SURFACE_OUTFALL_ID = "EPA_SURFACE_OUTFALL"
SURFACE_OUTLET_TOKENS = frozenset({"*"})

_SECTION_RE = re.compile(r"^\s*\[([^\]]+)\]\s*$", re.IGNORECASE)


@dataclass
class SanitizeReport:
    removed_sections: list[str] = field(default_factory=list)
    removed_node_lids: list[str] = field(default_factory=list)
    removed_options: list[str] = field(default_factory=list)
    surface_subcatchments: list[str] = field(default_factory=list)
    surcharge_zeroed: int = 0
    added_outfall: Optional[str] = None


def strip_openswmm_2d_sections(text: str) -> tuple[str, list[str]]:
    """Return (sanitized_text, list of removed section names). 2D sections only."""
    lines = text.splitlines(keepends=True)
    out: list[str] = []
    removed: list[str] = []
    skip = False

    for line in lines:
        m = _SECTION_RE.match(line.rstrip("\r\n"))
        if m:
            name = m.group(1).strip().upper()
            if name in _OPENSWMM_2D_SECTIONS:
                skip = True
                if name not in removed:
                    removed.append(name)
                continue
            skip = False
            out.append(line)
            continue
        if skip:
            continue
        out.append(line)

    body = "".join(out)
    if body and not body.endswith("\n"):
        body += "\n"
    return body, removed


def _is_data(line: str) -> bool:
    s = line.strip()
    return bool(s) and not s.startswith(";")


def read_connect2d_nodes(text: str) -> set[str]:
    """Node IDs tagged ``Connect2D`` in a ``[TAGS]`` section."""
    out: set[str] = set()
    in_tags = False
    for line in text.splitlines():
        m = _SECTION_RE.match(line)
        if m:
            in_tags = m.group(1).strip().upper() == "TAGS"
            continue
        if not in_tags or not _is_data(line):
            continue
        toks = line.split()
        if len(toks) >= 3 and toks[0].lower() == "node" and toks[2].lower() == CONNECT_2D_TAG:
            out.add(toks[1])
    return out


def node_lid_designs(text: str) -> set[str]:
    """Names of OpenSWMM ``NODE`` designs in ``[LID_CONTROLS]`` (storage-node LIDs)."""
    out: set[str] = set()
    sec = None
    for line in text.splitlines():
        m = _SECTION_RE.match(line)
        if m:
            sec = m.group(1).strip().upper()
            continue
        if sec != "LID_CONTROLS" or not _is_data(line):
            continue
        toks = line.split(";")[0].split()
        if len(toks) == 2 and toks[1].upper() == "NODE":
            out.add(toks[0])
    return out


def surface_outlet_subcatchments(text: str) -> list[str]:
    """Subcatchments whose outlet is a 2D-surface token (``*``)."""
    out: list[str] = []
    sec = None
    for line in text.splitlines():
        m = _SECTION_RE.match(line)
        if m:
            sec = m.group(1).strip().upper()
            continue
        if sec == "SUBCATCHMENTS" and _is_data(line):
            toks = line.split()
            if len(toks) >= 3 and toks[2] in SURFACE_OUTLET_TOKENS:
                out.append(toks[0])
    return out


def sanitize_for_pyswmm(
    text: str,
    *,
    zero_surcharge_nodes: Optional[Iterable[str]] = None,
    drop_graphics: bool = True,
) -> tuple[str, SanitizeReport]:
    """Return (EPA-SWMM-parseable INP text, report)."""
    report = SanitizeReport()
    zero = set(zero_surcharge_nodes or ())
    drop = set(_OPENSWMM_2D_SECTIONS) | _OPENSWMM_ONLY_SECTIONS | LID_NODE_SECTIONS | USER_FLAG_SECTIONS
    node_lids = node_lid_designs(text)
    report.removed_node_lids = sorted(node_lids)
    if drop_graphics:
        drop |= _GRAPHICS_SECTIONS

    out: list[str] = []
    sec: Optional[str] = None
    skip = False
    have_outfalls = False

    for line in text.splitlines(keepends=True):
        m = _SECTION_RE.match(line.rstrip("\r\n"))
        if m:
            sec = m.group(1).strip().upper()
            skip = sec in drop
            if skip:
                if sec not in report.removed_sections:
                    report.removed_sections.append(sec)
                continue
            out.append(line)
            if sec == "OUTFALLS":
                have_outfalls = True
            continue
        if skip:
            continue
        if sec == "OPTIONS" and _is_data(line):
            toks = line.split()
            if toks and toks[0].upper() in OPENSWMM_ONLY_OPTIONS:
                report.removed_options.append(toks[0].upper())
                continue
        if sec == "LID_CONTROLS" and node_lids and _is_data(line):
            toks = line.split()
            if toks and toks[0] in node_lids:
                continue
        if sec == "SUBCATCHMENTS" and _is_data(line):
            toks = line.split()
            if len(toks) >= 3 and toks[2] in SURFACE_OUTLET_TOKENS:
                report.surface_subcatchments.append(toks[0])
                toks[2] = SURFACE_OUTFALL_ID
                line = "  ".join(toks) + "\n"
        elif sec == "JUNCTIONS" and zero and _is_data(line):
            toks = line.split()
            # Name Elev MaxDepth InitDepth SurDepth Aponded
            if toks[0] in zero and len(toks) >= 5:
                try:
                    if float(toks[4]) != 0.0:
                        toks[4] = "0"
                        report.surcharge_zeroed += 1
                        line = "  ".join(toks) + "\n"
                except ValueError:
                    pass
        out.append(line)

    if report.surface_subcatchments:
        # Isolated free outfall that receives "*" runoff. Elevation is irrelevant (no links).
        outfall_line = f"{SURFACE_OUTFALL_ID}  0  FREE  NO\n"
        if have_outfalls:
            idx = next(
                i for i, ln in enumerate(out)
                if _SECTION_RE.match(ln.rstrip("\r\n"))
                and _SECTION_RE.match(ln.rstrip("\r\n")).group(1).strip().upper() == "OUTFALLS"
            )
            out.insert(idx + 1, outfall_line)
        else:
            out.append("\n[OUTFALLS]\n" + outfall_line)
        report.added_outfall = SURFACE_OUTFALL_ID

    body = "".join(out)
    if body and not body.endswith("\n"):
        body += "\n"
    return body, report
