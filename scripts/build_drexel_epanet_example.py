"""Build the Drexel EPANET showcase network (Drexel, Powelton Village and Mantua) from real data.

The second Philadelphia showcase, a sister to build_philly_epanet_example.py
(Manayunk). Pipes follow the City of Philadelphia street centerlines, junction
elevations come from USGS 3DEP lidar, and demands come from the city's building
footprints (floor area by building height, sorted into homes, shops and offices,
and campus and public buildings). The water system itself is invented: a
teaching network that uses every kind of element and option EPANET has, so each
tool in Saturday-SWMM's EPANET viewer has something to show. It is not the
Philadelphia Water Department's system.

What's in it:
  three pressure zones (the campus and towers by the river as a low zone on
  PRVs, Powelton Village as the main zone, the Mantua rise on a booster
  station), a river plant with three high-service pumps (one on standby, one on
  clock-time controls), a variable-speed booster with a lag pump on rules, a
  standpipe with a throttle valve and two-compartment mixing, an elevated bowl
  tank with a volume curve, an emergency interconnect through a flow-control
  valve, a pressure-sustaining valve, a metered plant outlet (general-purpose
  valve with a headloss curve), a campus chiller plant behind a backflow
  preventer (PBV + check-valve pipe), closed zone-boundary valves, isolation
  valves at every intersection, a known leak (emitter) and background leakage
  on Powelton's 1890s cast iron, four demand categories, energy prices with on-
  and off-peak hours, chlorine with bulk and wall decay and a booster dose, map
  labels.

Usage: python scripts/build_drexel_epanet_example.py <cache dir> <out.inp> [thumb.svg]
Downloads streets, buildings and elevations into the cache dir the first time.
"""
import glob
import json
import math
import os
import sys
import urllib.parse
import urllib.request
from collections import defaultdict

from pyproj import Transformer
from shapely.geometry import LineString, Point, shape
from shapely.strtree import STRtree

if os.environ.get("PYTHONHASHSEED") != "0":  # node keys hash differently each run; keep the output the same
    os.environ["PYTHONHASHSEED"] = "0"
    os.execv(sys.executable, [sys.executable, *sys.argv])
SRC, OUT = sys.argv[1], sys.argv[2]
PHL = "https://services.arcgis.com/fLeGjb7u4uXqeF9q/ArcGIS/rest/services"
BOX = "-75.1985,39.9530,-75.1830,39.9650"  # Drexel, Powelton Village and Mantua (lon/lat)
os.makedirs(SRC, exist_ok=True)


def fetch(service: str, name: str, fields: str) -> None:
    """A city layer in BOX, as GeoJSON pages <name>_<n>.json."""
    if glob.glob(f"{SRC}/{name}_*.json"):
        return
    off, n = 0, 0
    while True:
        q = urllib.parse.urlencode({
            "where": "1=1", "geometry": BOX, "geometryType": "esriGeometryEnvelope", "inSR": 4326, "outSR": 4326,
            "spatialRel": "esriSpatialRelIntersects", "outFields": fields, "f": "geojson", "resultOffset": off, "resultRecordCount": 2000,
        })
        data = urllib.request.urlopen(f"{PHL}/{service}/FeatureServer/0/query?{q}", timeout=120).read()
        open(f"{SRC}/{name}_{n}.json", "wb").write(data)
        if len(json.loads(data)["features"]) < 2000:
            return
        off, n = off + 2000, n + 1


fetch("Street_Centerline", "streets", "stname,class")
fetch("LI_BUILDING_FOOTPRINTS", "buildings", "address,approx_hgt,square_ft,building_name")
TO_FT = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True)
TO_LL = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True)
GPD_TO_CFS = 1 / 646317.0
MAX_PIPE = 600.0  # ft between junctions (about hydrant spacing)

# ---- streets -> pipe graph -----------------------------------------------
# City street classes: 2 major arterial (Market St, Spring Garden St), 3 minor
# arterial, 4 collector, 5 local. Trails (12) and the city line (14) get no main.
CLASSES = {2, 3, 4, 5}
segs = []
for fn in sorted(glob.glob(f"{SRC}/streets_*.json")):
    for f in json.load(open(fn))["features"]:
        p = f["properties"]
        if p["class"] not in CLASSES:
            continue
        g = shape(f["geometry"])
        for part in getattr(g, "geoms", [g]):
            pts = [TO_FT.transform(x, y) for x, y in part.coords]
            segs.append((pts, p["class"], (p.get("stname") or "").strip().title()))

key = lambda xy: (round(xy[0] / 8), round(xy[1] / 8))  # snap ends within ~8 ft
node_xy: dict = {}
edges = []
for pts, c, name in segs:
    a, b = key(pts[0]), key(pts[-1])
    if a == b:
        continue
    node_xy.setdefault(a, pts[0])
    node_xy.setdefault(b, pts[-1])
    edges.append((a, b, pts, c, name))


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


allnodes = {k for e in edges for k in e[:2]}
comp = components(allnodes, [(a, b) for a, b, *_ in edges])
size = defaultdict(int)
for k in comp:
    size[comp[k]] += 1
main_comp = max(size, key=size.get)
edges = [e for e in edges if comp[e[0]] == main_comp]

pipes = []  # (a, b, vertices, length, class, name)
extra = 0
for a, b, pts, c, name in edges:
    line = LineString(pts)
    n = max(1, math.ceil(line.length / MAX_PIPE))
    cuts = [line.interpolate(i * line.length / n) for i in range(1, n)]
    keys = [a]
    for cpt in cuts:
        extra += 1
        k = ("x", extra)
        node_xy[k] = (cpt.x, cpt.y)
        keys.append(k)
    keys.append(b)
    dists = [0.0] + [line.project(cpt) for cpt in cuts] + [line.length]
    for i in range(n):
        s0, s1 = dists[i], dists[i + 1]
        verts = [p for p in pts if s0 + 1 < line.project(Point(p)) < s1 - 1]
        pipes.append((keys[i], keys[i + 1], verts, max(s1 - s0, 1.0), c, name))

nodes = sorted({k for p in pipes for k in p[:2]}, key=lambda k: (-node_xy[k][1], node_xy[k][0]))
name_of = {k: f"J{i + 1}" for i, k in enumerate(nodes)}


