"""Build the Northern Liberties roofs example: what blue/green roofs do for street flooding.

    python scripts/build_northern_liberties_roofs_example.py            # build, run all nine (three scenarios, three storms) and package
    python scripts/build_northern_liberties_roofs_example.py --fetch    # download the city data and lidar again
    python scripts/build_northern_liberties_roofs_example.py --no-run   # write the models only
    python scripts/build_northern_liberties_roofs_example.py --package  # package the runs that are there for the online viewer

About 170 acres of Northern Liberties and Old Kensington, Philadelphia: the bowl of the buried
Cohocksink Creek around N American and Wildey streets, which floods in cloudbursts.

* Real (public data): building footprints, street centrelines, the USGS 1 m lidar ground,
  NLCD imperviousness, the NOAA Atlas 14 rainfall depths.
* Assumed: every sewer. The city's pipes are not public, so there is one under each street,
  sized by the rational method for the 5-year storm like the citywide example, draining to one
  trunk and a Delaware River outfall. The 1,000 acres upstream are left out: the trunk is sized
  for this area alone. Sanitary flow is left out too.

Three scenarios, the same in every way but the roofs of the buildings over ROOF_MIN_FT2:

* Existing roofs: rain runs straight to the sewer.
* Green roofs: 6 in of growing media.
* Blue/green roofs: the same 6 in of growing layers over a 2 in storage layer with a restricted drain.

LIDs cover LID_SHARE of each roof; the rest of the roof (equipment, edges) drains onto them.
Illustrative values, not a design. Needs OpenSWMM 6 for the 2D surface.
"""

from __future__ import annotations

import gzip
import heapq
import json
import math
import re
import shutil
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "scripts")]
NAME = "Northern_Liberties_Roofs"
EX = ROOT / "examples" / NAME
SRC = EX / "source"
NLCD = ROOT / "examples" / "Philadelphia_Citywide" / "source" / "nlcd_2021_impervious.tif"

#: The model area, EPSG:2272 ft: the bowl, the slopes that drain to it, and the bluff on its south side.
AOI = [
    (2698200, 241150), (2698050, 243750), (2699500, 243700), (2700450, 243300), (2701000, 243000),
    (2701000, 241050), (2700350, 240950), (2699900, 240750), (2699300, 240750), (2698700, 241000),
]
#: Where the trunk leaves the area (Laurel St, toward the river) and its outfall.
OUTLET_XY = (2700500.0, 241050.0)
OUTFALL_XY = (2701990.0, 240450.0)
#: Mean higher high water at the Philadelphia tide gauge (8545240), ft NAVD88, rounded.
TAILWATER_FT = 3.5

ROOF_MIN_FT2 = 2500.0
LID_SHARE = 0.80

# ---- sewers (assumed)
SEWER_CLASSES = {2, 3, 4, 5, 6, 12}
MAX_SPACING_FT = 350.0
COVER_FT = 5.0
SMIN = 0.002
N_PIPE = 0.015
SIZES_FT = [1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 9, 10, 11, 12]

# ---- 2D surface
CELL_MAX_FT = 32.0
CELL_MIN_FT = 14.0
N_STREET = 0.02
EDGE_SLOPE = 0.005

# ---- storms: NOAA Atlas 14 24-hour depths (in) at 39.965, -75.142, NRCS Type II
STORMS = {2: 3.27, 10: 4.86, 100: 7.82}
MODEL_STORM = 10
AFTER_HOURS = 0
#: SCS Type II 24-hour mass curve (as in frontend/src/lib/storm/curves.ts).
TYPE_II = [
    (4, 0, 0.01, 0.0005, 0), (8, 0.008, 0.006, 0.001, 0), (9, 0.264, -0.058, 0.005, 0), (9.5, -0.141, 0.032, 0, 0),
    (10, 0.581, -0.12, 0.008, 0), (10.5, 0.981, -0.2, 0.012, 0), (11, 1.863, -0.368, 0.02, 0),
    (11.5, 5.251, -0.984, 0.048, 0), (11.75, 155.487, -27.112, 1.184, 0), (11.903, 446.7068, -76.68133, 3.293333, 0),
    (12, -1081.029, 180.081, -7.495, 0), (12.5, -18.165, 2.937, -0.114, 0), (13, -4.415, 0.737, -0.026, 0),
    (13.5, -2.387, 0.425, -0.014, 0), (14, -1.658, 0.317, -0.01, 0), (16, -0.384, 0.135, -0.0035, 0),
    (20, 0.192, 0.063, -0.00125, 0), (24, 0.592, 0.023, -0.00025, 0),
]

