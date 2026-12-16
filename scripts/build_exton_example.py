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
* The 8.4-square-mile Valley Creek watershed above the outlet (outline from
  USGS StreamStats) is traced on the DEM: every inlet, basin, creek reach and
  unmapped swale gets the area that drains to it, so the subcatchments follow
  the land. Peaks are checked against the USGS regression (validation.json).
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
import rasterio.transform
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

#: Everything the Valley Creek watershed above the outlet can touch (lon/lat).
BIG_LL = (-75.672, 40.008, -75.552, 40.062)
#: Where the model ends: Valley Creek below the Lionville Run confluence, about 5,500 ft below the crossroads.
OUTLET_LL = (-75.6408, 40.0242)

CS = "https://services.arcgis.com/G4S1dGvn7PIgYd6Y/arcgis/rest/services/countyStormInfrastructure/FeatureServer"
PASDA = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer"
NHD = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/6"
DEM_URL = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
FETCH_LL = BIG_LL

#: NOAA Atlas 14 (vol. 2) at 40.0282 N 75.6282 W, inches. Duration (min) → depth.
ATLAS14_10YR = {5: 0.536, 10: 0.858, 15: 1.08, 30: 1.57, 60: 2.05, 120: 2.48, 180: 2.70, 360: 3.33, 720: 4.09, 1440: 4.76}
STORM_DEPTHS = {2: 3.25, 10: 4.76, 100: 7.46}
CLOUDBURST_100YR_1HR = 2.83

PIPE_SIZES = [12, 15, 18, 21, 24, 27, 30, 36, 42, 48, 54, 60, 66, 72, 84, 96]
MATERIAL_N = {"CMP": 0.024, "HDPE": 0.012, "PVC": 0.011, "CP": 0.013, "RCP": 0.013, "TCP": 0.014}
SNAP_FT = 10.0
INLET_CAPTURE_FT = 15.0
#: An inlet takes sheet flow from streets and lots; a bigger concentrated flow is in an
#: unmapped swale or channel and passes by to the creek.
INLET_MAX_AC = 10.0
MIN_SLOPE = 0.005
MAX_SLOPE = 0.10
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
        "roads": (PASDA + "/13", "ROAD_NAME,ROAD_THORO,ROAD_CLASS"),
        "nhd_flowlines": (NHD, "gnis_name,ftype,lengthkm"),
    }
    for name, (url, fields) in jobs.items():
        p = SRC / f"{name}.geojson"
        if p.exists() and not FETCH:
            continue
        fc = arcgis_query(url, fields=fields)
        p.write_text(json.dumps(fc))
        print(f"  {name}: {len(fc['features'])}")
    fetch_streamstats()
    for tag, ll, res in (("5ft", BIG_LL, 5.0), ("10ft", BIG_LL, 10.0)):
        p = SRC / f"usgs_3dep_{tag}.tif"
        if not p.exists() or FETCH:
            fetch_dem(p, ll, res)
            print(f"  3DEP {tag}")


SS_DELINEATE = "https://streamstats.usgs.gov/ss-delineate/v1/delineate/sshydro/PA"
SS_BASIN = "https://streamstats.usgs.gov/ss-hydro/v1/basin-characteristics/calculate"
NSS = "https://streamstats.usgs.gov/nssservices"


def fetch_streamstats() -> dict:
    """USGS StreamStats at the outlet: the hydro-enforced watershed, basin characteristics and
    the Pennsylvania peak-flow regression (SIR 2019-5094)."""
    p = SRC / "streamstats.json"
    if p.exists() and not FETCH:
        return json.loads(p.read_text())
    lon, lat = OUTLET_LL
    dl = json.loads(_get(SS_DELINEATE, {"lat": lat, "lon": lon}))
    ws = next(x["feature"] for grp in dl["bcrequest"]["wsresp"]["featurecollection"] for x in grp if x["name"] == "globalwatershed")
    req = urllib.request.Request(SS_BASIN, data=json.dumps(dl).encode(), headers={**UA, "Content-Type": "application/json"}, method="POST")
    bcs = json.loads(urllib.request.urlopen(req, timeout=600).read())
    bc = {b["code"]: b["value"] for b in bcs if "code" in b}
    sc = json.loads(_get(f"{NSS}/scenarios", {"regions": "PA", "regressionregions": "GC910", "statisticgroups": "2"}))
    for prm in sc[0]["regressionRegions"][0]["parameters"]:
        prm["value"] = bc[prm["code"]]
    req = urllib.request.Request(f"{NSS}/scenarios/estimate?regions=PA&regressionregions=GC910&statisticgroups=2", data=json.dumps(sc).encode(), headers={**UA, "Content-Type": "application/json"}, method="POST")
    est = json.loads(urllib.request.urlopen(req, timeout=300).read())
    peaks = {x["code"]: round(x["value"]) for x in est[0]["regressionRegions"][0]["results"]}
    keep = ("DRNAREA", "CARBON", "LC11IMP", "URBAN", "FOREST", "BSLOPD", "PRECIP", "STORAGE")
    out = {"watershed": ws, "basin": {k: bc.get(k) for k in keep}, "peaks_cfs": peaks,
           "source": "USGS StreamStats (SS-Delineate, SS-Hydro); peak flows: Pennsylvania Peak Flow Region 4, SIR 2019-5094"}
    p.write_text(json.dumps(out))
    return out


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
class Sampler:
    """The finer lidar grid, only for reading ground heights."""

    def __init__(self, path: Path):
        with rasterio.open(path) as s:
            self.raw = s.read(1).astype("float32")
            self.T = s.transform
        self.raw[self.raw < -1000] = np.nan
        self.h, self.w = self.raw.shape
        self.res = self.T.a
        self.sampler = None

    ground = None  # set below
    min_near = None


