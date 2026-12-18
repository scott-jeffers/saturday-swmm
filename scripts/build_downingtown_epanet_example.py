"""Build the Downingtown EPANET example: the Downingtown Municipal Water Authority system, as close to real as public data allows.

Unlike the Philadelphia showcases (invented systems on real streets), this one
tries to be the real water system. What is real:
  - the service area: PA DEP's public water supplier boundary for PWSID 1150026
  - the fire hydrants: the 250-odd Chester County hydrants recorded as
    "Downingtown Water Authority"; every one is a junction, named by its county
    facility number (H85-188), so mains run where the hydrants say they do
  - streets (county road centerlines), ground (USGS 3DEP lidar)
  - demands: Chester County parcels (land use class), address points (homes)
    and building footprints (floor area), scaled so the system makes the
    1.6 million gallons a day the authority reports, with about 15% lost to
    leaks and flushing
  - the treatment plant on Water Plant Way (2.5 MGD, DRBC docket D-2006-031),
    the Norwood Road and Boot Road tank sites (OpenStreetMap outlines on
    Borough-owned parcels), the emergency interconnect with Aqua next to Aqua's
    Bell Tavern Road site, plant chlorine from the 2023 water quality report
What is assumed: pipe sizes, materials and ages (old borough cast iron, newer
ductile iron in the townships, sized for peak hour), tank heights, pump curves,
the hilltop booster stations for the developments the tanks can't reach, and
the interconnect's grade. It is a best guess, not the authority's model.

Usage: python scripts/build_downingtown_epanet_example.py <cache dir> <out.inp> [thumb.svg] [layers.json]
Downloads from PASDA and USGS into the cache dir the first time. Needs shapely,
pyproj and wntr (pip install shapely pyproj wntr); wntr sizes the pipes.
"""
import glob
import heapq
import json
import math
import os
import random
import re
import sys
import tempfile
import urllib.parse
import urllib.request
from collections import Counter, defaultdict

from pyproj import Transformer
from shapely.geometry import LineString, Point, shape
from shapely.ops import transform as shp_transform
from shapely.strtree import STRtree

if os.environ.get("PYTHONHASHSEED") != "0":  # node keys hash differently each run; keep the output the same
    os.environ["PYTHONHASHSEED"] = "0"
    os.execv(sys.executable, [sys.executable, *sys.argv])
SRC, OUT = sys.argv[1], sys.argv[2]
THUMB = sys.argv[3] if len(sys.argv) > 3 else None
LAYERS = sys.argv[4] if len(sys.argv) > 4 else None
PASDA = "https://mapservices.pasda.psu.edu/server/rest/services/pasda"
BOX = "-75.745,39.988,-75.665,40.032"  # Downingtown and the edges of Caln, East Caln, East Brandywine and West Bradford
os.makedirs(SRC, exist_ok=True)


def fetch(service: str, layer: int, name: str, fields: str, where: str = "1=1", box: bool = True) -> list:
    """A PASDA layer (in BOX), cached as GeoJSON pages <name>_<n>.json."""
    off, n, feats = 0, 0, []
    while True:
        fn = f"{SRC}/{name}_{n}.json"
        if not os.path.exists(fn):
            q = {"where": where, "outSR": 4326, "outFields": fields, "f": "geojson", "resultOffset": off, "resultRecordCount": 1000}
            if box:
                q.update({"geometry": BOX, "geometryType": "esriGeometryEnvelope", "inSR": 4326, "spatialRel": "esriSpatialRelIntersects"})
            data = urllib.request.urlopen(urllib.request.Request(f"{PASDA}/{service}/MapServer/{layer}/query", data=urllib.parse.urlencode(q).encode()), timeout=180).read()
            open(fn, "wb").write(data)
        page = json.load(open(fn))["features"]
        feats += page
        if len(page) < 1000:
            return feats
        off, n = off + 1000, n + 1


roads = fetch("ChesterCounty", 13, "roads", "ROAD_NAME,ROAD_THORO,ROAD_CLASS,HWY_FUNCTI,ROUTE_LABE")
bldgs = fetch("ChesterCounty", 14, "bldg", "CLASS,HEIGHT_EST")
parcels = fetch("ChesterCounty", 11, "parcels", "UPI,LUC,CLASS")
addrs = fetch("ChesterCounty", 12, "addr", "UPI,POINT_TYPE")
hyds = fetch("ChesterCounty", 18, "allhyd", "Water_Serv,Facility_I,Location_D,Muni_Abrv")
munis = fetch("ChesterCounty", 7, "muni", "MUNI_NAME")
pws = fetch("DEP2", 8, "pws", "NAME,PWS_ID", where="PWS_ID='1150026'", box=False)

TO_FT = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True)
TO_LL = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True)
ft = lambda g: shp_transform(TO_FT.transform, g)
xy_ft = lambda lon, lat: TO_FT.transform(lon, lat)
GPD_TO_CFS = 1 / 646317.0
MAX_PIPE = 600.0  # ft between junctions

# ---- facts used (sources in the header) ---------------------------------------
AVG_MGD = 1.6  # average production, 2023 water quality report
NRW = 0.15  # share lost to leaks, flushing and meters (typical for an old borough system)
PLANT_LL = (-75.7122, 40.0112)  # Downingtown water treatment plant, 90 Water Plant Way
TANKS = {  # OpenStreetMap outlines; both parcels are owned by Downingtown Borough
    "NORWOOD_TANK": {"ll": (-75.70266, 40.02088), "dia": 94, "note": "Norwood Road standpipe (300 Norwood Rd, East Caln)"},
    "BOOT_RD_TANK": {"ll": (-75.67702, 40.00475), "dia": 80, "note": "Boot Road standpipe (700 Boot Rd, East Caln)"},
}
AQUA_LL = (-75.67805, 40.02143)  # Aqua Pennsylvania (Philadelphia Suburban Water) site, 112 Bell Tavern Rd
OVERFLOW = 480.0  # assumed tank overflow grade (ft): both standpipes float the one main zone
TANK_LO = 452.0  # lowest operating grade
CLEARWELL = 248.0  # clearwell water surface at the plant (ft)
HIGH_FT = 392.0  # streets above this are on a hilltop booster (26 psi at the lowest tank grade)
# Landmarks from OpenStreetMap (names on junction comments, picks for the scenarios)
LANDMARKS = [
    (-75.7185, 40.01187, "Downingtown High School West"), (-75.71844, 40.01372, "Downingtown Middle School"),
    (-75.71439, 40.00907, "Downingtown S.T.E.M. Academy"), (-75.72087, 40.00246, "Beaver Creek Elementary School"),
    (-75.69528, 40.0107, "East Ward Elementary School"), (-75.71602, 40.00763, "Saint Joseph School"),
    (-75.68184, 40.00568, "Technical College High School Brandywine"), (-75.67899, 40.0043, "Devereux School"),
    (-75.70517, 40.00549, "Downingtown Borough Hall"), (-75.70422, 40.0104, "Downingtown Library"),
    (-75.70998, 40.00444, "Alert Fire Company No. 1"), (-75.70361, 40.0122, "Minquas Fire Company No. 2"),
    (-75.6781, 40.01699, "Wegmans"), (-75.70193, 40.00851, "Kimberton Whole Foods"), (-75.68261, 40.01828, "Patient First"),
    (-75.67701, 40.02146, "East Caln Township Building"), (-75.72845, 39.99966, "The Campus sports centre"),
]

