"""Build the downtown Exton stormwater example from public GIS data.

    python scripts/build_exton_example.py            # build from cached source data
    python scripts/build_exton_example.py --fetch    # download the source data again

Downtown Exton (West Whiteland Township, Chester County, PA) drains to Valley
Creek, which runs under the crossroads of Lincoln Highway (Business US 30) and
Pottstown Pike (PA 100) and floods there in heavy storms. This model is built
the way the app's own GIS tools would build it:

* Storm sewers: West Whiteland Township's MS4 inventory, as published by
  Chester County (countyStormInfrastructure: inlets, manholes, pipes,
  outfalls and detention basins). Pipe routes, structures and outfall pipe
  diameters are real; connectivity is snapped from the geometry, and flow
  direction runs to each system's outfall.
* Terrain: USGS 3DEP lidar DEM. Ground at every structure, creek inverts and
  cross-sections cut across the valley, basin stage-storage from the lidar
  surface, and each inlet's drainage area traced over the terrain (priority
  flood and D8 flow directions, the same engine as the app's delineation
  tool) with the NHD streams burned in.
* Streams: Valley Creek and its tributaries (USGS NHD), including Lionville
  Run, as open channels with irregular cross-sections, and a box culvert with
  a road-overtopping weir wherever a road crosses (Chester County road
  centrelines).
* The rest of the 9-square-mile Valley Creek watershed above downtown is
  traced on the DEM and lumped into upstream subcatchments that enter the
  creek where it comes into the detailed area.
* Imperviousness from NLCD 2021 and infiltration from NRCS SSURGO soils,
  applied with the app's own Site data tools (MRLC and USDA services).
* Rainfall: NOAA Atlas 14 at the crossroads, 10-year 24-hour (4.76 in), NRCS
  Type II, with the 2- and 100-year 24-hour storms and the 100-year 1-hour
  cloudburst in the storm library.

ASSUMED: pipe sizes other than outfall pipes (rational method, 10-year
Atlas 14 intensity, never larger than the recorded outfall pipe), all
inverts (minimum cover and slope from the lidar ground), culvert sizes,
detention outlet structures and baseflow. It demonstrates the app; it is not
the township's design model.

Outputs: examples/Exton_Stormwater (app) and frontend/public/examples/exton
(browser viewer).
"""

from __future__ import annotations

import json
import math
import re
import shutil
import sys
import threading
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.features import rasterize, shapes
from rasterio.transform import from_origin
from shapely import transform as shp_transform
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box, mapping, shape
from shapely.ops import substring, unary_union
from shapely.strtree import STRtree

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.services.flow_accum_service import _D8_DC, _D8_DR, _priority_flood_with_flow  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "examples" / "Exton_Stormwater"
SRC = OUT / "source"
VIEWER = REPO / "frontend" / "public" / "examples" / "exton"
NAME = "Exton_Stormwater"
FETCH = "--fetch" in sys.argv
UA = {"User-Agent": "Saturday-SWMM (https://saturday-swmm.com)"}

TO_FT = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True)
TO_LL = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True)

#: The detailed area: downtown, the mall, the crossroads and the Lionville Run confluence.
ZONE_LL = (-75.645, 40.020, -75.605, 40.045)
#: Where the model ends: Valley Creek below the Lionville Run confluence, about 5,500 ft below the crossroads.
OUTLET_LL = (-75.6408, 40.0242)
#: The whole watershed is traced on this coarser grid.
WATERSHED_LL = (-75.70, 39.995, -75.54, 40.10)

CS = "https://services.arcgis.com/G4S1dGvn7PIgYd6Y/arcgis/rest/services/countyStormInfrastructure/FeatureServer"
PASDA = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer"
NHD = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/6"
DEM_URL = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
FETCH_LL = (-75.6600, 40.0100, -75.5950, 40.0500)

#: NOAA Atlas 14 (vol. 2) at 40.0282 N 75.6282 W, inches. Duration (min) → depth.
ATLAS14_10YR = {5: 0.536, 10: 0.858, 15: 1.08, 30: 1.57, 60: 2.05, 120: 2.48, 180: 2.70, 360: 3.33, 720: 4.09, 1440: 4.76}
STORM_DEPTHS = {2: 3.25, 10: 4.76, 100: 7.46}
CLOUDBURST_100YR_1HR = 2.83

PIPE_SIZES = [12, 15, 18, 21, 24, 27, 30, 36, 42, 48, 54, 60, 66, 72, 84, 96]
MATERIAL_N = {"CMP": 0.024, "HDPE": 0.012, "PVC": 0.011, "CP": 0.013, "RCP": 0.013, "TCP": 0.014}
SNAP_FT = 10.0
INLET_CAPTURE_FT = 15.0
MIN_SLOPE = 0.005
COVER_FT = 2.0


