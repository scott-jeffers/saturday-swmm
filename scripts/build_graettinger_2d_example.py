"""Build the Graettinger, Iowa 1D-2D example: a small prairie town in a 100-year downpour.

    python scripts/build_graettinger_2d_example.py            # build from cached data and run
    python scripts/build_graettinger_2d_example.py --no-run   # write the model, skip the run

Built live for a stormwater master plan demonstration (16 December 2026) from public data only:

* Terrain: USGS 3DEP elevation (The National Map 3DEPElevation image service, NAVD88), at
  10 ft in EPSG:3417 (Iowa North, US ft) (``site-data/dem_raw.tif``, metres).
* Streets, buildings, rail, streams: OpenStreetMap (``site-data/osm.json``), (c) OpenStreetMap
  contributors, ODbL.
* Rain: NOAA Atlas 14, Volume 8, Version 2, 100-year 6-hour depth (6.05 in) at 43.2372 N
  94.7508 W, as a centre-peaked storm, falling directly on the 2D mesh (rain on grid).

Assumed, not real: the whole storm sewer network. Graettinger's pipes are not public, so one
is inferred: a pipe under every town street, draining along the streets to one outfall at the
nearest stream to the lowest street corner, sized by how much of town drains through it, 6 ft
deep where the ground allows. No infiltration on the mesh (frozen or saturated spring ground,
the worst case for a prairie town), no buildings cut from the mesh (they are very rough cells
instead), normal-depth outflow on every mesh edge. Screening only, not engineering work.
"""

from __future__ import annotations

import heapq
import json
import math
import os
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
NAME = "Graettinger_2D"
BASE = REPO / "examples" / NAME
TAG = os.environ.get("TAG", "")
OUT = BASE / "scenarios" / TAG if TAG else BASE
SITE = BASE / "site-data"
RUN = "--no-run" not in sys.argv
CRS = "EPSG:3417"
CENTER = (-94.7508, 43.2372)
CELL_FT = float(os.environ.get("CELL_FT", 50))
HALF_FT = float(os.environ.get("HALF_FT", 5200.0))         # half-width of the mesh square around town
RAIN_IN = float(os.environ.get("RAIN_IN", 6.05))  # Atlas 14 6-hr: 2-yr 2.34, 10-yr 3.53, 100-yr 6.05
PIPE_UP = float(os.environ.get("PIPE_UP", 1.0))   # scenario: every pipe this many times larger
RAIN_HOURS = 6
RUN_HOURS = 8
BUILDING_N = 0.30
EDGE_SLOPE = 0.002
COVER_FT = 6.0
MIN_COVER_FT = 3.0
MIN_SLOPE = 0.002
SEG_MAX_FT = 450.0
TOWN_HWY = {"residential", "tertiary", "secondary", "primary", "unclassified", "living_street"}


def to_xy():
    from pyproj import Transformer
    return Transformer.from_crs("EPSG:4326", CRS, always_xy=True)


def to_ll():
    from pyproj import Transformer
    return Transformer.from_crs(CRS, "EPSG:4326", always_xy=True)