# ---- elevations (USGS 3DEP, cached) --------------------------------------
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
            data=q.encode(), headers={"Content-Type": "application/x-www-form-urlencoded"}), timeout=120)
        s = sorted(json.load(r)["samples"], key=lambda s: s["locationId"])
        for xy, v in zip(chunk, s):
            cache[ck(xy)] = float(v["value"]) * 3.28084
    json.dump(cache, open(cache_fn, "w"))
    return [cache[ck(xy)] for xy in xys]


elev = dict(zip(nodes, elevations([node_xy[k] for k in nodes])))

# ---- pressure zones --------------------------------------------------------
# Ground runs from ~20 ft by the Schuylkill at 30th Street to ~112 ft in Mantua.
# Low zone (the campus and towers by the river, below LOW_FT) on PRVs from the
# main zone; high zone (the Mantua rise, above HIGH_FT) on a booster; Powelton
# Village between is the main zone, fed by the river plant and floating on the
# standpipe.
LOW_FT, HIGH_FT = 60.0, 100.0
LOW_HGL = 160.0  # low-zone grade the PRVs hold (ft)
SP_LO, SP_HI = 215.0, 245.0  # main-zone grade the standpipe holds (ft)
ROX_BOTTOM = 290.0  # elevated tank: grade 295-325 ft over the high zone
pipe_ends = [(p[0], p[1]) for p in pipes]


def zone_parts(members, min_size):
    """Connected pieces of a zone with at least min_size junctions."""
    c = components(members, [(a, b) for a, b in pipe_ends if a in members and b in members])
    sz = defaultdict(int)
    for k in c:
        sz[c[k]] += 1
    return {k for k in members if sz[c[k]] >= min_size}, c, sz


high, _, _ = zone_parts({k for k in nodes if elev[k] >= HIGH_FT}, 15)  # small knolls stay in the main zone
low, _, _ = zone_parts({k for k in nodes if elev[k] < LOW_FT}, 4)
# Main-zone streets cut off from the rest of the main zone join the zone they touch.
while True:
    mid = [k for k in nodes if k not in high and k not in low]
    mc = components(set(mid), [(a, b) for a, b in pipe_ends if a not in high | low and b not in high | low])
    msz = defaultdict(int)
    for k in mc:
        msz[mc[k]] += 1
    big = max(msz, key=msz.get)
    cut = {k for k in mid if mc[k] != big}
    if not cut:
        break
    to_high = {k for k in cut if elev[k] >= (LOW_FT + HIGH_FT) / 2 and any((a == k and b in high) or (b == k and a in high) for a, b in pipe_ends)}
    high |= to_high
    low |= cut - to_high
zone = {k: "high" if k in high else "low" if k in low else "main" for k in nodes}
_, high_c, high_sz = zone_parts(high, 1)
_, low_c, low_sz = zone_parts(low, 1)

# ---- demands from buildings ------------------------------------------------
tree = STRtree([Point(node_xy[k]) for k in nodes])
street_of = defaultdict(lambda: defaultdict(float))
for k1, k2, _v, length, _c, name in pipes:
    street_of[k1][name] += length
    street_of[k2][name] += length
main_street = {k: max(v, key=v.get) for k, v in street_of.items()}
CIVIC = ("School", "Health", "Church", "Library", "Recreation", "Police", "Fire", "Parish", "Childcare", "Center", "Hall", "University", "College",
         "Labs", "Building", "Museum", "Theater", "Armory", "Commons", "Ministr", "Tabernacle", "Pre-K")
demand = defaultdict(lambda: defaultdict(float))  # node -> category -> cfs
serves = defaultdict(list)  # node -> named buildings on it
nb, ncat = 0, defaultdict(int)
for fn in sorted(glob.glob(f"{SRC}/buildings_*.json")):
    for f in json.load(open(fn))["features"]:
        p = f["properties"]
        foot = float(p.get("square_ft") or 0)
        if foot < 250:
            continue  # sheds and garages
        c = shape(f["geometry"]).centroid
        pt = Point(*TO_FT.transform(c.x, c.y))
        k = nodes[tree.nearest(pt)]
        floors = max(1, round(float(p.get("approx_hgt") or 10) / 11))
        if foot > 50000:
            floors = min(floors, 8)  # whole-block footprints: the tower is only part of the block
        area = foot * floors
        name = p.get("building_name") or ""
        if name and any(w.lower() in name.lower() for w in CIVIC):
            cat, gpd = "INST", 0.10 * area
            serves[k].append(name)
        elif foot > 6000 or main_street.get(k) in ("Market St", "Chestnut St", "Lancaster Ave"):
            cat, gpd = "COM", 0.08 * area
        else:
            cat, gpd = "RES", max(150.0, 0.08 * area)  # a rowhouse ~150-250 gpd
        demand[k][cat] += gpd * GPD_TO_CFS
        nb += 1
        ncat[cat] += 1
avg_q = sum(sum(d.values()) for d in demand.values())

# ---- pipes: size, material, age ---------------------------------------------
# (diameter in, Hazen-Williams C, material tag). Powelton's grid is the oldest.
def pipe_kind(cls, z):
    if cls == 2:
        return (16, 105, "CI-1928")
    if cls == 3:
        return (12, 100, "CI-1928")
    if z == "low":
        return (12 if cls == 4 else 8, 120, "DI-1975")  # rebuilt with the campus and the towers by the river
    if z == "high":
        return (8, 100, "CI-1935")
    return (8 if cls == 4 else 6, 80, "CI-1895")  # Powelton Village's Victorian streets


# ---- crossings between zones: feeds and closed boundary valves ---------------
def link_zone(k1, k2):
    return frozenset((zone[k1], zone[k2]))


cross = defaultdict(list)
for i, (k1, k2, *_r) in enumerate(pipes):
    if zone[k1] != zone[k2]:
        z = link_zone(k1, k2)
        inner = k1 if zone[k1] in ("high", "low") and zone[k2] == "main" else k2
        if zone[k1] == "high" and zone[k2] == "low" or zone[k1] == "low" and zone[k2] == "high":
            cross[("hl", i)].append(i)  # high next to low: always shut
            continue
        part = (high_c if zone[inner] == "high" else low_c)[inner]
        cross[(zone[inner], part)].append(i)

