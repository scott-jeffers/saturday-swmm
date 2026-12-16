"""Build the citywide Philadelphia example: every sewershed, creek, interceptor and plant in the city.

    python scripts/build_philly_citywide_example.py            # build from cached data and run
    python scripts/build_philly_citywide_example.py --fetch    # download the public data again
    python scripts/build_philly_citywide_example.py --no-run   # write the model, skip the run
    python scripts/build_philly_citywide_example.py --run-only # run the committed model and package it

One SWMM model of all of Philadelphia (135 square miles), skeletonized so a storm runs in
seconds. What is real and what is assumed:

* Real (public data): PWD's 176 combined-sewer sewersheds and the combined sewer service area;
  PWD's combined, separate-storm and plant outfalls; the city limits and PWD's major watersheds;
  PWD's creek centrelines; 9,000+ green stormwater infrastructure systems (PWD GSI SMP types);
  USGS 3DEP ground (1/3 arc-second, averaged to 50 ft); NLCD 2021 imperviousness; USGS WBD
  watersheds upstream of the city; the NOAA Philadelphia tide gauge (8545240); the three water
  pollution control plants and their capacities from PWD's Long Term Control Plan Update.
* Assumed (the sewers themselves are not public): every pipe, its route, size, depth and slope;
  the interceptors' routes; regulator, pump and wet-well sizes; dry-weather flows (shared out
  from each plant's average flow by area); creek channel shapes; the storm.

What's in it: subcatchments built from city blocks around each sewer, snapped into one clean
coverage of the city (parks and creek valleys far from sewers drain to the creeks), combined trunk sewers
with brick horseshoe sections, regulators (a dry-weather outlet orifice and an overflow weir)
on every combined sewershed, CSO outfalls with tide gates, interceptors along the Delaware,
Schuylkill, Cobbs, Tacony-Frankford and Pennypack to the three plants, plant influent pump
stations and the Central Schuylkill pumping station with control rules, separate storm sewers
draining to the creeks, separate sanitary interceptors with RDII, creeks as natural channels
(cross-sections cut from the terrain) fed by their watersheds upstream of the city, GSI as
storage-node LIDs (tree trenches, rain gardens) and subcatchment LIDs (green roofs, porous
paving, cisterns), smart regulator and GSI rules, dry-weather flow patterns, TSS and E. coli,
nine rain gauges carrying a storm cell across the city, and the Delaware tide on every
tidal outfall.

Outputs: ``examples/Philadelphia_Citywide`` (app).
"""

from __future__ import annotations

import json
import os
import math
import shutil
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "examples" / "Philadelphia_Citywide"
SRC = OUT / "source"
NAME = "Philadelphia_Citywide"
VIEWER = REPO / "frontend" / "public" / "examples" / "philly-citywide"
FETCH = "--fetch" in sys.argv
RUN = "--no-run" not in sys.argv

CRS = "EPSG:2272"
H = {"User-Agent": "Saturday-SWMM example builder (https://saturday-swmm.com)"}
PHL = "https://services.arcgis.com/fLeGjb7u4uXqeF9q/ArcGIS/rest/services"
NOAA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
TIDE_STATION = "8545240"
#: The terrain grid, EPSG:2272 ft: the city and its upstream creek valleys.
DEM_BOX = (2650000.0, 195000.0, 2755000.0, 310000.0)
DEM_RES = 50.0
NLCD_BOX = (2600000.0, 195000.0, 2760000.0, 340000.0)
CONED = ("/vsicurl/https://noaa-nos-coastal-lidar-pds.s3.amazonaws.com/dem/NewJersey_Delaware_Coned_Topobathy_DEM_2015_5040/"
         "NewJersey_Delaware_Coned_Topobathy_DEM_2015_EPSG-26918.vrt")
WBD_ZIP = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Hydrography/WBD/HU2/GDB/WBD_02_HU2_GDB.zip"
#: Creeks modelled as 1D channels, upstream to downstream (PWD creek names), and the WBD
#: HUC12s upstream of the city that feed each one.
CREEKS = {
    "Wissahickon": (["Wissahickon Creek"], ["020402030901", "020402030902"]),
    "Pennypack": (["Pennypack Creek"], ["020402020303", "020402020304"]),
    "Poquessing": (["Poquessing Creek"], ["020402020301"]),
    "Tacony": (["Tookany Creek", "Tacony Creek", "Frankford Creek"], ["020402020402"]),
    "Cobbs": (["Cobbs Creek"], ["020402020504"]),
}
#: Gauged median flows at the creek mouths (cfs), rounded from USGS annual statistics: the
#: dry-weather baseflow entering at each creek's head.
BASEFLOW = {"Wissahickon": 50.0, "Pennypack": 45.0, "Poquessing": 12.0, "Tacony": 18.0, "Cobbs": 15.0}

# ---------------------------------------------------------------- downloads


def _get(url: str, params: dict | None = None, timeout: int = 180) -> bytes:
    full = url + ("?" + urllib.parse.urlencode(params) if params else "")
    for k in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(full, headers=H), timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001  (public servers drop connections now and then)
            if k == 5:
                raise
            print(f"  retry ({e})")
            time.sleep(5 + 5 * k)
    raise RuntimeError


def phl_layer(service: str, fields: str = "*", where: str = "1=1", offset_ft: float | None = None) -> list[dict]:
    """Every feature of a City of Philadelphia hosted layer, as GeoJSON in EPSG:2272."""
    out: list[dict] = []
    off = 0
    while True:
        p = {"where": where, "outFields": fields, "outSR": "2272", "f": "geojson", "resultOffset": off,
             "resultRecordCount": 2000, "orderByFields": "objectid"}
        if offset_ft:
            p["maxAllowableOffset"] = offset_ft
        fs = json.loads(_get(f"{PHL}/{service}/FeatureServer/0/query", p))["features"]
        out += [f for f in fs if f.get("geometry")]
        off += len(fs)
        if len(fs) < 2000:
            return out


def write_fc(path: Path, feats: list[dict]) -> None:
    path.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))


def read_fc(name: str) -> list[dict]:
    return json.loads((SRC / name).read_text())["features"]


def fetch_city() -> None:
    from shapely.geometry import mapping, shape
    from shapely.ops import linemerge, unary_union

    SRC.mkdir(parents=True, exist_ok=True)

    def simp(fs: list[dict], tol: float, keep: tuple[str, ...]) -> list[dict]:
        return [{"type": "Feature", "properties": {k: f["properties"].get(k) for k in keep},
                 "geometry": mapping(shape(f["geometry"]).simplify(tol, preserve_topology=True))} for f in fs]

    write_fc(SRC / "sewersheds.geojson", simp(phl_layer("Sewersheds"), 10, ("cso_outfalls",)))
    write_fc(SRC / "combined_area.geojson", simp(phl_layer("Combined_Sewer_Service_Area"), 10, ("type",)))
    write_fc(SRC / "city_limits.geojson", simp(phl_layer("City_Limits"), 10, ()))
    write_fc(SRC / "watersheds.geojson", simp(phl_layer("Major_Watersheds_Phila"), 20, ("watershed", "watershed_name")))
    outs = phl_layer("OUTFALLS", "objectid,outfall_type,year_installed")
    write_fc(SRC / "outfalls.geojson", [{"type": "Feature", "properties": {"type": f["properties"]["outfall_type"]},
                                         "geometry": {"type": "Point", "coordinates": [round(c, 1) for c in f["geometry"]["coordinates"]]}}
                                        for f in outs if f["properties"]["outfall_type"] in ("COM", "SEP", "PLT")])
    # The creeks' main stems, one line each.
    arcs = phl_layer("Hydrographic_Features_Arc", "objectid,creek_name")
    stems = []
    for key, (names, _) in CREEKS.items():
        for nm in names:
            lines = [shape(f["geometry"]) for f in arcs if f["properties"]["creek_name"] == nm]
            merged = linemerge(unary_union(lines))
            parts = list(getattr(merged, "geoms", [merged]))
            stems.append({"type": "Feature", "properties": {"creek": key, "name": nm},
                          "geometry": mapping(unary_union(parts).simplify(10))})
    # The two rivers' centrelines, for the interceptors along them.
    for nm in ("Delaware River", "Schuylkill River"):
        lines = [shape(f["geometry"]) for f in arcs if f["properties"]["creek_name"] == nm]
        stems.append({"type": "Feature", "properties": {"creek": nm.split()[0], "name": nm},
                      "geometry": mapping(linemerge(unary_union(lines)).simplify(20))})
    write_fc(SRC / "creeks.geojson", stems)
    # Green stormwater infrastructure: one row per system (its footprint's centre and area).
    gsi = phl_layer("GSI_SMP_TYPES", "objectid,gsi_system_type,status,year_installed", offset_ft=None)
    rows = ["x,y,type,status,year,area_ft2"]
    for f in gsi:
        g = shape(f["geometry"])
        if g.is_empty:
            continue
        c = g.representative_point()
        p = f["properties"]
        rows.append(f"{c.x:.0f},{c.y:.0f},{p['gsi_system_type']},{p['status'] or ''},{p['year_installed'] or ''},{g.area:.0f}")
    (SRC / "gsi_systems.csv").write_text("\n".join(rows) + "\n")
    print(f"  city layers: {len(outs)} outfalls, {len(gsi)} GSI systems")


def fetch_terrain() -> None:
    """USGS 3DEP 1/3 arc-second, averaged to DEM_RES ft in EPSG:2272, stored as 0.1 ft integers."""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject, transform_bounds

    x0, y0, x1, y1 = DEM_BOX
    w, h = math.ceil((x1 - x0) / DEM_RES), math.ceil((y1 - y0) / DEM_RES)
    T = from_origin(x0, y1, DEM_RES, DEM_RES)
    dst = np.full((h, w), np.nan, dtype="float32")
    for t in ("n40w076", "n41w076", "n40w075", "n41w075"):
        u = f"/vsicurl/https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/{t}/USGS_13_{t}.tif"
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(u) as s:
            b = transform_bounds(CRS, s.crs, x0 - 500, y0 - 500, x1 + 500, y1 + 500)
            win = s.window(*b).intersection(rasterio.windows.Window(0, 0, s.width, s.height)).round_offsets().round_lengths()
            a = s.read(1, window=win, masked=True).filled(np.nan).astype("float32")
            tmp = np.full_like(dst, np.nan)
            reproject(a, tmp, src_transform=s.window_transform(win), src_crs=s.crs, src_nodata=np.nan,
                      dst_transform=T, dst_crs=CRS, dst_nodata=np.nan, resampling=Resampling.average)
            dst = np.where(np.isnan(dst), tmp, dst)
    ft = np.round(dst / 0.3048 * 10)
    with rasterio.open(SRC / "usgs_3dep_50ft.tif", "w", driver="GTiff", width=w, height=h, count=1, dtype="int16",
                       crs=CRS, transform=T, nodata=-32768, compress="deflate", predictor=2, tiled=True, scale=0.1) as d:
        d.write(np.nan_to_num(ft, nan=-32768).astype("int16"), 1)