class Grid:
    """A DEM with D8 flow (NHD streams burned in) and helpers."""

    def __init__(self, path: Path, burn_lines: list[LineString], sampler: "Sampler | None" = None):
        self.sampler = sampler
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
        if self.sampler is not None:
            return self.sampler.ground(x, y)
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
        if self.sampler is not None:
            return self.sampler.min_near(x, y, radius_ft)
        k = max(1, int(radius_ft / self.res))
        r0 = int((self.T.f - y) / self.res)
        c0 = int((x - self.T.c) / self.res)
        a = self.raw[max(0, r0 - k):r0 + k + 1, max(0, c0 - k):c0 + k + 1]
        return float(np.nanmin(a))

    def flow_path(self, i: int, stop) -> list[int]:
        """Cells from i downstream until stop(cell) is true (inclusive)."""
        out = [i]
        while i >= 0 and not stop(i) and len(out) < 20000:
            i = int(self.rec[i])
            if i < 0:
                break
            out.append(i)
        return out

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


Sampler.ground = Grid.ground  # the same bilinear read, on the finer grid
Sampler.min_near = Grid.min_near


def smooth_line(coords, tol: float = 6.0) -> LineString:
    """A D8 cell path as a tidy line: simplified, then Chaikin-smoothed."""
    g = LineString(coords).simplify(tol)
    c = list(g.coords)
    for _ in range(2):
        if len(c) < 3:
            break
        n = [c[0]]
        for a, b in zip(c, c[1:]):
            n += [(0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]), (0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1])]
        n.append(c[-1])
        c = n
    return LineString(c)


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
    nhd_all = []
    for f in load_fc("nhd_flowlines"):
        g = to_ft(shape(f["geometry"]))
        for part in getattr(g, "geoms", [g]):
            nhd_all.append((part, f["properties"].get("gnis_name")))
    print("reading the 5 ft lidar grid …")
    S5 = Sampler(SRC / "usgs_3dep_5ft.tif")
    print("tracing the watershed on the 10 ft grid …")
    G = Grid(SRC / "usgs_3dep_10ft.tif", [g for g, _ in nhd_all], sampler=S5)
    _G5_CACHE["g"] = G

    ox, oy = TO_FT.transform(*OUTLET_LL)
    vc = unary_union([g for g, nm in nhd_all if nm == "Valley Creek"])
    op = vc.interpolate(vc.project(Point(ox, oy)))
    out = G.snap(op.x, op.y, 30)
    ws = G.upstream_mask(out)
    ss = fetch_streamstats()
    ss_poly = unary_union([to_ft(shape(f["geometry"])) for f in ss["watershed"]["features"]])
    ss_mask = rasterize([(ss_poly, 1)], out_shape=(G.h, G.w), transform=G.T).ravel().astype(bool)
    print(f"  traced {ws.sum() * G.res ** 2 / 43560:,.0f} ac; StreamStats {ss['basin']['DRNAREA']} sq mi; using the StreamStats outline")
    ws &= ss_mask
    print(f"  watershed {ws.sum() * G.res ** 2 / 43560:,.0f} ac")
    # the watershed outline (for filtering data and the GIS layer)
    parts = [shape(g) for g, v in shapes(ws.reshape(G.h, G.w).astype(np.uint8), mask=ws.reshape(G.h, G.w), transform=G.T) if v]
    ws_poly = max(unary_union(parts).geoms, key=lambda q: q.area) if unary_union(parts).geom_type == "MultiPolygon" else unary_union(parts)
    ws_poly = Polygon(ws_poly.exterior).buffer(20).buffer(-20).simplify(10)
    globals()["_WS_POLY"] = ws_poly

    # ------------------------------------------------------------ creeks
    outlet_pt = Point(*G.xy(out))
    creek_lines = []
    for g, name in nhd_all:
        if not g.intersects(ws_poly):
            continue
        mid = g.interpolate(0.5, normalized=True)
        i = G.cell(mid.x, mid.y)
        near_outlet = g.distance(outlet_pt) < 80
        if near_outlet:
            sp = g.project(outlet_pt)
            if sp > 30:
                creek_lines.append((substring(g, 0, sp), name))
            continue
        if i < 0 or not ws[i]:
            continue
        creek_lines.append((g, name))
    creek_lines = add_unmapped_channels(G, ws, creek_lines)
    build_creeks(creek_lines, G, G, outlet_pt)

    # ------------------------------------------------------------ storm sewers
    build_storm(G, ws, ws_poly.buffer(150))

    # ------------------------------------------------------------ subcatchments
    build_subcatchments(G, ws)


