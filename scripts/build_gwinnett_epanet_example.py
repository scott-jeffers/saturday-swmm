"""Build the Gwinnett EPANET example: Gwinnett County's water system, from the county's own public GIS.

This one starts from the real pipes. Gwinnett County publishes its water network
on a public map service (services3.arcgis.com, Utility FeatureServer), so:
What is real:
  - every potable main 12 inches and larger, plus the 8 and 10 inch mains that
    close loops between them (about 2,000 miles), with the county's own size,
    material and install year; series pieces are merged into one pipe of the
    same size, named by the county facility number of its longest piece. Where a
    piece only reaches the rest through smaller mains, the shortest path through
    those smaller mains is kept too.
  - the two filter plants on Buford Dam Road (Lanier 150 MGD, Shoal Creek 75 MGD)
    and the seven tank sites with the capacities the county lists for them
  - the 29 pressure reducing valves on the county map (a layer; a zone-edge PRV
    takes the county's ID when one is within 800 ft)
  - demand: 291,000 county water meter locations (size and premise type only; no
    names or addresses are read), each on its nearest junction, scaled to the 80
    million gallons a day the county reports (2025 water quality report), so
    leakage is spread with the use
  - ground (USGS 3DEP lidar), county road names, schools and city limits
What is assumed: the pressure zone grades and where their edges fall (from ground
elevation), a PRV wherever a main crosses into a lower zone, tank heights,
pump-back stations at the low tanks, pump curves, the plant controls, and what
each meter size uses. Dead-end mains under 12 inches and all service-size mains
are left out, like a master-plan model: good for transmission, storage and zone
questions, not for one street's fire flow.

Usage: python scripts/build_gwinnett_epanet_example.py <cache dir> <out.inp> [thumb.svg] [layers.json]
Downloads from Gwinnett County and USGS into the cache dir the first time (about 230 MB).
Needs shapely, pyproj and wntr (pip install shapely pyproj wntr).
"""
import heapq
import json
import math
import os
import re
import sys
import tempfile
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

from pyproj import Transformer
from shapely.geometry import LineString, Point, shape
from shapely.strtree import STRtree

if os.environ.get("PYTHONHASHSEED") != "0":  # keep the output the same run to run
    os.environ["PYTHONHASHSEED"] = "0"
    os.execv(sys.executable, [sys.executable, *sys.argv])
SRC, OUT = sys.argv[1], sys.argv[2]
THUMB = sys.argv[3] if len(sys.argv) > 3 else None
LAYERS = sys.argv[4] if len(sys.argv) > 4 else None
GC = "https://services3.arcgis.com/RfpmnkSAQleRbndX/ArcGIS/rest/services"
os.makedirs(SRC, exist_ok=True)


def fetch(service: str, layer: int, name: str, fields: str) -> list:
    """A whole Gwinnett County layer, cached as <name>.geojson."""
    fn = f"{SRC}/{name}.geojson"
    if not os.path.exists(fn):
        base = f"{GC}/{service}/FeatureServer/{layer}/query?"

        def get(q):
            for _ in range(5):
                try:
                    return json.load(urllib.request.urlopen(base + urllib.parse.urlencode(q), timeout=180))
                except Exception as e:  # noqa: BLE001 - the service drops the odd page
                    err = e
            raise err

        n = get({"where": "1=1", "returnCountOnly": "true", "f": "json"})["count"]
        page = lambda o: get({"where": "1=1", "outFields": fields, "outSR": 4326, "resultOffset": o, "resultRecordCount": 2000, "orderByFields": "OBJECTID", "f": "geojson"})["features"]
        feats = []
        with ThreadPoolExecutor(6) as ex:
            for fs in ex.map(page, range(0, n, 2000)):
                feats += fs
        json.dump({"type": "FeatureCollection", "features": feats}, open(fn, "w"))
    return json.load(open(fn))["features"]


mains = fetch("Utility", 10, "mains", "OBJECTID,FACILITYID,PIPE_SIZE,MATERIAL,PIPE_CLASSIFICATION,YEAR_INSTALL")
valves = fetch("Utility", 12, "valves", "OBJECTID,FACILITYID,VALVE_SIZE,NORMALPOSITION,SUBTYPE,FUNCTION_,CPSYSTEMSTATUS,COMMENTS")
structs = fetch("Utility", 15, "structures", "OBJECTID,FACILITYID,SUBTYPE,FACILITY_NAME,CAPACITY,ADDRESS,STRNAME,YEAR_INSTALL")
meters = fetch("Water_Meters_-_LCRR_view", 0, "meters", "OBJECTID,METER_SIZE,NUM_UNITS,PREMISE_TY")  # no names or addresses
roads = fetch("GC_Maintained_Roads", 0, "roads", "OBJECTID,FULLNAME,ROADCLASS")
schools = fetch("Administrative", 13, "schools", "OBJECTID,NAME,TYPE,STATUS")
cities = fetch("Administrative", 4, "cities", "OBJECTID,CITY_NAME")
hydrants = fetch("Utility", 11, "hydrants", "OBJECTID,FACILITYID,YEAR_INSTALL")

TO_FT = Transformer.from_crs("EPSG:4326", "EPSG:2240", always_xy=True)  # Georgia West, US feet
TO_LL = Transformer.from_crs("EPSG:2240", "EPSG:4326", always_xy=True)
xy_ft = lambda lon, lat: TO_FT.transform(lon, lat)
GPD_TO_CFS = 1 / 646317.0
MGD_TO_CFS = 1e6 * GPD_TO_CFS

# ---- facts used (sources in the header) ---------------------------------------------------
AVG_MGD = 80.0  # "more than 80 million gallons of drinking water per day" (2025 water quality report)
NRW = 0.10  # assumed share lost to leaks, flushing and meters
MIN_DIA = 12  # the backbone: every main this size and up
LOOP_DIA = 8  # smaller mains down to this size stay where they close a loop (dead ends are trimmed)
MAX_PIPE = 2500.0  # longest merged pipe (ft)
SMOOTH_FT = 4000.0  # zones follow ground smoothed over this radius
MIN_PART = 40  # zone pieces smaller than this join a neighbour
PRV_PUSH = 20.0  # PRVs into a zone with tanks hold this much above the tanks' top, so the tanks fill (they shut off when full)
# Pressure zones (assumed): grade in ft. Junctions go to the lowest zone that still gives them 40 psi.
ZONES = [("HIGH", 1350.0, "Bogan Road high zone"), ("MAIN", 1250.0, "main zone"), ("LOW", 1150.0, "low zone")]
HIGH_FROM, LOW_BELOW = 1150.0, 960.0  # smoothed ground that puts a junction in the high or a low zone
HGL = {z: h for z, h, _ in ZONES}
ZNAME = {z: n for z, _, n in ZONES}
ORDER = {z: i for i, (z, *_r) in enumerate(ZONES)}
# Tank sites from the county's Water Network Structures layer. Height and zone are assumed.
TANK_PLAN = {  # tanks that float on a zone
    "BOGAN RD": ("HIGH", 5.0, "Bogan Road tank, 2868 N Bogan Rd, Buford"),
    "ROCK QUARRY": ("MAIN", 10.0, "Rock Quarry tank, 2710 W Rock Quarry Rd, Buford"),
    "LANIER MTN": ("MAIN", 5.0, "Lanier Mountain tank, 2270 Highpoint Rd, Snellville"),
    "KNOBHILL": ("MAIN", 0.4, "Knob Hill tanks, 2622 Club Dr, Lawrenceville"),
}
# Tanks too low to float the main zone: ground storage that fills at night and is pumped back by day.
# (id, county facility name, MG, cycle MG a day, note)
PUMPED = [("GRAYSON", "GRAYSON TANKS", 20.0, 6.0, "Grayson tanks, 300 Grayson New Hope Rd (two 10 MG tanks as one)"),
          ("ROCKBRIDGE", "ROCKBRIDGE ROAD TANK", 5.0, 1.0, "Rockbridge Road tank, 303 Rockbridge Rd, Lilburn"),
          ("NORCROSS", "NORCROSS TANK", 5.0, 1.5, "Norcross tank, 278 Langford Dr, Norcross")]