# ---- roofs. Layers as SWMM LID units (in, in/hr). Both start halfway between wilting point and
# field capacity. The storage layer is drawn twice as thick at a void ratio of 0.98 (half voids),
# so it holds 2.2 in of water.
LIDS = {
    "GreenRoof": [
        "GreenRoof        GR",
        "GreenRoof        SURFACE      0      0.98   0.1    1      5",
        "GreenRoof        SOIL         6      0.53   0.36   0.05   34.7   55     2.0",
        "GreenRoof        DRAINMAT     0.67   0.98   0.03",
    ],
    "BlueGreenRoof": [
        "BlueGreenRoof    BC",
        "BlueGreenRoof    SURFACE      0      0.98   0.1    1      5",
        "BlueGreenRoof    SOIL         6      0.67   0.58   0.05   34.7   55     2.0",
        "BlueGreenRoof    STORAGE      4.4    0.98   0      0",
        "BlueGreenRoof    DRAIN        0.0601 0.5    0      6",
    ],
}
INIT_SAT = {"GreenRoof": round(50 * (0.36 - 0.05) / (0.53 - 0.05), 1), "BlueGreenRoof": round(50 * (0.58 - 0.05) / (0.67 - 0.05), 1)}
FLOW_LENGTH_FT = 39.4

SCENARIOS = [
    ("base", "Existing roofs", None, None, "The neighborhood as it is: roofs drain straight to the sewer."),
    ("s-green", "Green roofs", "green", "GreenRoof", "Every building over 2,500 ft² gets a green roof: 6 in of growing media on 80% of the roof."),
    ("s-blue-green", "Blue/green roofs", "blue-green", "BlueGreenRoof",
     "The same roofs, the same 6 in of growing layers, over a 2 in storage layer with a restricted drain."),
]


# ---------------------------------------------------------------- data
def fetch() -> None:
    import build_exton_2d_example as ex2d
    import build_philly_citywide_example as phl

    SRC.mkdir(parents=True, exist_ok=True)
    xs, ys = [p[0] for p in AOI], [p[1] for p in AOI]
    box = (min(xs) - 200, min(ys) - 200, max(xs) + 200, max(ys) + 200)

    def layer(service: str, keep: tuple[str, ...]) -> list[dict]:
        out, off = [], 0
        while True:
            fs = json.loads(phl._get(f"{phl.PHL}/{service}/FeatureServer/0/query", {
                "where": "1=1", "geometry": ",".join(map(str, box)), "geometryType": "esriGeometryEnvelope", "inSR": "2272",
                "outFields": "*", "outSR": "2272", "f": "geojson", "resultOffset": off, "resultRecordCount": 2000, "orderByFields": "objectid"}))["features"]
            out += [{"type": "Feature", "properties": {k: f["properties"].get(k) for k in keep}, "geometry": f["geometry"]} for f in fs if f.get("geometry")]
            off += len(fs)
            if len(fs) < 2000:
                return out

    def slim(o):
        return [slim(v) for v in o] if isinstance(o, list) else round(o, 1)

    for svc, fname, keep in (("LI_BUILDING_FOOTPRINTS", "buildings", ("objectid", "address", "approx_hgt")), ("Street_Centerline", "streets", ("class", "stname"))):
        fs = layer(svc, keep)
        for f in fs:
            f["geometry"]["coordinates"] = slim(f["geometry"]["coordinates"])
        phl.write_fc(SRC / f"{fname}.geojson", fs)
        print(f"  {fname}: {len(fs):,}")
    ex2d.LIDAR_TILES = ("x48y443",)
    ex2d.fetch_lidar(SRC / "usgs_3dep_lidar_5ft.tif", box)


def features(name: str):
    from shapely.geometry import shape

    return [(shape(f["geometry"]).buffer(0) if "Polygon" in f["geometry"]["type"] else shape(f["geometry"]), f["properties"])
            for f in json.loads((SRC / f"{name}.geojson").read_text())["features"]]


def ground(xs, ys) -> np.ndarray:
    import rasterio

    with rasterio.open(SRC / "usgs_3dep_lidar_5ft.tif") as s:
        return np.array([v[0] for v in s.sample(zip(xs, ys))], dtype=float)