#: Where at least this much land drains, there is a channel even if NHD doesn't map one.
CHANNEL_AC = 35.0


def add_unmapped_channels(G: "Grid", ws: np.ndarray, lines: list) -> list:
    """Swales and small channels above the mapped streams, traced on the lidar, joined into the network."""
    acc_ac = G.acc * G.res ** 2 / 43560.0
    mapped = rasterize([(g.buffer(60), 1) for g, _ in lines], out_shape=(G.h, G.w), transform=G.T, all_touched=True).ravel().astype(bool)
    S = (acc_ac >= CHANNEL_AC) & ws & ~mapped
    has_up = np.zeros(G.h * G.w, bool)
    idx = np.where(S)[0]
    r = G.rec[idx]
    has_up[r[(r >= 0)][S[r[r >= 0]]]] = True
    heads = idx[~has_up[idx]]
    visited = np.zeros(G.h * G.w, bool)
    paths = []
    for h in sorted(heads, key=lambda i: -acc_ac[i]):
        cells = []
        i = int(h)
        while i >= 0 and S[i] and not visited[i]:
            visited[i] = True
            cells.append(i)
            i = int(G.rec[i])
        if i >= 0:
            cells.append(i)  # where it joins: a mapped stream or an earlier channel
        if len(cells) * G.res < 250:
            continue
        paths.append([G.xy(c) for c in cells])
    new = [(smooth_line(p, tol=8.0), "unmapped") for p in paths]
    # join: each channel's end splits the line it flows into
    allg = [g for g, _ in lines] + [g for g, _ in new]
    names = [n for _, n in lines] + [n for _, n in new]
    for k in range(len(lines), len(allg)):
        end = Point(allg[k].coords[-1])
        best, bd = None, 80.0
        for j, g in enumerate(allg):
            if j >= k and j < len(lines) + len(new):
                continue  # only a mapped stream or a channel traced before this one (no loops)
            d = g.distance(end)
            if d < bd:
                best, bd = j, d
        if best is None:
            continue
        g = allg[best]
        sp = g.project(end)
        q = g.interpolate(sp)
        c = list(allg[k].coords)
        c[-1] = (q.x, q.y)
        allg[k] = LineString(c)
        if 5 < sp < g.length - 5:
            allg[best] = substring(g, 0, sp)
            allg.append(substring(g, sp, g.length))
            names.append(names[best])
    total = sum(g.length for g, _ in new) / 5280
    print(f"  unmapped channels (≥{CHANNEL_AC:g} ac, traced on the lidar): {len(new)}, {total:.1f} mi")
    return list(zip(allg, names))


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
    # A braided reach can close on itself; a link from a node to the same node carries nothing.
    links[:] = [l for l in links if l["from"] != l["to"]]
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

    sys.setrecursionlimit(max(sys.getrecursionlimit(), 10000))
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
    # No creek bed below the outlet's: a quarry pit beside a creek would otherwise drag every
    # node downstream of it below the mouth.
    floor = next((v["bed"] for v in nodes.values() if v.get("outlet")), -1e9) - 1.0

    def inv(n: str) -> float:
        if n in done:
            return done[n]
        v = max(nodes[n]["bed"], floor) - (1.0 if nodes[n]["creek"] in ("VC", "LR") else 0.5)
        done[n] = v  # provisional, so a braided (looped) reach can't recurse forever
        for l in ups[n]:
            v = min(v, inv(l["from"]) - 0.0005 * max(l["geom"].length, 1.0))
        done[n] = v
        return v

    sys.setrecursionlimit(max(sys.getrecursionlimit(), 10000))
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
    # the section ends where the valley wall is 15 ft above the bed: no flood here goes higher
    top = zmin + 15.0
    left = next((j for j in range(k, -1, -1) if z[j] >= top), 0)
    right = next((j for j in range(k, len(z)) if z[j] >= top), len(z) - 1)
    z, sta = z[left:right + 1].copy(), sta[left:right + 1]
    k -= left
    z[0], z[-1] = max(z[0], top), max(z[-1], top)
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
    creek_links = [l for l in links if l["kind"] in ("channel", "culvert")]
    shapes_ = [(l["geom"].buffer(6), k + 1) for k, l in enumerate(creek_links)]
    cr = rasterize(shapes_, out_shape=(G5.h, G5.w), transform=G5.T, all_touched=True).ravel()
    cap[cr > 0] = -cr[cr > 0]  # negative = creek

    def trace_to_creek(x: float, y: float, max_ft: float = 15000.0):
        i = G5.cell(x, y)
        if i < 0:
            return None
        dist = 0.0
        path = [i]
        while i >= 0 and dist <= max_ft:
            if cap[i] < 0:
                l = creek_links[-int(cap[i]) - 1]
                hx, hy = G5.xy(i)
                s_hit = l["geom"].project(Point(hx, hy))
                # the nearer end of the reach; the downstream end if the upstream one is higher than here
                n = l["from"] if s_hit < 0.5 * l["geom"].length else l["to"]
                if n == l["from"] and nodes[l["from"]]["bed"] > G5.ground(x, y) - 1.0:
                    n = l["to"]
                    dist += max(0.0, l["geom"].length - s_hit)
                if nodes[n]["kind"] == "outfall":  # only the creek may enter the model's outlet
                    n = l["from"]
                return n, dist, i, path
            j = G5.rec[i]
            if j < 0:
                return None
            dist += G5.step(i, j)
            i = int(j)
            path.append(i)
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
        nid = add_struct(p, pr, "outfall_pt", "OF")
        k = max(1, int(20 / G5.sampler.res))
        S = G5.sampler
        r0, c0 = int((S.T.f - p.y) / S.res), int((p.x - S.T.c) / S.res)
        win = S.raw[max(0, r0 - k):r0 + k + 1, max(0, c0 - k):c0 + k + 1]
        if win.size and not np.isnan(win).all():
            nodes[nid]["ground"] = max(nodes[nid]["ground"], float(np.nanpercentile(win, 80)))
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