# ---- the county's mains --------------------------------------------------------------------
key = lambda xy: (round(xy[0] / 4), round(xy[1] / 4))  # pieces meet within ~4 ft
E = []  # (a, b, pts, dia, mat, year, cls, fid, length)
node_xy: dict = {}
_dupe = set()
for f in mains:
    p, g = f["properties"], f["geometry"]
    if not g:
        continue
    for c in (g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]):
        pts = [xy_ft(*q[:2]) for q in c]
        ln = sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
        a, b = key(pts[0]), key(pts[-1])
        if a == b or ln < 0.5:
            continue
        sig = (p["FACILITYID"], min(a, b), max(a, b))
        if sig in _dupe:
            continue  # the county layer has a few mains drawn twice
        _dupe.add(sig)
        node_xy.setdefault(a, pts[0])
        node_xy.setdefault(b, pts[-1])
        E.append((a, b, pts, int(p["PIPE_SIZE"] or 0), (p["MATERIAL"] or "UNK").strip(), p["YEAR_INSTALL"], p["PIPE_CLASSIFICATION"], p["FACILITYID"], ln))


# The county draws pieces that meet a few feet apart, and tees that land on the middle of another
# main without a break. Ends within SNAP_FT are one node; a loose end that lands on another main splits it.
SNAP_FT = 6.0
_keys = sorted(node_xy)
_tree = STRtree([Point(node_xy[k]) for k in _keys])
_par: dict = {}


def _find(x):
    while _par.setdefault(x, x) != x:
        _par[x] = _par[_par[x]]
        x = _par[x]
    return x


for _k in _keys:
    for _j in _tree.query(Point(node_xy[_k]).buffer(SNAP_FT)):
        _par[_find(_keys[int(_j)])] = _find(_k)
E = [(_find(e[0]), _find(e[1])) + e[2:] for e in E if _find(e[0]) != _find(e[1])]
_deg = Counter(k for e in E for k in e[:2])
_lines = [LineString(e[2]) for e in E]
_lt = STRtree(_lines)
_splits = defaultdict(list)
for _k in sorted(k for k, dg in _deg.items() if dg == 1):
    _pt = Point(node_xy[_k])
    for _j in sorted(int(j) for j in _lt.query(_pt.buffer(SNAP_FT))):
        _e = E[_j]
        if _k in _e[:2] or _lines[_j].distance(_pt) > SNAP_FT:
            continue
        _s = _lines[_j].project(_pt)
        if 1 < _s < _lines[_j].length - 1:
            _splits[_j].append((_s, _k))
            break
_E2 = []
for _i, _e in enumerate(E):
    if _i not in _splits:
        _E2.append(_e)
        continue
    _ln = _lines[_i]
    _stops = [(0.0, _e[0])] + sorted(_splits[_i]) + [(_ln.length, _e[1])]
    for (_s0, _k0), (_s1, _k1) in zip(_stops, _stops[1:]):
        if _k0 == _k1 or _s1 - _s0 < 0.5:
            continue
        _seg = [node_xy[_k0]] + [q for q in _e[2] if _s0 + 0.5 < _ln.project(Point(q)) < _s1 - 0.5] + [node_xy[_k1]]
        _E2.append((_k0, _k1, _seg) + _e[3:8] + (_s1 - _s0,))
E = _E2


def union_find(idx):
    par = {}

    def find(x):
        while par.setdefault(x, x) != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    for i in idx:
        par[find(E[i][0])] = find(E[i][1])
    return {n: find(n) for n in par}


big = [i for i, e in enumerate(E) if e[3] >= LOOP_DIA]
comp = union_find(big)
clen = Counter()
for i in big:
    clen[comp[E[i][0]]] += E[i][8]
main_c = max(clen, key=clen.get)
adj = defaultdict(list)
for i, e in enumerate(E):
    adj[e[0]].append((e[1], e[8], i))
    adj[e[1]].append((e[0], e[8], i))
keep, main_nodes0, joined = set(big), {n for n, r in comp.items() if r == main_c}, 0
for r in sorted(set(comp.values()) - {main_c}, key=lambda r: (-clen[r], str(r))):
    if clen[r] < 1500:
        continue
    src = sorted(n for n, rr in comp.items() if rr == r)
    dist, prev = {s: 0.0 for s in src}, {}
    pq = [(0.0, k, s) for k, s in enumerate(src)]
    heapq.heapify(pq)
    cnt, goal = len(pq), None
    while pq:
        d, _, q = heapq.heappop(pq)
        if d > dist.get(q, 1e18) or d > 8000:
            continue
        if q in main_nodes0:
            goal = q
            break
        for rr, w, i in adj[q]:
            if d + w < dist.get(rr, 1e18):
                dist[rr], prev[rr] = d + w, (q, i)
                cnt += 1
                heapq.heappush(pq, (d + w, cnt, rr))
    if goal is None:
        continue
    q = goal
    while q in prev:
        q, i = prev[q]
        keep.add(i)
    main_nodes0 |= set(src)
    joined += 1
comp = union_find(keep)
size = Counter(comp[E[i][0]] for i in keep)
main_c = max(size, key=size.get)
keep = set(i for i in keep if comp[E[i][0]] == main_c)
# Trim the small mains back to the loops: a dead end under MIN_DIA carries no water through.
_inc = defaultdict(set)
for i in keep:
    _inc[E[i][0]].add(i)
    _inc[E[i][1]].add(i)
_stack = sorted(n for n, s_ in _inc.items() if len(s_) == 1)
while _stack:
    n_ = _stack.pop()
    if len(_inc[n_]) != 1:
        continue
    i = next(iter(_inc[n_]))
    if E[i][3] >= MIN_DIA:
        continue
    keep.discard(i)
    a_, b_ = E[i][0], E[i][1]
    _inc[a_].discard(i)
    _inc[b_].discard(i)
    o_ = b_ if a_ == n_ else a_
    if len(_inc[o_]) == 1:
        _stack.append(o_)
keep = sorted(keep)
transmission = lambda e: e[6] == "T" or e[3] >= 24

# Merge series pieces of one size into pipes of up to MAX_PIPE.
P = [dict(a=E[i][0], b=E[i][1], pts=E[i][2], dia=E[i][3], T=transmission(E[i]), parts=[(E[i][8], E[i][4], E[i][5], E[i][7])], L=E[i][8]) for i in keep]
changed = True
while changed:
    changed = False
    inc = defaultdict(list)
    for j, p in enumerate(P):
        if p:
            inc[p["a"]].append(j)
            inc[p["b"]].append(j)
    used = set()
    for n in sorted(inc):
        js = inc[n]
        if len(js) != 2 or js[0] == js[1] or used & set(js):
            continue
        p1, p2 = P[js[0]], P[js[1]]
        if p1["dia"] != p2["dia"] or p1["T"] != p2["T"] or p1["L"] + p2["L"] > MAX_PIPE:
            continue
        pts1, s1 = (p1["pts"], p1["a"]) if p1["b"] == n else (p1["pts"][::-1], p1["b"])
        pts2, e2 = (p2["pts"], p2["b"]) if p2["a"] == n else (p2["pts"][::-1], p2["a"])
        if s1 == e2:
            continue
        P[js[0]] = dict(a=s1, b=e2, pts=pts1 + pts2[1:], dia=p1["dia"], T=p1["T"], parts=p1["parts"] + p2["parts"], L=p1["L"] + p2["L"])
        P[js[1]] = None
        used |= set(js)
        changed = True
pipes = [p for p in P if p]
for p in pipes:
    ln = LineString(p["pts"]).simplify(20.0)
    p["verts"] = list(ln.coords)[1:-1]
    top = max(p["parts"], key=lambda t: t[0])
    p["mat"], p["year"], p["fid"] = top[1], top[2], top[3]