# ---------------------------------------------------------------- sewers
def sewer_tree(aoi):
    """One sewer under each street, as a tree of cheapest (short, downhill) routes to the outlet."""
    adj: dict[tuple, dict[tuple, float]] = defaultdict(dict)
    street: dict[tuple, str] = {}
    inner = aoi.buffer(-15)
    for g, p in features("streets"):
        if p["class"] not in SEWER_CLASSES:
            continue
        for line in getattr(g, "geoms", [g]):
            if not (inner.contains(line.interpolate(0)) and inner.contains(line.interpolate(1, normalized=True))):
                continue
            n = max(1, math.ceil(line.length / MAX_SPACING_FT))
            pts = [line.interpolate(k / n, normalized=True) for k in range(n + 1)]
            keys = [(round(q.x), round(q.y)) for q in pts]
            for a, b in zip(keys, keys[1:]):
                if a != b:
                    adj[a][b] = adj[b][a] = math.dist(a, b)
                    street[a] = street[b] = p["stname"]
    pts = list(adj)
    z = dict(zip(pts, ground([p[0] for p in pts], [p[1] for p in pts])))
    root = min(pts, key=lambda p: math.dist(p, OUTLET_XY))
    dist, down, heap = {root: 0.0}, {}, [(0.0, root)]
    while heap:
        d, v = heapq.heappop(heap)
        if d > dist[v]:
            continue
        for u, length in adj[v].items():  # water runs u -> v
            c = d + length * (1 + 60 * max(0.0, (z[v] - z[u]) / length))
            if c < dist.get(u, 1e18):
                dist[u], down[u] = c, v
                heapq.heappush(heap, (c, u))
    order = sorted(dist, key=lambda p: -dist[p])  # upstream first
    # drop manholes closer than 40 ft to the next one down: they'd leave sliver cells and tiny pipes
    for p in list(order):
        q = down.get(p)
        if q and math.dist(p, q) < 40:
            for u in [u for u, v in down.items() if v == p]:
                down[u] = q
            del down[p]
            order.remove(p)
    names = {p: f"MH{i + 1:03d}" for i, p in enumerate(reversed(order))}
    return order, down, names, z, street, root


def grade_and_size(order, down, names, z, ca_local):
    from build_philly_citywide_example import design_intensity

    ca, tc = defaultdict(float), defaultdict(lambda: 10.0)
    dia_in, inv_in = defaultdict(float), {}
    pipes, inv = [], {}
    for p in order:
        ca[p] += ca_local[names[p]]
        q = ca[p] * design_intensity(tc[p])
        dn = down.get(p, OUTFALL_XY)
        length = math.dist(p, dn)
        zd = z[dn] if dn in z else None
        top_in = inv_in.get(p, 1e9)
        for d in SIZES_FT:
            if d < dia_in[p]:
                continue
            up = min(z[p] - COVER_FT - d, top_in)
            lo = min(up - SMIN * length, (zd - COVER_FT - d) if zd is not None else 1e9)
            s = (up - lo) / length
            if 1.486 / N_PIPE * math.pi * d * d / 4 * (d / 4) ** (2 / 3) * math.sqrt(s) >= q:
                break
        inv[p] = min(inv.get(p, 1e9), up)
        pipes.append({"a": p, "b": dn, "len": length, "d": d, "up": up, "lo": lo, "q": q})
        if zd is not None:
            ca[dn] += ca[p]
            tc[dn] = max(tc[dn], tc[p] + length / 3.0 / 60)
            dia_in[dn] = max(dia_in[dn], d)
            inv_in[dn] = min(inv_in.get(dn, 1e9), lo)
    return pipes, inv


# ---------------------------------------------------------------- mesh
def build_mesh(aoi, manholes):
    """Streets and yards with the buildings cut out."""
    from shapely.geometry import Point, Polygon
    from shapely.ops import unary_union

    from app.services import meshkit_adapter as mk
    from build_exton_2d_example import boundary_edges

    b = unary_union([g for g, _ in features("buildings") if g.intersects(aoi)])
    b = b.buffer(7, join_style=2).buffer(-7, join_style=2)  # party walls and gaps too narrow to mesh
    b = b.difference(unary_union([Point(m).buffer(20) for m in manholes]))
    free = aoi.difference(b).buffer(-5, join_style=2).buffer(5, join_style=2).intersection(aoi)
    free = max(getattr(free, "geoms", [free]), key=lambda g: g.area)
    free = Polygon(free.exterior, [r for r in free.interiors if Polygon(r).area > 500]).simplify(4)
    free = max(getattr(free.buffer(0), "geoms", [free.buffer(0)]), key=lambda g: g.area)
    fixed = [m for m in manholes if free.buffer(-6).contains(Point(m))]
    ft = 0.3048006096
    out = mk.run(mk.MeshJob(
        outer=list(free.exterior.coords), holes=[list(r.coords) for r in free.interiors], max_size=CELL_MAX_FT, min_size=CELL_MIN_FT,
        near_size=22.0, fixed_points=fixed, gradation=0.3, horizontal_metres_per_unit=ft, vertical_metres_per_unit=ft, crs="EPSG:2272"))
    for w in out.warnings:
        print("  MeshKit:", w)
    xy = np.asarray(out.vertices, float)[:, :2]
    tris = np.asarray(out.triangles, "int64")
    verts = np.column_stack([xy, ground(xy[:, 0], xy[:, 1])])
    # Water leaves over the outer edge of the area only, not through the buildings.
    rim = aoi.exterior.buffer(3)
    edges = []
    for t, e in boundary_edges(tris):
        i, j = [tris[t][k] for k in range(3) if k != e]
        if rim.contains(Point((xy[i] + xy[j]) / 2)):
            edges.append((t, e))
    return verts, tris, edges, dict(zip(fixed, out.fixed_vertex))