sa_ll = shape(pws[0]["geometry"])
sa = ft(sa_ll)
boro = ft(next(shape(f["geometry"]) for f in munis if f["properties"]["MUNI_NAME"] == "Downingtown"))
muni_shapes = [(f["properties"]["MUNI_NAME"], ft(shape(f["geometry"]))) for f in munis]

# ---- hydrants -------------------------------------------------------------------
dm_h, other_h = [], []
for f in hyds:
    p = f["properties"]
    pt = Point(*xy_ft(*f["geometry"]["coordinates"][:2]))
    if (p.get("Water_Serv") or "").strip() == "Downingtown Water Authority":
        if sa.distance(pt) < 2500:  # far-off West Bradford developments are left out
            dm_h.append((pt, p))
    elif (p.get("Water_Serv") or "").strip():
        other_h.append(pt)
dm_tree = STRtree([h[0] for h in dm_h])
ot_tree = STRtree(other_h)


def near(tree, geom):
    return float(tree.query_nearest(geom, return_distance=True)[1][0])


# ---- streets -> candidate mains ------------------------------------------------------
segs = []  # (pts, kind, name, keep)
for f in roads:
    p = f["properties"]
    if p["ROAD_CLASS"] in ("Highway", "Trail") or not f["geometry"]:
        continue
    func = p["HWY_FUNCTI"] or ""
    kind = 3 if "Arterial" in func else 2 if "Collector" in func or "Distributor" in func else 1
    name = " ".join(x for x in ((p.get("ROAD_NAME") or "").strip().title(), (p.get("ROAD_THORO") or "").strip().title()) if x)
    g = shape(f["geometry"])
    for part in getattr(g, "geoms", [g]):
        pts = [xy_ft(x, y) for x, y, *_ in part.coords]
        line = LineString(pts)
        if line.length < 1:
            continue
        dd, do = near(dm_tree, line), near(ot_tree, line)
        keep = dd <= 450 or (sa.buffer(150).contains(line.centroid) and dd <= 1500 and do > 500)
        segs.append((pts, kind, name, keep))

key = lambda xy: (round(xy[0] / 8), round(xy[1] / 8))  # snap ends within ~8 ft
node_xy: dict = {}
all_edges = []
for pts, kind, name, keep in segs:
    a, b = key(pts[0]), key(pts[-1])
    if a == b:
        continue
    node_xy.setdefault(a, pts[0])
    node_xy.setdefault(b, pts[-1])
    all_edges.append((a, b, pts, kind, name, keep))


def components(nodes_in, links):
    adj = defaultdict(set)
    for a, b in links:
        adj[a].add(b)
        adj[b].add(a)
    comp_of = {}
    for n in sorted(nodes_in, key=str):
        if n in comp_of:
            continue
        stack = [n]
        while stack:
            q = stack.pop()
            if q in comp_of:
                continue
            comp_of[q] = n
            stack.extend(x for x in adj[q] if x in nodes_in)
    return comp_of


edges = [e for e in all_edges if e[5]]
comp = components({k for e in edges for k in e[:2]}, [(a, b) for a, b, *_ in edges])
size = Counter(comp.values())
main_c = max(size, key=size.get)
# Pieces with hydrants of their own join the main network along the shortest street path.
hyd_count = Counter()
edge_lines = [LineString(e[2]) for e in edges]
etree = STRtree(edge_lines)
for pt, _p in dm_h:
    i = int(etree.query_nearest(pt)[0])
    hyd_count[comp[edges[i][0]]] += 1
adj_all = defaultdict(list)
for i, (a, b, pts, *_r) in enumerate(all_edges):
    ln = LineString(pts).length
    adj_all[a].append((b, ln, i))
    adj_all[b].append((a, ln, i))
kept_idx = {i for i, e in enumerate(all_edges) if e[5]}
main_nodes0 = {k for k, c in comp.items() if c == main_c}
joined = 0
for c in sorted(set(comp.values()) - {main_c}, key=str):
    if hyd_count[c] < 2:
        continue
    src = {k for k, cc in comp.items() if cc == c}
    dist, prev, pq, n = {}, {}, [], 0
    for s in src:
        dist[s] = 0.0
        heapq.heappush(pq, (0.0, n, s))
        n += 1
    goal = None
    while pq:
        d, _, q = heapq.heappop(pq)
        if d > dist.get(q, 1e18) or d > 4000:
            continue
        if q in main_nodes0:
            goal = q
            break
        for r, w, i in adj_all[q]:
            if d + w < dist.get(r, 1e18):
                dist[r], prev[r] = d + w, (q, i)
                n += 1
                heapq.heappush(pq, (d + w, n, r))
    if goal is None:
        continue
    q = goal
    while q in prev:
        q, i = prev[q]
        kept_idx.add(i)
    main_nodes0 |= src
    joined += 1
edges = [all_edges[i] for i in sorted(kept_idx)]
comp = components({k for e in edges for k in e[:2]}, [(a, b) for a, b, *_ in edges])
size = Counter(comp.values())
main_c = max(size, key=size.get)
edges = [e for e in edges if comp[e[0]] == main_c]
edge_lines = [LineString(e[2]) for e in edges]
etree = STRtree(edge_lines)

# ---- hydrants on the mains, then pipes of at most MAX_PIPE ------------------------------
def hid(p, used):
    base = "H" + re.sub(r"[^A-Za-z0-9-]", "", (p.get("Facility_I") or "").strip())
    if base == "H":
        base = "H" + (p.get("Muni_Abrv") or "X")
    out, n = base[:24], 2
    while out in used:
        out, n = f"{base[:20]}_{n}", n + 1
    used.add(out)
    return out


