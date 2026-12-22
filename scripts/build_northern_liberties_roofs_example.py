"""Build the Northern Liberties roofs example: what blue/green roofs do for street flooding.

    python scripts/build_northern_liberties_roofs_example.py            # build, run all nine (three scenarios, three storms) and package
    python scripts/build_northern_liberties_roofs_example.py --fetch    # download the city data and lidar again
    python scripts/build_northern_liberties_roofs_example.py --no-run   # write the models only
    python scripts/build_northern_liberties_roofs_example.py --package  # package the runs that are there for the online viewer

About 170 acres of Northern Liberties and Old Kensington, Philadelphia: the bowl of the buried
Cohocksink Creek around N American and Wildey streets, which floods in cloudbursts.

* Real (public data): building footprints, street centrelines, curb lines, street inlet
  locations, the USGS 1 m lidar ground, NLCD imperviousness, the NOAA Atlas 14 rainfall depths.
* Assumed: every sewer and every pipe from an inlet to it. The city's pipes are not public, so there is one under each street,
  sized by the rational method for the 5-year storm like the citywide example, draining to one
  trunk and a Delaware River outfall. The 1,000 acres upstream are left out: the trunk is sized
  for this area alone. Sanitary flow is left out too.

Three scenarios, the same in every way but the roofs of the buildings over ROOF_MIN_FT2:

* Existing roofs: rain runs straight to the sewer.
* Green roofs: 6 in of growing media.
* Blue/green roofs: the same 6 in of growing layers over a 2 in storage layer with a restricted drain.

The streets are strips of quads from curb to curb with a crown and 6 in curbs, made with the
app's Roads option (app/services/roads.py). Water passes between the street and the sewers at
the inlets, each with its own lateral to the nearest manhole; the covers of those manholes are
closed.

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
from collections import Counter, defaultdict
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
CELL_MIN_FT = 10.0
ROAD_CELL_MAX_FT = 30.0
#: Between a strip of quads and its neighbours, the buildings and the edge of the area.
ROAD_GAP_FT = 6.5
CURB_STRIP_FT = 4.0
#: Triangles with a smaller inscribed circle than this are collapsed or dropped: a few thin
#: ones along the walls would set the time step of the whole surface.
MIN_INRADIUS_FT = 1.9
N_STREET = 0.02
EDGE_SLOPE = 0.005

# ---- storms: NOAA Atlas 14 24-hour depths (in) at 39.965, -75.142, NRCS Type II
STORMS = {2: 3.27, 10: 4.86, 100: 7.82}
MODEL_STORM = 10
#: Runs stop two hours after the peak: the streets have drained to their low spots by then, and
#: the rest of the day's rain is light.
RUN_HOURS = 14
#: SCS Type II 24-hour mass curve (as in frontend/src/lib/storm/curves.ts).
TYPE_II = [
    (4, 0, 0.01, 0.0005, 0), (8, 0.008, 0.006, 0.001, 0), (9, 0.264, -0.058, 0.005, 0), (9.5, -0.141, 0.032, 0, 0),
    (10, 0.581, -0.12, 0.008, 0), (10.5, 0.981, -0.2, 0.012, 0), (11, 1.863, -0.368, 0.02, 0),
    (11.5, 5.251, -0.984, 0.048, 0), (11.75, 155.487, -27.112, 1.184, 0), (11.903, 446.7068, -76.68133, 3.293333, 0),
    (12, -1081.029, 180.081, -7.495, 0), (12.5, -18.165, 2.937, -0.114, 0), (13, -4.415, 0.737, -0.026, 0),
    (13.5, -2.387, 0.425, -0.014, 0), (14, -1.658, 0.317, -0.01, 0), (16, -0.384, 0.135, -0.0035, 0),
    (20, 0.192, 0.063, -0.00125, 0), (24, 0.592, 0.023, -0.00025, 0),
]

# ---- street inlets
INLET_REACH_FT = 180.0  # to a manhole
INLET_APART_FT = 12.0  # closer ones are one inlet
LATERAL_SIZES_FT = [1.25, 1.5, 1.75, 2.0, 2.5, 3.0]
N_LATERAL = 0.013

# ---- roofs. Layers as SWMM LID units (in, in/hr). Both start each storm with the soil halfway
# between wilting point and field capacity and the storage empty. SWMM's InitSat would part-fill
# the storage too, so InitSat is 0 and the soil's wilting point is set to the starting moisture
# (the soils' own wilting point is WILTING; there is no evaporation, so nothing else uses it).
# Half is on the dry side of a 30-year daily water balance with Philadelphia airport weather.
# The storage layer is drawn twice as thick at a void ratio of 0.98 (half voids), so it holds
# 2.2 in of water.
WILTING = 0.05
FIELD_CAPACITY = {"GreenRoof": 0.36, "BlueGreenRoof": 0.58}
START_MOISTURE = {k: round((WILTING + fc) / 2, 3) for k, fc in FIELD_CAPACITY.items()}
LIDS = {
    "GreenRoof": [
        "GreenRoof        GR",
        "GreenRoof        SURFACE      0      0.98   0.1    1      5",
        f"GreenRoof        SOIL         6      0.53   0.36   {START_MOISTURE['GreenRoof']}  34.7   55     2.0",
        "GreenRoof        DRAINMAT     0.67   0.98   0.03",
    ],
    "BlueGreenRoof": [
        "BlueGreenRoof    BC",
        "BlueGreenRoof    SURFACE      0      0.98   0.1    1      5",
        f"BlueGreenRoof    SOIL         6      0.67   0.58   {START_MOISTURE['BlueGreenRoof']}  34.7   55     2.0",
        "BlueGreenRoof    STORAGE      4.4    0.98   0      0",
        "BlueGreenRoof    DRAIN        0.0601 0.5    0      6",
    ],
}
FLOW_LENGTH_FT = 39.4

SCENARIOS = [
    ("base", "Existing roofs", None, None, "The neighborhood as it is: roofs drain straight to the sewer."),
    ("s-green", "Green roofs", "green", "GreenRoof", "Every building over 2,500 ft² gets a green roof: 6 in of growing media on 80% of the roof."),
    ("s-blue-green", "Blue/green roofs", "blue-green", "BlueGreenRoof",
     "The same roofs, the same 6 in of growing layers, over a 2 in storage layer with a restricted drain."),
]


# ---------------------------------------------------------------- data
#: OpenDataPhilly layers: service, file, fields kept.
CITY_LAYERS = [
    ("LI_BUILDING_FOOTPRINTS", "buildings", ("objectid", "address", "approx_hgt")),
    ("Street_Centerline", "streets", ("class", "stname")),
    ("Curbs_No_Cartways", "curbs", ()),
    ("INLETS", "inlets", ("inlettype",)),
]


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
                "outFields": "*", "outSR": "2272", "f": "geojson", "resultOffset": off, "resultRecordCount": 2000, "orderByFields": "OBJECTID"}))["features"]
            out += [{"type": "Feature", "properties": {k: f["properties"].get(k) for k in keep}, "geometry": f["geometry"]} for f in fs if f.get("geometry")]
            off += len(fs)
            if len(fs) < 2000:
                return out

    def slim(o):
        return [slim(v) for v in o] if isinstance(o, list) else round(o, 1)

    for svc, fname, keep in CITY_LAYERS:
        if (SRC / f"{fname}.geojson").exists() and "--fetch" not in sys.argv:
            continue
        fs = layer(svc, keep)
        for f in fs:
            f["geometry"]["coordinates"] = slim(f["geometry"]["coordinates"])
        phl.write_fc(SRC / f"{fname}.geojson", fs)
        print(f"  {fname}: {len(fs):,}")
    if "--fetch" in sys.argv or not (SRC / "usgs_3dep_lidar_5ft.tif").exists():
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
def pavement(aoi):
    """The roadway: whatever isn't inside a city curb line."""
    from shapely.ops import unary_union

    box = aoi.buffer(150)
    return box.difference(unary_union([g for g, _ in features("curbs") if g.intersects(box)]))