nodes = sorted({p["a"] for p in pipes} | {p["b"] for p in pipes}, key=lambda k: (-node_xy[k][1], node_xy[k][0]))


# ---- elevations (USGS 3DEP, cached) ---------------------------------------------------------
def elevations(xys):
    cache_fn = f"{SRC}/elev.json"
    cache = json.load(open(cache_fn)) if os.path.exists(cache_fn) else {}
    ck = lambda xy: f"{xy[0]:.0f},{xy[1]:.0f}"
    need = sorted({ck(xy): xy for xy in xys if ck(xy) not in cache}.values())

    def get(chunk):
        q = urllib.parse.urlencode({
            "geometry": json.dumps({"points": [list(TO_LL.transform(*xy)) for xy in chunk], "spatialReference": {"wkid": 4326}}),
            "geometryType": "esriGeometryMultipoint", "returnFirstValueOnly": "true", "f": "json"})
        for _ in range(4):
            try:
                r = urllib.request.urlopen(urllib.request.Request(
                    "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples",
                    data=q.encode(), headers={"Content-Type": "application/x-www-form-urlencoded"}), timeout=180)
                return [float(v["value"]) * 3.28084 for v in sorted(json.load(r)["samples"], key=lambda s: s["locationId"])]
            except Exception as e:  # noqa: BLE001
                err = e
        raise err

    chunks = [need[i : i + 400] for i in range(0, len(need), 400)]
    with ThreadPoolExecutor(4) as ex:
        for chunk, vals in zip(chunks, ex.map(get, chunks)):
            for xy, v in zip(chunk, vals):
                cache[ck(xy)] = v
    if need:
        json.dump(cache, open(cache_fn, "w"))
    return [cache[ck(xy)] for xy in xys]


elev = dict(zip(nodes, elevations([node_xy[k] for k in nodes])))

# ---- pressure zones ------------------------------------------------------------------------------
# Transmission mains (county class T, or 24 inch and up) carry plant pressure (Bogan Road grade).
tnode = {k for p in pipes if p["T"] for k in (p["a"], p["b"])}
_plant_xy = {}
for f in structs:
    if f["properties"]["FACILITY_NAME"] in ("LANIER", "SHOAL CREEK"):
        _plant_xy[f["properties"]["FACILITY_NAME"].replace(" ", "_")] = xy_ft(*f["geometry"]["coordinates"][:2])
# Each plant feeds its biggest main: Lanier the 78 inch, Shoal Creek the 60 inch south. The 54 inch that runs
# from Shoal Creek to the Lanier plant site is the plants' interconnect; the county map leaves the plant yard piping out.
_on = lambda d: {k for p in pipes if p["dia"] == d for k in (p["a"], p["b"])}
plant_node = {"LANIER": min(_on(78), key=lambda k: math.dist(node_xy[k], _plant_xy["LANIER"])),
              "SHOAL_CREEK": min(_on(60), key=lambda k: math.dist(node_xy[k], _plant_xy["SHOAL_CREEK"]))}
ic_east = min(_on(54), key=lambda k: math.dist(node_xy[k], _plant_xy["LANIER"]))
ic_west = min(_on(54), key=lambda k: math.dist(node_xy[k], _plant_xy["SHOAL_CREEK"]))


def band(e):
    return "HIGH" if e >= HIGH_FROM else "LOW" if e < LOW_BELOW else "MAIN"


# Zones follow the lie of the land, not each junction: band on the 75th percentile ground within ~3/4 mile.
_xy = [node_xy[k] for k in nodes]
_tree = STRtree([Point(q) for q in _xy])
smooth = {}
for k in nodes:
    near_k = _tree.query(Point(node_xy[k]).buffer(SMOOTH_FT))
    es = sorted(elev[nodes[int(j)]] for j in near_k)
    smooth[k] = es[min(len(es) - 1, int(len(es) * 0.75))]
zone = {k: band(smooth[k]) for k in nodes}
# Shoal Creek's own big mains (24 inch and up, up to where they meet Lanier's) carry its water straight into the main zone.
_big_adj = defaultdict(set)
for p in pipes:
    if p["dia"] >= 24:
        _big_adj[p["a"]].add(p["b"])
        _big_adj[p["b"]].add(p["a"])
_seen, _stack = set(), [plant_node["SHOAL_CREEK"]]
while _stack:
    _q = _stack.pop()
    if _q in _seen:
        continue
    _seen.add(_q)
    _stack.extend(_big_adj[_q])
if plant_node["LANIER"] not in _seen:
    for _q in _seen:
        zone[_q] = "MAIN"
links = [(p["a"], p["b"]) for p in pipes]
nbr = defaultdict(set)
for a, b in links:
    nbr[a].add(b)
    nbr[b].add(a)


def zone_parts():
    """Connected pieces of each zone."""
    par = {}

    def find(x):
        while par.setdefault(x, x) != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    for a, b in links:
        if zone[a] == zone[b]:
            par[find(a)] = find(b)
    parts = defaultdict(list)
    for k in nodes:
        parts[find(k)].append(k)
    return list(parts.values())


def fits(members, z):
    lo = min(HGL[z] - elev[k] for k in members) / 2.31
    hi = max(HGL[z] - elev[k] for k in members) / 2.31
    return lo, hi


for _round in range(30):  # small pieces join a neighbouring zone they fit
    moved = 0
    for part in sorted(zone_parts(), key=len):
        if len(part) >= MIN_PART:
            continue
        z0 = zone[part[0]]
        pset = set(part)
        near = Counter(zone[n] for k in part for n in nbr[k] if n not in pset)
        best = None
        for z, c in near.most_common():
            if z == z0:
                continue
            lo, hi = fits(part, z)
            if lo >= 20 and hi <= 160:
                best = z
                break
        if best is None and near:
            best = max(near, key=lambda z: (fits(part, z)[0] >= 15, -abs(fits(part, z)[1] - 90)))
            if best == z0:
                continue
        if best:
            for k in part:
                zone[k] = best
            moved += 1
    if not moved:
        break

# ---- zone feeds: pressure reducing valves where the county has them ------------------------------
prv_gis = []
for f in valves:
    p = f["properties"]
    if p["SUBTYPE"] == 5 and f["geometry"]:
        prv_gis.append((Point(*xy_ft(*f["geometry"]["coordinates"][:2])), p))
prv_tree = STRtree([q[0] for q in prv_gis])
closed_gis = [Point(*xy_ft(*f["geometry"]["coordinates"][:2])) for f in valves
              if f["geometry"] and (f["properties"]["NORMALPOSITION"] == 0 or f["properties"]["CPSYSTEMSTATUS"] in (0, 3) or f["properties"]["FUNCTION_"] == 6)]
closed_tree = STRtree(closed_gis)
pline = [LineString([node_xy[p["a"]], *p["verts"], node_xy[p["b"]]]) for p in pipes]
level = lambda k: ORDER[zone[k]]


def boundaries():
    parts = zone_parts()
    part_of = {k: i for i, part in enumerate(parts) for k in part}
    boundary = defaultdict(list)  # part -> [(pipe index, upstream node, downstream node)]
    fed = set()
    for i, p in enumerate(pipes):
        a, b = p["a"], p["b"]
        if zone[a] == zone[b]:
            continue
        else:
            up, dn = (a, b) if level(a) < level(b) else (b, a)
        boundary[part_of[dn]].append((i, up, dn))
        fed.add(part_of[dn])
    for pl_k in plant_node.values():
        fed.add(part_of[pl_k])  # the plants feed their own zone
    return parts, part_of, boundary, fed


for _round in range(40):  # a piece with nothing above it to feed it joins its highest neighbour
    parts, part_of, boundary, fed = boundaries()
    unfed = [pi for pi in range(len(parts)) if pi not in fed]
    if not unfed:
        break
    for pi in unfed:
        pset = set(parts[pi])
        near = {zone[n] for k in pset for n in nbr[k] if n not in pset}
        if near:
            z = min(near, key=lambda z: ORDER[z])
            for k in pset:
                zone[k] = z
