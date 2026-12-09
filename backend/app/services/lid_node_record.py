"""Storage-node LIDs layer by layer over a run.

OpenSWMM 6 keeps each storage-node LID as a column of cells (ponding, then the
media and aggregate layers split into cells). Its ``.out`` file has only the
node's depth and volume, so during a run :class:`LidNodeRecorder` samples every
cell's moisture at each report step and writes them beside the results:

    <stem>.lidnodes.json
    {
      "version": 1,
      "units": "ft" | "m",                 # cell heights, as the model's lengths
      "start": "2025-06-01T11:00:00",      # first sample (the report start)
      "step_sec": 300,                     # report step
      "count": 445,                        # samples per node
      "nodes": {
        "<node>": {
          "control": "<LID design>",
          "layers": [{"layer": 1, "kind": "SURFACE", "thickness": 2.0, "porosity": 1.0}, ...],
          "cells": [{"layer": 1, "bottom": 0.75, "top": 0.9167}, ...],  # top first
          "moisture": [[...one value per cell...], ...]                 # one row per sample
        }
      }
    }

Moisture is the water content of a media or aggregate cell (volume of water per
volume of layer), and for the ponding cell the share of the ponding depth that
is full. Thickness is in the model's rainfall depth unit (in or mm).

``read`` serves the file to the inspector, which draws the section as it fills
and drains with the map's clock.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Optional

SUFFIX = ".lidnodes.json"
#: More LID nodes than this and only the first ones are kept (the file stays small).
MAX_NODES = 200


def path_for(out_or_inp: Path) -> Path:
    return out_or_inp.with_suffix(SUFFIX)


class LidNodeRecorder:
    """Call :meth:`sample` after every ``solver.step()``; :meth:`write` once the run ends."""

    def __init__(self, solver: Any) -> None:
        self.s = solver
        self.nodes: dict[str, dict[str, Any]] = {}
        self.times: list[datetime] = []
        self.next: Optional[datetime] = None
        self.step = 0.0
        try:
            lids = solver.infrastructure.lids
            opts = solver.options
            self.step = float(opts.get("REPORT_STEP") or 0)
            self.next = solver.report_start_datetime
            self.si = str(opts.get("FLOW_UNITS", "CFS")).upper() in ("CMS", "LPS", "MLD")
            for node in solver.nodes.ids:
                node = str(node)
                try:
                    a = lids.node_assignment(node)
                except Exception:
                    a = None
                if a is None:
                    continue
                control = lids.get_id(int(a[0]))
                layers = []
                for lay in lids.get_layers(control):
                    kind = lay.kind.name
                    if kind == "BOTTOM":
                        continue
                    p = lay.params
                    por = 1.0 if kind == "SURFACE" else float(p[1])
                    layers.append({"layer": len(layers) + 1, "kind": kind, "thickness": float(p[0]), "porosity": por})
                self.nodes[node] = {"control": control, "layers": layers, "cells": None, "moisture": []}
                if len(self.nodes) >= MAX_NODES:
                    break
        except Exception:
            self.nodes = {}

    @property
    def active(self) -> bool:
        return bool(self.nodes) and self.step > 0 and self.next is not None

    def sample(self) -> None:
        if not self.active:
            return
        now = self.s.current_datetime
        # Within half a second of the report time counts (the routing clock carries fractions).
        while self.next is not None and now >= self.next - timedelta(seconds=0.5):
            lids = self.s.infrastructure.lids
            for node, rec in self.nodes.items():
                try:
                    prof = lids.node_profile(node)
                except Exception:
                    prof = []
                if rec["cells"] is None and prof:
                    rec["cells"] = [{"layer": int(c["layer"]), "bottom": round(float(c["bottom"]), 5), "top": round(float(c["top"]), 5)} for c in prof]
                rec["moisture"].append([round(float(c["moisture"]), 4) for c in prof])
            self.times.append(self.next)
            self.next = self.next + timedelta(seconds=self.step)

    def write(self, out_or_inp: Path) -> Optional[Path]:
        p = path_for(out_or_inp)
        if not self.active or not self.times:
            p.unlink(missing_ok=True)
            return None
        doc = {
            "version": 1,
            "units": "m" if self.si else "ft",
            "start": self.times[0].isoformat(timespec="seconds"),
            "step_sec": self.step,
            "count": len(self.times),
            "nodes": {k: v for k, v in self.nodes.items() if v["cells"]},
        }
        p.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
        return p


def read(out_path: Path, node: Optional[str] = None) -> dict[str, Any]:
    """The recorded layers for one node (or the list of nodes when ``node`` is None)."""
    p = path_for(out_path)
    if not p.is_file():
        return {"available": False, "nodes": []}
    try:
        doc = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"available": False, "nodes": []}
    # A record older than its results belongs to an earlier run.
    if out_path.is_file() and p.stat().st_mtime + 5 < out_path.stat().st_mtime:
        return {"available": False, "nodes": [], "stale": True}
    names = sorted(doc.get("nodes", {}))
    head = {k: doc.get(k) for k in ("units", "start", "step_sec", "count")}
    if node is None:
        return {"available": True, "nodes": names, **head}
    rec = doc.get("nodes", {}).get(node)
    if rec is None:
        return {"available": False, "nodes": names, **head}
    return {"available": True, "nodes": names, **head, "node": node, **rec}