# ---------------------------------------------------------------- data access
def _get(url: str, params: dict | None = None, timeout: int = 300) -> bytes:
    full = url + ("?" + urllib.parse.urlencode(params) if params else "")
    import time

    for attempt in range(5):
        try:
            req = urllib.request.Request(full, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception:  # noqa: BLE001 — public services hiccup; retry with backoff
            if attempt == 4:
                raise
            time.sleep(5 * (attempt + 1))
    raise RuntimeError("unreachable")


def arcgis_query(layer_url: str, env=FETCH_LL, fields: str = "*") -> dict:
    feats, off = [], 0
    while True:
        p = {
            "where": "1=1", "geometry": ",".join(map(str, env)), "geometryType": "esriGeometryEnvelope", "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects", "outFields": fields, "outSR": "4326", "f": "geojson",
            "resultOffset": str(off), "resultRecordCount": "1000",
        }
        d = json.loads(_get(layer_url + "/query", p))
        fs = d.get("features", [])
        feats += fs
        more = d.get("exceededTransferLimit") or d.get("properties", {}).get("exceededTransferLimit")
        if not fs or (len(fs) < 1000 and not more):
            break
        off += len(fs)
    return {"type": "FeatureCollection", "features": feats}


def fetch_sources() -> None:
    SRC.mkdir(parents=True, exist_ok=True)
    jobs = {
        "storm_discharge_points": (CS + "/0", "*"), "storm_inlets": (CS + "/1", "*"), "storm_manholes": (CS + "/2", "*"),
        "storm_gravity_mains": (CS + "/3", "*"), "storm_detention": (CS + "/4", "*"),
        "roads": (PASDA + "/13", "ROAD_NAME,ROAD_THORO,ROAD_CLASS"), "buildings": (PASDA + "/14", "OBJECTID"),
        "nhd_flowlines": (NHD, "gnis_name,ftype,lengthkm"),
    }
    for name, (url, fields) in jobs.items():
        p = SRC / f"{name}.geojson"
        if p.exists() and not FETCH:
            continue
        fc = arcgis_query(url, fields=fields)
        p.write_text(json.dumps(fc))
        print(f"  {name}: {len(fc['features'])}")
    for tag, ll, res in (("5ft", zone_ll_padded(), 5.0), ("25ft", WATERSHED_LL, 25.0)):
        p = SRC / f"usgs_3dep_{tag}.tif"
        if not p.exists() or FETCH:
            fetch_dem(p, ll, res)
            print(f"  3DEP {tag}")


def zone_ll_padded(pad_deg: float = 0.004):
    x0, y0, x1, y1 = ZONE_LL
    return (x0 - pad_deg, y0 - pad_deg, x1 + pad_deg, y1 + pad_deg)


def fetch_dem(path: Path, ll, res: float) -> None:
    """3DEP in PA South (ft), elevations converted to ft, fetched in tiles."""
    xs, ys = zip(*[TO_FT.transform(x, y) for x, y in ((ll[0], ll[1]), (ll[2], ll[3]), (ll[0], ll[3]), (ll[2], ll[1]))])
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    w, h = math.ceil((x1 - x0) / res), math.ceil((y1 - y0) / res)
    out = np.full((h, w), -9999.0, dtype="float32")
    tile = 1200
    for r0 in range(0, h, tile):
        for c0 in range(0, w, tile):
            tw, th = min(tile, w - c0), min(tile, h - r0)
            bx0, by1 = x0 + c0 * res, y1 - r0 * res
            q = {
                "bbox": f"{bx0},{by1 - th * res},{bx0 + tw * res},{by1}", "bboxSR": 2272, "imageSR": 2272, "size": f"{tw},{th}",
                "format": "tiff", "pixelType": "F32", "noData": "-9999", "interpolation": "RSP_BilinearInterpolation", "f": "image",
            }
            raw = _get(DEM_URL, q)
            tmp = path.with_suffix(".part.tif")
            tmp.write_bytes(raw)
            with rasterio.open(tmp) as s:
                out[r0:r0 + th, c0:c0 + tw] = s.read(1)
            tmp.unlink()
    out = np.where(out <= -9998, -9999, out / 0.3048).astype("float32")
    prof = {"driver": "GTiff", "width": w, "height": h, "count": 1, "dtype": "float32", "crs": "EPSG:2272",
            "transform": from_origin(x0, y1, res, res), "nodata": -9999, "compress": "deflate"}
    with rasterio.open(path, "w", **prof) as dst:
        dst.write(out, 1)


def load_fc(name: str) -> list[dict]:
    return json.loads((SRC / f"{name}.geojson").read_text())["features"]


def to_ft(g):
    return shp_transform(g, lambda c: np.column_stack(TO_FT.transform(c[:, 0], c[:, 1])))


# ---------------------------------------------------------------- flow grids
class Grid:
    """A DEM with D8 flow (NHD streams burned in) and helpers."""

    def __init__(self, path: Path, burn_lines: list[LineString]):
        with rasterio.open(path) as s:
            self.raw = s.read(1).astype(float)
            self.T = s.transform
        self.raw[self.raw < -1000] = np.nan
        self.h, self.w = self.raw.shape
        self.res = self.T.a
        burn = rasterize([(g, 1) for g in burn_lines], out_shape=self.raw.shape, transform=self.T, all_touched=True).astype(bool) if burn_lines else np.zeros_like(self.raw, bool)
        dem = self.raw.copy()
        dem[burn] -= 120.0  # deep enough to cut through bridges and road fills left in the DEM
        filled, fdir = _priority_flood_with_flow(dem, threading.Event())
        n = self.h * self.w
        rows = np.repeat(np.arange(self.h), self.w)
        cols = np.tile(np.arange(self.w), self.h)
        f = fdir.ravel()
        rec = np.full(n, -1, dtype=np.int64)
        for d in range(8):
            m = f == d
            nr, nc = rows[m] + _D8_DR[d], cols[m] + _D8_DC[d]
            ok = (nr >= 0) & (nr < self.h) & (nc >= 0) & (nc < self.w)
            idx = np.where(m)[0][ok]
            rec[idx] = nr[ok] * self.w + nc[ok]
        self.rec = rec
        indeg = np.bincount(rec[rec >= 0], minlength=n)
        stack = list(np.where(indeg == 0)[0])
        acc = np.ones(n)
        order = []
        while stack:
            i = stack.pop()
            order.append(i)
            r = rec[i]
            if r >= 0:
                acc[r] += acc[i]
                indeg[r] -= 1
                if indeg[r] == 0:
                    stack.append(r)
        self.order = np.array(order, dtype=np.int64)  # upstream → downstream
        self.acc = acc  # cells
        self.burn = burn

    def cell(self, x: float, y: float) -> int:
        c = int((x - self.T.c) / self.res)
        r = int((self.T.f - y) / self.res)
        if not (0 <= r < self.h and 0 <= c < self.w):
            return -1
        return r * self.w + c

    def xy(self, i: int) -> tuple[float, float]:
        r, c = divmod(int(i), self.w)
        return self.T.c + (c + 0.5) * self.res, self.T.f - (r + 0.5) * self.res

    def snap(self, x: float, y: float, radius_ft: float) -> int:
        k = max(1, int(radius_ft / self.res))
        r0 = int((self.T.f - y) / self.res)
        c0 = int((x - self.T.c) / self.res)
        A = self.acc.reshape(self.h, self.w)[max(0, r0 - k):r0 + k + 1, max(0, c0 - k):c0 + k + 1]
        rr, cc = np.unravel_index(A.argmax(), A.shape)
        return (max(0, r0 - k) + rr) * self.w + max(0, c0 - k) + cc

    def ground(self, x: float, y: float) -> float:
        fx = (x - self.T.c) / self.res - 0.5
        fy = (self.T.f - y) / self.res - 0.5
        c, r = int(math.floor(fx)), int(math.floor(fy))
        c = min(max(c, 0), self.w - 2)
        r = min(max(r, 0), self.h - 2)
        tx, ty = min(max(fx - c, 0), 1), min(max(fy - r, 0), 1)
        a = self.raw[r:r + 2, c:c + 2]
        if np.isnan(a).any():
            v = a[~np.isnan(a)]
            return float(v.mean()) if v.size else float("nan")
        return float((a[0, 0] * (1 - tx) + a[0, 1] * tx) * (1 - ty) + (a[1, 0] * (1 - tx) + a[1, 1] * tx) * ty)

    def min_near(self, x: float, y: float, radius_ft: float) -> float:
        k = max(1, int(radius_ft / self.res))
        r0 = int((self.T.f - y) / self.res)
        c0 = int((x - self.T.c) / self.res)
        a = self.raw[max(0, r0 - k):r0 + k + 1, max(0, c0 - k):c0 + k + 1]
        return float(np.nanmin(a))

    def upstream_mask(self, outlet: int) -> np.ndarray:
        lab = np.zeros(self.h * self.w, bool)
        lab[outlet] = True
        rec = self.rec
        for i in self.order[::-1]:
            r = rec[i]
            if r >= 0 and lab[r]:
                lab[i] = True
        return lab

    def step(self, i: int, j: int) -> float:
        return self.res * (1.0 if abs(int(j) - int(i)) in (1, self.w) else math.sqrt(2.0))


# ---------------------------------------------------------------- model state
nodes: dict[str, dict] = {}  # id → {x, y, ground, kind, inv, maxd, ...}
links: list[dict] = []  # {id, kind, from, to, ...}
subcatchments: dict[str, dict] = {}
transects: dict[str, dict] = {}
curves: dict[str, tuple[str, list[tuple[float, float]]]] = {}
descriptions: dict[str, str] = {}


def safe_id(s: str) -> str:
    s = re.sub(r"[^A-Za-z0-9_.\-]+", "_", s.strip()).strip("_")
    return s or "X"


def unique(base: str, used) -> str:
    if base not in used:
        return base
    k = 2
    while f"{base}_{k}" in used:
        k += 1
    return f"{base}_{k}"


def full_flow_cfs(d_in: float, slope: float, n: float = 0.013) -> float:
    d = d_in / 12.0
    a = math.pi * d * d / 4
    r = d / 4
    return 1.486 / n * a * r ** (2 / 3) * math.sqrt(max(slope, 1e-5))


def intensity_10yr(tc_min: float) -> float:
    """in/hr from the Atlas 14 10-year depth-duration curve (log-log interpolation)."""
    ks = sorted(ATLAS14_10YR)
    t = min(max(tc_min, ks[0]), ks[-1])
    for a, b in zip(ks, ks[1:]):
        if a <= t <= b:
            da, db = ATLAS14_10YR[a], ATLAS14_10YR[b]
            d = math.exp(math.log(da) + (math.log(db) - math.log(da)) * (math.log(t) - math.log(a)) / (math.log(b) - math.log(a)))
            return d / (t / 60.0)
    return ATLAS14_10YR[ks[0]] / (ks[0] / 60)


# ---------------------------------------------------------------- the build
def build() -> None:
    zone_ft = to_ft(box(*ZONE_LL))
    nhd_all = []
    for f in load_fc("nhd_flowlines"):
        g = to_ft(shape(f["geometry"]))
        for part in getattr(g, "geoms", [g]):
            nhd_all.append((part, f["properties"].get("gnis_name")))
    print("tracing the watershed on the 25 ft grid …")
    G25 = Grid(SRC / "usgs_3dep_25ft.tif", [g for g, _ in nhd_all])
    print("tracing downtown on the 5 ft grid …")
    zone_lines = [g for g, _ in nhd_all if g.intersects(zone_ft.buffer(2000))]
    G5 = Grid(SRC / "usgs_3dep_5ft.tif", zone_lines)
    _G5_CACHE["g"] = G5

    ox, oy = TO_FT.transform(*OUTLET_LL)
    vc = unary_union([g for g, nm in nhd_all if nm == "Valley Creek"])
    op = vc.interpolate(vc.project(Point(ox, oy)))
    ox, oy = op.x, op.y
    out5 = G5.snap(ox, oy, 15)
    out25 = G25.snap(ox, oy, 150)
    ws5 = G5.upstream_mask(out5)
    ws25 = G25.upstream_mask(out25)
    zone5 = np.zeros(G5.h * G5.w, bool)
    zone5[rasterize([(zone_ft, 1)], out_shape=(G5.h, G5.w), transform=G5.T).ravel().astype(bool)] = True
    ws5 &= zone5
    print(f"  watershed {ws25.sum() * G25.res ** 2 / 43560:,.0f} ac; detailed area {ws5.sum() * G5.res ** 2 / 43560:,.0f} ac")

    # ------------------------------------------------------------ creeks
    outlet_pt = Point(*G5.xy(out5))
    creek_lines = []
    for g, name in nhd_all:
        gz = g.intersection(zone_ft)
        for part in getattr(gz, "geoms", [gz]):
            if part.geom_type != "LineString" or part.length < 30:
                continue
            mid = part.interpolate(0.5, normalized=True)
            i = G5.cell(mid.x, mid.y)
            if i < 0 or not ws5[i]:
                # the segment the outlet sits on: keep the part above it
                if part.distance(outlet_pt) < 80:
                    s = part.project(outlet_pt)
                    if s > 30:
                        creek_lines.append((substring(part, 0, s), name))
                continue
            if part.distance(outlet_pt) < 80 and part.project(outlet_pt) < part.length - 30:
                s = part.project(outlet_pt)
                if s > 30:
                    creek_lines.append((substring(part, 0, s), name))
                continue
            creek_lines.append((part, name))
    build_creeks(creek_lines, G5, G25, outlet_pt)

    # ------------------------------------------------------------ storm sewers
    build_storm(G5, ws5, zone_ft)

    # ------------------------------------------------------------ subcatchments
    build_subcatchments(G5, G25, ws5, ws25, zone_ft)


# ---------------------------------------------------------------- creeks
def build_creeks(lines, G5: Grid, G25: Grid, outlet_pt: Point) -> None:
    key = lambda p: (round(p[0] / 2) * 2, round(p[1] / 2) * 2)  # noqa: E731
    segs = []
    for g, name in lines:
        c = list(g.coords)
        segs.append({"line": LineString(c), "name": name, "a": key(c[0]), "b": key(c[-1])})
    # Close tiny gaps between NHD segments (zone clipping, vertex rounding).
    ends = [s["a"] for s in segs] + [s["b"] for s in segs]
    for s in segs:
        for k in ("a", "b"):
            best = min(ends, key=lambda e: (e[0] - s[k][0]) ** 2 + (e[1] - s[k][1]) ** 2 if e != s[k] else 1e18)
            if (best[0] - s[k][0]) ** 2 + (best[1] - s[k][1]) ** 2 < 25 ** 2:
                s[k] = min(best, s[k])
    down = defaultdict(list)
    up = defaultdict(list)
    for i, s in enumerate(segs):
        down[s["a"]].append(i)
        up[s["b"]].append(i)

    def acc_at(p) -> float:
        i = G25.snap(p[0], p[1], 60)
        return G25.acc[i] * G25.res ** 2 / 43560.0

    # Merge chains of segments between confluences into reaches.
    points = set(down) | set(up)
    junction = {p for p in points if len(up[p]) != 1 or len(down[p]) != 1}
    reaches = []
    used = set()
    for i, s in enumerate(segs):
        if i in used or s["a"] not in junction:
            continue
        chain = [i]
        used.add(i)
        p = s["b"]
        while p not in junction and down[p]:
            j = down[p][0]
            if j in used:
                break
            chain.append(j)
            used.add(j)
            p = segs[j]["b"]
        coords = []
        for j in chain:
            c = list(segs[j]["line"].coords)
            coords += c if not coords else c[1:]
        names = [segs[j]["name"] for j in chain if segs[j]["name"]]
        reaches.append({"line": LineString(coords), "a": segs[chain[0]]["a"], "b": p, "name": names[0] if names else None})
    for r in reaches:
        r["acc"] = acc_at(r["line"].coords[-1])
    # Names: Valley Creek (NHD), Lionville Run (the big northern tributary), others numbered.
    by_end = defaultdict(list)
    for k, r in enumerate(reaches):
        by_end[r["b"]].append(k)
    label = {}
    for k, r in enumerate(reaches):
        if r["name"] == "Valley Creek":
            label[k] = "VC"
    trib_no = 0
    # Walk up from each confluence on the main stem: the biggest unnamed branch is Lionville Run.
    order = sorted(range(len(reaches)), key=lambda k: -reaches[k]["acc"])
    lionville = None
    for k in order:
        if k in label:
            continue
        r = reaches[k]
        if r["acc"] > 800 and lionville is None:
            lionville = k
    def spread(k, tag):
        stack = [k]
        while stack:
            q = stack.pop()
            if q in label:
                continue
            label[q] = tag
            ups = [u for u in by_end[reaches[q]["a"]] if u not in label]
            if ups:
                stack.append(max(ups, key=lambda u: reaches[u]["acc"]))
    if lionville is not None:
        spread(lionville, "LR")
    for k in order:
        if k not in label:
            trib_no += 1
            spread(k, f"T{trib_no}")
    for k, r in enumerate(reaches):
        r["tag"] = label[k]

    # Road crossings → culverts with an overtopping weir.
    roads = []
    for f in load_fc("roads"):
        g = to_ft(shape(f["geometry"]))
        nm = " ".join(x for x in (f["properties"].get("ROAD_NAME"), f["properties"].get("ROAD_THORO")) if x)
        for part in getattr(g, "geoms", [g]):
            roads.append((part, nm or "Road", f["properties"].get("ROAD_CLASS") or ""))
    road_tree = STRtree([g for g, _, _ in roads])

    # Creek nodes along every reach.
    pnode: dict[tuple, str] = {}
    seq = defaultdict(int)

    def new_node(tag: str, x: float, y: float, kind="creek") -> str:
        seq[tag] += 1
        nid = f"{tag}-{seq[tag]:03d}"
        nodes[nid] = {"x": x, "y": y, "ground": G5.ground(x, y), "kind": kind, "bed": G5.min_near(x, y, 12), "creek": tag, "drain_ac": acc_at((x, y))}
        return nid

    # Process reaches upstream → downstream so numbering runs downstream.
    reaches.sort(key=lambda r: r["acc"])
    tag_order = sorted(reaches, key=lambda r: (r["tag"] != "VC", r["tag"] != "LR", r["tag"], r["acc"]))
    for r in tag_order:
        line = r["line"]
        L = line.length
        if r["a"] not in pnode:
            pnode[r["a"]] = new_node(r["tag"], *line.coords[0])
        # crossings
        hits = []
        for gi in road_tree.query(line):
            g, nm, cls = roads[gi]
            if cls in ("Ramp",):
                continue
            x = line.intersection(g)
            for p in getattr(x, "geoms", [x]):
                if p.geom_type == "Point":
                    hits.append((line.project(p), nm, g))
        hits.sort()
        clusters = []
        for s, nm, g in hits:
            if clusters and s - clusters[-1]["s1"] < 120:
                clusters[-1]["s1"] = s
                clusters[-1]["roads"].append((nm, g))
            else:
                clusters.append({"s0": s, "s1": s, "roads": [(nm, g)]})
        cuts = []  # (s_from, s_to, kind, info)
        pos = 0.0
        for c in clusters:
            a, b = max(pos, c["s0"] - 35), min(L, c["s1"] + 35)
            if a - pos > 1:
                cuts.append((pos, a, "channel", None))
            elif cuts:
                a = pos
            cuts.append((a, b, "culvert", c))
            pos = b
        if L - pos > 1:
            cuts.append((pos, L, "channel", None))
        # merge slivers
        merged = []
        for c in cuts:
            if merged and c[2] == "channel" and c[1] - c[0] < 40 and merged[-1][2] == "channel":
                merged[-1] = (merged[-1][0], c[1], "channel", None)
            elif merged and c[2] == "channel" and c[1] - c[0] < 40:
                merged[-1] = (merged[-1][0], c[1], merged[-1][2], merged[-1][3])
            else:
                merged.append(c)
        prev = pnode[r["a"]]
        for ci, (s0, s1, kind, info) in enumerate(merged):
            last = ci == len(merged) - 1
            if kind == "channel":
                n_sub = max(1, math.ceil((s1 - s0) / 400.0))
                for k in range(n_sub):
                    a = s0 + (s1 - s0) * k / n_sub
                    b = s0 + (s1 - s0) * (k + 1) / n_sub
                    if last and k == n_sub - 1:
                        if r["b"] not in pnode:
                            pnode[r["b"]] = new_node(r["tag"], *line.coords[-1])
                        nxt = pnode[r["b"]]
                    else:
                        p = line.interpolate(b)
                        nxt = new_node(r["tag"], p.x, p.y)
                    links.append({"kind": "channel", "from": prev, "to": nxt, "geom": substring(line, a, b), "creek": r["tag"]})
                    prev = nxt
            else:
                if last:
                    if r["b"] not in pnode:
                        pnode[r["b"]] = new_node(r["tag"], *line.coords[-1])
                    nxt = pnode[r["b"]]
                else:
                    p = line.interpolate(s1)
                    nxt = new_node(r["tag"], p.x, p.y)
                names = []
                for nm, _ in info["roads"]:
                    if nm not in names:
                        names.append(nm)
                links.append({"kind": "culvert", "from": prev, "to": nxt, "geom": substring(line, s0, s1), "creek": r["tag"], "roads": info["roads"], "road_names": names})
                prev = nxt
    # Outlet: the last node on Valley Creek downstream.
    outs = {l["from"] for l in links}
    sinks = [n for n, v in nodes.items() if v["kind"] == "creek" and n not in outs]
    sink = min(sinks, key=lambda n: Point(nodes[n]["x"], nodes[n]["y"]).distance(outlet_pt))
    for n in sinks:
        if n != sink:
            print(f"  warning: creek end {n} is not the outlet")
    nodes[sink]["kind"] = "outfall"
    nodes[sink]["outlet"] = True
    renumber_creeks(sink)
    creek_inverts()


def renumber_creeks(sink: str) -> None:
    """Number each creek's nodes from upstream to downstream (VC-001 at the top)."""
    down = defaultdict(list)
    for l in links:
        down[l["from"]].append(l)
    dist: dict[str, float] = {}

    def d(n: str) -> float:
        if n in dist:
            return dist[n]
        dist[n] = 0.0
        if down[n]:
            dist[n] = min(l["geom"].length + d(l["to"]) for l in down[n])
        return dist[n]

    sys.setrecursionlimit(10000)
    creek = [n for n, v in nodes.items() if v.get("creek")]
    for n in creek:
        d(n)
    ren = {}
    by_tag = defaultdict(list)
    for n in creek:
        by_tag[nodes[n]["creek"]].append(n)
    for tag, ns in by_tag.items():
        for k, n in enumerate(sorted(ns, key=lambda n: -dist[n])):
            ren[n] = f"{tag}-{k + 1:03d}"
    ren[sink] = "VC_OUTLET"
    new = {}
    for n, v in nodes.items():
        new[ren.get(n, n)] = v
    nodes.clear()
    nodes.update(new)
    for l in links:
        l["from"], l["to"] = ren.get(l["from"], l["from"]), ren.get(l["to"], l["to"])
    # channel links in the same order
    order = sorted([l for l in links if l["kind"] == "channel"], key=lambda l: (l["creek"], -dist.get(next(k for k, v in ren.items() if v == l["from"]), 0.0)))
    k = defaultdict(int)
    for l in order:
        k[l["creek"]] += 1
        l["id"] = f"{l['creek']}_R{k[l['creek']]:02d}"


def creek_inverts() -> None:
    """Bed from the lidar (water surface less a little depth), breached through road fills."""
    ups = defaultdict(list)
    for l in links:
        if l["kind"] in ("channel", "culvert"):
            ups[l["to"]].append(l)
    done: dict[str, float] = {}

    def inv(n: str) -> float:
        if n in done:
            return done[n]
        v = nodes[n]["bed"] - (1.0 if nodes[n]["creek"] in ("VC", "LR") else 0.5)
        for l in ups[n]:
            v = min(v, inv(l["from"]) - 0.0005 * max(l["geom"].length, 1.0))
        done[n] = v
        return v

    sys.setrecursionlimit(10000)
    for n, v in nodes.items():
        if v.get("creek"):
            v["inv"] = inv(n)


def cut_transect(G5: Grid, l: dict) -> None:
    """An irregular cross-section across the valley at the middle of a channel reach."""
    g = l["geom"]
    mid = g.interpolate(0.5, normalized=True)
    a = g.interpolate(max(0.0, g.project(mid) - 15))
    b = g.interpolate(min(g.length, g.project(mid) + 15))
    dx, dy = b.x - a.x, b.y - a.y
    m = math.hypot(dx, dy) or 1.0
    nx, ny = -dy / m, dx / m  # left of the flow direction
    half = {"VC": 200.0, "LR": 150.0}.get(l["creek"], 90.0)
    step = 5.0
    sta = np.arange(-half, half + 0.01, step)
    z = np.array([G5.ground(mid.x - nx * s, mid.y - ny * s) for s in sta])
    z = np.where(np.isnan(z), np.nanmax(z), z)
    # the channel is the low point near the centreline
    c = np.where(np.abs(sta) <= 30)[0]
    k = c[np.argmin(z[c])]
    zmin = z[k]
    wet = (z <= zmin + 0.3) & (np.abs(sta - sta[k]) <= 40)
    depth = 1.0 if l["creek"] in ("VC", "LR") else 0.6
    z = z.copy()
    z[wet] = zmin - depth
    lb = next((j for j in range(k, -1, -1) if z[j] > zmin + 2.5), 0)
    rb = next((j for j in range(k, len(z)) if z[j] > zmin + 2.5), len(z) - 1)
    if sta[rb] - sta[lb] < 8:
        lb, rb = max(0, k - 1), min(len(z) - 1, k + 1)
    zlow = float(z.min())
    # vertical-ish walls if an end is low, so the section holds big floods
    if z[0] < zlow + 8:
        z[0] = zlow + 8
    if z[-1] < zlow + 8:
        z[-1] = zlow + 8
    s0 = sta - sta[0]
    tid = f"XS_{l['id']}"
    nch = 0.040 if l["creek"] in ("VC", "LR") else 0.045
    transects[tid] = {"n": (0.080, 0.080, nch), "sta": s0.tolist(), "z": (z - zlow).tolist(), "lb": float(s0[lb]), "rb": float(s0[rb]), "zmax": float(z.max() - zlow)}
    l["transect"] = tid
    l["max_depth"] = float(min(z[0], z[-1]) - zlow)


# ---------------------------------------------------------------- storm sewers
def build_storm(G5: Grid, ws5: np.ndarray, zone_ft) -> None:
    creek_ids = [n for n, v in nodes.items() if v.get("creek")]
    creek_tree = STRtree([Point(nodes[n]["x"], nodes[n]["y"]) for n in creek_ids])
    # creek capture raster (used to trace outfalls to the creek)
    cap = np.zeros(G5.h * G5.w, dtype=np.int64)
    creek_index = {}
    for l in links:
        if l["kind"] in ("channel", "culvert"):
            creek_index.setdefault(l["from"], len(creek_index) + 1)
    inv_creek = {v: k for k, v in creek_index.items()}
    shapes_ = [(l["geom"].buffer(6), creek_index[l["from"]]) for l in links if l["kind"] in ("channel", "culvert")]
    cr = rasterize(shapes_, out_shape=(G5.h, G5.w), transform=G5.T, all_touched=True).ravel()
    cap[cr > 0] = -cr[cr > 0]  # negative = creek

    def trace_to_creek(x: float, y: float, max_ft: float = 6000.0):
        i = G5.cell(x, y)
        if i < 0:
            return None
        dist = 0.0
        while i >= 0 and dist <= max_ft:
            if cap[i] < 0:
                n = inv_creek[-int(cap[i])]
                return n, dist, i
            j = G5.rec[i]
            if j < 0:
                return None
            dist += G5.step(i, j)
            i = j
        return None

    # ---- structures
    def pts(name):
        out = []
        for f in load_fc(name):
            g = to_ft(shape(f["geometry"]))
            if zone_ft.contains(g):
                out.append((g, f["properties"]))
        return out

    inlets = pts("storm_inlets")
    manholes = pts("storm_manholes")
    outfalls = pts("storm_discharge_points")
    basins = []
    for f in load_fc("storm_detention"):
        g = to_ft(shape(f["geometry"]))
        if g.is_empty or not zone_ft.contains(g.representative_point()):
            continue
        if g.geom_type == "MultiPolygon":
            g = max(g.geoms, key=lambda p: p.area)
        basins.append((g.buffer(0), f["properties"]))
    pipes = []
    for f in load_fc("storm_gravity_mains"):
        g = to_ft(shape(f["geometry"]))
        if g.geom_type == "MultiLineString":
            parts = [list(p.coords) for p in g.geoms]
            coords = parts[0]
            for p in parts[1:]:
                coords += p
            g = LineString(coords)
        if g.length < 1 or not zone_ft.contains(g.interpolate(0.5, normalized=True)):
            continue
        pipes.append((g, f["properties"]))
    print(f"  storm data in the area: {len(inlets)} inlets, {len(manholes)} manholes, {len(outfalls)} outfalls, {len(pipes)} pipes, {len(basins)} basins")

    used = set(nodes)
    snode = {}  # structure node ids
    struct = []  # (point, id)

    def add_struct(p: Point, props: dict, kind: str, prefix: str) -> str:
        nid = unique(safe_id(props.get("FACILITYID") or f"{prefix}{len(struct) + 1}"), used)
        used.add(nid)
        nodes[nid] = {"x": p.x, "y": p.y, "ground": G5.ground(p.x, p.y), "kind": kind, "props": props}
        struct.append((p, nid))
        return nid

    for p, pr in inlets:
        add_struct(p, pr, "inlet", "IN")
    for p, pr in manholes:
        add_struct(p, pr, "manhole", "MH")
    for p, pr in outfalls:
        add_struct(p, pr, "outfall_pt", "OF")
    basin_ids = []
    for k, (poly, pr) in enumerate(basins):
        c = poly.representative_point()
        nid = unique(f"BASIN_{k + 1:02d}", used)
        used.add(nid)
        nodes[nid] = {"x": c.x, "y": c.y, "ground": G5.ground(c.x, c.y), "kind": "basin", "poly": poly, "props": pr}
        basin_ids.append(nid)
    # outfalls inside a basin are the basin's inflow points
    alias = {}
    for p, nid in struct:
        if nodes[nid]["kind"] == "outfall_pt":
            for b in basin_ids:
                if nodes[b]["poly"].buffer(25).contains(p):
                    alias[nid] = b
    struct_pts = [p for p, nid in struct if nid not in alias]
    struct_ids = [nid for p, nid in struct if nid not in alias]
    stree = STRtree(struct_pts)

    aux = []  # (point, id)

    def end_node(p: Point) -> str:
        i = stree.query_nearest(p, max_distance=SNAP_FT)
        if len(i):
            return struct_ids[int(i[0])]
        for b in basin_ids:
            if nodes[b]["poly"].buffer(10).contains(p):
                return b
        for q, nid in aux:
            if q.distance(p) <= 3.0:
                return nid
        nid = unique(f"J{len(aux) + 1:04d}", used)
        used.add(nid)
        nodes[nid] = {"x": p.x, "y": p.y, "ground": G5.ground(p.x, p.y), "kind": "junction"}
        aux.append((p, nid))
        return nid

    edges = []
    for g, pr in pipes:
        a, b = end_node(Point(g.coords[0])), end_node(Point(g.coords[-1]))
        if a == b:
            continue
        edges.append({"a": a, "b": b, "geom": g, "props": pr})
    # T-connections: a dangling junction that sits on another pipe splits it.
    deg = defaultdict(int)
    for e in edges:
        deg[e["a"]] += 1
        deg[e["b"]] += 1
    etree = STRtree([e["geom"] for e in edges])
    for q, nid in aux:
        if deg[nid] != 1:
            continue
        for k in etree.query(q.buffer(4.0)):
            e = edges[int(k)]
            if nid in (e["a"], e["b"]) or e.get("dead"):
                continue
            s = e["geom"].project(q)
            if 5 < s < e["geom"].length - 5 and e["geom"].distance(q) < 4.0:
                g = e["geom"]
                e["dead"] = True
                edges.append({"a": e["a"], "b": nid, "geom": substring(g, 0, s), "props": e["props"]})
                edges.append({"a": nid, "b": e["b"], "geom": substring(g, s, g.length), "props": e["props"]})
                break
    edges = [e for e in edges if not e.get("dead")]
    # duplicates
    seen = {}
    for e in edges:
        k = tuple(sorted((e["a"], e["b"])))
        if k not in seen or e["geom"].length > seen[k]["geom"].length:
            seen[k] = e
    edges = list(seen.values())
    # isolated inlets near the network get an (assumed) lateral
    deg = defaultdict(int)
    for e in edges:
        deg[e["a"]] += 1
        deg[e["b"]] += 1
    netpts = [(Point(nodes[n]["x"], nodes[n]["y"]), n) for n in deg]
    ntree = STRtree([p for p, _ in netpts])
    for p, nid in struct:
        if nodes[nid]["kind"] == "inlet" and deg[nid] == 0 and nid not in alias:
            i = ntree.query_nearest(p, max_distance=30.0, exclusive=True)
            if len(i):
                m = netpts[int(i[0])][1]
                edges.append({"a": nid, "b": m, "geom": LineString([p, Point(nodes[m]["x"], nodes[m]["y"])]), "props": {}, "lateral": True})
                deg[nid] += 1
                deg[m] += 1
    # components
    parent = {}

    def find(a):
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for e in edges:
        parent[find(e["a"])] = find(e["b"])
    comps = defaultdict(list)
    for n in deg:
        if deg[n]:
            comps[find(n)].append(n)
    adj = defaultdict(list)
    for k, e in enumerate(edges):
        adj[e["a"]].append(k)
        adj[e["b"]].append(k)

    # sinks: outfalls and basins; otherwise the lowest end of the mapped pipe
    import heapq

    kept_nodes = set()
    kept_edges = []
    dropped = 0
    for cid, members in comps.items():
        sinks = [n for n in members if nodes[n]["kind"] in ("outfall_pt", "basin")]
        if not sinks:
            ends = [n for n in members if deg[n] == 1] or members
            s = min(ends, key=lambda n: nodes[n]["ground"])
            nodes[s]["kind"] = "pipe_end" if nodes[s]["kind"] == "junction" else nodes[s]["kind"]
            nodes[s]["end_of_mapped"] = True
            sinks = [s]
        ok = False
        for s in sinks:
            v = nodes[s]
            if v["kind"] == "basin":
                t = trace_basin(G5, v, trace_to_creek)
            else:
                t = trace_to_creek(v["x"], v["y"])
            v["to_creek"] = t
            ok = ok or t is not None
        if not ok:
            dropped += 1
            continue
        # direction: shortest path to a sink, with a penalty for running uphill
        dist = {s: 0.0 for s in sinks}
        par = {}
        pq = [(0.0, s) for s in sinks]
        heapq.heapify(pq)
        while pq:
            d, v = heapq.heappop(pq)
            if d > dist.get(v, 1e18):
                continue
            for k in adj[v]:
                e = edges[k]
                u = e["b"] if e["a"] == v else e["a"]
                L = max(e["geom"].length, 1.0)
                rise = max(0.0, nodes[v]["ground"] - nodes[u]["ground"])  # flow u → v uphill
                nd = d + L * (1 + 25 * rise / L)
                if nd < dist.get(u, 1e18):
                    dist[u] = nd
                    par[u] = (v, k)
                    heapq.heappush(pq, (nd, u))
        tree = {k for u, (v, k) in par.items()}
        for k in set(k for n in members for k in adj[n]):
            e = edges[k]
            a, b = e["a"], e["b"]
            if dist.get(a, 1e18) < dist.get(b, 1e18):
                a, b = b, a
                e["geom"] = LineString(list(e["geom"].coords)[::-1])
            e["from"], e["to"] = a, b
            e["tree"] = k in tree
            kept_edges.append(e)
        for n in members:
            nodes[n]["dist"] = dist.get(n, 0.0)
            kept_nodes.add(n)
        for s in sinks:
            if nodes[s]["to_creek"] is None and nodes[s]["kind"] != "basin":
                nodes[s]["free_outfall"] = True
    # drop structures not in a kept system
    for n in list(nodes):
        v = nodes[n]
        if v["kind"] in ("inlet", "manhole", "outfall_pt", "junction", "pipe_end") and n not in kept_nodes:
            del nodes[n]
        elif v["kind"] == "basin" and n not in kept_nodes:
            t = trace_basin(G5, v, trace_to_creek)
            if t is None:
                del nodes[n]
            else:
                v["to_creek"] = t
                v["dist"] = 0.0
    for nid, b in alias.items():
        if nid in nodes:
            del nodes[nid]
    seqp = 0
    for e in kept_edges:
        pid = e["props"].get("FACILITYID")
        seqp += 1
        lid = unique(safe_id(pid) if pid else f"P{seqp:04d}", used)
        if e.get("lateral"):
            lid = unique(f"LAT_{e['from']}", used)
        used.add(lid)
        links.append({"id": lid, "kind": "pipe", "from": e["from"], "to": e["to"], "geom": e["geom"], "tree": e["tree"], "lateral": e.get("lateral", False), "props": e["props"]})
    print(f"  storm systems kept: {len(comps) - dropped} (dropped {dropped} that drain outside the model); {len(kept_edges)} pipes")
    globals()["_trace_to_creek"] = trace_to_creek
    globals()["_creek_cap"] = cap


def trace_basin(G5: Grid, v: dict, trace_to_creek):
    """Where a basin's outlet goes: follow the terrain from its lowest edge cell to the creek."""
    poly = v["poly"]
    m = rasterize([(poly, 1)], out_shape=(G5.h, G5.w), transform=G5.T, all_touched=True).ravel().astype(bool)
    idx = np.where(m)[0]
    if idx.size == 0:
        return None
    # the cell where water leaves the basin footprint
    exits = [i for i in idx if G5.rec[i] >= 0 and not m[G5.rec[i]]]
    if not exits:
        return None
    e = max(exits, key=lambda i: G5.acc[i])
    v["exit_cell"] = int(e)
    v["cells"] = idx
    x, y = G5.xy(G5.rec[e])
    t = trace_to_creek(x, y)
    return t


# ---------------------------------------------------------------- subcatchments
def build_subcatchments(G5: Grid, G25: Grid, ws5: np.ndarray, ws25: np.ndarray, zone_ft) -> None:
    n = G5.h * G5.w
    cap = np.zeros(n, dtype=np.int64)
    ids: list[str] = [""]

    def lab_of(nid: str) -> int:
        ids.append(nid)
        return len(ids) - 1

    # creeks (lowest priority), inlets, then basins
    creek_shapes = []
    for l in links:
        if l["kind"] in ("channel", "culvert"):
            creek_shapes.append((l["geom"].buffer(6), lab_of(l["from"])))
    cr = rasterize(creek_shapes, out_shape=(G5.h, G5.w), transform=G5.T, all_touched=True).ravel()
    cap[cr > 0] = cr[cr > 0]
    inl = [(Point(v["x"], v["y"]).buffer(INLET_CAPTURE_FT), lab_of(k)) for k, v in nodes.items() if v["kind"] == "inlet"]
    ir = rasterize(inl, out_shape=(G5.h, G5.w), transform=G5.T, all_touched=True).ravel()
    cap[ir > 0] = ir[ir > 0]
    bs = [(v["poly"], lab_of(k)) for k, v in nodes.items() if v["kind"] == "basin"]
    br = rasterize(bs, out_shape=(G5.h, G5.w), transform=G5.T, all_touched=True).ravel()
    cap[br > 0] = br[br > 0]

    lab = np.zeros(n, dtype=np.int64)
    rec = G5.rec
    for i in G5.order[::-1]:  # downstream first
        if cap[i]:
            lab[i] = cap[i]
        else:
            r = rec[i]
            lab[i] = lab[r] if r >= 0 else 0
    lab[~ws5] = 0
    # flow length to each label's outlet
    dist = np.zeros(n)
    for i in G5.order[::-1]:
        r = rec[i]
        if r >= 0 and lab[r] == lab[i] and not cap[i]:
            dist[i] = dist[r] + G5.step(i, r)
    gy, gx = np.gradient(np.nan_to_num(G5.raw, nan=float(np.nanmean(G5.raw))), G5.res)
    slope = np.hypot(gx, gy).ravel() * 100

    # Upstream watershed beyond the detailed area, by where it enters.
    zone25 = rasterize([(zone_ft, 1)], out_shape=(G25.h, G25.w), transform=G25.T).ravel().astype(bool)
    ent = np.full(G25.h * G25.w, -1, dtype=np.int64)
    for i in G25.order[::-1]:
        if zone25[i]:
            ent[i] = i
        else:
            r = G25.rec[i]
            ent[i] = ent[r] if r >= 0 else -1
    up_lab = np.zeros(G25.h * G25.w, dtype=np.int64)
    outside = ws25 & ~zone25 & (ent >= 0)
    cache = {}
    L5 = lab.reshape(G5.h, G5.w)
    for i in np.where(outside)[0]:
        e = int(ent[i])
        if e not in cache:
            x, y = G25.xy(e)
            c = G5.cell(x, y)
            v = lab[c] if c >= 0 else 0
            if not v and c >= 0:
                r0, c0 = divmod(c, G5.w)
                win = L5[max(0, r0 - 15):r0 + 16, max(0, c0 - 15):c0 + 16]
                nz = win[win > 0]
                v = int(np.bincount(nz).argmax()) if nz.size else 0
            cache[e] = v
        up_lab[i] = cache[e]
    up_dist = np.zeros(G25.h * G25.w)
    for i in G25.order[::-1]:
        r = G25.rec[i]
        if r >= 0 and up_lab[r] == up_lab[i] and up_lab[i]:
            up_dist[i] = up_dist[r] + G25.step(i, r)
    gy, gx = np.gradient(np.nan_to_num(G25.raw, nan=float(np.nanmean(G25.raw))), G25.res)
    slope25 = np.hypot(gx, gy).ravel() * 100

    def polys(labels: np.ndarray, grid: Grid, min_cells: int):
        out = {}
        arr = labels.reshape(grid.h, grid.w).astype(np.int32)
        cnt = np.bincount(labels, minlength=len(ids))
        for geom, val in shapes(arr, mask=arr > 0, transform=grid.T):
            val = int(val)
            if cnt[val] < min_cells:
                continue
            p = shape(geom)
            out.setdefault(val, []).append(p)
        res = {}
        for val, ps in out.items():
            u = unary_union(ps)
            if u.geom_type == "MultiPolygon":
                u = max(u.geoms, key=lambda q: q.area)
            u = Polygon(u.exterior).simplify(grid.res * 0.8)
            if u.is_valid and u.area > 0:
                res[val] = u
        return res, cnt

    p5, cnt5 = polys(lab, G5, 30)
    for val, poly in p5.items():
        target = ids[val]
        cells = cnt5[val]
        area_ac = cells * G5.res ** 2 / 43560
        m = lab == val
        L = float(dist[m].max()) + G5.res
        kind = nodes[target]["kind"]
        prefix = "S_" if kind == "inlet" else "SB_" if kind == "basin" else "SD_"
        sid = f"{prefix}{target}"
        subcatchments[sid] = {
            "outlet": target, "area": area_ac, "width": max(20.0, area_ac * 43560 / max(L, 50.0)),
            "slope": float(np.clip(np.nanmean(slope[m]), 0.5, 20.0)), "poly": poly, "kind": "detailed" if kind != "creek" else "direct",
        }
    p25, cnt25 = polys(up_lab, G25, 4)
    for val, poly in p25.items():
        target = ids[val]
        area_ac = cnt25[val] * G25.res ** 2 / 43560
        if area_ac < 2:
            continue
        m = up_lab == val
        L = float(up_dist[m].max()) + G25.res
        sid = f"UP_{target}"
        subcatchments[sid] = {
            "outlet": target, "area": area_ac, "width": max(50.0, area_ac * 43560 / max(L, 200.0)),
            "slope": float(np.clip(np.nanmean(slope25[m]), 0.5, 15.0)), "poly": poly, "kind": "upstream",
        }
    det = sum(s["area"] for s in subcatchments.values() if s["kind"] != "upstream")
    up = sum(s["area"] for s in subcatchments.values() if s["kind"] == "upstream")
    print(f"  subcatchments: {len(subcatchments)} ({det:,.0f} ac detailed, {up:,.0f} ac upstream)")


# ---------------------------------------------------------------- hydraulics
def design(imperv: dict[str, float]) -> None:
    """Pipe sizes (rational method), inverts, culverts, basins, creek sections."""
    G5 = globals()["_G5"]
    # contributing CA and time of concentration per node
    ca = defaultdict(float)
    for sid, s in subcatchments.items():
        c = 0.25 + 0.65 * imperv.get(sid, 50.0) / 100.0
        ca[s["outlet"]] += c * s["area"]
    pipes = [l for l in links if l["kind"] == "pipe"]
    out_of = defaultdict(list)
    into = defaultdict(list)
    for l in pipes:
        out_of[l["from"]].append(l)
        into[l["to"]].append(l)
    order = sorted({l["from"] for l in pipes} | {l["to"] for l in pipes}, key=lambda n: -nodes[n].get("dist", 0.0))
    tc = defaultdict(lambda: 10.0)
    acc_ca = defaultdict(float)
    for n in order:
        acc_ca[n] += ca.get(n, 0.0)
        for l in out_of[n]:
            L = max(l["geom"].length, 1.0)
            l["length"] = max(L, 10.0)
            g0, g1 = nodes[l["from"]]["ground"], nodes[l["to"]]["ground"]
            l["s_ground"] = max(MIN_SLOPE, (g0 - g1) / l["length"])
            q = acc_ca[n] * intensity_10yr(tc[n]) if l["tree"] else 0.0
            l["q10"] = q
            d = next((d for d in PIPE_SIZES if full_flow_cfs(d, l["s_ground"]) >= q), PIPE_SIZES[-1])
            l["d_rat"] = max(15, d)
            if l["tree"]:
                acc_ca[l["to"]] += acc_ca[n]
                tc[l["to"]] = max(tc[l["to"]], tc[n] + L / 3.0 / 60.0)
    # never smaller downstream; never bigger than a recorded outfall pipe
    for n in order:
        for l in out_of[n]:
            up = max([u["d"] for u in into[n] if u.get("tree") and "d" in u] or [0])
            l["d"] = max(l["d_rat"], up) if l["tree"] else 15
    for n in reversed(order):
        v = nodes[n]
        real = None
        if v["kind"] == "outfall_pt":
            try:
                real = float(v["props"].get("DIAMETER") or 0) or None
            except (TypeError, ValueError):
                real = None
        for l in into[n]:
            if real:
                l["d"] = real
                l["d_real"] = True
                mat = (v["props"].get("MATERIAL") or "").upper()
                l["n"] = MATERIAL_N.get(mat, 0.013)
            down = [d["d"] for d in out_of[n] if d.get("tree")]
            if down and not real:
                l["d"] = min(l["d"], max(down))
            if l.get("lateral"):
                l["d"] = min(l["d"], 15)
    # inverts, upstream to downstream
    for n in order:
        v = nodes[n]
        dmin = {"inlet": 4.0, "manhole": 5.0}.get(v["kind"], 4.0)
        dout = max([l["d"] / 12 for l in out_of[n]] or [1.25])
        cand = min(v["ground"] - dmin, v["ground"] - 1.5 - dout)
        for l in into[n]:
            if "inv_out" in l:
                cand = min(cand, l["inv_out"])
        v["inv"] = cand if "inv" not in v else min(v["inv"], cand)
        for l in out_of[n]:
            if not l["tree"]:
                continue
            l["inv_in"] = v["inv"]
            g1 = nodes[l["to"]]["ground"]
            l["inv_out"] = min(v["inv"] - MIN_SLOPE * l["length"], g1 - COVER_FT - l["d"] / 12)
    for l in pipes:
        if not l["tree"]:
            l["inv_in"] = nodes[l["from"]]["inv"]
            l["inv_out"] = nodes[l["to"]]["inv"] if "inv" in nodes[l["to"]] else l["inv_in"] - MIN_SLOPE * l["length"]
        nodes[l["to"]]["inv"] = min(nodes[l["to"]].get("inv", 1e9), l["inv_out"])
    # outfalls / pipe ends to the creek: an outlet channel along the terrain
    for n, v in list(nodes.items()):
        if v["kind"] not in ("outfall_pt", "pipe_end", "inlet", "manhole", "junction") or not v.get("to_creek") and not v.get("free_outfall"):
            continue
        if v.get("free_outfall"):
            v["kind"] = "free_outfall"
            continue
        cn, dist, _ = v["to_creek"]
        cinv = nodes[cn]["inv"]
        L = max(40.0, dist)
        up_inv = v["inv"]
        dn_inv = max(cinv, min(up_inv - 0.001 * L, up_inv))
        lid = f"OC_{n}"
        near = dist < 60
        links.append({
            "id": lid, "kind": "outlet_channel", "from": n, "to": cn, "length": L, "inv_in": up_inv, "inv_out": dn_inv,
            "geom": LineString([(v["x"], v["y"]), (nodes[cn]["x"], nodes[cn]["y"])]), "near": near,
        })
        v["kind"] = "outfall_junction" if v["kind"] == "outfall_pt" else v["kind"]
    # basins: stage-storage from the lidar, outlet orifice and spillway weir
    for n, v in list(nodes.items()):
        if v["kind"] != "basin":
            continue
        z = G5.raw.ravel()[v["cells"]]
        z = z[~np.isnan(z)]
        underground = "underground" in str(v["props"].get("COMMENTS") or "").lower()
        inv = float(np.percentile(z, 2))
        top = float(np.percentile(z, 95))
        maxd = 6.0 if underground else float(np.clip(top - inv, 3.0, 10.0))
        A = v["poly"].area
        pts_ = []
        for k in range(0, int(maxd * 2) + 1):
            d = k * 0.5
            a = A if underground else max(0.05 * A, float((z <= inv + d).sum()) * G5.res ** 2)
            pts_.append((d, a))
        if pts_[-1][0] < maxd:
            pts_.append((maxd, A))
        # incoming pipes must not end below the basin floor
        inv = min(inv, min([l["inv_out"] for l in links if l.get("to") == n and "inv_out" in l] or [inv]))
        v["inv"] = inv
        v["maxd"] = maxd
        cid = f"STAGE_{n}"
        curves[cid] = ("Storage", [(round(d, 2), round(a, 0)) for d, a in pts_])
        v["curve"] = cid
        da = ca.get(n, 0.0) / 0.6 + 1.0
        q_rel = 0.3 * da
        h = maxd / 2
        d_or = math.sqrt(4 * q_rel / (0.61 * math.sqrt(2 * 32.2 * h)) / math.pi) * 12
        d_or = float(np.clip(round(d_or), 4, 24))
        # outlet structure node at the edge, then a pipe or channel onward
        ex, ey = G5.xy(v.get("exit_cell", 0))
        bo = f"{n}_OUT"
        nodes[bo] = {"x": ex, "y": ey, "ground": G5.ground(ex, ey), "kind": "junction", "inv": inv - 0.25}
        links.append({"id": f"OR_{n}", "kind": "orifice", "from": n, "to": bo, "offset": inv, "d": d_or})
        links.append({"id": f"SP_{n}", "kind": "weir", "from": n, "to": bo, "crest": inv + maxd - 1.0, "length": float(np.clip(da / 4, 6, 25))})
        cn, dist, _ = v["to_creek"]
        L = max(40.0, dist)
        links.append({
            "id": f"OC_{n}", "kind": "outlet_channel", "from": bo, "to": cn, "length": L, "inv_in": inv - 0.25,
            "inv_out": max(nodes[cn]["inv"], min(inv - 0.25 - 0.001 * L, inv - 0.25)),
            "geom": LineString([(ex, ey), (nodes[cn]["x"], nodes[cn]["y"])]), "near": False,
        })
    # creek sections and culverts
    for l in links:
        if l["kind"] == "channel":
            l["length"] = max(l["geom"].length, 20.0)
            cut_transect(G5, l)
        elif l["kind"] == "culvert":
            up, dn = nodes[l["from"]], nodes[l["to"]]
            l["length"] = max(l["geom"].length, 40.0)
            A = max(up["drain_ac"], 1.0) / 640.0
            q10 = 450.0 * A ** 0.75  # design flow for an older crossing, below the model's own 10-year peak
            crest_z = []
            mid = l["geom"].interpolate(0.5, normalized=True)
            for _, rg in l["roads"]:
                for s in np.linspace(0, rg.length, max(2, int(rg.length / 10))):
                    p = rg.interpolate(s)
                    dd = p.distance(mid)
                    if 25 < dd < 160:
                        crest_z.append(G5.ground(p.x, p.y))
            crest = float(np.percentile(crest_z, 30)) if crest_z else max(up["ground"], dn["ground"]) + 3
            crest = max(crest, up["inv"] + 4.0)
            hgt = float(np.clip(round((crest - up["inv"] - 1.5) * 2) / 2, 3.0, 12.0))
            wid = float(np.clip(math.ceil(q10 / 8.0 / hgt), 4.0, 32.0))
            barrels = 2 if wid > 16 else 1
            l.update({"height": hgt, "width": wid / barrels, "barrels": barrels, "crest": crest, "q10": q10})
    # node depths: to the ground, and never below the top of a link that ends there
    for n, v in nodes.items():
        if v["kind"] != "basin":
            v["maxd"] = max(3.0, v["ground"] - v["inv"])
    for l in links:
        k = l["kind"]
        full = (l["d"] / 12 if k == "pipe" else transects[l["transect"]]["zmax"] if k == "channel" else l["height"] if k == "culvert"
                else (3.0 if l.get("near") else 2.5) if k == "outlet_channel" else None)
        if full is None:
            continue
        ends = ((l["from"], l.get("inv_in", nodes[l["from"]]["inv"])), (l["to"], l.get("inv_out", nodes[l["to"]]["inv"])))
        for n, z in ends:
            v = nodes[n]
            if v["kind"] in ("basin", "outfall", "free_outfall"):
                continue
            v["maxd"] = max(v["maxd"], z + full - v["inv"] + 0.01)
    for l in links:
        if l["kind"] == "culvert":
            for n in (l["from"], l["to"]):
                nodes[n]["maxd"] = max(nodes[n]["maxd"], l["crest"] + 6.0 - nodes[n]["inv"] + 0.01)
        elif l["kind"] == "weir":
            v = nodes[l["to"]]
            v["maxd"] = max(v["maxd"], l["crest"] + 1.5 - v["inv"] + 0.01)


# ---------------------------------------------------------------- writing
def pad(v: object, width: int) -> str:
    s = str(v)
    return s.ljust(width) if len(s) < width else s + " "


def f2(v: float) -> str:
    return f"{v:.2f}"


def write_inp(path: Path, imperv: dict | None = None, infil: dict | None = None, culvert_scale: dict | None = None, title_extra: str = "") -> None:
    imperv = imperv or {}
    infil = infil or {}
    culvert_scale = culvert_scale or {}
    L = []
    a = L.append
    a("[TITLE]")
    a("Downtown Exton stormwater: West Whiteland Township storm sewers, Valley Creek and Lionville Run")
    a("Built from public GIS: Chester County / West Whiteland MS4 inventory, USGS 3DEP and NHD, NLCD 2021, NRCS SSURGO, NOAA Atlas 14.")
    a("Pipe sizes (except outfall pipes), inverts, culverts and basin outlets are ASSUMED. A demonstration, not the township's model.")
    if title_extra:
        a(title_extra)
    a("")
    a("[OPTIONS]")
    for k, v in [
        ("FLOW_UNITS", "CFS"), ("INFILTRATION", "GREEN_AMPT"), ("FLOW_ROUTING", "DYNWAVE"), ("LINK_OFFSETS", "ELEVATION"),
        ("MIN_SLOPE", "0"), ("ALLOW_PONDING", "YES"), ("SKIP_STEADY_STATE", "NO"),
        ("START_DATE", "06/01/2025"), ("START_TIME", "00:00:00"), ("REPORT_START_DATE", "06/01/2025"), ("REPORT_START_TIME", "00:00:00"),
        ("END_DATE", "06/02/2025"), ("END_TIME", "00:00:00"), ("SWEEP_START", "01/01"), ("SWEEP_END", "12/31"), ("DRY_DAYS", "5"),
        ("REPORT_STEP", "00:10:00"), ("WET_STEP", "00:01:00"), ("DRY_STEP", "01:00:00"), ("ROUTING_STEP", "0:00:05"), ("RULE_STEP", "00:00:00"),
        ("INERTIAL_DAMPING", "PARTIAL"), ("NORMAL_FLOW_LIMITED", "BOTH"), ("FORCE_MAIN_EQUATION", "H-W"), ("VARIABLE_STEP", "0.75"),
        ("LENGTHENING_STEP", "5"), ("MIN_SURFAREA", "12.566"), ("MAX_TRIALS", "8"), ("HEAD_TOLERANCE", "0.005"), ("SYS_FLOW_TOL", "5"),
        ("LAT_FLOW_TOL", "5"), ("MINIMUM_STEP", "0.5"), ("THREADS", "1"),
    ]:
        a(pad(k, 22) + v)
    a("")
    a("[EVAPORATION]")
    a("CONSTANT         0.0")
    a("DRY_ONLY         NO")
    a("")
    a("[RAINGAGES]")
    a(";;Name  Format  Interval  SCF  Source")
    a("Exton  VOLUME  0:05  1.0  TIMESERIES  ATLAS14_10YR_24HR")
    a("")
    a("[SUBCATCHMENTS]")
    a(";;Name  RainGage  Outlet  Area  %Imperv  Width  %Slope  CurbLen  SnowPack")
    for sid, s in subcatchments.items():
        a(pad(sid, 26) + pad("Exton", 7) + pad(s["outlet"], 22) + pad(f"{s['area']:.3f}", 11) + pad(f"{imperv.get(sid, 50.0):g}", 7) + pad(f"{s['width']:.1f}", 10) + pad(f"{s['slope']:.2f}", 7) + "0")
    a("")
    a("[SUBAREAS]")
    a(";;Subcatchment  N-Imperv  N-Perv  S-Imperv  S-Perv  PctZero  RouteTo")
    for sid, s in subcatchments.items():
        nperv = 0.30 if s["kind"] == "upstream" else 0.15
        a(pad(sid, 26) + "0.015  " + f"{nperv:.2f}  " + "0.05  0.20  25  OUTLET")
    a("")
    a("[INFILTRATION]")
    a(";;Subcatchment  Suction  Ksat  IMD")
    from app.services.site_data_service import infiltration_params

    c = infiltration_params("C", None, "GREEN_AMPT", True)
    default = f"{c['suction']:.4g}  {c['ksat']:.4g}  {c['imd']:.4g}"
    a(";SSURGO via Site data. Urban land / Udorthents (no hydrologic group) as group C, compacted fill")
    for sid in subcatchments:
        a(pad(sid, 26) + infil.get(sid, default))
    a("")
    junctions = [(n, v) for n, v in nodes.items() if v["kind"] not in ("outfall", "free_outfall", "basin")]
    a("[JUNCTIONS]")
    a(";;Name  Elevation  MaxDepth  InitDepth  SurDepth  Aponded")
    for n, v in junctions:
        desc = descriptions.get(n)
        if desc:
            a(f";{desc}")
        ponded = 20000 if v.get("creek") else 4000
        a(pad(n, 22) + pad(f2(v["inv"]), 10) + pad(f2(v["maxd"]), 8) + "0  0  " + str(ponded))
    a("")
    a("[OUTFALLS]")
    a(";;Name  Elevation  Type  Stage  Gated  RouteTo")
    for n, v in nodes.items():
        if v["kind"] == "outfall":
            a(";Valley Creek leaves the model below the Lionville Run confluence")
            a(pad(n, 22) + pad(f2(v["inv"]), 10) + "NORMAL  NO")
        elif v["kind"] == "free_outfall":
            a(";Outfall to a stream or swale outside the modelled creeks")
            a(pad(n, 22) + pad(f2(v["inv"]), 10) + "FREE  NO")
    a("")
    a("[STORAGE]")
    a(";;Name  Elev  MaxDepth  InitDepth  Shape  Curve  SurDepth  Fevap")
    for n, v in nodes.items():
        if v["kind"] == "basin":
            ug = "underground" in str(v["props"].get("COMMENTS") or "").lower()
            a(f";{'Underground' if ug else 'Detention'} basin (Chester County inventory); stage-storage from the lidar surface")
            a(pad(n, 22) + pad(f2(v["inv"]), 10) + pad(f2(v["maxd"]), 8) + "0  TABULAR  " + pad(v["curve"], 22) + "0  0")
    a("")
    a("[CONDUITS]")
    a(";;Name  From  To  Length  Roughness  InOffset  OutOffset  InitFlow  MaxFlow")
    for l in links:
        k = l["kind"]
        if k == "pipe":
            a(pad(l["id"], 22) + pad(l["from"], 22) + pad(l["to"], 22) + pad(f"{l['length']:.1f}", 9) + pad(f"{l.get('n', 0.013):.3f}", 7) + pad(f2(l["inv_in"]), 9) + pad(f2(l["inv_out"]), 9) + "0  0")
        elif k == "outlet_channel":
            a(pad(l["id"], 22) + pad(l["from"], 22) + pad(l["to"], 22) + pad(f"{l['length']:.1f}", 9) + "0.035  " + pad(f2(l["inv_in"]), 9) + pad(f2(l["inv_out"]), 9) + "0  0")
        elif k == "channel":
            a(pad(l["id"], 22) + pad(l["from"], 22) + pad(l["to"], 22) + pad(f"{l['length']:.1f}", 9) + "0.040  " + pad(f2(nodes[l["from"]]["inv"]), 9) + pad(f2(nodes[l["to"]]["inv"]), 9) + "0  0")
        elif k == "culvert":
            names = ", ".join(l["road_names"])
            a(f";Culvert under {names} (size assumed)")
            a(pad(l["id"], 22) + pad(l["from"], 22) + pad(l["to"], 22) + pad(f"{l['length']:.1f}", 9) + "0.013  " + pad(f2(nodes[l["from"]]["inv"]), 9) + pad(f2(nodes[l["to"]]["inv"]), 9) + "0  0")
    a("")
    a("[ORIFICES]")
    a(";;Name  From  To  Type  Offset  Qcoeff  Gated  CloseTime")
    for l in links:
        if l["kind"] == "orifice":
            a(pad(l["id"], 22) + pad(l["from"], 22) + pad(l["to"], 22) + "BOTTOM  " + pad(f2(l["offset"]), 9) + "0.61  NO  0")
    a("")
    a("[WEIRS]")
    a(";;Name  From  To  Type  CrestHt  Qcoeff  Gated  EndCon  EndCoeff  Surcharge  RoadWidth  RoadSurf")
    for l in links:
        if l["kind"] == "weir":
            a(pad(l["id"], 22) + pad(l["from"], 22) + pad(l["to"], 22) + "TRANSVERSE  " + pad(f2(l["crest"]), 9) + "3.33  NO  0  0  YES")
        elif l["kind"] == "culvert":
            a(f";Water over {', '.join(l['road_names'])} when the culvert is overwhelmed")
            a(pad(f"RD_{l['id']}", 22) + pad(l["from"], 22) + pad(l["to"], 22) + "ROADWAY  " + pad(f2(l["crest"]), 9) + "3.0  NO  0  0  YES  50  PAVED")
    a("")
    a("[XSECTIONS]")
    a(";;Link  Shape  Geom1  Geom2  Geom3  Geom4  Barrels  Culvert")
    for l in links:
        k = l["kind"]
        if k == "pipe":
            a(pad(l["id"], 22) + "CIRCULAR  " + pad(f"{l['d'] / 12:.3f}", 7) + "0  0  0  1")
        elif k == "outlet_channel":
            if l.get("near"):
                a(pad(l["id"], 22) + "RECT_OPEN  3  6  0  0  1")
            else:
                a(pad(l["id"], 22) + "TRAPEZOIDAL  2.5  4  3  3  1")
        elif k == "channel":
            a(pad(l["id"], 22) + "IRREGULAR  " + pad(l["transect"], 22) + "0  0  0  1")
        elif k == "culvert":
            sc = culvert_scale.get(l["id"], 1.0)
            a(pad(l["id"], 22) + "RECT_CLOSED  " + pad(f"{l['height']:.1f}", 6) + pad(f"{l['width'] * sc:.1f}", 6) + "0  0  " + f"{l['barrels']}  9")
        elif k == "orifice":
            a(pad(l["id"], 22) + "CIRCULAR  " + f"{l['d'] / 12:.3f}  0  0  0")
        elif k == "weir":
            a(pad(l["id"], 22) + "RECT_OPEN  " + f"1.5  {l['length']:.1f}  0  0")
    for l in links:
        if l["kind"] == "culvert":
            a(pad(f"RD_{l['id']}", 22) + "RECT_OPEN  6  200  0  0")
    a("")
    a("[TRANSECTS]")
    for tid, t in transects.items():
        nl, nr, nc = t["n"]
        a(f"NC {nl:.3f} {nr:.3f} {nc:.3f}")
        a(f"X1 {tid} {len(t['sta'])} {t['lb']:.1f} {t['rb']:.1f} 0.0 0.0 0.0 0.0 0.0")
        row = []
        for z, s in zip(t["z"], t["sta"]):
            row.append(f"{z:.2f} {s:.1f}")
            if len(row) == 5:
                a("GR " + " ".join(row))
                row = []
        if row:
            a("GR " + " ".join(row))
        a("")
    a("")
    a("[INFLOWS]")
    a(";;Node  Constituent  TimeSeries  Type  Mfactor  Sfactor  Baseline  Pattern")
    for n, cfs in base_inflows().items():
        a(";Groundwater baseflow from the watershed upstream (about 0.8 cfs per square mile)")
        a(pad(n, 22) + 'FLOW  ""  FLOW  1.0  1.0  ' + f"{cfs:.2f}")
    a("")
    a("[CURVES]")
    a(";;Name  Type  X-Value  Y-Value")
    for cid, (typ, pts) in curves.items():
        for k, (x, y) in enumerate(pts):
            a(pad(cid, 22) + pad(typ if k == 0 else "", 9) + f"{x:g}  {y:g}")
        a("")
    a("[TIMESERIES]")
    a(";;Name  Date  Time  Value")
    a(";NOAA Atlas 14 10-year 24-hour (4.76 in) at the crossroads, NRCS Type II, 5-minute volumes")
    for row in rain_rows(STORM_DEPTHS[10]):
        a(row)
    a("")
    a("[REPORT]")
    a("SUBCATCHMENTS ALL")
    a("NODES ALL")
    a("LINKS ALL")
    a("")
    a("[TAGS]")
    for l in links:
        if l["kind"] == "culvert":
            a(f"Link  {l['id']}  culvert")
        elif l["kind"] == "pipe" and l.get("d_real"):
            a(f"Link  {l['id']}  recorded_size")
    a("")
    a("[MAP]")
    xs = [v["x"] for v in nodes.values()] + [x for s in subcatchments.values() for x, _ in s["poly"].exterior.coords]
    ys = [v["y"] for v in nodes.values()] + [y for s in subcatchments.values() for _, y in s["poly"].exterior.coords]
    a(f"DIMENSIONS {min(xs):.1f} {min(ys):.1f} {max(xs):.1f} {max(ys):.1f}")
    a("Units      Feet")
    a("")
    a("[COORDINATES]")
    for n, v in nodes.items():
        a(pad(n, 22) + f"{v['x']:.2f}  {v['y']:.2f}")
    a("")
    a("[VERTICES]")
    for l in links:
        g = l.get("geom")
        if g is None or l["kind"] in ("orifice", "weir"):
            continue
        for x, y in list(g.coords)[1:-1]:
            a(pad(l["id"], 22) + f"{x:.2f}  {y:.2f}")
    a("")
    a("[Polygons]")
    for sid, s in subcatchments.items():
        for x, y in list(s["poly"].exterior.coords)[:-1]:
            a(pad(sid, 26) + f"{x:.2f}  {y:.2f}")
    a("")
    a("[SYMBOLS]")
    gx, gy = TO_FT.transform(-75.6282, 40.0282)
    a(f"Exton  {gx:.2f}  {gy:.2f}")
    a("")
    path.write_text("\n".join(L), encoding="utf-8")


def base_inflows() -> dict[str, float]:
    out = {}
    starts = {l["from"] for l in links if l["kind"] in ("channel", "culvert")} - {l["to"] for l in links if l["kind"] in ("channel", "culvert")}
    for n in starts:
        ac = nodes[n]["drain_ac"]
        if ac > 150:
            out[n] = round(0.8 * ac / 640.0, 2)
    return out


def type2(h: float) -> float:
    """NRCS Type II cumulative fraction at hour h of a 24-hour storm (SCS tabulation, interpolated)."""
    t = [0, 2, 4, 6, 7, 8, 8.5, 9, 9.5, 9.75, 10, 10.5, 11, 11.5, 11.75, 12, 12.5, 13, 13.5, 14, 16, 20, 24]
    f = [0, 0.022, 0.048, 0.080, 0.098, 0.120, 0.133, 0.147, 0.163, 0.172, 0.181, 0.204, 0.235, 0.283, 0.357, 0.663, 0.735, 0.772, 0.799, 0.820, 0.880, 0.952, 1.0]
    return float(np.interp(min(max(h, 0), 24), t, f))


def rain_rows(total_in: float, step_min: int = 5) -> list[str]:
    rows = []
    for k in range(24 * 60 // step_min):
        h0, h1 = k * step_min / 60, (k + 1) * step_min / 60
        d = total_in * (type2(h1) - type2(h0))
        m = k * step_min
        rows.append(f"ATLAS14_10YR_24HR  06/01/2025  {m // 60:02d}:{m % 60:02d}  {d:.4f}")
    return rows


# ---------------------------------------------------------------- ids for creek links
def name_links() -> None:
    used = set(nodes)
    k = defaultdict(int)
    for l in links:
        if "id" in l:
            used.add(l["id"])
    for l in links:
        if "id" in l:
            continue
        if l["kind"] == "channel":
            k[l["creek"]] += 1
            l["id"] = unique(f"{l['creek']}_R{k[l['creek']]:02d}", used)
        elif l["kind"] == "culvert":
            road = l["road_names"][0] if l["road_names"] else "ROAD"
            l["id"] = unique(f"CULV_{safe_id(road).upper()}", used)
        used.add(l["id"])


# ---------------------------------------------------------------- packaging
def run(inp: Path) -> None:
    from pyswmm import Simulation

    with Simulation(str(inp)) as sim:
        for _ in sim:
            pass


def site_data() -> tuple[dict, dict]:
    """The app's Site data tools: NLCD imperviousness and SSURGO soils, applied to every subcatchment."""
    from app.services.project_service import project_service
    from app.services.site_data_service import site_data_service

    project_service.open_project(str(OUT))
    sd = OUT / "site-data"
    if FETCH or not (sd / "nlcd_2021_impervious.tif").exists():
        site_data_service.download_impervious()
    if FETCH or not (sd / "ssurgo_soils.geojson").exists():
        site_data_service.download_soils()
    site_data_service.apply_impervious()
    site_data_service.apply_soils()
    if FETCH or not any(sd.glob("usgs_3dep_*.tif")):
        site_data_service.download_dem(10.0)
    text = (OUT / f"{NAME}.inp").read_text()
    imperv, infil, sec = {}, {}, None
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("["):
            sec = s.upper()
            continue
        if not s or s.startswith(";"):
            continue
        t = s.split()
        if sec == "[SUBCATCHMENTS]":
            imperv[t[0]] = float(t[4])
        elif sec == "[INFILTRATION]":
            infil[t[0]] = "  ".join(t[1:4])
    return imperv, infil


GIS_LAYERS = (
    ("streams.geojson", "Valley Creek and tributaries (USGS NHD)", True, {"color": "#38bdf8", "line_width": 2.5}),
    ("detention_basins.geojson", "Detention basins (county inventory)", True, {"color": "#16a34a", "fill_opacity": 0.25, "line_width": 1}),
    ("buildings.geojson", "Building footprints (Chester County)", False, {"color": "#6b7280", "fill_opacity": 0.35, "line_width": 0.5}),
    ("soils.geojson", "Soils, hydrologic group (NRCS SSURGO)", False, {"color": "#a16207", "fill_opacity": 0.15, "line_width": 1, "label_field": "hsg"}),
)


def gis_files() -> None:
    vg = VIEWER / "gis"
    vg.mkdir(parents=True, exist_ok=True)
    zone = box(*ZONE_LL)
    keep = lambda f: shape(f["geometry"]).intersects(zone)  # noqa: E731

    def write(name, feats, props):
        fc = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": props(f), "geometry": mapping(shape(f["geometry"]).simplify(0.00001))} for f in feats]}
        (vg / name).write_text(json.dumps(fc, separators=(",", ":")))

    write("streams.geojson", [f for f in load_fc("nhd_flowlines") if keep(f)], lambda f: {"name": f["properties"].get("gnis_name") or ""})
    write("detention_basins.geojson", [f for f in load_fc("storm_detention") if keep(f)], lambda f: {"type": f["properties"].get("BASIN_TYPE") or "", "note": f["properties"].get("COMMENTS") or ""})
    write("buildings.geojson", [f for f in load_fc("buildings") if keep(f)], lambda f: {})
    soils = json.loads((OUT / "site-data" / "ssurgo_soils.geojson").read_text())
    feats = []
    to_ll = lambda g: shp_transform(g, lambda c: np.column_stack(TO_LL.transform(c[:, 0], c[:, 1])))  # noqa: E731
    for f in soils["features"]:
        g = shape(f["geometry"])
        if abs(g.bounds[0]) > 360:  # stored in the project CRS
            g = to_ll(g)
        if g.intersects(zone):
            pr = f["properties"]
            feats.append({"type": "Feature", "properties": {"hsg": pr.get("hsg") or pr.get("hydgrp") or "", "name": pr.get("muname") or pr.get("name") or ""}, "geometry": mapping(g.simplify(0.00002))})
    (vg / "soils.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))


def gis() -> None:
    from app.services.gis_service import gis_service
    from app.services.project_service import project_service

    shutil.rmtree(OUT / "gis", ignore_errors=True)
    project_service.open_project(str(OUT))
    for fname, name, visible, style in GIS_LAYERS:
        layer = gis_service.ingest_vector(str(VIEWER / "gis" / fname), name=name)
        gis_service.patch_layer(layer["id"], {"visible": visible, "style": style})
    man_p = OUT / "gis" / "layers.json"
    man = json.loads(man_p.read_text(encoding="utf-8"))
    for layer in man["layers"]:
        layer.pop("source_path", None)
    man_p.write_text(json.dumps(man, indent=2) + "\n", encoding="utf-8")


def storms() -> None:
    from app.services.project_service import project_service
    from app.services.storm_service import storm_service

    shutil.rmtree(OUT / "storms", ignore_errors=True)
    project_service.open_project(str(OUT))
    for rp in (2, 100):
        depth = STORM_DEPTHS[rp]
        rows = []
        for k in range(24 * 12):
            d = depth * (type2((k + 1) / 12) - type2(k / 12))
            m = k * 5
            rows.append(f"STORM 2025 6 1 {m // 60} {m % 60} {d:.4f}")
        storm_service.create(
            f"{rp}-year 24-hour", "\n".join(rows), fmt="VOLUME", interval="0:05", units="IN", after_hours=6,
            return_period=rp, duration_hr=24, note=f"NOAA Atlas 14 {rp}-year 24-hour {depth} in at Exton, NRCS Type II",
        )
    # 100-year 1-hour cloudburst: Atlas 14 depths for 5…60 minutes, nested (alternating block), from 11:30.
    durs = [5, 10, 15, 30, 60]
    dep = {5: 0.667, 10: 1.06, 15: 1.34, 30: 2.05, 60: CLOUDBURST_100YR_1HR}
    cum = np.interp(np.arange(5, 61, 5), durs, [dep[d] for d in durs])
    inc = np.diff(np.concatenate([[0], cum]))
    blocks = sorted(inc, reverse=True)
    seq = [0.0] * 12
    order = [5, 6, 4, 7, 3, 8, 2, 9, 1, 10, 0, 11]
    for b, pos in zip(blocks, order):
        seq[pos] = b
    rows = [f"STORM 2025 6 1 {11 + (30 + k * 5) // 60} {(30 + k * 5) % 60} {v:.4f}" for k, v in enumerate(seq)]
    storm_service.create(
        "100-year 1-hour cloudburst", "\n".join(rows), fmt="VOLUME", interval="0:05", units="IN", after_hours=12,
        return_period=100, duration_hr=1, note=f"NOAA Atlas 14 100-year 1-hour {CLOUDBURST_100YR_1HR} in at Exton, alternating block",
    )


def viewer_files(pairs) -> None:
    VIEWER.mkdir(parents=True, exist_ok=True)
    shutil.copy(OUT / f"{NAME}.inp", VIEWER / "exton.inp")
    for src, stem in pairs:
        for ext in ("rpt", "out"):
            shutil.copy(src / f"{NAME}.{ext}", VIEWER / f"{stem}.{ext}")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    print("source data …")
    fetch_sources()
    build()
    name_links()
    inp = OUT / f"{NAME}.inp"
    (OUT / ".saturday-swmm.json").write_text(json.dumps({"crs": "EPSG:2272"}, indent=2) + "\n")
    # provisional hydraulics so the file is valid for the Site data tools
    from_g5()
    design({})
    write_inp(inp)
    print("site data (NLCD, SSURGO, 3DEP) …")
    imperv, infil = site_data()
    design_again(imperv)
    write_inp(inp, imperv, infil)
    nj = sum(1 for v in nodes.values() if v["kind"] not in ("outfall", "free_outfall", "basin"))
    print(f"wrote {inp.name}: {nj} junctions, {sum(1 for l in links if l['kind'] in ('pipe', 'channel', 'culvert', 'outlet_channel'))} conduits, "
          f"{sum(1 for v in nodes.values() if v['kind'] == 'basin')} basins, {len(subcatchments)} subcatchments, {len(transects)} transects")
    if "--no-run" not in sys.argv:
        run(inp)
        print("ran base")
    # Scenario: the crossroads culverts replaced with twice the opening.
    cross = [l["id"] for l in links if l["kind"] == "culvert" and any(r in " ".join(l["road_names"]).upper() for r in ("POTTSTOWN", "LINCOLN", "RT 100"))]
    sc = OUT / "scenarios" / "culverts"
    sc.mkdir(parents=True, exist_ok=True)
    write_inp(sc / f"{NAME}.inp", imperv, infil, culvert_scale={c: 2.0 for c in cross},
              title_extra="Scenario: the Valley Creek culverts at Lincoln Highway and Pottstown Pike rebuilt twice as wide (assumed).")
    if "--no-run" not in sys.argv:
        run(sc / f"{NAME}.inp")
        print("ran culverts scenario:", ", ".join(cross))
    (OUT / "scenarios.json").write_text(json.dumps({
        "version": 1,
        "scenarios": [
            {"id": "base", "name": "Existing system", "parent": None, "inp": f"{NAME}.inp", "created": "2026-12-02T00:00:00+00:00",
             "description": "The township's storm sewers, Valley Creek and its culverts as they are, with the 10-year storm."},
            {"id": "s-culverts", "name": "Wider crossroads culverts", "parent": "base", "inp": f"scenarios/culverts/{NAME}.inp", "created": "2026-12-02T00:00:00+00:00",
             "description": "The Valley Creek culverts under Lincoln Highway and Pottstown Pike rebuilt twice as wide."},
        ],
    }, indent=2))
    gis_files()
    gis()
    storms()
    viewer_files([(OUT, "exton"), (sc, "exton-culverts")])
    print("packaged: app example, site data, storms, GIS layers, viewer files")


def from_g5() -> None:
    """Re-open the 5 ft grid for the design step (ground, sections, basin cells)."""
    lines = []
    zone_ft = to_ft(box(*ZONE_LL))
    for f in load_fc("nhd_flowlines"):
        g = to_ft(shape(f["geometry"]))
        for part in getattr(g, "geoms", [g]):
            if part.intersects(zone_ft.buffer(2000)):
                lines.append(part)
    globals()["_G5"] = _G5_CACHE.get("g") or Grid(SRC / "usgs_3dep_5ft.tif", lines)


_G5_CACHE: dict = {}


def design_again(imperv: dict) -> None:
    """Size again with the real imperviousness (clears the provisional sizes first)."""
    for v in nodes.values():
        v.pop("inv", None) if not v.get("creek") else None
    links[:] = [l for l in links if l["kind"] not in ("outlet_channel", "orifice", "weir")]
    for n in [n for n, v in nodes.items() if n.endswith("_OUT") and v["kind"] == "junction"]:
        del nodes[n]
    for v in nodes.values():
        if v["kind"] == "outfall_junction":
            v["kind"] = "outfall_pt"
        if v["kind"] == "free_outfall":
            v["kind"] = "outfall_pt" if v.get("props") else "pipe_end"
    for l in links:
        for k in ("inv_in", "inv_out", "d", "d_rat", "d_real"):
            l.pop(k, None)
    transects.clear()
    curves.clear()
    design(imperv)


if __name__ == "__main__":
    main()