used_ids: set = set()
cuts = defaultdict(list)  # edge index -> [(distance along, hydrant id)]
end_hyd = {}  # end node key -> hydrant id
hyd_info = {}  # hydrant id -> (point, props)
n_off = 0
for pt, p in sorted(dm_h, key=lambda h: (h[0].x, h[0].y)):
    i = int(etree.query_nearest(pt)[0])
    line = edge_lines[i]
    if line.distance(pt) > 150:
        n_off += 1
        continue
    h = hid(p, used_ids)
    hyd_info[h] = (pt, p)
    s = line.project(pt)
    a, b = edges[i][:2]
    if s < 40 and a not in end_hyd:
        end_hyd[a] = h
    elif s > line.length - 40 and b not in end_hyd:
        end_hyd[b] = h
    else:
        cuts[i].append((s, h))

pipes = []  # (a, b, vertices, length, kind, name)
for i, (a, b, pts, kind, name, _k) in enumerate(edges):
    line = edge_lines[i]
    marks = sorted(cuts[i])
    stops = [(0.0, a)]
    for s, h in marks:
        if s - stops[-1][0] < 30:
            continue  # two hydrants within 30 ft: one junction
        node_xy[h] = (line.interpolate(s).x, line.interpolate(s).y)
        stops.append((s, h))
    if line.length - stops[-1][0] < 30 and len(stops) > 1:
        stops.pop()
    stops.append((line.length, b))
    fill = [stops[0]]
    for s1, k1 in stops[1:]:
        s0 = fill[-1][0]
        n = max(1, math.ceil((s1 - s0) / MAX_PIPE))
        for j in range(1, n):
            s = s0 + (s1 - s0) * j / n
            k = ("x", i, round(s))
            node_xy[k] = (line.interpolate(s).x, line.interpolate(s).y)
            fill.append((s, k))
        fill.append((s1, k1))
    for (s0, k0), (s1, k1) in zip(fill, fill[1:]):
        verts = [q for q in pts if s0 + 1 < line.project(Point(q)) < s1 - 1]
        pipes.append((k0, k1, verts, max(s1 - s0, 1.0), kind, name))

nodes = sorted({k for p in pipes for k in p[:2]}, key=lambda k: (-node_xy[k][1], node_xy[k][0]))
name_of, n = {}, 0
for k in nodes:
    if isinstance(k, str):
        name_of[k] = k
    elif k in end_hyd:
        name_of[k] = end_hyd[k]
    else:
        n += 1
        name_of[k] = f"J{n}"
hyd_nodes = {k for k in nodes if name_of[k].startswith("H")}
for k in hyd_nodes:
    hyd_info.setdefault(name_of[k], None)


# ---- elevations (USGS 3DEP, cached) -----------------------------------------------------
def elevations(xys):
    cache_fn = f"{SRC}/elev.json"
    cache = json.load(open(cache_fn)) if os.path.exists(cache_fn) else {}
    ck = lambda xy: f"{xy[0]:.1f},{xy[1]:.1f}"
    need = [xy for xy in xys if ck(xy) not in cache]
    for i in range(0, len(need), 400):
        chunk = need[i : i + 400]
        q = urllib.parse.urlencode({
            "geometry": json.dumps({"points": [list(TO_LL.transform(*xy)) for xy in chunk], "spatialReference": {"wkid": 4326}}),
            "geometryType": "esriGeometryMultipoint", "returnFirstValueOnly": "true", "f": "json",
        })
        r = urllib.request.urlopen(urllib.request.Request(
            "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples",
            data=q.encode(), headers={"Content-Type": "application/x-www-form-urlencoded"}), timeout=180)
        s = sorted(json.load(r)["samples"], key=lambda s: s["locationId"])
        for xy, v in zip(chunk, s):
            cache[ck(xy)] = float(v["value"]) * 3.28084
        json.dump(cache, open(cache_fn, "w"))
    return [cache[ck(xy)] for xy in xys]


elev = dict(zip(nodes, elevations([node_xy[k] for k in nodes])))
# Dead-end streets that climb above the main zone, with no hydrant up there, get no main at their top.
while True:
    deg = Counter(k for p in pipes for k in p[:2])
    tip = {k for k in nodes if deg[k] == 1 and k not in hyd_nodes and elev[k] > HIGH_FT}
    if not tip:
        break
    pipes = [p for p in pipes if p[0] not in tip and p[1] not in tip]
    nodes = [k for k in nodes if k not in tip]
pipe_ends = [(p[0], p[1]) for p in pipes]

# ---- pressure zones: one main zone on the two standpipes, hilltop boosters above it ---------
high_set = {k for k in nodes if elev[k] >= HIGH_FT}
hc = components(high_set, [(a, b) for a, b in pipe_ends if a in high_set and b in high_set])
hsz = Counter(hc.values())
high = {k for k in high_set if hsz[hc[k]] >= 3}  # single knolls stay on the main zone
while True:  # main-zone streets cut off by a booster zone join it
    mid = [k for k in nodes if k not in high]
    mc = components(set(mid), [(a, b) for a, b in pipe_ends if a not in high and b not in high])
    msz = Counter(mc.values())
    big = max(msz, key=msz.get)
    cut = {k for k in mid if mc[k] != big}
    if not cut:
        break
    high |= cut
hc = components(high, [(a, b) for a, b in pipe_ends if a in high and b in high])
zone = {k: ("high" if k in high else "main") for k in nodes}

# ---- demands --------------------------------------------------------------------------------
ntree = STRtree([Point(node_xy[k]) for k in nodes])
pipe_tree = STRtree([LineString([node_xy[a], *v, node_xy[b]]) for a, b, v, *_r in pipes])
units = Counter(f["properties"]["UPI"] for f in addrs if f["properties"]["POINT_TYPE"] in ("Building", "Unit, Condo, Office or Suite", "Building Entrance"))
pgeo = [ft(shape(f["geometry"])) for f in parcels]
ptree = STRtree(pgeo)
floor = defaultdict(float)  # parcel index -> floor area (sq ft)
for f in bldgs:
    g = ft(shape(f["geometry"]))
    if g.area < 250:
        continue
    c = g.centroid
    hit = [int(i) for i in ptree.query(c) if pgeo[int(i)].contains(c)]
    if hit:
        floors = max(1, round(float(f["properties"].get("HEIGHT_EST") or 10) / 11))
        floor[hit[0]] += g.area * floors
