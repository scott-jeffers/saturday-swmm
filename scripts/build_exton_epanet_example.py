"""Build an EPANET example network for Exton, PA (West Whiteland Twp) from real data.

Pipes follow the Chester County road centerlines (PASDA), junction elevations come
from USGS 3DEP 1 m lidar, and demands come from the building footprints served by
each junction. The water system itself (sizes, source, tank, pump) is invented:
it is a plausible teaching network, not Aqua Pennsylvania's real system.

Usage: python scripts/build_exton_epanet_example.py <cache dir> <out.inp>
Downloads the roads and buildings into the cache dir the first time.
"""
import glob
import json
import math
import sys
import urllib.parse
import urllib.request
from collections import defaultdict

from pyproj import Transformer
from shapely.geometry import LineString, Point, shape
from shapely.strtree import STRtree

SRC, OUT = sys.argv[1], sys.argv[2]
PASDA = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer"
BOX = "-75.640,40.020,-75.605,40.040"  # Exton village and around (lon/lat)


def fetch_layer(layer: int) -> None:
    """Roads (13) or buildings (14) in BOX, as GeoJSON pages l<layer>_<n>.json."""
    import os

    os.makedirs(SRC, exist_ok=True)
    if glob.glob(f"{SRC}/l{layer}_*.json"):
        return
    off, n = 0, 0
    while True:
        q = urllib.parse.urlencode({
            "geometry": BOX, "geometryType": "esriGeometryEnvelope", "inSR": 4326, "spatialRel": "esriSpatialRelIntersects",
            "outFields": "*", "outSR": 4326, "f": "geojson", "resultOffset": off, "resultRecordCount": 1000,
        })
        data = urllib.request.urlopen(f"{PASDA}/{layer}/query?{q}", timeout=120).read()
        open(f"{SRC}/l{layer}_{n}.json", "wb").write(data)
        if len(json.loads(data)["features"]) < 1000:
            return
        off, n = off + 1000, n + 1


fetch_layer(13)
fetch_layer(14)
TO_FT = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True)
TO_LL = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True)
GPD_TO_CFS = 1 / 646317.0
MAX_PIPE = 900.0  # ft between junctions (about hydrant spacing)

# ---- roads -> pipe graph -------------------------------------------------
DIAM = {"Principal Arterial": 16, "Major Collector": 12, "Minor Collector": 10, "Local": 8}
roads = json.load(open(f"{SRC}/l13_0.json"))["features"]
segs = []
for f in roads:
    p = f["properties"]
    if p["HWY_FUNCTI"] not in DIAM or p["ROAD_CLASS"] == "Highway":
        continue  # no mains under the Route 30 bypass, its ramps or trails
    g = shape(f["geometry"])
    for part in getattr(g, "geoms", [g]):
        pts = [TO_FT.transform(x, y) for x, y in part.coords]
        segs.append((pts, DIAM[p["HWY_FUNCTI"]], (p.get("ROAD_NAME_") or "").strip()))

key = lambda xy: (round(xy[0] / 8), round(xy[1] / 8))  # snap ends within ~8 ft
node_xy: dict = {}
edges = []  # (a, b, pts, diam, name)
for pts, d, name in segs:
    a, b = key(pts[0]), key(pts[-1])
    if a == b:
        continue
    node_xy.setdefault(a, pts[0])
    node_xy.setdefault(b, pts[-1])
    edges.append((a, b, pts, d, name))

# Largest connected piece only.
adj = defaultdict(set)
for a, b, *_ in edges:
    adj[a].add(b)
    adj[b].add(a)
seen, best = set(), set()
for n in adj:
    if n in seen:
        continue
    comp, stack = set(), [n]
    while stack:
        q = stack.pop()
        if q in comp:
            continue
        comp.add(q)
        stack.extend(adj[q] - comp)
    seen |= comp
    if len(comp) > len(best):
        best = comp
edges = [e for e in edges if e[0] in best]

