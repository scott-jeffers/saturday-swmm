"""Build the Asheville Hurricane Helene example: the French Broad and the Swannanoa on 27 September 2024.

    python scripts/build_asheville_helene_example.py              # build from cached data and run
    python scripts/build_asheville_helene_example.py --fetch      # download the public data again
    python scripts/build_asheville_helene_example.py --no-run     # write the model, skip the run
    python scripts/build_asheville_helene_example.py --test       # a coarse mesh, for quick checks
    python scripts/build_asheville_helene_example.py --short      # a two-hour window, for quick checks
    python scripts/build_asheville_helene_example.py --package    # run, then package it for the browser

A centrepiece 2D model of the worst flood in Asheville's recorded history, built from public data.
What is real and what is assumed:

* Terrain: USGS 3DEP 1 m lidar (North Carolina Phase 5, 2018, NAVD88), averaged to 10 ft in
  EPSG:2264 (North Carolina State Plane, US ft). Lidar stops at the water, so the river beds
  below the 2018 water surface are assumed: a parabolic channel CARVE_FT deep in the middle.
* Rivers: the French Broad from the Biltmore Estate's woods below the Bent Creek gauge, past the
  Swannanoa and Hominy Creek, through the River Arts District to the Asheville gauge and on
  toward Woodfin; the Swannanoa from East Asheville through Biltmore Village; and the last half
  mile of Hominy Creek. The mesh covers the valley floors up to HAND_FT above the river, so the
  whole flooded area and then some.
* Inflow: USGS 15-minute discharge, local time (EDT). The French Broad enters at the south side
  with the Fletcher gauge's flow (03447687), lagged FB_LAG_H hours and scaled by drainage area
  to the Bent Creek gauge's (03448000, which failed in the storm); the Swannanoa enters on the
  east side with the Biltmore gauge's flow (03451000) less what the hillsides between add, led
  by SWAN_LEAD_H hours; Hominy Creek with its own gauge (0344878100). Gaps in the gauge records
  during the peak are filled from USGS's published peaks.
* Rain on the mesh: NCEP Stage IV radar-gauge hourly rainfall (via the Iowa Environmental
  Mesonet's IEMRE service) at a grid of rain gauges, interpolated to every cell
  (RAINFALL_MODE NATURAL_NEIGHBOUR), with Green-Ampt infiltration on wet ground (the storm had
  already dropped several inches the day before) and almost none on pavement and roofs.
* Rain on the hillsides above the mesh: SWMM subcatchments, one for each side creek or stretch
  of slope, traced on the terrain, draining into the mesh where the water reaches it.
* Out: normal-depth flow where the French Broad leaves the north side.
* Buildings: Buncombe County's footprints; cells inside them are very rough (BUILDING_N), which
  is how the water has to go around them at this resolution.
* Checks: modelled water levels at the Asheville and Biltmore gauges against their records, and
  (when the file is in site-data) the USGS STN high-water marks surveyed after the storm.

Uses ``hydrocouple.meshkit`` (imported as ``meshkit``), pinned in backend/requirements.txt.

Outputs: ``examples/Asheville_Helene``; with ``--package``, the browser copy in
``frontend/public/examples/asheville-helene`` (via ``scripts/build_viewer_2d_example.py``).
"""

from __future__ import annotations

import csv
import io
import json
import math
import os
import shutil
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
NAME = "Asheville_Helene"
OUT = REPO / "examples" / NAME
SITE = OUT / "site-data"
VIEWER = REPO / "frontend" / "public" / "examples" / "asheville-helene"
FETCH = "--fetch" in sys.argv
RUN = "--no-run" not in sys.argv
PACKAGE = "--package" in sys.argv
TEST = "--test" in sys.argv
#: ``--lidar DIR``: 3DEP 1 m tiles already downloaded there (otherwise fetched from the TNM API).
LIDAR_DIR = Path(sys.argv[sys.argv.index("--lidar") + 1]) if "--lidar" in sys.argv else None

CRS = "EPSG:2264"
H = {"User-Agent": "Saturday-SWMM example builder (https://saturday-swmm.com)"}

# ---------------------------------------------------------------- area
#: The mesh area, EPSG:2264 ft. The French Broad enters through the south side (below the Bent
#: Creek gauge, in the Biltmore Estate's woods) and leaves through the north side (toward
#: Woodfin); the Swannanoa enters through the east side (East Asheville, above Azalea Park).
AOI = (927500.0, 655000.0, 961000.0, 705000.0)
#: Hominy Creek is cut at its gauge: the valley west of this box and north of the French Broad is left out.
HOMINY_CUT = (920000.0, 662000.0, 930600.0, 690000.0)
#: The lidar grid: the area and a margin, at DEM_RES_FT.
DEM_RES_FT = 10.0
DEM_BOX = (925000.0, 652500.0, 963500.0, 707500.0)
#: A coarser grid over the hillsides that drain to the mesh, for tracing their catchments
#: (3DEP 1/3 arc-second, the National Map's elevation service).
HILL_RES_FT = 100.0
HILL_BOX = (905000.0, 630000.0, 985000.0, 735000.0)
#: The mesh covers ground less than HAND_FT above the nearest river (height above nearest
#: drainage) and within REACH_FT of it.
HAND_FT = 40.0
REACH_FT = 6000.0
#: The rivers' assumed beds: half-widths (ft) where NHD has no river area, and depth below the
#: lidar's water surface in the middle of the channel.
SWAN_HALF_W = 35.0
HOMINY_HALF_W = 28.0
CARVE_FT = {"french_broad": 6.0, "swannanoa": 4.0, "hominy": 3.0}

# ---------------------------------------------------------------- mesh sizing (ft)
FB_CELL = 50.0
SWAN_CELL = 30.0
VILLAGE_CELL = 30.0
PLAIN_CELL = 80.0
#: Cells along the outline and the river banks.
NEAR_CELL = 60.0
#: MeshKit refines where the terrain needs it, down to this size.
MIN_TARGET = 24.0
#: Ground more than PLAIN_HAND_FT above the river: cells up to MAX_CELL.
PLAIN_HAND_FT = 28.0
MAX_CELL = 220.0
GRADATION = 0.35
TERRAIN_TOL_FT = 4.0
#: The terrain tolerance applies at cells this size; bigger cells may stray further (up to 4x).
TERRAIN_REF_FT = 30.0
SIMPLIFY_FT = 12.0
#: Biltmore Village: Biltmore Avenue, the Swannanoa River Road shops, the Wendy's, the
#: McDonald's and the Village's streets, all of it under several feet of water at the peak.
VILLAGE = [(943300.0, 679200.0), (946300.0, 678000.0), (948800.0, 679900.0), (948900.0, 682300.0),
           (946500.0, 682600.0), (943600.0, 681300.0)]
#: The test mesh: everything coarser, for quick checks.
if TEST:
    FB_CELL, SWAN_CELL, VILLAGE_CELL, PLAIN_CELL, MAX_CELL, TERRAIN_TOL_FT = 80.0, 50.0, 50.0, 100.0, 220.0, 4.0

#: Manning's n by NLCD 2021 class, on the floodplain; the river bed; inside buildings.
CHANNEL_N = 0.035
BUILDING_N = 0.30
NLCD_N = {11: 0.035, 21: 0.040, 22: 0.050, 23: 0.060, 24: 0.080, 31: 0.035, 41: 0.12, 42: 0.12, 43: 0.12,
          52: 0.07, 71: 0.045, 81: 0.040, 82: 0.040, 90: 0.10, 95: 0.06}

# ---------------------------------------------------------------- the storm
#: Local time, EDT (UTC-4), as Asheville lived it. The run starts at SPIN_START so the rivers can
#: fill to their early-morning levels; the viewer shows REPORT_START onward.
UTC_OFFSET_H = -4
SPIN_START = "2024-09-27 04:00"
REPORT_START = "2024-09-27 06:00"
END = "2024-09-27 19:00"
REPORT_STEP = "00:15:00"
#: ``--short``: two hours, for quick checks.
if "--short" in sys.argv:
    SPIN_START, REPORT_START, END, REPORT_STEP = "2024-09-27 08:00", "2024-09-27 08:00", "2024-09-27 10:00", "00:30:00"

USGS_IV = "https://waterservices.usgs.gov/nwis/iv/"
USGS_SITE = "https://waterservices.usgs.gov/nwis/site/"
#: Gauges: (site, short name, role). Positions and datums come from the USGS site service.
GAUGES = {
    "03447687": ("French Broad near Fletcher", "inflow"),
    "03451000": ("Swannanoa at Biltmore", "inflow+check"),
    "0344878100": ("Hominy Creek near West Asheville", "inflow"),
    "03451500": ("French Broad at Asheville", "check"),
}
#: Drainage areas (sq mi, USGS): the Fletcher gauge, the Bent Creek gauge just below the mesh's
#: south side.
DA_FLETCHER = 640.0
DA_BENT_CREEK = 676.0
#: Travel time from the Fletcher gauge to the mesh (about 9 river miles), and how far ahead of
#: the Biltmore gauge the Swannanoa enters the mesh (about 3 miles upstream; the calibration run
#: with 0.5 h rose about 1.5 h behind the gauge, the flood wave being slowed by the floodplain's storage).
FB_LAG_H = 1.5
SWAN_LEAD_H = 1.5
#: Gaps in the gauge records at the peak, filled with USGS's published peaks (the peak-flow
#: file, times in EDT): Swannanoa at Biltmore 60,800 cfs at 15:00 (estimated), Hominy Creek
#: 34,200 cfs at 12:00.
PEAKS = {"03451000": ("2024-09-27 15:00", 60800.0), "0344878100": ("2024-09-27 12:00", 34200.0)}
#: Peak stages (ft above each gauge's datum) from the same file: the gauges' records stop short of some.
PEAK_STAGE = {"03451500": 24.82, "03451000": 27.33, "0344878100": 28.47}

#: Rain gauges: a grid of points over the area, each taking the Stage IV hourly rain there.
IEMRE = "https://mesonet.agron.iastate.edu/iemre/hourly/{d}/{lat:.4f}/{lon:.4f}/json"
RAIN_GRID = (3, 4)  # columns, rows
#: Green-Ampt on ground that was already wet: suction (in), conductivity (in/hr), initial deficit.
SOIL = {"suction": 4.3, "ksat": 0.1, "imd": 0.02}
PAVED_KSAT = 0.01

#: Points of interest (lon, lat).
WENDYS = (-82.544305, 35.569645)  # 776 Biltmore Ave (Buncombe County address points)
POIS = [
    ("Wendy's, 776 Biltmore Ave", WENDYS),
    ("Biltmore Village", (-82.5435, 35.5672)),
    ("River Arts District", (-82.5718, 35.5859)),
    ("Swannanoa meets the French Broad", (-82.5622, 35.5687)),
    ("Hominy Creek meets the French Broad", (-82.5915, 35.5620)),
    ("Asheville Outlets (Brevard Rd)", (-82.5955, 35.5545)),
    ("Biltmore Estate gate (Lodge St)", (-82.5444, 35.5664)),
    ("Azalea Park", (-82.4870, 35.5930)),
]