def raise_system(sink: str, need: float, into) -> None:
    """Lift a storm system so its outfall is not below the creek bed, as far as the cover allows."""
    seen, stack = set(), [sink]
    while stack:
        n = stack.pop()
        if n in seen:
            continue
        seen.add(n)
        for l in into[n]:
            stack.append(l["from"])
    margin = need
    for n in seen:
        v = nodes[n]
        crown = max([l["d"] / 12 for l in into[n]] + [0.0])
        margin = min(margin, v["ground"] - 1.0 - (v["inv"] + crown))
    shift = max(0.0, margin)
    if shift <= 0:
        return
    for n in seen:
        nodes[n]["inv"] += shift
        for l in into[n]:
            l["inv_in"] += shift
            l["inv_out"] += shift


def path_geom(start, cells, end, G) -> LineString:
    """An outlet channel's line: from the structure, along the traced flow path, to the creek node."""
    pts = [start] + [G.xy(i) for i in cells[1:-1]] + [end]
    if len(pts) < 3:
        return LineString([start, end])
    g = smooth_line(pts, tol=8.0)
    c = list(g.coords)
    c[0], c[-1] = start, end
    return LineString(c)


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
def build_subcatchments(G: Grid, ws: np.ndarray) -> None:
    """Every cell of the watershed drains to the first inlet, basin or creek reach on its flow path."""
    n = G.h * G.w
    cap = np.zeros(n, dtype=np.int64)
    ids: list[str] = [""]

    def lab_of(nid: str) -> int:
        ids.append(nid)
        return len(ids) - 1

    # creeks (lowest priority), inlets, then basins
    creek_shapes = [(l["geom"].buffer(6), lab_of(l["from"])) for l in links if l["kind"] in ("channel", "culvert")]
    cr = rasterize(creek_shapes, out_shape=(G.h, G.w), transform=G.T, all_touched=True).ravel()
    cap[cr > 0] = cr[cr > 0]
    inl = [(Point(v["x"], v["y"]).buffer(INLET_CAPTURE_FT), lab_of(k)) for k, v in nodes.items() if v["kind"] == "inlet"]
    if inl:
        ir = rasterize(inl, out_shape=(G.h, G.w), transform=G.T, all_touched=True).ravel()
        small = G.acc * G.res ** 2 / 43560.0 <= INLET_MAX_AC
        take = (ir > 0) & small
        cap[take] = ir[take]
    bs = [(v["poly"], lab_of(k)) for k, v in nodes.items() if v["kind"] == "basin"]
    if bs:
        br = rasterize(bs, out_shape=(G.h, G.w), transform=G.T, all_touched=True).ravel()
        cap[br > 0] = br[br > 0]

    lab = np.zeros(n, dtype=np.int64)
    rec = G.rec
    for i in G.order[::-1]:  # downstream first
        if cap[i]:
            lab[i] = cap[i]
        else:
            r = rec[i]
            lab[i] = lab[r] if r >= 0 else 0
    lab[~ws] = 0
    # flow length to each label's outlet
    dist = np.zeros(n)
    for i in G.order[::-1]:
        r = rec[i]
        if r >= 0 and lab[r] == lab[i] and not cap[i]:
            dist[i] = dist[r] + G.step(i, r)
    gy, gx = np.gradient(np.nan_to_num(G.raw, nan=float(np.nanmean(G.raw))), G.res)
    slope = np.hypot(gx, gy).ravel() * 100

    # vectorise: one subcatchment per connected piece of each label
    arr = lab.reshape(G.h, G.w).astype(np.int32)
    pieces = defaultdict(list)
    for geom, val in shapes(arr, mask=arr > 0, transform=G.T, connectivity=4):
        pieces[int(val)].append(shape(geom))
    cell_ac = G.res ** 2 / 43560.0
    lab2d = lab.reshape(G.h, G.w)
    for val, ps in pieces.items():
        target = ids[val]
        kind = nodes[target]["kind"]
        prefix = "S_" if kind == "inlet" else "SB_" if kind == "basin" else "SD_"
        u = unary_union(ps)
        parts = sorted(getattr(u, "geoms", [u]), key=lambda q: -q.area)
        total = sum(q.area for q in parts) / 43560.0
        keep = [q for q in parts if q.area / 43560.0 >= max(0.03, 0.05 * total)] or parts[:1]
        dropped = total - sum(q.area for q in keep) / 43560.0
        for k, q in enumerate(keep):
            x0, y0, x1, y1 = q.bounds
            c0, c1 = max(0, int((x0 - G.T.c) / G.res) - 1), min(G.w, int((x1 - G.T.c) / G.res) + 2)
            r0, r1 = max(0, int((G.T.f - y1) / G.res) - 1), min(G.h, int((G.T.f - y0) / G.res) + 2)
            wt = rasterio.transform.from_origin(G.T.c + c0 * G.res, G.T.f - r0 * G.res, G.res, G.res)
            sub = rasterize([(q, 1)], out_shape=(r1 - r0, c1 - c0), transform=wt).astype(bool) & (lab2d[r0:r1, c0:c1] == val)
            rr, cc = np.nonzero(sub)
            m = (rr + r0) * G.w + (cc + c0)
            cells = int(m.size)
            if cells < 3:
                continue
            area_ac = cells * cell_ac + (dropped if k == 0 else 0.0)
            if area_ac < 0.02:
                continue
            L = float(dist[m].max()) + G.res
            poly = Polygon(q.exterior).buffer(G.res * 0.9, join_style="round").buffer(-G.res * 0.9, join_style="round")
            if poly.geom_type == "MultiPolygon":
                poly = max(poly.geoms, key=lambda z: z.area)
            poly = Polygon(poly.exterior).simplify(G.res * 0.6)
            if not poly.is_valid or poly.area <= 0:
                poly = Polygon(q.exterior).simplify(G.res * 0.5)
            sid = f"{prefix}{target}" + ("" if k == 0 else f"_{chr(98 + k - 1)}")
            subcatchments[sid] = {
                "outlet": target, "area": area_ac, "width": max(20.0, area_ac * 43560 / max(L, 50.0)),
                "slope": float(np.clip(np.nanmean(slope[m]), 0.5, 20.0)), "poly": poly, "kind": "detailed" if kind != "creek" else "direct",
            }
    tot = sum(s["area"] for s in subcatchments.values())
    print(f"  subcatchments: {len(subcatchments)} covering {tot:,.0f} ac")


