"""
What spill tracking needs from a 2D run to follow particles between the
surface and the pipes:

* the flow between each mesh cell and the pipe network
  (``Mesh2_face_coupling_flux``), which OpenSWMM only saves when
  ``REPORT_2D_VARIABLES`` includes ``COUPLING``. A model that doesn't choose its
  2D output variables gets ``DEFAULT COUPLING`` in the run copy.
* which node each mesh vertex is tied to, which only the engine knows (it maps
  nodes onto vertices and cells itself). The run writes it beside the model as
  ``.<model>.2d-coupling.json``.
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

_SECTION = re.compile(r"^\s*\[([^\]]+)\]")


def with_coupling_output(text: str) -> tuple[str, bool]:
    """Ask a 2D model's run to save the cell ↔ pipe flows, unless it picks its own 2D outputs."""
    lines = text.splitlines(keepends=True)
    start = end = None
    for i, line in enumerate(lines):
        m = _SECTION.match(line)
        if not m:
            continue
        if start is not None:
            end = i
            break
        if m.group(1).strip().upper() == "2D_OPTIONS":
            start = i
    if start is None:
        return text, False
    end = end if end is not None else len(lines)
    report = False
    for line in lines[start + 1 : end]:
        tokens = line.split(";", 1)[0].split()
        if not tokens:
            continue
        key = tokens[0].upper()
        if key == "REPORT_2D_VARIABLES":
            return text, False  # the model chose; leave it
        if key == "REPORT_2D" and len(tokens) > 1 and tokens[1].upper() in ("YES", "TRUE", "1"):
            report = True
    if not report:
        return text, False
    eol = "\r\n" if lines[start].endswith("\r\n") else "\n"
    lines.insert(start + 1, f"REPORT_2D_VARIABLES    DEFAULT COUPLING{eol}")
    return "".join(lines), True


def sidecar_path(inp_path: Path) -> Path:
    return inp_path.with_name(f".{inp_path.stem}.2d-coupling.json")


def record_vertex_nodes(solver: Any, inp_path: Path) -> None:
    """Write which node each coupled mesh vertex is tied to. Quietly does nothing without a 2D surface."""
    target = sidecar_path(inp_path)
    try:
        surface = solver.surface2d
        if surface is None or not getattr(surface, "is_active", False):
            target.unlink(missing_ok=True)
            return
        node_ids = [str(x) for x in solver.nodes.ids]
        pairs: dict[str, str] = {}
        if int(getattr(surface, "vertex_coupling_count", 0) or 0) > 0:
            for v in range(int(surface.n_vertices)):
                k = int(surface.get_vertex_coupled_node(v))
                if 0 <= k < len(node_ids):
                    pairs[str(v)] = node_ids[k]
        cells: dict[str, str] = {}
        if int(getattr(surface, "triangle_coupling_count", 0) or 0) > 0:
            for t in range(int(surface.n_cells) if hasattr(surface, "n_cells") else 0):
                k = int(surface.get_triangle_coupled_node(t))
                if 0 <= k < len(node_ids):
                    cells[str(t)] = node_ids[k]
        from app.services.fs_utils import atomic_write_text

        atomic_write_text(target, json.dumps({"version": 1, "vertex_node": pairs, "cell_node": cells}))
    except Exception as exc:  # never fail a run over this
        logger.info("could not record the 2D coupling map: %s", exc)


def load_coupling(inp_path: Path) -> Optional[tuple[dict[int, str], dict[int, str]]]:
    """(vertex → node, cell → node) as the last run recorded them, or None."""
    path = sidecar_path(inp_path)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return (
            {int(k): str(v) for k, v in data.get("vertex_node", {}).items()},
            {int(k): str(v) for k, v in data.get("cell_node", {}).items()},
        )
    except (OSError, ValueError, AttributeError):
        return None