def smoothed(v: np.ndarray, half: int) -> np.ndarray:
    """A running mean that narrows toward the ends."""
    n = len(v)
    h = [min(half, i, n - 1 - i) for i in range(n)]
    return np.array([np.mean(v[i - k:i + k + 1]) for i, k in enumerate(h)])


def road_edges(aoi, pave) -> list[tuple[str, np.ndarray, np.ndarray]]:
    """(street, left curb, right curb) of each stretch between crossings, read square across the centreline every 10 ft."""
    from shapely.geometry import LineString
    from shapely.ops import linemerge
    from shapely.strtree import STRtree

    by_name = defaultdict(list)
    for g, p in features("streets"):
        if p["class"] in SEWER_CLASSES and g.intersects(aoi):
            by_name[p["stname"]] += list(getattr(g, "geoms", [g]))
    polys = list(getattr(pave, "geoms", [pave]))
    idx = STRtree(polys)
    out = []
    for name, lines in by_name.items():
        merged = linemerge(lines) if len(lines) > 1 else lines[0]
        for g in getattr(merged, "geoms", [merged]):
            n = int(g.length // 10) + 1
            if n < 6:
                continue
            c = np.array([g.interpolate(i / (n - 1), normalized=True).coords[0] for i in range(n)])
            c = np.c_[smoothed(c[:, 0], 2), smoothed(c[:, 1], 2)]
            t = np.gradient(c, axis=0)
            t /= np.hypot(*t.T)[:, None]
            across = np.c_[-t[:, 1], t[:, 0]]
            lo, hi = np.full(n, np.nan), np.full(n, np.nan)
            for i in range(n):
                ray = LineString([c[i] - across[i] * 70, c[i] + across[i] * 70])
                for k in idx.query(ray):
                    cut = ray.intersection(polys[k])
                    for q in getattr(cut, "geoms", [cut]):
                        if q.geom_type == "LineString" and len(q.coords) > 1:
                            s = sorted((np.array(q.coords) - c[i]) @ across[i])
                            if s[0] <= 4 and s[-1] >= -4 and s[0] > -69 and s[-1] < 69:
                                lo[i], hi[i] = s[0], s[-1]
            w = hi - lo
            known = np.sort(w[np.isfinite(w)])
            if len(known) < 4:
                continue
            ok = (w > 10) & (w < 1.35 * known[int(0.35 * (len(known) - 1))])  # wider: a crossing
            k = 0
            while k < n:
                if not ok[k]:
                    k += 1
                    continue
                e = k
                while e + 1 < n and ok[e + 1] and abs(w[e + 1] - w[e]) < 6:
                    e += 1
                if (e - k) * 10 >= 40:
                    s = slice(k, e + 1)
                    out.append((name, c[s] + across[s] * smoothed(hi[s], 3)[:, None], c[s] + across[s] * smoothed(lo[s], 3)[:, None]))
                k = e + 1
    return out


def grade(left: np.ndarray, right: np.ndarray) -> float:
    m = (left + right) / 2
    z = ground(m[:, 0], m[:, 1])
    k = min(5, len(m) - 1)
    return float(np.percentile(abs(z[k:] - z[:-k]) / np.hypot(*(m[k:] - m[:-k]).T), 75))


def without_slivers(xy: np.ndarray, tris: np.ndarray, quads: np.ndarray) -> np.ndarray:
    """The triangles without the thin ones: those along walls are dropped, inner ones collapsed.

    Quads and their vertices stay as they are, and only the largest connected piece is kept.
    """
    fixed = set(quads.ravel().tolist())
    tr = [tuple(map(int, t)) for t in tris]

    def area2(t):
        p = xy[list(t)]
        return (p[1, 0] - p[0, 0]) * (p[2, 1] - p[0, 1]) - (p[2, 0] - p[0, 0]) * (p[1, 1] - p[0, 1])

    def inradius(t):
        p = xy[list(t)]
        return abs(area2(t)) / sum(math.dist(p[i], p[i - 1]) for i in range(3))

    def sides(t):
        return [frozenset((t[k], t[k - 1])) for k in range(3)]

    quad_edges = {frozenset((int(a), int(b))) for q in quads for a, b in zip(q, np.roll(q, -1))}
    for _ in range(12):
        count, at = defaultdict(int), defaultdict(set)
        for i, t in enumerate(tr):
            for e in sides(t):
                count[e] += 1
            for v in t:
                at[v].add(i)
        rim = {v for e, c in count.items() if c == 1 and e not in quad_edges for v in e}
        thin = sorted((inradius(t), i) for i, t in enumerate(tr))
        gone, touched = set(), set()
        for r, i in thin:
            if r >= MIN_INRADIUS_FT:
                break
            t = tr[i]
            if touched & set(t):
                continue
            if any(count[e] == 1 and e not in quad_edges for e in sides(t)):
                gone.add(i)
                touched |= set(t)
                continue
            moves = [(u, w) for _, a, b in sorted((math.dist(xy[t[k]], xy[t[k - 1]]), t[k], t[k - 1]) for k in range(3)) for u, w in ((a, b), (b, a))]
            for u, w in moves:  # u moves onto w
                if u in fixed or (u in rim and w not in rim):
                    continue
                new = {j: tuple(w if v == u else v for v in tr[j]) for j in at[u] if w not in tr[j]}
                if any(area2(n) <= 0 or inradius(n) < min(MIN_INRADIUS_FT, inradius(tr[j]) * 0.8) for j, n in new.items()):
                    continue
                for j in at[u]:
                    touched |= set(tr[j])
                    if j in new:
                        tr[j] = new[j]
                    else:
                        gone.add(j)
                break
        if not gone:
            break
        tr = [t for i, t in enumerate(tr) if i not in gone]

    parent = list(range(len(xy)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    cells = [*tr, *(tuple(map(int, q)) for q in quads)]
    for c in cells:
        for v in c[1:]:
            parent[find(v)] = find(c[0])
    main = Counter(find(c[0]) for c in cells).most_common(1)[0][0]
    if any(find(int(q[0])) != main for q in quads):
        raise RuntimeError("a street is cut off from the rest of the mesh")
    return np.array([t for t in tr if find(t[0]) == main])


def build_mesh(aoi, manholes) -> dict:
    """Streets as strips of quads, triangles over the sidewalks and yards, the buildings cut out."""
    from shapely.geometry import Point, Polygon
    from shapely.ops import unary_union

    from app.services import meshkit_adapter as mk
    from app.services import roads
    from build_exton_2d_example import boundary_edges

    def largest(g):
        return max(getattr(g, "geoms", [g]), key=lambda q: q.area)

    pave = pavement(aoi)
    edges = road_edges(aoi, pave)
    streets = [roads.from_dict({"name": n, "left": a.tolist(), "right": b.tolist(), "across": 4 if np.median(np.hypot(*(a - b).T)) > 45 else 2,
                                "grade": grade(a, b)}) for n, a, b in edges]

    b = unary_union([g for g, _ in features("buildings") if g.intersects(aoi)])
    b = b.buffer(7, join_style=2).buffer(-7, join_style=2)  # party walls and gaps too narrow to mesh
    strip_room = unary_union([Polygon(np.vstack([p, q[::-1]])).buffer(0) for _, p, q in edges]).buffer(CURB_STRIP_FT + ROAD_GAP_FT + 1.5, join_style=2)
    b = b.difference(strip_room).difference(pave.buffer(2)).difference(unary_union([Point(m).buffer(12) for m in manholes]))
    free = largest(aoi.difference(b).buffer(-6, join_style=2).buffer(6, join_style=2).intersection(aoi))
    free = largest(Polygon(free.exterior, [r for r in free.interiors if Polygon(r).area > 500]).simplify(4).buffer(0))

    def spaced(r):  # no outline corner within 11 ft of the last
        pts = []
        for p in list(r.coords)[:-1]:
            if not pts or math.dist(p, pts[-1]) > 11:
                pts.append((round(p[0], 2), round(p[1], 2)))
        while len(pts) > 3 and math.dist(pts[0], pts[-1]) <= 11:
            pts.pop()
        return pts

    holes = [spaced(r) for r in free.interiors]
    free = Polygon(spaced(free.exterior), [h for h in holes if len(h) > 3 and Polygon(h).is_valid])
    if not free.is_valid:
        raise RuntimeError("the area's outline crosses itself")

    outer, holes = list(free.exterior.coords), [list(r.coords) for r in free.interiors]
    strips, warnings = roads.strips(streets, outer[:-1], [h[:-1] for h in holes], gap=ROAD_GAP_FT, max_size=ROAD_CELL_MAX_FT)
    for w in warnings:
        print("  Roads:", w)
    # MeshKit works near the origin: state-plane coordinates cost it digits along the strips.
    ox, oy = 2698000, 240500

    def shift(pts):
        return [(x - ox, y - oy) for x, y in pts]

    patches = [s.patch() for s in strips]
    for p in patches:
        p["xy"] = shift(p["xy"])
    longest = 1.05 * max(math.dist(p, q) for s in strips for r, t in zip(s.rows, s.rows[1:]) for p, q in zip(r, t))
    ft = 0.3048006096
    out = mk.run(mk.MeshJob(
        outer=shift(outer), holes=[shift(h) for h in holes], max_size=max(CELL_MAX_FT, longest), min_size=CELL_MIN_FT,
        near_size=max(20.0, longest), gradation=0.3, horizontal_metres_per_unit=ft, vertical_metres_per_unit=ft, crs="EPSG:2272", fixed_patches=patches))
    for w in out.warnings:
        print("  MeshKit:", w)
    xy = np.asarray(out.vertices, float)[:, :2] + [ox, oy]
    quads = np.asarray(out.quads, "int64")
    tris = without_slivers(xy, np.asarray(out.triangles, "int64"), quads)
    shaped = roads.apply(np.column_stack([xy, ground(xy[:, 0], xy[:, 1])]), [(*q, N_STREET) for q in quads.tolist()], strips)

    # Water leaves over the outer edge of the area only, not through the buildings.
    quad_edges = {frozenset(e) for q in quads.tolist() for e in zip(q, q[1:] + q[:1])}
    rim = aoi.exterior.buffer(3)
    out_edges = []
    for t, e in boundary_edges(tris):
        i, j = [int(tris[t][k]) for k in range(3) if k != e]
        if frozenset((i, j)) not in quad_edges and rim.contains(Point((xy[i] + xy[j]) / 2)):
            out_edges.append((t, e))
    used = np.unique(np.r_[tris.ravel(), quads.ravel()])
    new = np.full(len(xy), -1)
    new[used] = np.arange(len(used))
    print(f"  streets: {len(strips)} strips, {sum(s.length for s in strips) / 5280:.1f} miles, {shaped.road_cells:,} pavement cells")
    return {"verts": np.array(shaped.vertices)[used], "tris": new[tris], "quads": [(*(int(new[v]) for v in q[:4]), q[4]) for q in shaped.quads],
            "edges": out_edges, "gutters": sorted({int(new[v]) for v in shaped.gutters})}


def write_2dm(path: Path, M: dict, coupling) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(f";; OpenSWMM 2D Mesh File\n;; Source project: {NAME}.inp\n;; Generated by scripts/{Path(__file__).name} (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.3f} {y:.3f} {z:.3f}\n" for x, y, z in M["verts"])
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {N_STREET}\n" for a, b, c in M["tris"])
        f.write("\n[2D_QUADS]\n;; V1   V2   V3   V4   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {d} {n:.3f}\n" for a, b, c, d, n in M["quads"])
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD\n")
        f.writelines(f"{v}  {n}  0.65\n" for v, n in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        f.writelines(f"{t} {e} NORMAL_FLOW {EDGE_SLOPE}\n" for t, e in M["edges"])


# ---------------------------------------------------------------- the model
def geometry() -> dict:
    """The sewer layout and the large roofs, which all three scenarios share."""
    from scipy.spatial import cKDTree
    from shapely.geometry import Polygon

    aoi = Polygon(AOI)
    order, down, names, z, street, root = sewer_tree(aoi)
    tree = cKDTree(np.array(order, float))
    roofs, small = [], []
    for g, p in features("buildings"):
        if not aoi.contains(g.centroid):
            continue
        g = max(getattr(g, "geoms", [g]), key=lambda q: q.area)
        c = g.representative_point()
        if g.area >= ROOF_MIN_FT2:
            roofs.append({"g": g, "mh": names[order[tree.query((c.x, c.y))[1]]], "area": g.area, "address": p.get("address") or ""})
        else:
            small.append(((c.x, c.y), g.area))
    roofs.sort(key=lambda r: -r["area"])
    for i, r in enumerate(roofs):
        r["name"] = f"ROOF{i + 1:03d}"
    return {"aoi": aoi, "order": order, "down": down, "names": names, "z": z, "street": street, "roofs": roofs, "small": small}


def drainage(G: dict, M: dict) -> None:
    """Add the street inlets, the land that drains to each, and the pipes, to ``G``.

    An inlet sits on the gutter vertex nearest the city's point. Manholes with no inlet
    (``G["open"]``, manhole -> vertex) trade water with the street at their cover instead.
    """
    import rasterio
    from pyproj import Transformer
    from scipy.spatial import cKDTree
    from shapely import voronoi_polygons
    from shapely.geometry import MultiPoint, Point
    from shapely.strtree import STRtree

    from build_philly_citywide_example import design_intensity

    aoi, order, names, z, roofs = G["aoi"], G["order"], G["names"], G["z"], G["roofs"]
    verts, gutters = M["verts"], np.array(M["gutters"])
    manholes = cKDTree(np.array(order, float))
    found = []
    for g, _ in features("inlets"):
        d, k = manholes.query((g.x, g.y))
        if aoi.buffer(-10).contains(g) and d <= INLET_REACH_FT:
            found.append(((g.x, g.y), order[k], d))
    points = []
    for q in sorted(found, key=lambda q: q[2]):
        if all(math.dist(q[0], r[0]) > INLET_APART_FT for r in points):
            points.append(q)

    at_gutter, at_any, taken = cKDTree(verts[gutters, :2]), cKDTree(verts[:, :2]), set()

    def vertex(p) -> int:
        """The nearest free gutter vertex within 25 ft, or else the nearest free vertex."""
        near = [int(gutters[k]) for d, k in zip(*at_gutter.query(p, k=8)) if d <= 25] + [int(k) for k in at_any.query(p, k=8)[1]]
        v = next(v for v in near if v not in taken)
        taken.add(v)
        return v

    inlets = []
    for i, (p, mh, _) in enumerate(points):
        v = vertex(p)
        inlets.append({"name": f"IN{i + 1:03d}", "v": v, "mh": mh, "x": verts[v, 0], "y": verts[v, 1], "rim": verts[v, 2]})
    served = {r["mh"] for r in inlets}
    unserved = [p for p in order if p not in served]
    G["open"] = {p: v for p in unserved if math.dist(p, verts[(v := vertex(p)), :2]) < 30}
    G["rims"] = {p: verts[v, 2] for p, v in G["open"].items()}

    # land outside the large roofs goes to the nearest inlet, or manhole without one
    takers = [((r["x"], r["y"]), r["name"], r["mh"]) for r in inlets] + [(p, names[p], p) for p in unserved]
    xy = np.array([t[0] for t in takers], float)
    nearest, small = cKDTree(xy), defaultdict(float)
    for p, area in G["small"]:
        small[nearest.query(p)[1]] += area
    cells = list(voronoi_polygons(MultiPoint(xy), extend_to=aoi).geoms)
    idx, big = STRtree(cells), STRtree([r["g"] for r in roofs])
    subs, ca, local = [], defaultdict(float), {}
    with rasterio.open(NLCD) as s:
        tr = Transformer.from_crs("EPSG:2272", s.crs, always_xy=True)
        band = s.read(1)
        for i, (p, name, mh) in enumerate(takers):
            c = next(cells[k] for k in idx.query(Point(p)) if cells[k].covers(Point(p))).intersection(aoi)
            c = max(getattr(c, "geoms", [c]), key=lambda q: q.area)
            area = max(c.area - sum(roofs[k]["g"].intersection(c).area for k in big.query(c)), 200.0)
            x0, y0, x1, y1 = c.bounds
            gx, gy = np.meshgrid(np.linspace(x0, x1, 7), np.linspace(y0, y1, 7))
            r, k = rasterio.transform.rowcol(s.transform, *tr.transform(gx.ravel(), gy.ravel()))
            v = band[np.clip(r, 0, s.height - 1), np.clip(k, 0, s.width - 1)].astype(float)
            imp = float(np.mean(v[v <= 100])) if (v <= 100).any() else 80.0
            imp = min(99.0, max(imp, 100 * min(1.0, small[i] / area)))
            subs.append({"name": name.replace("MH", "ST").replace("IN", "BL"), "mh": name, "g": c, "area": area, "imp": imp})
            local[name] = (0.25 + 0.65 * imp / 100) * area / 43560
            ca[names[mh]] += local[name]
    for r in roofs:
        ca[r["mh"]] += 0.90 * r["area"] / 43560
    G["pipes"], G["inv"] = grade_and_size(order, G["down"], names, z, ca)

    # a lateral from each inlet to its manhole, for the block's own 10-minute runoff
    for r in inlets:
        length, rim, inv = max(12.0, math.dist((r["x"], r["y"]), r["mh"])), r["rim"], G["inv"][r["mh"]]
        q = local[r["name"]] * design_intensity(10.0)
        d = next((d for d in LATERAL_SIZES_FT if 1.486 / N_LATERAL * math.pi * d * d / 4 * (d / 4) ** (2 / 3) * math.sqrt(0.01) >= q), LATERAL_SIZES_FT[-1])
        up = min(rim - 3 - d, rim - 4.5)
        lo = up - 0.01 * length
        if lo < inv:
            lo, up = inv, max(up, inv + 0.005 * length)
        up = min(up, rim - 2)
        r.update(len=length, d=d, up=up, lo=min(lo, up))
    G["subs"], G["inlets"] = subs, inlets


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
            usage.append(f"{n:<12} {lid:<14} 1  {a:<10.0f} {a / FLOW_LENGTH_FT:<8.0f} 0  100  0")
    covers = {p: G["rims"].get(p, z[p]) for p in G["order"]}
    juncs = [f"{N[p]:<8} {G['inv'][p]:<8.2f} {covers[p] - G['inv'][p]:<8.2f} 0  {0 if p in G['open'] else 100}  0" for p in G["order"]]
    juncs += [f"{r['name']:<8} {r['up']:<8.2f} {r['rim'] - r['up']:<8.2f} 0  0  0" for r in G["inlets"]]
    cond, xsec = [], []
    for p in G["pipes"]:
        nm = N[p["a"]].replace("MH", "P")
        cond.append(f"{nm:<8} {N[p['a']]:<8} {N.get(p['b'], 'OF_DELAWARE'):<12} {p['len']:<8.1f} {N_PIPE}  {p['up']:.2f}  {p['lo']:.2f}  0  0")
        xsec.append(f"{nm:<8} CIRCULAR  {p['d']:<6g} 0  0  0  1")
    for r in G["inlets"]:
        nm = r["name"].replace("IN", "L")
        cond.append(f"{nm:<8} {r['name']:<8} {N[r['mh']]:<12} {r['len']:<8.1f} {N_LATERAL}  {r['up']:.2f}  {r['lo']:.2f}  0  0")
        xsec.append(f"{nm:<8} CIRCULAR  {r['d']:<6g} 0  0  0  1")
    of_inv = min(p["lo"] for p in G["pipes"] if p["b"] == OUTFALL_XY)
    tags += [f"Node       {N[p]:<12} {G['street'][p].replace(' ', '_')}" for p in G["order"]]
    tags += [f"Node       {r['name']:<12} Inlet" for r in G["inlets"]]
    xs, ys = [p[0] for p in AOI] + [OUTFALL_XY[0]], [p[1] for p in AOI] + [OUTFALL_XY[1]]
    label = {None: "existing roofs", "GreenRoof": "green roofs", "BlueGreenRoof": "blue/green roofs"}[lid]
    sec = [
        ("TITLE", [
            f"Northern Liberties and Old Kensington, Philadelphia: street flooding with {label} on the {len(G["roofs"])} buildings over {ROOF_MIN_FT2:,.0f} ft2.",
            "Buildings, streets, curbs, inlet locations, ground and rainfall are public data; the sewers and inlet laterals are ASSUMED (5-year rational sizing).",
            "A demonstration, not the city's model and not a design. Needs OpenSWMM 6 for the 2D surface."]),
        ("OPTIONS", [
            "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE", "LINK_OFFSETS         ELEVATION",
            "MIN_SLOPE            0", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
            "START_DATE           06/01/2025", "START_TIME           00:00:00", "REPORT_START_DATE    06/01/2025", "REPORT_START_TIME    00:00:00",
            "END_DATE             06/01/2025", f"END_TIME             {RUN_HOURS:02d}:00:00", "SWEEP_START          01/01", "SWEEP_END            12/31", "DRY_DAYS             3",
            "REPORT_STEP          00:05:00", "WET_STEP             00:00:15", "DRY_STEP             00:05:00", "ROUTING_STEP         0:00:05",
            "INERTIAL_DAMPING     PARTIAL", "NORMAL_FLOW_LIMITED  BOTH", "FORCE_MAIN_EQUATION  H-W", "VARIABLE_STEP        0.75", "LENGTHENING_STEP     5",
            "MIN_SURFAREA         12.566", "MAX_TRIALS           8", "HEAD_TOLERANCE       0.005", "SYS_FLOW_TOL         5", "LAT_FLOW_TOL         5",
            "MINIMUM_STEP         1", "THREADS              4"]),
        ("EVAPORATION", ["CONSTANT         0.0", "DRY_ONLY         NO"]),
        ("RAINGAGES", [";;Name  Format  Interval  SCF  Source", f"RG  VOLUME  0:05  1.0  TIMESERIES  {MODEL_STORM}-year"]),
        ("TIMESERIES", [f";;NOAA Atlas 14 {MODEL_STORM}-year 24-hour, {STORMS[MODEL_STORM]} in, NRCS Type II, in per 5 minutes",
                        *(f"{MODEL_STORM}-year  {k // 12}:{k % 12 * 5:02d}  {v:.4f}" for k, v in enumerate(hyetograph(MODEL_STORM)))]),
        ("SUBCATCHMENTS", [";;Name       Gage Outlet   Area(ac)  %Imp   Width    %Slope CurbLen", *subs]),
        ("SUBAREAS", [";;Name       N-Imp  N-Perv S-Imp S-Perv %Zero RouteTo", *areas]),
        ("INFILTRATION", [";;Name       Max  Min  Decay DryTime MaxInfil", *infil]),
    ]
    if lid:
        sec += [("LID_CONTROLS", [f";;The soil starts at {START_MOISTURE[lid]}, halfway from its wilting point ({WILTING}) to field capacity, entered as the wilting point", ";;Name           Type/Layer   Parameters", *LIDS[lid]]),
                ("LID_USAGE", [";;Subcatch   LID            No Area(ft2)  Width    InitSat FromImp ToPerv", *usage])]
    sec += [
        ("JUNCTIONS", [";;Name   Invert   MaxDepth InitD SurD Aponded", *juncs]),
        ("OUTFALLS", [f"OF_DELAWARE  {of_inv:.2f}  FIXED  {TAILWATER_FT}  NO"]),
        ("CONDUITS", [";;Name   From     To           Length   N      InOff  OutOff InitQ MaxQ", *cond]),
        ("XSECTIONS", [";;Link   Shape     Geom1  2  3  4  Barrels", *xsec]),
        ("REPORT", ["SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL"]),
        ("TAGS", tags),
        ("MAP", [f"DIMENSIONS {min(xs) - 100} {min(ys) - 100} {max(xs) + 100} {max(ys) + 100}", "Units      Feet"]),
        ("COORDINATES", [f"{N[p]:<12} {p[0]} {p[1]}" for p in G["order"]] + [f"{r['name']:<12} {r['x']:.1f} {r['y']:.1f}" for r in G["inlets"]] + [f"OF_DELAWARE  {OUTFALL_XY[0]} {OUTFALL_XY[1]}"]),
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
                     "interval": "0:05", "units": "IN", "start": "2025-06-01T00:00", "end": f"2025-06-01T{RUN_HOURS:02d}:00", "after_hours": 0.0, "total": depth,
                     "return_period": yr, "duration_hr": 24, "note": f"NOAA Atlas 14 {yr}-year 24-hour {depth} in at Northern Liberties, NRCS Type II; runs stop at {RUN_HOURS}:00, after the peak", "created": "2026-12-22T00:00:00"})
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
    M = build_mesh(G["aoi"], G["order"])
    drainage(G, M)
    coupling = [(r["v"], r["name"]) for r in G["inlets"]] + [(v, G["names"][p]) for p, v in G["open"].items()]
    write_2dm(EX / f"{NAME}.2dm", M, coupling)
    R = G["roofs"]
    print(f"  {G['aoi'].area / 43560:.0f} ac, {len(G['order'])} manholes ({len(G['open'])} open to the street), {len(G['inlets'])} inlets, {len(R)} large roofs of {sum(r['area'] for r in R) / 43560:.1f} ac")
    print(f"  mesh: {len(M['verts']):,} vertices, {len(M['tris']):,} triangles, {len(M['quads']):,} quads, {len(M['edges'])} outflow edges; trunk {G['pipes'][-1]['d']} ft")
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
    if "--fetch" in sys.argv or not all((SRC / f"{n}.geojson").exists() for _, n, _ in CITY_LAYERS):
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