def fetch_topobathy() -> None:
    """USGS CoNED New Jersey / Delaware topobathymetric model (2015): the river beds. Read from
    its 16 m overview and averaged to DEM_RES ft in EPSG:2272."""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject, transform_bounds

    x0, y0, x1, y1 = DEM_BOX
    w, h = math.ceil((x1 - x0) / DEM_RES), math.ceil((y1 - y0) / DEM_RES)
    T = from_origin(x0, y1, DEM_RES, DEM_RES)
    dst = np.full((h, w), np.nan, dtype="float32")
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(CONED) as s:
        b = transform_bounds(CRS, s.crs, x0 - 300, y0 - 300, x1 + 300, y1 + 300)
        win = s.window(*b).round_offsets().round_lengths()
        k = 15
        a = s.read(1, window=win, masked=True, out_shape=(int(win.height // k), int(win.width // k)),
                   resampling=Resampling.average).filled(np.nan).astype("float32")
        st = s.window_transform(win) * rasterio.Affine.scale(win.width / a.shape[1], win.height / a.shape[0])
        reproject(a, dst, src_transform=st, src_crs=s.crs, src_nodata=np.nan, dst_transform=T, dst_crs=CRS,
                  dst_nodata=np.nan, resampling=Resampling.average)
    with rasterio.open(SRC / "coned_topobathy_50ft.tif", "w", driver="GTiff", width=w, height=h, count=1, dtype="float32",
                       crs=CRS, transform=T, nodata=np.nan, compress="deflate", predictor=3) as d:
        d.write((np.round(dst / 0.3048 * 10) / 10).astype("float32"), 1)


def fetch_nlcd() -> None:
    from pyproj import Transformer

    t = Transformer.from_crs(CRS, "EPSG:5070", always_xy=True)
    x0, y0, x1, y1 = NLCD_BOX
    xs, ys = zip(*[t.transform(x, y) for x, y in ((x0, y0), (x0, y1), (x1, y0), (x1, y1))])
    q = (f"service=WCS&version=2.0.1&request=GetCoverage&coverageId=mrlc_download__NLCD_2021_Impervious_L48"
         f"&subset=X({min(xs) - 60:.0f},{max(xs) + 60:.0f})&subset=Y({min(ys) - 60:.0f},{max(ys) + 60:.0f})&format=image/geotiff")
    raw = _get("https://www.mrlc.gov/geoserver/ows?" + q, timeout=600)
    if not raw.startswith((b"II*", b"MM\x00*")):
        raise SystemExit("MRLC did not return NLCD")
    (SRC / "nlcd_2021_impervious.tif").write_bytes(raw)


def fetch_upstream() -> None:
    """WBD HUC12s upstream of the city, less the city: what each creek brings in at the city line."""
    import pyogrio
    from shapely.geometry import mapping, shape
    from shapely.ops import unary_union

    zp = Path("/tmp/wbd_02.zip")
    if not zp.exists():
        zp.write_bytes(_get(WBD_ZIP, timeout=1200))
    df = pyogrio.read_dataframe(f"/vsizip/{zp}/WBD_02_HU2_GDB.gdb", layer="WBDHU12", bbox=(-75.6, 39.8, -74.85, 40.35)).to_crs(CRS)
    city = unary_union([shape(f["geometry"]) for f in read_fc("city_limits.geojson")]).buffer(0)
    feats = []
    for key, (_, hucs) in CREEKS.items():
        for _, r in df[df["huc12"].isin(hucs)].iterrows():
            g = r.geometry.difference(city)
            g = max(getattr(g, "geoms", [g]), key=lambda p: p.area)
            if g.area < 43560 * 50:
                continue
            feats.append({"type": "Feature", "properties": {"creek": key, "huc12": r["huc12"], "name": r["name"]},
                          "geometry": mapping(g.simplify(50))})
    write_fc(SRC / "upstream_watersheds.geojson", feats)


def fetch_tide(day: str) -> None:
    d = json.loads(_get(NOAA, {"station": TIDE_STATION, "product": "water_level", "begin_date": day.replace("-", ""),
                               "end_date": day.replace("-", ""), "datum": "NAVD", "units": "english", "time_zone": "lst",
                               "format": "json", "application": "Saturday-SWMM"}))
    rows = [(r["t"], float(r["v"])) for r in d["data"] if r.get("v") not in (None, "")]
    (SRC / "noaa_8545240_tide.json").write_text(json.dumps({"station": TIDE_STATION, "name": "Philadelphia, PA",
                                                           "datum": "NAVD88", "units": "ft", "time_zone": "LST", "rows": rows}))


# ---------------------------------------------------------------- terrain helpers
class Grid:
    """A north-up raster in EPSG:2272 with bilinear and nearest sampling."""

    def __init__(self, path: Path, scale: float = 1.0):
        import rasterio

        with rasterio.open(path) as s:
            self.z = s.read(1).astype("float64")
            nod = s.nodata
            self.T = s.transform
            self.crs = s.crs
        if nod is not None:
            self.z[self.z == nod] = np.nan
        self.z *= scale

    def at(self, x: float, y: float) -> float:
        c = (x - self.T.c) / self.T.a - 0.5
        r = (y - self.T.f) / self.T.e - 0.5
        c0 = int(np.clip(math.floor(c), 0, self.z.shape[1] - 2))
        r0 = int(np.clip(math.floor(r), 0, self.z.shape[0] - 2))
        fc, fr = min(max(c - c0, 0), 1), min(max(r - r0, 0), 1)
        z = self.z
        v = (z[r0, c0] * (1 - fc) * (1 - fr) + z[r0, c0 + 1] * fc * (1 - fr) + z[r0 + 1, c0] * (1 - fc) * fr + z[r0 + 1, c0 + 1] * fc * fr)
        return float(v) if np.isfinite(v) else float(np.nanmean(z[r0:r0 + 2, c0:c0 + 2]))

    def min_near(self, x: float, y: float, radius: float) -> float:
        k = max(1, int(radius / self.T.a))
        c = int((x - self.T.c) / self.T.a)
        r = int((y - self.T.f) / self.T.e)
        w = self.z[max(0, r - k):r + k + 1, max(0, c - k):c + k + 1]
        return float(np.nanmin(w))


def tree_in_polygon(poly, outlet: tuple[float, float], dem: Grid, grid_ft: float, seg_ft: float, span_ft: float, max_branches: int):
    """A dendritic sewer inside ``poly`` draining to ``outlet``, and the area each node serves.

    Rasterize the polygon at ``grid_ft``; grow the tree from the outlet by repeatedly running a
    branch from the cell farthest (along paths inside the polygon) from the tree back to it,
    until every cell is within ``span_ft`` of the tree. Nodes sit every ``seg_ft`` along each
    branch. Returns (nodes [(x, y)], edges [(upstream node, downstream node, [(x, y) path])],
    pieces {node: polygon}).
    """
    import rasterio.features
    from rasterio.transform import from_origin
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import dijkstra
    from shapely.geometry import shape

    x0, y0, x1, y1 = poly.bounds
    x0, y0 = x0 - grid_ft, y0 - grid_ft
    w, h = int((x1 - x0) / grid_ft) + 3, int((y1 - y0) / grid_ft) + 3
    T = from_origin(x0, y0 + h * grid_ft, grid_ft, grid_ft)
    mask = rasterio.features.rasterize([(poly, 1)], out_shape=(h, w), transform=T, all_touched=False).astype(bool)
    if mask.sum() < 4:
        mask = rasterio.features.rasterize([(poly, 1)], out_shape=(h, w), transform=T, all_touched=True).astype(bool)
    idx = -np.ones((h, w), dtype=np.int64)
    rr, cc = np.nonzero(mask)
    idx[rr, cc] = np.arange(len(rr))
    n = len(rr)
    xs = T.c + (cc + 0.5) * grid_ft
    ys = T.f - (rr + 0.5) * grid_ft
    # 8-connected graph; uphill steps cost a little more so trunks follow the valleys.
    zc = np.array([dem.at(x, y) for x, y in zip(xs, ys)])
    src, dst, wt = [], [], []
    for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
        r2, c2 = rr + dr, cc + dc
        ok = (r2 >= 0) & (r2 < h) & (c2 >= 0) & (c2 < w)
        ok[ok] = mask[r2[ok], c2[ok]]
        a = np.nonzero(ok)[0]
        b = idx[r2[ok], c2[ok]]
        d = grid_ft * math.hypot(dr, dc)
        dz = np.abs(zc[a] - zc[b])
        src += [a, b]
        dst += [b, a]
        wt += [d + 20 * dz, d + 20 * dz]
    G = coo_matrix((np.concatenate(wt), (np.concatenate(src), np.concatenate(dst))), shape=(n, n)).tocsr()
    o = int(np.argmin((xs - outlet[0]) ** 2 + (ys - outlet[1]) ** 2))
    # Grow the tree.
    tree_cells = {o}
    branches: list[list[int]] = []
    while True:
        dist, pred = dijkstra(G, indices=sorted(tree_cells), min_only=True, return_predecessors=True)[:2]
        dist[~np.isfinite(dist)] = -1
        far = int(np.argmax(dist))
        # Geometric length of the path, not its cost.
        path = [far]
        while path[-1] not in tree_cells and pred[path[-1]] >= 0:
            path.append(int(pred[path[-1]]))
        length = sum(math.hypot(xs[a] - xs[b], ys[a] - ys[b]) for a, b in zip(path, path[1:]))
        if (branches and length <= span_ft) or len(branches) >= max_branches or len(path) < 2:
            break
        branches.append(path)
        tree_cells.update(path)
    # Nodes: the outlet, each branch's head, its junction with the tree, and every seg_ft.
    node_of: dict[int, int] = {o: 0}
    nodes = [(float(xs[o]), float(ys[o]))]
    edges = []
    for path in branches:
        # path runs head -> junction (a tree cell).
        cum = [0.0]
        for a, b in zip(path, path[1:]):
            cum.append(cum[-1] + math.hypot(xs[a] - xs[b], ys[a] - ys[b]))
        total = cum[-1]
        nseg = max(1, round(total / seg_ft))
        stops = {0, len(path) - 1}
        for k in range(1, nseg):
            stops.add(int(np.argmin(np.abs(np.array(cum) - total * k / nseg))))
        stops = sorted(stops)
        for s in stops:
            cell = path[s]
            if cell not in node_of:
                node_of[cell] = len(nodes)
                nodes.append((float(xs[cell]), float(ys[cell])))
        for s0, s1 in zip(stops, stops[1:]):
            verts = [(float(xs[c]), float(ys[c])) for c in path[s0:s1 + 1]]
            edges.append((node_of[path[s0]], node_of[path[s1]], verts))
    # A junction inside an existing edge splits it, so the network stays a tree of nodes.
    changed = True
    while changed:
        changed = False
        cell_at = {v: k for k, v in node_of.items()}
        for ei, (a, b, verts) in enumerate(edges):
            for k in range(1, len(verts) - 1):
                c = int(np.argmin((xs - verts[k][0]) ** 2 + (ys - verts[k][1]) ** 2))
                if c in node_of and node_of[c] not in (a, b):
                    m = node_of[c]
                    edges[ei] = (a, m, verts[:k + 1])
                    edges.append((m, b, verts[k:]))
                    changed = True
                    break
            if changed:
                break
        del cell_at
    # Short pipes make the routing work hard: merge any pipe under MIN_PIPE_FT into the node below it.
    while True:
        short = [(i, e) for i, e in enumerate(edges) if sum(math.dist(u, v) for u, v in zip(e[2], e[2][1:])) < MIN_PIPE_FT]
        if not short or len(edges) == 1:
            break
        i, (a, b, verts) = short[0]
        edges.pop(i)
        edges = [(b if x == a else x, b if y == a else y, vv if x != a else vv[:-1] + [vv[-1]]) for x, y, vv in edges]
        edges = [(x, y, (vv[:-1] + [nodes[y]]) if y == b else vv) for x, y, vv in edges]
        for c, k in list(node_of.items()):
            if k == a:
                node_of[c] = -1  # its cells go to b below
    alive = sorted({0} | {x for x, _, _ in edges} | {y for _, y, _ in edges})
    remap = {k: j for j, k in enumerate(alive)}
    nodes = [nodes[k] for k in alive]
    edges = [(remap[x], remap[y], vv) for x, y, vv in edges]
    node_of = {c: remap[k] for c, k in node_of.items() if k in remap}
    # Each cell to its nearest node (along paths inside the polygon).
    ncell = [c for c, _ in sorted(node_of.items(), key=lambda kv: kv[1])]
    _, _, srcs = dijkstra(G, indices=ncell, min_only=True, return_predecessors=True)
    lab = -np.ones((h, w), dtype=np.int32)
    order = {c: k for k, c in enumerate(ncell)}
    lab[rr, cc] = [order.get(int(s), 0) if s >= 0 else 0 for s in srcs]
    pieces: dict[int, object] = {}
    for g, v in rasterio.features.shapes(lab, mask=lab >= 0, transform=T):
        p = shape(g)
        k = node_of[ncell[int(v)]]
        pieces[k] = p if k not in pieces else pieces[k].union(p)
    for k in list(pieces):
        p = pieces[k].intersection(poly).buffer(0)
        if p.is_empty:
            del pieces[k]
            continue
        pieces[k] = p.simplify(grid_ft / 3)
    return nodes, edges, pieces


# ---------------------------------------------------------------- sewers under the streets
#: A sewer is modelled where it drains at least this much (acres); the smaller branches are
#: left out and their blocks drain to the first modelled manhole below them.
KEEP_AC = 12.0
#: Modelled manholes: at every junction of modelled sewers, and at most this far apart (ft).
MANHOLE_FT = 1200.0
#: Half the paved cartway (ft) of the streets around a block: each block holds half of each.
HALF_CARTWAY_FT = 15.0
#: Blocks bigger than this (ac) are cut into BLOCK_TILE_FT tiles; tiles farther than FAR_FT
#: from any kept sewer drain over the ground to the nearest creek (or the sewer, with no creek near).
BIG_BLOCK_AC = 40.0
BLOCK_TILE_FT = 600.0
FAR_FT = 900.0
#: Overland flow length across a block to its street (ft): about half a Philadelphia block.
BLOCK_FLOW_FT = 120.0
#: A storm outfall is modelled if the streets reaching it drain at least this much (acres).
SEP_MIN_AC = 15.0
#: Regulators within this distance (ft) of their river or creek sit on the interceptor's main line.
MAIN_LINE_FT = 3500.0


class StreetNet:
    """The city's street centrelines as a graph (nodes at the segment ends), its blocks, and
    each block's roof and street area."""

    def __init__(self, dem: Grid, city):
        from scipy.sparse import coo_matrix
        from shapely import STRtree, contains_xy
        from shapely.geometry import LineString, box, shape
        from shapely.ops import polygonize, unary_union

        t0 = time.time()
        feats = read_fc("streets.geojson")
        key: dict[tuple[int, int], int] = {}
        xy: list[tuple[float, float]] = []
        self.edges: list[tuple[int, int, LineString]] = []
        all_lines = []

        def nid(c) -> int:
            k = (round(c[0]), round(c[1]))
            if k not in key:
                key[k] = len(xy)
                xy.append((float(c[0]), float(c[1])))
            return key[k]

        for f in feats:
            g = shape(f["geometry"])
            for part in getattr(g, "geoms", [g]):
                if part.length < 1:
                    continue
                all_lines.append(part)
                if f["properties"]["c"] not in SEWER_STREET_CLASSES:
                    continue
                a, b = nid(part.coords[0]), nid(part.coords[-1])
                if a != b:
                    self.edges.append((a, b, part))
        self.xy = np.array(xy)
        self.z = np.array([dem.at(x, y) for x, y in xy])
        n = len(xy)
        # Directed costs for growing a tree from an outlet: the step u -> v means water flows
        # v -> u; laying it uphill costs 25 ft of pipe per foot of rise.
        ia = np.array([e[0] for e in self.edges])
        ib = np.array([e[1] for e in self.edges])
        L = np.array([e[2].length for e in self.edges])
        self.L = L
        up_ab = np.maximum(0.0, self.z[ia] - self.z[ib])  # step a -> b (water b -> a) rising
        up_ba = np.maximum(0.0, self.z[ib] - self.z[ia])
        self.G = coo_matrix((np.concatenate([L + 25 * up_ab, L + 25 * up_ba]), (np.concatenate([ia, ib]), np.concatenate([ib, ia]))), shape=(n, n)).tocsr()
        self.eid = {}
        for k, (a, b, _) in enumerate(self.edges):
            for u, v in ((a, b), (b, a)):
                if (u, v) not in self.eid or L[k] < L[self.eid[(u, v)]]:
                    self.eid[(u, v)] = k
        # Blocks: the polygons between all the centrelines, and what's left of the city (parks, rail yards).
        polys = [p for p in polygonize(unary_union(all_lines)) if p.area > 500]
        cityb = city.buffer(0)
        blocks = [p.intersection(cityb) for p in polys if p.intersects(cityb)]
        blocks = [b for b in blocks if not b.is_empty and b.area > 500]
        rest = cityb.difference(unary_union(blocks).buffer(1)).buffer(-1)
        for g in getattr(rest, "geoms", [rest]):
            if g.geom_type == "Polygon" and g.area > 5000:
                blocks.append(g)
        # Big blocks (parks, cemeteries, rail yards) cut into tiles, so each drains to the
        # nearest sewer, or the creek, rather than all of it to one.
        n_street_blocks = len(polys)
        cut = []
        for k, b in enumerate(blocks):
            if b.area <= BIG_BLOCK_AC * 43560:
                cut.append((b, k < n_street_blocks))
                continue
            x0, y0, x1, y1 = b.bounds
            for gx in np.arange(x0, x1, BLOCK_TILE_FT):
                for gy in np.arange(y0, y1, BLOCK_TILE_FT):
                    t = b.intersection(box(gx, gy, gx + BLOCK_TILE_FT, gy + BLOCK_TILE_FT))
                    for q in getattr(t, "geoms", [t]):
                        if q.geom_type == "Polygon" and q.area > 500:
                            cut.append((q, False))
        blocks = [b for b, _ in cut]
        street_block = np.array([f for _, f in cut])
        self.blocks = blocks
        # Roofs: footprint areas by their centres.
        bx, by, ba = np.loadtxt(SRC / "buildings.csv", delimiter=",", skiprows=1, unpack=True)
        tree = STRtree(blocks)
        roof = np.zeros(len(blocks))
        for k, b in enumerate(blocks):
            x0, y0, x1, y1 = b.bounds
            m = (bx >= x0) & (bx <= x1) & (by >= y0) & (by <= y1)
            if m.any():
                inside = contains_xy(b, bx[m], by[m])
                roof[k] = ba[m][inside].sum()
        self.roof = np.minimum(roof, np.array([b.area for b in blocks]) * 0.95)
        perim = np.array([b.exterior.length if b.geom_type == "Polygon" else b.length for b in blocks])
        self.cartway = np.minimum(perim * HALF_CARTWAY_FT, np.array([b.area for b in blocks]) * 0.6)
        self.cartway[~street_block] = 0.0  # tiles of big blocks and the leftovers: no streets of their own
        self.block_tree = tree
        self.node_tree = STRtree([__import__("shapely").Point(p) for p in xy])
        print(f"  streets: {n:,} street nodes, {len(self.edges):,} sewer street segments, {len(blocks):,} blocks "
              f"({roof.sum() / 43560:,.0f} ac of roof) in {time.time() - t0:.0f} s")

    def route(self, a_xy, b_xy, max_ratio: float = 1.8):
        """The shortest street path between the street nodes nearest two points, as a polyline
        [(x, y)], or None when the streets wander too far (over max_ratio x straight + 600 ft)."""
        from scipy.sparse import coo_matrix
        from scipy.sparse.csgraph import dijkstra

        if not hasattr(self, "_Glen"):
            ia = np.array([e[0] for e in self.edges])
            ib = np.array([e[1] for e in self.edges])
            n = len(self.xy)
            self._Glen = coo_matrix((np.concatenate([self.L, self.L]), (np.concatenate([ia, ib]), np.concatenate([ib, ia]))), shape=(n, n)).tocsr()
        ka = int(np.argmin(((self.xy - a_xy) ** 2).sum(1)))
        kb = int(np.argmin(((self.xy - b_xy) ** 2).sum(1)))
        if ka == kb:
            return None
        straight = math.dist(a_xy, b_xy)
        d, pred = dijkstra(self._Glen, indices=ka, return_predecessors=True, limit=max_ratio * straight + 600)
        if not np.isfinite(d[kb]):
            return None
        path = [tuple(self.xy[kb])]
        u = kb
        while u != ka:
            p = int(pred[u])
            cs = list(self.edges[self.eid[(u, p)]][2].coords)
            if math.dist(cs[0], self.xy[u]) > math.dist(cs[-1], self.xy[u]):
                cs = cs[::-1]
            path += [tuple(c[:2]) for c in cs[1:]]
            u = p
        return path[::-1]

    def nodes_in(self, poly) -> np.ndarray:
        from shapely import contains_xy

        x0, y0, x1, y1 = poly.bounds
        m = (self.xy[:, 0] >= x0) & (self.xy[:, 0] <= x1) & (self.xy[:, 1] >= y0) & (self.xy[:, 1] <= y1)
        idx = np.nonzero(m)[0]
        return idx[contains_xy(poly, self.xy[idx, 0], self.xy[idx, 1])]

    def blocks_in(self, poly) -> list[tuple[int, object]]:
        out = []
        for k in self.block_tree.query(poly):
            g = self.blocks[k].intersection(poly)
            if not g.is_empty and g.area > 500:
                out.append((int(k), g))
        return out


def _min_sparse(a, b):
    """Elementwise minimum of two sparse cost matrices, where a missing entry means no edge."""
    big = 1e12
    a2, b2 = a.copy(), b.copy()
    a2.data = big - a2.data
    b2.data = big - b2.data
    m = a2.maximum(b2)
    m.data = big - m.data
    return m.tocsr()


def _street_cost(net, k: int, u: int, v: int) -> float:
    """The tree cost of stepping u -> v along street edge k (water v -> u)."""
    return float(net.L[k] + 25 * max(0.0, net.z[u] - net.z[v]))


def street_tree(net: StreetNet, poly, outlet_xy, nodeset=None):
    """The sewers under the streets of ``poly`` draining to ``outlet_xy``: a tree grown from the
    outlet along the streets, preferring to run downhill; each block drains to the lowest street
    node on its edge; then only sewers draining KEEP_AC or more are kept, with manholes at their
    junctions and at most MANHOLE_FT apart. Same return as before: (nodes [(x, y)],
    edges [(upstream, downstream, [(x, y) path])], pieces {node: (polygon, roof ft2, street ft2)})."""
    from scipy.sparse.csgraph import dijkstra
    from shapely.ops import unary_union

    idx = net.nodes_in(poly) if nodeset is None else np.asarray(sorted(nodeset))
    blocks = net.blocks_in(poly)
    if len(idx) == 0:
        c = poly.representative_point()
        return [(c.x, c.y)], [], {0: (poly, sum(net.roof[k] * g.area / net.blocks[k].area for k, g in blocks),
                                      sum(net.cartway[k] * g.area / net.blocks[k].area for k, g in blocks))}
    sub = net.G[idx][:, idx]
    o = int(np.argmin((net.xy[idx, 0] - outlet_xy[0]) ** 2 + (net.xy[idx, 1] - outlet_xy[1]) ** 2))
    dist, pred = dijkstra(sub, indices=o, return_predecessors=True)
    reach = np.isfinite(dist)
    gid = idx  # local -> global
    link_geom: dict[tuple[int, int], list] = {}
    if not reach.all():
        # Streets the sewershed's own streets don't join up (across a railway, a park, a
        # sewershed's edge): short cross-country sewers between near nodes, at three times the cost.
        from scipy.sparse import coo_matrix
        from scipy.spatial import cKDTree

        P = net.xy[idx]
        pairs = np.array(sorted(cKDTree(P).query_pairs(800.0)))
        if len(pairs):
            a, b = pairs[:, 0], pairs[:, 1]
            d = np.hypot(*(P[a] - P[b]).T)
            za, zb = net.z[idx[a]], net.z[idx[b]]
            extra = coo_matrix((np.concatenate([3 * d + 25 * np.maximum(0, za - zb), 3 * d + 25 * np.maximum(0, zb - za)]),
                                (np.concatenate([a, b]), np.concatenate([b, a]))), shape=sub.shape).tocsr()
            sub = _min_sparse(sub, extra)
            dist, pred = dijkstra(sub, indices=o, return_predecessors=True)
            reach = np.isfinite(dist)
    # Each block to the lowest reached street node on its edge (else the nearest reached one).
    rx, ry = net.xy[gid[reach], 0], net.xy[gid[reach], 1]
    rloc = np.nonzero(reach)[0]
    rz = net.z[gid[reach]]
    local_area = np.zeros(len(idx))
    owner: list[int] = []
    for k, g in blocks:
        x0, y0, x1, y1 = g.buffer(60).bounds
        m = (rx >= x0) & (rx <= x1) & (ry >= y0) & (ry <= y1)
        cand = np.nonzero(m)[0]
        if len(cand):
            from shapely import distance, points

            d = distance(g, points(rx[cand], ry[cand]))
            cand = cand[d <= 60]
        if len(cand):
            j = cand[np.argmin(rz[cand])]
        else:
            c = g.representative_point()
            j = int(np.argmin((rx - c.x) ** 2 + (ry - c.y) ** 2))
        owner.append(int(rloc[j]))
        local_area[rloc[j]] += g.area
    # Tributary area down the tree.
    order = np.argsort(-dist[reach])  # far first
    acc = local_area.copy()
    for j in rloc[order]:
        p = pred[j]
        if j != o and p >= 0:
            acc[p] += acc[j]
    keep = (acc >= KEEP_AC * 43560) & reach
    keep[o] = True
    kids: dict[int, list[int]] = defaultdict(list)
    for j in np.nonzero(keep)[0]:
        if j != o:
            kids[int(pred[j])].append(int(j))
    # Manholes: the outlet, the heads, the junctions, and every MANHOLE_FT along the way.
    hole = {o}
    since = {o: 0.0}
    stack = [o]
    while stack:
        u = stack.pop()
        for v in kids.get(u, []):
            k = net.eid.get((gid[v], gid[u]))
            L = net.L[k] if k is not None else math.dist(net.xy[gid[v]], net.xy[gid[u]])
            d = (0.0 if u in hole else since[u]) + L
            if len(kids.get(v, [])) != 1 or d >= MANHOLE_FT:
                hole.add(v)
                d = 0.0
            since[v] = d
            stack.append(v)

    def down_hole(j: int) -> int:
        # The first manhole at or below j (pruned branches run down to the kept tree first).
        while j not in hole:
            j = int(pred[j])
        return j

    holes = [o] + sorted(hole - {o})
    num = {j: k for k, j in enumerate(holes)}
    nodes = [(float(net.xy[gid[j], 0]), float(net.xy[gid[j], 1])) for j in holes]
    edges = []
    for j in holes[1:]:
        path = [tuple(net.xy[gid[j]])]
        u = j
        while True:
            p = int(pred[u])
            k = net.eid.get((gid[u], gid[p]))
            cs = list(net.edges[k][2].coords) if k is not None and _street_cost(net, k, gid[p], gid[u]) <= sub[p, u] + 1e-6 else [tuple(net.xy[gid[u]]), tuple(net.xy[gid[p]])]
            if math.dist(cs[0], net.xy[gid[u]]) > math.dist(cs[-1], net.xy[gid[u]]):
                cs = cs[::-1]
            path += [tuple(c[:2]) for c in cs[1:]]
            u = p
            if u in hole:
                break
        edges.append((num[j], num[u], path))
    # Each block drains to the sewer nearest its middle (its inlets are on the streets around it),
    # entering at that sewer's upper manhole: compact drainage areas around each pipe, as a
    # sewer engineer would draw them. Without a kept sewer, blocks go down the tree as before.
    groups: dict[int, list] = defaultdict(list)
    if edges:
        from shapely import STRtree as _Tree, points as _pts
        from shapely.geometry import LineString as _LS

        pipes = [_LS(path) for _, _, path in edges]
        ptree = _Tree(pipes)
        mids = _pts([(g.representative_point().x, g.representative_point().y) for _, g in blocks])
        near, dist_ = ptree.query_nearest(mids, all_matches=False, return_distance=True)
        for (bi, pi), d in zip(near.T, dist_):
            k, g = blocks[int(bi)]
            groups["open" if d > FAR_FT else edges[int(pi)][0]].append((k, g))
    else:
        for (k, g), j in zip(blocks, owner):
            groups[num[down_hole(j)]].append((k, g))
    pieces = {}
    for h, bl in groups.items():
        g = unary_union([b for _, b in bl]).buffer(0.5).buffer(-0.5)
        roof = sum(net.roof[k] * b.area / net.blocks[k].area for k, b in bl)
        street = sum(net.cartway[k] * b.area / net.blocks[k].area for k, b in bl)
        pieces[h] = (g, roof, street)
    return nodes, edges, pieces


# ---------------------------------------------------------------- the model's settings
DAY = "2024-04-24"
START, END = "11:00", "17:00"
REPORT_STEP = "00:10:00"
#: The storm: a cell about the size of the city crossing it from the south-west, its centre on
#: Center City. Each gauge gets the same 2-hour pattern, later the further it sits along the
#: track, and less rain the further it is from the track.
STORM_START = "12:00"
STORM_DEPTH_IN = 2.4  # about NOAA Atlas 14's 10-year 2-hour depth in Philadelphia
STORM_HOURS = 2.0
STORM_HEADING_DEG = 45.0  # moving towards the north-east
STORM_SPEED_FTPS = 30.0  # about 20 mph
STORM_HALF_WIDTH_FT = 30000.0
STORM_CENTRE = (2692000.0, 236000.0)  # City Hall, roughly
#: Each plant: its PLT outfall (EPSG:2272), average dry-weather flow (MGD, the city's share)
#: and peak pumping (MGD), from PWD's LTCP Update (Section 8): NE 210 MGD average, 435 MGD
#: capacity; SE 240 MGD capacity; SW 193 MGD average, 400 MGD capacity.
PLANTS = {
    "NE": {"name": "Northeast WPCP", "xy": (2717598.0, 247193.0), "dwf_mgd": 190.0, "peak_mgd": 435.0},
    "SE": {"name": "Southeast WPCP", "xy": (2701958.0, 219784.0), "dwf_mgd": 90.0, "peak_mgd": 240.0},
    "SW": {"name": "Southwest WPCP", "xy": (2678610.0, 205301.0), "dwf_mgd": 165.0, "peak_mgd": 400.0},
}
#: Flows the plants take from outside the city (MGD, assumed): Bucks County into the Northeast
#: plant's Poquessing end, Delaware County into the Southwest plant's Cobbs Creek end.
CONTRACT = {"NE": ("Bucks County force main", 20.0), "SW": ("Delaware County contract flow", 25.0)}
#: The Fairmount Dam: above it the Schuylkill is a pool (ft NAVD88, assumed), below it tidal.
FAIRMOUNT_DAM_LL = (-75.1847, 39.9665)
POOL_FT = 6.0
MGD = 1.547229
GRID_FT = 100.0
MIN_PIPE_FT = 300.0
#: Creek sections: the terrain cut off this far (ft) above the channel bed.
CREEK_DEPTH = 18.0
#: The tide when the run starts (ft NAVD88): water below it starts full.
TIDE_START_FT = 1.5
SEG_FT = 2000.0
SPAN_FT = 2400.0
COVER_FT = 7.0
INT_COVER_FT = 12.0
SMIN = 0.001
SMIN_INT = 0.0004
N_PIPE = 0.015  # old brick and concrete
CIRC = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 9, 10, 11, 12, 13, 14, 15, 16]
LOAD_RATIO = 10.0
#: How many of the largest GSI clusters sit on storage nodes (each costs routing time).
NODE_LID_COUNT = 30  # greened area per square foot of GSI footprint (PWD loading ratios run about 10-20)
GSI_BUILT = {"Complete", "Complete & Verified", "Construction", ""}
GSI_NODE_TYPES = {
    # storage-node LIDs: which design each SMP type gets
    "Tree Trench": "Trench", "Trench": "Trench", "Subsurface Basin": "Trench", "Stormwater Tree": "Trench",
    "Drainage Well": "Trench", "Pending System Type": "Trench",
    "Rain Garden": "Bioretention", "Planter": "Bioretention", "Bumpout": "Bioretention", "Swale": "Bioretention",
    "Basin": "Bioretention", "Wetland": "Bioretention", "Green Gutter": "Bioretention",
}
GSI_SUB_TYPES = {"Green Roof": "GreenRoof", "Porous Surface": "PorousPave", "Permeable Pavement": "PorousPave",
                 "Blue Roof": "BlueRoof", "Cistern": "Cistern", "Depaving": None}


def ll_to_ft(lon: float, lat: float) -> tuple[float, float]:
    from pyproj import Transformer

    return Transformer.from_crs("EPSG:4326", CRS, always_xy=True).transform(lon, lat)


def mannings_full(d: float, s: float, n: float = N_PIPE) -> float:
    a = math.pi * d * d / 4
    return 1.49 / n * a * (d / 4) ** (2 / 3) * math.sqrt(max(s, 1e-5))


def size_pipe(q: float, s: float) -> tuple[str, list[float]]:
    """Smallest standard section that carries q (cfs) full at slope s: circular up to 6 ft,
    brick horseshoe up to 16 ft, then a multi-cell box."""
    for d in CIRC:
        if mannings_full(d, s) * (1.0 if d <= 6 else 1.04) >= q:
            return ("CIRCULAR", [d]) if d <= 6 else ("HORSESHOE", [d])
    # Box culverts, 10 ft high, as many 12 ft cells as it takes.
    cells = 2
    while True:
        b, hgt = 12.0 * cells, 10.0
        a = b * hgt
        r = a / (2 * (b + hgt))
        if 1.49 / N_PIPE * a * r ** (2 / 3) * math.sqrt(max(s, 1e-5)) >= q or cells > 8:
            return "RECT_CLOSED", [hgt, b]
        cells += 1


def full_capacity(shape: str, dims: list[float], s: float) -> float:
    if shape in ("CIRCULAR", "HORSESHOE"):
        return mannings_full(dims[0], s)
    hgt, b = dims[0], dims[1]
    a = b * hgt
    return 1.49 / N_PIPE * a * (a / (2 * (b + hgt))) ** (2 / 3) * math.sqrt(max(s, 1e-5))


def ordered_line(geom, ends_hint=None):
    """One LineString from a (Multi)LineString: parts joined end to end, nearest first."""
    from shapely.geometry import LineString
    from shapely.ops import linemerge

    g = linemerge(geom) if geom.geom_type == "MultiLineString" else geom
    parts = [list(p.coords) for p in getattr(g, "geoms", [g]) if p.length > 50]
    if not parts:
        return None
    parts.sort(key=lambda c: -LineString(c).length)
    line = parts.pop(0)
    while parts:
        best = None
        for i, p in enumerate(parts):
            for rev_p in (False, True):
                q = p[::-1] if rev_p else p
                for at_end in (True, False):
                    d = math.dist(line[-1], q[0]) if at_end else math.dist(q[-1], line[0])
                    if best is None or d < best[0]:
                        best = (d, i, q, at_end)
        d, i, q, at_end = best
        parts.pop(i)
        if d > 3000:
            continue
        line = line + q if at_end else q + line
    return LineString(line)


class Model:
    def __init__(self):
        self.nodes: dict[str, dict] = {}
        self.links: dict[str, dict] = {}
        self.subs: dict[str, dict] = {}
        self.dwf: dict[str, float] = defaultdict(float)  # node -> cfs
        self.rdii: dict[str, float] = defaultdict(float)  # node -> acres
        self.inflows: dict[str, tuple[float, str]] = {}
        self.lid_usage: list[tuple] = []
        self.lid_nodes: dict[str, str] = {}
        self.lid_node_outlets: list[tuple[str, int]] = []
        self.transects: dict[str, list[tuple[float, float]]] = {}
        self.rules: list[str] = []
        self.tags: dict[str, str] = {}

    def node(self, name: str, x: float, y: float, kind: str = "J", **kw) -> str:
        if name in self.nodes:
            raise SystemExit(f"duplicate node {name}")
        self.nodes[name] = {"x": x, "y": y, "kind": kind, **kw}
        return name

    def link(self, name: str, a: str, b: str, kind: str = "C", verts=None, **kw) -> str:
        if name in self.links:
            raise SystemExit(f"duplicate link {name}")
        self.links[name] = {"a": a, "b": b, "kind": kind, "verts": verts or [], **kw}
        return name


def safe(s: str) -> str:
    return "".join(ch if ch.isalnum() or ch in "_-" else "_" for ch in s)


# ---------------------------------------------------------------- building the network
#: Street classes a sewer runs under (PWD Street_Centerline): arterials, collectors, local
#: streets, alleys and driveways the city maintains. Expressways, ramps and trails carry none.
SEWER_STREET_CLASSES = {2, 3, 4, 5, 6, 12}


def fetch_streets() -> None:
    """The city's street centrelines (every segment, about 41,000), for the sewers under them."""
    from shapely.geometry import mapping, shape

    fs = phl_layer("Street_Centerline", "objectid,class,st_name,st_type,seg_id")
    out = []
    for f in fs:
        p = f["properties"]
        g = shape(f["geometry"])
        out.append({"type": "Feature", "properties": {"c": p["class"], "n": f"{p.get('st_name') or ''} {p.get('st_type') or ''}".strip().title()},
                    "geometry": {"type": "MultiLineString" if g.geom_type == "MultiLineString" else "LineString",
                                 "coordinates": [[[round(x, 1), round(y, 1)] for x, y in part.coords] for part in g.geoms]
                                 if g.geom_type == "MultiLineString" else [[round(x, 1), round(y, 1)] for x, y in g.coords]}})
    write_fc(SRC / "streets.geojson", out)
    print(f"  streets: {len(out):,} segments")


def fetch_buildings() -> None:
    """Every building footprint in the city (L&I, about 546,000): its centre and true area,
    for each block's roof area. Stored as a CSV (x, y in EPSG:2272 ft; area in ft2)."""
    from concurrent.futures import ThreadPoolExecutor

    from pyproj import Transformer

    url = f"{PHL}/LI_BUILDING_FOOTPRINTS/FeatureServer/0/query"
    n = json.loads(_get(url, {"where": "1=1", "returnCountOnly": "true", "f": "json"}))["count"]
    to_ll = Transformer.from_crs(CRS, "EPSG:4326", always_xy=True).transform

    def page(off: int) -> list[str]:
        p = {"where": "1=1", "outFields": "objectid,Shape__Area", "returnGeometry": "false", "returnCentroid": "true",
             "outSR": "2272", "f": "json", "resultOffset": off, "resultRecordCount": 2000, "orderByFields": "objectid"}
        rows = []
        for f in json.loads(_get(url, p))["features"]:
            c = f.get("centroid")
            if not c:
                continue
            # Shape__Area is in Web Mercator square metres: scale by cos^2(latitude) to the ground.
            lat = to_ll(c["x"], c["y"])[1]
            a = f["attributes"]["Shape__Area"] * math.cos(math.radians(lat)) ** 2 / 0.3048 ** 2
            rows.append(f"{c['x']:.0f},{c['y']:.0f},{a:.0f}")
        return rows

    with ThreadPoolExecutor(8) as ex:
        pages = list(ex.map(page, range(0, n, 2000)))
    rows = [r for pg in pages for r in pg]
    (SRC / "buildings.csv").write_text("x,y,area_ft2\n" + "\n".join(rows) + "\n")
    print(f"  buildings: {len(rows):,} footprints")


def nlcd_sampler():
    """Mean NLCD imperviousness (%) of a polygon in EPSG:2272."""
    import rasterio
    import rasterio.features
    from pyproj import Transformer
    from shapely.ops import transform as shp_transform
    import warnings

    warnings.filterwarnings("ignore", category=DeprecationWarning)

    src = rasterio.open(SRC / "nlcd_2021_impervious.tif")
    a = src.read(1).astype("float64")
    a[(a > 100) | (a < 0)] = np.nan
    to = Transformer.from_crs(CRS, src.crs, always_xy=True).transform
    T = src.transform

    def mean(poly) -> float:
        p = shp_transform(to, poly)
        x0, y0, x1, y1 = p.bounds
        c0, r0 = ~T * (x0, y1)
        c1, r1 = ~T * (x1, y0)
        c0, r0 = max(0, int(c0) - 1), max(0, int(r0) - 1)
        c1, r1 = min(a.shape[1], int(c1) + 2), min(a.shape[0], int(r1) + 2)
        if c1 <= c0 or r1 <= r0:
            return 40.0
        win = a[r0:r1, c0:c1]
        wt = T * rasterio.Affine.translation(c0, r0)
        m = rasterio.features.rasterize([(p, 1)], out_shape=win.shape, transform=wt, all_touched=True).astype(bool)
        v = win[m]
        v = v[np.isfinite(v)]
        return float(v.mean()) if len(v) else 40.0

    return mean


def build() -> Model:
    from scipy.cluster.vq import kmeans2
    from shapely.geometry import LineString, MultiPoint, Point, shape
    from shapely.ops import nearest_points, unary_union, voronoi_diagram

    M = Model()
    dem = Grid(SRC / "usgs_3dep_50ft.tif", 0.1)
    imperv = nlcd_sampler()
    city = unary_union([shape(f["geometry"]) for f in read_fc("city_limits.geojson")]).buffer(0)
    combined = unary_union([shape(f["geometry"]) for f in read_fc("combined_area.geojson")]).buffer(0).intersection(city)
    sheds = [(f["properties"]["cso_outfalls"], shape(f["geometry"]).buffer(0)) for f in read_fc("sewersheds.geojson")]
    wsheds = [(f["properties"]["watershed"], shape(f["geometry"]).buffer(0)) for f in read_fc("watersheds.geojson")]
    outs = read_fc("outfalls.geojson")
    com_pts = [Point(f["geometry"]["coordinates"]) for f in outs if f["properties"]["type"] == "COM"]
    sep_pts = np.array([f["geometry"]["coordinates"] for f in outs if f["properties"]["type"] == "SEP"])
    creeks_fc = read_fc("creeks.geojson")
    delaware = ordered_line(unary_union([shape(f["geometry"]) for f in creeks_fc if f["properties"]["creek"] == "Delaware"]))
    schuylkill = ordered_line(unary_union([shape(f["geometry"]) for f in creeks_fc if f["properties"]["creek"] == "Schuylkill"]))
    # Schuylkill runs downstream (north-west to south-east); Delaware too (north-east to south-west).
    if schuylkill.coords[0][1] < schuylkill.coords[-1][1]:
        schuylkill = LineString(schuylkill.coords[::-1])
    if delaware.coords[0][1] < delaware.coords[-1][1]:
        delaware = LineString(delaware.coords[::-1])
    dam = Point(ll_to_ft(*FAIRMOUNT_DAM_LL))
    dam_s = schuylkill.project(dam)

    def water_at(x: float, y: float) -> tuple[str, str]:
        """Which water a point by the rivers drains to: (outfall type, stage) for SWMM."""
        p = Point(x, y)
        if schuylkill.distance(p) < delaware.distance(p) and schuylkill.project(p) < dam_s:
            return "FIXED", f"{POOL_FT}"
        return "TIMESERIES", "TIDE"

    # ---- creeks: 1D channels, nodes every ~1500 ft, cross-sections cut from the terrain
    creek_nodes: list[tuple[str, float, float]] = []  # (node, x, y) for snapping
    creek_head: dict[str, str] = {}
    creek_mouth: dict[str, str] = {}
    creek_lines: dict[str, LineString] = {}
    cbuf = city.buffer(1500)
    for key in CREEKS:
        g = unary_union([shape(f["geometry"]) for f in creeks_fc if f["properties"]["creek"] == key]).intersection(cbuf)
        line = ordered_line(g)
        if dem.at(*line.coords[0]) < dem.at(*line.coords[-1]):
            line = LineString(line.coords[::-1])
        # Stop at the river's bank: PWD's creek lines run on out into the river.
        river, half = (schuylkill, 250.0) if key == "Wissahickon" else (delaware, 1500.0)
        cut = next((d for d in np.arange(0, line.length, 25.0) if river.distance(line.interpolate(d)) < half), line.length)
        line = LineString([line.interpolate(d) for d in np.arange(0, cut, 50.0)] + [line.interpolate(cut)])
        creek_lines[key] = line
        n = max(2, round(line.length / 1500))
        pts = [line.interpolate(line.length * k / n) for k in range(n + 1)]
        # Bed: the lowest ground near the creek, less bankfull depth; never rising downstream.
        da_sqmi = {"Wissahickon": 64, "Pennypack": 56, "Poquessing": 21, "Tacony": 33, "Cobbs": 22}[key]
        bf_w = 14.7 * da_sqmi ** 0.38  # Piedmont regional curves (assumed)
        bf_d = 1.18 * da_sqmi ** 0.32
        prev = None
        names = []
        for k, p in enumerate(pts):
            bed = dem.min_near(p.x, p.y, 100) - bf_d
            if prev is not None:
                bed = min(bed, prev - 0.0003 * line.length / n)
            prev = bed
            nm = M.node(f"CK_{key}_{k:02d}", p.x, p.y, "J", invert=bed, ground=bed + CREEK_DEPTH + 2, maxdepth=CREEK_DEPTH + 2, group="creek", creek=key)
            names.append(nm)
            creek_nodes.append((nm, p.x, p.y))
        creek_head[key], creek_mouth[key] = names[0], names[-1]
        for k in range(n):
            a, b = names[k], names[k + 1]
            seg = LineString([pts[k], pts[k + 1]])
            mid = seg.interpolate(0.5, normalized=True)
            dx, dy = pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y
            L = math.hypot(dx, dy)
            nx, ny = -dy / L, dx / L
            # The section: 40 stations over +-300 ft from the terrain, with the bankfull channel cut in.
            bank = dem.min_near(mid.x, mid.y, 60)
            sta = []
            for off in np.linspace(-300, 300, 25):
                z = dem.at(mid.x + nx * off, mid.y + ny * off)
                if abs(off) <= bf_w / 2:
                    z = min(z, bank - bf_d)
                sta.append((float(off + 300), round(min(z, bank - bf_d + CREEK_DEPTH), 2)))
            # Flatten the channel's own bottom into a simple trapezoid.
            sta = [(s, z) for s, z in sta if abs(s - 300) > bf_w / 2 + 1]
            sta += [(300 - bf_w / 2, bank - bf_d), (300 + bf_w / 2, bank - bf_d)]
            sta.sort()
            tname = f"XS_{key}_{k:02d}"
            M.transects[tname] = sta
            path = [c for c in line.coords if line.project(Point(c)) > line.project(pts[k]) and line.project(Point(c)) < line.project(pts[k + 1])]
            M.link(f"CH_{key}_{k:02d}", a, b, "C", verts=path, length=max(L, sum(math.dist(u, v) for u, v in zip([pts[k].coords[0]] + path, path + [pts[k + 1].coords[0]]))),
                   shape="IRREGULAR", geom=[tname], n=0.045, group="creek")
        # Where the creek ends: the tide, or the pool above the Fairmount Dam.
        mx, my = pts[-1].x, pts[-1].y
        typ, stage = ("FIXED", f"{POOL_FT}") if key == "Wissahickon" else ("TIMESERIES", "TIDE")
        o = M.node(f"OF_{key}_mouth", mx + nx * 0 + 80 * dx / L, my + 80 * dy / L, "O", invert=prev - 0.5, ground=prev + 15, otype=typ, stage=stage, gated=False, group="creek")
        M.link(f"CH_{key}_mouth", names[-1], o, "C", length=100, shape="TRAPEZOIDAL", geom=[CREEK_DEPTH, bf_w, 2, 2], n=0.035, group="creek")
        if typ == "TIMESERIES":
            for nm in names:
                M.nodes[nm]["tidal"] = True
        M.inflows[creek_head[key]] = (BASEFLOW[key], f"Baseflow at the city line, rounded from USGS statistics")
        M.tags[f"CH_{key}_00"] = key
    ctx = dict(net=StreetNet(dem, city), dem=dem, imperv=imperv, city=city, combined=combined, sheds=sheds, wsheds=wsheds, com_pts=com_pts,
                   sep_pts=sep_pts, delaware=delaware, schuylkill=schuylkill, water_at=water_at, creek_nodes=creek_nodes,
                   creek_head=creek_head, creek_mouth=creek_mouth, creek_lines=creek_lines, dam_s=dam_s)
    add_combined(M, ctx)
    add_separate(M, ctx)
    tidy_subcatchments(M, ctx)
    add_upstream(M, ctx)
    add_interceptors(M, ctx)
    streets_for_interceptors(M, ctx)
    if "--no-gsi" not in sys.argv:
        add_gsi(M, ctx)
    grade_and_size(M, ctx)
    return M, ctx


def nearest_creek_node(ctx, x: float, y: float, within: float, creek: str | None = None) -> str | None:
    best = None
    for nm, cx, cy in ctx["creek_nodes"]:
        if creek and not nm.startswith(f"CK_{creek}_"):
            continue
        d = math.hypot(cx - x, cy - y)
        if d <= within and (best is None or d < best[0]):
            best = (d, nm)
    return best[1] if best else None


def add_tree(M: Model, ctx, prefix: str, poly, outlet_xy, group: str, unit: str, nodeset=None) -> tuple[str, list[str]]:
    """The sewers under the streets of poly; their manholes, pipes and the subcatchments (city
    blocks) draining to each. Returns (outlet node, all nodes)."""
    dem, imperv = ctx["dem"], ctx["imperv"]
    nodes, edges, pieces = street_tree(ctx["net"], poly, outlet_xy, nodeset)
    names = []
    for k, (x, y) in enumerate(nodes):
        nm = f"{prefix}_{k:03d}" if k else f"{prefix}"
        M.node(nm, x, y, "J", ground=dem.at(x, y), group=group, unit=unit)
        names.append(nm)
    for k, (a, b, verts) in enumerate(edges):
        L = sum(math.dist(u, v) for u, v in zip(verts, verts[1:]))
        M.link(f"{prefix}_P{k:03d}", names[a], names[b], "C", verts=verts[1:-1], length=max(L, 50.0), group=group, unit=unit)
    for k, (p, roof, street) in pieces.items():
        if p.area < 500:  # the smallest pieces are merged into their neighbours later (tidy_subcatchments)
            continue
        if k == "open":
            # Ground far from any sewer: over the surface to the nearest creek, else the sewer's nearest manhole.
            c = p.representative_point()
            out = nearest_creek_node(ctx, c.x, c.y, 3000) or min(names, key=lambda nm: (M.nodes[nm]["x"] - c.x) ** 2 + (M.nodes[nm]["y"] - c.y) ** 2)
            ps = [q for q in getattr(p, "geoms", [p]) if q.area > 1000]
            if not ps:
                continue
            M.subs[f"S_{names[0]}_OPEN"] = {"outlet": out, "area": p.area / 43560, "imperv": round(min(95.0, imperv(p)), 1),
                                            "width": p.area / 300.0, "slope": 2.0, "poly": max(ps, key=lambda q: q.area),
                                            "x": c.x, "y": c.y, "group": "open", "unit": unit, "geom": p, "roof_pct": round(100 * roof / p.area, 1),
                                            "desc": "Open ground (park, rail yard or the like) far from any sewer"}
            continue
        ps = [q for q in getattr(p, "geoms", [p]) if q.area > 1000]
        if not ps:
            continue
        zs = [dem.at(*c) for q in ps for c in q.exterior.coords[::4]]
        a_ac = p.area / 43560
        slope = min(8.0, max(0.5, 100 * (max(zs) - min(zs)) / max(300.0, math.sqrt(p.area))))
        # Impervious: the roofs and the streets themselves, or NLCD where it sees more (lots, yards, sidewalks).
        built = 100 * (roof + street) / p.area
        imp = min(95.0, max(built, imperv(p)))
        M.subs[f"S_{names[k]}"] = {"outlet": names[k], "area": a_ac, "imperv": round(imp, 1), "width": p.area / BLOCK_FLOW_FT,
                                   "slope": round(slope, 2), "poly": max(ps, key=lambda q: q.area), "x": p.centroid.x, "y": p.centroid.y,
                                   "group": group, "unit": unit, "geom": p, "roof_pct": round(100 * roof / p.area, 1)}
    return names[0], names


def add_combined(M: Model, ctx) -> None:
    """Every PWD combined sewershed: sewers under its streets to a regulator by its CSO outfall
    (with a trunk from the sewershed's edge when the outfall lies beyond it), a dry-weather
    outlet to the interceptor and an overflow weir through a tide gate to the outfall.
    Sewersheds PWD names after several outfalls with none of their own (D19_D20, D25_SFRM ...)
    drain into the first one's sewers instead."""
    from shapely.geometry import Point
    from shapely.ops import nearest_points

    used: dict[tuple[float, float], int] = defaultdict(int)
    ctx["regs"] = []
    net = ctx["net"]
    sheds = dict(ctx["sheds"])
    upstream = {name for name, poly in sheds.items()
                if "_" in name and min(p.distance(poly) for p in ctx["com_pts"]) > 500}
    trees: dict[str, list[str]] = {}
    for name in sorted(n for n in sheds if n not in upstream):
        poly = sheds[name]
        nm = safe(name)
        # Its outfall: the nearest published combined outfall.
        of = min(ctx["com_pts"], key=lambda p: p.distance(poly))
        if of.distance(poly) > 2500:
            of = nearest_points(poly.boundary, ctx["delaware"] if name[0] == "D" else ctx["schuylkill"])[0]
        # The sewers: from the point of the sewershed nearest its outfall.
        b = nearest_points(poly.boundary, of)[0]
        inside = poly.buffer(-60)
        t = nearest_points(inside if not inside.is_empty else poly, b)[0]
        out, names = add_tree(M, ctx, f"R_{nm}", poly, (t.x, t.y), "combined", nm)
        trees[name] = names
        if of.distance(poly) > 300:
            # The regulator chamber sits by the outfall; a trunk sewer runs to it under the streets.
            n0 = M.nodes[out]
            dx, dy = n0["x"] - of.x, n0["y"] - of.y
            L = math.hypot(dx, dy) or 1.0
            rx, ry = of.x + 120 * dx / L, of.y + 120 * dy / L
            reg_n = M.node(f"R_{nm}_REG", rx, ry, "J", ground=ctx["dem"].at(rx, ry), group="combined", unit=nm)
            path = net.route(np.array([n0["x"], n0["y"]]), np.array([rx, ry]), max_ratio=2.0)
            full = [(n0["x"], n0["y"])] + (path or []) + [(rx, ry)]
            M.link(f"R_{nm}_TRUNK", out, reg_n, "C", verts=path or [], group="combined", unit=nm,
                   length=max(MIN_PIPE_FT, sum(math.dist(u, v) for u, v in zip(full, full[1:]))))
            out = reg_n
        n = M.nodes[out]
        n["regulator"] = True
        key = (round(of.x), round(of.y))
        used[key] += 1
        ox, oy = of.x + 25 * (used[key] - 1), of.y
        # Where the overflow goes: a creek for Cobbs, Tacony-Frankford and Pennypack sewersheds, else the river.
        creek = {"C": "Cobbs", "T": "Tacony", "F": "Tacony", "P": "Pennypack"}.get(name[0])
        ck = nearest_creek_node(ctx, ox, oy, 2500, creek) if creek else None
        if ck:
            dest = ck
        else:
            typ, stage = ctx["water_at"](ox, oy)
            dest = M.node(f"CSO_{nm}", ox, oy, "O", ground=ctx["dem"].at(ox, oy), otype=typ, stage=stage, gated=True, group="cso", unit=nm)
        ctx["regs"].append({"name": nm, "shed": name, "node": out, "dest": dest, "poly": poly, "x": n["x"], "y": n["y"],
                            "letter": name[0], "num": int("".join(ch for ch in name[1:4] if ch.isdigit()) or 0), "area": poly.area / 43560})
    # The upstream sewersheds, each into the sewers of the first sewershed it is named after
    # that we have (else the nearest), at the manhole nearest where they meet.
    todo = sorted(upstream)
    while todo:
        name = todo.pop(0)
        poly = sheds[name]
        tgt = next((t for t in name.split("_") if t in trees), None)
        if tgt is None:
            pending = [t for t in name.split("_")[1:] if t in upstream and t not in trees]
            if pending:
                todo.append(name)
                continue
            tgt = min(trees, key=lambda t: sheds[t].distance(poly))
        nm = safe(name)
        tn = [M.nodes[k] for k in trees[tgt]]
        b, _ = nearest_points(poly, sheds[tgt])
        inside = poly.buffer(-60)
        t = nearest_points(inside if not inside.is_empty else poly, b)[0]
        out, names = add_tree(M, ctx, f"R_{nm}", poly, (t.x, t.y), "combined", nm)
        trees[name] = names
        ctx.setdefault("via", {})[nm] = safe(tgt)
        n0 = M.nodes[out]
        j = min(trees[tgt], key=lambda k: math.hypot(M.nodes[k]["x"] - n0["x"], M.nodes[k]["y"] - n0["y"]))
        nj = M.nodes[j]
        path = net.route(np.array([n0["x"], n0["y"]]), np.array([nj["x"], nj["y"]]), max_ratio=2.0)
        full = [(n0["x"], n0["y"])] + (path or []) + [(nj["x"], nj["y"])]
        M.link(f"R_{nm}_TO_{safe(tgt)}", out, j, "C", verts=path or [], group="combined", unit=nm,
               length=max(MIN_PIPE_FT, sum(math.dist(u, v) for u, v in zip(full, full[1:]))))
        del tn
    print(f"  combined: {len(ctx['regs'])} regulated sewersheds, {len(upstream)} draining through others, "
          f"{sum(1 for n in M.nodes.values() if n.get('group') == 'combined')} manholes")


def add_separate(M: Model, ctx) -> None:
    """The separate-sewer city: every PWD storm outfall gathers the streets that reach it most
    easily downhill (outfalls gathering under SEP_MIN_AC are dropped), and a storm sewer tree
    runs under those streets to it."""
    from scipy.sparse.csgraph import dijkstra
    from shapely import STRtree, contains_xy
    from shapely.geometry import Point
    from shapely.ops import unary_union

    net = ctx["net"]
    sep = ctx["city"].difference(ctx["combined"].buffer(1)).buffer(-1).buffer(1)
    pts = ctx["sep_pts"]
    ctx["sep_units"] = []
    k_unit = 0
    for ws, wpoly in ctx["wsheds"]:
        part = sep.intersection(wpoly)
        for comp in getattr(part, "geoms", [part]):
            if comp.geom_type != "Polygon" or comp.area < 43560 * 5:
                continue
            idx = net.nodes_in(comp)
            near = [p for p in pts if comp.buffer(600).contains(Point(p))]
            units: list[tuple[object, tuple[float, float], set | None]] = []
            if len(idx) >= 3 and near:
                sub = net.G[idx][:, idx]
                snap = sorted({int(np.argmin((net.xy[idx, 0] - x) ** 2 + (net.xy[idx, 1] - y) ** 2)) for x, y in near})
                of_at = {j: min(near, key=lambda q: (q[0] - net.xy[idx[j], 0]) ** 2 + (q[1] - net.xy[idx[j], 1]) ** 2) for j in snap}
                per_node = comp.area / len(idx)
                while True:
                    _, _, src = dijkstra(sub, indices=snap, min_only=True, return_predecessors=True)
                    cnt = defaultdict(int)
                    for v in src:
                        if v >= 0:
                            cnt[int(v)] += 1
                    small = [j for j in snap if cnt[j] * per_node < SEP_MIN_AC * 43560]
                    if not small or len(snap) == len(small):
                        snap = [j for j in snap if cnt[j] > 0] or snap[:1]
                        break
                    snap = [j for j in snap if j not in small[:max(1, len(small) // 3)]]
                # Each block to the outfall of the street node nearest its centre.
                blocks = net.blocks_in(comp)
                cx = np.array([g.representative_point().x for _, g in blocks])
                cy = np.array([g.representative_point().y for _, g in blocks])
                from scipy.spatial import cKDTree

                kt = cKDTree(net.xy[idx])
                _, nn = kt.query(np.c_[cx, cy])
                bsrc = np.array([src[j] for j in nn])
                for j in snap:
                    mine = [g for (_, g), sj in zip(blocks, bsrc) if sj == j]
                    if not mine:
                        continue
                    upoly = unary_union(mine).buffer(1).buffer(-1)
                    nodeset = {int(idx[v]) for v in np.nonzero(src == j)[0]}
                    units.append((upoly, of_at[j], nodeset))
                orphan = [g for (_, g), sj in zip(blocks, bsrc) if sj < 0]
                if orphan:
                    for g in getattr(unary_union(orphan), "geoms", [unary_union(orphan)]):
                        if g.area > 43560 * 2:
                            ring = list(g.exterior.coords)
                            units.append((g, min(ring, key=lambda c: ctx["dem"].at(*c)), None))
            else:
                ring = list(comp.exterior.coords)
                units.append((comp, min(ring, key=lambda c: ctx["dem"].at(*c)), None))
            for unit, (ox, oy), nodeset in units:
                if unit.is_empty or unit.area < 43560 * 2:
                    continue
                k_unit += 1
                nm = f"ST{k_unit:03d}"
                ns = {v for v in nodeset} if nodeset else None
                out, names = add_tree(M, ctx, nm, unit, (ox, oy), "storm", nm, nodeset=ns)
                ctx["sep_units"].append({"name": nm, "ws": ws, "poly": unit, "node": out})
                n = M.nodes[out]
                ck = nearest_creek_node(ctx, ox, oy, 2500)
                p = Point(ox, oy)
                if ck:
                    M.link(f"{nm}_OUT", out, ck, "C", length=max(MIN_PIPE_FT, math.hypot(n["x"] - M.nodes[ck]["x"], n["y"] - M.nodes[ck]["y"])), group="storm", unit=nm, to_creek=True)
                else:
                    river = min(ctx["delaware"].distance(p), ctx["schuylkill"].distance(p))
                    typ, stage = ctx["water_at"](ox, oy) if river < 4000 else ("FREE", "")
                    o = M.node(f"OF_{nm}", ox + 15, oy, "O", ground=ctx["dem"].at(ox, oy), otype=typ, stage=stage, gated=typ != "FREE", group="storm", unit=nm)
                    M.link(f"{nm}_OUT", out, o, "C", length=max(MIN_PIPE_FT, math.hypot(n["x"] - ox, n["y"] - oy)), group="storm", unit=nm)
    del STRtree, contains_xy
    print(f"  separate storm: {len(ctx['sep_units'])} storm outfall drainage areas")


#: Subcatchment tidying: pieces smaller than this (ac) join a neighbour; gaps up to GAP_FILL_AC
#: join the neighbour they share most edge with; larger dry gaps become their own subcatchments.
MIN_SUB_AC = 1.0
GAP_FILL_AC = 25.0
#: Outlines are simplified together, so neighbours keep sharing their edges (ft).
OUTLINE_TOL_FT = 40.0


def _polys(g):
    """The polygons of any geometry, as a list."""
    from shapely import make_valid

    if g is None or g.is_empty:
        return []
    if not g.is_valid:
        g = make_valid(g)
    if g.geom_type == "Polygon":
        return [g]
    return [q for q in getattr(g, "geoms", []) for q in _polys(q)]


def keyhole(poly) -> list[tuple[float, float]]:
    """One ring for a polygon with holes (SWMM outlines have none): each hole joined to the
    outline by a zero-width cut from its nearest vertex, so the hole stays empty when drawn."""
    from shapely.geometry.polygon import orient

    p = orient(poly, 1.0)
    ring = list(p.exterior.coords)[:-1]
    for h in sorted(p.interiors, key=lambda h: -abs(h.length)):
        hc = list(h.coords)[:-1]
        if len(hc) < 3:
            continue
        R = np.array(ring)
        Hc = np.array(hc)
        d = ((R[:, None, :] - Hc[None, :, :]) ** 2).sum(-1)
        i, j = np.unravel_index(int(np.argmin(d)), d.shape)
        ring = ring[:i + 1] + hc[j:] + hc[:j + 1] + ring[i:]
    return ring


def tidy_subcatchments(M: Model, ctx) -> None:
    """Make the city's subcatchments one clean coverage: no overlaps (sewersheds that overlap
    give the shared ground to the first), no gaps (slivers between sewersheds join the
    neighbour they share most edge with; big dry gaps such as parks become subcatchments of
    their own, draining to the nearest creek or sewer), every subcatchment one piece (stray
    pieces join a neighbour), and outlines simplified together so neighbours share edges."""
    from shapely import STRtree, coverage_simplify
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    t0 = time.time()
    ids = [k for k, s in M.subs.items() if s["group"] in ("combined", "storm", "open")]
    # Closed by 2 ft first: hairline cracks (where sewershed outlines cut blocks) would split pieces.
    geom = {k: unary_union(_polys(unary_union(_polys(M.subs[k]["geom"])).buffer(2.0, quad_segs=2).buffer(-2.0, quad_segs=2)))
            for k in ids}
    # 1. Overlaps: the first subcatchment keeps the shared ground.
    tree = STRtree([geom[k] for k in ids])
    for i, k in enumerate(ids):
        g = geom[k]
        if g.is_empty:
            continue
        for j in tree.query(g, predicate="intersects"):
            if j < i and not geom[ids[j]].is_empty:
                g = g.difference(geom[ids[j]])
        geom[k] = unary_union([q for q in _polys(g) if q.area > 50])
    # 2. Pieces: (owner, polygon) for every part of every subcatchment; gaps join as unowned pieces.
    pieces: list[list] = [[k, q] for k in ids for q in _polys(geom[k])]
    covered = unary_union([q for _, q in pieces]).buffer(0.5)
    import shapely
    gaps = shapely.difference(ctx["city"], covered, grid_size=0.01).buffer(-0.25)
    # Not the rivers themselves.
    import rasterio.features
    from shapely.geometry import box, shape

    _, T, dela, sch, _ = surface_terrain(ctx)
    water = unary_union([shape(g) for g, v in rasterio.features.shapes((dela | sch).astype("uint8"), mask=dela | sch, transform=T) if v == 1])
    gaps = gaps.difference(water.buffer(25))
    n_gap_subs = 0
    for q0 in _polys(gaps):
        if q0.area < 0.01 * 43560:
            continue
        if q0.area <= GAP_FILL_AC * 43560:
            pieces.append([None, q0])
            continue
        # Parks, creek valleys, rail yards: in tiles, those near a creek drain to it; the rest
        # join their neighbours when small, else become open ground to the nearest manhole.
        x0, y0, x1, y1 = q0.bounds
        for gx in np.arange(x0, x1, 1500.0):
            for gy in np.arange(y0, y1, 1500.0):
                for q in _polys(q0.intersection(box(gx, gy, gx + 1500, gy + 1500))):
                    if q.area < 0.01 * 43560:
                        continue
                    c = q.representative_point()
                    ck = nearest_creek_node(ctx, c.x, c.y, 1500)
                    if ck is None and q.area <= GAP_FILL_AC * 43560:
                        pieces.append([None, q])
                        continue
                    if ck is None:
                        ck = min((nm for nm, n in M.nodes.items() if n.get("group") in ("combined", "storm") and n["kind"] == "J"),
                                 key=lambda nm: (M.nodes[nm]["x"] - c.x) ** 2 + (M.nodes[nm]["y"] - c.y) ** 2)
                    n_gap_subs += 1
                    sid = f"S_OPEN_{n_gap_subs:03d}"
                    M.subs[sid] = {"outlet": ck, "area": q.area / 43560, "imperv": round(min(95.0, ctx["imperv"](q)), 1), "width": q.area / 300.0,
                                   "slope": 2.0, "poly": q, "x": c.x, "y": c.y, "group": "open", "unit": M.nodes[ck].get("unit", "open"),
                                   "geom": q, "roof_pct": 0.0, "desc": "Open ground (park, creek valley, rail yard) with no sewer street of its own"}
                    ids.append(sid)
                    pieces.append([sid, q])
    # 3. Every subcatchment one piece: its biggest part stays; the rest, small subcatchments and
    #    gap pieces join the neighbour they share the longest edge with (repeated, as merges grow pieces).
    biggest = {}
    for idx, (k, q) in enumerate(pieces):
        if k is not None and (k not in biggest or q.area > pieces[biggest[k]][1].area):
            biggest[k] = idx
    small_ac = {k for k in ids if M.subs[k]["area"] < MIN_SUB_AC and k in biggest}
    for _ in range(6):
        anchored = [i for i, (k, q) in enumerate(pieces) if k is not None and biggest.get(k) == i and k not in small_ac]
        loose = [i for i in range(len(pieces)) if i not in set(anchored)]
        if not loose:
            break
        tree = STRtree([pieces[i][1] for i in anchored])
        moved = 0
        for i in loose:
            q = pieces[i][1]
            best, best_len = None, 0.0
            edge = q.boundary.buffer(2)
            for j in tree.query(q.buffer(2), predicate="intersects"):
                L = pieces[anchored[j]][1].boundary.intersection(edge).length
                if L > best_len:
                    best, best_len = anchored[j], L
            if best is not None and best_len > 5:
                pieces[best][1] = unary_union([pieces[best][1], q])
                pieces[i] = [None, None]
                moved += 1
        pieces = [p for p in pieces if p[1] is not None]
        biggest = {}
        for idx, (k, q) in enumerate(pieces):
            if k is not None and (k not in biggest or q.area > pieces[biggest[k]][1].area):
                biggest[k] = idx
        small_ac = set()
        if not moved:
            break
    final = {}
    for k, q in pieces:
        if k is None:
            continue
        final.setdefault(k, []).append(q)
    # Areas that never found a neighbour stay with their owner as before (drawn as their biggest part).
    keys = list(final)
    merged = [unary_union(final[k]) for k in keys]
    # An exact coverage: cut the city into faces along every subcatchment edge (noded on a
    # 0.1 ft grid), give each face to the first subcatchment holding it, and hairline gaps to the
    # neighbour sharing the longest edge. Neighbours then share their edges exactly, so they can
    # be simplified together.
    from shapely import set_precision
    from shapely.ops import polygonize

    merged = [set_precision(g, 0.1) for g in merged]
    edges = unary_union([g.boundary for g in merged])
    faces = [f for f in polygonize(edges) if f.area > 1]
    tree = STRtree(merged)
    owner = []
    for f in faces:
        hit = tree.query(f.representative_point(), predicate="within")
        owner.append(int(hit.min()) if len(hit) else -1)
    ftree = STRtree(faces)
    for _ in range(3):
        for i, f in enumerate(faces):
            if owner[i] >= 0 or f.area > GAP_FILL_AC * 43560:
                continue
            best, best_len = -1, 0.0
            for j in ftree.query(f, predicate="touches"):
                if owner[j] >= 0:
                    L = f.intersection(faces[j]).length
                    if L > best_len:
                        best, best_len = owner[j], L
            owner[i] = best
    # One piece each: faces cut off from a subcatchment's main body go to the neighbour they
    # share the longest edge with.
    for _ in range(6):
        by_owner: dict[int, list[int]] = defaultdict(list)
        for i, o in enumerate(owner):
            if o >= 0:
                by_owner[o].append(i)
        changed = 0
        for o, fl in by_owner.items():
            if len(fl) < 2:
                continue
            comps = _polys(unary_union([faces[i] for i in fl]))
            if len(comps) < 2:
                continue
            comps.sort(key=lambda g: -g.area)
            for comp in comps[1:]:
                mine = [i for i in fl if comp.contains(faces[i].representative_point())]
                edge_len: dict[int, float] = defaultdict(float)
                for j in ftree.query(comp, predicate="intersects"):
                    if owner[j] >= 0 and owner[j] != o:
                        edge_len[owner[j]] += comp.intersection(faces[j]).length
                if edge_len:
                    best = max(edge_len, key=edge_len.get)
                    for i in mine:
                        owner[i] = best
                    changed += 1
        if not changed:
            break
    parts: dict[int, list] = defaultdict(list)
    for f, o in zip(faces, owner):
        if o >= 0:
            parts[o].append(f)
    merged = [unary_union(parts[i]) if parts.get(i) else merged[i] for i in range(len(merged))]
    # Pieces split only by a crack (under 3 ft): bridged, without taking any neighbour's ground.
    tree = STRtree(merged)
    for i, g in enumerate(merged):
        if len(_polys(g)) < 2:
            continue
        closed = g.buffer(1.5, quad_segs=2).buffer(-1.5, quad_segs=2)
        others = [merged[j] for j in tree.query(closed, predicate="intersects") if j != i]
        if others:
            closed = closed.difference(unary_union(others))
        merged[i] = set_precision(unary_union(_polys(unary_union([g, closed]))), 0.1)
    simple = coverage_simplify(merged, OUTLINE_TOL_FT)
    dropped = 0
    for k in ids:
        if k not in final:
            del M.subs[k]
            dropped += 1
    for k, g, gs in zip(keys, merged, simple):
        s = M.subs[k]
        old = s["area"]
        a = g.area / 43560
        if a <= 0:
            del M.subs[k]
            continue
        s["area"] = a
        s["width"] = g.area / (300.0 if s["group"] == "open" else BLOCK_FLOW_FT)
        s["geom"] = g
        ps = _polys(gs.buffer(0)) or _polys(g)
        big = max(ps, key=lambda q: q.area)
        # Pinholes (slivers left between faces) are not drawn: only holes of a quarter acre or more.
        s["poly"] = Polygon(big.exterior, [h for h in big.interiors if Polygon(h).area >= 0.25 * 43560])
        s["drawn"] = True
        c = g.representative_point()
        s["x"], s["y"] = c.x, c.y
        if s.get("roof_pct") and old > 0:
            s["roof_pct"] = round(s["roof_pct"] * old / a, 1)
    if os.environ.get("TIDY_DEBUG"):
        import pickle
        pickle.dump({"keys": keys, "merged": merged, "simple": simple, "faces": faces, "owner": owner}, open(os.environ["TIDY_DEBUG"], "wb"))
    tot = sum(M.subs[k]["area"] for k in keys if k in M.subs)
    multi = sum(1 for g in merged if len(_polys(g)) > 1)
    print(f"  subcatchments tidied: {len(keys):,} ({dropped} merged away, {n_gap_subs} open-ground), {tot:,.0f} ac, "
          f"{multi} still in parts, in {time.time() - t0:.0f} s")


def add_upstream(M: Model, ctx) -> None:
    """Each creek's watershed upstream of the city, one subcatchment per WBD HUC12, into the creek's head."""
    from shapely.geometry import shape

    for f in read_fc("upstream_watersheds.geojson"):
        p = shape(f["geometry"])
        key = f["properties"]["creek"]
        head = ctx["creek_head"][key]
        a = p.area / 43560
        M.subs[f"UP_{key}_{f['properties']['huc12'][-4:]}"] = {
            "outlet": head, "area": a, "imperv": round(ctx["imperv"](p), 1), "width": p.area / 2500.0, "slope": 2.0,
            "poly": p, "x": p.centroid.x, "y": p.centroid.y, "group": "upstream", "unit": key, "geom": p,
            "desc": f"{f['properties']['name']} (USGS WBD HUC12 {f['properties']['huc12']}), outside the city"}


def add_interceptors(M: Model, ctx) -> None:
    """Interceptors along the rivers and creeks to the three plants; the plants' influent pump
    stations; the Central Schuylkill pumping station; separate sanitary interceptors up the
    creeks; dry-weather flow and RDII."""
    from shapely.geometry import LineString, Point

    dem = ctx["dem"]
    regs = ctx["regs"]
    D, S = ctx["delaware"], ctx["schuylkill"]

    def side(line: LineString, p: Point) -> float:
        s = line.project(p)
        a, b = line.interpolate(max(0, s - 50)), line.interpolate(min(line.length, s + 50))
        f = line.interpolate(s)
        return (b.x - a.x) * (p.y - f.y) - (b.y - a.y) * (p.x - f.x)

    groups: dict[str, list[dict]] = defaultdict(list)
    for r in regs:
        p = Point(r["x"], r["y"])
        L = r["letter"]
        if L == "D" and r["num"] <= 25 or L == "P":
            g, line = "NE_DEL", D
        elif L == "D":
            g, line = "SE_DEL", D
        elif L in "TF":
            g, line = "NE_TF", ctx["creek_lines"]["Tacony"]
        elif L == "C":
            g, line = "SW_COBBS", ctx["creek_lines"]["Cobbs"]
        else:
            g, line = ("SW_SCHE" if side(S, p) > 0 else "SW_SCHW"), S
        r["group"], r["s"] = g, line.project(p)
        r["line"] = line
        groups[g].append(r)
    plant_of = {"NE_DEL": "NE", "SE_DEL": "SE", "NE_TF": "NE", "SW_COBBS": "SW", "SW_SCHE": "SW", "SW_SCHW": "SW"}

    # The plants: influent wet well, four pumps, headworks.
    city_c = ctx["city"].centroid
    for key, pl in PLANTS.items():
        x, y = pl["xy"]
        dx, dy = city_c.x - x, city_c.y - y
        L = math.hypot(dx, dy)
        wx, wy = x + 500 * dx / L, y + 500 * dy / L
        g = dem.at(wx, wy)
        M.node(f"{key}_WETWELL", wx, wy, "S", ground=g, group="plant", unit=key, desc=f"{pl['name']}: influent pump station wet well")
        hx, hy = x + 900 * dx / L, y + 900 * dy / L
        M.node(f"{key}_HEADWORKS", hx, hy, "J", ground=g + 35, invert=g + 25, maxdepth=10.0, group="plant", unit=key)
        typ, stage = ctx["water_at"](x, y)
        M.node(f"{key}_EFFLUENT", x, y, "O", ground=dem.at(x, y), invert=-2.0, otype=typ, stage=stage, gated=False, group="plant", unit=key,
               desc=f"{pl['name']}: treated effluent outfall")
        M.link(f"{key}_OUTFALL_PIPE", f"{key}_HEADWORKS", f"{key}_EFFLUENT", "C", length=max(200.0, math.hypot(hx - x, hy - y)), group="plant", unit=key,
               shape="CIRCULAR", geom=[12.0], fixed=True)
        q = pl["peak_mgd"] * MGD / 4
        for k in range(1, 5):
            M.link(f"{key}_PUMP{k}", f"{key}_WETWELL", f"{key}_HEADWORKS", "P", curve=f"{key}_PUMPS", group="plant", unit=key)
        pl["pump_cfs"] = q

    # Interceptors along the Schuylkill and the creeks follow the bank: a guide line offset
    # from the river's or creek's centre line to the side most of its regulators are on.
    from shapely.ops import substring

    guides: dict[str, LineString] = {}
    for g, rs in groups.items():
        if g in ("NE_DEL", "SE_DEL"):
            continue
        line = rs[0]["line"]
        sgn = 1 if sum(1 if side(line, Point(r["x"], r["y"])) > 0 else -1 for r in rs) >= 0 else -1
        d = 350.0 if line is S else 120.0
        gl = ordered_line(line.offset_curve(sgn * d, join_style="round"))
        if Point(gl.coords[0]).distance(Point(line.coords[0])) > Point(gl.coords[-1]).distance(Point(line.coords[0])):
            gl = LineString(gl.coords[::-1])
        guides[g] = gl
        for r in rs:
            r["s"] = gl.project(Point(r["x"], r["y"]))
            r["line"] = gl
    # Interceptor nodes beside each regulator (on the guide line where there is one); dry-weather
    # outlet orifice and overflow weir.
    for r in regs:
        n = M.nodes[r["node"]]
        if r["group"] in guides:
            f = r["line"].interpolate(r["s"])
            ix, iy = f.x, f.y
        else:
            f = r["line"].interpolate(r["s"])
            dx, dy = f.x - n["x"], f.y - n["y"]
            L = math.hypot(dx, dy) or 1
            ix, iy = n["x"] + 80 * dx / L, n["y"] + 80 * dy / L
        r["int"] = M.node(f"I_{r['name']}", ix, iy, "J", ground=dem.at(ix, iy), group="interceptor", unit=r["group"])
    terminals: dict[str, str] = {}
    # Central Schuylkill pumping station: at the downstream end of the east-side interceptor.
    east = sorted(groups["SW_SCHE"], key=lambda r: r["s"])
    last = M.nodes[east[-1]["int"]]
    M.node("CSPS_WETWELL", last["x"] + 150, last["y"] - 150, "S", ground=dem.at(last["x"], last["y"]), group="plant", unit="CSPS",
           desc="Central Schuylkill pumping station (location assumed): lifts the east-side interceptor across the river")
    terminals["SW_SCHE"] = "CSPS_WETWELL"
    for g in ("NE_DEL", "NE_TF"):
        terminals[g] = "NE_WETWELL"
    terminals["SE_DEL"] = "SE_WETWELL"
    terminals["SW_COBBS"] = terminals["SW_SCHW"] = "SW_WETWELL"
    plant_xy = {k: Point(*v["xy"]) for k, v in PLANTS.items()}
    chains: dict[str, list[list[dict]]] = {}
    for g, rs in groups.items():
        line = rs[0]["line"]
        if g in ("NE_DEL", "SE_DEL"):
            st = line.project(plant_xy[plant_of[g]])
        else:
            st = line.length + 1
        up = sorted([r for r in rs if r["s"] <= st], key=lambda r: r["s"])
        dn = sorted([r for r in rs if r["s"] > st], key=lambda r: -r["s"])
        chains[g] = [c for c in (up, dn) if c]
    k_int = 0
    ctx["int_links"] = []
    for g, cs in chains.items():
        for chain0 in cs:
            # The main line runs along the river; regulators well inland join it by a branch
            # sewer to the nearest main-line manhole, so the interceptor doesn't zigzag inland.
            line = chain0[0]["line"]
            near = [r for r in chain0 if line.distance(Point(M.nodes[r["int"]]["x"], M.nodes[r["int"]]["y"])) <= MAIN_LINE_FT]
            chain = near or chain0
            for r in chain0:
                if r in chain:
                    continue
                ni = M.nodes[r["int"]]
                tgt = min(chain, key=lambda q: math.hypot(M.nodes[q["int"]]["x"] - ni["x"], M.nodes[q["int"]]["y"] - ni["y"]))
                nt = M.nodes[tgt["int"]]
                k_int += 1
                M.link(f"INT_{g}_{k_int:03d}", r["int"], tgt["int"], "C", length=max(MIN_PIPE_FT, math.hypot(ni["x"] - nt["x"], ni["y"] - nt["y"])),
                       group="interceptor", unit=g, branch=True)
                ctx["int_links"].append(f"INT_{g}_{k_int:03d}")
            for a, b in zip(chain, chain[1:] + [None]):
                bn = b["int"] if b else terminals[g]
                na, nb = M.nodes[a["int"]], M.nodes[bn]
                k_int += 1
                L = math.hypot(na["x"] - nb["x"], na["y"] - nb["y"])
                verts = []
                if g in guides and b is not None and abs(b["s"] - a["s"]) > 100:
                    seg = substring(guides[g], min(a["s"], b["s"]), max(a["s"], b["s"]))
                    verts = list(seg.coords)[1:-1]
                    if b["s"] < a["s"]:
                        verts = verts[::-1]
                    L = max(L, seg.length)
                M.link(f"INT_{g}_{k_int:03d}", a["int"], bn, "C", verts=verts, length=max(L, MIN_PIPE_FT), group="interceptor", unit=g)
                ctx["int_links"].append(f"INT_{g}_{k_int:03d}")
    # The force main from the Central Schuylkill pumping station to the west-side interceptor.
    west = groups["SW_SCHW"]
    cs = M.nodes["CSPS_WETWELL"]
    tgt = min(west, key=lambda r: math.hypot(M.nodes[r["int"]]["x"] - cs["x"], M.nodes[r["int"]]["y"] - cs["y"]) if r["s"] >= east[-1]["s"] - 3000 else 1e12)
    M.node("CSPS_DISCHARGE", cs["x"] - 200, cs["y"] - 100, "J", ground=cs["ground"], group="plant", unit="CSPS")
    for k in range(1, 4):
        M.link(f"CSPS_PUMP{k}", "CSPS_WETWELL", "CSPS_DISCHARGE", "P", curve="CSPS_PUMPS", group="plant", unit="CSPS")
    tn = M.nodes[tgt["int"]]
    M.link("CSPS_FORCE_MAIN", "CSPS_DISCHARGE", tgt["int"], "C", length=max(200, math.hypot(cs["x"] - tn["x"], cs["y"] - tn["y"])),
           shape="FORCE_MAIN", group="plant", unit="CSPS")

    # Separate sanitary interceptors up the creeks, into the nearest combined interceptor.
    all_int = [(r["int"], M.nodes[r["int"]]["x"], M.nodes[r["int"]]["y"], plant_of[r["group"]]) for r in regs]
    san_nodes: list[tuple[str, float, float]] = []
    target = {"Wissahickon": "SW_SCHE", "Pennypack": "NE_DEL", "Poquessing": "NE_DEL", "Tacony": "NE_TF", "Cobbs": "SW_COBBS"}
    for key, line in ctx["creek_lines"].items():
        cands = [r for r in groups[target[key]]]
        # Where it joins: the interceptor node nearest the creek, the one furthest upstream along it.
        best = min(cands, key=lambda r: (line.distance(Point(M.nodes[r["int"]]["x"], M.nodes[r["int"]]["y"])) > 3000, line.project(Point(M.nodes[r["int"]]["x"], M.nodes[r["int"]]["y"]))))
        bnode = M.nodes[best["int"]]
        s_end = line.project(Point(bnode["x"], bnode["y"]))
        n = max(1, round(s_end / 2500))
        prev = None
        for k in range(n + 1):
            s = s_end * k / n
            if k == n:
                break
            p = line.interpolate(s)
            a, b = line.interpolate(max(0, s - 50)), line.interpolate(min(line.length, s + 50))
            tx, ty = b.x - a.x, b.y - a.y
            tl = math.hypot(tx, ty) or 1
            x, y = p.x - 150 * ty / tl, p.y + 150 * tx / tl
            nm = M.node(f"SAN_{key}_{k:02d}", x, y, "J", ground=dem.at(x, y), group="sanitary", unit=key)
            san_nodes.append((nm, x, y))
            if prev:
                M.link(f"SAN_{key}_P{k:02d}", prev, nm, "C", length=max(100, math.hypot(x - M.nodes[prev]["x"], y - M.nodes[prev]["y"])), group="sanitary", unit=key)
            prev = nm
        # The last reach: along the river's interceptor route where there is one.
        verts = []
        tg = guides.get(target[key])
        pn = M.nodes[prev]
        if tg is not None:
            s0 = tg.project(Point(pn["x"], pn["y"]))
            if abs(s0 - best["s"]) > 200:
                seg = substring(tg, min(s0, best["s"]), max(s0, best["s"]))
                verts = list(seg.coords)[:-1] if s0 < best["s"] else list(seg.coords)[::-1][:-1]
        Lv = sum(math.dist(u, v) for u, v in zip([(pn["x"], pn["y"])] + verts, verts + [(bnode["x"], bnode["y"])]))
        M.link(f"SAN_{key}_P{n:02d}", prev, best["int"], "C", verts=verts, length=max(MIN_PIPE_FT, Lv), group="sanitary", unit=key)
        for nm, *_ in san_nodes:
            if nm.startswith(f"SAN_{key}_"):
                M.nodes[nm]["plant"] = plant_of[target[key]]

    # Dry-weather flow by area: each combined trunk node for its own piece; each separate
    # drainage unit at the nearest sanitary or interceptor node. Scaled per plant afterwards.
    plant_area: dict[str, float] = defaultdict(float)
    for r in regs:
        for nm in [r["node"]] + [k for k, v in M.nodes.items() if v.get("unit") == r["name"] and v.get("group") == "combined" and k != r["node"]]:
            pass
    unit_plant = {r["name"]: plant_of[r["group"]] for r in regs}
    via = ctx.get("via", {})
    for u in via:
        t = u
        while t in via:
            t = via[t]
        unit_plant[u] = unit_plant[t]
    for sid, s in M.subs.items():
        if s["group"] == "combined":
            M.dwf[s["outlet"]] += s["area"]
            plant_area[unit_plant[s["unit"]]] += s["area"]
    san_and_int = san_nodes + [(i, x, y) for i, x, y, _ in all_int]
    plant_by_node = {i: p for i, x, y, p in all_int}
    plant_by_node.update({nm: M.nodes[nm]["plant"] for nm, *_ in san_nodes})
    for u in ctx["sep_units"]:
        c = u["poly"].centroid
        nm = min(san_and_int, key=lambda t: (t[1] - c.x) ** 2 + (t[2] - c.y) ** 2)[0]
        a = u["poly"].area / 43560
        M.dwf[nm] += a
        plant_area[plant_by_node[nm]] += a
        if nm.startswith("SAN_"):
            M.rdii[nm] += a
    node_plant = dict(plant_by_node)
    for sid, s in M.subs.items():
        if s["group"] == "combined":
            node_plant[s["outlet"]] = unit_plant[s["unit"]]
    for nm in list(M.dwf):
        p = node_plant[nm]
        M.dwf[nm] = M.dwf[nm] / plant_area[p] * PLANTS[p]["dwf_mgd"] * MGD
    ctx["plant_area"] = plant_area
    # Suburban contract flows, at the far ends of the system.
    M.dwf["SAN_Poquessing_00"] += CONTRACT["NE"][1] * MGD
    M.tags["SAN_Poquessing_00"] = CONTRACT["NE"][0]
    M.dwf["SAN_Cobbs_00"] += CONTRACT["SW"][1] * MGD
    M.tags["SAN_Cobbs_00"] = CONTRACT["SW"][0]

    # What each regulator lets through to the interceptor: the plant's peak shared by area.
    for r in regs:
        p = plant_of[r["group"]]
        r["qcap"] = PLANTS[p]["peak_mgd"] * MGD * r["area"] / plant_area[p]
        d = (r["qcap"] / (0.65 * math.pi / 4 * math.sqrt(64.4))) ** 0.4
        r["dwo_d"] = round(max(0.5, d), 2)
        M.link(f"DWO_{r['name']}", r["node"], r["int"], "O", geom=[r["dwo_d"]], group="regulator", unit=r["name"],
               desc="Dry-weather outlet to the interceptor")
        M.link(f"OVF_{r['name']}", r["node"], r["dest"], "W", group="regulator", unit=r["name"], desc="Regulator overflow weir (CSO)")
    ctx["groups"], ctx["chains"], ctx["plant_of"], ctx["san_nodes"] = groups, chains, plant_of, san_nodes
    print(f"  interceptors: {k_int} reaches, {len(san_nodes)} sanitary nodes; areas by plant (ac): "
          + ", ".join(f"{k} {v:,.0f}" for k, v in plant_area.items()))


#: Storage-node LID designs (OpenSWMM 6) and subcatchment LID designs (SWMM 5).
NODE_LIDS = {
    "Trench": {"layers": [("SURFACE", "6 0.1"), ("AGGREGATE", "36 0.40 100"), ("BOTTOM", "0.2 0")], "depth_in": 42, "ud_layer": 2,
               "about": "Tree trenches, infiltration trenches and subsurface basins: stone under the street, a slow-release underdrain"},
    "Bioretention": {"layers": [("SURFACE", "9 0.1"), ("MEDIA", "18 0.45 0.20 0.08 2 10 3"), ("AGGREGATE", "12 0.40 100"), ("BOTTOM", "0.1 0")],
                     "depth_in": 39, "ud_layer": 3, "about": "Rain gardens, planters, bumpouts, swales and basins: ponding over soil over stone"},
}
SUB_LIDS = {
    "GreenRoof": ("GR", ["SURFACE    3   0     0.1   1.0  5", "SOIL       4   0.5   0.2   0.1  1.0  10  3.5", "DRAINMAT   1   0.5   0.1"], "Green roofs: 4 in of growing medium over a drainage mat"),
    "PorousPave": ("PP", ["SURFACE    0.05  0  0.012  1.0  5", "PAVEMENT   6  0.15  0  100  0", "STORAGE    12  0.75  0.2  0", "DRAIN      0.5  0.5  6  6"],
                   "Porous asphalt, concrete and pavers over 12 in of stone"),
    "BlueRoof": ("RB", ["STORAGE    3  1.0  0  0", "DRAIN      0.05  0.5  0  0"], "Blue roofs: up to 3 in held on the roof, let off slowly"),
    "Cistern": ("RB", ["STORAGE    48  1.0  0  0", "DRAIN      0.5  0.5  0  24"], "Cisterns: roof water held a day before it drains"),
    "TrenchLid": ("IT", ["SURFACE    6  0  0.1  1.0  5", "STORAGE    36  0.40  0.2  0", "DRAIN      0.5  0.5  6  6"],
                  "Smaller tree trenches, trenches and subsurface basins, on their subcatchment"),
    "BioretentionLid": ("BC", ["SURFACE    9  0  0.1  1.0  5", "SOIL       18  0.45  0.20  0.08  2  10  3", "STORAGE    12  0.40  0.2  0", "DRAIN      0.5  0.5  6  6"],
                        "Smaller rain gardens, planters, bumpouts and swales, on their subcatchment"),
}


def streets_for_interceptors(M: Model, ctx) -> None:
    """Interceptors and sanitary sewers run under the streets too: each one between its two
    manholes follows the shortest street path, where the streets don't wander far."""
    net = ctx["net"]
    k = 0
    for nm, L in M.links.items():
        if L["kind"] != "C" or not (L.get("group") in ("interceptor", "sanitary") or nm.endswith("_OUT") or L.get("shape") == "FORCE_MAIN"):
            continue
        if L.get("verts") and nm.endswith("_OUT"):
            continue
        a, b = M.nodes[L["a"]], M.nodes[L["b"]]
        path = net.route(np.array([a["x"], a["y"]]), np.array([b["x"], b["y"]]))
        if not path:
            continue
        full = [(a["x"], a["y"])] + path + [(b["x"], b["y"])]
        L["verts"] = path
        L["length"] = max(L["length"] * 0 + sum(math.dist(u, v) for u, v in zip(full, full[1:])), MIN_PIPE_FT)
        k += 1
    print(f"  {k} interceptors, sanitary sewers, outfall pipes and force mains laid under the streets")


def add_gsi(M: Model, ctx) -> None:
    """PWD's green stormwater infrastructure where it is built (complete, verified or under
    construction): vegetated and stone systems as storage-node LIDs, one pair per sewershed or
    storm unit, each fed by its greened area; roofs, porous paving and cisterns as subcatchment LIDs."""
    import csv

    from shapely import STRtree
    from shapely.geometry import MultiPoint, Point

    rows = [r for r in csv.DictReader((SRC / "gsi_systems.csv").open()) if r["status"] in GSI_BUILT]
    ids = [k for k, s in M.subs.items() if s["group"] in ("combined", "storm", "open")]
    tree = STRtree([M.subs[k]["geom"] for k in ids])
    node_sys: dict[tuple[str, str], list] = defaultdict(list)
    sub_sys: dict[tuple[str, str], list] = defaultdict(list)
    skipped = 0
    for r in rows:
        p = Point(float(r["x"]), float(r["y"]))
        hit = tree.query(p, predicate="intersects")
        if not len(hit):
            skipped += 1
            continue
        sid = ids[int(hit[0])]
        a = max(20.0, float(r["area_ft2"] or 0))
        if r["type"] in GSI_NODE_TYPES:
            node_sys[(M.subs[sid]["unit"], GSI_NODE_TYPES[r["type"]])].append((sid, p, a))
        elif GSI_SUB_TYPES.get(r["type"]):
            sub_sys[(sid, GSI_SUB_TYPES[r["type"]])].append(a)
    n_nodes = 0
    # The biggest clusters go on storage nodes (OpenSWMM 6 storage-node LIDs, the costly kind to
    # route); every other system is an ordinary LID on the subcatchment it sits in.
    ranked = sorted(node_sys.items(), key=lambda kv: -sum(a for _, _, a in kv[1]))
    on_nodes = dict(ranked[:NODE_LID_COUNT])
    for (unit, design), syss in ranked[NODE_LID_COUNT:]:
        for sid, _, a in syss:
            sub_sys[(sid, design + "Lid")].append(a)
    for (unit, design), syss in sorted(on_nodes.items()):
        foot = sum(a for _, _, a in syss)
        # The piece holding the most footprint is where it drains.
        by_sub: dict[str, float] = defaultdict(float)
        for sid, _, a in syss:
            by_sub[sid] += a
        host = max(by_sub, key=by_sub.get)
        imp_area = sum(M.subs[s]["area"] * 43560 * M.subs[s]["imperv"] / 100 for s in by_sub)
        greened = min(LOAD_RATIO * foot, 0.6 * imp_area)
        if greened < 2000:
            continue
        # Take the greened area out of the pieces it comes from (it is impervious).
        for sid, a in by_sub.items():
            s = M.subs[sid]
            take_ac = greened * a / foot / 43560
            imp_ac = s["area"] * s["imperv"] / 100
            take_ac = min(take_ac, imp_ac * 0.95)
            s["area"] -= take_ac
            s["imperv"] = round(100 * (imp_ac - take_ac) / s["area"], 1) if s["area"] > 0 else 0
        # The storage node stands in for the systems, beside the manhole they drain to.
        to_n = M.nodes[M.subs[host]["outlet"]]
        cx, cy = to_n["x"] + (90 if design == "Trench" else -90), to_n["y"] + 90
        tag = "T" if design == "Trench" else "B"
        g = M.node(f"G{tag}_{unit}", cx, cy, "S", ground=ctx["dem"].at(cx, cy), group="gsi", unit=unit, area_ft2=foot,
                   depth=NODE_LIDS[design]["depth_in"] / 12, design=design, count=len(syss),
                   desc=f"{len(syss)} PWD {design.lower()} systems, {foot:,.0f} sq ft")
        M.lid_nodes[g] = design
        poly = MultiPoint([p for _, p, _ in syss]).buffer(60).intersection(ctx["combined"].union(ctx["city"]))
        M.subs[f"S_{g}"] = {"outlet": g, "area": greened / 43560, "imperv": 100.0, "width": math.sqrt(greened) * 2, "slope": 1.0,
                            "poly": max(getattr(poly, "geoms", [poly]), key=lambda q: q.area), "x": cx, "y": cy, "group": "gsi", "unit": unit,
                            "geom": poly, "desc": f"Greened area draining to {g}"}
        to = M.subs[host]["outlet"]
        nsys = len(syss)
        M.link(f"UD_{g}", g, to, "O", geom=[round(min(2.0, 0.33 * math.sqrt(nsys)), 2)], group="gsi", unit=unit, gsi_ud=True,
               desc="Underdrain (slow release)")
        M.link(f"OV_{g}", g, to, "W", group="gsi", unit=unit, crest=NODE_LIDS[design]["depth_in"] / 12 - 0.15,
               length=round(min(40.0, 2.0 * math.sqrt(nsys)), 1), desc="Overflow back to the sewer")
        M.lid_node_outlets.append((f"UD_{g}", NODE_LIDS[design]["ud_layer"]))
        n_nodes += 1
    n_sub = 0
    for (sid, design), areas in sorted(sub_sys.items()):
        s = M.subs[sid]
        total = sum(areas)
        if total > 0.5 * s["area"] * 43560:
            total = 0.5 * s["area"] * 43560
        n = len(areas)
        imp = s["area"] * 43560 * s["imperv"] / 100
        from_imp = {"GreenRoof": 0.0, "BlueRoof": 0.0, "PorousPave": min(100.0, 200 * total / max(imp, 1)),
                    "Cistern": min(100.0, 100 * 2500 * n / max(imp, 1)),
                    "TrenchLid": min(95.0, 100 * LOAD_RATIO * total / max(imp, 1)),
                    "BioretentionLid": min(95.0, 100 * LOAD_RATIO * total / max(imp, 1))}[design]
        M.lid_usage.append((sid, design, n, total / n, round(from_imp, 2)))
        n_sub += 1
    ctx["gsi_counts"] = {"systems": len(rows), "outside": skipped, "nodes": n_nodes, "sub_lids": n_sub}
    print(f"  GSI: {len(rows)} built systems -> {n_nodes} storage-node LIDs, {n_sub} subcatchment LID rows ({skipped} outside the subcatchments)")


#: NOAA Atlas 14 (vol. 2) 5-year depths at Philadelphia (in) by duration (min): what the
#: sewers are sized for, the usual design storm for city sewers.
ATLAS14_5YR = {5: 0.491, 10: 0.785, 15: 0.986, 30: 1.35, 60: 1.70, 120: 2.10, 180: 2.29, 360: 2.81}
TC_INLET_MIN = 10.0
DESIGN_V_FPS = 3.0


def design_intensity(tc_min: float) -> float:
    """The 5-year intensity (in/hr) for a storm lasting tc_min, log-log between Atlas 14 durations."""
    d = sorted(ATLAS14_5YR)
    t = min(max(tc_min, d[0]), d[-1])
    for a, b in zip(d, d[1:]):
        if t <= b:
            f = math.log(t / a) / math.log(b / a)
            depth = math.exp(math.log(ATLAS14_5YR[a]) + f * (math.log(ATLAS14_5YR[b]) - math.log(ATLAS14_5YR[a])))
            return depth * 60 / t
    return ATLAS14_5YR[d[-1]] * 60 / d[-1]


def grade_and_size(M: Model, ctx) -> None:
    """Design flows down every gravity sewer, then inverts from the top down (cover and a minimum
    slope) and the smallest standard section that carries the flow."""
    from graphlib import TopologicalSorter

    # Design flow: the rational method, Q = C A i(Tc), with C A accumulated downstream and the
    # time of concentration growing by the travel time down each pipe (at DESIGN_V_FPS).
    local = defaultdict(float)
    ca_local = defaultdict(float)
    for s in M.subs.values():
        if s["group"] == "upstream":
            continue
        c = 0.25 + 0.65 * s["imperv"] / 100
        ca_local[s["outlet"]] += c * s["area"]
    regs = {r["node"]: r for r in ctx["regs"]}
    for r in ctx["regs"]:
        local[r["int"]] += r["qcap"]
    for nm, q in M.dwf.items():
        if nm.startswith("SAN_"):
            local[nm] += 3.0 * q
    grav = {k: l for k, l in M.links.items() if l["kind"] == "C" and l.get("group") not in ("creek",) and l.get("shape") != "FORCE_MAIN" and not l.get("fixed")}
    down = defaultdict(list)
    ups = defaultdict(list)
    for k, l in grav.items():
        down[l["a"]].append(k)
        ups[l["b"]].append(k)
    deps = {n: [grav[k]["a"] for k in ups[n]] for n in M.nodes}
    for r in ctx["regs"]:
        deps[r["int"]].append(r["node"])
    ts = TopologicalSorter(deps)
    order = list(ts.static_order())
    flow = defaultdict(float)
    ca = defaultdict(float)
    tc = defaultdict(lambda: TC_INLET_MIN)
    extra = defaultdict(float)
    for n in order:
        # A regulator passes only its dry-weather outlet's share on; the interceptor gets qcap (local).
        ins = [k for k in ups[n] if grav[k]["a"] not in regs]
        ca[n] = ca_local[n] + sum(ca[grav[k]["a"]] for k in ins)
        tc[n] = max([TC_INLET_MIN] + [tc[grav[k]["a"]] + grav[k]["length"] / DESIGN_V_FPS / 60 for k in ins])
        extra[n] = local[n] + sum(extra[grav[k]["a"]] for k in ins)
        flow[n] = ca[n] * design_intensity(tc[n]) + extra[n]
    for k, l in grav.items():
        l["q"] = flow[l["a"]] if l["a"] not in regs else 0
    # Inverts, top down.
    for n in order:
        nd = M.nodes[n]
        if nd["kind"] == "O" or "invert" in nd and nd.get("group") in ("creek", "plant"):
            continue
        g = nd.get("ground", 0.0)
        cover = INT_COVER_FT if nd.get("group") in ("interceptor", "sanitary") else COVER_FT
        if nd["kind"] == "S":
            continue
        out = [grav[k] for k in down[n]]
        dmax = 0.0
        for l in out:
            b = M.nodes[l["b"]]
            sg = max(SMIN, (g - b.get("ground", g)) / l["length"])
            shp, dims = size_pipe(max(l["q"], 0.5), sg)
            dmax = max(dmax, dims[0])
        inv = g - cover - dmax
        for k in ups[n]:
            l = grav[k]
            a = M.nodes[l["a"]]
            smin = SMIN_INT if l.get("group") in ("interceptor", "sanitary") else SMIN
            inv = min(inv, a["invert"] - smin * l["length"])
        if n in {r["int"] for r in ctx["regs"]}:
            reg = M.nodes[[r["node"] for r in ctx["regs"] if r["int"] == n][0]]
            inv = min(inv, reg["invert"] - 1.0)
        nd["invert"] = inv
    # Wet wells: below whatever comes in.
    for n, nd in M.nodes.items():
        if nd["kind"] == "S" and nd.get("group") == "plant":
            ins = [M.nodes[l["a"]]["invert"] - SMIN_INT * l["length"] for l in M.links.values() if l["b"] == n and l["kind"] == "C"]
            nd["invert"] = min(ins) - 3.0 if ins else nd["ground"] - 30
            nd["depth"] = max(30.0, nd["ground"] - nd["invert"] + 5)
        elif nd["kind"] == "S":
            nd["invert"] = nd["ground"] - nd["depth"]
    # Sections.
    adverse = 0
    for k, l in grav.items():
        a, b = M.nodes[l["a"]], M.nodes[l["b"]]
        if b["kind"] == "O" and "invert" not in b:
            b["invert"] = a["invert"] - SMIN * l["length"]
        s = (a["invert"] - b["invert"]) / l["length"]
        if s <= 0:
            adverse += 1
        l["slope"] = s
        shp, dims = size_pipe(max(l["q"], 0.5), max(s, SMIN_INT))
        l["shape"], l["geom"] = shp, dims
        l["n"] = N_PIPE
    # Junction depth: up to the ground (or the creek's top).
    for n, nd in M.nodes.items():
        if nd["kind"] == "J" and "maxdepth" not in nd:
            nd["maxdepth"] = max(nd["ground"] - nd["invert"], 2.0)
    # Regulators: the outlet orifice at the bottom, the overflow weir above it.
    for r in ctx["regs"]:
        reg = M.nodes[r["node"]]
        trunk_q = sum(grav[k]["q"] for k in ups[r["node"]]) + local[r["node"]]
        w = M.links[f"OVF_{r['name']}"]
        w["crest"] = round(1.5 * r["dwo_d"], 2)
        w["length"] = round(max(4.0, trunk_q / (3.33 * 2.0 ** 1.5)), 1)
        d = M.nodes[r["dest"]]
        if d["kind"] == "O":
            d["invert"] = reg["invert"] + w["crest"] - 0.5
    ctx["adverse"] = adverse
    sizes = [l["geom"][0] for l in grav.values()]
    print(f"  graded {len(grav)} sewers ({adverse} adverse), largest {max(sizes):.0f} ft")


# ---------------------------------------------------------------- the storm
def gauges(city) -> list[tuple[str, float, float, str]]:
    """Nine rain gauges on a 3 x 3 grid over the city."""
    x0, y0, x1, y1 = city.bounds
    names = [["Southwest", "South", "Navy Yard"], ["West", "Center City", "Port Richmond"], ["Roxborough", "Olney", "Far Northeast"]]
    out = []
    for j, yy in enumerate(np.linspace(y0 + (y1 - y0) / 6, y1 - (y1 - y0) / 6, 3)):
        for i, xx in enumerate(np.linspace(x0 + (x1 - x0) / 6, x1 - (x1 - x0) / 6, 3)):
            out.append((f"RG_{safe(names[j][i])}", float(xx), float(yy), names[j][i]))
    return out


def hyetograph(depth_in: float, hours: float, step_min: int = 5) -> list[float]:
    """Alternating-block intensities (in/hr): depth in any duration D within the storm about
    depth * (D / storm)^0.5, the peak a little before the middle."""
    n = int(hours * 60 / step_min)
    cum = [depth_in * ((k * step_min) / (hours * 60)) ** 0.5 for k in range(n + 1)]
    blocks = sorted([cum[k + 1] - cum[k] for k in range(n)], reverse=True)
    out = [0.0] * n
    centre = int(n * 0.4)
    order = [centre]
    for k in range(1, n):
        c = centre + ((k + 1) // 2) * (1 if k % 2 else -1)
        if 0 <= c < n:
            order.append(c)
    for k in range(n):
        if k not in order:
            order.append(k)
    for b, pos in zip(blocks, order):
        out[pos] = b * 60 / step_min
    return out


# ---------------------------------------------------------------- writing the .inp
def fmt(v: float, d: int = 2) -> str:
    return f"{v:.{d}f}"


def inp_text(M: Model, ctx) -> str:
    from datetime import datetime, timedelta

    L: list[str] = []
    a = L.append
    t0 = datetime.strptime(f"{DAY} {START}", "%Y-%m-%d %H:%M")  # noqa: DTZ007
    t1 = datetime.strptime(f"{DAY} {END}", "%Y-%m-%d %H:%M")  # noqa: DTZ007
    md = lambda t: t.strftime("%m/%d/%Y")  # noqa: E731
    a("[TITLE]")
    a("Philadelphia, citywide: every PWD sewershed, its regulator and CSO outfall, the interceptors, the three plants,")
    a("the creeks, PWD's green stormwater infrastructure and the Delaware tide, in a storm cell crossing the city.")
    a("Sewersheds, outfalls, GSI, creeks, terrain, imperviousness and the tide are public data; the pipes are ASSUMED.")
    a("")
    a("[OPTIONS]")
    for k, v in [("FLOW_UNITS", "CFS"), ("INFILTRATION", "HORTON"), ("FLOW_ROUTING", "DYNWAVE"), ("LINK_OFFSETS", "DEPTH"),
                 ("MIN_SLOPE", "0"), ("ALLOW_PONDING", "YES"), ("SKIP_STEADY_STATE", "NO"),
                 ("START_DATE", md(t0)), ("START_TIME", t0.strftime("%H:%M:00")), ("REPORT_START_DATE", md(t0)),
                 ("REPORT_START_TIME", t0.strftime("%H:%M:00")), ("END_DATE", md(t1)), ("END_TIME", t1.strftime("%H:%M:00")),
                 ("SWEEP_START", "01/01"), ("SWEEP_END", "12/31"), ("DRY_DAYS", "3"), ("REPORT_STEP", REPORT_STEP),
                 ("WET_STEP", "00:01:00"), ("DRY_STEP", "00:05:00"), ("ROUTING_STEP", "0:00:10"), ("RULE_STEP", "00:00:30"),
                 ("INERTIAL_DAMPING", "PARTIAL"), ("NORMAL_FLOW_LIMITED", "BOTH"), ("FORCE_MAIN_EQUATION", "H-W"),
                 ("VARIABLE_STEP", "0.75"), ("LENGTHENING_STEP", "10"), ("MIN_SURFAREA", "12.566"), ("MAX_TRIALS", "8"),
                 ("HEAD_TOLERANCE", "0.005"), ("SYS_FLOW_TOL", "5"), ("LAT_FLOW_TOL", "5"), ("MINIMUM_STEP", "0.5"), ("THREADS", "4")]:
        a(f"{k:<20} {v}")
    a("")
    a("[EVAPORATION]")
    a("CONSTANT         0.15")
    a("DRY_ONLY         NO")
    a("")
    G = gauges(ctx["city"])
    a("[RAINGAGES]")
    a(";;Name                 Format    Interval SCF      Source")
    for g, x, y, label in G:
        a(f";{label}")
        a(f"{g:<22} INTENSITY 0:05     1.0      TIMESERIES {g}")
    a("")

    def gauge_of(x: float, y: float) -> str:
        return min(G, key=lambda t: (t[1] - x) ** 2 + (t[2] - y) ** 2)[0]

    subs = M.subs
    a("[SUBCATCHMENTS]")
    a(";;Name                 Rain Gage              Outlet                 Area     %Imperv  Width    %Slope   CurbLen")
    for sid, s in subs.items():
        if s.get("desc"):
            a(f";{s['desc']}")
        a(f"{sid:<22} {gauge_of(s['x'], s['y']):<22} {s['outlet']:<22} {s['area']:<8.3f} {s['imperv']:<8.1f} {s['width']:<8.0f} {s['slope']:<8.2f} 0")
    a("")
    a("[SUBAREAS]")
    a(";;Subcatchment         N-Imperv   N-Perv     S-Imperv   S-Perv     PctZero    RouteTo")
    for sid in subs:
        a(f"{sid:<22} 0.015      0.24       0.06       0.2        25         OUTLET")
    a("")
    a("[INFILTRATION]")
    a(";;Subcatchment         MaxRate    MinRate    Decay      DryTime    MaxInfil")
    for sid in subs:
        a(f"{sid:<22} 3          0.3        4          7          0")
    a("")
    a("[LID_CONTROLS]")
    a(";;Name           Type/Layer Parameters")
    for nm, (typ, layers, about) in SUB_LIDS.items():
        a(f";; {about}")
        a(f"{nm:<16} {typ}")
        for ly in layers:
            a(f"{nm:<16} {ly}")
    for nm, d in NODE_LIDS.items():
        a(f";; {d['about']} (on a storage node: OpenSWMM 6)")
        a(f"{nm:<16} NODE")
        for kind, vals in d["layers"]:
            a(f"{nm:<16} {kind:<10} {vals}")
    a("")
    a("[LID_USAGE]")
    a(";;Subcatchment         LID Process      Number  Area       Width      InitSat    FromImp    ToPerv")
    for sid, design, n, area, from_imp in M.lid_usage:
        a(f"{sid:<22} {design:<16} {n:<7} {area:<10.0f} 0.0        0          {from_imp:<10.2f} 0")
    a("")
    a("[LID_NODES]")
    a(";;Node                 Control          InitSat%")
    for nm, d in M.lid_nodes.items():
        a(f"{nm:<22} {d:<16} 0")
    a("")
    a("[LID_NODE_OUTLETS]")
    a(";;Link                 Layer  Position")
    for ln, layer in M.lid_node_outlets:
        a(f"{ln:<22} {layer:<6} BOTTOM")
    a("")
    nodes = M.nodes
    a("[JUNCTIONS]")
    a(";;Name                 Elevation  MaxDepth   InitDepth  SurDepth   Aponded")
    for nm, n in nodes.items():
        if n["kind"] == "J":
            init = max(0.0, min(n["maxdepth"], TIDE_START_FT - n["invert"])) if n.get("group") == "creek" and n.get("tidal") else 0.0
            # A node on the 2D surface ponds on its cells, not in a fixed pond of its own.
            pond = 0 if n.get("coupled") else 5000
            a(f"{nm:<22} {fmt(n['invert']):<10} {fmt(n['maxdepth']):<10} {fmt(init):<10} 0          {pond}")
    a("")
    a("[OUTFALLS]")
    a(";;Name                 Elevation  Type       Stage Data       Gated    Route To")
    for nm, n in nodes.items():
        if n["kind"] == "O":
            if n.get("desc"):
                a(f";{n['desc']}")
            a(f"{nm:<22} {fmt(n['invert']):<10} {n['otype']:<10} {n['stage']:<16} {'YES' if n.get('gated') else 'NO'}")
    a("")
    a("[STORAGE]")
    a(";;Name                 Elev.    MaxDepth   InitDepth  Shape      Curve Type/Params            SurDepth  Fevap")
    for nm, n in nodes.items():
        if n["kind"] == "S":
            if n.get("desc"):
                a(f";{n['desc']}")
            area = n.get("area_ft2") or (8000 if nm.startswith("CSPS") else 20000)
            init = 6.0 if n.get("group") == "plant" else 0
            a(f"{nm:<22} {fmt(n['invert']):<8} {fmt(n['depth']):<10} {init:<10} FUNCTIONAL 0         0         {area:<10.0f} 0        0")
    a("")
    links = M.links
    a("[CONDUITS]")
    a(";;Name                 From Node              To Node                Length     Roughness  InOffset   OutOffset  InitFlow   MaxFlow")
    for nm, l in links.items():
        if l["kind"] == "C":
            n = 120 if l.get("shape") == "FORCE_MAIN" else l.get("n", N_PIPE)
            a(f"{nm:<22} {l['a']:<22} {l['b']:<22} {l['length']:<10.0f} {n:<10} 0          0          0          0")
    a("")
    a("[PUMPS]")
    a(";;Name                 From Node              To Node                Pump Curve       Status   Startup Shutoff")
    for nm, l in links.items():
        if l["kind"] == "P":
            a(f"{nm:<22} {l['a']:<22} {l['b']:<22} {l['curve']:<16} OFF      0       0")
    a("")
    a("[ORIFICES]")
    a(";;Name                 From Node              To Node                Type         Offset     Qcoeff     Gated    CloseTime")
    for nm, l in links.items():
        if l["kind"] == "O":
            if l.get("desc"):
                a(f";{l['desc']}")
            a(f"{nm:<22} {l['a']:<22} {l['b']:<22} SIDE         0          {0.65 if nm.startswith('DWO') else 0.6:<10} NO       0")
    a("")
    a("[WEIRS]")
    a(";;Name                 From Node              To Node                Type         CrestHt    Qcoeff     Gated    EndCon   EndCoeff   Surcharge")
    for nm, l in links.items():
        if l["kind"] == "W":
            if l.get("desc"):
                a(f";{l['desc']}")
            gated = "YES" if nm.startswith("OVF") else "NO"
            a(f"{nm:<22} {l['a']:<22} {l['b']:<22} TRANSVERSE   {fmt(l['crest']):<10} 3.33       {gated:<8} 0        0          YES")
    a("")
    a("[XSECTIONS]")
    a(";;Link                 Shape        Geom1            Geom2      Geom3      Geom4      Barrels    Culvert")
    for nm, l in links.items():
        k = l["kind"]
        if k == "C":
            shp = l["shape"]
            if shp == "IRREGULAR":
                a(f"{nm:<22} IRREGULAR    {l['geom'][0]:<16} 0          0          0          1")
            elif shp == "FORCE_MAIN":
                a(f"{nm:<22} FORCE_MAIN   {fmt(l['geom'][0]):<16} 120        0          0          1")
            else:
                g = list(l["geom"]) + [0, 0, 0]
                a(f"{nm:<22} {shp:<12} {fmt(g[0]):<16} {fmt(g[1]):<10} {fmt(g[2]):<10} {fmt(g[3]):<10} 1          0")
        elif k == "O":
            a(f"{nm:<22} CIRCULAR     {fmt(l['geom'][0]):<16} 0          0          0")
        elif k == "W":
            h = max(l["crest"] + 4.0, 6.0) if nm.startswith("OVF") else 1.0
            a(f"{nm:<22} RECT_OPEN    {fmt(h):<16} {fmt(l['length']):<10} 0          0")
    a("")
    a("[TRANSECTS]")
    a(";;Transect Data in HEC-2 format")
    for nm, sta in M.transects.items():
        a(f"NC 0.06     0.06     0.045")
        a(f"X1 {nm:<16} {len(sta):<8} {sta[0][0]:<8.1f} {sta[-1][0]:<8.1f} 0.0      0.0      0.0      0.0      0.0")
        row = []
        for s, z in sta:
            row.append(f"{z:<8.2f} {s:<8.1f}")
            if len(row) == 5:
                a("GR " + " ".join(row))
                row = []
        if row:
            a("GR " + " ".join(row))
    a("")
    a("[CONTROLS]")
    L.extend(M.rules)
    a("")
    a("[POLLUTANTS]")
    a(";;Name           Units  Crain      Cgw        Crdii      Kdecay     SnowOnly   Co-Pollutant     Co-Frac    Cdwf       Cinit")
    a("TSS              MG/L   0          0          0          0          NO         *                0          200        0")
    a("Ecoli            #/L    0          0          0          0.5        NO         *                0          1e7        0")
    a("")
    a("[LANDUSES]")
    a(";;Name           Sweeping   Fraction   Last")
    a("Urban            0          0          0")
    a("")
    a("[COVERAGES]")
    for sid in subs:
        a(f"{sid:<22} Urban            100")
    a("")
    a("[BUILDUP]")
    a("Urban            TSS              EXP        50         0.5        0          AREA")
    a("Urban            Ecoli            NONE       0          0          0          AREA")
    a("")
    a("[WASHOFF]")
    a("Urban            TSS              EXP        3          1.5        0          0")
    a("Urban            Ecoli            EMC        5000       0          0          0")
    a("")
    a("[INFLOWS]")
    a(";;Node                 Constituent      Time Series      Type     Mfactor  Sfactor  Baseline Pattern")
    for nm, (q, why) in M.inflows.items():
        a(f";{why}")
        a(f"{nm:<22} FLOW             \"\"               FLOW     1.0      1.0      {q}")
    a("")
    a("[DWF]")
    a(";;Node                 Constituent      Baseline   Patterns")
    pats = '"DWF_MONTHLY" "DWF_DAILY" "DWF_WEEKDAY" "DWF_WEEKEND"'
    for nm, q in M.dwf.items():
        if nm in M.tags:
            a(f";{M.tags[nm]} included")
        a(f"{nm:<22} FLOW             {q:<10.4f} {pats}")
    a("")
    a("[HYDROGRAPHS]")
    a(";;Hydrograph     Rain Gage/Month  Response R        T        K        Dmax     Drecov   Dinit")
    a("UH_SEPARATE      RG_Olney")
    a("UH_SEPARATE      ALL              SHORT    0.0080   0.75     1.5")
    a("UH_SEPARATE      ALL              MEDIUM   0.0100   3.0      3.0")
    a("UH_SEPARATE      ALL              LONG     0.0120   10.0     5.0      0.3      0.05     0.0")
    a("")
    a("[RDII]")
    a(";;Node                 Unit Hydrograph  Sewer Area")
    for nm, ac in M.rdii.items():
        a(f"{nm:<22} UH_SEPARATE      {ac:.1f}")
    a("")
    a("[CURVES]")
    a(";;Name           Type       X-Value    Y-Value")
    for key, pl in PLANTS.items():
        ww, hw = M.nodes[f"{key}_WETWELL"], M.nodes[f"{key}_HEADWORKS"]
        H = hw["invert"] - (ww["invert"] + 10)
        q = pl["pump_cfs"]
        a(f"{key}_PUMPS         PUMP3      {0.5 * H:<10.1f} {1.2 * q:.1f}")
        a(f"{key}_PUMPS                    {H:<10.1f} {q:.1f}")
        a(f"{key}_PUMPS                    {1.6 * H:<10.1f} 0")
    cs = ctx["csps_q"]
    a(f"CSPS_PUMPS       PUMP3      20         {1.2 * cs:.1f}")
    a(f"CSPS_PUMPS                  40         {cs:.1f}")
    a(f"CSPS_PUMPS                  64         0")
    a("")
    a("[TIMESERIES]")
    a(";;Name                 Date       Time       Value")
    tide = json.loads((SRC / "noaa_8545240_tide.json").read_text())["rows"]
    a(f";NOAA CO-OPS {TIDE_STATION} Philadelphia, PA: verified 6-minute water level, ft NAVD88 (LST)")
    for t, v in tide:
        tt = datetime.strptime(t, "%Y-%m-%d %H:%M")  # noqa: DTZ007
        if t0 - timedelta(minutes=30) <= tt <= t1 + timedelta(minutes=30):
            a(f"TIDE                   {md(tt)} {tt.strftime('%H:%M')}      {v:.3f}")
    hy = hyetograph(STORM_DEPTH_IN, STORM_HOURS)
    ux, uy = math.sin(math.radians(STORM_HEADING_DEG)), math.cos(math.radians(STORM_HEADING_DEG))
    cx, cy = STORM_CENTRE
    s0 = datetime.strptime(f"{DAY} {STORM_START}", "%Y-%m-%d %H:%M")  # noqa: DTZ007
    for g, x, y, label in G:
        along = (x - cx) * ux + (y - cy) * uy
        across = -(x - cx) * uy + (y - cy) * ux
        delay = timedelta(seconds=round(along / STORM_SPEED_FTPS / 300) * 300)
        f = 0.55 + 0.45 * math.exp(-((across / STORM_HALF_WIDTH_FT) ** 2))
        a(f";{label}: {STORM_DEPTH_IN * f:.2f} in, starting {(s0 + delay).strftime('%H:%M')}")
        start = s0 + delay
        a(f"{g:<22} {md(t0)} {t0.strftime('%H:%M')}      0")
        for k, v in enumerate(hy):
            tt = start + timedelta(minutes=5 * k)
            a(f"{g:<22} {md(tt)} {tt.strftime('%H:%M')}      {v * f:.3f}")
        tt = start + timedelta(minutes=5 * len(hy))
        a(f"{g:<22} {md(tt)} {tt.strftime('%H:%M')}      0")
    a("")
    a("[PATTERNS]")
    a(";;Name           Type       Multipliers")
    for row in [
        "DWF_WEEKDAY      HOURLY     0.629 0.487 0.416 0.385 0.406 0.527", "DWF_WEEKDAY                 0.872 1.339 1.542 1.440 1.298 1.197",
        "DWF_WEEKDAY                 1.136 1.085 1.035 1.004 1.055 1.177", "DWF_WEEKDAY                 1.329 1.380 1.319 1.177 0.974 0.791",
        "DWF_WEEKEND      WEEKEND    0.757 0.593 0.501 0.450 0.429 0.440", "DWF_WEEKEND                 0.532 0.736 1.043 1.370 1.513 1.473",
        "DWF_WEEKEND                 1.370 1.268 1.176 1.125 1.125 1.176", "DWF_WEEKEND                 1.278 1.329 1.278 1.166 1.012 0.859",
        "DWF_DAILY        DAILY      1.040 0.980 0.990 0.990 1.000 0.980", "DWF_DAILY                   1.020",
        "DWF_MONTHLY      MONTHLY    1.020 1.020 1.010 1.000 0.990 0.980", "DWF_MONTHLY                 0.960 0.960 0.990 1.010 1.020 1.040"]:
        a(row)
    a("")
    a("[REPORT]")
    a("INPUT      NO")
    a("CONTROLS   NO")
    a("SUBCATCHMENTS ALL")
    a("NODES ALL")
    a("LINKS ALL")
    a("")
    a("[TAGS]")
    for nm, n in nodes.items():
        if n.get("group") in ("plant", "gsi", "interceptor", "sanitary", "creek", "cso", "storm", "combined"):
            a(f"Node       {nm:<22} {n['group']}")
    for nm, l in links.items():
        if l.get("group"):
            a(f"Link       {nm:<22} {l['group']}")
    a("")
    xs = [n["x"] for n in nodes.values()] + [s["poly"].bounds[0] for s in subs.values()] + [s["poly"].bounds[2] for s in subs.values()]
    ys = [n["y"] for n in nodes.values()] + [s["poly"].bounds[1] for s in subs.values()] + [s["poly"].bounds[3] for s in subs.values()]
    a("[MAP]")
    a(f"DIMENSIONS {min(xs):.0f} {min(ys):.0f} {max(xs):.0f} {max(ys):.0f}")
    a("Units      Feet")
    a("")
    a("[COORDINATES]")
    a(";;Node                 X-Coord            Y-Coord")
    for nm, n in nodes.items():
        a(f"{nm:<22} {n['x']:<18.1f} {n['y']:.1f}")
    a("")
    a("[VERTICES]")
    a(";;Link                 X-Coord            Y-Coord")
    for nm, l in links.items():
        for x, y in l["verts"]:
            a(f"{nm:<22} {x:<18.1f} {y:.1f}")
    a("")
    a("[Polygons]")
    a(";;Subcatchment         X-Coord            Y-Coord")
    for sid, s in subs.items():
        # Outlines to 60 ft and whole feet: drawing only, and it keeps the download small.
        ring = keyhole(s["poly"]) if s.get("drawn") else list(s["poly"].simplify(60).exterior.coords)[:-1]
        for x, y in ring:
            a(f"{sid} {x:.0f} {y:.0f}")
    a("")
    a("[SYMBOLS]")
    a(";;Gage                 X-Coord            Y-Coord")
    for g, x, y, _ in G:
        a(f"{g:<22} {x:<18.1f} {y:.1f}")
    a("")
    return "\n".join(L) + "\n"


def write_rules(M: Model, ctx) -> None:
    """Pump staging at the plants and the Central Schuylkill station; the biggest regulators
    throttle when their interceptor runs full; GSI underdrains hold while the plant is busy."""
    R = M.rules
    R.append(";; Plant influent pump stations: lead, lag and two lag-lag pumps by wet-well level.")
    stations = [(k, f"{k}_WETWELL", [f"{k}_PUMP{i}" for i in range(1, 5)]) for k in PLANTS] + [("CSPS", "CSPS_WETWELL", [f"CSPS_PUMP{i}" for i in range(1, 4)])]
    for key, ww, pumps in stations:
        for i, p in enumerate(pumps):
            on, off = 4.0 + 4.0 * i, 2.0 + 4.0 * i
            R += [f"RULE {p}_ON", f"IF NODE {ww} DEPTH > {on}", f"THEN PUMP {p} STATUS = ON", "PRIORITY 2", ""]
            R += [f"RULE {p}_OFF", f"IF NODE {ww} DEPTH < {off}", f"THEN PUMP {p} STATUS = OFF", "PRIORITY 1", ""]
    R.append(";; Smart regulators: the 20 largest sewersheds throttle their dry-weather outlet while")
    R.append(";; the interceptor beside them runs full, so the sewersheds downstream keep their share.")
    big = sorted(ctx["regs"], key=lambda r: -r["area"])[:20]
    for r in big:
        out = [l for l in M.links.values() if l["a"] == r["int"] and l["kind"] == "C"]
        full = out[0]["geom"][0] if out else 6.0
        R += [f"RULE SMART_{r['name']}", f"IF NODE {r['int']} DEPTH > {full:.1f}", f"THEN ORIFICE DWO_{r['name']} SETTING = 0.4",
              f"ELSE ORIFICE DWO_{r['name']} SETTING = 1.0", "PRIORITY 3", ""]
    R.append(";; Smart GSI: in each plant's combined area, tree trenches and rain gardens hold their")
    R.append(";; underdrains shut while the plant's pumps are all running, and let go when it eases.")
    unit_plant = {r["name"]: ctx["plant_of"][r["group"]] for r in ctx["regs"]}
    for key in PLANTS:
        uds = [nm for nm, l in M.links.items() if l.get("gsi_ud") and unit_plant.get(l["unit"]) == key]
        if not uds:
            continue
        thr = 4.0 + 4.0 * 3
        R.append(f"RULE GSI_HOLD_{key}")
        R.append(f"IF NODE {key}_WETWELL DEPTH > {thr}")
        R.append(f"THEN ORIFICE {uds[0]} SETTING = 0")
        R += [f"AND ORIFICE {u} SETTING = 0" for u in uds[1:]]
        R.append(f"ELSE ORIFICE {uds[0]} SETTING = 1")
        R += [f"AND ORIFICE {u} SETTING = 1" for u in uds[1:]]
        R += ["PRIORITY 1", ""]


def run(inp: Path) -> float:
    from openswmm.engine import Solver

    t0 = time.time()
    last = t0
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        while True:
            el = s.step()
            if not el or el.total_seconds() <= 0:
                break
            if time.time() - last > 30:
                last = time.time()
                print(f"    {el} simulated, {last - t0:.0f} s", flush=True)
    dt = time.time() - t0
    print(f"  ran {inp.name} in {dt:.0f} s")
    return dt


def package() -> None:
    """Package the finished run for the browser viewer, via scripts/build_viewer_2d_example.py."""
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as td:
        t = Path(td)
        for ext in (".inp", ".2dm", ".rpt", ".out", ".2d.h5"):
            shutil.copy(OUT / f"{NAME}{ext}", t / f"{NAME}{ext}")
        shutil.copy(OUT / "saturday-swmm-project.json", t / "saturday-swmm-project.json")
        subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(t), str(VIEWER), "philly-citywide"], check=True)
    shutil.copy(OUT / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if "--package-only" in sys.argv:
        package()
        return 0
    if "--run-only" in sys.argv:
        # Run the committed model as it stands and package it for the viewer (for running on
        # another machine: needs only openswmm and the backend's requirements, not the sources).
        run(OUT / f"{NAME}.inp")
        package()
        return 0
    SRC.mkdir(exist_ok=True)
    if FETCH or not (SRC / "sewersheds.geojson").exists():
        fetch_city()
    if FETCH or not (SRC / "upstream_watersheds.geojson").exists():
        fetch_upstream()
    if FETCH or not (SRC / "usgs_3dep_50ft.tif").exists():
        fetch_terrain()
    if FETCH or not (SRC / "nlcd_2021_impervious.tif").exists():
        fetch_nlcd()
    if FETCH or not (SRC / "coned_topobathy_50ft.tif").exists():
        fetch_topobathy()
    if FETCH or not (SRC / "noaa_8545240_tide.json").exists():
        fetch_tide(DAY)
    if FETCH or not (SRC / "streets.geojson").exists():
        fetch_streets()
    if FETCH or not (SRC / "buildings.csv").exists():
        fetch_buildings()
    M, ctx = build()
    # The Central Schuylkill station: sized for what the east-side regulators pass on.
    ctx["csps_q"] = 1.1 * sum(r["qcap"] for r in ctx["regs"] if r["group"] == "SW_SCHE") / 3
    fm = M.links["CSPS_FORCE_MAIN"]
    fm["geom"] = [round(math.sqrt(3 * ctx["csps_q"] / 6.0 * 4 / math.pi), 1)]
    write_rules(M, ctx)
    inp = OUT / f"{NAME}.inp"
    twod = "--no-2d" not in sys.argv
    if twod:
        if FETCH or not (SRC / "streams.geojson").exists():
            fetch_streams()
        if FETCH or not (SRC / LIDAR_FILE).exists():
            fetch_creek_lidar()
        domain = build_surface(M, ctx, {}, domain_only=True)
        prof = creeks_onto_surface(M, ctx, domain)
        print("  creek inlets on the 2D surface:", {k: len(v) for k, v in prof.items()})
        verts, tris, n, wet, start, _ = build_surface(M, ctx, prof)
        if "--mesh-only" in sys.argv:
            return 0
        bcs = surface_boundaries(verts, tris, wet, ctx)
        coupling = couple(M, verts, tris)
        for _, nm in coupling:
            M.nodes[nm]["coupled"] = True
        write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, start, bcs, coupling)
    text = inp_text(M, ctx)
    if twod:
        text = text.replace("[REPORT]\n", twod_options() + "\n[REPORT]\n", 1)
        print(f"  2D: {len(tris):,} cells ({int(wet.sum()):,} open water), {len(coupling)} coupled nodes, "
              f"{sum(1 for v in bcs.values() if v.startswith('TS_STAGE'))} tide edges")
    inp.write_text(text, newline="\n")
    (OUT / "saturday-swmm-project.json").write_text(json.dumps({"crs": CRS, "crs_source": "user"}, indent=2) + "\n")
    print(f"  wrote {inp.relative_to(REPO)}: {len(M.nodes)} nodes, {len(M.links)} links, {len(M.subs)} subcatchments")
    if RUN:
        run(inp)
        if "--no-2d" not in sys.argv:
            package()
    return 0


# ---------------------------------------------------------------- the 2D surface
#: MeshKit sizing (ft): coarse on the high ground and open river, finer along the creeks,
#: the Schuylkill and low ground, so a run stays a few minutes.
MESH_MAX_FT = 1000.0
MESH_NEAR_FT = 300.0
MESH_RIVER_FT = 400.0
MESH_TERRAIN_TOL_FT = 8.0
#: Finer cells along the rivers: both banks (BANK_BAND_FT either side of the shore) and the
#: Schuylkill's whole channel; and down the smaller streams.
BANK_CELL_FT = 125.0
BANK_BAND_FT = 400.0
STREAM_CELL_FT = 80.0
STREAM_BAND_FT = 120.0
MESH_GRADATION = 0.4
#: The Schuylkill is hydro-flattened in the terrain: its assumed bed deepens 1 ft for every
#: SCH_BED_SLOPE ft from the bank, down to SCH_MAX_DEPTH (the rivers example's assumption).
SCH_HALF_WIDTH_FT = 220.0
SCH_BED_SLOPE = 3.0
SCH_MAX_DEPTH = 16.0
N_LAND = 0.06  # streets between buildings, at this cell size
N_WATER = 0.03


def surface_terrain(ctx):
    """The CoNED topobathy, with the Schuylkill's bed cut in; and the masks of open water."""
    import rasterio
    import rasterio.features
    from scipy.ndimage import distance_transform_edt, label

    with rasterio.open(SRC / "coned_topobathy_50ft.tif") as s:
        z = s.read(1).astype("float64")
        T = s.transform
    # The Schuylkill: a band along its centre line, its water level the flattened surface there.
    sch = rasterio.features.rasterize([(ctx["schuylkill"].buffer(SCH_HALF_WIDTH_FT), 1)], out_shape=z.shape, transform=T).astype(bool)
    level = np.where(sch, z, np.nan)
    dist = distance_transform_edt(sch) * DEM_RES
    bed = level - np.minimum(SCH_MAX_DEPTH, dist / SCH_BED_SLOPE)
    z_s = np.where(sch, np.minimum(z, bed), z)
    # The Delaware (and the tidal Schuylkill below the dam): ground below low tide, in the
    # pieces touching the Delaware's centre line.
    low = z_s < -1.0
    lab, _ = label(low)
    dline = rasterio.features.rasterize([(ctx["delaware"].buffer(200), 1)], out_shape=z.shape, transform=T).astype(bool)
    keep = np.unique(lab[dline & low])
    dela = np.isin(lab, keep[keep > 0])
    water_level = np.where(sch, np.maximum(level, TIDE_START_FT), np.where(dela, TIDE_START_FT, np.nan))
    return z_s, T, dela, sch, water_level


#: The surface terrain grid (ft): the citywide one at half its cell size.
RES = 25.0
LIDAR_FILE = "coned_lidar_25ft.tif"
STREAM_CORRIDOR_FT = 600.0
RIVER_LAND_FT = 2000.0
#: Lidar is read within this distance of each creek (ft).
CORRIDOR_FT = 1500.0
#: Mesh cell sizes (ft): down the channel, across the valley floor, and how wide that floor is.
CH_CELL_FT = 50.0
FP_CELL_FT = 120.0
FP_HALF_WIDTH_FT = 450.0
N_CHANNEL = 0.040
N_FLOODPLAIN = 0.080  # the creek parks: wooded valley floors
#: Baseflow depth in the channels at the start (ft).
START_DEPTH_FT = 0.6
#: Each creek node's rim sits this far above its invert, on the 2D channel bed.
RIM_FT = 0.5
#: Drainage areas (sq mi) at the creek mouths, for the bankfull channel (Piedmont regional curves).
DA_SQMI = {"Wissahickon": 64, "Pennypack": 56, "Poquessing": 21, "Tacony": 33, "Cobbs": 22}




def bankfull(key: str) -> tuple[float, float]:
    da = DA_SQMI[key]
    return 14.7 * da ** 0.38, 1.18 * da ** 0.32


def fetch_streams() -> None:
    """The city's smaller open streams (PWD hydrographic arcs other than the five creeks and two
    rivers, culverted reaches, canals and basins left out), for finer 2D cells down their valleys."""
    from shapely.geometry import mapping, shape
    from shapely.ops import linemerge, unary_union

    city = unary_union([shape(f["geometry"]) for f in read_fc("city_limits.geojson")]).buffer(0)
    main = {n for names, _ in CREEKS.values() for n in names} | {"Delaware River", "Schuylkill River"}
    arcs = phl_layer("Hydrographic_Features_Arc", "objectid,creek_name,inf1")
    by_name: dict[str, list] = defaultdict(list)
    for f in arcs:
        p = f["properties"]
        nm = p.get("creek_name")
        if not nm or nm in main or p.get("inf1") in ("Culverted", "Impoundment", "Virtual Line") \
                or any(w in nm.lower() for w in ("canal", "basin", "lake", "pond", "reservoir")):
            continue
        g = shape(f["geometry"]).intersection(city.buffer(300))
        if not g.is_empty:
            by_name[nm].append(g)
    feats = []
    for nm, gs in sorted(by_name.items()):
        u = unary_union(gs)
        merged = linemerge(u) if u.geom_type == "MultiLineString" else u
        for g in getattr(merged, "geoms", [merged]):
            if g.geom_type == "LineString" and g.length >= 400:
                feats.append({"type": "Feature", "properties": {"name": nm}, "geometry": mapping(g.simplify(10))})
    write_fc(SRC / "streams.geojson", feats)
    print(f"  streams: {len(feats)} reaches, {sum(shape(f['geometry']).length for f in feats) / 5280:.0f} miles")


def fetch_creek_lidar() -> None:
    """USGS CoNED NJ/DE topobathy (lidar), averaged to RES ft within CORRIDOR_FT of each creek
    inside the city, STREAM_CORRIDOR_FT of the smaller streams and RIVER_LAND_FT inland of
    both rivers. Stored as decimetres (int16) to keep the file small."""
    import rasterio
    import rasterio.features
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject, transform_bounds
    from shapely.geometry import shape
    from shapely.ops import unary_union

    x0, y0, x1, y1 = DEM_BOX
    w, h = math.ceil((x1 - x0) / RES), math.ceil((y1 - y0) / RES)
    T = from_origin(x0, y1, RES, RES)
    city = unary_union([shape(f["geometry"]) for f in read_fc("city_limits.geojson")]).buffer(0)
    dst = np.full((h, w), np.nan, dtype="float32")
    t0 = time.time()
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_NUM_THREADS="4"), rasterio.open(CONED) as s:
        creeks = read_fc("creeks.geojson")
        corridors = {key: unary_union([shape(f["geometry"]) for f in creeks if f["properties"]["creek"] == key]).intersection(city.buffer(2000)).buffer(CORRIDOR_FT)
                     for key in CREEKS}
        corridors["streams"] = unary_union([shape(f["geometry"]).buffer(STREAM_CORRIDOR_FT) for f in read_fc("streams.geojson")])
        for nm, half in (("Delaware", 2800.0), ("Schuylkill", 300.0)):
            line = unary_union([shape(f["geometry"]) for f in creeks if f["properties"]["creek"] == nm])
            corridors[nm] = line.buffer(half + RIVER_LAND_FT).intersection(city.buffer(500))
        for key, corridor in corridors.items():
            if corridor.is_empty:
                continue
            bx0, by0, bx1, by1 = corridor.bounds
            b = transform_bounds(CRS, s.crs, bx0, by0, bx1, by1)
            win = s.window(*b).round_offsets().round_lengths()
            k = RES * 0.3048 / s.res[0] / 1.5  # a little finer than the target, then averaged
            a = s.read(1, window=win, masked=True, out_shape=(int(win.height / k), int(win.width / k)),
                       resampling=Resampling.average).filled(np.nan).astype("float32")
            st = s.window_transform(win) * rasterio.Affine.scale(win.width / a.shape[1], win.height / a.shape[0])
            part = np.full((h, w), np.nan, dtype="float32")
            reproject(a, part, src_transform=st, src_crs=s.crs, src_nodata=np.nan, dst_transform=T, dst_crs=CRS,
                      dst_nodata=np.nan, resampling=Resampling.average)
            m = rasterio.features.rasterize([(corridor, 1)], out_shape=(h, w), transform=T).astype(bool) & np.isfinite(part)
            dst[m] = part[m]
            print(f"  lidar {key}: {int(m.sum()):,} cells, {time.time() - t0:.0f} s")
    SRC.mkdir(parents=True, exist_ok=True)
    dm = np.where(np.isfinite(dst), np.round(dst / 0.3048 * 10), -32768).astype("int16")
    with rasterio.open(SRC / LIDAR_FILE, "w", driver="GTiff", width=w, height=h, count=1, dtype="int16",
                       crs=CRS, transform=T, nodata=-32768, compress="deflate", predictor=2, tiled=True) as d:
        d.write(dm, 1)


def creeks_onto_surface(M, ctx, domain) -> dict[str, list[tuple[float, float, float]]]:
    """Take the creek channels out of the 1D model inside the mesh. Each creek node inside it
    stays as an inlet on the 2D channel, so what drains to it spills onto the surface. The reach
    upstream of the city line stays 1D and delivers into the first node inside.
    Returns each creek's bed profile [(x, y, bed)] for cutting the channel into the terrain."""
    from shapely.geometry import Point

    inside = domain.buffer(-300)
    prof: dict[str, list[tuple[float, float, float]]] = {}
    for key in CREEKS:
        names = sorted(n for n in M.nodes if n.startswith(f"CK_{key}_"))
        prof[key] = []
        for nm in names:
            n = M.nodes[nm]
            if inside.contains(Point(n["x"], n["y"])):
                n["coupled_creek"] = True
                n["maxdepth"] = RIM_FT
                n["tidal"] = False
                prof[key].append((n["x"], n["y"], n["invert"] + RIM_FT))
        for lk in [k for k in M.links if k.startswith(f"CH_{key}_")]:
            L = M.links[lk]
            if M.nodes[L["a"]].get("coupled_creek"):
                del M.links[lk]
                M.tags.pop(lk, None)
                if L.get("geom") and L["geom"][0] in M.transects:
                    del M.transects[L["geom"][0]]
        mouth = f"OF_{key}_mouth"
        if mouth in M.nodes and not any(l["b"] == mouth or l["a"] == mouth for l in M.links.values()):
            del M.nodes[mouth]
    return prof


def surface_terrain_fine(ctx, prof):
    """The citywide surface terrain at RES ft, the creek lidar laid over it, and each creek's
    bankfull channel cut in. Returns z, its transform, the river masks, the river start levels,
    and per-cell distance to the nearest creek centre line (ft, inf away from creeks)."""
    import rasterio
    import rasterio.features
    from rasterio.transform import from_origin
    from scipy.ndimage import zoom
    from shapely import distance, line_locate_point, points

    z50, T50, dela50, sch50, wl50 = surface_terrain(ctx)
    f = round(T50.a / RES)
    z = zoom(np.where(np.isfinite(z50), z50, np.nanmean(z50)), f, order=1)
    dela = np.kron(dela50, np.ones((f, f), bool))
    sch = np.kron(sch50, np.ones((f, f), bool))
    wl = np.kron(wl50, np.ones((f, f)))
    T = from_origin(T50.c, T50.f, RES, RES)
    with rasterio.open(SRC / LIDAR_FILE) as s:
        lid = s.read(1).astype("float64")
        assert s.transform == T and lid.shape == z.shape, "creek lidar grid does not match"
    ok = lid != -32768
    # The lidar where we have it, except on the rivers (their beds come from the citywide terrain).
    use = ok & ~dela & ~sch
    z[use] = lid[use] / 10.0
    dist = np.full(z.shape, np.inf)
    rows, cols = np.indices(z.shape)
    for key, pts in prof.items():
        if len(pts) < 2:
            continue
        line = ctx["creek_lines"][key]
        bf_w, bf_d = bankfull(key)
        band = line.buffer(bf_w / 2 + 2 * bf_d + RES)
        m = rasterio.features.rasterize([(band, 1)], out_shape=z.shape, transform=T).astype(bool) & ~dela & ~sch
        r, c = rows[m], cols[m]
        x = T.c + (c + 0.5) * RES
        y = T.f - (r + 0.5) * RES
        P = points(x, y)
        d = distance(line, P)
        s_ = line_locate_point(line, P)
        # The bed profile along the line from the creek nodes, never rising downstream.
        ps = line_locate_point(line, points([(px, py) for px, py, _ in pts]))
        bz = np.array([b for _, _, b in pts])
        o = np.argsort(ps)
        ps, bz = ps[o], np.minimum.accumulate(bz[o])
        bed = np.interp(s_, ps, bz, left=bz[0], right=bz[-1])
        # Trapezoid: flat bed across 60% of the bankfull width, then 2:1 up to the banks.
        flat = 0.3 * bf_w
        cut = bed + np.maximum(0.0, d - flat) * (bf_d / (0.5 * bf_w - flat + 1e-6)) * 0.5
        cut = np.where(d <= bf_w / 2 + 2 * bf_d, cut, np.inf)
        z[r, c] = np.minimum(z[r, c], cut)
        dist[r, c] = np.minimum(dist[r, c], d)
    return z, T, dela, sch, wl, dist


def build_surface(M, ctx, prof, domain_only=False):
    """MeshKit: the citywide surface, with fine cells down each creek and across its valley."""
    import meshkit
    import rasterio.features
    from shapely.geometry import LineString, box, shape
    from shapely.ops import unary_union

    _, T50, dela50, *_ = surface_terrain(ctx)
    city = ctx["city"]

    def polys(mask, T, min_area):
        return [shape(g) for g, v in rasterio.features.shapes(mask.astype("uint8"), mask=mask, transform=T) if v == 1 and shape(g).area >= min_area]

    river = unary_union(polys(dela50, T50, 1e6)).buffer(0)
    river_near = river.intersection(city.buffer(4000))
    # The city, its rivers, and both banks of the creeks that form its edge (Cobbs, Poquessing, Pennypack's mouth).
    valleys = unary_union([cl.buffer(FP_HALF_WIDTH_FT + 300) for cl in ctx["creek_lines"].values()]).intersection(city.buffer(1200))
    domain = unary_union([city, river_near, valleys]).buffer(50).buffer(-50).simplify(80, preserve_topology=True)
    domain = max(getattr(domain, "geoms", [domain]), key=lambda g: g.area)
    # No spikes or necks narrower than 100 ft, and no outline vertices closer than 50 ft: they
    # leave sliver cells that crush the time step.
    domain = domain.buffer(-50).buffer(50)
    domain = max(getattr(domain, "geoms", [domain]), key=lambda g: g.area).simplify(80, preserve_topology=True)

    def spaced(ring):
        out = [ring[0]]
        for c in ring[1:]:
            if math.dist(c, out[-1]) >= 50:
                out.append(c)
        return out

    from shapely.geometry import Polygon
    domain = Polygon(spaced(list(domain.exterior.coords)), [spaced(list(h.coords)) for h in domain.interiors if h.envelope.area > 1e6]).buffer(0)
    if domain_only:
        return domain
    z, T, dela, sch, wl, dist = surface_terrain_fine(ctx, prof)

    lines: list[LineString] = []
    taken = None

    def take(geom, min_len: float, clear: float = 150) -> None:
        nonlocal taken
        geom = geom.intersection(domain.buffer(-250))
        if taken is not None:
            geom = geom.difference(taken)
        for g in getattr(geom, "geoms", [geom]):
            if isinstance(g, LineString) and g.length > min_len:
                lines.append(g)
                taken = g.buffer(clear) if taken is None else taken.union(g.buffer(clear))

    bank = river_near.simplify(60, preserve_topology=True).boundary
    take(bank, 2000)
    for side_ in (1, -1):
        take(ctx["schuylkill"].offset_curve(side_ * SCH_HALF_WIDTH_FT * 0.8).simplify(40), 1000)
    for key, cl in ctx["creek_lines"].items():
        # Vertices at least ~60 ft apart: closer ones leave sliver cells that crush the time step.
        cs = cl.simplify(15)
        take(LineString([cs.interpolate(d) for d in np.arange(0, cs.length, 60.0)] + [cs.interpolate(cs.length)]), 500, clear=200)
    points: list[tuple[float, float]] = []
    paths: list[dict] = []

    def add(coords, kind: str, closed: bool) -> None:
        cs = list(coords)
        if closed and cs[0] == cs[-1]:
            cs = cs[:-1]
        i0 = len(points)
        points.extend((float(x), float(y)) for x, y in cs)
        paths.append({"vertices": list(range(i0, len(points))), "kind": kind, "closed": closed})

    add(domain.exterior.coords, "outer", True)
    for h in domain.interiors:
        if h.envelope.area > 1e6:
            add(h.coords, "hole", True)
    for g in lines:
        add(g.coords, "line", False)
    regions = []
    for g in getattr(river_near, "geoms", [river_near]):
        if g.geom_type == "Polygon" and g.area > 1e6:
            regions.append({"ring": [list(c) for c in g.simplify(100).exterior.coords[:-1]], "size": MESH_RIVER_FT})
    inner = domain.buffer(-100)

    def tiled(band, size: float, step: float) -> None:
        # MeshKit sizes a region over its whole bounding box, so a long winding band is cut
        # into small tiles, each its own region.
        x0, y0, x1, y1 = band.bounds
        for gx in np.arange(x0, x1, step):
            for gy in np.arange(y0, y1, step):
                tile = band.intersection(box(gx, gy, gx + step, gy + step))
                for g in getattr(tile, "geoms", [tile]):
                    if g.geom_type == "Polygon" and g.area > 200:
                        regions.append({"ring": [list(c) for c in g.simplify(5).exterior.coords[:-1]], "size": size})

    # Both river banks, water side and land side, and the Schuylkill's channel.
    shore = river_near.boundary.intersection(inner.buffer(-50))
    rivers_fine = unary_union([shore.buffer(BANK_BAND_FT), ctx["schuylkill"].buffer(SCH_HALF_WIDTH_FT + 100)]).intersection(inner)
    tiled(rivers_fine, BANK_CELL_FT, 1000.0)
    # The smaller streams.
    streams = unary_union([shape(f["geometry"]).buffer(STREAM_BAND_FT) for f in read_fc("streams.geojson")])
    creek_fp = unary_union([cl.buffer(FP_HALF_WIDTH_FT) for cl in ctx["creek_lines"].values()])
    tiled(streams.intersection(inner).difference(creek_fp).difference(rivers_fine), STREAM_CELL_FT, 150.0)
    for key, cl in ctx["creek_lines"].items():
        bf_w, _ = bankfull(key)
        for band, size in ((cl.buffer(FP_HALF_WIDTH_FT), FP_CELL_FT), (cl.buffer(bf_w / 2 + 20), CH_CELL_FT)):
            # Not right at the rivers: the tidal creek mouths are deep, and the smallest cells
            # there would set the time step.
            band = band.intersection(inner).difference(river_near.buffer(400 if size == CH_CELL_FT else 100))
            tiled(band, size, 100.0 if size == CH_CELL_FT else 500.0)
    raster = {"heights": np.ascontiguousarray(z[::-1].astype("float64")),
              "origin": [T.c + T.a / 2, T.f + T.e * (z.shape[0] - 0.5)], "spacing": [T.a, -T.e]}
    request = {
        "points": np.asarray(points, dtype="float64"), "paths": paths,
        "options": {"maximum_size": MESH_MAX_FT, "minimum_target": MESH_NEAR_FT * 0.6, "minimum_angle_degrees": 26,
                    "terrain_tolerance": MESH_TERRAIN_TOL_FT, "smoothing_passes": 2, "strict_sizing": False,
                    "terrain_policy": {"mode": "target_size", "reference_size": MESH_NEAR_FT, "maximum_tolerance": 4 * MESH_TERRAIN_TOL_FT},
                    "coarsen_passes": 3},
        "metadata": {"horizontal_metres_per_unit": 0.3048, "vertical_metres_per_unit": 0.3048, "crs": CRS,
                     "description": "Philadelphia creeks (Saturday-SWMM example)"},
        "size_field": {"near_size": MESH_NEAR_FT, "gradation": MESH_GRADATION, "max_size": MESH_MAX_FT, "regions": regions},
    }
    if "--dump-mesh-request" in sys.argv:  # for tuning the mesh offline
        import pickle
        pickle.dump((request, raster), open("mesh_request.pkl", "wb"))
    t0 = time.time()
    res = meshkit.run(request, raster=raster, provider_identity="USGS CoNED NJ/DE topobathy 2015, 25 ft, creek channels cut in")
    rep = res.report
    if rep.get("status") not in ("ok", "complete", "success") and not rep.get("complete"):
        raise SystemExit(f"MeshKit: {rep.get('status')} {rep.get('code')} {rep.get('message')}")
    verts = np.array(res.vertices, copy=True)
    cells = np.array(res.cells, copy=True)
    tris = cells[np.array(res.cell_types) == 3][:, :3].astype(np.int64)
    print(f"  MeshKit {meshkit.__version__}: {len(tris):,} triangles, {len(verts):,} vertices in {time.time() - t0:.0f} s")
    verts, tris = collapse_short_edges(verts, tris, MIN_EDGE_FT)
    if os.environ.get("MESH_DUMP"):
        import pickle
        pickle.dump((verts, tris, regions), open(os.environ["MESH_DUMP"], "wb"))
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    col = np.clip(((cx - T.c) / T.a).astype(int), 0, z.shape[1] - 1)
    row = np.clip(((cy - T.f) / T.e).astype(int), 0, z.shape[0] - 1)
    wet = dela[row, col] | sch[row, col]
    lvl = wl[row, col]
    zc = verts[tris, 2].mean(axis=1)
    dc = dist[row, col]
    chan = np.zeros(len(tris), bool)
    for key in ctx["creek_lines"]:
        chan |= dc <= bankfull(key)[0] / 2
    n = np.where(wet, N_WATER, np.where(chan, N_CHANNEL, np.where(dc <= FP_HALF_WIDTH_FT, N_FLOODPLAIN, N_LAND)))
    start = np.where(wet & np.isfinite(lvl) & (zc < lvl), lvl, np.nan)
    start = np.where(chan & ~wet, zc + START_DEPTH_FT, start)
    print(f"  creek channel cells: {int(chan.sum()):,}; valley-floor cells: {int(((dc <= FP_HALF_WIDTH_FT) & ~chan).sum()):,}")
    return verts, tris, n, wet, start, domain


#: Edges shorter than this (ft) are collapsed after meshing: a handful of sliver cells where
#: break lines end near each other would otherwise set the 2D time step for the whole city.
MIN_EDGE_FT = 15.0


def collapse_short_edges(verts, tris, min_len: float):
    """Merge the two ends of every edge shorter than min_len (at their midpoint) where that
    leaves every neighbouring triangle the right way round; drop the triangles that vanish."""
    verts = verts.copy()
    tris = tris.copy()

    def area2(t):
        p = verts[t]
        return (p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 2, 0] - p[:, 0, 0]) * (p[:, 1, 1] - p[:, 0, 1])

    sign = np.sign(np.median(area2(tris)))
    n_done = 0
    for _ in range(5):
        p = verts[tris]
        el = np.stack([np.hypot(*(p[:, k, :2] - p[:, (k + 1) % 3, :2]).T) for k in range(3)], 1)
        bad = np.argwhere(el < min_len)
        if not len(bad):
            break
        vt = defaultdict(list)
        for ti, t in enumerate(tris):
            for v in t:
                vt[int(v)].append(ti)
        dead = np.zeros(len(tris), bool)
        touched: set[int] = set()
        for ti, k in bad:
            if dead[ti]:
                continue
            a, b = int(tris[ti, k]), int(tris[ti, (k + 1) % 3])
            if a in touched or b in touched:
                continue
            around = sorted(set(vt[a]) | set(vt[b]))
            around = [t for t in around if not dead[t]]
            keep_xy = (verts[a] + verts[b]) / 2
            old_a, old_b = verts[a].copy(), verts[b].copy()
            verts[a] = keep_xy
            trial = tris[around].copy()
            trial[trial == b] = a
            gone = np.array([len(set(t)) < 3 for t in trial])
            ok = np.all(np.sign(area2(trial[~gone])) == sign) if (~gone).any() else True
            if not ok:
                verts[a], verts[b] = old_a, old_b
                continue
            tris[around] = trial
            dead[np.array(around)[gone]] = True
            touched |= {a, b}
            n_done += 1
        tris = tris[~dead]
    used = np.unique(tris)
    remap = -np.ones(len(verts), dtype=np.int64)
    remap[used] = np.arange(len(used))
    if n_done:
        print(f"  collapsed {n_done} edges under {min_len:.0f} ft")
    return verts[used], remap[tris]


def couple(M, verts, tris) -> list[tuple[int, str]]:
    """Sewer manholes and regulators to their nearest free vertex; creek inlets to the lowest
    vertex near them, so they sit in the channel."""
    from scipy.spatial import cKDTree

    tree = cKDTree(verts[:, :2])
    used: set[int] = set()
    out = []
    for nm, n in M.nodes.items():
        if n["kind"] != "J":
            continue
        if n.get("coupled_creek"):
            idx = tree.query_ball_point((n["x"], n["y"]), 60.0) or [int(tree.query((n["x"], n["y"]))[1])]
            idx = sorted((int(v) for v in idx if int(v) not in used), key=lambda v: verts[v, 2])
        elif n.get("group") in ("combined", "storm"):
            _, idx = tree.query((n["x"], n["y"]), k=6)
            idx = [int(v) for v in idx if int(v) not in used]
        else:
            continue
        if idx:
            used.add(idx[0])
            out.append((idx[0], nm))
    return out


def surface_boundaries(verts, tris, wet, ctx):
    """Outer edges: the Delaware's two ends follow the tide; the rest of the city's edge lets
    water out at normal depth; the Schuylkill where it enters is a wall."""
    from shapely.geometry import Point

    occ: dict[tuple[int, int], list] = {}
    for ti, (a, b, c) in enumerate(tris):
        for k, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, k))
    edges = [v[0] for v in occ.values() if len(v) == 1]
    bcs = {}
    D = ctx["delaware"]
    for ti, k in edges:
        a, b = [v for j, v in enumerate(tris[ti]) if j != k]
        mx, my = (verts[a, 0] + verts[b, 0]) / 2, (verts[a, 1] + verts[b, 1]) / 2
        if wet[ti] and D.distance(Point(mx, my)) < 3000:
            bcs[(ti, k)] = "TS_STAGE TIDE"
        elif wet[ti]:
            bcs[(ti, k)] = "WALL"
        else:
            bcs[(ti, k)] = "NORMAL_FLOW 0.003"
    return bcs