def write_2dm(path: Path, verts, tris, coupling, edges) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(f";; OpenSWMM 2D Mesh File\n;; Source project: {NAME}.inp\n;; Generated by scripts/{Path(__file__).name} (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {N_STREET}\n" for a, b, c in tris)
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD\n")
        f.writelines(f"{v}  {n}  0.65\n" for v, n in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        f.writelines(f"{t} {e} NORMAL_FLOW {EDGE_SLOPE}\n" for t, e in edges)


# ---------------------------------------------------------------- the model
def geometry():
    """Everything the three scenarios share."""
    import rasterio
    from pyproj import Transformer
    from scipy.spatial import cKDTree
    from shapely import voronoi_polygons
    from shapely.geometry import MultiPoint, Polygon
    from shapely.strtree import STRtree

    aoi = Polygon(AOI)
    order, down, names, z, street, root = sewer_tree(aoi)
    xy = np.array(order, float)
    tree = cKDTree(xy)

    roofs, small = [], defaultdict(float)
    for g, p in features("buildings"):
        if not aoi.contains(g.centroid):
            continue
        g = max(getattr(g, "geoms", [g]), key=lambda q: q.area)
        c = g.representative_point()
        mh = names[order[tree.query((c.x, c.y))[1]]]
        if g.area >= ROOF_MIN_FT2:
            roofs.append({"g": g, "mh": mh, "area": g.area, "address": p.get("address") or ""})
        else:
            small[mh] += g.area
    roofs.sort(key=lambda r: -r["area"])
    for i, r in enumerate(roofs):
        r["name"] = f"ROOF{i + 1:03d}"

    cells = list(voronoi_polygons(MultiPoint(xy), extend_to=aoi).geoms)
    idx = STRtree(cells)
    from shapely.geometry import Point
    big = STRtree([r["g"] for r in roofs])
    tr = Transformer.from_crs("EPSG:2272", rasterio.open(NLCD).crs, always_xy=True)
    subs = []
    with rasterio.open(NLCD) as s:
        band = s.read(1)
        for p in order:
            c = next(cells[k] for k in idx.query(Point(p)) if cells[k].covers(Point(p))).intersection(aoi)
            c = max(getattr(c, "geoms", [c]), key=lambda q: q.area)
            roof_here = sum(roofs[k]["g"].intersection(c).area for k in big.query(c))
            area = max(c.area - roof_here, 200.0)
            x0, y0, x1, y1 = c.bounds
            gx, gy = np.meshgrid(np.linspace(x0, x1, 7), np.linspace(y0, y1, 7))
            X, Y = tr.transform(gx.ravel(), gy.ravel())
            r, k = rasterio.transform.rowcol(s.transform, X, Y)
            v = band[np.clip(r, 0, s.height - 1), np.clip(k, 0, s.width - 1)].astype(float)
            imp = float(np.mean(v[v <= 100])) if (v <= 100).any() else 80.0
            subs.append({"name": names[p].replace("MH", "ST"), "mh": names[p], "g": c, "area": area,
                         "imp": min(99.0, max(imp, 100 * min(1.0, small[names[p]] / area)))})
    ca = defaultdict(float)
    for s in subs:
        ca[s["mh"]] += (0.25 + 0.65 * s["imp"] / 100) * s["area"] / 43560
    for r in roofs:
        ca[r["mh"]] += 0.90 * r["area"] / 43560
    pipes, inv = grade_and_size(order, down, names, z, ca)
    return {"aoi": aoi, "order": order, "names": names, "z": z, "street": street, "roofs": roofs, "subs": subs, "pipes": pipes, "inv": inv}


def ring(g, tol: float):
    g = g.simplify(tol)
    return [(x, y) for x, y in list(g.exterior.coords)[:-1]]


def inp_text(G, lid: str | None, mesh_ref: str) -> str:
    """The model with ``lid`` on the target roofs."""
    N, z = G["names"], G["z"]
    subs, areas, infil, usage, polys, tags = [], [], [], [], [], []
    for s in G["subs"]:
        subs.append(f"{s['name']:<12} RG   {s['mh']:<8} {s['area'] / 43560:<9.4f} {s['imp']:<6.1f} {s['area'] / 100:<8.0f} 1.5  0")
        areas.append(f"{s['name']:<12} 0.015  0.15  0.05  0.15  25  OUTLET")
        infil.append(f"{s['name']:<12} 2.0  0.3  4  7  0")
        polys += [f"{s['name']:<12} {x:.1f} {y:.1f}" for x, y in ring(s["g"], 1)]
        tags.append(f"Subcatch   {s['name']:<12} Street_block")
    for r in G["roofs"]:
        n = r["name"]
        subs.append(f"{n:<12} RG   {r['mh']:<8} {r['area'] / 43560:<9.4f} 100    {r['area'] / FLOW_LENGTH_FT:<8.0f} 1.5  0")
        areas.append(f"{n:<12} 0.012  0.1   0.05  0.1   25  OUTLET")
        infil.append(f"{n:<12} 2.0  0.3  4  7  0")
        polys += [f"{n:<12} {x:.1f} {y:.1f}" for x, y in ring(r["g"], 2)]
        tags.append(f"Subcatch   {n:<12} {lid or 'Large_roof'}")
        if lid:
            a = LID_SHARE * r["area"]
            usage.append(f"{n:<12} {lid:<14} 1  {a:<10.0f} {a / FLOW_LENGTH_FT:<8.0f} {INIT_SAT[lid]}  100  0")
    juncs = [f"{N[p]:<8} {G['inv'][p]:<8.2f} {z[p] - G['inv'][p]:<8.2f} 0  0  0" for p in G["order"]]
    cond, xsec = [], []
    for p in G["pipes"]:
        nm = N[p["a"]].replace("MH", "P")
        cond.append(f"{nm:<8} {N[p['a']]:<8} {N.get(p['b'], 'OF_DELAWARE'):<12} {p['len']:<8.1f} {N_PIPE}  {p['up']:.2f}  {p['lo']:.2f}  0  0")
        xsec.append(f"{nm:<8} CIRCULAR  {p['d']:<6g} 0  0  0  1")
    of_inv = min(p["lo"] for p in G["pipes"] if p["b"] == OUTFALL_XY)
    tags += [f"Node       {N[p]:<12} {G['street'][p].replace(' ', '_')}" for p in G["order"]]
    xs, ys = [p[0] for p in AOI] + [OUTFALL_XY[0]], [p[1] for p in AOI] + [OUTFALL_XY[1]]
    label = {None: "existing roofs", "GreenRoof": "green roofs", "BlueGreenRoof": "blue/green roofs"}[lid]
    sec = [
        ("TITLE", [
            f"Northern Liberties and Old Kensington, Philadelphia: street flooding with {label} on the {len(G["roofs"])} buildings over {ROOF_MIN_FT2:,.0f} ft2.",
            "Buildings, streets, ground and rainfall are public data; the sewers are ASSUMED (5-year rational sizing).",
            "A demonstration, not the city's model and not a design. Needs OpenSWMM 6 for the 2D surface."]),
        ("OPTIONS", [
            "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE", "LINK_OFFSETS         ELEVATION",
            "MIN_SLOPE            0", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
            "START_DATE           06/01/2025", "START_TIME           00:00:00", "REPORT_START_DATE    06/01/2025", "REPORT_START_TIME    00:00:00",
            "END_DATE             06/02/2025", f"END_TIME             {AFTER_HOURS:02d}:00:00", "SWEEP_START          01/01", "SWEEP_END            12/31", "DRY_DAYS             3",
            "REPORT_STEP          00:05:00", "WET_STEP             00:01:00", "DRY_STEP             00:05:00", "ROUTING_STEP         0:00:05",
            "INERTIAL_DAMPING     PARTIAL", "NORMAL_FLOW_LIMITED  BOTH", "FORCE_MAIN_EQUATION  H-W", "VARIABLE_STEP        0.75", "LENGTHENING_STEP     5",
            "MIN_SURFAREA         12.566", "MAX_TRIALS           8", "HEAD_TOLERANCE       0.005", "SYS_FLOW_TOL         5", "LAT_FLOW_TOL         5",
            "MINIMUM_STEP         0.5", "THREADS              4"]),
        ("EVAPORATION", ["CONSTANT         0.0", "DRY_ONLY         NO"]),
        ("RAINGAGES", [";;Name  Format  Interval  SCF  Source", f"RG  VOLUME  0:05  1.0  TIMESERIES  {MODEL_STORM}-year"]),
        ("TIMESERIES", [f";;NOAA Atlas 14 {MODEL_STORM}-year 24-hour, {STORMS[MODEL_STORM]} in, NRCS Type II, in per 5 minutes",
                        *(f"{MODEL_STORM}-year  {k // 12}:{k % 12 * 5:02d}  {v:.4f}" for k, v in enumerate(hyetograph(MODEL_STORM)))]),
        ("SUBCATCHMENTS", [";;Name       Gage Outlet   Area(ac)  %Imp   Width    %Slope CurbLen", *subs]),
        ("SUBAREAS", [";;Name       N-Imp  N-Perv S-Imp S-Perv %Zero RouteTo", *areas]),
        ("INFILTRATION", [";;Name       Max  Min  Decay DryTime MaxInfil", *infil]),
    ]
    if lid:
        sec += [("LID_CONTROLS", [";;Name           Type/Layer   Parameters", *LIDS[lid]]),
                ("LID_USAGE", [";;Subcatch   LID            No Area(ft2)  Width    InitSat FromImp ToPerv", *usage])]
    sec += [
        ("JUNCTIONS", [";;Name   Invert   MaxDepth InitD SurD Aponded", *juncs]),
        ("OUTFALLS", [f"OF_DELAWARE  {of_inv:.2f}  FIXED  {TAILWATER_FT}  NO"]),
        ("CONDUITS", [";;Name   From     To           Length   N      InOff  OutOff InitQ MaxQ", *cond]),
        ("XSECTIONS", [";;Link   Shape     Geom1  2  3  4  Barrels", *xsec]),
        ("REPORT", ["SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL"]),
        ("TAGS", tags),
        ("MAP", [f"DIMENSIONS {min(xs) - 100} {min(ys) - 100} {max(xs) + 100} {max(ys) + 100}", "Units      Feet"]),
        ("COORDINATES", [f"{N[p]:<12} {p[0]} {p[1]}" for p in G["order"]] + [f"OF_DELAWARE  {OUTFALL_XY[0]} {OUTFALL_XY[1]}"]),
        ("POLYGONS", polys),
        ("SYMBOLS", [f"RG  {min(xs)}  {max(ys)}"]),
        ("2D_OPTIONS", ["REPORT_2D              YES", f"OUTPUT_FILE            {NAME}.2d.h5", "RAINFALL_MODE          NONE", "COUPLING_AREA          AUTO",
                        "DRY_DEPTH              0.003", "MAX_TIMESTEP           10", "CELL_CLOSURE           VFR", "FACE_RECONSTRUCTION    VFR_FACE"]),
        ("2D_MESH_FILE", [f"FILE  {mesh_ref}"]),
    ]
    return "\n\n".join(f"[{k}]\n" + "\n".join(v) for k, v in sec) + "\n"


# ---------------------------------------------------------------- storms, files, runs
def type_ii(t: float) -> float:
    if t >= 24:
        return 1.0
    _, a, b, c, d = next(s for s in TYPE_II if t <= s[0] + 1e-9)
    return a + t * (b + t * (c + t * d))


def storm_id(yr: int) -> str:
    return f"{yr}-year-24-hour"


def hyetograph(yr: int) -> list[float]:
    """Rain (in) in each 5 minutes of the storm."""
    cum = [type_ii(k / 12) * STORMS[yr] for k in range(289)]
    return [b - a for a, b in zip(cum, cum[1:])]


def write_storms() -> None:
    """The storm library: every storm but the model's own rainfall."""
    d = EX / "storms"
    d.mkdir(parents=True, exist_ok=True)
    rows = []
    for yr, depth in STORMS.items():
        if yr == MODEL_STORM:
            continue
        (d / f"{storm_id(yr)}.dat").write_text("".join(
            f"STORM\t2025\t6\t1\t{k // 12}\t{k % 12 * 5}\t{v:.4f}\n" for k, v in enumerate(hyetograph(yr))))
        rows.append({"id": storm_id(yr), "name": f"{yr}-year 24-hour", "kind": "design", "file": f"{storm_id(yr)}.dat", "station": "STORM", "format": "VOLUME",
                     "interval": "0:05", "units": "IN", "start": "2025-06-01T00:00", "end": "2025-06-02T00:00", "after_hours": float(AFTER_HOURS), "total": depth,
                     "return_period": yr, "duration_hr": 24, "note": f"NOAA Atlas 14 {yr}-year 24-hour {depth} in at Northern Liberties, NRCS Type II", "created": "2026-12-22T00:00:00"})
    (d / "storms.json").write_text(json.dumps({"version": 1, "storms": rows}, indent=2) + "\n")


def write_gis(G) -> None:
    """Map layers, saved the way the app saves them: the large roofs, the other buildings, street names."""
    from pyproj import Transformer
    from shapely.geometry import mapping
    from shapely.ops import transform

    tr = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True).transform

    def feat(g, props):
        m = mapping(transform(tr, g))
        m["coordinates"] = json.loads(json.dumps(m["coordinates"]), parse_float=lambda v: round(float(v), 7))
        return {"type": "Feature", "properties": props, "geometry": m}

    others = [g for g, _ in features("buildings") if G["aoi"].contains(g.centroid) and g.area < ROOF_MIN_FT2]
    labels, used = [], set()
    for g, p in sorted(features("streets"), key=lambda f: -f[0].length):
        c = g.interpolate(0.5, normalized=True)
        if p["stname"] and p["class"] in SEWER_CLASSES and p["stname"] not in used and G["aoi"].contains(c):
            used.add(p["stname"])
            labels.append(feat(c, {"name": p["stname"].title()}))
    specs = [
        ("other_buildings", "Other buildings", [feat(g, {}) for g in others], {"color": "#a8adb5", "fill_opacity": 0.8, "line_width": 0.4}),
        ("large_roofs", "Roofs over 2,500 ft²", [feat(r["g"], {"roof": r["name"], "address": r["address"], "area_ft2": round(r["area"])}) for r in G["roofs"]],
         {"color": "#2c9fb8", "fill_opacity": 0.9, "line_width": 0.8}),
        ("street_names", "Street names", labels, {"color": "#1f2937", "point_radius": 0, "label_field": "name"}),
    ]
    g = EX / "gis"
    (g / "source").mkdir(parents=True, exist_ok=True)
    (g / "preview").mkdir(parents=True, exist_ok=True)
    rows = []
    for z, (key, name, fs, style) in enumerate(specs):
        lid = f"vec_{key}"
        text = json.dumps({"type": "FeatureCollection", "features": fs}, separators=(",", ":"))
        for sub in ("source", "preview"):
            (g / sub / f"{lid}.geojson").write_text(text)
        flat = np.array(re.findall(r"\[(-[\d.]+),([\d.]+)\]", text), float)
        types = sorted({f["geometry"]["type"] for f in fs})
        meta = {"feature_count": len(fs), "geometry_types": types, "source_crs": "EPSG:4326", "crs": "EPSG:2272", "vertex_count": len(flat), "warning": None}
        (g / "preview" / f"{lid}_meta.json").write_text(json.dumps(meta, indent=2) + "\n")
        rows.append({
            "id": lid, "name": name, "type": "vector", "crs": "EPSG:2272", "source_crs": "EPSG:4326", "visible": True, "opacity": 0.9, "z_order": z,
            "bounds": {"west": flat[:, 0].min(), "south": flat[:, 1].min(), "east": flat[:, 0].max(), "north": flat[:, 1].max()},
            "feature_count": len(fs), "geometry_types": types, "fields": list(fs[0]["properties"]), "warning": None,
            "source_rel": f"source/{lid}.geojson", "preview_rel": f"preview/{lid}.geojson", "meta_rel": f"preview/{lid}_meta.json", "style": style})
    (g / "layers.json").write_text(json.dumps({"layers": rows}, indent=2, ensure_ascii=False) + "\n")