# Split long roads so junctions are no more than MAX_PIPE apart.
pipes = []  # (a, b, vertices, length, diam, name)
extra = 0
for a, b, pts, d, name in edges:
    line = LineString(pts)
    n = max(1, math.ceil(line.length / MAX_PIPE))
    cuts = [line.interpolate(i * line.length / n) for i in range(1, n)]
    keys = [a]
    for c in cuts:
        extra += 1
        k = ("x", extra)
        node_xy[k] = (c.x, c.y)
        keys.append(k)
    keys.append(b)
    dists = [0.0] + [line.project(c) for c in cuts] + [line.length]
    for i in range(n):
        s0, s1 = dists[i], dists[i + 1]
        verts = [p for p in pts if s0 + 1 < line.project(Point(p)) < s1 - 1]
        pipes.append((keys[i], keys[i + 1], verts, max(s1 - s0, 1.0), d, name))

nodes = sorted({k for p in pipes for k in p[:2]}, key=lambda k: (node_xy[k][1], node_xy[k][0]))
name_of = {k: f"J{i + 1}" for i, k in enumerate(nodes)}

# ---- elevations (USGS 3DEP) ---------------------------------------------
def elevations(xys):
    out = []
    for i in range(0, len(xys), 400):
        chunk = [list(TO_LL.transform(x, y)) for x, y in xys[i : i + 400]]
        q = urllib.parse.urlencode({
            "geometry": json.dumps({"points": chunk, "spatialReference": {"wkid": 4326}}),
            "geometryType": "esriGeometryMultipoint", "returnFirstValueOnly": "true", "f": "json",
        })
        r = urllib.request.urlopen(urllib.request.Request(
            "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples",
            data=q.encode(), headers={"Content-Type": "application/x-www-form-urlencoded"}), timeout=120)
        s = sorted(json.load(r)["samples"], key=lambda s: s["locationId"])
        out += [float(v["value"]) * 3.28084 for v in s]
    return out

elev = dict(zip(nodes, elevations([node_xy[k] for k in nodes])))

# ---- demands from buildings ----------------------------------------------
tree_pts = [Point(node_xy[k]) for k in nodes]
tree = STRtree(tree_pts)
demand = defaultdict(float)
nb = 0
for fn in sorted(glob.glob(f"{SRC}/l14_*.json")):
    for f in json.load(open(fn))["features"]:
        c = shape(f["geometry"]).centroid
        x, y = TO_FT.transform(c.x, c.y)
        area = f["properties"].get("Shape__Are") or 1500.0
        gpd = max(200.0, 0.15 * area)  # homes ~250-350 gpd; shops and offices by floor area
        demand[nodes[tree.nearest(Point(x, y))]] += gpd * GPD_TO_CFS
        nb += 1

# ---- two pressure zones --------------------------------------------------
# Ground falls ~240 ft across the area. Most streets (below ZONE_FT) are the
# main zone, fed by the elevated tank. The few hilltop streets above it get a
# booster pump each; other pipes across the zone line are closed boundary valves.
ZONE_FT = 440.0
high = {k for k in nodes if elev[k] >= ZONE_FT}
hi_adj = defaultdict(set)
for k1, k2, *_ in pipes:
    if k1 in high and k2 in high:
        hi_adj[k1].add(k2)
        hi_adj[k2].add(k1)
comp_of = {}
for k in sorted(high, key=str):
    if k in comp_of:
        continue
    stack = [k]
    while stack:
        q = stack.pop()
        if q in comp_of:
            continue
        comp_of[q] = k
        stack.extend(hi_adj[q])
# A hilltop of one or two junctions stays in the main zone (low pressure there is
# something to find in the results, as in real systems).
sizes = defaultdict(int)
for k in comp_of:
    sizes[comp_of[k]] += 1
high = {k for k in high if sizes[comp_of[k]] >= 3}
crossings = defaultdict(list)
for i, (k1, k2, *_rest) in enumerate(pipes):
    if (k1 in high) != (k2 in high):
        crossings[comp_of[k1 if k1 in high else k2]].append(i)
booster, closed = {}, set()
for comp, idx in crossings.items():
    idx.sort(key=lambda i: (-pipes[i][4], pipes[i][3]))
    booster[idx[0]] = comp
    closed.update(idx[1:])