def write_2dm(path: Path, verts, tris, n, start, bcs, coupling) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n")
        f.write(";; Generated by scripts/build_philly_citywide_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {nn:.3f}\n" for (a, b, c), nn in zip(tris, n))
        f.write("\n[2D_INITIAL_HGL]\n;; TRI    WATER_SURFACE_ELEVATION (ft)\n")
        f.writelines(f"{i} {start[i]:.2f}\n" for i in np.flatnonzero(np.isfinite(start)))
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD\n")
        f.writelines(f"{vid}  {node}  0.65\n" for vid, node in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        for (ti, k), bc in sorted(bcs.items()):
            f.write(f"{ti} {k} {bc}\n")


def twod_options() -> str:
    return "\n".join([
        "[2D_OPTIONS]", ";;Parameter            Value", "REPORT_2D              YES", f"OUTPUT_FILE            {NAME}.2d.h5",
        "RAINFALL_MODE          NONE", "COUPLING_AREA          AUTO", "DRY_DEPTH              0.003", "MAX_TIMESTEP           10",
        "CELL_CLOSURE           VFR", "FACE_RECONSTRUCTION    VFR_FACE", "",
        "[2D_MESH_FILE]", ";; FILE  <path relative to this .inp, or absolute>", f"FILE  {NAME}.2dm", ""])


if __name__ == "__main__":
    raise SystemExit(main())
