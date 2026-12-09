"""Turn GIS features into model elements: points into junctions, outfalls or storage units,
lines into conduits, polygons into subcatchments. The whole import is one write (one undo step).

Coordinates arrive in the project's CRS. Conduit ends snap to the nearest node within a
distance; ends with no node nearby can get a new junction. With upstream and downstream inverts
mapped, a new junction takes the invert as its elevation, an existing node gets the difference as
the conduit's offset, and a line drawn uphill is turned round.
"""

from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from app.services.inp_model_service import _is_comment, _tokenize, inp_model_service

NODE_KINDS = ("junction", "outfall", "storage")
_ID_OK = re.compile(r"^[^\s;\[\]\"]{1,80}$")
MAX_SKIPPED = 200


def _num(v: Any) -> Optional[float]:
    if v is None or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _clean_id(v: Any) -> Optional[str]:
    if v is None:
        return None
    s = str(v).strip()
    if s.endswith(".0") and s[:-2].isdigit():  # 12.0 from a numeric shapefile field
        s = s[:-2]
    s = re.sub(r"\s+", "_", s)
    return s if s and _ID_OK.match(s) else None


class _Grid:
    """Nodes bucketed by position, for nearest-node lookups within a distance."""

    def __init__(self, cell: float):
        self.cell = max(cell, 1e-9)
        self.b: dict[tuple[int, int], list[tuple[str, float, float]]] = {}

    def add(self, nid: str, x: float, y: float) -> None:
        self.b.setdefault((math.floor(x / self.cell), math.floor(y / self.cell)), []).append((nid, x, y))

    def nearest(self, x: float, y: float, within: float) -> Optional[str]:
        cx, cy = math.floor(x / self.cell), math.floor(y / self.cell)
        r = max(1, math.ceil(within / self.cell))
        best: tuple[float, Optional[str]] = (within, None)
        for i in range(cx - r, cx + r + 1):
            for j in range(cy - r, cy + r + 1):
                for nid, nx, ny in self.b.get((i, j), ()):
                    d = math.hypot(nx - x, ny - y)
                    if d <= best[0]:
                        best = (d, nid)
        return best[1]


def _fmt(v: float) -> str:
    return f"{v:.4f}".rstrip("0").rstrip(".") if v != int(v) else str(int(v))