# Low zone: streets below LOW_FT get a PRV holding LOW_HGL, so the bottom of town
# isn't at 130 psi. Small low pockets (1-2 junctions) stay on the main zone.
LOW_FT, LOW_HGL = 315.0, 480.0
low = {k for k in nodes if elev[k] < LOW_FT and k not in high}
def low_zone_plan(low):
    lo_adj = defaultdict(set)
    for k1, k2, *_ in pipes:
        if k1 in low and k2 in low:
            lo_adj[k1].add(k2)
            lo_adj[k2].add(k1)
    lcomp = {}
    for k in sorted(low, key=str):
        if k in lcomp:
            continue
        stack = [k]
        while stack:
            q = stack.pop()
            if q in lcomp:
                continue
            lcomp[q] = k
            stack.extend(lo_adj[q])
    lcross = defaultdict(list)
    for i, (k1, k2, *_rest) in enumerate(pipes):
        if (k1 in low) != (k2 in low) and not (k1 in high or k2 in high):
            lcross[lcomp[k1 if k1 in low else k2]].append(i)
    prv, shut = {}, set()
    for comp, idx in lcross.items():
        idx.sort(key=lambda i: (-pipes[i][4], pipes[i][3]))
        prv[idx[0]] = comp
        shut.update(idx[1:])
    return lcomp, prv, shut

lcomp, _, _ = low_zone_plan(low)
lsize = defaultdict(int)
for k in lcomp:
    lsize[lcomp[k]] += 1
low = {k for k in low if lsize[lcomp[k]] >= 3}
# Main-zone streets that would only be reachable through the low zone join it.
while True:
    lcomp, prv, shut = low_zone_plan(low)
    m_adj = defaultdict(set)
    for i, (k1, k2, *_r) in enumerate(pipes):
        if k1 not in low and k2 not in low and i not in shut:
            m_adj[k1].add(k2)
            m_adj[k2].add(k1)
    src = min((k for k in nodes if k not in high and k not in low), key=lambda k: elev[k])
    reach, stack = set(), [src]
    while stack:
        q = stack.pop()
        if q in reach:
            continue
        reach.add(q)
        stack.extend(m_adj[q])
    cut = {k for k in nodes if k not in high and k not in low and k not in reach}
    if not cut:
        break
    low |= cut
closed.update(shut)
main = [k for k in nodes if k not in high and k not in low]

# ---- source, pump and tank ----------------------------------------------
lo = min(main, key=lambda k: elev[k])  # supply pump station at the low end of town
hi = max(main, key=lambda k: elev[k])  # elevated tank on the main zone's highest street
avg_q = sum(demand.values())
gmax = max(elev[k] for k in main)
tank_bottom = 520.0  # elevated tank: ~50 psi at the main zone's highest street
lx, ly = node_xy[lo]
hx, hy = node_xy[hi]
res_xy = (lx - 250, ly - 250)
pump_xy = (lx - 120, ly - 120)
tank_xy = (hx + 150, hy + 150)
design_q = 2.0 * avg_q  # pump keeps up with peak hour and refills the tank overnight
design_h = (tank_bottom + 20) - elev[lo] + 15

L = []
a = L.append
a("[TITLE]")
a("Exton, PA example water network (Saturday-SWMM)")
a(";Pipes follow Chester County road centerlines (PASDA); elevations from USGS 3DEP lidar;")
a(f";demands from {nb} building footprints. Sizes, source, pumps, PRVs and tank are invented for teaching.")
a("")
a("[JUNCTIONS]")
a(";ID              Elev        Demand      Pattern")
for k in nodes:
    a(f"{name_of[k]:<16} {elev[k]:<11.2f} {demand[k]:<11.6f} DIURNAL")