def write():
    write_storms()
    G = geometry()
    write_gis(G)
    verts, tris, edges, at = build_mesh(G["aoi"], G["order"])
    coupling = [(v, G["names"][p]) for p, v in at.items()]
    for p, v in at.items():  # the street over a manhole is its rim
        verts[v, 2] = G["z"][p]
    write_2dm(EX / f"{NAME}.2dm", verts, tris, coupling, edges)
    R = G["roofs"]
    print(f"  {G['aoi'].area / 43560:.0f} ac, {len(G['order'])} manholes ({len(coupling)} coupled), {len(R)} large roofs of {sum(r['area'] for r in R) / 43560:.1f} ac")
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} cells, {len(edges)} outflow edges; trunk {G['pipes'][-1]['d']} ft")
    paths = {}
    for sid, _, folder, lid, _ in SCENARIOS:
        p = EX / f"{NAME}.inp" if folder is None else EX / "scenarios" / folder / f"{NAME}.inp"
        p.parent.mkdir(parents=True, exist_ok=True)
        up = "" if folder is None else "../../"
        p.write_text(inp_text(G, lid, f"{up}{NAME}.2dm"), newline="\n")
        paths[sid] = p
    (EX / "scenarios.json").write_text(json.dumps({"version": 1, "scenarios": [
        {"id": sid, "name": nm, "parent": None if sid == "base" else "base", "inp": str(paths[sid].relative_to(EX)), "created": "2026-12-22T00:00:00+00:00", "description": desc}
        for sid, nm, _, _, desc in SCENARIOS]}, indent=2, ensure_ascii=False) + "\n")
    (EX / "saturday-swmm-project.json").write_text((ROOT / "examples" / "Exton_2D" / "saturday-swmm-project.json").read_text())
    return paths, G