parts, part_of, boundary, fed = boundaries()
print("unfed pieces left", [len(parts[pi]) for pi in range(len(parts)) if pi not in fed])
prv_of, closed, n_real = {}, set(), 0
used_real = set()
for pi, cand in sorted(boundary.items()):
    members = parts[pi]
    want = len(cand)  # every main that crosses into a lower zone gets a PRV

    def score(c):
        i, up, dn = c
        d_real, j = None, None
        hit = prv_tree.query_nearest(pline[i], return_distance=True)
        j, d_real = int(hit[0][0]), float(hit[1][0])
        real = d_real < 800 and j not in used_real
        return (0 if real else 1, -pipes[i]["dia"], -(elev[up] - elev[dn]), pipes[i]["L"]), (j if real else None)

    ranked = sorted(cand, key=lambda c: score(c)[0])
    picks = [c for c in ranked if pipes[c[0]]["T"]]  # every transmission main crossing a zone edge gets a PRV
    picks += [c for c in ranked if not pipes[c[0]]["T"]][:max(0, want - len(picks))]
    rest = [c for c in ranked if c not in picks]
    for c in picks:
        _s, j = score(c)
        if j is not None:
            used_real.add(j)
            n_real += 1
        prv_of[c[0]] = (c[1], c[2], j)
    for c in rest:
        closed.add(c[0])
zone_ids = {}
for pi, members in enumerate(parts):
    zone_ids[pi] = zone[members[0]]

# ---- demands from the county's meters ------------------------------------------------------------
dist_nodes = [k for k in nodes if k not in tnode]
ntree = STRtree([Point(node_xy[k]) for k in dist_nodes])
# Meter size codes run small to large; the county doesn't publish the code list, so the sizes are inferred.
SIZE_GPD = {0: 170, 1: 150, 2: 170, 3: 300, 4: 600, 5: 1200, 6: 2500, 7: 4000, 8: 6000, 9: 8000, 10: 10000, 11: 12000}  # gal/day by size code, typical use (big services are often fire lines)
demand = defaultdict(lambda: defaultdict(float))
mcount, ncat = Counter(), Counter()
pts, wts = [], []
for f in meters:
    if not f["geometry"]:
        continue
    p = f["properties"]
    sz, prem = p.get("METER_SIZE") or 0, p.get("PREMISE_TY")
    cat = "RES" if prem in (7, 14) and sz <= 3 else ("IND" if sz >= 7 else "COM")
    pts.append(Point(*xy_ft(*f["geometry"]["coordinates"][:2])))
    wts.append((SIZE_GPD.get(sz, 170) * max(1, min(p.get("NUM_UNITS") or 1, 50)), cat))
near_idx = ntree.query_nearest(pts)
for (mi, ni) in zip(near_idx[0], near_idx[1]):
    gpd, cat = wts[int(mi)]
    k = dist_nodes[int(ni)]
    demand[k][cat] += gpd
    mcount[k] += 1
    ncat[cat] += 1
billed = sum(sum(d.values()) for d in demand.values())
scale = AVG_MGD * 1e6 / billed  # leaks and flushing (NRW) ride along with use
for k in demand:
    for c in demand[k]:
        demand[k][c] *= scale * GPD_TO_CFS
plen = defaultdict(float)
for p in pipes:
    if not p["T"]:
        plen[p["a"]] += p["L"] / 2
        plen[p["b"]] += p["L"] / 2
tot_len = sum(plen.values())
avg_q = sum(sum(d.values()) for d in demand.values())

# ---- names: roads on pipes, schools and cities on junctions ------------------------------------------
road_geo, road_nm = [], []
for f in roads:
    nm = (f["properties"].get("FULLNAME") or "").strip()
    if not nm or not f["geometry"]:
        continue
    g = shape(f["geometry"])
    for part in getattr(g, "geoms", [g]):
        road_geo.append(LineString([xy_ft(x, y) for x, y, *_ in part.coords]))
        road_nm.append(nm.title().replace(" Nw", " NW").replace(" Ne", " NE").replace(" Sw", " SW").replace(" Se", " SE"))
rtree = STRtree(road_geo)
for i, p in enumerate(pipes):
    mid = pline[i].interpolate(0.5, normalized=True)
    j, d = rtree.query_nearest(mid, return_distance=True)
    p["road"] = road_nm[int(j[0])] if float(d[0]) < 250 else ""
serves = defaultdict(list)
for f in schools:
    nm = (f["properties"].get("NAME") or "").strip()
    if not nm or not f["geometry"]:
        continue
    pt = Point(*xy_ft(*f["geometry"]["coordinates"][:2]))
    j, d = ntree.query_nearest(pt, return_distance=True)
    if float(d[0]) < 2500:
        serves[dist_nodes[int(j[0])]].append(nm.title())
city_shapes = []
for f in cities:
    g = shape(f["geometry"])
    from shapely.ops import transform as shp_transform
    city_shapes.append(((f["properties"].get("CITY_NAME") or "").strip().title(), shp_transform(TO_FT.transform, g)))

# ---- facilities ----------------------------------------------------------------------------------
fac = {}
for f in structs:
    p = f["properties"]
    nm = (p.get("FACILITY_NAME") or "").strip()
    fac.setdefault(nm, []).append((xy_ft(*f["geometry"]["coordinates"][:2]), p))
mean_xy = lambda lst: (sum(q[0][0] for q in lst) / len(lst), sum(q[0][1] for q in lst) / len(lst))


def nearest(xy, pred):
    best = min((k for k in nodes if pred(k)), key=lambda k: math.dist(node_xy[k], xy))
    return best


on16 = {k for p in pipes if p["dia"] >= 16 for k in (p["a"], p["b"])}
tanks = {}
for gis_name, tid in (("BOGAN ROAD TANK", "BOGAN RD"), ("ROCK QUARRY TANK", "ROCK QUARRY"), ("LANIER MOUNTAIN TANK", "LANIER MTN"),
                      ("KNOBHILL TANKS", "KNOBHILL")):
    z, mg, note = TANK_PLAN[tid]
    for n_, (xy, p) in enumerate(sorted(fac[gis_name], key=lambda q: q[0])):
        t_id = re.sub(r"[^A-Z0-9]", "_", tid) + "_TANK" + (f"{n_ + 1}" if len(fac[gis_name]) > 1 else "")
        tanks[t_id] = {"xy": xy, "zone": z, "mg": mg, "note": note, "fid": p["FACILITYID"], "site": tid}
grounds = elevations([t["xy"] for t in tanks.values()])
for t, g in zip(tanks.values(), grounds):
    t["ground"] = round(g, 1)
    _near = nearest(t["xy"], lambda k, z=t["zone"]: zone[k] == z and k in on16 and len(parts[part_of[k]]) >= 200)
    t["node"] = _near if math.dist(node_xy[_near], t["xy"]) < 9000 else nearest(t["xy"], lambda k, z=t["zone"]: zone[k] == z and k not in tnode)
    t["ovf"] = HGL[t["zone"]]
    t["height"] = t["ovf"] - t["ground"]
    t["dia"] = round(math.sqrt(t["mg"] * 1e6 / 7.48052 / t["height"] / (math.pi / 4)))
pumped = []
FILL_START = {}  # hilltop fill main: wait for the late-night pressure rise
for sid, gname, mg, cyc, note in PUMPED:
    fs = FILL_START.get(sid, 21)
    xy = mean_xy(fac[gname])
    g = round(elevations([xy])[0], 1)
    depth = 32.0
    pumped.append({"id": sid, "xy": xy, "ground": g, "mg": mg, "note": note, "fid": fac[gname][0][1]["FACILITYID"], "depth": depth,
                   "dia": round(math.sqrt(mg * 1e6 / 7.48052 / depth / (math.pi / 4))),
                   "fill": nearest(xy, lambda k: zone[k] != "LOW" and k in on16), "disch": nearest(xy, lambda k: zone[k] == "MAIN" and k in on16),
                   "fill_start": fs, "fill_q": cyc * MGD_TO_CFS * 24 / (29 - fs), "pump_q": cyc * MGD_TO_CFS * 24 / 14})