a("")
a("[RESERVOIRS]")
a(";ID              Head        Pattern")
a(f"{'CLEARWELL':<16} {elev[lo] - 5:<11.2f}")
a("")
a("[TANKS]")
a(";ID              Elevation   InitLevel   MinLevel    MaxLevel    Diameter    MinVol      VolCurve    Overflow")
a(f"{'EXTON_TANK':<16} {tank_bottom:<11.2f} 22          2           35          60          0           *           No")
a("")
a("[PIPES]")
a(";ID              Node1            Node2            Length      Diameter    Roughness   MinorLoss   Status")
pid = 0
boosters = []
valves = []
for i, (k1, k2, verts, length, d, name) in enumerate(pipes):
    pid += 1
    if i in booster:
        hk, mk = (k1, k2) if k1 in high else (k2, k1)
        n = len(boosters) + 1
        comp = [k for k in high if comp_of[k] == booster[i]]
        q = max(0.05, 2.5 * sum(demand[k] for k in comp))
        h = max(elev[k] for k in comp) + 100 - (tank_bottom + 20) + 10
        boosters.append((f"BOOST{n}", f"BP{n}_IN", f"BP{n}_OUT", hk, mk, q, h, len(comp)))
        a(f"{'P' + str(pid):<16} {name_of[mk]:<16} {f'BP{n}_IN':<16} {length:<11.1f} {d:<11} 120         0           Open        ;{name}")
        a(f"{'P' + str(pid) + 'B':<16} {f'BP{n}_OUT':<16} {name_of[hk]:<16} {20:<11} {d:<11} 120         0           Open")
        continue
    if i in prv:
        lk, mk = (k1, k2) if k1 in low else (k2, k1)
        n = len(valves) + 1
        valves.append((f"PRV{n}", f"PRV{n}_IN", lk, mk, d, (LOW_HGL - elev[lk]) / 2.31))
        a(f"{'P' + str(pid):<16} {name_of[mk]:<16} {f'PRV{n}_IN':<16} {length:<11.1f} {d:<11} 120         0           Open        ;{name}")
        continue
    status = "Closed" if i in closed else "Open"
    note = f";{name}" + ("  (zone boundary valve)" if i in closed else "")
    a(f"{'P' + str(pid):<16} {name_of[k1]:<16} {name_of[k2]:<16} {length:<11.1f} {d:<11} 120         0           {status:<11} {note}")
a(f"{'P_SUPPLY':<16} {'PS_OUT':<16} {name_of[lo]:<16} {250:<11} 20          130         0           Open")
a(f"{'P_SUCTION':<16} {'CLEARWELL':<16} {'PS_IN':<16} {50:<11} 16          130         0           Open")
a(f"{'P_TANK':<16} {name_of[hi]:<16} {'EXTON_TANK':<16} {200:<11} 12          130         0           Open")
a("")
# Pump station nodes are junctions too.
jx = L.index("[RESERVOIRS]") - 1
L.insert(jx, f"{'PS_OUT':<16} {elev[lo] - 15:<11.2f} 0")
L.insert(jx, f"{'PS_IN':<16} {elev[lo] - 15:<11.2f} 0")  # pumps sit below the clearwell level
a("[VALVES]")
a(";ID              Node1            Node2            Diameter    Type  Setting     MinorLoss")
for vid, nin, lk, mk, d, setting in valves:
    a(f"{vid:<16} {nin:<16} {name_of[lk]:<16} {d:<11} PRV   {setting:<11.1f} 0")
a("")
for vid, nin, lk, mk, d, setting in valves:
    L.insert(L.index("[RESERVOIRS]") - 1, f"{nin:<16} {elev[lk]:<11.2f} 0")
# Booster station nodes, next to the high-zone end.
for bid, nin, nout, hk, mk, q, h, nc in boosters:
    for nn in (nin, nout):
        L.insert(L.index("[RESERVOIRS]") - 1, f"{nn:<16} {elev[hk]:<11.2f} 0")
a("[PUMPS]")
a(";ID              Node1            Node2            Parameters")
a(f"{'PUMP1':<16} {'PS_IN':<16} {'PS_OUT':<16} HEAD PUMPCURVE")
for bid, nin, nout, hk, mk, q, h, nc in boosters:
    a(f"{bid:<16} {nin:<16} {nout:<16} HEAD {bid}_CURVE")
