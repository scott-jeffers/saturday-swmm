#!/usr/bin/env python3
"""Check a project folder or .zip before handing it to the person to open in Saturday-SWMM.

    python check_project.py my-model/          (or my-model.zip)

Plain Python 3.8+, nothing to install, and nothing is sent anywhere. Prints ERROR lines (fix these:
the project won't open or run properly) and WARNING lines (explain these). Exit code 1 on errors.
"""
import json
import re
import sys
import zipfile
from pathlib import Path

LAYER_IDS = {"terrain", "boundary", "pipes", "culverts", "channels", "roads", "buildings", "landcover", "soils", "basins", "levels"}
STATUSES = {"found", "estimated", "missing", "skipped"}
SOURCES = {"MEASURED", "RECORD", "ESTIMATED", "FILLED_IN"}
NODE_SECTIONS = ("JUNCTIONS", "OUTFALLS", "STORAGE", "DIVIDERS")
LINK_SECTIONS = ("CONDUITS", "PUMPS", "ORIFICES", "WEIRS", "OUTLETS")
MAX_MB = 200


def read_files(path):
    """Every file by its path inside the project folder."""
    p = Path(path)
    if p.is_dir():
        return {f.relative_to(p).as_posix(): f.read_bytes() for f in sorted(p.rglob("*")) if f.is_file()}
    with zipfile.ZipFile(p) as z:
        files = {i.filename: z.read(i) for i in z.infolist() if not i.is_dir()}
    tops = {n.split("/")[0] if "/" in n else "" for n in files}
    if len(tops) == 1 and "" not in tops:
        cut = len(tops.pop()) + 1
        files = {n[cut:]: b for n, b in files.items()}
    return files


def tokens(line):
    return [a if q else b for q, a, b in re.findall(r'("([^"]*)")|(\S+)', line)]


def sections(text):
    out, name = {}, None
    for raw in text.splitlines():
        line = raw.split(";", 1)[0].strip()
        if not line:
            continue
        m = re.match(r"\[(.+?)\]", line)
        if m:
            name = m.group(1).strip().upper()
            out.setdefault(name, [])
        elif name:
            out[name].append(tokens(line))
    return out