booster_pipe, prv_pipes, closed, pumped_parts = None, {}, set(), {}
main_high = max((c for z, c in cross if z == "high"), key=lambda c: high_sz[c])
small_high = []
for (z, part), idx in cross.items():
    if z == "hl":
        closed.update(idx)
        continue
    rank = lambda i: (-pipe_kind(pipes[i][4], "main")[0], pipes[i][3])
    idx.sort(key=rank)
    if z == "high":
        if part == main_high:
            booster_pipe = idx[0]
            closed.update(idx[1:])
        else:
            small_high.append((part, idx[0]))  # little hilltops: a small constant-power pump each
            closed.update(idx[1:])
    else:
        n_feed = 2 if low_sz[part] >= 40 and len(idx) >= 2 else 1
        for i in idx[:n_feed]:
            prv_pipes[i] = part
        closed.update(idx[n_feed:])

# Any street left with no way to its supply (a pocket ringed by shut boundary
# valves) gets its widest boundary pipe opened and joins the zone next door.
while True:
    adj = defaultdict(set)
    feeds = {booster_pipe, *prv_pipes, *(i for _p, i in small_high)}
    for i, (k1, k2, *_r) in enumerate(pipes):
        if i not in closed or i in feeds:
            adj[k1].add(k2)
            adj[k2].add(k1)
    start = next(k for k in nodes if zone[k] == "main")
    reach, stack = set(), [start]
    while stack:
        q = stack.pop()
        if q in reach:
            continue
        reach.add(q)
        stack.extend(adj[q] - reach)
    lost = [k for k in nodes if k not in reach]
    if not lost:
        break
    opts = [i for i in closed if (pipes[i][0] in reach) != (pipes[i][1] in reach)]
    out_of = lambda i: pipes[i][1] if pipes[i][0] in reach else pipes[i][0]
    in_of = lambda i: pipes[i][0] if pipes[i][0] in reach else pipes[i][1]

    def pocket_of(k):
        got, stack = set(), [k]
        while stack:
            q = stack.pop()
            if q in got or q in reach:
                continue
            got.add(q)
            stack.extend(adj[q] - got)
        return got

    def misfit(pk, z):
        """How far the pocket's pressures would sit outside 35-110 psi on zone z."""
        hgl = {"low": LOW_HGL, "main": (SP_LO + SP_HI) / 2, "high": ROX_BOTTOM + 20}[z]
        return sum(max(0.0, 35 - (hgl - elev[k]) / 2.31, (hgl - elev[k]) / 2.31 - 110) for k in pk)

    # the zone that suits the pocket's ground best, then the widest pipe
    i = min(opts, key=lambda i: (round(misfit(pocket_of(out_of(i)), zone[in_of(i)])), -pipe_kind(pipes[i][4], "main")[0], pipes[i][3]))
    closed.discard(i)
    inside, outside = in_of(i), out_of(i)
    pocket = pocket_of(outside)
    wz = zone[inside]
    for k in pocket:
        zone[k] = wz
        if wz in ("high", "low"):  # the pocket joins that zone's piece
            (high_c if wz == "high" else low_c)[k] = (high_c if wz == "high" else low_c)[inside]
    print(f"opened {i} for {len(pocket)} cut-off junctions -> {wz} zone")

# ---- trunk mains: each zone's feed to its storage gets a big pipe -------------
import heapq


def spine(start, goal, members):
    """Pipe indices on the shortest street path from start to goal inside a zone."""
    adj = defaultdict(list)
    for i, (k1, k2, _v, length, *_r) in enumerate(pipes):
        if i in closed or k1 not in members or k2 not in members:
            continue
        adj[k1].append((k2, length, i))
        adj[k2].append((k1, length, i))
    dist, prev, pq = {start: 0.0}, {}, [(0.0, 0, start)]
    n = 0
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


trunk = {}  # pipe index -> diameter

# ---- facilities ---------------------------------------------------------------
main_nodes = [k for k in nodes if zone[k] == "main"]
high_nodes = [k for k in nodes if zone[k] == "high" and high_c.get(k) == main_high]
cx = sum(node_xy[k][0] for k in nodes) / len(nodes)
cy = sum(node_xy[k][1] for k in nodes) / len(nodes)


def away(k, dist):
    """A point `dist` ft beyond node k, away from the middle of town."""
    x, y = node_xy[k]
    dx, dy = x - cx, y - cy
    d = math.hypot(dx, dy) or 1
    return (x + dx / d * dist, y + dy / d * dist)


river = min(nodes, key=lambda k: elev[k])  # the plant sits on the river bank
entry = min(main_nodes, key=lambda k: math.dist(node_xy[k], node_xy[river]) + 4 * elev[k])  # where the transmission main comes up the hill
sp_node = max(main_nodes, key=lambda k: elev[k])  # standpipe on the main zone's highest street
rox_node = max(high_nodes, key=lambda k: elev[k])  # elevated tank on Mantua's highest street
ic_node = max(high_nodes, key=lambda k: node_xy[k][0] - node_xy[k][1] * 0.2)  # interconnect at the east edge
mill_node = max((k for k in nodes if zone[k] == "low"), key=lambda k: sum(demand[k].values()))
leak_node = max((k for k in nodes if zone[k] == "low" and k not in prv_pipes), key=lambda k: -elev[k] + 0.001 * node_xy[k][0])

hk0, mk0 = pipes[booster_pipe][:2]
hk0, mk0 = (hk0, mk0) if zone[hk0] == "high" else (mk0, hk0)
trunk_note = {}
hs = spine(hk0, rox_node, set(high_nodes))[::-1]  # booster first
for n, i in enumerate(hs, 1):
    trunk[i] = 16
    trunk_note[i] = f" (Mantua trunk main {n} of {len(hs)})"
for i in spine(entry, sp_node, set(main_nodes)):
    trunk[i] = 20
for i in spine(mk0, entry, set(main_nodes)):
    trunk[i] = max(trunk.get(i, 0), 16)
for i, part in prv_pipes.items():
    k1, k2 = pipes[i][:2]
    lk = k1 if zone[k1] == "low" else k2
    lowest = min((k for k in nodes if zone[k] == "low" and low_c.get(k) == part), key=lambda k: elev[k], default=lk)
    for j in spine(lk, lowest, {k for k in nodes if zone[k] == "low"}):
        trunk[j] = max(trunk.get(j, 0), 12)