a("")
a("[CURVES]")
a(";PUMP: design point (cfs, ft) for the Exton booster pump")
a(f"PUMPCURVE        {design_q:.4f}      {design_h:.1f}")
for bid, nin, nout, hk, mk, q, h, nc in boosters:
    a(f";PUMP: hilltop booster for {nc} junctions above {ZONE_FT:.0f} ft")
    a(f"{bid + '_CURVE':<16} {q:.4f}      {h:.1f}")
a("")
a("[PATTERNS]")
a(";Typical residential day, hour 0 = midnight")
diurnal = [0.55, 0.50, 0.48, 0.48, 0.55, 0.80, 1.20, 1.45, 1.40, 1.20, 1.10, 1.05,
           1.00, 0.95, 0.95, 1.00, 1.10, 1.30, 1.45, 1.40, 1.20, 1.00, 0.80, 0.65]
s = sum(diurnal) / 24
a("DIURNAL          " + "  ".join(f"{v / s:.3f}" for v in diurnal))
a("")
a("[CONTROLS]")
a("LINK PUMP1 OPEN IF NODE EXTON_TANK BELOW 12")
a("LINK PUMP1 CLOSED IF NODE EXTON_TANK ABOVE 32")
a("")
a("[QUALITY]")
a("CLEARWELL        1.2")
a("EXTON_TANK       0.8")
for k in nodes:
    a(f"{name_of[k]:<16} 0.5")
a("")
a("[REACTIONS]")
a("Order Bulk       1")
a("Order Wall       1")
a("Global Bulk      -0.3")
a("Global Wall      0")
a("")
a("[TIMES]")
a("Duration           72:00")
a("Hydraulic Timestep 1:00")
a("Quality Timestep   0:05")
a("Pattern Timestep   1:00")
a("Report Timestep    1:00")
a("Report Start       0:00")
a("Start ClockTime    12 am")
a("")
a("[REPORT]")
a("Status           Yes")
a("Summary          No")
a("")
a("[OPTIONS]")
a("Units            CFS")
a("Headloss         H-W")
a("Specific Gravity 1.0")
a("Viscosity        1.0")
a("Trials           40")
a("Accuracy         0.001")
a("Unbalanced       Continue 10")
a("Pattern          DIURNAL")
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
    a(f"{name_of[k]:<16} {ll(node_xy[k])}")
a(f"{'CLEARWELL':<16} {ll(res_xy)}")
a(f"{'PS_IN':<16} {ll(((res_xy[0] + pump_xy[0]) / 2, (res_xy[1] + pump_xy[1]) / 2))}")
a(f"{'PS_OUT':<16} {ll(pump_xy)}")
a(f"{'EXTON_TANK':<16} {ll(tank_xy)}")
for vid, nin, lk, mk, d, setting in valves:
    (x1, y1), (x2, y2) = node_xy[lk], node_xy[mk]
    a(f"{nin:<16} {ll((x1 + (x2 - x1) * 0.1, y1 + (y2 - y1) * 0.1))}")
for bid, nin, nout, hk, mk, q, h, nc in boosters:
    (x1, y1), (x2, y2) = node_xy[hk], node_xy[mk]
    a(f"{nin:<16} {ll((x1 + (x2 - x1) * 0.12, y1 + (y2 - y1) * 0.12))}")
    a(f"{nout:<16} {ll((x1 + (x2 - x1) * 0.06, y1 + (y2 - y1) * 0.06))}")
a("")
a("[VERTICES]")
a(";Link             X-Coord          Y-Coord")
pid = 0
for k1, k2, verts, *_ in pipes:
    pid += 1
    for v in verts:
        a(f"{'P' + str(pid):<16} {ll(v)}")
a("")
a("[END]")
open(OUT, "w", newline="\r\n").write("\n".join(L) + "\n")
print(f"{len(valves)} PRVs ({len(low)} low-zone junctions), {len(boosters)} boosters, {len(closed)} closed boundary pipes, {len(high)} high-zone junctions")
print(f"{len(nodes)} junctions, {len(pipes)} pipes, {nb} buildings, avg demand {avg_q:.3f} cfs,"
      f" ground {min(elev.values()):.0f}-{gmax:.0f} ft, pump {design_q:.3f} cfs @ {design_h:.0f} ft")