plants = {"LANIER": (fac["LANIER"][0][0], 150.0), "SHOAL_CREEK": (fac["SHOAL CREEK"][0][0], 75.0)}
plant_ground = dict(zip(plants, elevations([v[0] for v in plants.values()])))
SHARE = {"LANIER": 0.62, "SHOAL_CREEK": 0.38}  # assumed split of the day's water

# ---- write the model --------------------------------------------------------------------------------
name_of, n = {}, 0
for k in nodes:
    n += 1
    name_of[k] = f"J{n}"
J = lambda k: name_of[k]
pipe_id, seen = {}, set()
for i, p in enumerate(pipes):
    base = f"P{p['fid']}" if p["fid"] else f"P{i + 1}"
    pid, m = base, 2
    while pid in seen:
        pid, m = f"{base}_{m}", m + 1
    seen.add(pid)
    pipe_id[i] = pid
MAT = {"DIP": "ductile iron", "PVC": "PVC", "ACP": "asbestos cement", "CIP": "cast iron", "GALV": "galvanized", "STEEL": "steel",
       "CONC": "concrete", "UNK": "unknown", "PEX": "PEX", "COPPER": "copper", "POLY": "polyethylene"}


def hazen(mat, yr):
    yr = yr or 1985
    if mat == "PVC":
        return 140
    if mat == "DIP":
        return 130 if yr >= 1990 else 120
    if mat == "CIP":
        return 90 if yr < 1960 else 100
    return {"ACP": 120, "STEEL": 120, "CONC": 120, "GALV": 100}.get(mat, 115)


CAT_NOTE = {"RES": "Homes", "COM": "Shops, offices, schools, apartments", "IND": "Large meters"}


def ll(xy):
    x, y = TO_LL.transform(*xy)
    return f"{x:.6f} {y:.6f}"