sp_ground = elev[sp_node]
plant_xy = away(river, 450)
CLEARWELL = 32.0  # water surface (ft)

L = []
a = L.append
J = lambda k: name_of[k]
a("[TITLE]")
a("Drexel showcase water network: Drexel, Powelton Village and Mantua, Philadelphia (Saturday-SWMM)")
a(";Pipes follow City of Philadelphia street centerlines; elevations from USGS 3DEP lidar;")
a(f";demands from {nb} city building footprints. The plant, pumps, tanks, valves and pipe sizes are invented for teaching:")
a(";this is not the Philadelphia Water Department's system. Every EPANET element and option is used somewhere.")
a("")

# junctions
jl = ["[JUNCTIONS]", ";ID              Elev        Demand      Pattern     ;zone"]
multi = []
for k in nodes:
    d = demand.get(k, {})
    if len(d) <= 1:
        cat, q = next(iter(d.items()), ("RES", 0.0))
        jl.append(f"{J(k):<16} {elev[k]:<11.2f} {q:<11.6f} {cat:<11} ;{zone[k]} zone" + "".join(f"; {n}" for n in serves[k]))
    else:
        jl.append(f"{J(k):<16} {elev[k]:<11.2f} 0           {'':<11} ;{zone[k]} zone, mixed use" + "".join(f"; {n}" for n in serves[k]))
        multi.append(k)
extra_nodes = []  # (id, elev, x, y, note)


def add_node(nid, el, xy, note):
    extra_nodes.append((nid, el, xy, note))


# plant
plant_el = elev[river] - 4
add_node("PLANT_SUCT", plant_el, (plant_xy[0] * 0.6 + node_xy[river][0] * 0.4, plant_xy[1] * 0.6 + node_xy[river][1] * 0.4), "high-service pump suction header")
add_node("PLANT_DISCH", plant_el, (plant_xy[0] * 0.4 + node_xy[river][0] * 0.6, plant_xy[1] * 0.4 + node_xy[river][1] * 0.6), "pump discharge header")
add_node("PLANT_METER", plant_el + 2, (plant_xy[0] * 0.25 + node_xy[river][0] * 0.75, plant_xy[1] * 0.25 + node_xy[river][1] * 0.75), "plant outlet, after the venturi meter")

# standpipe: throttle valve on its riser
spx, spy = node_xy[sp_node]
add_node("SP_RISER", sp_ground, (spx + 60, spy + 60), "standpipe riser, below the altitude valve")

# booster station on the main high-zone feed
bk1, bk2 = pipes[booster_pipe][:2]
hk, mk = (bk1, bk2) if zone[bk1] == "high" else (bk2, bk1)
(hx, hy), (mx, my) = node_xy[hk], node_xy[mk]
lerp = lambda t: (mx + (hx - mx) * t, my + (hy - my) * t)
bs_el = elev[mk] + (elev[hk] - elev[mk]) * 0.5
add_node("BS_INLET", bs_el, lerp(0.40), "booster station inlet, upstream of the sustaining valve")
add_node("BS_SUCT", bs_el, lerp(0.50), "booster suction header")
add_node("BS_DISCH", bs_el, lerp(0.60), "booster discharge header (chlorine booster dose here)")

# PRVs into the low zone
prvs = []
for n, (i, part) in enumerate(sorted(prv_pipes.items()), 1):
    k1, k2 = pipes[i][:2]
    lk, mk2 = (k1, k2) if zone[k1] == "low" else (k2, k1)
    (lx, ly), (ox, oy) = node_xy[lk], node_xy[mk2]
    add_node(f"PRV{n}_IN", elev[lk], (lx + (ox - lx) * 0.15, ly + (oy - ly) * 0.15), "PRV vault inlet")
    prvs.append((f"PRV{n}", f"PRV{n}_IN", lk, mk2, i))

# small hilltops: constant-power pumps
hill_pumps = []
for n, (part, i) in enumerate(small_high, 1):
    k1, k2 = pipes[i][:2]
    hk2, mk3 = (k1, k2) if zone[k1] == "high" else (k2, k1)
    (ax, ay), (bx, by) = node_xy[hk2], node_xy[mk3]
    add_node(f"HP{n}_IN", elev[hk2], (ax + (bx - ax) * 0.15, ay + (by - ay) * 0.15), "hilltop pump suction")
    add_node(f"HP{n}_OUT", elev[hk2], (ax + (bx - ax) * 0.08, ay + (by - ay) * 0.08), "hilltop pump discharge")
    q = sum(sum(demand[k].values()) for k in nodes if zone[k] == "high" and high_c[k] == part)
    hill_pumps.append((f"HILL_PUMP{n}", f"HP{n}_IN", f"HP{n}_OUT", hk2, mk3, i, q, high_sz[part]))

# interconnect and the chiller plant's backflow preventer
icx, icy = node_xy[ic_node]
add_node("IC_VAULT", elev[ic_node], (icx + 120, icy + 40), "interconnect vault")
mlx, mly = node_xy[mill_node]
add_node("CHILLER_BFP", elev[mill_node], (mlx - 50, mly - 70), "backflow preventer outlet")
add_node("CHILLER", elev[mill_node] + 2, (mlx - 110, mly - 140), "campus chiller plant (cooling-tower makeup), its meter")

for nid, el, _xy, note in extra_nodes:
    jl.append(f"{nid:<16} {el:<11.2f} 0           {'':<11} ;{note}")
L += jl
a("")

a("[RESERVOIRS]")
a(";ID              Head        Pattern")
a(f"{'RIVER_PLANT':<16} {CLEARWELL:<11.2f} {'':<11} ;treatment plant clearwell on the Schuylkill")
a(f"{'CITY_MAIN':<16} {ROX_BOTTOM + 40:<11.2f} {'CITY_HGL':<11} ;neighbouring city zone (head follows CITY_HGL)")
a("")