def sample(z, T, xs, ys):
    c = (np.asarray(xs) - T.c) / T.a - 0.5
    r = (np.asarray(ys) - T.f) / T.e - 0.5
    c0 = np.clip(np.floor(c).astype(int), 0, z.shape[1] - 2)
    r0 = np.clip(np.floor(r).astype(int), 0, z.shape[0] - 2)
    fc = np.clip(c - c0, 0, 1)
    fr = np.clip(r - r0, 0, 1)
    return (z[r0, c0] * (1 - fc) * (1 - fr) + z[r0, c0 + 1] * fc * (1 - fr)
            + z[r0 + 1, c0] * (1 - fc) * fr + z[r0 + 1, c0 + 1] * fc * fr)


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    import rasterio
    from shapely.geometry import LineString, Point, Polygon
    from shapely.prepared import prep
    from shapely.ops import unary_union

    with rasterio.open(SITE / os.environ.get("DEM", "dem_raw.tif")) as s:
        z = s.read(1).astype("float64") / 0.3048006096  # m -> US ft
        T = s.transform
    tr = to_xy()
    cx, cy = tr.transform(*CENTER)
    osm = json.loads((SITE / "osm.json").read_text())["elements"]

    def xy(geom):
        xs, ys = tr.transform([g["lon"] for g in geom], [g["lat"] for g in geom])
        return list(zip(xs, ys))

    # ---------------- mesh area: a square around town, nudged to take in the nearest river
    rivers = [LineString(xy(e["geometry"])) for e in osm if e.get("tags", {}).get("waterway") in ("river", "stream", "canal", "ditch") and len(e.get("geometry", [])) > 1]
    AOI = (cx - HALF_FT, cy - HALF_FT, cx + HALF_FT, cy + HALF_FT)
    x0, y0, x1, y1 = AOI
    nx = int((x1 - x0) / CELL_FT) + 1
    ny = int((y1 - y0) / CELL_FT) + 1
    gx = x0 + np.arange(nx) * CELL_FT
    gy = y0 + np.arange(ny) * CELL_FT
    X, Y = np.meshgrid(gx, gy)
    verts = np.column_stack([X.ravel(), Y.ravel(), sample(z, T, X.ravel(), Y.ravel())])
    tris = []
    for iy in range(ny - 1):
        for ix in range(nx - 1):
            v00 = iy * nx + ix; v10 = v00 + 1; v01 = v00 + nx; v11 = v01 + 1
            tris += [(v00, v10, v11), (v00, v11, v01)] if (ix + iy) % 2 == 0 else [(v00, v10, v01), (v10, v11, v01)]
    tris = np.array(tris, dtype="int64")
    tcx = verts[tris, 0].mean(axis=1)
    tcy = verts[tris, 1].mean(axis=1)
    n = np.full(len(tris), 0.035)
    bld = [Polygon(xy(e["geometry"])) for e in osm if "building" in e.get("tags", {}) and len(e.get("geometry", [])) > 3]
    bld = [b if b.is_valid else b.buffer(0) for b in bld]
    if bld:
        pb = prep(unary_union(bld))
        inb = np.array([pb.contains(Point(a, b)) for a, b in zip(tcx, tcy)])
        n[inb] = BUILDING_N
    streets_poly = []
    for e in osm:
        t = e.get("tags", {})
        if t.get("highway") in TOWN_HWY | {"service"} and len(e.get("geometry", [])) > 1:
            streets_poly.append(LineString(xy(e["geometry"])).buffer(15))
    if streets_poly:
        ps = prep(unary_union(streets_poly))
        ins = np.array([ps.contains(Point(a, b)) for a, b in zip(tcx, tcy)])
        n[ins & (n < BUILDING_N)] = 0.016
    print(f"mesh: {len(verts)} vertices, {len(tris)} triangles, {int((n == BUILDING_N).sum())} building cells")

    # ---------------- inferred storm sewers under the town streets
    town = unary_union(bld).convex_hull.buffer(300) if bld else Point(cx, cy).buffer(3000)
    ways = [e for e in osm if e.get("tags", {}).get("highway") in TOWN_HWY and len(e.get("nodes", [])) > 1]
    use = defaultdict(int)
    pos = {}
    for e in ways:
        pts = xy(e["geometry"])
        for nid, p in zip(e["nodes"], pts):
            pos[nid] = p
            use[nid] += 1
    adj = defaultdict(list)
    for e in ways:
        ids = e["nodes"]
        keep = [i for i in range(len(ids)) if i in (0, len(ids) - 1) or use[ids[i]] > 1]
        for a, b in zip(keep, keep[1:]):
            path = [pos[ids[i]] for i in range(a, b + 1)]
            ln = LineString(path)
            if not town.contains(Point(path[0])) or not town.contains(Point(path[-1])):
                continue
            k = max(1, math.ceil(ln.length / SEG_MAX_FT))
            prev = ids[a]
            for j in range(1, k + 1):
                if j < k:
                    p = ln.interpolate(ln.length * j / k)
                    nid = f"{ids[a]}_{ids[b]}_{j}"
                    pos[nid] = (p.x, p.y)
                else:
                    nid = ids[b]
                seg_len = ln.length / k
                adj[prev].append((nid, seg_len))
                adj[nid].append((prev, seg_len))
                prev = nid
    # largest connected piece
    seen, comps = set(), []
    for s0 in adj:
        if s0 in seen:
            continue
        st, comp = [s0], []
        seen.add(s0)
        while st:
            u = st.pop(); comp.append(u)
            for v, _ in adj[u]:
                if v not in seen:
                    seen.add(v); st.append(v)
        comps.append(comp)
    comp = max(comps, key=len)
    ground = {k: float(sample(z, T, [pos[k][0]], [pos[k][1]])[0]) for k in comp}
    low = min(comp, key=lambda k: ground[k])
    # outfall: the nearest stream or river to the lowest street corner
    lp = Point(pos[low])
    near = min(rivers, key=lambda r: r.distance(lp)) if rivers else None
    if near is not None and near.distance(lp) < 3000:
        op = near.interpolate(near.project(lp))
        ofx, ofy = op.x, op.y
    else:
        ofx, ofy = pos[low][0] + 50, pos[low][1]
    # shortest-path tree toward the low corner
    dist = {low: 0.0}
    par = {}
    pq = [(0.0, low)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, 1e18):
            continue
        for v, w in adj[u]:
            if d + w < dist.get(v, 1e18):
                dist[v] = d + w; par[v] = (u, w); heapq.heappush(pq, (d + w, v))
    order = sorted(dist, key=lambda k: dist[k])
    up = defaultdict(int)
    for k in reversed(order):
        up[k] += 1
        if k in par:
            up[par[k][0]] += up[k]
    names = {k: f"J{i + 1}" for i, k in enumerate(order)}
    inv = {low: ground[low] - COVER_FT}
    for k in order[1:]:
        d, w = par[k]
        inv[k] = min(max(inv[d] + MIN_SLOPE * w, ground[k] - COVER_FT), ground[k] - MIN_COVER_FT)
    nodes = {names[k]: {"x": pos[k][0], "y": pos[k][1], "rim": ground[k], "inv": inv[k], "out": False} for k in order}
    og = float(sample(z, T, [ofx], [ofy])[0])
    olen = max(20.0, math.hypot(ofx - pos[low][0], ofy - pos[low][1]))
    oinv = min(og - 2.0, inv[low] - MIN_SLOPE * olen)
    nodes["OF1"] = {"x": ofx, "y": ofy, "rim": og, "inv": oinv, "out": True}

    def dia(c):
        for lim, d in ((5, 1.25), (15, 1.5), (40, 2.0), (80, 2.5), (150, 3.0), (300, 4.0)):
            if c < lim:
                return d
        return 5.0

    links = []
    for k in order[1:]:
        d, w = par[k]
        links.append({"id": f"C{len(links) + 1}", "u": names[k], "v": names[d], "len": max(w, 10.0), "d": dia(up[k]) * PIPE_UP,
                      "path": [pos[k], pos[d]]})
    links.append({"id": "C_OUT", "u": names[low], "v": "OF1", "len": olen, "d": dia(up[low]) * PIPE_UP, "path": [pos[low], (ofx, ofy)]})
    print(f"network: {len(nodes) - 1} junctions, {len(links)} pipes, outfall at ground {og:.1f} ft, invert {oinv:.1f} ft")

    # coupling: each junction to the nearest mesh vertex
    coupling = []
    for k, nd in nodes.items():
        if nd["out"]:
            continue
        ix = int(round((nd["x"] - x0) / CELL_FT)); iy = int(round((nd["y"] - y0) / CELL_FT))
        if 0 <= ix < nx and 0 <= iy < ny:
            coupling.append((iy * nx + ix, k))

    # boundary edges
    occ = {}
    for ti, (a, b, c) in enumerate(tris):
        for kk, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, kk))
    edges = sorted(v[0] for v in occ.values() if len(v) == 1)

    with open(OUT / f"{NAME}.2dm", "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n;; Generated by scripts/build_graettinger_2d_example.py (Saturday-SWMM)\n")
        f.write(f";; UNITS: US survey foot\n;; SOURCE_CRS: {CRS}\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{a:.1f} {b:.1f} {c:.2f}\n" for a, b, c in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {nn:.3f}\n" for (a, b, c), nn in zip(tris, n))
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD\n")
        f.writelines(f"{v}  {k}  0.65\n" for v, k in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        f.writelines(f"{ti} {kk} NORMAL_FLOW {EDGE_SLOPE}\n" for ti, kk in edges)

    # rain: centre-peaked 6-hour storm, 5-minute intensities
    m = RAIN_HOURS * 12
    kk = np.arange(m) + 0.5
    wgt = np.exp(-0.5 * ((kk - m / 2) / (m / 9)) ** 2)
    depth = RAIN_IN * wgt / wgt.sum()
    rain = []
    for i, dd in enumerate(depth):
        hh, mm = divmod(i * 5, 60)
        rain.append(f"RAIN100  {hh}:{mm:02d}  {dd * 12:.3f}")
    rain.append(f"RAIN100  {RAIN_HOURS}:00  0")

    L = ["[TITLE]", "Graettinger, Iowa 1D-2D demo: inferred storm sewers under the town streets, USGS 3DEP terrain,",
         "NOAA Atlas 14 100-year 6-hour rain on the mesh. Built from public data for a demonstration; not the city's model.", "",
         "[OPTIONS]", "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE",
         "LINK_OFFSETS         DEPTH", "MIN_SLOPE            0", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
         "START_DATE           06/01/2026", "START_TIME           00:00:00", "REPORT_START_DATE    06/01/2026",
         "REPORT_START_TIME    00:00:00", "END_DATE             06/01/2026", f"END_TIME             {RUN_HOURS:02d}:00:00",
         "SWEEP_START          01/01", "SWEEP_END            12/31", "DRY_DAYS             0",
         "REPORT_STEP          00:10:00", "WET_STEP             00:05:00", "DRY_STEP             00:05:00",
         "ROUTING_STEP         0:00:05", "RULE_STEP            00:00:00", "INERTIAL_DAMPING     PARTIAL",
         "NORMAL_FLOW_LIMITED  BOTH", "FORCE_MAIN_EQUATION  H-W", "VARIABLE_STEP        0.75", "LENGTHENING_STEP     2",
         "MIN_SURFAREA         12.566", "MAX_TRIALS           8", "HEAD_TOLERANCE       0.005", "SYS_FLOW_TOL         5",
         "LAT_FLOW_TOL         5", "MINIMUM_STEP         1", f"THREADS              {max(1, min(8, os.cpu_count() or 1))}", "",
         "[RAINGAGES]", ";;Name  Format     Interval  SCF  Source", "Atlas14  INTENSITY  0:05      1.0  TIMESERIES RAIN100", "",
         "[JUNCTIONS]", ";;Name  Elevation  MaxDepth  InitDepth  SurDepth  Aponded"]
    for k, nd in nodes.items():
        if not nd["out"]:
            L.append(f"{k:<10} {nd['inv']:.2f}  {max(1.0, nd['rim'] - nd['inv']):.2f}  0  0  0")
    L += ["", "[OUTFALLS]", ";;Name  Elevation  Type  Stage  Gated", f"OF1  {oinv:.2f}  FREE  NO", "",
          "[CONDUITS]", ";;Name  From  To  Length  Roughness  InOffset  OutOffset  InitFlow  MaxFlow"]
    L += [f"{l['id']:<8} {l['u']:<8} {l['v']:<8} {l['len']:.1f}  0.013  0  0  0  0" for l in links]
    L += ["", "[XSECTIONS]", ";;Link  Shape  Geom1  Geom2  Geom3  Geom4  Barrels"]
    L += [f"{l['id']:<8} CIRCULAR  {l['d']:.2f}  0  0  0  1" for l in links]
    L += ["", "[TIMESERIES]", f";; NOAA Atlas 14 Vol 8 v2, 6-hr storm, {RAIN_IN} in at Graettinger, centre-peaked (assumed shape), in/hr; pipes x{PIPE_UP:g}"] + rain
    L += ["", "[REPORT]", "INPUT      NO", "CONTROLS   NO", "SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL", "",
          "[MAP]", f"DIMENSIONS {x0:.0f} {y0:.0f} {x1:.0f} {y1:.0f}", "Units      Feet", "",
          "[COORDINATES]", ";;Node  X  Y"]
    L += [f"{k:<10} {nd['x']:.2f} {nd['y']:.2f}" for k, nd in nodes.items()]
    L += ["", "[SYMBOLS]", f"Atlas14  {cx:.2f} {cy:.2f}", "",
          "[2D_OPTIONS]", "REPORT_2D              YES", f"OUTPUT_FILE            {NAME}.2d.h5",
          "RAINFALL_MODE          NATURAL_NEIGHBOUR", "COUPLING_AREA          AUTO", "DRY_DEPTH              0.003",
          "MAX_TIMESTEP           10", "CELL_CLOSURE           VFR", "FACE_RECONSTRUCTION    VFR_FACE", "",
          "[2D_MESH_FILE]", f"FILE  {NAME}.2dm", ""]
    (OUT / f"{NAME}.inp").write_text("\n".join(L), newline="\n") if False else (OUT / f"{NAME}.inp").write_text("\n".join(L))

    # GIS for the web page, lon/lat
    tl = to_ll()
    feats = []
    for l in links:
        (ax, ay), (bx, by) = l["path"]
        (lo1, la1), (lo2, la2) = [tl.transform(ax, ay), tl.transform(bx, by)]
        feats.append({"type": "Feature", "properties": {"id": l["id"], "kind": "pipe", "diameter_in": round(l["d"] * 12), "length_ft": round(l["len"])},
                      "geometry": {"type": "LineString", "coordinates": [[round(lo1, 6), round(la1, 6)], [round(lo2, 6), round(la2, 6)]]}})
    lo, la = tl.transform(ofx, ofy)
    feats.append({"type": "Feature", "properties": {"id": "OF1", "kind": "outfall", "invert_ft": round(oinv, 1)}, "geometry": {"type": "Point", "coordinates": [round(lo, 6), round(la, 6)]}})
    (OUT / "gis").mkdir(parents=True, exist_ok=True)
    (OUT / "gis" / "network.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    (OUT / "build_summary.json").write_text(json.dumps({"vertices": len(verts), "triangles": len(tris), "junctions": len(nodes) - 1,
                                                         "conduits": len(links), "aoi": AOI, "cell_ft": CELL_FT}, indent=2))
    if RUN:
        from openswmm.engine import Solver
        inp = OUT / f"{NAME}.inp"
        t0 = time.time()
        with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
            last = 0
            while True:
                el = s.step()
                if not el or el.total_seconds() <= 0:
                    break
                if time.time() - last > 30:
                    last = time.time(); print(f"  {el} ({time.time() - t0:.0f} s)", flush=True)
        print(f"ran in {time.time() - t0:.0f} s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