def build(ctrl):
    L, extra = [], []  # extra: (id, elev, xy, note)
    a = L.append
    a("[TITLE]")
    a("Gwinnett County Department of Water Resources, Georgia: a transmission skeleton from the county's public GIS")
    a(f";Real: potable mains 12 inch and up plus 8-10 inch loops ({sum(p['L'] for p in pipes) / 5280:.0f} miles; county size, material and install year; pipe IDs are county facility numbers),")
    a(";the Lanier (150 MGD) and Shoal Creek (75 MGD) filter plants, seven tank sites and their listed capacities, county PRV locations,")
    a(f";demand from {sum(mcount.values()):,} county meter locations scaled to the {AVG_MGD:.0f} MGD the county reports, lidar ground (USGS 3DEP).")
    a(";Assumed: zone grades and edges, a PRV wherever a main drops into a lower zone, tank heights, the three pump-back stations, pump curves and controls.")
    a(";Not the county's own model. Dead-end and service mains under 12 inch are left out, so it suits transmission, storage and zone questions.")
    a("")
    jl = ["[JUNCTIONS]", ";ID              Elev        Demand      Pattern     ;zone, road, what it serves"]
    multi = []
    for k in nodes:
        d = {c: q for c, q in demand.get(k, {}).items() if q > 0}
        zn = ZNAME[zone[k]] + (", transmission main" if k in tnode else "")
        tail = f", {mcount[k]} meters" if mcount[k] else ""
        tail += "".join(f"; {s}" for s in serves[k][:3])
        if len(d) <= 1:
            cat, q = next(iter(d.items()), ("RES", 0.0))
            jl.append(f"{J(k):<16} {elev[k]:<11.2f} {q:<11.6f} {cat:<11} ;{zn}{tail}")
        else:
            jl.append(f"{J(k):<16} {elev[k]:<11.2f} 0           {'':<11} ;{zn}, mixed use{tail}")
            multi.append(k)
    # valves sit between two new junctions in the middle of their pipe
    for i, (up, dn, j) in prv_of.items():
        p = pipes[i]
        u, d_ = node_xy[up], node_xy[dn]
        el = (elev[up] + elev[dn]) / 2
        vid = f"PRV{prv_gis[j][1]['FACILITYID']}" if j is not None else f"PRV_{pipe_id[i][1:]}"
        p["vid"], p["vel"] = vid, el
        extra.append((vid + "_U", el, (u[0] + (d_[0] - u[0]) * 0.47, u[1] + (d_[1] - u[1]) * 0.47), "PRV upstream"))
        extra.append((vid + "_D", el, (u[0] + (d_[0] - u[0]) * 0.53, u[1] + (d_[1] - u[1]) * 0.53), "PRV downstream"))
    for pl, (xy, _cap) in plants.items():
        g = plant_ground[pl]
        extra.append((f"{pl}_SUCT", g, (xy[0] - 60, xy[1] - 40), f"{pl.replace('_', ' ').title()} plant high-service suction header"))
        extra.append((f"{pl}_DISCH", g, (xy[0] + 60, xy[1] + 40), f"{pl.replace('_', ' ').title()} plant discharge header (plant meter)"))
    for ps in pumped:
        sid, (x, y), g, nm = ps["id"], ps["xy"], ps["ground"], ps["note"].split(",")[0]
        extra.append((f"{sid}_FILL", g, (x - 220, y + 90), f"{nm} fill valve vault, inlet side"))
        extra.append((f"{sid}_INL2", g, (x - 140, y + 60), f"{nm} fill valve vault, tank side"))
        extra.append((f"{sid}_SUCT", g, (x + 140, y - 60), f"{nm} pump station suction"))
        extra.append((f"{sid}_DISCH", g, (x + 240, y - 60), f"{nm} pump station discharge"))
    for nid, el, _xy, note in extra:
        jl.append(f"{nid:<16} {el:<11.2f} 0           {'':<11} ;{note}")
    L += jl
    a("")
    a("[RESERVOIRS]")
    a(";ID              Head        Pattern")
    a(f"{'LANIER_CW':<16} {plant_ground['LANIER'] + 8:<11.2f} {'':<11} ;Lanier Filter Plant clearwell, 2601 Buford Dam Rd (Lake Lanier water)")
    a(f"{'SHOAL_CREEK_CW':<16} {plant_ground['SHOAL_CREEK'] + 8:<11.2f} {'':<11} ;Shoal Creek Filter Plant clearwell, 1755 Buford Dam Rd (Lake Lanier water)")
    a("")
    a("[TANKS]")
    a(";ID              Elevation   InitLevel   MinLevel    MaxLevel    Diameter    MinVol      VolCurve    Overflow")
    for tid, t in tanks.items():
        h = t["height"]
        a(f"{tid:<16} {t['ground']:<11.1f} {h * 0.75:<11.1f} {min(6.0, h * 0.2):<11.1f} {h:<11.1f} {t['dia']:<11} 0           *                 ;{t['note']} ({t['mg']:g} MG listed, county facility {t['fid']})")
    for ps in pumped:
        a(f"{ps['id'] + '_TANK':<16} {ps['ground']:<11.1f} {ps['depth'] * 0.6:<11.1f} {3:<11.1f} {ps['depth']:<11.1f} {ps['dia']:<11} 0           *                 ;{ps['note']}, ground storage ({ps['mg']:g} MG listed, county facility {ps['fid']})")
    a("")
    a("[PIPES]")
    a(";ID              Node1            Node2            Length      Diameter    Roughness   MinorLoss   Status   ;road, material, year")
    tags = {}
    for i, p in enumerate(pipes):
        pid = pipe_id[i]
        c = hazen(p["mat"], p["year"])
        desc = f"{p['road'] or 'off road'}, {MAT.get(p['mat'], p['mat'])}{' ' + str(p['year']) if p['year'] else ''}" + (", transmission" if p["T"] else "")
        tags[pid] = f"{p['mat']}-{p['year'] or 'UNK'}"
        if i in prv_of:
            up, dn, _j = prv_of[i]
            a(f"{pid:<16} {J(up):<16} {p['vid'] + '_U':<16} {p['L'] * 0.47:<11.1f} {p['dia']:<11} {c:<11} 0           Open     ;{desc}")
            a(f"{pid + 'B':<16} {p['vid'] + '_D':<16} {J(dn):<16} {p['L'] * 0.53:<11.1f} {p['dia']:<11} {c:<11} 0           Open     ;{desc} (below the PRV)")
            tags[pid + "B"] = tags[pid]
            continue
        st = "Closed" if i in closed else "Open"
        a(f"{pid:<16} {J(p['a']):<16} {J(p['b']):<16} {p['L']:<11.1f} {p['dia']:<11} {c:<11} 0           {st:<8} ;{desc}" + (" (zone boundary valve, kept shut)" if i in closed else ""))
    for tid, t in tanks.items():
        ln = math.dist(t["xy"], node_xy[t["node"]]) * 1.15 + 80
        a(f"{tid + '_PIPE':<16} {J(t['node']):<16} {tid:<16} {ln:<11.1f} {24 if t['mg'] >= 5 else 12:<11} {120:<11} 1           Open     ;tank fill and draw main")
    for pl in plants:
        a(f"{pl + '_INTAKE':<16} {pl + '_CW':<16} {pl + '_SUCT':<16} {80:<11} {72 if pl == 'LANIER' else 60:<11} {130:<11} 1.5         Open     ;clearwell to the high-service pumps")
        ln = math.dist(plants[pl][0], node_xy[plant_node[pl]]) * 1.2 + 150
        a(f"{pl + '_MAIN':<16} {pl + '_DISCH':<16} {J(plant_node[pl]):<16} {ln:<11.1f} {78 if pl == 'LANIER' else 60:<11} {130:<11} 0           CV       ;plant discharge main (check valve)")
    ln = math.dist(node_xy[ic_east], node_xy[plant_node["LANIER"]]) * 1.2 + 100
    a(f"{'LANIER_YARD_54':<16} {J(plant_node['LANIER']):<16} {J(ic_east):<16} {ln:<11.1f} {54:<11} {130:<11} 0.5         Open     ;Lanier plant yard: 78 inch header to the 54 inch interconnect (piping assumed)")
    ln = math.dist(node_xy[ic_west], plants["SHOAL_CREEK"][0]) * 1.2 + 100
    a(f"{'SHOAL_YARD_54':<16} {'SHOAL_CREEK_DISCH':<16} {J(ic_west):<16} {ln:<11.1f} {54:<11} {130:<11} 0.5         Closed   ;Shoal Creek plant yard: 54 inch interconnect to Lanier, normally shut (piping assumed)")
    for ps in pumped:
        sid, big_ = ps["id"], ps["mg"] >= 10
        gl = math.dist(ps["xy"], node_xy[ps["fill"]]) * 1.15 + 100
        gd = math.dist(ps["xy"], node_xy[ps["disch"]]) * 1.15 + 100
        a(f"{sid + '_FEED':<16} {J(ps['fill']):<16} {sid + '_FILL':<16} {gl:<11.1f} {30 if big_ else 20:<11} {130:<11} 0           Open     ;main to the tank fill valve")
        a(f"{sid + '_INLET':<16} {sid + '_INL2':<16} {sid + '_TANK':<16} {60:<11} {30 if big_ else 20:<11} {130:<11} 1           CV       ;tank inlet")
        a(f"{sid + '_OUTLET':<16} {sid + '_TANK':<16} {sid + '_SUCT':<16} {80:<11} {36 if big_ else 24:<11} {130:<11} 1           Open     ;tank outlet to the pumps")
        a(f"{sid + '_PS_MAIN':<16} {sid + '_DISCH':<16} {J(ps['disch']):<16} {gd:<11.1f} {24 if big_ else 16:<11} {130:<11} 0           CV       ;pump station discharge main")
    a("")
    a("[PUMPS]")
    a(";ID              Node1            Node2            Parameters")
    for pl, npump in (("LANIER", 5), ("SHOAL_CREEK", 3)):
        for j in range(1, npump + 1):
            a(f"{pl + '_HSP' + str(j):<16} {pl + '_SUCT':<16} {pl + '_DISCH':<16} HEAD {pl + '_HSP':<11} ;{pl.replace('_', ' ').title()} high-service pump {j}")
    for ps in pumped:
        for j in (1, 2):
            a(f"{ps['id'] + '_P' + str(j):<16} {ps['id'] + '_SUCT':<16} {ps['id'] + '_DISCH':<16} HEAD {ps['id'] + '_C':<11} ;{ps['note'].split(',')[0]} pump station, pump {j}" + (" (standby)" if j == 2 else ""))
    a("")
    a("[VALVES]")
    a(";ID              Node1            Node2            Diameter    Type  Setting     MinorLoss")
    for i, (up, dn, j) in prv_of.items():
        p = pipes[i]
        tz = zone[dn]
        tgt = HGL[tz] + (PRV_PUSH if any(t["zone"] == tz for t in tanks.values()) else 0)
        setting = max(5.0, (tgt - p["vel"]) / 2.31)
        real = f"county PRV {prv_gis[j][1]['FACILITYID']}, {prv_gis[j][1]['VALVE_SIZE']} inch" if j is not None else "PRV placed at the zone edge"
        a(f"{p['vid']:<16} {p['vid'] + '_U':<16} {p['vid'] + '_D':<16} {p['dia']:<11} PRV   {setting:<11.1f} 0     ;{real}: feeds the {ZNAME[tz]} at {tgt:.0f} ft")
    for ps in pumped:
        a(f"{ps['id'] + '_FILLV':<16} {ps['id'] + '_FILL':<16} {ps['id'] + '_INL2':<16} {30 if ps['mg'] >= 10 else 20:<11} FCV   {ps['fill_q']:<11.2f} 0     ;{ps['note'].split(',')[0]} fill (flow control, nights)")
    a("")
    a("[TAGS]")
    a(";Pipe material and install year from the county GIS (DIP ductile iron, PVC, ACP asbestos cement, CIP cast iron)")
    for pid, t in tags.items():
        a(f"LINK {pid:<16} {t}")
    a("")
    a("[DEMANDS]")
    a(";Junction        Demand      Pattern     Category")
    for k in multi:
        for cat, q in sorted(demand[k].items()):
            if q > 0:
                a(f"{J(k):<16} {q:<11.6f} {cat:<11} ;{CAT_NOTE[cat]}")
    a("")
    a("[STATUS]")
    for s in ctrl["closed_pumps"]:
        a(f"{s:<16} Closed")
    a("")
    a("[PATTERNS]")

    def pat(name, vals, note):
        s = sum(vals) / len(vals)
        a(f";{note}")
        for j in range(0, len(vals), 12):
            a(f"{name:<16} " + "  ".join(f"{v / s:.3f}" for v in vals[j : j + 12]))

    pat("RES", [0.50, 0.42, 0.38, 0.38, 0.45, 0.75, 1.30, 1.65, 1.50, 1.20, 1.05, 1.00, 0.98, 0.92, 0.90, 0.95, 1.10, 1.40, 1.60, 1.50, 1.25, 1.00, 0.78, 0.60], "Homes, hour 0 = midnight")
    pat("COM", [0.30, 0.25, 0.25, 0.25, 0.30, 0.45, 0.80, 1.20, 1.55, 1.70, 1.75, 1.80, 1.80, 1.75, 1.70, 1.60, 1.45, 1.30, 1.10, 0.90, 0.70, 0.55, 0.45, 0.35], "Shops, offices, schools and apartments")
    pat("IND", [0.60, 0.60, 0.60, 0.60, 0.65, 0.80, 1.20, 1.40, 1.40, 1.40, 1.40, 1.35, 1.30, 1.40, 1.40, 1.35, 1.20, 1.00, 0.90, 0.80, 0.75, 0.70, 0.65, 0.60], "Large meters: two shifts")
    a(";Electricity price multiplier: on-peak 8 am to 8 pm")
    a("PRICE            " + "  ".join("0.700" if h < 8 or h >= 20 else "1.300" for h in range(12)))
    a("PRICE            " + "  ".join("0.700" if h < 8 or h >= 20 else "1.300" for h in range(12, 24)))
    a("")
    a("[CURVES]")
    a(";ID              X-Value     Y-Value")
    for pl, q_mgd in (("LANIER", 30.0), ("SHOAL_CREEK", 25.0)):
        head = HGL[zone[plant_node[pl]]] + ctrl["hs_margin"] - (plant_ground[pl] + 8)
        q = q_mgd * MGD_TO_CFS
        a(f";PUMP: {pl.replace('_', ' ').title()} high-service pump, {q_mgd:g} MGD (cfs, ft)")
        for f_, h in ((0.0, 1.25), (1.0, 1.0), (1.4, 0.70)):
            a(f"{pl + '_HSP':<16} {q * f_:<11.4f} {head * h:<11.1f}")
    for ps in pumped:
        gh = HGL["MAIN"] + 20 - (ps["ground"] + ps["depth"] * 0.5)
        a(f";PUMP: {ps['note'].split(',')[0]} pump station, {ps['pump_q'] / MGD_TO_CFS:.1f} MGD each (cfs, ft)")
        for f_, h in ((0.0, 1.25), (1.0, 1.0), (1.4, 0.70)):
            a(f"{ps['id'] + '_C':<16} {ps['pump_q'] * f_:<11.4f} {gh * h:<11.1f}")
    a(";EFFICIENCY: high-service pumps (fraction of design flow scaled per plant in the Energy section)")
    a("")
    a("[CONTROLS]")
    a(ctrl["controls"])
    a("")
    a("[ENERGY]")
    a("Global Efficiency  78")
    a("Global Price       0.09")
    a("Global Pattern     PRICE")
    a("Demand Charge      14")
    a("")
    a("[QUALITY]")
    a(";Node            InitQual")
    a("LANIER_CW        2.0")
    a("SHOAL_CREEK_CW   2.0")
    for tid in tanks:
        a(f"{tid:<16} 1.4")
    for ps in pumped:
        a(f"{ps['id'] + '_TANK':<16} 1.4")
    a("")
    a("[REACTIONS]")
    a("Order Bulk       1")
    a("Order Tank       1")
    a("Order Wall       1")
    a("Global Bulk      -0.30")
    a("Global Wall      -0.05")
    a("")
    a("[MIXING]")
    for ps in pumped:
        a(f"{ps['id'] + '_TANK':<16} 2COMP       0.15")
    a("")
    a("[TIMES]")
    a(f"Duration           {ctrl['hours']}:00")
    a("Hydraulic Timestep 1:00")
    a("Quality Timestep   0:15")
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
    a("Trials           80")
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
    for k in nodes:
        a(f"{J(k):<16} {ll(node_xy[k])}")
    for nid, _el, xy, _n in extra:
        a(f"{nid:<16} {ll(xy)}")
    for pl, (xy, _c) in plants.items():
        a(f"{pl + '_CW':<16} {ll((xy[0] - 200, xy[1] - 120))}")
    for tid, t in tanks.items():
        a(f"{tid:<16} {ll(t['xy'])}")
    for ps in pumped:
        a(f"{ps['id'] + '_TANK':<16} {ll(ps['xy'])}")
    a("")
    a("[VERTICES]")
    a(";Link             X-Coord          Y-Coord")
    for i, p in enumerate(pipes):
        if i in prv_of:
            continue
        for v in p["verts"]:
            a(f"{pipe_id[i]:<16} {ll(v)}")
    a("")
    a("[LABELS]")
    a(";X-Coord (longitude)  Y-Coord (latitude)  Label & Anchor Node")
    for nm, g_ in city_shapes:
        c = g_.representative_point()
        a(f'{ll((c.x, c.y))}  "{nm}"')
    for pl, (xy, cap) in plants.items():
        a(f'{ll((xy[0], xy[1] - 700))}  "{pl.replace("_", " ").title()} Filter Plant ({cap:g} MGD)"  {pl}_CW')
    for site in sorted({t["site"] for t in tanks.values()}):
        tt = [t for t in tanks.values() if t["site"] == site]
        a(f'{ll((tt[0]["xy"][0], tt[0]["xy"][1] + 600))}  "{tt[0]["note"].split(",")[0]}"')
    for ps in pumped:
        a(f'{ll((ps["xy"][0], ps["xy"][1] + 600))}  "{ps["note"].split(",")[0]} and pump station"  {ps["id"]}_TANK')
    a("")
    a("[BACKDROP]")
    a("Units            Degrees")
    a("")
    a("[END]")
    return "\n".join(re.sub(r"(?<=\S) {2,}(?=\S)", " ", ln) if ln[:1] not in (";", "[") else ln for ln in L) + "\n"