# ---------------------------------------------------------------- hydraulics
def design(imperv: dict[str, float]) -> None:
    """Pipe sizes (rational method), inverts, culverts, basins, creek sections."""
    G5 = globals()["_G5"]
    # contributing CA and time of concentration per node
    ca = defaultdict(float)
    for sid, s in subcatchments.items():
        c = 0.30 + 0.65 * imperv.get(sid, 50.0) / 100.0  # HSG C/D soils on rolling ground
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
            # steep ground: the pipe runs at the steepest allowed slope and this manhole drops
            # (incoming pipes enter above its invert), so the pipe keeps its cover downstream
            if l["inv_in"] - l["inv_out"] > MAX_SLOPE * l["length"]:
                drop = min(l["inv_in"] - (l["inv_out"] + MAX_SLOPE * l["length"]), 6.0)  # at most a 6 ft drop; steeper pipe for the rest
                v["inv"] -= drop
                l["inv_in"] = v["inv"]
    for l in pipes:
        if not l["tree"] and "inv" in nodes[l["to"]] and nodes[l["to"]]["inv"] > nodes[l["from"]]["inv"]:
            # a loop pipe runs from the higher end to the lower one
            l["from"], l["to"] = l["to"], l["from"]
            l["geom"] = LineString(list(l["geom"].coords)[::-1])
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
        cn, dist, _, path = v["to_creek"]
        cinv = nodes[cn]["inv"]
        L = max(40.0, dist)
        need = cinv + 0.25 - v["inv"]
        if need > 0:
            raise_system(n, need, into)
        # still below the bed: the channel runs down along the creek to where it can drain
        hops = 0
        while v["inv"] < nodes[cn]["inv"] + 0.1 and hops < 30:
            nxt = [l for l in links if l["kind"] in ("channel", "culvert") and l["from"] == cn]
            if not nxt or nodes[nxt[0]["to"]]["kind"] == "outfall":
                break
            L += nxt[0]["geom"].length
            path = path + [G5.cell(nodes[nxt[0]["to"]]["x"], nodes[nxt[0]["to"]]["y"])]
            cn = nxt[0]["to"]
            hops += 1
        cinv = nodes[cn]["inv"]
        up_inv = v["inv"]
        dn_inv = max(cinv, min(up_inv - 0.001 * L, cinv + 0.5))  # down the land to just above the creek bed
        lid = f"OC_{n}"
        near = dist < 60
        links.append({
            "id": lid, "kind": "outlet_channel", "from": n, "to": cn, "length": L, "inv_in": up_inv, "inv_out": dn_inv,
            "geom": path_geom((v["x"], v["y"]), path, (nodes[cn]["x"], nodes[cn]["y"]), G5), "near": near,
            "bottom": max(4.0, 2.0 * max([l["d"] / 12 for l in into[n]] or [2.0])), "depth": 3.0,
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
        if round(maxd, 2) > round(pts_[-1][0], 2):  # equal after rounding would repeat a depth
            pts_.append((maxd, A))
        # incoming pipes must not end below the basin floor
        inv = min(inv, min([l["inv_out"] for l in links if l.get("to") == n and "inv_out" in l] or [inv]))
        v["inv"] = inv
        v["maxd"] = maxd
        cid = f"STAGE_{n}"
        curves[cid] = ("Storage", [(round(d, 2), round(a, 0)) for d, a in pts_])
        v["curve"] = cid
        ca_all = max(acc_ca.get(n, 0.0), ca.get(n, 0.0))
        da = ca_all / 0.6 + 1.0
        q_rel = 0.3 * da
        h = maxd / 2
        d_or = math.sqrt(4 * q_rel / (0.61 * math.sqrt(2 * 32.2 * h)) / math.pi) * 12
        d_or = float(np.clip(round(d_or), 4, 24))
        # outlet structure node at the edge, then a pipe or channel onward
        ex, ey = G5.xy(v.get("exit_cell", 0))
        bo = f"{n}_OUT"
        nodes[bo] = {"x": ex, "y": ey, "ground": G5.ground(ex, ey), "kind": "junction", "inv": inv - 0.25}
        links.append({"id": f"OR_{n}", "kind": "orifice", "from": n, "to": bo, "offset": inv, "d": d_or})
        q100 = ca_all * 6.4  # 100-year, 10-minute Atlas 14 intensity
        links.append({"id": f"SP_{n}", "kind": "weir", "from": n, "to": bo, "crest": inv + maxd - 1.5, "length": float(np.clip(q100 / 3.1, 6, 80))})
        cn, dist, _, path = v["to_creek"]
        L = max(40.0, dist)
        cinv = nodes[cn]["inv"]
        if cinv + 0.5 > inv:  # a pit below its receiving creek: the outlet sits above the creek bed
            o = cinv + 0.5
            v["maxd"] = max(maxd, o - inv + 3.0)
            nodes[bo]["inv"] = o - 0.25
            for lk in links:
                if lk["id"] == f"OR_{n}":
                    lk["offset"] = o
                elif lk["id"] == f"SP_{n}":
                    lk["crest"] = max(lk["crest"], o + 1.5)
            descriptions[n] = "Detention basin below its receiving creek: water under the outlet stays as dead storage"
            inv_bo = o - 0.25
        else:
            inv_bo = inv - 0.25
        links.append({
            "id": f"OC_{n}", "kind": "outlet_channel", "from": bo, "to": cn, "length": L, "inv_in": inv_bo,
            "inv_out": max(cinv, min(inv_bo - 0.001 * L, cinv + 0.5)),
            "geom": path_geom((ex, ey), path, (nodes[cn]["x"], nodes[cn]["y"]), G5), "near": False,
            "bottom": float(np.clip(q100 / 3.1 / 3, 4, 30)), "depth": 3.0,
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
    # no link end below its node's invert (loops can lift a node after its pipes were set)
    for l in links:
        if l["kind"] in ("pipe", "outlet_channel"):
            l["inv_in"] = max(l["inv_in"], nodes[l["from"]]["inv"])
            if l["to"] in nodes and "inv" in nodes[l["to"]]:
                l["inv_out"] = max(l["inv_out"], nodes[l["to"]]["inv"])
    # node depths: to the ground, and never below the top of a link that ends there
    for n, v in nodes.items():
        if v["kind"] != "basin":
            v["maxd"] = max(3.0, v["ground"] - v["inv"])
    for l in links:
        k = l["kind"]
        full = (l["d"] / 12 if k == "pipe" else transects[l["transect"]]["zmax"] if k == "channel" else l["height"] if k == "culvert"
                else (3.0 if l.get("near") else l.get("depth", 2.5)) if k == "outlet_channel" else None)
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
            v["maxd"] = max(v["maxd"], l["crest"] + 4.0 - v["inv"] + 0.01)


# ---------------------------------------------------------------- writing
def pad(v: object, width: int) -> str:
    s = str(v)
    return s.ljust(width) if len(s) < width else s + " "


def f2(v: float) -> str:
    return f"{v:.2f}"


def write_inp(path: Path, imperv: dict | None = None, infil: dict | None = None, culvert_scale: dict | None = None, title_extra: str = "", rain_in: float | None = None) -> None:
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
        ("REPORT_STEP", "00:15:00"), ("WET_STEP", "00:01:00"), ("DRY_STEP", "01:00:00"), ("ROUTING_STEP", "0:00:05"), ("RULE_STEP", "00:00:00"),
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
                a(pad(l["id"], 22) + f"TRAPEZOIDAL  {l.get('depth', 2.5):g}  {l.get('bottom', 4.0):.0f}  3  3  1")
        elif k == "channel":
            a(pad(l["id"], 22) + "IRREGULAR  " + pad(l["transect"], 22) + "0  0  0  1")
        elif k == "culvert":
            sc = culvert_scale.get(l["id"], 1.0)
            a(pad(l["id"], 22) + "RECT_CLOSED  " + pad(f"{l['height']:.1f}", 6) + pad(f"{l['width'] * sc:.1f}", 6) + "0  0  " + f"{l['barrels']}  9")
        elif k == "orifice":
            a(pad(l["id"], 22) + "CIRCULAR  " + f"{l['d'] / 12:.3f}  0  0  0")
        elif k == "weir":
            a(pad(l["id"], 22) + "RECT_OPEN  " + f"4  {l['length']:.1f}  0  0")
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
    for row in rain_rows(rain_in or STORM_DEPTHS[10]):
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
        import time

        for attempt in range(4):
            try:
                site_data_service.download_dem(10.0)
                break
            except Exception as e:  # noqa: BLE001 — the public service hiccups; keep any DEM already there
                print(f"  3DEP for the project: {e}; retrying" if attempt < 3 else f"  3DEP for the project: {e}; keeping the existing file")
                time.sleep(15 * (attempt + 1))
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


#: Layers shipped with the example (GeoJSON, lon/lat) …
GIS_LAYERS = (
    ("watershed.geojson", "Valley Creek watershed (traced from USGS 3DEP)", True, {"color": "#0ea5e9", "fill_opacity": 0, "line_width": 2}),
    ("streams.geojson", "Streams (USGS NHD)", True, {"color": "#38bdf8", "line_width": 2.5, "label_field": "name"}),
    ("detention_basins.geojson", "Detention basins (county inventory)", True, {"color": "#16a34a", "fill_opacity": 0.25, "line_width": 1}),
    ("storm_pipes.geojson", "Storm pipes, as published (Chester County)", False, {"color": "#8b5cf6", "line_width": 1.5}),
    ("storm_inlets.geojson", "Inlets, as published (Chester County)", False, {"color": "#2a9d8f", "point_radius": 3}),
    ("storm_outfalls.geojson", "MS4 outfalls, as published (Chester County)", False, {"color": "#e4572e", "point_radius": 4, "label_field": "id"}),
    ("soils.geojson", "Soils, hydrologic group (NRCS SSURGO)", False, {"color": "#a16207", "fill_opacity": 0.15, "line_width": 1, "label_field": "hsg"}),
)
#: … and live map services, drawn straight from the public servers.
WEB_LAYERS = (
    ("Lidar hillshade (USGS 3DEP)", {"kind": "xyz", "url": "https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}"}, False, 0.5),
    ("Impervious surface (NLCD 2021)", {"kind": "wms", "url": "https://www.mrlc.gov/geoserver/mrlc_display/wms", "wms_layers": "mrlc_display:NLCD_2021_Impervious_L48"}, False, 0.6),
    ("FEMA flood hazard zones (NFHL)", {"kind": "arcgis", "url": "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer?layers=show:28"}, False, 0.55),
    ("Parcels (Chester County, PASDA)", {"kind": "arcgis", "url": "https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer?layers=show:11"}, False, 0.8),
    ("Buildings (Chester County, PASDA)", {"kind": "arcgis", "url": "https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer?layers=show:14"}, False, 0.8),
)


def gis_files() -> None:
    vg = VIEWER / "gis"
    shutil.rmtree(vg, ignore_errors=True)
    vg.mkdir(parents=True, exist_ok=True)
    to_ll = lambda g: shp_transform(g, lambda c: np.column_stack(TO_LL.transform(c[:, 0], c[:, 1])))  # noqa: E731
    ws_ll = to_ll(globals()["_WS_POLY"])
    keep = lambda f: shape(f["geometry"]).intersects(ws_ll)  # noqa: E731

    def write(name, feats):
        fc = {"type": "FeatureCollection", "features": feats}
        txt = json.dumps(fc, separators=(",", ":"))
        txt = re.sub(r"(\d+\.\d{6})\d+", r"\1", txt)  # ~10 cm is plenty
        (vg / name).write_text(txt)

    def feat(g, props):
        return {"type": "Feature", "properties": props, "geometry": mapping(g)}

    write("watershed.geojson", [feat(ws_ll, {"name": "Valley Creek above the model outlet", "acres": round(globals()["_WS_POLY"].area / 43560)})])
    write("streams.geojson", [feat(shape(f["geometry"]), {"name": f["properties"].get("gnis_name") or ""}) for f in load_fc("nhd_flowlines") if keep(f)])
    write("detention_basins.geojson", [feat(shape(f["geometry"]), {"id": f["properties"].get("FACILITYID") or "", "type": f["properties"].get("BASIN_TYPE") or "", "note": f["properties"].get("COMMENTS") or ""}) for f in load_fc("storm_detention") if keep(f)])
    write("storm_pipes.geojson", [feat(shape(f["geometry"]), {"id": f["properties"].get("FACILITYID") or "", "provider": f["properties"].get("PROVIDER") or ""}) for f in load_fc("storm_gravity_mains") if keep(f)])
    write("storm_inlets.geojson", [feat(shape(f["geometry"]), {"id": f["properties"].get("FACILITYID") or "", "type": f["properties"].get("INLETTYPE") or ""}) for f in load_fc("storm_inlets") if keep(f)])
    write("storm_outfalls.geojson", [feat(shape(f["geometry"]), {"id": f["properties"].get("FACILITYID") or "", "diameter_in": f["properties"].get("DIAMETER"), "material": f["properties"].get("MATERIAL") or "", "type": f["properties"].get("OUTFALL_TYPE") or ""}) for f in load_fc("storm_discharge_points") if keep(f)])
    soils = json.loads((OUT / "site-data" / "ssurgo_soils.geojson").read_text())
    feats = []
    for f in soils["features"]:
        g = shape(f["geometry"])
        if abs(g.bounds[0]) > 360:  # stored in the project CRS
            g = to_ll(g)
        if g.intersects(ws_ll):
            pr = f["properties"]
            feats.append(feat(g.intersection(ws_ll).simplify(0.00002), {"hsg": pr.get("hsg") or "", "name": pr.get("muname") or ""}))
    write("soils.geojson", feats)


def gis() -> None:
    from app.services.gis_service import gis_service
    from app.services.project_service import project_service

    shutil.rmtree(OUT / "gis", ignore_errors=True)
    project_service.open_project(str(OUT))
    for fname, name, visible, style in GIS_LAYERS:
        layer = gis_service.ingest_vector(str(VIEWER / "gis" / fname), name=name)
        gis_service.patch_layer(layer["id"], {"visible": visible, "style": style})
    for name, web, visible, opacity in WEB_LAYERS:
        layer = gis_service.add_web_layer(name, web)
        gis_service.patch_layer(layer["id"], {"visible": visible, "opacity": opacity})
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
    (OUT / "saturday-swmm-project.json").write_text(json.dumps({"crs": "EPSG:2272"}, indent=2) + "\n")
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
    # Check against USGS: the outlet's peak in the 2-, 10- and 100-year storms vs the regression.
    if "--no-run" not in sys.argv:
        validate(imperv, infil)
    # Scenario: the crossroads culverts replaced with twice the opening.
    rpt = (OUT / f"{NAME}.rpt").read_text()
    over = {m.group(1): float(m.group(2)) for m in re.finditer(r"^\s+RD_(\S+)\s+WEIR\s+([\d.]+)", rpt, re.M)}
    cross = sorted(c for c, q in over.items() if q > 5.0)
    sc = OUT / "scenarios" / "culverts"
    sc.mkdir(parents=True, exist_ok=True)
    write_inp(sc / f"{NAME}.inp", imperv, infil, culvert_scale={c: 2.5 for c in cross},
              title_extra=f"Scenario: the {len(cross)} culverts whose roads overtop in the 10-year storm rebuilt 2.5 times as wide (assumed).")
    if "--no-run" not in sys.argv:
        run(sc / f"{NAME}.inp")
        print(f"ran culverts scenario: {len(cross)} culverts upsized")
    (OUT / "scenarios.json").write_text(json.dumps({
        "version": 1,
        "scenarios": [
            {"id": "base", "name": "Existing system", "parent": None, "inp": f"{NAME}.inp", "created": "2026-12-02T00:00:00+00:00",
             "description": "The storm sewers, creeks and culverts as they are, with the 10-year 24-hour storm."},
            {"id": "s-culverts", "name": "Upsized culverts", "parent": "base", "inp": f"scenarios/culverts/{NAME}.inp", "created": "2026-12-02T00:00:00+00:00",
             "description": f"The {len(cross)} culverts whose roads overtop in the 10-year storm rebuilt 2.5 times as wide."},
        ],
    }, indent=2))
    gis_files()
    gis()
    storms()
    viewer_files([(OUT, "exton"), (sc, "exton-culverts")])
    print("packaged: app example, site data, storms, GIS layers, viewer files")


def outlet_peak(rpt: Path) -> float:
    m = re.search(r"^\s+VC_OUTLET\s+[\d.]+\s+[\d.]+\s+([\d.]+)", rpt.read_text(), re.M)
    return float(m.group(1)) if m else float("nan")


def validate(imperv: dict, infil: dict) -> None:
    ss = fetch_streamstats()
    tmp = OUT / ".validate"
    tmp.mkdir(exist_ok=True)
    rows = []
    for rp, code in ((2, "PK50AEP"), (10, "PK10AEP"), (100, "PK1AEP")):
        if rp == 10:
            q = outlet_peak(OUT / f"{NAME}.rpt")
        else:
            f = tmp / f"{NAME}_{rp}yr.inp"
            write_inp(f, imperv, infil, rain_in=STORM_DEPTHS[rp])
            run(f)
            q = outlet_peak(f.with_suffix(".rpt"))
        rows.append({"return_period": rp, "rain_in": STORM_DEPTHS[rp], "model_cfs": round(q), "usgs_cfs": ss["peaks_cfs"][code]})
    shutil.rmtree(tmp, ignore_errors=True)
    out = {"outlet": "Valley Creek at the model outlet", "drainage_sq_mi": ss["basin"]["DRNAREA"], "source": ss["source"], "storms": rows,
           "note": "Model: NOAA Atlas 14 24-hour rain on an NRCS Type II distribution. USGS: regional regression on gaged annual peaks."}
    (OUT / "validation.json").write_text(json.dumps(out, indent=2) + "\n")
    for r_ in rows:
        print(f"  {r_['return_period']:>3}-year: model {r_['model_cfs']:,} cfs, USGS regression {r_['usgs_cfs']:,} cfs ({r_['model_cfs'] / r_['usgs_cfs'] - 1:+.0%})")


def from_g5() -> None:
    globals()["_G5"] = _G5_CACHE["g"]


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
