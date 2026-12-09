"""OpenSWMM 6 storage-node LIDs: read [LID_CONTROLS] NODE stacks, [LID_NODES]
and [LID_NODE_OUTLETS] from a parsed model, and check them the way the engine
will, so Check model reports problems before a run fails.

    [LID_CONTROLS]      Name NODE / Name SURFACE|MEDIA|AGGREGATE|BOTTOM values…
    [LID_NODES]         Node Control InitialSaturation% [BOTTOM CURRENT|SEALED|MESH_AQUIFER]
    [LID_NODE_OUTLETS]  Link Layer TOP|BOTTOM
    [LID_RICHARDS]      Control OPTIONS Cells AbsTol RelTol MaxStep / Control Layer θr α n l Ss
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

from app.services.inp_model_service import _is_comment, _tokenize

NODE_KINDS = ("SURFACE", "MEDIA", "AGGREGATE", "BOTTOM")
PARAM_COUNT = {"SURFACE": 2, "MEDIA": 7, "AGGREGATE": 3, "BOTTOM": 2}
# Standard SWMM 5 types the engine can also normalise onto a storage node.
NODE_COMPATIBLE = {"BC", "RG", "IT", "PP"}


@dataclass
class NodeDesign:
    name: str
    type: str
    layers: list[tuple[str, list[str]]] = field(default_factory=list)

    def physical(self) -> list[tuple[int, str, float]]:
        """(1-based layer number, kind, thickness) from the top; BOTTOM excluded."""
        out: list[tuple[int, str, float]] = []
        for kind, vals in self.layers:
            if kind == "BOTTOM":
                continue
            try:
                t = float(vals[0])
            except (IndexError, ValueError):
                t = 0.0
            out.append((len(out) + 1, kind, t))
        return out


def _rows(model: Any, section: str) -> list[list[str]]:
    return [t for _, raw in model.sections.get(section, []) if not _is_comment(raw) and (t := _tokenize(raw))]


def lid_designs(model: Any) -> dict[str, NodeDesign]:
    out: dict[str, NodeDesign] = {}
    for t in _rows(model, "LID_CONTROLS"):
        if len(t) == 2:
            out[t[0]] = NodeDesign(t[0], t[1].upper())
        elif len(t) > 2 and t[0] in out and out[t[0]].type == "NODE" and t[1].upper() in NODE_KINDS:
            out[t[0]].layers.append((t[1].upper(), t[2:]))
    return out


def lid_node_rows(model: Any) -> list[list[str]]:
    return [t for t in _rows(model, "LID_NODES") if len(t) >= 2]


def lid_outlet_rows(model: Any) -> list[list[str]]:
    return [t for t in _rows(model, "LID_NODE_OUTLETS") if len(t) >= 2]


def check(model: Any, add: Callable[..., None], *, us: bool, engine: str) -> None:
    """Add Check-model issues for storage-node LIDs."""
    designs = lid_designs(model)
    assigned = lid_node_rows(model)
    node_designs = [d for d in designs.values() if d.type == "NODE"]
    if not assigned and not node_designs:
        return
    per = 12.0 if us else 1000.0
    unit = "ft" if us else "m"
    thick_unit = "in" if us else "mm"

    if engine == "pyswmm" and assigned:
        add(
            "warning",
            f"{len(assigned)} storage node(s) carry an OpenSWMM storage-node LID. EPA SWMM 5 has no LIDs on nodes, "
            "so they run as plain storage. Use OpenSWMM 6 (Settings > Simulation engine) to model them.",
            "node",
            assigned[0][0],
        )

    # Designs: layer order and counts.
    for d in node_designs:
        kinds = [k for k, _ in d.layers]
        if not any(k in ("MEDIA", "AGGREGATE") for k in kinds):
            add("error", f"Storage-node LID {d.name} has no media or aggregate layer.", None, d.name)
        if "SURFACE" in kinds and kinds.index("SURFACE") != 0:
            add("error", f"Storage-node LID {d.name}: the SURFACE layer must come first.", None, d.name)
        if "BOTTOM" in kinds and kinds.index("BOTTOM") != len(kinds) - 1:
            add("error", f"Storage-node LID {d.name}: the BOTTOM row must come last.", None, d.name)
        for k, vals in d.layers:
            if len(vals) < PARAM_COUNT[k]:
                add("error", f"Storage-node LID {d.name}: its {k} layer needs {PARAM_COUNT[k]} values, it has {len(vals)}.", None, d.name)
            if k == "MEDIA" and len(vals) >= 4:
                try:
                    por, fc, wp = float(vals[1]), float(vals[2]), float(vals[3])
                    if not (0 <= wp < fc < por <= 1):
                        add("error", f"Storage-node LID {d.name}: media needs wilting point < field capacity < porosity ≤ 1.", None, d.name)
                except ValueError:
                    add("error", f"Storage-node LID {d.name}: a media value isn't a number.", None, d.name)

    check_richards(model, add, designs)

    if not assigned:
        return

    routing = next((t[1].upper() for t in _rows(model, "OPTIONS") if len(t) > 1 and t[0].upper() == "FLOW_ROUTING"), "KINWAVE")
    if routing != "DYNWAVE" and engine != "pyswmm":
        add(
            "error",
            f"Storage-node LIDs need dynamic wave routing; this model uses {routing}. Set Flow routing to Dynamic wave in Simulation options.",
            None,
            None,
        )

    nodes = model.all_nodes()
    seen: set[str] = set()
    lid_nodes: set[str] = set()
    for t in assigned:
        nid, lid = t[0], t[1]
        if nid in seen:
            add("error", f"Storage node {nid} is given more than one LID in [LID_NODES].", "node", nid)
        seen.add(nid)
        if nid not in nodes:
            add("error", f"[LID_NODES] names {nid}, which doesn't exist.", None, nid)
            continue
        if nid not in model.storage:
            add("error", f"{nid} has a storage-node LID but isn't a storage node.", "node", nid)
            continue
        lid_nodes.add(nid)
        d = designs.get(lid)
        if not d:
            add("error", f"Storage node {nid} uses LID {lid}, which isn't in LID controls.", "node", nid)
            continue
        if d.type != "NODE":
            if d.type not in NODE_COMPATIBLE:
                add("error", f"Storage node {nid} uses LID {lid} ({d.type}); only NODE, BC, RG, IT and PP designs go on storage nodes.", "node", nid)
            continue
        total = sum(th for _, _, th in d.physical()) / per
        md = float(model.storage[nid].get("max_depth") or 0)
        if abs(md - total) > 1e-3 * max(1.0, total):
            add(
                "error",
                f"Storage node {nid}: its max depth ({md:g} {unit}) must equal the LID layers' total "
                f"({sum(th for _, _, th in d.physical()):g} {thick_unit} = {total:.4g} {unit}). The Inspector's LID tab can set it.",
                "node",
                nid,
            )
        try:
            sat = float(t[2]) if len(t) > 2 else 0.0
            if not 0 <= sat <= 100:
                add("error", f"Storage node {nid}: initial saturation is a percentage, 0 to 100.", "node", nid)
        except ValueError:
            add("error", f"Storage node {nid}: initial saturation isn't a number.", "node", nid)

    links = model.all_links()
    by_node = {t[0]: t[1] for t in assigned}
    for t in lid_outlet_rows(model):
        lk = t[0]
        a = links.get(lk)
        if not a:
            add("error", f"[LID_NODE_OUTLETS] names link {lk}, which doesn't exist.", None, lk)
            continue
        ends = [n for n in (a.get("from_node"), a.get("to_node")) if n in lid_nodes]
        if len(ends) != 1:
            add(
                "error",
                f"Link {lk} has a layer anchor but {'neither end is' if not ends else 'both ends are'} a storage-node LID. "
                "Use plain offsets for a link between two LID nodes.",
                "link",
                lk,
            )
            continue
        d = designs.get(by_node[ends[0]])
        if not d or d.type != "NODE":
            continue
        try:
            layer = int(t[1])
        except ValueError:
            add("error", f"Link {lk}: layer anchor {t[1]} isn't a layer number.", "link", lk)
            continue
        n = len(d.physical())
        if not 1 <= layer <= n:
            add("error", f"Link {lk}: {d.name} has layers 1 to {n}; the anchor names layer {layer}.", "link", lk)
        if len(t) > 2 and t[2].upper() not in ("TOP", "BOTTOM"):
            add("error", f"Link {lk}: the anchor position must be TOP or BOTTOM.", "link", lk)


def check_richards(model: Any, add: Callable[..., None], designs: dict[str, NodeDesign]) -> None:
    """[LID_RICHARDS]: the Richards 1D flow model and van Genuchten retention rows, checked as the engine reads them."""
    rows = _rows(model, "LID_RICHARDS")
    if not rows:
        return
    enabled: set[str] = set()
    materials: dict[str, set[int]] = {}
    for t in rows:
        name = t[0]
        d = designs.get(name)
        if not d or d.type != "NODE":
            add("error", f"[LID_RICHARDS] names {name}, which isn't a storage-node (NODE) LID design.", None, name)
            continue
        if len(t) > 1 and t[1].upper() == "OPTIONS":
            if name in enabled:
                add("error", f"Storage-node LID {name} has more than one Richards OPTIONS row.", None, name)
            enabled.add(name)
            try:
                cells, atol, rtol, step = int(t[2]), float(t[3]), float(t[4]), float(t[5])
                if not (1 <= cells <= 256 and atol > 0 and rtol > 0 and step > 0) or len(t) != 6:
                    raise ValueError
            except (IndexError, ValueError):
                add("error", f"Storage-node LID {name}: the Richards OPTIONS row needs cells (1 to 256), then positive tolerances and max step.", None, name)
            continue
        phys = {n: (k, d.layers) for n, k, _ in d.physical()}
        try:
            layer = int(t[1])
            tr, alpha, n, ell, ss = (float(x) for x in t[2:7])
            if len(t) != 7:
                raise ValueError
        except (IndexError, ValueError):
            add("error", f"Storage-node LID {name}: a Richards retention row needs a layer number and five values (θr, α, n, l, Ss).", None, name)
            continue
        if layer not in phys or phys[layer][0] not in ("MEDIA", "AGGREGATE"):
            add("error", f"Storage-node LID {name}: Richards retention row for layer {layer}, which isn't a media or aggregate layer.", None, name)
            continue
        if layer in materials.setdefault(name, set()):
            add("error", f"Storage-node LID {name}: layer {layer} has more than one Richards retention row.", None, name)
        materials[name].add(layer)
        vals = [v for k, v in [x for x in d.layers if x[0] != "BOTTOM"]][layer - 1]
        try:
            por = float(vals[1])
            wp = float(vals[3]) if phys[layer][0] == "MEDIA" else None
        except (IndexError, ValueError):
            continue
        if not (0 <= tr < por) or (wp is not None and not tr < wp):
            limit = f"the wilting point ({wp:g})" if wp is not None else f"the porosity ({por:g})"
            add("error", f"Storage-node LID {name}: layer {layer}'s residual moisture θr ({tr:g}) must be below {limit}.", None, name)
        if not (alpha > 0 and n > 1 and ell >= 0 and ss > 0):
            add("error", f"Storage-node LID {name}: layer {layer} needs α > 0, n > 1, l ≥ 0 and Ss > 0.", None, name)
    for name in enabled:
        missing = [n for n, k, _ in designs[name].physical() if k in ("MEDIA", "AGGREGATE") and n not in materials.get(name, set())]
        if missing:
            add(
                "error",
                f"Storage-node LID {name} uses Richards flow but layer(s) {', '.join(map(str, missing))} have no retention values. Set them on the LID page.",
                None,
                name,
            )