a("[TANKS]")
a(";ID              Elevation   InitLevel   MinLevel    MaxLevel    Diameter    MinVol      VolCurve    Overflow")
a(f"{'STANDPIPE':<16} {sp_ground:<11.2f} {SP_HI - 12 - sp_ground:<11.1f} {SP_LO - sp_ground:<11.1f} {SP_HI - sp_ground:<11.1f} {44:<11} 0           *           Yes   ;Powelton standpipe (overflows if it fills)")
a(f"{'MANTUA_TANK':<16} {ROX_BOTTOM:<11.2f} {22:<11} {5:<11} {35:<11} {64:<11} 0           TANK_BOWL   No    ;Mantua elevated bowl tank")
a("")

# pipes
a("[PIPES]")
a(";ID              Node1            Node2            Length      Diameter    Roughness   MinorLoss   Status")
pid = 0
pipe_id = {}
tag_of = {}
old_ci = []
for i, (k1, k2, verts, length, cls, name) in enumerate(pipes):
    pid += 1
    p = f"P{pid}"
    pipe_id[i] = p
    z = zone[k1] if zone[k1] == zone[k2] else "main"
    d, c, mat = pipe_kind(cls, z)
    if trunk.get(i, 0) > d:
        d, c, mat = trunk[i], 130, "DI-1985"
    tag_of[p] = mat
    if mat.startswith("CI-1895"):
        old_ci.append(p)
    if i == booster_pipe:
        a(f"{p:<16} {J(mk):<16} {'BS_INLET':<16} {length * 0.4:<11.1f} {16:<11} {130:<11} 0           Open        ;{name} (to the booster station)")
        a(f"{p + 'B':<16} {'BS_DISCH':<16} {J(hk):<16} {length * 0.4:<11.1f} {16:<11} {130:<11} 0.5         CV          ;{name} (booster discharge, check valve)")
        tag_of[p + "B"] = mat
        continue
    hp = next((h for h in hill_pumps if h[5] == i), None)
    if hp:
        a(f"{p:<16} {J(hp[4]):<16} {hp[1]:<16} {length:<11.1f} {d:<11} {c:<11} 0           Open        ;{name}")
        continue
    pv = next((v for v in prvs if v[4] == i), None)
    if pv:
        a(f"{p:<16} {J(pv[3]):<16} {pv[1]:<16} {length:<11.1f} {d:<11} {c:<11} 0           Open        ;{name}")
        continue
    st = "Closed" if i in closed else "Open"
    note = f";{name}" + (" (zone boundary valve, kept shut)" if i in closed else "") + trunk_note.get(i, "")
    a(f"{p:<16} {J(k1):<16} {J(k2):<16} {length:<11.1f} {d:<11} {c:<11} 0           {st:<11} {note}")
tm_len = math.dist(node_xy[entry], node_xy[river]) * 1.3 + 300
a(f"{'TM1':<16} {'PLANT_METER':<16} {J(entry):<16} {tm_len:<11.1f} {24:<11} {130:<11} 0           CV          ;transmission main up the hill (check valve)")
a(f"{'PLANT_INTAKE':<16} {'RIVER_PLANT':<16} {'PLANT_SUCT':<16} {80:<11} {30:<11} {130:<11} 1.5         Open        ;clearwell to the pump suction header")
a(f"{'SP_FILL':<16} {'SP_RISER':<16} {'STANDPIPE':<16} {60:<11} {16:<11} {120:<11} 1           Open        ;standpipe riser")
a(f"{'MANTUA_FILL':<16} {J(rox_node):<16} {'MANTUA_TANK':<16} {150:<11} {12:<11} {120:<11} 1           Open        ;bowl tank riser")
a(f"{'IC_PIPE':<16} {'IC_VAULT':<16} {J(ic_node):<16} {130:<11} {12:<11} {120:<11} 0           Open        ;interconnect to Mantua")
a(f"{'IC_CITY':<16} {'CITY_MAIN':<16} {'IC_FEED':<16} {200:<11} {12:<11} {120:<11} 0           Open        ;city main to the interconnect vault")
a(f"{'CHILLER_SVC':<16} {'CHILLER_BFP':<16} {'CHILLER':<16} {80:<11} {6:<11} {110:<11} 2           CV          ;chiller plant service line (check valve)")
for h in hill_pumps:
    a(f"{h[0] + '_P':<16} {h[2]:<16} {J(h[3]):<16} {40:<11} {8:<11} {125:<11} 0           Open        ;hilltop pump discharge")
a("")
# The interconnect feed node sits between the city main and the FCV.
L.insert(L.index("[RESERVOIRS]") - 1, f"{'IC_FEED':<16} {elev[ic_node]:<11.2f} 0           {'':<11} ;city side of the interconnect")
extra_nodes.append(("IC_FEED", elev[ic_node], (icx + 260, icy + 80), "city side"))

# pump sizing from demand
peak = 1.6 * avg_q
low_q = sum(sum(demand[k].values()) for k in nodes if zone[k] == "low")
high_q = sum(sum(demand[k].values()) for k in nodes if zone[k] == "high")
hs_head = SP_HI + 15 - CLEARWELL  # lift from the clearwell to the standpipe, plus losses
hs_q = 0.75 * peak  # two pumps cover peak hour with the standpipe helping
bp_q = 1.6 * high_q
bp_head = (ROX_BOTTOM + 35) - (SP_LO - 25) + 20
hs_kw = hs_q * 62.4 * hs_head / 550 / 0.75 * 0.7457
a("[PUMPS]")
a(";ID              Node1            Node2            Parameters")
a(f"{'HSP1':<16} {'PLANT_SUCT':<16} {'PLANT_DISCH':<16} HEAD HSP_CURVE   ;high-service pump 1 (lead, on standpipe level)")
a(f"{'HSP2':<16} {'PLANT_SUCT':<16} {'PLANT_DISCH':<16} HEAD HSP_CURVE   ;high-service pump 2 (daytime, clock-time controls)")
a(f"{'HSP3':<16} {'PLANT_SUCT':<16} {'PLANT_DISCH':<16} POWER {hs_kw:.0f}   ;high-service pump 3 (old standby, rated by power only)")
a(f"{'BP1':<16} {'BS_SUCT':<16} {'BS_DISCH':<16} HEAD BP_CURVE  PATTERN VFD   ;booster 1, variable speed")
a(f"{'BP2':<16} {'BS_SUCT':<16} {'BS_DISCH':<16} HEAD BP_CURVE  SPEED 1.0     ;booster 2, lag pump on rules")
for h in hill_pumps:
    kw = max(2.0, h[6] * 2.5 * 62.4 * 60 / 550 / 0.7 * 0.7457)  # ~60 ft at 2.5x average flow, 70% efficient
    a(f"{h[0]:<16} {h[1]:<16} {h[2]:<16} POWER {kw:.1f}   ;small hilltop pump for {h[7]} junctions")