serve_area = sa.buffer(200)
RATE = {"C": ("COM", 0.10, 150), "I": ("IND", 0.08, 300), "E": ("INST", 0.06, 100), "F": ("COM", 0.10, 150)}
demand = defaultdict(lambda: defaultdict(float))  # node -> category -> gpd
ncat, n_par = Counter(), 0
for i, f in enumerate(parcels):
    p = f["properties"]
    g = pgeo[i]
    c = g.representative_point()
    if not (serve_area.contains(c) or float(pipe_tree.query_nearest(c, return_distance=True)[1][0]) < 250):
        continue
    cls = (p.get("CLASS") or "").strip()
    if cls in ("R", "A"):
        u = max(1, units.get(p["UPI"], 0)) if cls == "R" else 1
        cat, gpd = "RES", (165 if u < 6 else 125) * u  # ~2.5 people at 65 gal/day; apartments a little less
    elif cls in RATE:
        cat, rate, lo = RATE[cls]
        gpd = max(lo, rate * floor[i]) if floor[i] else (lo if cls != "E" else 0)
    else:
        continue  # vacant land, utilities
    if gpd <= 0:
        continue
    k = nodes[int(ntree.query_nearest(c)[0])]
    if math.dist(node_xy[k], (c.x, c.y)) > 900:
        continue
    demand[k][cat] += gpd
    ncat[cat] += 1
    n_par += 1
billed = sum(sum(d.values()) for d in demand.values())
target = AVG_MGD * 1e6 * (1 - NRW)
scale = target / billed
for k in demand:
    for c in demand[k]:
        demand[k][c] *= scale * GPD_TO_CFS
plen = defaultdict(float)
for a, b, _v, length, *_r in pipes:
    plen[a] += length / 2
    plen[b] += length / 2
tot_len = sum(plen.values())
for k in nodes:  # leaks and flushing, spread by length of main
    demand[k]["LOSS"] += AVG_MGD * 1e6 * NRW * GPD_TO_CFS * plen[k] / tot_len
avg_q = sum(sum(d.values()) for d in demand.values())
serves = defaultdict(list)
for lon, lat, nm in LANDMARKS:
    pt = Point(*xy_ft(lon, lat))
    k = nodes[int(ntree.query_nearest(pt)[0])]
    if math.dist(node_xy[k], (pt.x, pt.y)) < 900:
        serves[k].append(nm)

# ---- zone boundaries and boosters -------------------------------------------------------------
street_len = defaultdict(lambda: defaultdict(float))
for a, b, _v, length, _kind, name in pipes:
    if name:
        street_len[a][name] += length
        street_len[b][name] += length
cross = defaultdict(list)
for i, (a, b, *_r) in enumerate(pipes):
    if zone[a] != zone[b]:
        inner = a if zone[a] == "high" else b
        cross[hc[inner]].append(i)
closed, boosters = set(), []
used_bs = set()
for part, idx in sorted(cross.items(), key=lambda kv: str(kv[0])):
    members = [k for k in nodes if zone[k] == "high" and hc[k] == part]
    outer = lambda i: pipes[i][0] if zone[pipes[i][0]] == "main" else pipes[i][1]
    idx.sort(key=lambda i: (-elev[outer(i)], pipes[i][3]))
    feed = idx[0]
    closed.update(idx[1:])
    names = Counter()
    for k in members:
        for nm, ln in street_len[k].items():
            names[nm] += ln
    street = names.most_common(1)[0][0] if names else "Hill"
    bid = re.sub(r"[^A-Z0-9]", "", street.upper().split(" ")[0])[:12] or "HILL"
    while bid in used_bs:
        bid += "2"
    used_bs.add(bid)
    zmax, zmin = max(elev[k] for k in members), min(elev[k] for k in members)
    tgt = min(zmax + 92, zmin + 2.31 * 105)  # 40 psi at the top, at most ~105 psi at the bottom
    q = sum(sum(demand[k].values()) for k in members)
    boosters.append({"id": bid, "street": street, "feed": feed, "members": members, "tgt": max(tgt, zmax + 70), "q": q, "zmax": zmax, "zmin": zmin})
hz_of = {k: bs["id"] for bs in boosters for k in bs["members"]}

# ---- pipe size, material and age ------------------------------------------------------------
rng = random.Random(1895)


def pipe_kind(i):
    a, b, verts, length, kind, _name = pipes[i]
    mid = LineString([node_xy[a], *verts, node_xy[b]]).interpolate(0.5, normalized=True)
    if boro.contains(mid):
        if rng.random() < 0.22:  # the authority's replacement program has reached about a fifth of the old cast iron
            return ({1: 8, 2: 8, 3: 12}[kind], 130, f"DI-{rng.choice((2008, 2012, 2016, 2020))}")
        return ({1: 6, 2: 8, 3: 10}[kind], {1: 80, 2: 85, 3: 90}[kind], f"CI-{rng.choice((1898, 1908, 1924, 1931, 1948))}")
    if boro.buffer(1800).contains(mid):
        return ({1: 6, 2: 8, 3: 12}[kind], 105, f"CI-{rng.choice((1956, 1962, 1968))}")  # cement-lined cast iron, the first suburbs
    yr = 1998 if zone[a] == "high" or zone[b] == "high" else rng.choice((1974, 1979, 1986, 1991, 2003))
    return ({1: 8, 2: 8, 3: 12}[kind], 120, f"DI-{yr}")


kinds = [pipe_kind(i) for i in range(len(pipes))]


def spine(start, goal, members):
    adj = defaultdict(list)
    for i, (k1, k2, _v, length, *_r) in enumerate(pipes):
        if i in closed or k1 not in members or k2 not in members:
            continue
        adj[k1].append((k2, length, i))
        adj[k2].append((k1, length, i))
    dist, prev, pq, n = {start: 0.0}, {}, [(0.0, 0, start)], 0
    while pq:
        d, _, q = heapq.heappop(pq)
        if q == goal:
            break
        if d > dist.get(q, 1e18):
            continue
        for r, w, i in adj[q]:
            if d + w < dist.get(r, 1e18):
                dist[r], prev[r] = d + w, (q, i)
                n += 1
                heapq.heappush(pq, (d + w, n, r))
    out, q = [], goal
    while q in prev:
        q, i = prev[q]
        out.append(i)
    return out


main_nodes = [k for k in nodes if zone[k] == "main"]
main_set = set(main_nodes)
nearest_main = lambda xy: min(main_nodes, key=lambda k: math.dist(node_xy[k], xy))
plant_xy = xy_ft(*PLANT_LL)
plant_node = nearest_main(plant_xy)
for t in TANKS.values():
    t["xy"] = xy_ft(*t["ll"])
    t["node"] = nearest_main(t["xy"])
    t["ground"] = round(elevations([t["xy"]])[0], 1)
trunk, trunk_note = {}, {}
for tid, dia in (("NORWOOD_TANK", 16), ("BOOT_RD_TANK", 12)):
    path = spine(plant_node, TANKS[tid]["node"], main_set)[::-1]
    for n_, i in enumerate(path, 1):
        if dia > trunk.get(i, 0):
            trunk[i] = dia
            trunk_note[i] = f" ({'Norwood' if tid.startswith('NOR') else 'Boot Road'} transmission main)"