BUNCOMBE = "https://gis.buncombecounty.org/arcgis/rest/services"
NHD = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer"
TNM = "https://tnmaccess.nationalmap.gov/api/v1/products"
EP3DEP = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"


# ---------------------------------------------------------------- helpers
def get(url: str, params: dict | None = None, timeout: int = 180) -> bytes:
    full = url + ("?" + urllib.parse.urlencode(params) if params else "")
    for k in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(full, headers=H), timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if k == 5:
                raise
            print(f"  retry ({e})")
            time.sleep(5 + 5 * k)
    raise RuntimeError


def to_ft():
    from pyproj import Transformer

    return Transformer.from_crs("EPSG:4326", CRS, always_xy=True)


def to_ll():
    from pyproj import Transformer

    return Transformer.from_crs(CRS, "EPSG:4326", always_xy=True)


def local(t: str) -> datetime:
    return datetime.strptime(t, "%Y-%m-%d %H:%M")  # noqa: DTZ007


def secs(t: str) -> float:
    return (local(t) - local(SPIN_START)).total_seconds()


def fmt_dt(t: str) -> tuple[str, str]:
    d = local(t)
    return d.strftime("%m/%d/%Y"), d.strftime("%H:%M:%S")


# ---------------------------------------------------------------- downloads
def fetch_lidar(path: Path) -> None:
    """3DEP 1 m lidar tiles over DEM_BOX, averaged to DEM_RES_FT, rounded to 0.1 ft."""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject

    x0, y0, x1, y1 = DEM_BOX
    w, h = int((x1 - x0) / DEM_RES_FT), int((y1 - y0) / DEM_RES_FT)
    T = from_origin(x0, y1, DEM_RES_FT, DEM_RES_FT)
    ll = to_ll()
    lo, la = ll.transform([x0, x1, x0, x1], [y0, y0, y1, y1])
    if LIDAR_DIR:
        tiles = sorted(str(p) for p in LIDAR_DIR.glob("*.tif"))
    else:
        d = json.loads(get(TNM, {"datasets": "Digital Elevation Model (DEM) 1 meter", "prodFormats": "GeoTIFF", "max": 50,
                                 "bbox": f"{min(lo)},{min(la)},{max(lo)},{max(la)}"}))
        tiles = ["/vsicurl/" + i["downloadURL"] for i in d["items"] if "NC_Phase5_2018" in i["downloadURL"]]
    dst = np.full((h, w), np.nan, dtype="float32")
    for t in tiles:
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(t) as s:
            k = 3  # 1 m -> 3 m on read, then averaged to 10 ft
            a = s.read(1, out_shape=(s.height // k, s.width // k), resampling=Resampling.average, masked=True)
            a = a.filled(np.nan).astype("float32")
            st = s.transform * rasterio.Affine.scale(s.width / a.shape[1], s.height / a.shape[0])
            tmp = np.full((h, w), np.nan, dtype="float32")
            reproject(a, tmp, src_transform=st, src_crs=s.crs, src_nodata=np.nan, dst_transform=T, dst_crs=CRS,
                      dst_nodata=np.nan, resampling=Resampling.average)
            dst = np.where(np.isnan(dst), tmp, dst)
        print(f"  lidar tile {Path(t).name}")
    if np.isnan(dst).any():
        raise SystemExit(f"lidar has {int(np.isnan(dst).sum())} empty cells")
    ft = np.round(dst / 0.3048006096 * 10) / 10
    write_tif(path, ft, T)


def write_tif(path: Path, a: np.ndarray, T, nodata=-9999.0) -> None:
    import rasterio

    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="GTiff", width=a.shape[1], height=a.shape[0], count=1, dtype="float32", crs=CRS,
                       transform=T, nodata=nodata, compress="deflate", predictor=3, tiled=True, zlevel=9) as d:
        d.write(np.where(np.isfinite(a), a, nodata).astype("float32"), 1)


def read_tif(path: Path):
    import rasterio

    with rasterio.open(path) as s:
        a = s.read(1).astype("float64")
        a[a <= -9998] = np.nan
        return a, s.transform


def fetch_hills(path: Path) -> None:
    """3DEP 1/3 arc-second over HILL_BOX at HILL_RES_FT, from the National Map's elevation service."""
    from rasterio.transform import from_origin

    x0, y0, x1, y1 = HILL_BOX
    w, h = int((x1 - x0) / HILL_RES_FT), int((y1 - y0) / HILL_RES_FT)
    raw = get(EP3DEP, {"bbox": f"{x0},{y0},{x1},{y1}", "bboxSR": 2264, "imageSR": 2264, "size": f"{w},{h}",
                       "format": "tiff", "pixelType": "F32", "interpolation": "RSP_BilinearInterpolation", "f": "image"})
    import rasterio
    from rasterio.io import MemoryFile

    with MemoryFile(raw) as m, m.open() as s:
        a = s.read(1).astype("float64")
    a[a < -1000] = np.nan
    write_tif(path, np.round(a / 0.3048006096 * 10) / 10, from_origin(x0, y1, HILL_RES_FT, HILL_RES_FT))


def fetch_nhd(dest: Path) -> None:
    """NHD flowlines (named) and river areas over the hillside box, in EPSG:2264."""
    ll = to_ll()
    lo, la = ll.transform([HILL_BOX[0], HILL_BOX[2]], [HILL_BOX[1], HILL_BOX[3]])
    env = f"{lo[0]},{la[0]},{lo[1]},{la[1]}"
    out = {}
    for key, layer, where in (("flowlines", 6, "gnis_name IS NOT NULL"), ("areas", 9, "1=1")):
        feats: list[dict] = []
        while True:
            d = json.loads(get(f"{NHD}/{layer}/query", {
                "where": where, "geometry": env, "geometryType": "esriGeometryEnvelope", "inSR": 4326, "outSR": 2264,
                "outFields": "gnis_name,ftype", "f": "geojson", "resultOffset": len(feats), "resultRecordCount": 1000}))
            fs = d.get("features") or []
            feats += fs
            if len(fs) < 1000:
                break
        # Keep it small: what lies within the hillside box, simplified to 5 ft, whole feet.
        from shapely.geometry import box, mapping, shape

        keep = []
        for f in feats:
            g = shape(f["geometry"]).intersection(box(*HILL_BOX)).simplify(5.0)
            if g.is_empty:
                continue
            gj = json.loads(json.dumps(mapping(g)), parse_float=lambda v: round(float(v)))
            keep.append({"type": "Feature", "properties": f["properties"], "geometry": gj})
        out[key] = {"type": "FeatureCollection", "features": keep}
    dest.write_text(json.dumps(out))
    print(f"  NHD: {len(out['flowlines']['features'])} flowlines, {len(out['areas']['features'])} areas")


def fetch_gauges(dest: Path) -> None:
    """15-minute discharge and stage for GAUGES, and their positions and datums."""
    day0, day1 = "2024-09-26T18:00-04:00", "2024-09-28T06:00-04:00"
    d = json.loads(get(USGS_IV, {"format": "json", "sites": ",".join(GAUGES), "parameterCd": "00060,00065",
                                 "startDT": day0, "endDT": day1}))
    info = get(USGS_SITE, {"format": "rdb", "sites": ",".join(GAUGES), "siteOutput": "expanded"}).decode()
    lines = [ln for ln in info.splitlines() if not ln.startswith("#")]
    head = lines[0].split("\t")
    sites = {}
    for ln in lines[2:]:
        r = dict(zip(head, ln.split("\t")))
        sites[r["site_no"]] = {"name": r["station_nm"], "lat": float(r["dec_lat_va"]), "lon": float(r["dec_long_va"]),
                               "datum_ft": float(r["alt_va"]) if r.get("alt_va") else None, "datum": r.get("alt_datum_cd"),
                               "drainage_sq_mi": float(r["drain_area_va"]) if r.get("drain_area_va") else None}
    for ts in d["value"]["timeSeries"]:
        site = ts["sourceInfo"]["siteCode"][0]["value"]
        par = ts["variable"]["variableCode"][0]["value"]
        rows = []
        for v in ts["values"][0]["value"]:
            if float(v["value"]) <= -9999:
                continue
            t = datetime.fromisoformat(v["dateTime"])
            lt = (t.astimezone(timezone.utc) + timedelta(hours=UTC_OFFSET_H)).replace(tzinfo=None)
            rows.append((lt.strftime("%Y-%m-%d %H:%M"), float(v["value"])))
        sites[site]["flow_cfs" if par == "00060" else "stage_ft"] = rows
    dest.write_text(json.dumps({"time_zone": "EDT (UTC-4)", "sites": sites}, indent=1))
    for s, v in sites.items():
        print(f"  {s} {v['name']}: {len(v.get('flow_cfs', []))} flows, datum {v['datum_ft']} {v['datum']}")


def rain_points() -> list[tuple[str, float, float]]:
    """The rain gauges: a RAIN_GRID of points over the mesh area (name, x, y in ft)."""
    nx, ny = RAIN_GRID
    x0, y0, x1, y1 = AOI
    out = []
    for j in range(ny):
        for i in range(nx):
            x = x0 + (i + 0.5) * (x1 - x0) / nx
            y = y0 + (j + 0.5) * (y1 - y0) / ny
            out.append((f"R{j + 1}{chr(65 + i)}", x, y))
    return out


def fetch_rain(dest: Path) -> None:
    """Stage IV hourly rain (in) at each rain gauge, 25 to 28 September, local time (EDT)."""
    ll = to_ll()
    out = {}
    for name, x, y in rain_points():
        lon, lat = ll.transform(x, y)
        rows = []
        for day in ("2024-09-25", "2024-09-26", "2024-09-27", "2024-09-28"):
            d = json.loads(get(IEMRE.format(d=day, lat=lat, lon=lon)))
            for r in d["data"]:
                t = datetime.strptime(r["valid_utc"], "%Y-%m-%dT%H:%MZ") + timedelta(hours=UTC_OFFSET_H)
                rows.append((t.strftime("%Y-%m-%d %H:%M"), r.get("hourly_precip_in")))
        rows = sorted({t: v for t, v in rows}.items())
        out[name] = {"x": x, "y": y, "lon": lon, "lat": lat, "rows": rows}
        tot = sum(v or 0 for t, v in rows if "2024-09-27 00:00" <= t < "2024-09-28 00:00")
        print(f"  rain {name}: {tot:.2f} in on 27 September")
    dest.write_text(json.dumps({"source": "NCEP Stage IV via IEM IEMRE", "units": "in/hr, hour ending, EDT", "gauges": out}))


def fetch_nlcd(path: Path) -> None:
    """NLCD 2021 land cover over DEM_BOX (30 m, its own Albers grid), straight from MRLC's WCS."""
    from pyproj import Transformer

    t = Transformer.from_crs(CRS, "EPSG:5070", always_xy=True)
    x0, y0, x1, y1 = DEM_BOX
    xs, ys = zip(*[t.transform(x, y) for x, y in ((x0, y0), (x0, y1), (x1, y0), (x1, y1))])
    q = (f"service=WCS&version=2.0.1&request=GetCoverage&coverageId=mrlc_download__NLCD_2021_Land_Cover_L48"
         f"&subset=X({min(xs) - 60:.0f},{max(xs) + 60:.0f})&subset=Y({min(ys) - 60:.0f},{max(ys) + 60:.0f})&format=image/geotiff")
    raw = get("https://www.mrlc.gov/geoserver/ows?" + q, timeout=600)
    if not raw.startswith((b"II*", b"MM\x00*")):
        raise SystemExit("MRLC did not return NLCD")
    path.write_bytes(raw)
    print(f"  NLCD land cover: {len(raw) / 1e6:.1f} MB")


def fetch_arcgis(url: str, envelope: tuple[float, float, float, float], out_fields: str, where: str = "1=1") -> list[dict]:
    """Every feature of an ArcGIS layer in an EPSG:2264 envelope, as GeoJSON features in lon/lat."""
    feats: list[dict] = []
    off = 0
    while True:
        d = json.loads(get(f"{url}/query", {
            "where": where, "geometry": ",".join(str(v) for v in envelope), "geometryType": "esriGeometryEnvelope",
            "inSR": 2264, "outSR": 4326, "outFields": out_fields, "f": "geojson", "resultOffset": off,
            "resultRecordCount": 2000}))
        fs = d.get("features") or []
        feats += fs
        if len(fs) < 2000:
            return feats
        off += len(fs)


def fetch_buildings(dest: Path, masks: dict, T) -> None:
    """Buncombe County's building footprints that touch the mesh area (lon/lat, 6 decimals)."""
    import shapely
    from shapely.geometry import box, mapping, shape
    from shapely.ops import transform, unary_union

    feats = fetch_arcgis(f"{BUNCOMBE}/opendata_2/MapServer/5", AOI, "PIN")
    dom = unary_union(_polys(masks["domain"], T, 50_000.0)).buffer(100).simplify(50)
    tr = to_ft()
    keep = []
    prep = shapely.prepared.prep(dom)
    for f in feats:
        g = shape(f["geometry"])
        if prep.intersects(transform(lambda x, y: tr.transform(x, y), g)):
            gj = json.loads(json.dumps(mapping(g.simplify(0.000003))), parse_float=lambda v: round(float(v), 6))
            keep.append({"type": "Feature", "properties": {}, "geometry": gj})
    dest.write_text(json.dumps({"type": "FeatureCollection", "features": keep}, separators=(",", ":")))
    print(f"  buildings: {len(keep):,} of {len(feats):,} touch the mesh area, {dest.stat().st_size / 1e6:.1f} MB")


# ---------------------------------------------------------------- rivers and terrain
RIVERS = {"french_broad": "French Broad River", "swannanoa": "Swannanoa River", "hominy": "Hominy Creek"}


def river_lines(nhd: dict) -> dict:
    """Each river's centreline inside the mesh area, upstream to downstream, as a shapely LineString."""
    from shapely.geometry import MultiLineString, Point, box, shape
    from shapely.ops import linemerge

    area = box(*AOI).difference(box(*HOMINY_CUT))
    out = {}
    for key, name in RIVERS.items():
        parts = []
        for f in nhd["flowlines"]["features"]:
            if f["properties"].get("gnis_name") == name:
                g = shape(f["geometry"])
                parts += list(getattr(g, "geoms", [g]))
        m = linemerge(MultiLineString(parts))
        line = max(getattr(m, "geoms", [m]), key=lambda g: g.length)
        cut = line.intersection(area)
        pieces = [g for g in getattr(cut, "geoms", [cut]) if g.length > 500]
        # Keep the pieces in order along the river, joined (the cuts leave one piece for each river).
        pieces.sort(key=lambda g: line.project(Point(g.coords[0])))
        coords = [c for g in pieces for c in g.coords]
        out[key] = coords
    from shapely.geometry import LineString

    return {k: LineString(v) for k, v in out.items()}


def orient(line, z, T):
    """The line from upstream to downstream (its first point is the higher)."""
    from shapely.geometry import LineString

    a, b = line.coords[0], line.coords[-1]
    za = sample_grid(z, T, np.array([a[0]]), np.array([a[1]]))[0]
    zb = sample_grid(z, T, np.array([b[0]]), np.array([b[1]]))[0]
    return line if za >= zb else LineString(line.coords[::-1])


def sample_grid(z: np.ndarray, T, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    """Bilinear sample of a north-up grid at points."""
    c = (xs - T.c) / T.a - 0.5
    r = (ys - T.f) / T.e - 0.5
    c0 = np.clip(np.floor(c).astype(int), 0, z.shape[1] - 2)
    r0 = np.clip(np.floor(r).astype(int), 0, z.shape[0] - 2)
    fc = np.clip(c - c0, 0, 1)
    fr = np.clip(r - r0, 0, 1)
    return (z[r0, c0] * (1 - fc) * (1 - fr) + z[r0, c0 + 1] * fc * (1 - fr)
            + z[r0 + 1, c0] * (1 - fc) * fr + z[r0 + 1, c0 + 1] * fc * fr)


def load_terrain(lidar: Path, nhd: dict):
    """The lidar with assumed river beds, the rivers' water level before the storm, and masks.

    Returns (z, T, wl, hand, masks, lines): z the ground (ft NAVD88) with the beds carved in; wl
    the 2018 water surface of the nearest river at every pixel; hand = ground - wl; masks a dict
    of boolean grids (``channel``, one per river, ``domain``); lines the rivers' centrelines.
    """
    import rasterio.features
    from scipy.ndimage import binary_fill_holes, distance_transform_edt, label, minimum_filter1d
    from shapely.geometry import box, shape
    from shapely.ops import unary_union

    z, T = read_tif(lidar)
    lines = {k: orient(v, z, T) for k, v in river_lines(nhd).items()}
    area = box(*AOI).difference(box(*HOMINY_CUT))
    # NHD's river areas, where it has them (the French Broad, and stretches of the Swannanoa), each
    # kept to its own river: within 300 ft of the centreline and nearer it than the others.
    river_area = unary_union([shape(f["geometry"]) for f in nhd["areas"]["features"]]).intersection(area)
    near = {k: line.buffer(300) for k, line in lines.items()}
    own = {k: near[k].difference(unary_union([near[o] for o in near if o != k and o != "hominy"]))
           if k == "swannanoa" else near[k] for k in near}
    shapes = {
        "french_broad": unary_union([river_area.intersection(own["french_broad"]), lines["french_broad"].buffer(60)]),
        "swannanoa": unary_union([river_area.intersection(own["swannanoa"]), lines["swannanoa"].buffer(SWAN_HALF_W)]),
        "hominy": unary_union([river_area.intersection(own["hominy"]), lines["hominy"].buffer(HOMINY_HALF_W)]),
    }
    masks = {k: rasterio.features.geometry_mask([g.intersection(area)], z.shape, T, invert=True) for k, g in shapes.items()}
    masks["swannanoa"] &= ~masks["french_broad"]
    masks["hominy"] &= ~masks["french_broad"]
    channel = masks["french_broad"] | masks["swannanoa"] | masks["hominy"]
    # The water surface along each river: the lowest lidar within 150 ft of the centreline every
    # 50 ft, never rising downstream, then smoothed.
    wl = np.full(z.shape, np.nan)
    profiles = {}
    for key, line in lines.items():
        n = int(line.length // 50) + 1
        s = np.linspace(0, line.length, n)
        pts = [line.interpolate(v) for v in s]
        lows = []
        for p in pts:
            r, c = int((p.y - T.f) / T.e), int((p.x - T.c) / T.a)
            k = 15
            win = np.where(masks[key][r - k:r + k + 1, c - k:c + k + 1], z[r - k:r + k + 1, c - k:c + k + 1], np.nan)
            lows.append(np.nanmin(win) if np.isfinite(win).any() else np.nan)
        lows = np.array(lows)
        ok = np.isfinite(lows)
        lows = np.interp(s, s[ok], lows[ok])
        lows = np.minimum.accumulate(lows)
        lows = np.convolve(np.pad(lows, 10, mode="edge"), np.ones(21) / 21, mode="valid")
        lows = np.minimum.accumulate(lows)
        profiles[key] = (s, lows, np.array([[p.x, p.y] for p in pts]))
    # Each channel pixel takes the level of its river's nearest station.
    from scipy.spatial import cKDTree

    for key, (s, lows, xy) in profiles.items():
        rr, cc = np.nonzero(masks[key])
        xs, ys = T.c + (cc + 0.5) * T.a, T.f + (rr + 0.5) * T.e
        _, j = cKDTree(xy).query(np.column_stack([xs, ys]))
        wl[rr, cc] = lows[j]
    dist, (ii, jj) = distance_transform_edt(~channel, return_indices=True)
    wl = wl[ii, jj]
    dist *= DEM_RES_FT
    # Carve each river's bed: CARVE_FT below the water in the middle, a parabola out to the banks.
    to_bank = distance_transform_edt(channel) * DEM_RES_FT
    for key in RIVERS:
        m = masks[key]
        half = np.percentile(to_bank[m], 97)
        frac = np.clip(to_bank / max(half, DEM_RES_FT), 0, 1)
        bed = wl - CARVE_FT[key] * (1 - (1 - frac) ** 2)
        z = np.where(m, np.minimum(z, bed), z)
    hand = z - wl
    # The mesh area: low ground near the rivers, in one piece with them, inside the cuts.
    inside = rasterio.features.geometry_mask([area], z.shape, T, invert=True)
    dom = (hand < HAND_FT) & (dist < REACH_FT) & inside
    lab, _ = label(dom)
    keep = np.unique(lab[channel & dom])
    dom = np.isin(lab, keep[keep > 0])
    # Small islands of high ground become part of the mesh (they're cheap and saves sliver holes).
    filled = binary_fill_holes(dom)
    lab, n = label(filled & ~dom)
    sizes = np.bincount(lab.ravel()) * DEM_RES_FT ** 2
    small = (sizes < 400_000.0)
    small[0] = False
    dom = dom | small[lab]
    # The same low ground carried on past the cut sides, so smoothing the outline leaves the cuts straight.
    wide = (hand < HAND_FT) & (dist < REACH_FT)
    lab, _ = label(wide)
    keep = np.unique(lab[dom])
    wide = np.isin(lab, keep[keep > 0]) | dom
    masks.update({"channel": channel, "domain": dom, "domain_wide": wide})
    print(f"  terrain: mesh area {dom.sum() * DEM_RES_FT ** 2 / 27878400:.2f} sq mi, channels "
          f"{channel.sum() * DEM_RES_FT ** 2 / 43560:.0f} acres; water levels "
          + ", ".join(f"{k} {p[1][0]:.0f} to {p[1][-1]:.0f} ft" for k, p in profiles.items()))
    return z, T, wl, hand, masks, lines, profiles


# ---------------------------------------------------------------- mesh
def _polys(mask: np.ndarray, T, min_area: float):
    import rasterio.features
    from shapely.geometry import shape

    out = [shape(g) for g, v in rasterio.features.shapes(mask.astype("uint8"), mask=mask, transform=T) if v == 1]
    return [p for p in out if p.area >= min_area]


#: MeshKit applies a size region over its ring's bounding box, so long, winding areas (a river's
#: banks) go in as pieces no bigger than REGION_TILE_FT across.
REGION_TILE_FT = 400.0


def _rings(geom, size: float, min_area: float, simplify: float) -> list[dict]:
    from shapely.geometry import box

    g = geom.simplify(simplify, preserve_topology=True)
    out = []
    for p in getattr(g, "geoms", [g]):
        if p.geom_type != "Polygon" or p.area < min_area:
            continue
        x0, y0, x1, y1 = p.bounds
        k = REGION_TILE_FT
        for i in range(int(math.floor(x0 / k)), int(math.ceil(x1 / k))):
            for j in range(int(math.floor(y0 / k)), int(math.ceil(y1 / k))):
                piece = p.intersection(box(i * k, j * k, (i + 1) * k, (j + 1) * k))
                for q in getattr(piece, "geoms", [piece]):
                    if q.geom_type == "Polygon" and q.area > 0.05 * k * k:
                        out.append({"ring": [list(c) for c in q.exterior.coords[:-1]], "size": size})
    return out


def _clean_cuts(geom, tol: float = 10.0):
    """Drop outline vertices that lie just off a cut side (they make slivers against it)."""
    from shapely.geometry import Polygon

    xs = (AOI[0], AOI[2], HOMINY_CUT[2])
    ys = (AOI[1], AOI[3])

    def near(x: float, y: float) -> bool:
        d = min([abs(x - v) for v in xs] + [abs(y - v) for v in ys])
        return 0.01 < d < tol

    def ring(cs):
        out = [c for c in cs[:-1] if not near(*c)]
        return out + out[:1]

    polys = []
    for p in getattr(geom, "geoms", [geom]):
        if p.geom_type != "Polygon":
            continue
        q = Polygon(ring(list(p.exterior.coords)), [ring(list(h.coords)) for h in p.interiors]).buffer(0)
        polys += [g for g in getattr(q, "geoms", [q]) if g.geom_type == "Polygon"]
    from shapely.ops import unary_union

    return unary_union(polys)


def _tidy_banks(lines: list, gap: float = 12.0) -> list:
    """Bank lines whose ends nearly meet (the inner clip cuts one bank into pieces) make slivers:
    join ends within gap of each other, and pull back any end within gap of another line."""
    from shapely.geometry import LineString, MultiLineString, Point
    from shapely.ops import linemerge

    cs = [list(g.coords) for g in lines]
    ends = [(i, e) for i in range(len(cs)) for e in (0, -1)]
    for a in range(len(ends)):
        for b in range(a + 1, len(ends)):
            (i, e), (j, f) = ends[a], ends[b]
            if i != j and math.dist(cs[i][e], cs[j][f]) < gap:
                m = tuple((np.array(cs[i][e]) + np.array(cs[j][f])) / 2)
                cs[i][e] = cs[j][f] = m
    merged = linemerge(MultiLineString([LineString(c) for c in cs]))
    out = [g for g in getattr(merged, "geoms", [merged])]
    tidy = []
    for k, g in enumerate(out):
        others = [o for m, o in enumerate(out) if m != k]
        c = list(g.coords)
        for end in (0, -1):
            while len(c) > 2 and c[0] != c[-1] and any(o.distance(Point(c[end])) < gap for o in others):
                c.pop(end)
        g = LineString(c)
        if g.length > 4 * SWAN_CELL and g.is_simple:
            tidy.append(g)
    return tidy


def build_mesh(z: np.ndarray, T, hand: np.ndarray, masks: dict):
    """A MeshKit mesh of the valley floors: fine in the channels and Biltmore Village, coarser up the slopes."""
    import meshkit
    from scipy.ndimage import binary_closing, binary_opening
    from shapely.geometry import LineString, Polygon, box
    from shapely.ops import unary_union

    area = box(*AOI).difference(box(*HOMINY_CUT))
    # The outline, with necks and notches narrower than about 50 ft rounded off (they make slivers).
    dom = unary_union(_polys(masks["domain_wide"], T, 50_000.0)).buffer(25).buffer(-50).buffer(25)
    dom = _clean_cuts(dom.simplify(2 * SIMPLIFY_FT, preserve_topology=True).intersection(area))
    # Only the pieces that hold the mesh area proper (not low ground that is cut off by the sides).
    core = unary_union(_polys(masks["domain"], T, 50_000.0))
    dom = unary_union([g for g in getattr(dom, "geoms", [dom]) if g.geom_type == "Polygon" and g.intersection(core).area > 100_000.0])
    domain = [g for g in getattr(dom, "geoms", [dom]) if g.geom_type == "Polygon" and g.area > 200_000.0]
    dom = unary_union(domain)
    # Break lines stay clear of the mesh area's outline and its cut sides (where they would make slivers).
    inner = dom.buffer(-3 * FB_CELL).intersection(
        box(AOI[0], AOI[1], AOI[2], AOI[3]).buffer(-4 * FB_CELL).difference(box(*HOMINY_CUT).buffer(4 * FB_CELL)))

    points: list[tuple[float, float]] = []
    paths: list[dict] = []

    def add(coords, kind: str, closed: bool) -> None:
        cs = list(coords)
        if closed and cs[0] == cs[-1]:
            cs = cs[:-1]
        i0 = len(points)
        points.extend((float(x), float(y)) for x, y in cs)
        paths.append({"vertices": list(range(i0, len(points))), "kind": kind, "closed": closed})

    for g in domain:
        add(g.exterior.coords, "outer", True)
        for h in g.interiors:
            if Polygon(h).area > 20_000.0:
                add(h.coords, "hole", True)
    # The rivers' banks as break lines, smoothed so notches don't call for sliver cells.
    k = np.ones((3, 3), dtype=bool)
    banks = []
    m = binary_opening(binary_closing(masks["channel"], k), k)
    for p in _polys(m, T, 20_000.0):
        # Round off necks and notches narrower than about 30 ft: two banks that close make slivers.
        p = p.buffer(15).buffer(-30).buffer(15)
        p = max(getattr(p, "geoms", [p]), key=lambda g: g.area) if not p.is_empty else p
        if p.is_empty or p.area < 20_000.0:
            continue
        cut = LineString(p.exterior.simplify(2 * SIMPLIFY_FT).coords).intersection(inner)
        for g in getattr(cut, "geoms", [cut]):
            if isinstance(g, LineString):
                # Clipping can leave points a hair apart, which make zero-area cells.
                cs = [g.coords[0]]
                for c in g.coords[1:]:
                    if math.dist(c, cs[-1]) >= SWAN_CELL / 2:
                        cs.append(c)
                    elif c == g.coords[-1] and len(cs) > 1:
                        cs[-1] = c
                g = LineString(cs) if len(cs) > 1 else LineString()
            if isinstance(g, LineString) and g.length > 4 * SWAN_CELL and g.is_simple:
                banks.append(g)
    for g in _tidy_banks(banks):
        add(g.coords, "line", False)
    # Sizes: the rivers, Biltmore Village, the floodplain, then the slopes up to MAX_CELL.
    regions = []
    fb = unary_union(_polys(masks["french_broad"], T, 20_000.0)).buffer(FB_CELL)
    small = unary_union(_polys(masks["swannanoa"] | masks["hominy"], T, 5_000.0)).buffer(2 * SWAN_CELL)
    plain = unary_union(_polys(masks["domain"] & (hand < PLAIN_HAND_FT), T, 200_000.0)).buffer(PLAIN_CELL)
    if PLAIN_CELL < MAX_CELL:
        regions += _rings(plain.intersection(dom.buffer(PLAIN_CELL)), PLAIN_CELL, 200_000.0, 3 * PLAIN_CELL)
    regions += _rings(fb, FB_CELL, 20_000.0, FB_CELL)
    regions += _rings(small, SWAN_CELL, 5_000.0, SWAN_CELL)
    from shapely.geometry import Polygon as _P

    regions += _rings(_P(VILLAGE), VILLAGE_CELL, 0.0, 1.0)
    zf = np.where(np.isfinite(z), z, 2500.0)
    raster = {"heights": np.ascontiguousarray(zf[::-1].astype("float64")),
              "origin": [T.c + T.a / 2, T.f + T.e * (z.shape[0] - 0.5)], "spacing": [T.a, -T.e]}
    request = {
        "points": np.asarray(points, dtype="float64"),
        "paths": paths,
        "options": {"maximum_size": MAX_CELL, "minimum_target": MIN_TARGET,
                    "minimum_angle_degrees": 28, "terrain_tolerance": TERRAIN_TOL_FT, "smoothing_passes": 2,
                    "strict_sizing": False, "coarsen_passes": 3, "adjacent_ratio": 2.0,
                    "terrain_policy": {"mode": "target_size", "reference_size": TERRAIN_REF_FT,
                                       "maximum_tolerance": 4 * TERRAIN_TOL_FT},
                    "limits": {"max_cells": 2_000_000, "max_vertices": 2_000_000}},
        "metadata": {"horizontal_metres_per_unit": 0.3048006096, "vertical_metres_per_unit": 0.3048006096, "crs": CRS,
                     "description": "Asheville, Hurricane Helene (Saturday-SWMM example)"},
        "size_field": {"near_size": NEAR_CELL, "gradation": GRADATION, "max_size": MAX_CELL, "regions": regions},
    }
    t0 = time.time()
    res = meshkit.run(request, raster=raster, provider_identity="USGS 3DEP 1 m lidar, NC Phase 5 2018, 10 ft")
    rep = res.report
    if rep.get("status") not in ("ok", "complete", "success") and not rep.get("complete"):
        raise SystemExit(f"MeshKit: {rep.get('status')} {rep.get('code')} {rep.get('message')}")
    verts = np.array(res.vertices, copy=True)
    cells = np.array(res.cells, copy=True)
    tris = cells[np.array(res.cell_types) == 3][:, :3].astype(np.int64)
    if len(tris) != len(cells):
        raise SystemExit("MeshKit returned quadrilaterals; this example asks for triangles only")
    a, b_, c = verts[tris[:, 0], :2], verts[tris[:, 1], :2], verts[tris[:, 2], :2]
    ar = 0.5 * ((b_[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b_[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0]))
    if (ar < 1.0).any():
        k = int(np.argmin(ar))
        raise SystemExit(f"MeshKit: {(ar < 1.0).sum()} cells under 1 sq ft, e.g. at {a[k].round(1).tolist()}")
    # Vertex heights straight from the carved terrain (MeshKit's own are the same grid, bilinear).
    verts[:, 2] = sample_grid(zf, T, verts[:, 0], verts[:, 1])
    print(f"  MeshKit {meshkit.__version__}: {rep.get('status')} in {time.time() - t0:.0f} s, {len(verts):,} vertices, "
          f"{len(tris):,} triangles, {len(domain)} areas, {len(banks)} bank lines")
    return verts, tris


# ---------------------------------------------------------------- cells
def cell_geometry(verts, tris):
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    zc = verts[tris, 2].mean(axis=1)
    e1 = verts[tris[:, 1], :2] - verts[tris[:, 0], :2]
    e2 = verts[tris[:, 2], :2] - verts[tris[:, 0], :2]
    area = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]) / 2
    return cx, cy, zc, area


def land_cover(cx, cy) -> np.ndarray:
    """NLCD 2021 class at each point."""
    import rasterio
    from pyproj import Transformer

    t = Transformer.from_crs(CRS, "EPSG:5070", always_xy=True)
    ax, ay = t.transform(cx, cy)
    with rasterio.open(SITE / "nlcd_2021_land_cover.tif") as s:
        a = s.read(1)
        r, c = rasterio.transform.rowcol(s.transform, ax, ay)
    r = np.clip(np.asarray(r), 0, a.shape[0] - 1)
    c = np.clip(np.asarray(c), 0, a.shape[1] - 1)
    return a[r, c]


def in_buildings(cx, cy) -> np.ndarray:
    """Whether each point lies inside a building footprint."""
    import shapely
    from shapely.geometry import shape
    from shapely.ops import transform

    path = SITE / "buildings.geojson"
    if not path.exists():
        return np.zeros(len(cx), dtype=bool)
    tr = to_ft()
    polys = [transform(lambda x, y: tr.transform(x, y), shape(f["geometry"])) for f in json.loads(path.read_text())["features"]]
    tree = shapely.STRtree(polys)
    pts = shapely.points(cx, cy)
    idx = tree.query(pts, predicate="within")
    out = np.zeros(len(cx), dtype=bool)
    out[idx[0]] = True
    return out


def cell_attributes(verts, tris, T, masks):
    """Manning's n and infiltration tag of every cell, and which river (if any) it lies in."""
    cx, cy, zc, area = cell_geometry(verts, tris)
    part = {k: sample_grid(masks[k].astype("float64"), T, cx, cy) > 0.5 for k in (*RIVERS, "channel")}
    lc = land_cover(cx, cy)
    bld = in_buildings(cx, cy) & ~part["channel"]
    n = np.array([NLCD_N.get(int(v), 0.05) for v in lc])
    n = np.where(part["channel"], CHANNEL_N, n)
    n = np.where(bld, BUILDING_N, n)
    paved = np.isin(lc, (23, 24)) | bld
    tag = np.where(part["channel"], "WATER", np.where(paved, "PAVED", "GROUND"))
    print(f"  cells: {int(part['channel'].sum()):,} in the rivers, {int(bld.sum()):,} in buildings, "
          f"{int(paved.sum()):,} paved")
    return n, tag, part


# ---------------------------------------------------------------- hillsides above the mesh
#: Impervious share by NLCD class (%), for the hillside subcatchments.
NLCD_IMPERV = {21: 10, 22: 35, 23: 65, 24: 90}
#: A hillside area this big (acres) draining to one place on the mesh is its own subcatchment (a
#: side creek); smaller ones are grouped along the mesh's edge in tiles of HILL_TILE_FT.
CREEK_ACRES = 150.0
HILL_TILE_FT = 3000.0
#: Hillsides that drain into the rivers within this distance of an inflow side are already in that
#: river's gauged flow.
PORT_SKIP_FT = 3000.0


def _fill_d8(z: np.ndarray):
    """Priority-flood depression filling with a tiny gradient on flats, then D8 receivers.
    Returns (receiver index per cell, -1 at the grid edge or nodata)."""
    import heapq

    h, w = z.shape
    zz = np.where(np.isfinite(z), z, -1e9)
    done = np.zeros(z.shape, dtype=bool)
    filled = zz.copy()
    heap: list = []
    for r in range(h):
        for c in (0, w - 1):
            heapq.heappush(heap, (zz[r, c], r, c))
            done[r, c] = True
    for c in range(1, w - 1):
        for r in (0, h - 1):
            heapq.heappush(heap, (zz[r, c], r, c))
            done[r, c] = True
    nb = ((-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1))
    eps = 1e-4
    while heap:
        v, r, c = heapq.heappop(heap)
        for dr, dc in nb:
            rr, cc = r + dr, c + dc
            if 0 <= rr < h and 0 <= cc < w and not done[rr, cc]:
                done[rr, cc] = True
                nv = max(zz[rr, cc], v + eps)
                filled[rr, cc] = nv
                heapq.heappush(heap, (nv, rr, cc))
    # D8 on the filled surface: steepest descent.
    best = np.zeros(z.shape)
    rec = -np.ones(z.shape, dtype=np.int64)
    idx = np.arange(h * w).reshape(h, w)
    for dr, dc in nb:
        d = math.hypot(dr, dc)
        src = filled[max(0, -dr):h - max(0, dr), max(0, -dc):w - max(0, dc)]
        dst = filled[max(0, dr):h - max(0, -dr) or None, max(0, dc):w - max(0, -dc) or None]
        s = (src - dst) / d
        cur = best[max(0, -dr):h - max(0, dr), max(0, -dc):w - max(0, dc)]
        better = s > cur
        cur[better] = s[better]
        rec[max(0, -dr):h - max(0, dr), max(0, -dc):w - max(0, dc)][better] = \
            idx[max(0, dr):h - max(0, -dr) or None, max(0, dc):w - max(0, -dc) or None][better]
    rec[~np.isfinite(z)] = -1
    return rec.ravel(), filled


def hillsides(dom_geom, lines, verts, boundary_vertices: set[int]):
    """SWMM subcatchments for the hillsides that drain onto the mesh, one per side creek and one
    per stretch of slope. Returns a list of dicts (name, ring, area_ac, slope_pct, imperv,
    width_ft, gage, node, node_xy, vertex, invert)."""
    import rasterio
    import rasterio.features
    from scipy.spatial import cKDTree
    from shapely.geometry import Point, shape
    from shapely.ops import unary_union

    z, T = read_tif(SITE / "hills_3dep_100ft.tif")
    h, w = z.shape
    rec, _ = _fill_d8(z)
    on_mesh = rasterio.features.geometry_mask([dom_geom], z.shape, T, invert=True, all_touched=False).ravel()
    # Where each cell's water first reaches the mesh (pointer jumping along the receivers).
    entry = np.where(on_mesh, np.arange(h * w), -1)
    nxt = rec.copy()
    nxt[on_mesh] = np.flatnonzero(on_mesh)
    target = np.where(on_mesh, np.arange(h * w), nxt)
    for _ in range(25):
        t2 = np.where(target >= 0, target, 0)
        target = np.where((target >= 0) & ~on_mesh[t2], np.where(target >= 0, target[t2], -1), target)
    reach = (target >= 0) & on_mesh[np.where(target >= 0, target, 0)] & ~on_mesh
    entry = np.where(reach, target, -1)
    rr, cc = np.divmod(np.arange(h * w), w)
    xs, ys = T.c + (cc + 0.5) * T.a, T.f + (rr + 0.5) * T.e
    ex, ey = xs[np.maximum(entry, 0)], ys[np.maximum(entry, 0)]
    # Skip what the gauged inflows already carry: near the inflow sides, and the Swannanoa above its gauge.
    x0, y0, x1, y1 = AOI
    skip = (np.abs(ey - y0) < PORT_SKIP_FT) | (np.abs(ex - x1) < PORT_SKIP_FT) | \
           ((ex < HOMINY_CUT[2] + PORT_SKIP_FT) & (ey > HOMINY_CUT[1]) & (ey < HOMINY_CUT[3]))
    swan, fb = lines["swannanoa"], lines["french_broad"]
    gauge_s = swan.project(Point(*to_ft().transform(-82.5447222, 35.5683333)))
    for i in np.unique(entry[entry >= 0]):
        p = Point(xs[i], ys[i])
        if swan.distance(p) < fb.distance(p) and swan.project(p) < gauge_s:
            skip |= entry == i
    keep = (entry >= 0) & ~skip
    cell_ac = T.a * -T.e / 43560.0
    ids, counts = np.unique(entry[keep], return_counts=True)
    area_of = dict(zip(ids.tolist(), (counts * cell_ac).tolist()))
    # Group: big entries alone, small ones by tile along the mesh's edge.
    group = {}
    for i, a in area_of.items():
        if a >= CREEK_ACRES:
            group[i] = f"C{i}"
        else:
            group[i] = f"T{int(xs[i] // HILL_TILE_FT)}_{int(ys[i] // HILL_TILE_FT)}"
    lab = np.full(h * w, -1, dtype=np.int64)
    gnames = sorted(set(group.values()))
    gid = {g: k for k, g in enumerate(gnames)}
    for i, g in group.items():
        lab[keep & (entry == i)] = gid[g]
    # Each group drains where most of its area reaches the mesh.
    outlet = {}
    for i, g in group.items():
        if g not in outlet or area_of[i] > area_of[outlet[g]]:
            outlet[g] = i
    lab2 = lab.reshape(h, w)
    zz = np.nan_to_num(z, nan=0.0)
    gy, gx = np.gradient(zz, -T.e, T.a)
    slope = np.hypot(gx, gy).ravel()
    cxl, cyl = xs, ys
    lc = land_cover(cxl, cyl)
    imp = np.array([NLCD_IMPERV.get(int(v), 1) for v in lc], dtype=float)
    free = np.array([i for i in range(len(verts)) if i not in boundary_vertices])
    tree = cKDTree(verts[free, :2])
    rain = rain_points()
    rtree = cKDTree(np.array([(x, y) for _, x, y in rain]))
    nhd_names = [(n, l) for n, l in lines.items()]
    out = []
    polys = {k: [] for k in range(len(gnames))}
    for geom, v in rasterio.features.shapes(lab2.astype("int32"), mask=lab2 >= 0, transform=T):
        polys[int(v)].append(shape(geom))
    for g, k in gid.items():
        sel = lab == k
        a = float(sel.sum() * cell_ac)
        if a < 5:
            continue
        o = outlet[g]
        _, j = tree.query((xs[o], ys[o]))
        vid = int(free[j])
        poly = unary_union(polys[k]).buffer(0).simplify(HILL_RES_FT)
        poly = max(getattr(poly, "geoms", [poly]), key=lambda p: p.area)
        length = 1.5 * math.sqrt(a * 43560.0) if g.startswith("C") else 600.0
        out.append({
            "name": ("Creek_" if g.startswith("C") else "Slope_") + str(len(out) + 1),
            "ring": list(poly.exterior.coords), "area_ac": a,
            "slope_pct": float(np.clip(slope[sel].mean() * 100, 0.5, 60)),
            "imperv": float(imp[sel].mean()), "width_ft": a * 43560.0 / length,
            "gage": rain[int(rtree.query((xs[sel].mean(), ys[sel].mean()))[1])][0],
            "vertex": vid, "node_xy": (float(verts[vid, 0]), float(verts[vid, 1])), "ground": float(verts[vid, 2]),
        })
    tot = sum(s["area_ac"] for s in out)
    print(f"  hillsides: {len(out)} subcatchments ({sum(1 for s in out if s['name'].startswith('Creek'))} creeks), "
          f"{tot / 640:.1f} sq mi draining onto the mesh")
    return out

# ---------------------------------------------------------------- boundaries
def boundary_edges(tris: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Exterior edges as (triangle, OpenSWMM local edge, va, vb); edge k is opposite vertex k."""
    occ: dict[tuple[int, int], list[tuple[int, int, int, int]]] = {}
    for ti, (a, b, c) in enumerate(tris):
        for k, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, k, int(p), int(q)))
    return sorted(v[0] for v in occ.values() if len(v) == 1)


def ports(verts, edges, lines) -> dict[str, list[tuple[int, int, float, float]]]:
    """The open edges, by port: (tri, edge, length ft, bed ft). Each port is the side of the mesh
    area its river crosses, within PORT_REACH_FT of the crossing."""
    from shapely.geometry import LineString

    x0, y0, x1, y1 = AOI
    sides = {
        "fb_in": (lambda p: abs(p[1] - y0) < 0.5, LineString([(x0, y0), (x1, y0)]), "french_broad"),
        "fb_out": (lambda p: abs(p[1] - y1) < 0.5, LineString([(x0, y1), (x1, y1)]), "french_broad"),
        "swan_in": (lambda p: abs(p[0] - x1) < 0.5, LineString([(x1, y0), (x1, y1)]), "swannanoa"),
        "hominy_in": (lambda p: abs(p[0] - HOMINY_CUT[2]) < 0.5 and HOMINY_CUT[1] <= p[1] <= HOMINY_CUT[3],
                      LineString([(HOMINY_CUT[2], HOMINY_CUT[1]), (HOMINY_CUT[2], HOMINY_CUT[3])]), "hominy"),
    }
    out: dict[str, list] = {}
    for port, (on, side, river) in sides.items():
        cross = side.intersection(lines[river])
        cp = np.array(cross.coords[0] if cross.geom_type == "Point" else cross.geoms[0].coords[0])
        for ti, k, a, b in edges:
            pa, pb = verts[a, :2], verts[b, :2]
            if on(pa) and on(pb) and np.linalg.norm((pa + pb) / 2 - cp) < PORT_REACH_FT:
                out.setdefault(port, []).append((ti, k, float(np.linalg.norm(pb - pa)), float((verts[a, 2] + verts[b, 2]) / 2)))
    return out


PORT_REACH_FT = 2500.0
INFLOW_BANDS = 8


def normal_stage(es, q: float, slope: float, n: float = 0.045) -> float:
    """The level (ft) at which the port's edges carry q cfs at normal depth (wide-channel Manning)."""
    L = np.array([e[2] for e in es])
    zb = np.array([e[3] for e in es])
    lo, hi = zb.min(), zb.min() + 80.0
    for _ in range(60):
        h = (lo + hi) / 2
        d = np.clip(h - zb, 0, None)
        cap = float((1.486 / n) * (L * d ** (5 / 3)).sum() * math.sqrt(slope))
        lo, hi = (h, hi) if cap < q else (lo, h)
    return (lo + hi) / 2


def inflow_series(port: str, es, rows: list[tuple[str, float]], slope: float):
    """Share the port's flow among INFLOW_BANDS bands of edges, by bed level, as the river would
    carry it at normal depth at each time. Returns (bcs {(tri, edge): series name}, series
    {name: [(time, value per metre, into the mesh negative)]})."""
    zb = np.array([e[3] for e in es])
    L = np.array([e[2] for e in es])
    nb = min(INFLOW_BANDS, len(es))
    cuts = np.quantile(zb, np.linspace(0, 1, nb + 1))
    band = np.clip(np.searchsorted(cuts, zb, side="right") - 1, 0, nb - 1)
    # Equal bed levels can leave a band empty: number only the bands that have edges.
    _, band = np.unique(band, return_inverse=True)
    nb = int(band.max()) + 1
    name = port.upper()
    bcs = {(e[0], e[1]): f"TS_FLOW {name}{band[i] + 1}" for i, e in enumerate(es)}
    series: dict[str, list] = {f"{name}{b + 1}": [] for b in range(nb)}
    for t, q in rows:
        h = normal_stage(es, q, slope)
        k = L * np.clip(h - zb, 0, None) ** (5 / 3)
        tot = k.sum()
        for b in range(nb):
            sel = band == b
            share = k[sel].sum() / tot if tot > 0 else (1.0 if b == 0 else 0.0)
            lm = L[sel].sum() * 0.3048006096
            series[f"{name}{b + 1}"].append((t, -q * share / lm))
    return bcs, series


# ---------------------------------------------------------------- the storm's inputs
def times(step_min: int = 15) -> list[str]:
    t, end, out = local(SPIN_START), local(END), []
    while t <= end:
        out.append(t.strftime("%Y-%m-%d %H:%M"))
        t += timedelta(minutes=step_min)
    return out


def gauge_flow(g: dict, site: str):
    """A gauge's discharge as a function of local time (seconds since SPIN_START), with the
    published peak filling the gap in the record. After the last reading before a long gap, the
    flow falls (or rises) exponentially to the next one."""
    rows = list(g["sites"][site]["flow_cfs"])
    if site in PEAKS:
        rows.append(PEAKS[site])
    rows = sorted(dict(rows).items())
    ts = np.array([secs(t) for t, _ in rows])
    qs = np.array([q for _, q in rows])

    def f(t: float) -> float:
        return float(np.exp(np.interp(t, ts, np.log(qs))))

    return f


def boundary_flows(g: dict) -> dict[str, list[tuple[str, float]]]:
    fl = gauge_flow(g, "03447687")
    sw = gauge_flow(g, "03451000")
    hm = gauge_flow(g, "0344878100")
    k = DA_BENT_CREEK / DA_FLETCHER
    out = {"fb_in": [], "swan_in": [], "hominy_in": []}
    for t in times():
        s = secs(t)
        out["fb_in"].append((t, k * fl(s - FB_LAG_H * 3600)))
        out["swan_in"].append((t, sw(s + SWAN_LEAD_H * 3600)))
        out["hominy_in"].append((t, hm(s)))
    for p, rows in out.items():
        print(f"  {p}: {rows[0][1]:,.0f} cfs at the start, peak {max(q for _, q in rows):,.0f} cfs at "
              f"{max(rows, key=lambda r: r[1])[0][11:]}")
    return out


def rain_series() -> dict[str, dict]:
    """Each rain gauge's hourly intensity (in/hr) from SPIN_START to END, each value at the start
    of its hour (Stage IV reports the hour ending)."""
    d = json.loads((SITE / "stage4_rain.json").read_text())["gauges"]
    out = {}
    for name, g in d.items():
        rows = []
        for t, v in g["rows"]:
            start = (local(t) - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M")
            if SPIN_START <= start <= END:
                rows.append((start, float(v or 0.0)))
        out[name] = {"x": g["x"], "y": g["y"], "rows": rows}
    return out


# ---------------------------------------------------------------- writing the model
def write_2dm(path: Path, verts, tris, n, tag, edges, bcs, hgl, hills) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n")
        f.write(";; Generated by scripts/build_asheville_helene_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2264\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N  INIT_DEPTH  TAG\n")
        f.writelines(f"{a} {b} {c} {nn:.3f} 0 {tg}\n" for (a, b, c), nn, tg in zip(tris, n, tag))
        zc = verts[tris, 2].mean(axis=1)
        f.write("\n[2D_INITIAL_HGL]\n;; TRI    WATER_SURFACE_ELEVATION (ft)\n")
        f.writelines(f"{i} {hgl[i]:.2f}\n" for i in np.flatnonzero(np.isfinite(hgl) & (zc < hgl)))
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD\n")
        f.writelines(f"{h['vertex']}  {h['name']}_in  0.65\n" for h in hills)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        for ti, k, _, _ in edges:
            f.write(f"{ti} {k} {bcs.get((ti, k), 'WALL')}\n")


def inp_text(series: dict[str, list], labels: dict[str, str], rain: dict, markers: list[tuple[str, float, float, float]],
             hills: list[dict]) -> str:
    sd, st_ = fmt_dt(SPIN_START)
    rd, rt = fmt_dt(REPORT_START)
    ed, et = fmt_dt(END)
    L: list[str] = []
    L += ["[TITLE]",
          "Asheville, Hurricane Helene, 27 September 2024: the French Broad and the Swannanoa through the city.",
          "USGS 3DEP lidar, USGS gauge flows, NCEP Stage IV rain on the mesh. A 2D showcase built from public data.", ""]
    L += ["[OPTIONS]", ";;Option             Value",
          "FLOW_UNITS           CFS", "INFILTRATION         GREEN_AMPT", "FLOW_ROUTING         DYNWAVE",
          "LINK_OFFSETS         DEPTH", "MIN_SLOPE            0", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
          f"START_DATE           {sd}", f"START_TIME           {st_}",
          f"REPORT_START_DATE    {rd}", f"REPORT_START_TIME    {rt}",
          f"END_DATE             {ed}", f"END_TIME             {et}",
          "SWEEP_START          01/01", "SWEEP_END            12/31", "DRY_DAYS             0",
          f"REPORT_STEP          {REPORT_STEP}", "WET_STEP             00:05:00", "DRY_STEP             00:05:00",
          "ROUTING_STEP         0:00:05", "RULE_STEP            00:00:00", "INERTIAL_DAMPING     PARTIAL",
          "NORMAL_FLOW_LIMITED  BOTH", "FORCE_MAIN_EQUATION  H-W", "VARIABLE_STEP        0.75",
          "LENGTHENING_STEP     0", "MIN_SURFAREA         12.566", "MAX_TRIALS           8",
          "HEAD_TOLERANCE       0.005", "SYS_FLOW_TOL         5", "LAT_FLOW_TOL         5",
          f"MINIMUM_STEP         0.5", f"THREADS              {max(1, min(8, os.cpu_count() or 1))}", ""]
    L += ["[RAINGAGES]", ";;Name  Format     Interval  SCF  Source"]
    L += [f"{g:<6}INTENSITY  1:00      1.0  TIMESERIES {g}" for g in rain]
    L += [""]
    # The hillsides above the mesh: each drains to a node on the mesh's edge, which spills onto it.
    L += ["[SUBCATCHMENTS]", ";;Name           Rain Gage  Outlet           Area      %Imperv  Width     %Slope  CurbLen"]
    L += [f"{h['name']:<16} {h['gage']:<10} {h['name'] + '_in':<16} {h['area_ac']:<9.2f} {h['imperv']:<8.1f} "
          f"{h['width_ft']:<9.0f} {h['slope_pct']:<7.1f} 0" for h in hills]
    L += ["", "[SUBAREAS]", ";;Subcatchment   N-Imperv  N-Perv  S-Imperv  S-Perv  PctZero  RouteTo"]
    L += [f"{h['name']:<16} 0.015     0.30    0.05      0.20    25       OUTLET" for h in hills]
    L += ["", "[INFILTRATION]", ";;Subcatchment   Suction  Ksat  IMD"]
    L += [f"{h['name']:<16} {SOIL['suction']:<8g} {SOIL['ksat']:<5g} {SOIL['imd']:g}" for h in hills]
    L += ["", "[JUNCTIONS]", ";;Name                 Elevation  MaxDepth   InitDepth  SurDepth   Aponded"]
    L += [f"{h['name'] + '_in':<22} {h['ground'] - 2:<10.2f} 2          0          0          0" for h in hills]
    L += [""]
    # OpenSWMM needs a node; these mark the gauges and carry no flow.
    L += ["[OUTFALLS]", ";;Name                 Elevation  Type       Stage Data       Gated    Route To"]
    L += [f"{nm:<22} {z:<10.2f} FREE                        NO" for nm, _, _, z in markers]
    L += [""]
    L += ["[TIMESERIES]", ";;Name  Date        Time   Value"]
    for g, r in rain.items():
        L.append(f";; NCEP Stage IV hourly rain at rain gauge {g} (in/hr, EDT)")
        for t, v in r["rows"]:
            d, hm = fmt_dt(t)
            L.append(f"{g}  {d}  {hm[:5]}  {v:.3f}")
    for name, rows in series.items():
        if name in labels:
            L += [";"] + [f";; {c}" for c in labels[name].splitlines()]
        for t, v in rows:
            d, hm = fmt_dt(t)
            L.append(f"{name}  {d}  {hm[:5]}  {v:.4f}")
    L += ["", "[REPORT]", "INPUT      NO", "CONTROLS   NO", "SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL", ""]
    L += ["[MAP]", f"DIMENSIONS {AOI[0]:.0f} {AOI[1]:.0f} {AOI[2]:.0f} {AOI[3]:.0f}", "Units      Feet", ""]
    L += ["[COORDINATES]", ";;Node                 X-Coord            Y-Coord"]
    L += [f"{nm:<22} {x:<18.2f} {y:.2f}" for nm, x, y, _ in markers]
    L += [f"{h['name'] + '_in':<22} {h['node_xy'][0]:<18.2f} {h['node_xy'][1]:.2f}" for h in hills]
    L += ["", "[POLYGONS]", ";;Subcatchment   X-Coord            Y-Coord"]
    for h in hills:
        L += [f"{h['name']:<16} {x:<18.1f} {y:.1f}" for x, y in h["ring"]]
    L += ["", "[SYMBOLS]", ";;Gage                 X-Coord            Y-Coord"]
    L += [f"{g:<22} {r['x']:<18.2f} {r['y']:.2f}" for g, r in rain.items()]
    L += [""]
    L += ["[2D_OPTIONS]", ";;Parameter            Value", "REPORT_2D              YES",
          f"OUTPUT_FILE            {NAME}.2d.h5", "RAINFALL_MODE          NATURAL_NEIGHBOUR", "INFILTRATION           YES",
          "COUPLING_AREA          AUTO", "DRY_DEPTH              0.003", "MAX_TIMESTEP           10",
          "CELL_CLOSURE           VFR", "FACE_RECONSTRUCTION    VFR_FACE", ""]
    L += ["[2D_MESH_FILE]", ";; FILE  <path relative to this .inp, or absolute>", f"FILE  {NAME}.2dm", ""]
    L += ["[2D_INFILTRATION_OPTIONS]", "INFIL_STEP           0:05:00", ""]
    L += ["[2D_INFILTRATION_DEFAULTS]", ";;Tag              Method      Suction  Ksat  IMD",
          f"GROUND             GREEN_AMPT  {SOIL['suction']:<9g}{SOIL['ksat']:<6g}{SOIL['imd']:g}",
          f"PAVED              GREEN_AMPT  {SOIL['suction']:<9g}{PAVED_KSAT:<6g}{SOIL['imd']:g}",
          f"WATER              GREEN_AMPT  {SOIL['suction']:<9g}0     0", ""]
    return "\n".join(L).rstrip() + "\n"


def run(inp: Path) -> float:
    from openswmm.engine import Solver

    t0 = time.time()
    last = t0
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        while True:
            el = s.step()
            if not el or el.total_seconds() <= 0:
                break
            if time.time() - last > 60:
                last = time.time()
                print(f"    {el} simulated, {time.time() - t0:.0f} s", flush=True)
    dt = time.time() - t0
    print(f"  ran {inp.name} in {dt:.0f} s")
    return dt


# ---------------------------------------------------------------- checks against what was measured
FT = 1 / 0.3048006096


def read_results(h5: Path):
    """Cell centres (ft), bed (ft), head per report period (ft), peak head (ft) and the times (hours after SPIN_START... as local strings)."""
    import h5py

    with h5py.File(h5, "r") as f:
        x = f["Mesh2_face_x"][:] * FT
        y = f["Mesh2_face_y"][:] * FT
        z = f["Mesh2_face_z"][:] * FT
        head = f["Mesh2_face_head"][:] * FT
        depth = f["Mesh2_face_depth"][:] * FT
        peak = f["Mesh2_face_max_head"][:] * FT
        pdepth = f["Mesh2_face_max_depth"][:] * FT
    t0 = local(REPORT_START)
    step = timedelta(minutes=int(REPORT_STEP.split(":")[0]) * 60 + int(REPORT_STEP.split(":")[1]))
    when = [(t0 + k * step).strftime("%Y-%m-%d %H:%M") for k in range(head.shape[0])]
    return {"x": x, "y": y, "z": z, "head": head, "depth": depth, "peak": peak, "peak_depth": pdepth, "times": when}


def gauge_cell(res: dict, x: float, y: float, radius: float = 250.0) -> int | None:
    """The river cell that stands for a gauge: the lowest cell within radius (the channel by the gauge).
    None when the gauge is off the mesh (the Hominy gauge is where its inflow comes in)."""
    d = np.hypot(res["x"] - x, res["y"] - y)
    near = np.flatnonzero(d < radius)
    return int(near[np.argmin(res["z"][near])]) if len(near) else None


def checks(h5: Path) -> dict:
    """Modelled water levels against the gauges' records and the surveyed high-water marks."""
    res = read_results(h5)
    g = json.loads((SITE / "usgs_gauges.json").read_text())["sites"]
    tr = to_ft()
    out: dict = {"gauges": {}, "hwms": []}
    for site in ("03451500", "03451000", "0344878100"):
        v = g[site]
        x, y = tr.transform(v["lon"], v["lat"])
        j = gauge_cell(res, x, y)
        if j is None:
            continue
        obs = {t: s + v["datum_ft"] for t, s in v.get("stage_ft", [])}
        rows = [(t, round(float(res["head"][k, j]), 2), round(obs[t], 2) if t in obs else None) for k, t in enumerate(res["times"])]
        pk_obs = max((o for _, _, o in rows if o is not None), default=None)
        pk_obs = max(pk_obs or 0, PEAK_STAGE.get(site, 0) + v["datum_ft"]) if site in PEAK_STAGE else pk_obs
        pk_mod = float(res["peak"][j])
        out["gauges"][site] = {"name": v["name"], "cell": j, "rows": rows, "peak_model_ft": round(pk_mod, 2),
                               "peak_observed_ft": round(pk_obs, 2) if pk_obs else None}
        print(f"  {v['name']}: peak water level {pk_mod:.1f} ft modelled, {pk_obs:.1f} ft measured "
              f"({pk_mod - pk_obs:+.1f} ft)" if pk_obs else f"  {v['name']}: peak {pk_mod:.1f} ft modelled")
    hw = SITE / "stn_hwms.csv"
    if hw.exists():
        from scipy.spatial import cKDTree

        tree = cKDTree(np.column_stack([res["x"], res["y"]]))
        for r in csv.DictReader(io.StringIO(hw.read_text(encoding="utf-8-sig"))):
            try:
                lon, lat = float(r.get("longitude_dd") or r.get("longitude")), float(r.get("latitude_dd") or r.get("latitude"))
                elev = float(r.get("elev_ft") or r.get("elevation_ft"))
            except (TypeError, ValueError):
                continue
            datum = (r.get("verticalDatumName") or r.get("vdatum") or "").upper()
            if datum and "88" not in datum:
                continue
            x, y = tr.transform(lon, lat)
            d, j = tree.query((x, y))
            if d > 150:
                continue
            # The highest modelled water within 50 ft (the mark is on a wall or a tree, the cell may be the street).
            near = tree.query_ball_point((x, y), 50.0) or [j]
            wet = [k for k in near if res["peak_depth"][k] > 0.05]
            mod = max((float(res["peak"][k]) for k in wet), default=None)
            out["hwms"].append({"id": r.get("hwm_id"), "lon": lon, "lat": lat, "observed_ft": elev,
                                "quality": r.get("hwmQualityName") or r.get("hwm_quality_id"),
                                "site": r.get("siteDescription") or r.get("site_no") or "",
                                "model_ft": round(mod, 2) if mod is not None else None,
                                "diff_ft": round(mod - elev, 2) if mod is not None else None})
        dif = np.array([h["diff_ft"] for h in out["hwms"] if h["diff_ft"] is not None])
        dry = sum(1 for h in out["hwms"] if h["diff_ft"] is None)
        if len(dif):
            print(f"  high-water marks: {len(dif)} on the mesh, modelled minus surveyed {np.median(dif):+.1f} ft median, "
                  f"{np.mean(np.abs(dif)):.1f} ft mean error, {int((np.abs(dif) <= 1.5).sum())} within 1.5 ft; {dry} dry in the model")
    (OUT / "validation.json").write_text(json.dumps(out, indent=1))
    return out

# ---------------------------------------------------------------- map layers
def write_fc(path: Path, feats: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))


def point(lon: float, lat: float, **props) -> dict:
    return {"type": "Feature", "properties": props, "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]}}


def write_gis(dest: Path, val: dict | None) -> None:
    """The example's map layers (lon/lat GeoJSON): gauges, places, and the high-water marks with
    the model's error at each."""
    g = json.loads((SITE / "usgs_gauges.json").read_text())["sites"]
    peaks = {"03447687": 67300, "03451000": 60800, "0344878100": 34200, "03451500": 113000}
    feats = []
    for site, (short, role) in GAUGES.items():
        v = g[site]
        label = f"{short}: peak {peaks[site]:,} cfs"
        if site in PEAK_STAGE:
            label += f", {PEAK_STAGE[site]:.1f} ft stage"
        if val and site in val.get("gauges", {}) and val["gauges"][site]["peak_observed_ft"]:
            gv = val["gauges"][site]
            label += f" (model {gv['peak_model_ft'] - gv['peak_observed_ft']:+.1f} ft)"
        feats.append(point(v["lon"], v["lat"], name=label, site=site, role=role))
    write_fc(dest / "usgs_gauges.geojson", feats)
    write_fc(dest / "places.geojson", [point(lon, lat, name=n) for n, (lon, lat) in POIS])
    if val and val.get("hwms"):
        feats = []
        for h in val["hwms"]:
            lab = "dry in model" if h["diff_ft"] is None else f"{h['diff_ft']:+.1f} ft"
            feats.append(point(h["lon"], h["lat"], name=lab, observed_ft=h["observed_ft"], model_ft=h["model_ft"],
                               diff_ft=h["diff_ft"], hwm_id=h["id"], quality=h["quality"]))
        write_fc(dest / "high_water_marks.geojson", feats)
    # The hillside subcatchments' outline is in the model itself; the mesh area's outline helps on the map.

#: The rivers start this far above the 2018 lidar's water surface (ft): roughly where the gauges
#: stood at SPIN_START above their low-water stage. The spin-up hours settle the rest.
INIT_RISE = {"french_broad": 8.0, "swannanoa": 6.0, "hominy": 5.0}


def profile_slope(prof, key: str, end: str) -> float:
    s, lv, _ = prof[key]
    k = s < 4000 if end == "up" else s > s[-1] - 4000
    a = np.polyfit(s[k], lv[k], 1)[0]
    return max(-a, 0.0005)


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if "--package-only" in sys.argv:
        package()
        return 0
    SITE.mkdir(parents=True, exist_ok=True)
    lidar = SITE / "lidar_10ft.tif"
    if FETCH or not (SITE / "nhd.json").exists():
        fetch_nhd(SITE / "nhd.json")
    nhd = json.loads((SITE / "nhd.json").read_text())
    if FETCH or not lidar.exists():
        full = Path("/tmp/asheville_lidar_full_10ft.tif")
        fetch_lidar(full)
        trim_lidar(full, lidar, nhd)
    if FETCH or not (SITE / "hills_3dep_100ft.tif").exists():
        fetch_hills(SITE / "hills_3dep_100ft.tif")
    if FETCH or not (SITE / "usgs_gauges.json").exists():
        fetch_gauges(SITE / "usgs_gauges.json")
    if FETCH or not (SITE / "stage4_rain.json").exists():
        fetch_rain(SITE / "stage4_rain.json")
    if FETCH or not (SITE / "nlcd_2021_land_cover.tif").exists():
        fetch_nlcd(SITE / "nlcd_2021_land_cover.tif")

    z, T, wl, hand, masks, lines, prof = load_terrain(lidar, nhd)
    if FETCH or not (SITE / "buildings.geojson").exists():
        fetch_buildings(SITE / "buildings.geojson", masks, T)
    verts, tris = build_mesh(z, T, hand, masks)
    n, tag, part = cell_attributes(verts, tris, T, masks)
    edges = boundary_edges(tris)
    pts = ports(verts, edges, lines)
    print("  ports:", {p: len(v) for p, v in pts.items()})
    want = {"fb_in", "fb_out", "swan_in", "hominy_in"}
    if set(pts) != want:
        raise SystemExit(f"expected ports {sorted(want)}, got {sorted(pts)}")

    g = json.loads((SITE / "usgs_gauges.json").read_text())
    flows = boundary_flows(g)
    slopes = {"fb_in": profile_slope(prof, "french_broad", "up"), "fb_out": profile_slope(prof, "french_broad", "down"),
              "swan_in": profile_slope(prof, "swannanoa", "up"), "hominy_in": max(profile_slope(prof, "hominy", "up"), 0.002)}
    print("  boundary slopes:", {k: round(v, 5) for k, v in slopes.items()})
    labels = {
        "FB_IN1": f"French Broad in at the south side: USGS 03447687 near Fletcher, {FB_LAG_H} h later, x {DA_BENT_CREEK:g}/{DA_FLETCHER:g}"
                  " (drainage area at Bent Creek / at Fletcher). Shared over bands of edges by bed level as at normal depth;"
                  " cfs per metre of edge, negative into the mesh.",
        "SWAN_IN1": f"Swannanoa in at the east side: USGS 03451000 at Biltmore, {SWAN_LEAD_H} h earlier"
                    " (the gap at the peak filled with USGS's published 60,800 cfs at 15:00 EDT). Bands as above.",
        "HOMINY_IN1": "Hominy Creek in at its gauge: USGS 0344878100 near West Asheville (2-hourly before its"
                      " 34,200 cfs peak at 12:00 EDT, then falling exponentially to the 22:00 reading). Bands as above.",
    }
    bcs: dict[tuple[int, int], str] = {}
    series: dict[str, list] = {}
    for port in ("fb_in", "swan_in", "hominy_in"):
        b, s = inflow_series(port, pts[port], flows[port], slopes[port])
        bcs.update(b)
        series.update(s)
    for ti, k, _, _ in pts["fb_out"]:
        bcs[(ti, k)] = f"NORMAL_FLOW {slopes['fb_out']:.5f}"
    cx, cy, zc, area = cell_geometry(verts, tris)
    hgl = np.full(len(tris), np.nan)
    for key in RIVERS:
        sel = part[key]
        hgl[sel] = sample_grid(wl, T, cx[sel], cy[sel]) + INIT_RISE[key]
    from shapely.ops import unary_union

    dom_geom = unary_union(_polys(masks["domain"], T, 50_000.0))
    bverts = {int(v) for _, _, a, b in edges for v in (a, b)}
    hills = hillsides(dom_geom, lines, verts, bverts)
    write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, tag, edges, bcs, hgl, hills)
    rain = rain_series()
    tr = to_ft()
    markers = []
    for site, nm in (("03451500", "Gauge_FB_Asheville"), ("03451000", "Gauge_Swannanoa_Biltmore"),
                     ("0344878100", "Gauge_Hominy")):
        x, y = tr.transform(g["sites"][site]["lon"], g["sites"][site]["lat"])
        markers.append((nm, x, y, g["sites"][site]["datum_ft"]))
    wx, wy = tr.transform(*WENDYS)
    markers.append(("Wendys_Biltmore_Ave", wx, wy, float(sample_grid(z, T, np.array([wx]), np.array([wy]))[0])))
    (OUT / f"{NAME}.inp").write_text(inp_text(series, labels, rain, markers, hills))
    import pyproj

    (OUT / "saturday-swmm-project.json").write_text(json.dumps({
        "crs": CRS, "crs_proj4": pyproj.CRS(CRS).to_proj4(), "crs_source": "user"}, indent=2) + "\n")
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles; written {NAME}.inp")
    if RUN:
        run(OUT / f"{NAME}.inp")
        if PACKAGE:
            package()
    return 0


def trim_lidar(full: Path, dest: Path, nhd: dict) -> None:
    """Keep the lidar only where the mesh could reach: within 400 ft of ground less than
    HAND_FT + 15 ft above the rivers (nodata elsewhere), so the cached file stays small."""
    from scipy.ndimage import distance_transform_edt

    z, T = read_tif(full)
    write_tif(dest, z, T)
    _, _, _, hand, masks, _, _ = load_terrain(dest, nhd)
    near = distance_transform_edt(~((hand < HAND_FT + 15) & np.isfinite(hand))) * DEM_RES_FT < 400
    write_tif(dest, np.where(near, z, np.nan), T)
    print(f"  lidar kept: {near.mean() * 100:.0f}% of the grid, {dest.stat().st_size / 1e6:.1f} MB")


def package() -> None:
    """Package the finished run for the browser viewer, via scripts/build_viewer_2d_example.py."""
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as td:
        t = Path(td)
        for ext in (".inp", ".2dm", ".rpt", ".out", ".2d.h5"):
            shutil.copy(OUT / f"{NAME}{ext}", t / f"{NAME}{ext}")
        shutil.copy(OUT / "saturday-swmm-project.json", t / "saturday-swmm-project.json")
        subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(t), str(VIEWER), "asheville-helene"], check=True)
    val = checks(OUT / f"{NAME}.2d.h5")
    for dest in (OUT / "gis", VIEWER / "gis"):
        write_gis(dest, val)
    (OUT / "ATTRIBUTION.md").write_text(ATTRIBUTION)
    shutil.copy(OUT / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")


ATTRIBUTION = """# Hurricane Helene in Asheville: sources

Everything in this example is built by `scripts/build_asheville_helene_example.py` from public data.
The model is a demonstration, not a flood study.

- **Ground**: USGS 3D Elevation Program lidar (NC Phase 5, 2018), 1 m tiles averaged to 10 ft, with
  the river beds carved below the lidar's water surface. Hillsides: 3DEP 1/3 arc-second DEM. Public domain.
- **Rivers and creeks**: USGS National Hydrography Dataset (NHD) flowlines and areas. Public domain.
- **River flows and stages**: USGS National Water Information System, gauges 03447687 (French Broad
  near Fletcher), 03451000 (Swannanoa at Biltmore), 0344878100 (Hominy Creek near West Asheville) and
  03451500 (French Broad at Asheville). Provisional data, subject to revision. Public domain.
- **Rain**: NOAA/NCEP Stage IV radar and gauge analysis, hourly, through the Iowa Environmental Mesonet
  (IEMRE). Public domain.
- **Land cover and roughness**: USGS/MRLC National Land Cover Database 2021. Public domain.
- **Buildings, addresses and aerial photos**: Buncombe County GIS open data (building footprints,
  address points, 2024 and post-Helene 2024 imagery), used under the county's open data terms.
- **Flood zones** (map layer): FEMA National Flood Hazard Layer. Public domain.

There is no storm-sewer network in this model: Asheville's stormwater GIS was not publicly reachable
when it was built, and the example does not invent one.
"""


if __name__ == "__main__":
    raise SystemExit(main())