a("")

a("[VALVES]")
a(";ID              Node1            Node2            Diameter    Type  Setting     MinorLoss")
for vid, nin, lk, mk2, i in prvs:
    d = pipe_kind(pipes[i][4], "main")[0]
    set_hgl = LOW_HGL + (0 if vid == "PRV1" else -4)  # PRV2 sits a little lower: it opens when PRV1 can't keep up
    a(f"{vid:<16} {nin:<16} {J(lk):<16} {d:<11} PRV   {(set_hgl - elev[lk]) / 2.31:<11.1f} 0     ;feeds the low zone by the river")
a(f"{'BS_PSV':<16} {'BS_INLET':<16} {'BS_SUCT':<16} {16:<11} PSV   {(SP_LO - 25 - bs_el) / 2.31:<11.1f} 0     ;keeps Powelton above this pressure when the boosters pull hard")
a(f"{'SP_ALT':<16} {J(sp_node):<16} {'SP_RISER':<16} {16:<11} TCV   {3:<11} 0     ;altitude/throttle valve on the standpipe")
a(f"{'IC_FCV':<16} {'IC_FEED':<16} {'IC_VAULT':<16} {12:<11} FCV   {1.5:<11} 0     ;emergency interconnect, limited to 1.5 cfs")
a(f"{'PLANT_VENTURI':<16} {'PLANT_DISCH':<16} {'PLANT_METER':<16} {24:<11} GPV   {'METER_LOSS':<11} 0     ;venturi meter (headloss curve)")
a(f"{'CHILLER_PBV':<16} {J(mill_node):<16} {'CHILLER_BFP':<16} {6:<11} PBV   {8:<11} 0     ;backflow preventer: 8 psi loss")
a("")

a("[TAGS]")
a(";Pipe material and install year; ISOV: isolation valves at that end (N-1 at each intersection)")
deg = defaultdict(list)
for i, (k1, k2, *_r) in enumerate(pipes):
    if i == booster_pipe or i in prv_pipes or any(h[5] == i for h in hill_pumps):
        continue
    deg[k1].append(i)
    deg[k2].append(i)
valve_at = defaultdict(set)
for k, idx in deg.items():
    if len(idx) < 3:
        continue
    idx = sorted(idx, key=lambda i: -pipe_kind(pipes[i][4], zone[k])[0])
    for i in idx[:-1]:  # every leg but the smallest
        valve_at[pipe_id[i]].add(J(k))
for p, mat in tag_of.items():
    v = valve_at.get(p)
    a(f"LINK {p:<16} {mat}" + (f"~ISOV:{'|'.join(sorted(v))}" if v else ""))
a("LINK TM1              DI-1990")
a("")

a("[DEMANDS]")
a(";Junction        Demand      Pattern     Category")
for k in multi:
    for cat, q in sorted(demand[k].items()):
        a(f"{J(k):<16} {q:<11.6f} {cat:<11} ;{ {'RES': 'Homes', 'COM': 'Shops and offices', 'IND': 'Chiller plant', 'INST': 'Schools, churches, public'}[cat]}")
for k in nodes:
    if k not in multi and len(demand.get(k, {})) == 1 and next(iter(demand[k])) != "RES":
        pass  # single non-residential category already on the junction line
q_mill = 0.12
a(f"{'CHILLER':<16} {q_mill:<11.6f} {'IND':<11} ;Chiller plant")
a("")

a("[STATUS]")
a("HSP3             Closed")
a("IC_FCV           Closed")
a("BP2              Closed")
a("")

a("[PATTERNS]")
def pat(name, vals, note):
    s = sum(vals) / len(vals)
    a(f";{note}")
    for i in range(0, len(vals), 12):
        a(f"{name:<16} " + "  ".join(f"{v / s:.3f}" for v in vals[i : i + 12]))
pat("RES", [0.55, 0.48, 0.45, 0.45, 0.52, 0.78, 1.25, 1.55, 1.45, 1.20, 1.05, 1.00, 0.98, 0.92, 0.90, 0.95, 1.08, 1.35, 1.55, 1.48, 1.25, 1.02, 0.80, 0.65], "Homes, hour 0 = midnight")
pat("COM", [0.30, 0.25, 0.25, 0.25, 0.30, 0.45, 0.80, 1.20, 1.55, 1.70, 1.75, 1.80, 1.80, 1.75, 1.70, 1.60, 1.45, 1.30, 1.10, 0.90, 0.70, 0.55, 0.45, 0.35], "Shops, offices and restaurants")
pat("INST", [0.20, 0.20, 0.20, 0.20, 0.25, 0.40, 0.90, 1.80, 2.10, 2.00, 1.90, 1.95, 2.00, 1.90, 1.80, 1.20, 0.80, 0.60, 0.50, 0.45, 0.40, 0.30, 0.25, 0.20], "Schools, churches and public buildings")
pat("IND", [0.45, 0.40, 0.40, 0.40, 0.45, 0.55, 0.75, 0.95, 1.15, 1.35, 1.55, 1.70, 1.85, 1.95, 2.00, 1.95, 1.80, 1.55, 1.25, 0.95, 0.75, 0.60, 0.55, 0.50], "Chiller plant: cooling-tower makeup follows the afternoon heat")
a(";Electricity price multiplier: on-peak 8 am to 8 pm")
a("PRICE            " + "  ".join("0.600" if h < 8 or h >= 20 else "1.400" for h in range(12)))
a("PRICE            " + "  ".join("0.600" if h < 8 or h >= 20 else "1.400" for h in range(12, 24)))
a(";Booster 1 drive speed (variable-frequency drive)")
a("VFD              " + "  ".join(f"{v:.2f}" for v in [0.92] * 6 + [0.97, 1.00, 1.00, 1.00, 1.00, 0.97]))
a("VFD              " + "  ".join(f"{v:.2f}" for v in [0.97, 0.97, 0.97, 0.97, 1.00, 1.00, 1.00, 1.00, 0.97, 0.95, 0.93, 0.92]))
a(";Neighbouring city zone grade varies a little over the day")
a("CITY_HGL         " + "  ".join(f"{v:.3f}" for v in [1.03, 1.03, 1.03, 1.03, 1.03, 1.02, 1.01, 1.0, 1.0, 1.01, 1.02, 1.02]))
a("CITY_HGL         " + "  ".join(f"{v:.3f}" for v in [1.02, 1.02, 1.02, 1.02, 1.01, 1.0, 1.0, 1.01, 1.02, 1.03, 1.03, 1.03]))
a("")