def number(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def load_json(files, name, errors):
    if name not in files:
        return None
    try:
        return json.loads(files[name].decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError) as e:
        errors.append(f"{name} isn't valid JSON: {e}")
        return None


def positions(coords):
    if isinstance(coords, list) and coords and isinstance(coords[0], (int, float)):
        yield coords
    elif isinstance(coords, list):
        for c in coords:
            yield from positions(c)


def check_layers(files, errors, warnings):
    doc = load_json(files, "gis/layers.json", errors)
    ids = set()
    if doc is None:
        return ids
    if not isinstance(doc, dict) or not isinstance(doc.get("layers"), list):
        errors.append('gis/layers.json must be {"layers": [...]}')
        return ids
    for layer in doc["layers"]:
        if not isinstance(layer, dict) or not isinstance(layer.get("id"), str):
            errors.append("gis/layers.json: every layer needs an id")
            continue
        lid = layer["id"]
        if lid in ids:
            errors.append(f"gis/layers.json: the id {lid} is used twice")
        ids.add(lid)
        kind = layer.get("type")
        key = {"vector": "preview_rel", "dem": "source_rel"}.get(kind)
        if kind == "tiles":
            continue
        if not key:
            errors.append(f"layer {lid}: type must be vector, dem or tiles")
            continue
        rel = layer.get(key)
        if not rel or f"gis/{rel}" not in files:
            errors.append(f"layer {lid}: {key} should name a file under gis/ (got {rel!r})")
            continue
        data = files[f"gis/{rel}"]
        if kind == "dem":
            if data[:4] not in (b"II*\0", b"MM\0*"):
                errors.append(f"layer {lid}: {rel} isn't a GeoTIFF")
            continue
        fc = load_json(files, f"gis/{rel}", errors)
        if fc is None:
            continue
        feats = fc.get("features") if isinstance(fc, dict) else None
        if not feats:
            errors.append(f"layer {lid}: {rel} has no features")
            continue
        bad = 0
        for f in feats:
            g = f.get("geometry") or {}
            if any(len(c) < 2 or abs(c[0]) > 180 or abs(c[1]) > 90 for c in positions(g.get("coordinates"))):
                bad += 1
        if bad:
            errors.append(f"layer {lid}: {bad} features aren't in longitude/latitude (EPSG:4326)")
    return ids


def check_build(files, gis_ids, errors, warnings):
    doc = load_json(files, "ai-build.json", errors)
    if "ai-build.json" not in files:
        errors.append("ai-build.json is missing: the person can't review the layers without it")
    if not isinstance(doc, dict):
        return "model"
    stage = doc.get("stage")
    if stage not in ("layers", "model"):
        errors.append('ai-build.json: stage must be "layers" or "model"')
    layers = doc.get("layers")
    if not isinstance(layers, list) or not layers:
        errors.append("ai-build.json: list every layer in the request")
        layers = []
    for x in layers:
        if not isinstance(x, dict):
            errors.append("ai-build.json: each layer must be an object")
            continue
        lid = x.get("id")
        if lid not in LAYER_IDS:
            warnings.append(f"ai-build.json: {lid!r} isn't one of the usual layer ids")
        if x.get("status") not in STATUSES:
            errors.append(f"ai-build.json: {lid}: status must be one of {', '.join(sorted(STATUSES))}")
        if x.get("status") == "found" and not x.get("source"):
            errors.append(f"ai-build.json: {lid} is marked found, so say where it came from (source)")
        if x.get("status") == "estimated" and not x.get("note"):
            errors.append(f"ai-build.json: {lid} is estimated, so say how (note)")
        if x.get("gis_layer") and x["gis_layer"] not in gis_ids:
            errors.append(f"ai-build.json: {lid} points at a map layer that isn't in gis/layers.json: {x['gis_layer']}")
        if x.get("status") in ("found", "estimated") and not x.get("gis_layer"):
            warnings.append(f"ai-build.json: {lid} isn't on the map, so the person can't see it")
    return stage


def check_model(name, files, stage, errors, warnings):
    sec = sections(files[name].decode("utf-8", "replace"))
    opts = {r[0].upper(): r[1] for r in sec.get("OPTIONS", []) if len(r) > 1}
    if "FLOW_UNITS" not in opts:
        warnings.append("[OPTIONS] has no FLOW_UNITS, so SWMM assumes CFS")
    nodes, links = {}, {}
    for s in NODE_SECTIONS:
        for r in sec.get(s, []):
            if r[0] in nodes:
                errors.append(f"node {r[0]} is defined twice")
            nodes[r[0]] = s
    for s in LINK_SECTIONS:
        for r in sec.get(s, []):
            if r[0] in links:
                errors.append(f"link {r[0]} is defined twice")
            if len(r) < 3:
                errors.append(f"link {r[0]}: needs a from node and a to node")
                continue
            links[r[0]] = (s, r[1], r[2])
            for n in r[1:3]:
                if n not in nodes:
                    errors.append(f"link {r[0]}: node {n} doesn't exist")
    subs = {r[0]: r for r in sec.get("SUBCATCHMENTS", [])}
    two_d = any(k.startswith("2D_") and k != "2D_OPTIONS" and v for k, v in sec.items())
    if stage == "layers":
        return
    if not links and not two_d:
        warnings.append("the model has no pipes and no 2D mesh yet, so there is nothing to run")
        return
    if links and not any(s == "OUTFALLS" for s in nodes.values()):
        errors.append("the pipe network has no outfall")
    gages = {r[0] for r in sec.get("RAINGAGES", [])}
    for sid, r in subs.items():
        if len(r) < 7:
            errors.append(f"subcatchment {sid}: needs rain gage, outlet, area, % impervious, width and slope")
            continue
        if r[1] not in gages:
            errors.append(f"subcatchment {sid}: rain gage {r[1]} doesn't exist")
        if r[2] not in nodes and r[2] not in subs:
            errors.append(f"subcatchment {sid}: outlet {r[2]} doesn't exist")
        if not (number(r[3]) or 0) > 0:
            errors.append(f"subcatchment {sid}: area must be above 0")
    shapes = {r[0]: r for r in sec.get("XSECTIONS", [])}
    for lid, (kind, _a, _b) in links.items():
        if kind != "CONDUITS":
            continue
        x = shapes.get(lid)
        if not x:
            errors.append(f"conduit {lid}: has no cross-section in [XSECTIONS]")
        elif len(x) > 2 and x[1].upper() not in ("IRREGULAR", "STREET", "CUSTOM", "DUMMY") and not (number(x[2]) or 0) > 0:
            errors.append(f"conduit {lid}: size must be above 0")
    for r in sec.get("CONDUITS", []):
        if len(r) > 4 and not (number(r[3]) or 0) > 0:
            errors.append(f"conduit {r[0]}: length must be above 0")
        if len(r) > 4 and not (number(r[4]) or 0) > 0:
            errors.append(f"conduit {r[0]}: roughness must be above 0")
    placed = {r[0] for r in sec.get("COORDINATES", [])}
    lost = [n for n in nodes if n not in placed]
    if lost:
        errors.append(f"{len(lost)} nodes have no place on the map ([COORDINATES]), such as {lost[0]}")
    reach = {n for n, s in nodes.items() if s == "OUTFALLS"}
    up = {}
    for _k, a, b in links.values():
        up.setdefault(b, []).append(a)
        if two_d:
            up.setdefault(a, []).append(b)
    todo = list(reach)
    while todo:
        for a in up.get(todo.pop(), []):
            if a not in reach:
                reach.add(a)
                todo.append(a)
    cut = [n for n in nodes if n not in reach]
    if cut and links:
        warnings.append(f"{len(cut)} nodes don't lead to an outfall, such as {cut[0]}")
    here = {n.lower() for n in files if "/" not in n}
    for r in sec.get("RAINGAGES", []):
        if len(r) > 5 and r[4].upper() == "FILE" and r[5].lower() not in here:
            errors.append(f"rain gage {r[0]}: {r[5]} isn't next to the .inp")
    for r in sec.get("2D_MESH_FILE", []):
        ref = r[-1]
        if ref.lower() not in here:
            errors.append(f"[2D_MESH_FILE]: {ref} isn't next to the .inp")
    check_flags(sec, {"NODE": nodes, "LINK": links, "SUBCATCHMENT": subs}, errors, warnings)


def check_flags(sec, objects, errors, warnings):
    """OpenSWMM user flags that say where each value came from (<FIELD>_SOURCE)."""
    order = list(sec)
    if "USER_FLAG_VALUES" in sec and ("USER_FLAGS" not in sec or order.index("USER_FLAGS") > order.index("USER_FLAG_VALUES")):
        errors.append("[USER_FLAGS] must come before [USER_FLAG_VALUES]")
    defined = {r[0].upper() for r in sec.get("USER_FLAGS", [])}
    sourced = False
    for r in sec.get("USER_FLAG_VALUES", []):
        if len(r) < 4:
            errors.append(f"[USER_FLAG_VALUES]: needs object, name, flag and value: {' '.join(r)}")
            continue
        kind, name, flag, value = r[0].upper(), r[1], r[2].upper(), r[3].upper()
        if flag not in defined:
            errors.append(f"[USER_FLAG_VALUES]: {flag} isn't defined in [USER_FLAGS]")
        if kind not in objects:
            errors.append(f"[USER_FLAG_VALUES]: {kind} should be NODE, LINK or SUBCATCHMENT")
        elif name not in objects[kind]:
            errors.append(f"[USER_FLAG_VALUES]: {kind} {name} doesn't exist")
        if flag.endswith("_SOURCE"):
            sourced = True
            if value not in SOURCES:
                errors.append(f"[USER_FLAG_VALUES]: {name} {flag} must be one of {', '.join(sorted(SOURCES))}, not {r[3]}")
    if not sourced:
        warnings.append("no value says where it came from: add <FIELD>_SOURCE flags (see INSTRUCTIONS.md)")


def main(argv):
    if len(argv) != 2 or argv[1] in ("-h", "--help"):
        print(__doc__)
        return 2
    path = Path(argv[1])
    if not path.exists():
        print(f"ERROR   {path} doesn't exist")
        return 1
    try:
        files = read_files(path)
    except zipfile.BadZipFile:
        print(f"ERROR   {path} isn't a .zip file")
        return 1
    errors, warnings = [], []
    size = sum(map(len, files.values())) / 1e6
    if size > MAX_MB:
        warnings.append(f"the project is {size:.0f} MB: a browser may struggle above {MAX_MB} MB")
    inps = [n for n in files if "/" not in n and n.lower().endswith(".inp")]
    if len(inps) != 1:
        errors.append(f"there must be one .inp at the top of the project, found {len(inps)}")
    settings = load_json(files, "saturday-swmm-project.json", errors)
    if not isinstance(settings, dict) or not re.fullmatch(r"EPSG:\d+", str(settings.get("crs", ""))):
        errors.append('saturday-swmm-project.json must give the coordinate system, such as {"format": 1, "crs": "EPSG:2272"}')
    elif settings["crs"] in ("EPSG:4326", "EPSG:4269", "EPSG:3857"):
        errors.append(f"{settings['crs']} isn't suitable for a model: use a State Plane or UTM zone")
    gis_ids = check_layers(files, errors, warnings)
    stage = check_build(files, gis_ids, errors, warnings)
    if len(inps) == 1:
        check_model(inps[0], files, stage, errors, warnings)
    for e in errors:
        print("ERROR  ", e)
    for w in warnings:
        print("WARNING", w)
    print(f"{len(errors)} errors, {len(warnings)} warnings. {'Fix the errors before handing it over.' if errors else 'Ready to hand over.'}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