bogan_ground = tanks["BOGAN_RD_TANK"]["ground"]
bo = lambda hgl: hgl - bogan_ground  # Bogan Road level for a grade


def ctl_tank(pl):
    return "LANIER_MTN_TANK1"  # both plants follow the main zone's biggest storage, at the far end of the system


def controls_text():
    c = []
    for pl, lags in (("LANIER", ((3, 30, 10), (4, 45, 20))), ("SHOAL_CREEK", ((2, 38, 15),))):
        t = ctl_tank(pl)
        g, top = tanks[t]["ground"], tanks[t]["ovf"]
        c.append(f";{pl.replace('_', ' ').title()} plant: lead pumps run all day; lag pumps follow the {tanks[t]['note'].split(',')[0]}")
        for j, on, off in lags:
            c.append(f"LINK {pl}_HSP{j} OPEN IF NODE {t} BELOW {top - on - g:.1f}")
            c.append(f"LINK {pl}_HSP{j} CLOSED IF NODE {t} ABOVE {top - off - g:.1f}")
    for ps in pumped:
        sid = ps["id"]
        fs = ps["fill_start"]
        c.append(f";{ps['note'].split(',')[0]}: fills {fs - 12} pm to 5 am, pumps back 7 am to 9 pm")
        c.append(f"LINK {sid}_FILLV {ps['fill_q']:.2f} AT CLOCKTIME {fs - 12} PM")
        c.append(f"LINK {sid}_FILLV CLOSED AT CLOCKTIME 5 AM")
        c.append(f"LINK {sid}_FILLV CLOSED IF NODE {sid}_TANK ABOVE {ps['depth'] - 1:.1f}")
        c.append(f"LINK {sid}_P1 OPEN AT CLOCKTIME 7 AM")
        c.append(f"LINK {sid}_P1 CLOSED AT CLOCKTIME 9 PM")
        c.append(f"LINK {sid}_P1 CLOSED IF NODE {sid}_TANK BELOW 4")
    return "\n".join(c)


CTRL_FILL = 25.0
CTRL = {"hours": 72, "hs_margin": 35.0, "closed_pumps": ["LANIER_HSP3", "LANIER_HSP4", "LANIER_HSP5", "SHOAL_CREEK_HSP2", "SHOAL_CREEK_HSP3"] + [ps["id"] + f"_P{j}" for ps in pumped for j in (1, 2)],
        "controls": controls_text()}

import wntr  # noqa: E402


def simulate(text, hours):
    with tempfile.NamedTemporaryFile("w", suffix=".inp", delete=False) as fh:
        fh.write(text)
    wn = wntr.network.WaterNetworkModel(fh.name)
    wn.options.time.duration = hours * 3600
    wn.options.quality.parameter = "NONE"
    return wn, wntr.sim.EpanetSimulator(wn).run_sim(file_prefix=tempfile.mkdtemp() + "/s")