for i, d in trunk.items():
    if d > kinds[i][0]:
        kinds[i] = (d, 130, "DI-1994")  # laid with the 1994 plant
for bs in boosters:  # the booster's feed and its zone's first run are 8 inch at least
    i = bs["feed"]
    if kinds[i][0] < 8:
        kinds[i] = (8, 120, "DI-1998")
aqua_xy = xy_ft(*AQUA_LL)
ic_node = nearest_main(aqua_xy)

# ---- write the model -------------------------------------------------------------------------
J = lambda k: name_of[k]
CAT_NOTE = {"RES": "Homes", "COM": "Shops and offices", "IND": "Industry", "INST": "Schools, churches, public", "LOSS": "Leaks and flushing"}


def build(kinds, report=False):
    L = []
    a = L.append
    extra = []  # (id, elev, xy, note)
    a("[TITLE]")
    a("Downingtown Municipal Water Authority (PWSID 1150026), Chester County, Pennsylvania: a best-guess model from public data")
    a(";Real: service area (PA DEP), hydrants (Chester County, one junction each, named by facility number), streets, lidar ground (USGS 3DEP),")
    a(f";demands from {n_par} county parcels and their address points and buildings, scaled to the authority's {AVG_MGD} MGD with {NRW:.0%} lost;")
    a(";plant on Water Plant Way (2.5 MGD), Norwood Rd and Boot Rd tank sites, the Aqua interconnect site, plant chlorine.")
    a(";Assumed: pipe sizes, materials and ages, tank heights, pump curves, hilltop boosters. Not the authority's own model.")
    a("")
    jl = ["[JUNCTIONS]", ";ID              Elev        Demand      Pattern     ;zone, street, what it serves"]
    multi = []
    for k in nodes:
        d = {c: q for c, q in demand.get(k, {}).items() if q > 0}
        zn = f"{hz_of[k]} booster zone" if zone[k] == "high" else "main zone"
        tail = ""
        if name_of[k] in hyd_info and hyd_info[name_of[k]]:
            tail = f"; hydrant at {hyd_info[name_of[k]][1].get('Location_D', '').strip()}"
        tail += "".join(f"; {s}" for s in serves[k])
        if len(d) <= 1:
            cat, q = next(iter(d.items()), ("RES", 0.0))
            jl.append(f"{J(k):<16} {elev[k]:<11.2f} {q:<11.6f} {cat:<11} ;{zn}{tail}")
        else:
            jl.append(f"{J(k):<16} {elev[k]:<11.2f} 0           {'':<11} ;{zn}, mixed use{tail}")
            multi.append(k)
    pe = elevations([plant_xy])[0]
    px, py = plant_xy
    nx, ny = node_xy[plant_node]
    extra.append(("PLANT_SUCT", pe, (px - 40, py - 30), "high-service pump suction header"))
    extra.append(("PLANT_DISCH", pe, (px + 40, py + 30), "high-service pump discharge header (plant meter)"))
    for bs in boosters:
        i = bs["feed"]
        k1, k2 = pipes[i][:2]
        hk, mk = (k1, k2) if zone[k1] == "high" else (k2, k1)
        (hx, hy), (mx, my) = node_xy[hk], node_xy[mk]
        el = (elev[hk] + elev[mk]) / 2
        bs["hk"], bs["mk"] = hk, mk
        bs["suct_el"] = el
        extra.append((f"{bs['id']}_S", el, (mx + (hx - mx) * 0.45, my + (hy - my) * 0.45), f"{bs['street']} booster suction"))
        extra.append((f"{bs['id']}_D", el, (mx + (hx - mx) * 0.55, my + (hy - my) * 0.55), f"{bs['street']} booster discharge"))
    ix, iy = node_xy[ic_node]
    extra.append(("AQUA_IC", elev[ic_node], (ix + (aqua_xy[0] - ix) * 0.5, iy + (aqua_xy[1] - iy) * 0.5), "interconnect vault, DMWA side"))
    for nid, el, _xy, note in extra:
        jl.append(f"{nid:<16} {el:<11.2f} 0           {'':<11} ;{note}")
    L += jl
    a("")
    a("[RESERVOIRS]")
    a(";ID              Head        Pattern")
    a(f"{'CLEARWELL':<16} {CLEARWELL:<11.2f} {'':<11} ;Downingtown water treatment plant clearwell (Brandywine Creek, Marsh Creek releases and one well)")
    a(f"{'AQUA_PA':<16} {470:<11.2f} {'':<11} ;Aqua Pennsylvania main system (grade assumed)")
    a("")
    a("[TANKS]")
    a(";ID              Elevation   InitLevel   MinLevel    MaxLevel    Diameter    MinVol      VolCurve    Overflow")
    for tid, t in TANKS.items():
        g = t["ground"]
        a(f"{tid:<16} {g:<11.1f} {470 - g:<11.1f} {TANK_LO - g:<11.1f} {OVERFLOW - g:<11.1f} {t['dia']:<11} 0           *           Yes   ;{t['note']}")
    a("")
    a("[PIPES]")
    a(";ID              Node1            Node2            Length      Diameter    Roughness   MinorLoss   Status")
    pipe_id, tag_of = {}, {}
    feeds = {bs["feed"]: bs for bs in boosters}
    for i, (k1, k2, verts, length, kind, name) in enumerate(pipes):
        p = f"P{i + 1}"
        pipe_id[i] = p
        d, c, mat = kinds[i]
        tag_of[p] = mat
        if i in feeds:
            bs = feeds[i]
            a(f"{p:<16} {J(bs['mk']):<16} {bs['id'] + '_S':<16} {length * 0.45:<11.1f} {d:<11} {c:<11} 0           Open        ;{name} (to the {bs['street']} booster)")
            a(f"{p + 'B':<16} {bs['id'] + '_D':<16} {J(bs['hk']):<16} {length * 0.45:<11.1f} {d:<11} {c:<11} 0.5         CV          ;{name} (booster discharge, check valve)")
            tag_of[p + "B"] = mat
            continue
        st = "Closed" if i in closed else "Open"
        note = f";{name}" + (" (zone boundary valve, kept shut)" if i in closed else "") + trunk_note.get(i, "")
        a(f"{p:<16} {J(k1):<16} {J(k2):<16} {length:<11.1f} {d:<11} {c:<11} 0           {st:<11} {note}")
    a(f"{'PLANT_INTAKE':<16} {'CLEARWELL':<16} {'PLANT_SUCT':<16} {60:<11} {24:<11} {130:<11} 1.5         Open        ;clearwell to the pump suction header")
    pl = math.dist(plant_xy, node_xy[plant_node]) * 1.2 + 100
    a(f"{'PLANT_MAIN':<16} {'PLANT_DISCH':<16} {J(plant_node):<16} {pl:<11.1f} {16:<11} {130:<11} 0           CV          ;plant discharge main (check valve)")
    for tid, t in TANKS.items():
        ln = math.dist(t["xy"], node_xy[t["node"]]) * 1.15 + 60
        a(f"{tid + '_RISER':<16} {J(t['node']):<16} {tid:<16} {ln:<11.1f} {16 if tid.startswith('NOR') else 12:<11} {120:<11} 1           Open        ;tank fill and draw line")
    icl = math.dist(aqua_xy, node_xy[ic_node])
    a(f"{'AQUA_IC_PIPE':<16} {'AQUA_IC':<16} {J(ic_node):<16} {icl * 0.6 + 50:<11.1f} {12:<11} {120:<11} 0           Open        ;interconnect main, DMWA side")
    a(f"{'AQUA_FEED':<16} {'AQUA_PA':<16} {'AQUA_IC_A':<16} {icl * 0.6 + 50:<11.1f} {12:<11} {120:<11} 0           Open        ;Aqua main to the interconnect vault")
    extra.append(("AQUA_IC_A", elev[ic_node], (ix + (aqua_xy[0] - ix) * 0.8, iy + (aqua_xy[1] - iy) * 0.8), "interconnect vault, Aqua side"))
    L.insert(L.index("[RESERVOIRS]") - 1, f"{'AQUA_IC_A':<16} {elev[ic_node]:<11.2f} 0           {'':<11} ;interconnect vault, Aqua side")
    a("")
    hs_head = OVERFLOW + 8 - CLEARWELL
    hs_q = 1.95  # each high-service pump, cfs (1.25 MGD): two of them make the plant's 2.5 MGD
    a("[PUMPS]")
    a(";ID              Node1            Node2            Parameters")
    a(f"{'HSP1':<16} {'PLANT_SUCT':<16} {'PLANT_DISCH':<16} HEAD HSP_CURVE   ;high-service pump 1 (lead, on the Norwood tank)")
    a(f"{'HSP2':<16} {'PLANT_SUCT':<16} {'PLANT_DISCH':<16} HEAD HSP_CURVE   ;high-service pump 2 (lag)")
    a(f"{'HSP3':<16} {'PLANT_SUCT':<16} {'PLANT_DISCH':<16} HEAD HSP_CURVE   ;high-service pump 3 (standby)")
    for bs in boosters:
        a(f"{bs['id'] + '_PUMP':<16} {bs['id'] + '_S':<16} {bs['id'] + '_D':<16} HEAD {bs['id'] + '_C':<11} ;{bs['street']} booster, domestic pump ({len(bs['members'])} junctions, {bs['zmin']:.0f}-{bs['zmax']:.0f} ft)")
        a(f"{bs['id'] + '_FIRE':<16} {bs['id'] + '_S':<16} {bs['id'] + '_D':<16} HEAD {bs['id'] + '_F':<11} ;{bs['street']} booster, fire pump (starts on low pressure)")
    a("")
    a("[VALVES]")
    a(";ID              Node1            Node2            Diameter    Type  Setting     MinorLoss")
    a(f"{'AQUA_VALVE':<16} {'AQUA_IC_A':<16} {'AQUA_IC':<16} {12:<11} FCV   {2.0:<11} 0     ;emergency interconnect with Aqua, normally shut, 2 cfs when open")
    a("")
    a("[TAGS]")
    a(";Pipe material and install year (CI cast iron, DI ductile iron); hydrant junctions carry their county facility number")
    for p, mat in tag_of.items():
        a(f"LINK {p:<16} {mat}")
    a("LINK PLANT_MAIN       DI-1994")
    a("")
    a("[DEMANDS]")
    a(";Junction        Demand      Pattern     Category")
    for k in multi:
        for cat, q in sorted(demand[k].items()):
            if q > 0:
                a(f"{J(k):<16} {q:<11.6f} {cat:<11} ;{CAT_NOTE[cat]}")
    a("")
    a("[STATUS]")
    a("HSP2             Closed")
    a("HSP3             Closed")
    a("AQUA_VALVE       Closed")
    for bs in boosters:
        a(f"{bs['id'] + '_FIRE':<16} Closed")
    a("")
    a("[PATTERNS]")

    def pat(name, vals, note):
        s = sum(vals) / len(vals)
        a(f";{note}")
        for j in range(0, len(vals), 12):
            a(f"{name:<16} " + "  ".join(f"{v / s:.3f}" for v in vals[j : j + 12]))

    pat("RES", [0.50, 0.42, 0.38, 0.38, 0.45, 0.75, 1.30, 1.65, 1.50, 1.20, 1.05, 1.00, 0.98, 0.92, 0.90, 0.95, 1.10, 1.40, 1.60, 1.50, 1.25, 1.00, 0.78, 0.60], "Homes, hour 0 = midnight")
    pat("COM", [0.30, 0.25, 0.25, 0.25, 0.30, 0.45, 0.80, 1.20, 1.55, 1.70, 1.75, 1.80, 1.80, 1.75, 1.70, 1.60, 1.45, 1.30, 1.10, 0.90, 0.70, 0.55, 0.45, 0.35], "Shops, offices and restaurants")
    pat("IND", [0.60, 0.60, 0.60, 0.60, 0.65, 0.80, 1.20, 1.40, 1.40, 1.40, 1.40, 1.35, 1.30, 1.40, 1.40, 1.35, 1.20, 1.00, 0.90, 0.80, 0.75, 0.70, 0.65, 0.60], "Industry: two shifts")
    pat("INST", [0.20, 0.20, 0.20, 0.20, 0.25, 0.40, 0.90, 1.80, 2.10, 2.00, 1.90, 1.95, 2.00, 1.90, 1.80, 1.20, 0.80, 0.60, 0.50, 0.45, 0.40, 0.30, 0.25, 0.20], "Schools, churches and public buildings")
    pat("LOSS", [1.0] * 24, "Leaks and flushing: steady")
    a(";Electricity price multiplier: on-peak 8 am to 8 pm")
    a("PRICE            " + "  ".join("0.700" if h < 8 or h >= 20 else "1.300" for h in range(12)))
    a("PRICE            " + "  ".join("0.700" if h < 8 or h >= 20 else "1.300" for h in range(12, 24)))
    a("")
    a("[CURVES]")
    a(";ID              X-Value     Y-Value")
    a(";PUMP: high-service pump (cfs, ft)")
    for f_, h in ((0.0, 1.22), (1.0, 1.0), (1.5, 0.72)):
        a(f"{'HSP_CURVE':<16} {hs_q * f_:<11.4f} {hs_head * h:<11.1f}")
    a(";EFFICIENCY: high-service pump (cfs, %)")
    for f_, e in ((0.3, 50), (0.7, 74), (1.0, 82), (1.3, 76), (1.6, 60)):
        a(f"{'HSP_EFF':<16} {hs_q * f_:<11.4f} {e:<11}")
    for bs in boosters:
        head = bs["tgt"] - (TANK_LO + 8) + 6
        qd = max(0.12, 3.0 * bs["q"])
        a(f";PUMP: {bs['street']} domestic booster (cfs, ft)")
        for f_, h in ((0.0, 1.25), (1.0, 1.0), (1.8, 0.55)):
            a(f"{bs['id'] + '_C':<16} {qd * f_:<11.4f} {head * h:<11.1f}")
        a(f";PUMP: {bs['street']} fire pump, 1,000 gpm (cfs, ft)")
        for f_, h in ((0.0, 1.20), (1.0, 0.85), (1.5, 0.60)):
            a(f"{bs['id'] + '_F':<16} {2.23 * f_:<11.4f} {head * h:<11.1f}")
    a("")
    a("[CONTROLS]")
    g = TANKS["NORWOOD_TANK"]["ground"]
    a(";Lead plant pump follows the Norwood Road tank; the lag pump helps on the big days")
    a(f"LINK HSP1 OPEN IF NODE NORWOOD_TANK BELOW {470 - g:.1f}")
    a(f"LINK HSP1 CLOSED IF NODE NORWOOD_TANK ABOVE {OVERFLOW - 3 - g:.1f}")
    a(f"LINK HSP2 OPEN IF NODE NORWOOD_TANK BELOW {466 - g:.1f}")
    a(f"LINK HSP2 CLOSED IF NODE NORWOOD_TANK ABOVE {474 - g:.1f}")
    a("")
    a("[RULES]")
    a("RULE STANDBY_PUMP")
    a(f"IF TANK NORWOOD_TANK LEVEL BELOW {TANK_LO + 3 - g:.1f}")
    a("THEN PUMP HSP3 STATUS IS OPEN")
    a("ELSE PUMP HSP3 STATUS IS CLOSED")
    a("PRIORITY 1")
    a("")
    a("RULE AQUA_INTERCONNECT")
    a(f"IF TANK NORWOOD_TANK LEVEL BELOW {TANK_LO - 6 - g:.1f}")
    a("THEN VALVE AQUA_VALVE SETTING IS 2.0")
    a("ELSE VALVE AQUA_VALVE STATUS IS CLOSED")
    a("PRIORITY 2")
    for bs in boosters:
        top = max(bs["members"], key=lambda k: elev[k])
        a("")
        a(f"RULE {bs['id']}_FIRE_ON")
        a(f"IF JUNCTION {J(top)} PRESSURE BELOW 25")
        a(f"THEN PUMP {bs['id']}_FIRE STATUS IS OPEN")
        a("PRIORITY 3")
        a("")
        a(f"RULE {bs['id']}_FIRE_OFF")
        a(f"IF JUNCTION {J(top)} PRESSURE ABOVE 60")
        a(f"THEN PUMP {bs['id']}_FIRE STATUS IS CLOSED")
        a("PRIORITY 2")
    a("")
    a("[ENERGY]")
    a("Global Efficiency  72")
    a("Global Price       0.11")
    a("Global Pattern     PRICE")
    a("Demand Charge      12")
    for p in ("HSP1", "HSP2", "HSP3"):
        a(f"Pump {p:<13} Efficiency HSP_EFF")
    a("")
    a("[QUALITY]")
    a(";Node            InitQual")
    a("CLEARWELL        1.6")
    a("AQUA_PA          1.0")
    for tid in TANKS:
        a(f"{tid:<16} 1.2")
    for k in nodes:
        a(f"{J(k):<16} 1.0")
    for nid, *_r in extra:
        a(f"{nid:<16} 1.0")
    a("")
    a("[REACTIONS]")
    a("Order Bulk       1")
    a("Order Tank       1")
    a("Order Wall       1")
    a("Global Bulk      -0.35")
    a("Global Wall      -0.10")
    a(";Old unlined cast iron eats chlorine faster at the wall")
    for i in range(len(pipes)):
        if kinds[i][2].startswith("CI-1") and int(kinds[i][2][3:]) < 1950:
            a(f"Wall {pipe_id[i]:<16} -0.5")
    a("")
    a("[MIXING]")
    a("NORWOOD_TANK     MIXED")
    a("BOOT_RD_TANK     2COMP       0.20")
    a("")
    a("[TIMES]")
    a("Duration           72:00")
    a("Hydraulic Timestep 1:00")
    a("Quality Timestep   0:05")
    a("Rule Timestep      0:06")
    a("Pattern Timestep   1:00")
    a("Report Timestep    1:00")
    a("Start ClockTime    12 am")
    a("Statistic          None")
    a("")
    a("[REPORT]")
    a("Status           No")
    a("Summary          No")
    a("Energy           Yes")
    a("")
    a("[OPTIONS]")
    a("Units            CFS")
    a("Headloss         H-W")
    a("Trials           60")
    a("Accuracy         0.001")
    a("CheckFreq        2")
    a("MaxCheck         10")
    a("DampLimit        0.01")
    a("Unbalanced       Continue 10")
    a("Pattern          RES")
    a("Demand Multiplier 1.0")
    a("Quality          Chlorine mg/L")
    a("Tolerance        0.01")
    a("")
    a("[COORDINATES]")
    a(";Node             X-Coord (longitude)  Y-Coord (latitude)")

    def ll(xy):
        x, y = TO_LL.transform(*xy)
        return f"{x:.7f}         {y:.7f}"

    for k in nodes:
        a(f"{J(k):<16} {ll(node_xy[k])}")
    for nid, _el, xy, _n in extra:
        a(f"{nid:<16} {ll(xy)}")
    a(f"{'CLEARWELL':<16} {ll((plant_xy[0] - 120, plant_xy[1] - 80))}")
    a(f"{'AQUA_PA':<16} {ll(aqua_xy)}")
    for tid, t in TANKS.items():
        a(f"{tid:<16} {ll(t['xy'])}")
    a("")
    a("[VERTICES]")
    a(";Link             X-Coord          Y-Coord")
    for i, (k1, k2, verts, *_r) in enumerate(pipes):
        if i in feeds:
            continue
        for v in verts:
            a(f"{pipe_id[i]:<16} {ll(v)}")
    a("")
    a("[LABELS]")
    a(";X-Coord (longitude)  Y-Coord (latitude)  Label & Anchor Node")
    for nm, g_ in muni_shapes:
        mem = [k for k in nodes if g_.contains(Point(node_xy[k]))]
        if len(mem) > 25:
            x = sorted(node_xy[k][0] for k in mem)[len(mem) // 2]
            y = sorted(node_xy[k][1] for k in mem)[len(mem) // 2]
            a(f'{ll((x, y))}  "{nm if nm == "Downingtown" else nm + " Township"}"')
    a(f'{ll((plant_xy[0], plant_xy[1] - 260))}  "Water treatment plant"  CLEARWELL')
    for tid, t in TANKS.items():
        a(f'{ll((t["xy"][0], t["xy"][1] + 220))}  "{"Norwood Rd tank" if tid.startswith("NOR") else "Boot Rd tank"}"  {tid}')
    for bs in boosters:
        if len(bs["members"]) >= 12:
            x = sum(node_xy[k][0] for k in bs["members"]) / len(bs["members"])
            y = sum(node_xy[k][1] for k in bs["members"]) / len(bs["members"])
            a(f'{ll((x, y))}  "{bs["street"]} booster zone"')
    a("")
    a("[BACKDROP]")
    a("Units            Degrees")
    a("")
    a("[END]")
    return L, pipe_id, extra


# ---- size the pipes for peak hour with EPANET (wntr) --------------------------------------
import wntr  # noqa: E402

SIZES = [6, 8, 10, 12, 16, 20, 24]
for rnd in range(6):
    L, pipe_id, _x = build(kinds)
    with tempfile.NamedTemporaryFile("w", suffix=".inp", delete=False) as fh:
        fh.write("\n".join(L) + "\n")
    wn = wntr.network.WaterNetworkModel(fh.name)
    wn.options.time.duration = 48 * 3600
    wn.options.quality.parameter = "NONE"
    res = wntr.sim.EpanetSimulator(wn).run_sim(file_prefix=tempfile.mkdtemp() + "/s")
    vel = res.link["velocity"].abs().max() * 3.28084  # wntr works in SI: m/s -> ft/s
    pres = res.node["pressure"] * 1.42197  # m -> psi
    jun = [n for n in wn.junction_name_list]
    lo = pres[jun].min().min()
    bump = 0
    for i, p in pipe_id.items():
        if p in vel and vel[p] > 3.5 and kinds[i][0] < 24:
            d, c, mat = kinds[i]
            kinds[i] = (SIZES[SIZES.index(d) + 1], c, mat)
            bump += 1
    lvl = {t: (res.node["head"][t].min() * 3.28084, res.node["head"][t].max() * 3.28084) for t in TANKS}
    print(f"round {rnd}: upsized {bump}, lowest pressure {lo:.1f} psi, tanks {', '.join(f'{t} {a:.0f}-{b:.0f}' for t, (a, b) in lvl.items())}")
    if not bump:
        break
pmin = pres[jun].min()
low_nodes = pmin[pmin < 25]
pmax = pres[jun].max()
L, pipe_id, extra = build(kinds)
open(OUT, "w", newline="\r\n").write("\n".join(L) + "\n")

print(f"{len(nodes)} street junctions ({len(hyd_nodes)} hydrants, {n_off} hydrants too far from a street), {len(pipes)} pipes, {joined} outlying pieces joined")
print(f"{n_par} parcels {dict(ncat)}; demand scale {scale:.2f}; avg {avg_q:.3f} cfs ({avg_q * 646317 / 1e6:.2f} MGD)")
print(f"zones: main {len(main_nodes)}, boosters {[(b['id'], len(b['members']), round(b['zmin']), round(b['zmax'])) for b in boosters]}; {len(closed)} boundary valves")
print(f"pressure {pmin.min():.0f}-{pmax.max():.0f} psi; {len(low_nodes)} junctions dip below 25 psi; {(pmax > 100).sum()} above 100 psi")
print(f"tank grounds {[(t, v['ground']) for t, v in TANKS.items()]}; plant node {J(plant_node)}; interconnect at {J(ic_node)}")
print(f"diameters {Counter(k[0] for k in kinds)}")

# ---- thumbnail and the map layers that ride with the example ----------------------------------
if THUMB:
    W, H, PAD = 320, 128, 8
    pts = [node_xy[k] for k in nodes]
    x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
    y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
    sc = min((W - 2 * PAD) / (x1 - x0), (H - 2 * PAD) / (y1 - y0))
    ox, oy = (W - (x1 - x0) * sc) / 2, (H - (y1 - y0) * sc) / 2
    sv = lambda xy: (ox + (xy[0] - x0) * sc, H - (oy + (xy[1] - y0) * sc))
    paths = defaultdict(list)
    for i, (k1, k2, verts, *_r) in enumerate(pipes):
        if i in closed:
            continue
        z = "high" if zone[k1] == "high" and zone[k2] == "high" else "main"
        seq = [sv(node_xy[k1])] + [sv(v) for v in verts] + [sv(node_xy[k2])]
        paths[(z, kinds[i][0] >= 12)].append("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in seq))
    colour = {"main": "#2563eb", "high": "#7c3aed"}
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}"><rect width="{W}" height="{H}" fill="#eef2f5"/>']
    for (z, big), ds in sorted(paths.items()):
        svg.append(f'<path d="{" ".join(ds)}" fill="none" stroke="{colour[z]}" stroke-width="{2.2 if big else 1.0}" stroke-linecap="round"/>')
    dot = lambda xy, r, c: svg.append(f'<circle cx="{sv(xy)[0]:.1f}" cy="{sv(xy)[1]:.1f}" r="{r}" fill="{c}" stroke="#fff" stroke-width="1.2"/>')
    for k in hyd_nodes:
        dot(node_xy[k], 1.4, "#dc2626")
    dot(plant_xy, 4.5, "#ea580c")
    for t in TANKS.values():
        dot(t["xy"], 4.5, "#0e7490")
    svg.append("</svg>")
    open(THUMB, "w").write("".join(svg))

if LAYERS:
    hf = []
    for h, info in sorted(hyd_info.items()):
        if not info:
            continue
        pt, p = info
        lon, lat = TO_LL.transform(pt.x, pt.y)
        hf.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
                   "properties": {"hydrant": h[1:], "location": (p.get("Location_D") or "").strip(), "municipality": p.get("Muni_Abrv")}})
    simple = sa_ll.simplify(0.00005)
    ring = lambda r: [[round(x, 5), round(y, 5)] for x, y, *_ in r.coords]
    sa_geo = {"type": "Polygon", "coordinates": [ring(simple.exterior)] + [ring(r) for r in simple.interiors]}
    json.dump({"hydrants": {"type": "FeatureCollection", "features": hf},
               "service_area": {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": sa_geo, "properties": {"name": "Downingtown Municipal Water Authority", "pwsid": "1150026"}}]}},
              open(LAYERS, "w"))