a("[CURVES]")
a(";ID              X-Value     Y-Value")
a(";PUMP: high-service pump (cfs, ft)")
for f, h in ((0.0, 1.33), (1.0, 1.0), (1.6, 0.55)):
    a(f"{'HSP_CURVE':<16} {hs_q * f:<11.4f} {hs_head * h:<11.1f}")
a(";PUMP: booster pump (cfs, ft)")
for f, h in ((0.0, 1.30), (1.0, 1.0), (1.7, 0.50)):
    a(f"{'BP_CURVE':<16} {bp_q * f:<11.4f} {bp_head * h:<11.1f}")
a(";EFFICIENCY: high-service pump wire-to-water efficiency (cfs, %)")
for f, e in ((0.3, 50), (0.7, 74), (1.0, 82), (1.3, 76), (1.6, 60)):
    a(f"{'HSP_EFF':<16} {hs_q * f:<11.4f} {e:<11}")
a(";VOLUME: bowl tank (level ft, volume ft3)")
for lv in range(0, 36, 5):
    r = 22 + 10 * min(lv, 20) / 20  # cone widens over the first 20 ft
    vol = sum(math.pi * (22 + 10 * min(z + 0.5, 20) / 20) ** 2 for z in range(lv))
    a(f"{'TANK_BOWL':<16} {lv:<11} {vol:<11.0f}")
a(";HEADLOSS: venturi meter (cfs, ft)")
for f in (0.0, 0.5, 1.0, 1.5, 2.0, 2.5):
    a(f"{'METER_LOSS':<16} {hs_q * f:<11.4f} {0.8 * f * f:<11.2f}")
a("")

a("[CONTROLS]")
a(";Lead high-service pump follows the standpipe")
a(f"LINK HSP1 OPEN IF NODE STANDPIPE BELOW {SP_HI - 20 - sp_ground:.1f}")
a(f"LINK HSP1 CLOSED IF NODE STANDPIPE ABOVE {SP_HI - 3 - sp_ground:.1f}")
a(";Booster 1 follows the Mantua tank")
a("LINK BP1 OPEN IF NODE MANTUA_TANK BELOW 18")
a("LINK BP1 CLOSED IF NODE MANTUA_TANK ABOVE 32")
a(";Second pump runs through the day, on clock time")
a("LINK HSP2 OPEN AT CLOCKTIME 6 AM")
a("LINK HSP2 CLOSED AT CLOCKTIME 9 PM")
a("")

a("[RULES]")
a("RULE LAG_BOOSTER")
a("IF TANK MANTUA_TANK LEVEL BELOW 14")
a("THEN PUMP BP2 STATUS IS OPEN")
a("PRIORITY 3")
a("")
a("RULE LAG_BOOSTER_OFF")
a("IF TANK MANTUA_TANK LEVEL ABOVE 30")
a("THEN PUMP BP2 STATUS IS CLOSED")
a("PRIORITY 2")
a("")
a("RULE STANDBY_PUMP")
a(f"IF TANK STANDPIPE LEVEL BELOW {SP_LO + 4 - sp_ground:.1f}")
a("AND PUMP HSP1 STATUS IS OPEN")
a("THEN PUMP HSP3 STATUS IS OPEN")
a("ELSE PUMP HSP3 STATUS IS CLOSED")
a("PRIORITY 1")
a("")
a("RULE INTERCONNECT")
a("IF TANK MANTUA_TANK LEVEL BELOW 8")
a("THEN VALVE IC_FCV SETTING IS 1.5")
a("ELSE VALVE IC_FCV STATUS IS CLOSED")
a("PRIORITY 4")
a("")

a("[ENERGY]")
a("Global Efficiency  75")
a("Global Price       0.12")
a("Global Pattern     PRICE")
a("Demand Charge      14")
a("Pump HSP1          Efficiency HSP_EFF")
a("Pump HSP2          Efficiency HSP_EFF")
a("Pump BP1           Price 0.14")
a("")

a("[EMITTERS]")
a(";Junction        Coefficient   (a known leak waiting for a repair crew)")
a(f"{J(leak_node):<16} 0.006")
a("")

a("[LEAKAGE]")
a(";Pipe            Area (mm2/100 ft)  Expansion   (background leakage on 1890s cast iron)")
for p in old_ci:
    a(f"{p:<16} 1.5           0.01")
a("")

a("[QUALITY]")
a(";Node            InitQual")
a("RIVER_PLANT      1.4")
a("STANDPIPE        0.9")
a("MANTUA_TANK         0.7")
for k in nodes:
    a(f"{J(k):<16} 0.6")
for nid, *_r in extra_nodes:
    a(f"{nid:<16} 0.6")
a("")

a("[SOURCES]")
a(";Node            Type        Quality     Pattern")
a("BS_DISCH         SETPOINT    1.1         ;booster chlorination at the Mantua booster")
a("")

a("[REACTIONS]")
a("Order Bulk       1")
a("Order Tank       1")
a("Order Wall       1")
a("Global Bulk      -0.45")
a("Global Wall      -0.15")
a("Limiting Potential 0")
a("Roughness Correlation 0")
a(";Old unlined cast iron eats chlorine faster at the wall")
for p in old_ci:
    a(f"Wall {p:<16} -0.6")
a("Tank STANDPIPE   -0.35")
a("")

a("[MIXING]")
a("STANDPIPE        2COMP       0.15")
a("MANTUA_TANK         MIXED")
a("")