# Open more of a zone's edge valves as PRVs until every zone piece holds 35 psi through the day
# (the edge main with the most head behind it goes first).
for _it in range(12):
    _wn, _res = simulate(build({**CTRL, "hours": 48}), 48)
    _p = _res.node["pressure"] * 1.42197
    _h = _res.node["head"] * 3.28084
    opened = 0
    for pi, members in enumerate(parts):
        dj = [J(k) for k in members if k in demand]
        if not dj or float(_p[dj].min().min()) >= 35:
            continue
        cands = [c for c in boundary.get(pi, []) if c[0] in closed and float(_h[J(c[1])].min()) > HGL[zone[c[2]]] - 20]
        for c in sorted(cands, key=lambda c: -float(_h[J(c[1])].min()))[:2]:
            closed.discard(c[0])
            prv_of[c[0]] = (c[1], c[2], None)
            opened += 1
    print(f"feed pass {_it}: opened {opened} more PRVs; lowest {float(_p[[J(k) for k in dist_nodes]].min().min()):.0f} psi")
    if not opened:
        break

text = build(CTRL)
with tempfile.NamedTemporaryFile("w", suffix=".inp", delete=False) as fh:
    fh.write(text)
wn = wntr.network.WaterNetworkModel(fh.name)
wn.options.quality.parameter = "NONE"
res = wntr.sim.EpanetSimulator(wn).run_sim(file_prefix=tempfile.mkdtemp() + "/s")
pres = res.node["pressure"] * 1.42197
heads = res.node["head"] * 3.28084
vel = res.link["velocity"].abs() * 3.28084
flow = res.link["flowrate"] * 35.3147
junc = [nm for nm in wn.junction_name_list if nm.startswith("J")]
dj = [J(k) for k in dist_nodes]
tj = [J(k) for k in tnode]
pmin, pmax = pres[dj].min(), pres[dj].max()
open(OUT, "w", newline="\r\n").write(text)

print(f"{len(nodes)} junctions ({len(tnode)} on transmission), {len(pipes)} pipes ({sum(p['L'] for p in pipes) / 5280:.0f} mi), {joined} pieces joined through smaller mains")
print(f"zones {Counter(zone[k] for k in dist_nodes)}; {len(parts)} zone pieces; {len(prv_of)} PRVs ({n_real} at county PRVs), {len(closed)} boundary valves shut")
print(f"meters {sum(mcount.values())} {dict(ncat)}; demand scale {scale:.2f}; avg {avg_q:.1f} cfs ({avg_q / MGD_TO_CFS:.1f} MGD)")
print(f"distribution pressure {pmin.min():.0f}-{pmax.max():.0f} psi; {(pmin < 30).sum()} junctions dip below 30; {(pmax > 130).sum()} above 130; transmission max {pres[tj].max().max():.0f}")
print("tanks", {t: (round(heads[t].min() - wn.get_node(t).elevation * 3.28084, 1), round(heads[t].max() - wn.get_node(t).elevation * 3.28084, 1), round(wn.get_node(t).max_level * 3.28084, 1)) for t in list(tanks) + [ps["id"] + "_TANK" for ps in pumped]})
pumps = [p for p in wn.pump_name_list]
print("pump hours", {p: int((flow[p] > 0.01).sum()) for p in pumps})
print("plant flow MGD", {pl: round(sum(flow[f"{pl}_HSP{j}"].mean() for j in range(1, 6 if pl == "LANIER" else 4)) / MGD_TO_CFS, 1) for pl in plants})
print("max velocity", round(vel.max().max(), 1), "pipes > 5 ft/s:", int((vel.max() > 5).sum()))
low = pmin[pmin < 30].sort_values()[:10]
for pi, pp in enumerate(parts):
    dq = sum(sum(demand[k].values()) for k in pp)
    fv = [(pipes[i]["dia"], pipes[i]["T"], round(float(flow[pipes[i]["vid"]].mean()), 1), round(float(flow[pipes[i]["vid"]].max()), 1)) for i, (u_, d_, j_) in prv_of.items() if part_of[d_] == pi]
    tk = [t for t, tt in tanks.items() if part_of[tt["node"]] == pi]
    print(" part", zone[pp[0]], len(pp), "demand cfs", round(dq, 1), "prvs", fv, "tanks", tk, "min p", round(float(pmin[[J(k) for k in pp if k not in tnode] or [J(pp[0])]].min())))
print("plants", {pl: (zone[k], round(heads[J(k)].mean())) for pl, k in plant_node.items()}, "parts", sorted((zone[pp[0]], len(pp)) for pp in parts))
print("lowest", [(n_, round(v)) for n_, v in low.items()])
import pickle  # noqa: E402

pickle.dump({"pmin": pmin, "pmax": pmax}, open("/tmp/gw_last.pkl", "wb"))

# ---- thumbnail and map layers ---------------------------------------------------------------------
if THUMB:
    W, H, PAD = 320, 128, 8
    xs = [node_xy[k] for k in nodes]
    x0, x1 = min(p[0] for p in xs), max(p[0] for p in xs)
    y0, y1 = min(p[1] for p in xs), max(p[1] for p in xs)
    sc = min((W - 2 * PAD) / (x1 - x0), (H - 2 * PAD) / (y1 - y0))
    ox, oy = (W - (x1 - x0) * sc) / 2, (H - (y1 - y0) * sc) / 2
    sv = lambda xy: (ox + (xy[0] - x0) * sc, H - (oy + (xy[1] - y0) * sc))
    colour = {"HIGH": "#1d4ed8", "MAIN": "#0891b2", "LOW": "#16a34a", "T": "#7c3aed"}
    paths = defaultdict(list)
    for i, p in enumerate(pipes):
        if i in closed:
            continue
        z = "T" if p["T"] else zone[p["a"]]
        seq = [sv(node_xy[p["a"]])] + [sv(v) for v in p["verts"][:: max(1, len(p["verts"]) // 6 or 1)]] + [sv(node_xy[p["b"]])]
        paths[z].append("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in seq))
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}"><rect width="{W}" height="{H}" fill="#eef2f5"/>']
    for z in ("LOW", "MAIN", "HIGH", "T"):
        svg.append(f'<path d="{" ".join(paths[z])}" fill="none" stroke="{colour[z]}" stroke-width="{1.8 if z == "T" else 0.7}" stroke-linecap="round"/>')
    dot = lambda xy, r, c: svg.append(f'<circle cx="{sv(xy)[0]:.1f}" cy="{sv(xy)[1]:.1f}" r="{r}" fill="{c}" stroke="#fff" stroke-width="1.2"/>')
    for pl, (xy, _c) in plants.items():
        dot(xy, 4.5, "#ea580c")
    for t in tanks.values():
        dot(t["xy"], 3.5, "#0e7490")
    for ps in pumped:
        dot(ps["xy"], 3.5, "#0e7490")
    svg.append("</svg>")
    open(THUMB, "w").write("".join(svg))

if LAYERS:
    pf = []
    for pt, p in prv_gis:
        lon, lat = TO_LL.transform(pt.x, pt.y)
        pf.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
                   "properties": {"valve": p["FACILITYID"], "size_in": p["VALVE_SIZE"], "note": (p.get("COMMENTS") or "").strip()}})
    ff = []
    for f in structs:
        p = f["properties"]
        ff.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(c, 6) for c in f["geometry"]["coordinates"][:2]]},
                   "properties": {"name": (p.get("FACILITY_NAME") or "").title(), "capacity": p.get("CAPACITY"), "address": f"{p.get('ADDRESS') or ''} {(p.get('STRNAME') or '').title()}".strip()}})
    json.dump({"prvs": {"type": "FeatureCollection", "features": pf}, "facilities": {"type": "FeatureCollection", "features": ff}}, open(LAYERS, "w"))