def run(inp: Path) -> float:
    from openswmm.engine import Solver

    t0 = time.time()
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        while True:
            e = s.step()
            if not e or e.total_seconds() <= 0:
                break
    print(f"  ran {inp.relative_to(EX)} in {time.time() - t0:.0f} s")
    return time.time() - t0


def runs(paths: dict[str, Path]) -> list[tuple[str, str | None, Path, str]]:
    """(scenario, library storm or None for the model's own, .inp, viewer suffix) of the nine runs."""
    from build_blue_green_roof_example import storm_cell

    out = []
    for sid, _, folder, _, _ in SCENARIOS:
        for yr in STORMS:
            own = yr == MODEL_STORM
            suffix = ("" if folder is None else f"-{folder}") + ("" if own else f"-{yr}yr")
            out.append((sid, None if own else storm_id(yr), paths[sid] if own else storm_cell(paths[sid], storm_id(yr), EX), suffix))
    return out


VIEWER = ROOT / "frontend" / "public" / "examples" / "northern-liberties-roofs"


def package(cells: list[tuple[str, str | None, Path, str]]) -> None:
    """The nine runs, the storms and the map layers, for the online viewer."""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services.ss2d_export import pack_ss2d
    from app.services.twod_mesh_service import twod_mesh_service
    from build_viewer_mesh_z import write_mesh_z

    c = TestClient(app, base_url="http://127.0.0.1:8000", headers={"X-Saturday-SWMM": "1"})
    c.post("/api/projects/open", json={"path": str(EX)}).raise_for_status()
    VIEWER.mkdir(parents=True, exist_ok=True)
    for sid, storm, inp, suffix in cells:
        c.put("/api/scenarios/active", json={"id": sid}).raise_for_status()
        c.put("/api/storms/active", json={"id": storm or "model"}).raise_for_status()
        payload, header, _ = pack_ss2d(c, "EPSG:2272")
        stem = VIEWER / f"{VIEWER.name}{suffix}"
        # no time stamp, so packaging the same run again gives the same file
        Path(f"{stem}.ss2d.gz").write_bytes(gzip.compress(payload, 9, mtime=0))
        for ext in (".rpt", ".out"):
            shutil.copy(inp.with_suffix(ext), f"{stem}{ext}")
        print(f"  {stem.name}: {Path(f'{stem}.ss2d.gz').stat().st_size / 1e6:.1f} MB, peak depth {header['peak_depth_max'] / 0.3048:.2f} ft")
        if not suffix:
            shutil.copy(inp, f"{stem}.inp")
            write_mesh_z(np.asarray(twod_mesh_service.load(inp).vertices, dtype=np.float64)[:, :3], header["source"], VIEWER.parent)
    c.put("/api/storms/active", json={"id": "model"}).raise_for_status()
    c.put("/api/scenarios/active", json={"id": "base"}).raise_for_status()
    for folder, files in (("storms", (EX / "storms").iterdir()), ("gis", (EX / "gis" / "preview").glob("*.geojson"))):
        (VIEWER / folder).mkdir(exist_ok=True)
        for f in files:
            shutil.copy(f, VIEWER / folder / f.name.removeprefix("vec_"))
    shutil.copy(EX / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")


def main() -> int:
    if "--fetch" in sys.argv or not (SRC / "buildings.geojson").exists():
        fetch()
    paths, _ = write()
    cells = runs(paths)
    if "--no-run" in sys.argv:
        return 0
    if "--package" not in sys.argv:
        for _, _, inp, _ in cells:
            run(inp)
    package(cells)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