a("[TIMES]")
a("Duration           72:00")
a("Hydraulic Timestep 1:00")
a("Quality Timestep   0:05")
a("Rule Timestep      0:06")
a("Pattern Timestep   1:00")
a("Pattern Start      0:00")
a("Report Timestep    1:00")
a("Report Start       0:00")
a("Start ClockTime    12 am")
a("Statistic          None")
a("")

a("[REPORT]")
a("Status           Yes")
a("Summary          No")
a("Energy           Yes")
a("")

a("[OPTIONS]")
a("Units            CFS")
a("Headloss         H-W")
a("Specific Gravity 1.0")
a("Viscosity        1.0")
a("Trials           60")
a("Accuracy         0.001")
a("CheckFreq        2")
a("MaxCheck         10")
a("DampLimit        0.01")
a("Unbalanced       Continue 10")
a("Pattern          RES")
a("Demand Multiplier 1.0")
a("Demand Model     DDA")
a("Minimum Pressure 0")
a("Required Pressure 20")
a("Pressure Exponent 0.5")
a("Emitter Exponent 0.5")
a("Quality          Chlorine mg/L")
a("Diffusivity      1.0")
a("Tolerance        0.01")
a("")

a("[COORDINATES]")
a(";Node             X-Coord (longitude)  Y-Coord (latitude)")


def ll(xy):
    x, y = TO_LL.transform(*xy)
    return f"{x:.7f}         {y:.7f}"


for k in nodes:
    a(f"{J(k):<16} {ll(node_xy[k])}")
for nid, _el, xy, _n in extra_nodes:
    a(f"{nid:<16} {ll(xy)}")
a(f"{'RIVER_PLANT':<16} {ll(plant_xy)}")
a(f"{'STANDPIPE':<16} {ll((spx + 140, spy + 120))}")
rx, ry = node_xy[rox_node]
a(f"{'MANTUA_TANK':<16} {ll((rx + 140, ry + 140))}")
a(f"{'CITY_MAIN':<16} {ll((icx + 480, icy + 140))}")
a("")

a("[VERTICES]")
a(";Link             X-Coord          Y-Coord")
for i, (k1, k2, verts, *_r) in enumerate(pipes):
    if i == booster_pipe or any(v[4] == i for v in prvs) or any(h[5] == i for h in hill_pumps):
        continue
    for v in verts:
        a(f"{pipe_id[i]:<16} {ll(v)}")
a("")

a("[LABELS]")
a(";X-Coord (longitude)  Y-Coord (latitude)  Label & Anchor Node")
def label_at(members, text):
    if not members:
        return
    x = sum(node_xy[k][0] for k in members) / len(members)
    y = sum(node_xy[k][1] for k in members) / len(members)
    a(f'{ll((x, y))}  "{text}"')
label_at([k for k in nodes if zone[k] == "low"], "Campus by the river (low zone)")
label_at([k for k in nodes if zone[k] == "main"], "Powelton Village (main zone)")
label_at(high_nodes, "Mantua (high zone)")
a(f'{ll((plant_xy[0], plant_xy[1] - 250))}  "River plant"  RIVER_PLANT')
a("")
a("[BACKDROP]")
a("Units            Degrees")
a("")
a("[END]")
open(OUT, "w", newline="\r\n").write("\n".join(L) + "\n")

print(f"{len(nodes)} street junctions, {len(pipes)} street pipes, {nb} buildings {dict(ncat)}")
print(f"zones: low {sum(1 for k in nodes if zone[k] == 'low')}, main {len(main_nodes)}, high {sum(1 for k in nodes if zone[k] == 'high')}"
      f" ({len(small_high)} small hilltops on their own pumps)")
print(f"{len(prvs)} PRVs, {len(closed)} closed boundary pipes, {sum(len(v) for v in valve_at.values())} isolation valves, {len(old_ci)} 1890s pipes")
print(f"demand avg {avg_q:.3f} cfs (low {low_q:.3f}, high {high_q:.3f}); ground {min(elev.values()):.0f}-{max(elev.values()):.0f} ft")
print(f"HSP {hs_q:.3f} cfs @ {hs_head:.0f} ft; booster {bp_q:.3f} cfs @ {bp_head:.0f} ft; standpipe on {sp_ground:.0f} ft ground")

# ---- start-page thumbnail (optional third argument) --------------------------
if len(sys.argv) > 3:
    W, H, PAD = 320, 128, 8
    pts = [node_xy[k] for k in nodes]
    x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
    y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
    sc = min((W - 2 * PAD) / (x1 - x0), (H - 2 * PAD) / (y1 - y0))
    ox, oy = (W - (x1 - x0) * sc) / 2, (H - (y1 - y0) * sc) / 2
    sv = lambda xy: (ox + (xy[0] - x0) * sc, H - (oy + (xy[1] - y0) * sc))
    colour = {"low": "#0891b2", "main": "#2563eb", "high": "#7c3aed"}
    paths = defaultdict(list)
    for i, (k1, k2, verts, *_r) in enumerate(pipes):
        if i in closed:
            continue
        z = zone[k1] if zone[k1] == zone[k2] else "main"
        seq = [sv(node_xy[k1])] + [sv(v) for v in verts] + [sv(node_xy[k2])]
        paths[(z, trunk.get(i, 0) > 0)].append("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in seq))
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}"><rect width="{W}" height="{H}" fill="#eef2f5"/>']
    for (z, big), ds in sorted(paths.items()):
        svg.append(f'<path d="{" ".join(ds)}" fill="none" stroke="{colour[z]}" stroke-width="{2.2 if big else 1.1}" stroke-linecap="round"/>')
    dot = lambda xy, r, c: svg.append(f'<circle cx="{sv(xy)[0]:.1f}" cy="{sv(xy)[1]:.1f}" r="{r}" fill="{c}" stroke="#fff" stroke-width="1.2"/>')
    for v in prvs:
        dot(node_xy[v[2]], 3.2, "#16a34a")
    dot(node_xy[hk], 3.6, "#ea580c")
    dot(node_xy[river], 4.5, "#ea580c")
    dot(node_xy[sp_node], 4.5, "#0e7490")
    dot(node_xy[rox_node], 4.5, "#0e7490")
    svg.append("</svg>")
    open(sys.argv[3], "w").write("".join(svg))