def import_features(inp: Path, body: dict[str, Any]) -> dict[str, Any]:
    kind = str(body.get("kind", "")).lower()
    items: list[dict[str, Any]] = list(body.get("items") or [])
    if kind not in (*NODE_KINDS, "conduit", "subcatchment"):
        raise HTTPException(status_code=400, detail=f"Can't import features as {kind or 'nothing'}")
    if not items:
        raise HTTPException(status_code=400, detail="No features to add")

    svc = inp_model_service
    model = svc.load(inp)
    unit, to_model = svc.map_to_model_length(inp)
    existing = svc._all_object_ids(model)
    nodes = model.all_nodes()
    elev = {nid: float(a.get("elevation", 0.0) or 0.0) for nid, a in nodes.items()}
    offsets_are_elev = model.offsets_are_elevations()

    rows: dict[str, list[str]] = {}
    skipped: list[dict[str, Any]] = []
    added: list[str] = []
    made_nodes: list[str] = []

    def skip(i: int, oid: Optional[str], reason: str) -> None:
        skipped.append({"index": i, "id": oid, "reason": reason})

    def take_id(want: Optional[str], prefix: str, i: int) -> Optional[str]:
        if want:
            if want in existing:
                skip(i, want, "name already in the model")
                return None
            existing.add(want)
            return want
        nid = svc._unique_id(existing, prefix)
        existing.add(nid)
        return nid

    def put(section: str, line: str) -> None:
        rows.setdefault(section, []).append(line)

    def add_node(nk: str, nid: str, x: float, y: float, elevation: float, max_depth: float) -> None:
        if nk == "junction":
            put("JUNCTIONS", f"{nid}  {_fmt(elevation)}  {_fmt(max_depth)}  0  0  0\n")
        elif nk == "outfall":
            put("OUTFALLS", f"{nid}  {_fmt(elevation)}  FREE  NO\n")
        else:
            put("STORAGE", f"{nid}  {_fmt(elevation)}  {_fmt(max_depth if max_depth > 0 else 5.0)}  0  FUNCTIONAL  1000  0  0  0  0\n")
        put("COORDINATES", f"{nid}  {x:.3f}  {y:.3f}\n")
        elev[nid] = elevation

    if kind in NODE_KINDS:
        prefix = {"junction": "J", "outfall": "O", "storage": "ST"}[kind]
        for i, it in enumerate(items):
            x, y = _num(it.get("x")), _num(it.get("y"))
            if x is None or y is None:
                skip(i, None, "no point")
                continue
            nid = take_id(_clean_id(it.get("id")), prefix, i)
            if not nid:
                continue
            invert = _num(it.get("elevation"))
            depth = _num(it.get("max_depth"))
            rim = _num(it.get("rim"))
            if depth is None and rim is not None and invert is not None:
                depth = max(rim - invert, 0.0)
            add_node(kind, nid, x, y, invert or 0.0, depth or 0.0)
            added.append(nid)

    elif kind == "conduit":
        snap = max(_num(body.get("snap")) or 0.0, 0.0) / (to_model or 1.0)  # model units → map units
        create = bool(body.get("create_nodes", True))
        grid = _Grid(snap if snap > 0 else 1.0)
        for nid, (nx, ny) in model.coordinates.items():
            if nid in nodes:
                grid.add(nid, float(nx), float(ny))
        default_d = 1.0 if unit == "ft" else 0.3

        def end_node(i: int, field_id: Optional[str], x: float, y: float, invert: Optional[float]) -> Optional[str]:
            if field_id and field_id in elev:
                return field_id
            hit = grid.nearest(x, y, snap) if snap > 0 else grid.nearest(x, y, 1e-6)
            if hit:
                return hit
            if not create:
                return None
            nid = take_id(field_id if field_id and field_id not in existing else None, "J", i)
            if not nid:
                return None
            add_node("junction", nid, x, y, invert or 0.0, 0.0)
            grid.add(nid, x, y)
            made_nodes.append(nid)
            return nid

        for i, it in enumerate(items):
            pts = [(float(p[0]), float(p[1])) for p in (it.get("points") or []) if len(p) >= 2 and _num(p[0]) is not None and _num(p[1]) is not None]
            if len(pts) < 2:
                skip(i, _clean_id(it.get("id")), "line has fewer than 2 points")
                continue
            up_inv, dn_inv = _num(it.get("in_invert")), _num(it.get("out_invert"))
            from_f, to_f = _clean_id(it.get("from")), _clean_id(it.get("to"))
            if up_inv is not None and dn_inv is not None and up_inv < dn_inv and not (from_f or to_f):
                # Drawn uphill: run it the way water flows.
                pts.reverse()
                up_inv, dn_inv = dn_inv, up_inv
            want = _clean_id(it.get("id"))
            if want and want in existing:
                skip(i, want, "name already in the model")
                continue
            a = end_node(i, from_f, *pts[0], up_inv)
            b = end_node(i, to_f, *pts[-1], dn_inv)
            if not a or not b:
                skip(i, want, "an end has no node within the snap distance")
                continue
            if a == b:
                skip(i, want, "both ends snap to the same node")
                continue
            lid = take_id(want, "C", i)
            if not lid:
                continue
            length = _num(it.get("length"))
            if length is None or length <= 0:
                length = sum(math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]) for k in range(len(pts) - 1)) * to_model
            length = max(length, 0.01)
            rough = _num(it.get("roughness")) or 0.013
            d = _num(it.get("diameter"))
            d = d if d and d > 0 else default_d

            def off(node: str, inv: Optional[float]) -> float:
                if inv is None:
                    return 0.0
                if offsets_are_elev:
                    return inv
                return max(round(inv - elev.get(node, 0.0), 4), 0.0)

            attrs = svc._default_link_attrs("conduit", a, b, length=round(length, 3), roughness=rough)
            attrs["in_offset"] = _fmt(off(a, up_inv))
            attrs["out_offset"] = _fmt(off(b, dn_inv))
            put("CONDUITS", svc._format_link_line("conduit", lid, attrs))
            put("XSECTIONS", f"{lid}  CIRCULAR  {_fmt(d)}  0  0  0  1\n")
            for x, y in pts[1:-1]:
                put("VERTICES", f"{lid}  {x:.3f}  {y:.3f}\n")
            added.append(lid)

    else:  # subcatchment
        gages = [_tokenize(raw)[0] for _, raw in model.sections.get("RAINGAGES", []) if not _is_comment(raw) and _tokenize(raw)]
        default_gage = str(body.get("raingage") or (gages[0] if gages else "RG1"))
        node_xy = [(nid, float(c[0]), float(c[1])) for nid, c in model.coordinates.items() if nid in nodes]
        for i, it in enumerate(items):
            ring = [(float(p[0]), float(p[1])) for p in (it.get("polygon") or []) if len(p) >= 2 and _num(p[0]) is not None and _num(p[1]) is not None]
            if len(ring) > 1 and ring[0] == ring[-1]:
                ring = ring[:-1]
            if len(ring) < 3:
                skip(i, _clean_id(it.get("id")), "polygon has fewer than 3 corners")
                continue
            outlet = _clean_id(it.get("outlet"))
            if not outlet or outlet not in nodes:
                cx = sum(p[0] for p in ring) / len(ring)
                cy = sum(p[1] for p in ring) / len(ring)
                outlet = min(node_xy, key=lambda n: (n[1] - cx) ** 2 + (n[2] - cy) ** 2)[0] if node_xy else None
            if not outlet:
                skip(i, _clean_id(it.get("id")), "no node to drain to")
                continue
            sid = take_id(_clean_id(it.get("id")), "S", i)
            if not sid:
                continue
            poly_area = svc._polygon_area([list(p) for p in ring]) * to_model * to_model
            area = _num(it.get("area")) or max(poly_area / (43560.0 if unit == "ft" else 10000.0), 0.0001)
            imperv = _num(it.get("pct_imperv"))
            imperv = 25.0 if imperv is None else min(max(imperv, 0.0), 100.0)
            width = _num(it.get("width")) or max(math.sqrt(max(poly_area, 1.0)), 1.0)
            slope = _num(it.get("slope")) or 0.5
            gage = _clean_id(it.get("raingage")) or default_gage
            put("SUBCATCHMENTS", f"{sid}  {gage}  {outlet}  {area:.4f}  {_fmt(imperv)}  {width:.3f}  {_fmt(slope)}  0\n")
            put("SUBAREAS", f"{sid}  0.01  0.1  0.05  0.05  25  OUTLET\n")
            put("INFILTRATION", f"{sid}  3.0  0.5  4  7  0\n")
            for x, y in ring:
                put("Polygons", f"{sid}  {x:.3f}  {y:.3f}\n")
            added.append(sid)

    if rows:
        lines = list(model.lines)
        for section in rows:
            lines = svc._ensure_section(lines, section)
        for section, new in rows.items():
            m = svc._parse(inp, model.mtime, "".join(lines))
            at = svc._section_insert_index(m, section)
            lines[at:at] = new
        svc._write_lines(inp, lines)

    return {
        "kind": kind,
        "added": len(added),
        "ids": added[:2000],
        "nodes_made": len(made_nodes),
        "skipped": skipped[:MAX_SKIPPED],
        "skipped_count": len(skipped),
    }
