"""Build the Philadelphia rivers example: the Delaware and the Schuylkill across the whole city.

    python scripts/build_philly_rivers_example.py             # build from cached data and run
    python scripts/build_philly_rivers_example.py --fetch     # download the terrain, tide and flows again
    python scripts/build_philly_rivers_example.py --no-run    # write the model, skip the run
    python scripts/build_philly_rivers_example.py --package   # run, then package it for the browser

A showcase, kept as light as a 2D model can be: no sewers, no rain, one run. Only the rivers are
meshed, with a strip of bank, so the map shows the water moving through all of Philadelphia on
one spring tide: the flood pushing up the Delaware and the tidal Schuylkill, high water, then
the ebb, with the Schuylkill above the Fairmount Dam running down to the dam as a level pool.

* Reach: the Delaware from Tinicum (below the airport) to Torresdale, past the city line at
  Poquessing Creek, about 25 miles; the Schuylkill from its mouth up to Manayunk, about 14 miles,
  split at the Fairmount Dam into the tidal river below and the dam's pool above.
* Terrain and river bed: the USGS CoNED New Jersey / Delaware topobathymetric model (2015,
  NAVD88), which merges 3DEP lidar with the USACE and NOAA soundings of the Delaware's shipping
  channel. Averaged to 20 ft in EPSG:2272 (Pennsylvania South, US ft) and kept only within
  KEEP_FT of the rivers. CoNED flattens the whole Schuylkill at 0 ft NAVD88 with no soundings, so
  its bed is assumed: 1 ft deeper for every SCH_BED_SLOPE ft from the bank, down to
  SCH_MAX_DEPTH below the dam and POOL_MAX_DEPTH above it.
* Tide: NOAA CO-OPS 8545240, Philadelphia (Pier 12 North), 6-minute water levels in NAVD88 ft,
  on 24 April 2024 (a spring tide, the day after the full moon), with Marcus Hook (8540433)
  downstream and Burlington (8539094) upstream. Interpolated along the river, they set the
  starting levels and, through continuity, the flows at both ends of the Delaware.
* Delaware flow: USGS 01467200, Delaware River at Penn's Landing, the index-velocity gauge that
  measures the tidal discharge itself (about 200,000 cfs each way at full flood and ebb). The
  flows at Torresdale and Tinicum are that discharge plus or minus what the river between the
  gauge and each end takes to follow the tide there.
* Schuylkill flow: USGS 01474500, Schuylkill River at Philadelphia (Fairmount Dam), that day's
  mean, entering at Manayunk, leaving the pool over the dam and entering the tidal river below it.
  The pool starts at POOL_LEVEL (an assumed normal pool; the dam itself is the gap in the mesh).
* Mesh: HydroCouple MeshKit, over the rivers and BANK_FT of bank, with the water's edge as a
  break line and cells graded from NEAR_FT at the banks to MAX_FT mid-river (the Schuylkill, only
  300 to 600 ft wide, stays at SCH_NEAR_FT).

Uses ``hydrocouple.meshkit`` (imported as ``meshkit``), pinned in backend/requirements.txt.
The USGS flows are cached in site-data; ``--fetch`` needs waterservices.usgs.gov.

Other scripts can reuse the pieces: ``load_rivers()`` returns the terrain with the assumed
Schuylkill bed and the masks of each reach, from the cached raster, and ``--share DIR`` writes
that terrain, the reaches and the boundary series as files.

Outputs: ``examples/Philadelphia_Rivers``; with ``--package``, the browser copy in
``frontend/public/examples/philly-rivers`` (via ``scripts/build_viewer_2d_example.py``).
"""

from __future__ import annotations

import json
import math
import shutil
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "examples" / "Philadelphia_Rivers"
NAME = "Philadelphia_Rivers"
VIEWER = REPO / "frontend" / "public" / "examples" / "philly-rivers"
DEM = OUT / "site-data" / "coned_topobathy_20ft.tif"
FETCH = "--fetch" in sys.argv
RUN = "--no-run" not in sys.argv
PACKAGE = "--package" in sys.argv
#: ``--share DIR``: also write the river terrain, reaches and boundary series for other models.
SHARE = Path(sys.argv[sys.argv.index("--share") + 1]) if "--share" in sys.argv else None

CRS = "EPSG:2272"
#: The mesh area, EPSG:2272 ft: Tinicum, past the airport (the Delaware leaves through the west side)
#: to Torresdale (it enters through the north and east sides), and Manayunk.
AOI = (2660000.0, 197000.0, 2756000.0, 286000.0)
DEM_RES_FT = 20.0
#: The cached raster keeps only the ground within this distance of the rivers.
KEEP_FT = 1500.0
#: The mesh covers the rivers and this much of their banks.
BANK_FT = 60.0
#: MeshKit sizing (ft): cells NEAR_FT at the Delaware's edge growing to MAX_FT mid-river, and
#: SCH_NEAR_FT across the Schuylkill; the mesh surface stays within TERRAIN_TOL_FT of the
#: terrain at the banks (more where cells are bigger); outlines simplified to SIMPLIFY_FT.
NEAR_FT = 100.0
SCH_NEAR_FT = 75.0
MAX_FT = 500.0
GRADATION = 0.5
TERRAIN_TOL_FT = 6.0
SIMPLIFY_FT = 40.0
#: Channels narrower than about twice this are left out (pier slips, creeks, the canal).
MIN_HALF_WIDTH_FT = 60.0
#: The Delaware: water at least 2 x DELAWARE_CORE_FT wide, and DELAWARE_REACH_FT around it.
DELAWARE_CORE_FT = 400.0
DELAWARE_REACH_FT = 600.0
CONED = (
    "/vsicurl/https://noaa-nos-coastal-lidar-pds.s3.amazonaws.com/dem/"
    "NewJersey_Delaware_Coned_Topobathy_DEM_2015_5040/NewJersey_Delaware_Coned_Topobathy_DEM_2015_EPSG-26918.vrt"
)
#: The Schuylkill's hydro-flattened surface in CoNED (ft NAVD88), and its assumed bed.
SCH_FLAT = 0.0
SCH_BED_SLOPE = 3.0
SCH_MAX_DEPTH = 16.0
POOL_MAX_DEPTH = 6.0
#: The Fairmount Dam's pool (ft NAVD88): assumed, from the 01474500 gauge's datum (5.74 ft) and
#: its usual stage. The flattened bed is 0 ft, so the pool is 12 to 18 ft deep.
POOL_LEVEL = 12.0
#: Cuts across the Schuylkill, as (a point on one bank, a point on the other, the upstream unit
#: vector). The Fairmount Dam: 150 ft below the 01474500 gauge (right bank, 39.9678 N 75.1889 W);
#: the mesh leaves a DAM_GAP_FT gap there. Manayunk: the pool's upstream end, where CoNED's
#: Schuylkill surface still fills the river.
DAM = ((2686225.0, 241196.0), (2687036.0, 242457.0), (-0.841, 0.541))
DAM_GAP_FT = 60.0
MANAYUNK = ((2673256.0, 262832.0), (2673780.0, 263438.0), (-0.757, 0.654))
#: Points in each reach, to pick it out of the water mask.
SCH_SEED = (2688900.0, 239000.0)
POOL_SEED = (2684500.0, 244000.0)
#: The Penn's Landing gauge's northing: the Delaware north of it fills from the north end.
GAUGE_Y = 229380.0

NOAA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
TIDE_STATION = "8545240"
#: The tide along the Delaware: (station, name, datum asked of NOAA, that datum's height in ft
#: NAVD88, (lon, lat)). Burlington has no NAVD88 tie; its mean sea level is put at MSL_NAVD_BUR,
#: a little above Philadelphia's (0.39 ft) as the river rises upstream. Only the levels' rise and
#: fall drive the flows; the datum sets the starting level at Torresdale.
MSL_NAVD_BUR = 0.5
TIDE_GAUGES = (
    ("8540433", "Marcus Hook, PA", "NAVD", 0.0, (-75.4095, 39.8118)),
    ("8545240", "Philadelphia, PA", "NAVD", 0.0, (-75.1420, 39.9331)),
    ("8539094", "Burlington, Delaware River, NJ", "MSL", MSL_NAVD_BUR, (-74.8697, 40.0817)),
)
USGS_IV = "https://waterservices.usgs.gov/nwis/iv/"
USGS_DV = "https://waterservices.usgs.gov/nwis/dv/"
DELAWARE = "01467200"
SCHUYLKILL = "01474500"
#: The run, in local standard time (EST), as the tide gauge reports: from low-water slack at
#: Penn's Landing, through the flood and high water, into the ebb. All of it is reported (the
#: viewer counts its frames from START).
START = "2024-04-24 09:30"
REPORT_START = START
END = "2024-04-24 16:30"
REPORT_STEP = "00:10:00"
#: Inflow is shared across an opening by conveyance, depth^(5/3) below the water level, in
#: FLOW_BANDS bands (one time series each); edges shallower than MIN_INFLOW_DEPTH take none,
#: so no flow is forced through the shallows.
MEAN_LEVEL = 1.0
MIN_INFLOW_DEPTH = 6.0
FLOW_BANDS = 6
H = {"User-Agent": "Saturday-SWMM example builder (https://saturday-swmm.com)"}


# ---------------------------------------------------------------- downloads
def get(url: str, params: dict) -> bytes:
    full = url + "?" + urllib.parse.urlencode(params)
    for k in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(full, headers=H), timeout=120) as r:
                return r.read()
        except Exception as e:
            if k == 5:
                raise
            print(f"  retry ({e})")
            time.sleep(5 + 5 * k)
    raise RuntimeError


def fetch_tide(dest: Path, station: str, name: str, datum: str) -> None:
    day = START[:10].replace("-", "")
    d = json.loads(get(NOAA, {
        "station": station, "product": "water_level", "begin_date": day, "end_date": day,
        "datum": datum, "units": "english", "time_zone": "lst", "format": "json", "application": "Saturday-SWMM",
    }))
    rows = [(r["t"], float(r["v"])) for r in d["data"] if r.get("v") not in (None, "")]
    dest.write_text(json.dumps({"station": station, "name": name, "datum": "NAVD88" if datum == "NAVD" else datum,
                                "units": "ft", "time_zone": "LST", "rows": rows}))
    print(f"  tide {station}: {len(rows)} readings, {min(v for _, v in rows):.2f} to {max(v for _, v in rows):.2f} ft {datum}")


def tide_file(station: str) -> Path:
    return OUT / "site-data" / f"noaa_{station}_tide.json"


def river_chainage(masks: dict, T, start: tuple[float, float], cell_ft: float = 100.0):
    """Distance along the water (ft) from ``start``, on a grid of cell_ft cells, as
    (grid, its transform); NaN off the water."""
    from rasterio import Affine
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import dijkstra

    k = int(round(cell_ft / DEM_RES_FT))
    m = masks["river"]
    h, w = m.shape[0] // k, m.shape[1] // k
    g = m[:h * k, :w * k].reshape(h, k, w, k).any(axis=(1, 3))
    ids = -np.ones(g.shape, dtype=np.int64)
    ids[g] = np.arange(int(g.sum()))
    rows, cols, wts = [], [], []
    for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
        a = ids[max(0, -dr):h - max(0, dr), max(0, -dc):w - max(0, dc)]
        b = ids[max(0, dr):h - max(0, -dr) or None, max(0, dc):w - max(0, -dc) or None]
        ok = (a >= 0) & (b >= 0)
        rows.append(a[ok])
        cols.append(b[ok])
        wts.append(np.full(int(ok.sum()), cell_ft * math.hypot(dr, dc)))
    n = int(g.sum())
    graph = coo_matrix((np.concatenate(wts), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n)).tocsr()
    Tc = T * Affine.scale(k)
    r0, c0 = int((start[1] - Tc.f) / Tc.e), int((start[0] - Tc.c) / Tc.a)
    rr, cc = np.nonzero(g)
    j = int(np.argmin((rr - r0) ** 2 + (cc - c0) ** 2))
    d = dijkstra(graph, directed=False, indices=int(ids[rr[j], cc[j]]))
    out = np.full(g.shape, np.nan)
    out[g] = d
    return out, Tc


def fetch_flows(dest: Path) -> None:
    """The Delaware's tidal discharge at Penn's Landing (5-minute, converted to EST) and the
    Schuylkill's daily mean at the Fairmount Dam, for the whole day."""
    day = START[:10]
    d = json.loads(get(USGS_IV, {"format": "json", "sites": DELAWARE, "parameterCd": "00060",
                                 "startDT": f"{day}T00:00-05:00", "endDT": f"{day}T23:59-05:00"}))
    vals = d["value"]["timeSeries"][0]["values"][0]["value"]
    rows = []
    for v in vals:
        t = datetime.fromisoformat(v["dateTime"])
        est = (t - t.utcoffset() - timedelta(hours=5)).replace(tzinfo=None)
        if est.minute % 15 == 0:
            rows.append((est.strftime("%Y-%m-%d %H:%M"), float(v["value"])))
    dv = get(USGS_DV, {"format": "rdb", "sites": SCHUYLKILL, "parameterCd": "00060", "startDT": day, "endDT": day}).decode()
    sch = next(float(ln.split("\t")[3]) for ln in dv.splitlines() if ln.startswith("USGS\t"))
    dest.write_text(json.dumps({
        "delaware": {"site": DELAWARE, "name": "Delaware River at Penn's Landing, Philadelphia, PA", "units": "cfs",
                     "time_zone": "EST", "positive": "downstream (ebb)", "rows": rows},
        "schuylkill": {"site": SCHUYLKILL, "name": "Schuylkill River at Philadelphia, PA", "units": "cfs",
                       "date": day, "daily_mean": sch},
    }, indent=1))
    print(f"  Delaware: {len(rows)} readings, {min(v for _, v in rows):,.0f} to {max(v for _, v in rows):,.0f} cfs; Schuylkill {sch:,.0f} cfs")


def fetch_terrain(path: Path) -> None:
    """CoNED over the mesh area at DEM_RES_FT, kept within KEEP_FT of the water (nodata beyond)."""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject, transform_bounds
    from scipy.ndimage import distance_transform_edt, label

    x0, y0, x1, y1 = AOI
    x0, y0, x1, y1 = x0 - 400, y0 - 400, x1 + 400, y1 + 400
    w, h = math.ceil((x1 - x0) / DEM_RES_FT), math.ceil((y1 - y0) / DEM_RES_FT)
    T = from_origin(x0, y1, DEM_RES_FT, DEM_RES_FT)
    dst = np.full((h, w), np.nan, dtype="float32")
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(CONED) as s:
        b = transform_bounds(CRS, s.crs, x0 - 200, y0 - 200, x1 + 200, y1 + 200)
        win = s.window(*b).round_offsets().round_lengths()
        k = 4  # 1 m -> 4 m on read (CoNED's overviews), then averaged to 20 ft
        a = s.read(1, window=win, masked=True, out_shape=(int(win.height // k), int(win.width // k)),
                   resampling=Resampling.average).filled(np.nan).astype("float32")
        st = s.window_transform(win) * rasterio.Affine.scale(win.width / a.shape[1], win.height / a.shape[0])
        reproject(a, dst, src_transform=st, src_crs=s.crs, src_nodata=np.nan,
                  dst_transform=T, dst_crs=CRS, dst_nodata=np.nan, resampling=Resampling.average)
    if not np.isfinite(dst).all():
        raise SystemExit(f"terrain has {int((~np.isfinite(dst)).sum())} empty cells")
    ft = np.round(dst / 0.3048 * 10) / 10
    lab, _ = label(ft < SCH_FLAT + 0.05)
    sizes = np.bincount(lab.ravel())
    sizes[0] = 0
    water = lab == sizes.argmax()
    keep = distance_transform_edt(~water) * DEM_RES_FT <= KEEP_FT
    ft = np.where(keep, ft, -9999.0)
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="GTiff", width=w, height=h, count=1, dtype="float32", crs=CRS, transform=T,
                       nodata=-9999, compress="deflate", predictor=3, tiled=True, zlevel=9) as d:
        d.write(ft.astype("float32"), 1)


# ---------------------------------------------------------------- terrain and mesh
def _px(T, x: float, y: float) -> tuple[int, int]:
    return int((y - T.f) / T.e), int((x - T.c) / T.a)


def _opening(mask: np.ndarray, r_ft: float) -> np.ndarray:
    """Morphological opening by a disc of radius r_ft, via distance transforms."""
    from scipy.ndimage import distance_transform_edt

    core = distance_transform_edt(mask) * DEM_RES_FT > r_ft
    return mask & (distance_transform_edt(~core) * DEM_RES_FT <= r_ft)


def _cut_polygons():
    """The Fairmount Dam's gap and everything above the Manayunk cut, as shapely polygons."""
    from shapely.geometry import Polygon

    def band(cut, depth: float):
        (ax, ay), (bx, by), (ux, uy) = cut
        return Polygon([(ax, ay), (bx, by), (bx + ux * depth, by + uy * depth), (ax + ux * depth, ay + uy * depth)])

    return band(DAM, DAM_GAP_FT), band(MANAYUNK, 20_000.0)


def load_rivers(dem: Path = DEM):
    """The terrain with the Schuylkill's assumed bed, and the reaches.

    Returns (z, transform, masks) with masks a dict of boolean grids: ``delaware``,
    ``schuylkill`` (tidal, below the Fairmount Dam), ``pool`` (the dam's pool up to Manayunk)
    and ``river`` (all three). Ground beyond KEEP_FT of the rivers is NaN.
    """
    import rasterio
    import rasterio.features
    from scipy.ndimage import distance_transform_edt, label

    with rasterio.open(dem) as s:
        z = s.read(1).astype("float64")
        T = s.transform
    z[z <= -9998] = np.nan
    # The water: ground at or below CoNED's flattened level, one connected body, without the
    # channels too narrow to mesh.
    low = np.nan_to_num(z, nan=99.0) < SCH_FLAT + 0.05
    lab, _ = label(low)
    sizes = np.bincount(lab.ravel())
    sizes[0] = 0
    water = _opening(lab == sizes.argmax(), MIN_HALF_WIDTH_FT)
    # The Delaware: its wide water, and what lies close to it (the mouths of creeks and basins).
    core = _opening(water, DELAWARE_CORE_FT)
    lab, _ = label(core)
    sizes = np.bincount(lab.ravel())
    sizes[0] = 0
    delaware = water & (distance_transform_edt(lab != sizes.argmax()) * DEM_RES_FT <= DELAWARE_REACH_FT)
    # The Schuylkill: the rest of the water connected to it, cut at the dam and at Manayunk.
    gap, above = _cut_polygons()
    cut = rasterio.features.geometry_mask([gap, above], z.shape, T, invert=True)
    lab, _ = label(water & ~delaware & ~cut)

    def reach(seed) -> np.ndarray:
        # The labelled water nearest the seed point (within 500 ft).
        r, c = _px(T, *seed)
        k = int(500 / DEM_RES_FT)
        win = lab[r - k:r + k + 1, c - k:c + k + 1]
        rr, cc = np.nonzero(win)
        if not len(rr):
            raise SystemExit(f"no Schuylkill water near {seed}")
        j = int(np.argmin((rr - k) ** 2 + (cc - k) ** 2))
        return lab == win[rr[j], cc[j]]

    schuylkill = reach(SCH_SEED)
    pool = reach(POOL_SEED)
    if not schuylkill.any() or not pool.any() or (schuylkill & pool).any():
        raise SystemExit("could not separate the Schuylkill below and above the Fairmount Dam")
    river = delaware | schuylkill | pool
    # The assumed Schuylkill bed: deeper away from the bank. Below the dam, the whole tidal
    # river, so the bed runs on without a sill where CoNED's own soundings begin.
    dist = distance_transform_edt(river | cut) * DEM_RES_FT
    z = np.where(schuylkill, np.fmin(z, SCH_FLAT - np.minimum(SCH_MAX_DEPTH, dist / SCH_BED_SLOPE)), z)
    z = np.where(pool, np.fmin(z, SCH_FLAT - np.minimum(POOL_MAX_DEPTH, dist / SCH_BED_SLOPE)), z)
    return z, T, {"delaware": delaware, "schuylkill": schuylkill, "pool": pool, "river": river}


def sample_grid(z: np.ndarray, T, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    """Bilinear sample of a north-up grid at points."""
    c = (xs - T.c) / T.a - 0.5
    r = (ys - T.f) / T.e - 0.5
    c0 = np.clip(np.floor(c).astype(int), 0, z.shape[1] - 2)
    r0 = np.clip(np.floor(r).astype(int), 0, z.shape[0] - 2)
    fc = np.clip(c - c0, 0, 1)
    fr = np.clip(r - r0, 0, 1)
    return (
        z[r0, c0] * (1 - fc) * (1 - fr) + z[r0, c0 + 1] * fc * (1 - fr)
        + z[r0 + 1, c0] * (1 - fc) * fr + z[r0 + 1, c0 + 1] * fc * fr
    )


def build_mesh(z: np.ndarray, T, masks: dict):
    """A MeshKit mesh of the rivers and their banks.

    The domain is every point within BANK_FT of a river, cut to the mesh area, with the
    Fairmount Dam's gap and the river above Manayunk taken out. The water's edge is a break
    line, so cells line up with the bulkheads and banks; sizes grade from NEAR_FT there out to
    MAX_FT mid-Delaware (the Schuylkill stays at SCH_NEAR_FT), and the terrain raster refines
    wherever the bed departs from the mesh by more than TERRAIN_TOL_FT.
    """
    import meshkit
    import rasterio.features
    from scipy.ndimage import binary_closing, binary_opening, distance_transform_edt
    from shapely.geometry import LineString, box, shape
    from shapely.ops import unary_union

    river = masks["river"]
    x0, y0, x1, y1 = AOI
    area_box = box(x0, y0, x1, y1)
    gap, above = _cut_polygons()
    cuts = unary_union([gap, above])
    inner = box(x0 + 2 * NEAR_FT, y0 + 2 * NEAR_FT, x1 - 2 * NEAR_FT, y1 - 2 * NEAR_FT).difference(cuts.buffer(2 * NEAR_FT))
    near = distance_transform_edt(~river) * DEM_RES_FT <= BANK_FT

    def polys(mask: np.ndarray, min_area: float):
        out = [shape(g) for g, v in rasterio.features.shapes(mask.astype("uint8"), mask=mask, transform=T) if v == 1]
        return [p for p in out if p.area >= min_area]

    # Simplify first, then cut: the cut edges stay exactly on the mesh area's sides and the dam.
    domain = unary_union(polys(near, 500_000.0)).simplify(2 * SIMPLIFY_FT, preserve_topology=True)
    domain = domain.intersection(area_box).difference(cuts)
    domain = [g for g in getattr(domain, "geoms", [domain]) if g.area > 500_000.0]
    # Break lines must stay inside the domain: clip them a little inside its outline.
    inner = inner.intersection(unary_union(domain).buffer(-SIMPLIFY_FT))
    # The water's edge, smoothed over about 100 ft so pier slips and notches in the bulkheads
    # don't call for sliver cells: they still get cells, just not their own break lines.
    k = np.ones((5, 5), dtype=bool)
    smooth = binary_opening(binary_closing(river, k), k)
    banks = []
    for p in polys(smooth, 50_000.0):
        cut = LineString(p.exterior.simplify(SIMPLIFY_FT).coords).intersection(inner)
        for g in getattr(cut, "geoms", [cut]):
            if isinstance(g, LineString) and g.length > 4 * NEAR_FT:
                banks.append(g)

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
            add(h.coords, "hole", True)
    for g in banks:
        add(g.coords, "line", False)
    # The Schuylkill's band, kept fine: it is only 300 to 600 ft wide.
    sch = masks["schuylkill"] | masks["pool"]
    sch_area = unary_union(polys(distance_transform_edt(~sch) * DEM_RES_FT <= BANK_FT + NEAR_FT, 100_000.0))
    sch_area = sch_area.simplify(2 * SIMPLIFY_FT, preserve_topology=True)
    regions = [{"ring": [list(c) for c in g.exterior.coords[:-1]], "size": SCH_NEAR_FT}
               for g in getattr(sch_area, "geoms", [sch_area])]
    # The raster: MeshKit wants node samples with rows increasing in +Y; no holes in it.
    zf = np.where(np.isfinite(z), z, 200.0)
    raster = {"heights": np.ascontiguousarray(zf[::-1].astype("float64")),
              "origin": [T.c + T.a / 2, T.f + T.e * (z.shape[0] - 0.5)], "spacing": [T.a, -T.e]}
    request = {
        "points": np.asarray(points, dtype="float64"),
        "paths": paths,
        "options": {"maximum_size": MAX_FT, "minimum_target": SCH_NEAR_FT * 0.75, "minimum_angle_degrees": 28,
                    "terrain_tolerance": TERRAIN_TOL_FT, "smoothing_passes": 2, "strict_sizing": False,
                    # Looser on the terrain where cells are big: mid-river, not at the banks.
                    "terrain_policy": {"mode": "target_size", "reference_size": NEAR_FT, "maximum_tolerance": 4 * TERRAIN_TOL_FT},
                    "coarsen_passes": 3},
        "metadata": {"horizontal_metres_per_unit": 0.3048, "vertical_metres_per_unit": 0.3048, "crs": CRS,
                     "description": "Philadelphia rivers (Saturday-SWMM example)"},
        "size_field": {"near_size": NEAR_FT, "gradation": GRADATION, "max_size": MAX_FT, "regions": regions},
    }
    t0 = time.time()
    res = meshkit.run(request, raster=raster, provider_identity="USGS CoNED NJ/DE topobathy 2015, 20 ft")
    rep = res.report
    if rep.get("status") not in ("ok", "complete", "success") and not rep.get("complete"):
        raise SystemExit(f"MeshKit: {rep.get('status')} {rep.get('code')} {rep.get('message')}")
    verts = np.array(res.vertices, copy=True)
    cells = np.array(res.cells, copy=True)
    tris = cells[np.array(res.cell_types) == 3][:, :3].astype(np.int64)
    if len(tris) != len(cells):
        raise SystemExit("MeshKit returned quadrilaterals; this example asks for triangles only")
    print(f"  MeshKit {meshkit.__version__}: {rep.get('status')} in {time.time() - t0:.0f} s, "
          f"{len(domain)} areas, {len(banks)} bank lines")
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    part = {k: sample_grid(m.astype("float64"), T, cx, cy) > 0.5 for k, m in masks.items()}
    # Manning's n: the river bed, then bulkheads, piers and banks.
    n = np.where(part["river"], 0.025, 0.035)
    return verts, tris, n, part


def boundary_edges(tris: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Exterior edges as (triangle, OpenSWMM local edge, va, vb); edge k is opposite vertex k."""
    occ: dict[tuple[int, int], list[tuple[int, int, int, int]]] = {}
    for ti, (a, b, c) in enumerate(tris):
        for k, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, k, int(p), int(q)))
    return sorted(v[0] for v in occ.values() if len(v) == 1)


def _on_line(p, a, b, tol: float = 1.0) -> bool:
    """Whether point p lies on segment ab, within tol."""
    p, a, b = (np.asarray(v, dtype="float64") for v in (p, a, b))
    ab = b - a
    t = float(np.clip(np.dot(p - a, ab) / np.dot(ab, ab), 0, 1))
    return float(np.linalg.norm(p - (a + t * ab))) < tol


def river_ports(verts, edges, part) -> dict[str, list[tuple[int, int, float]]]:
    """The mesh's open edges, by port: the Delaware's ends on the mesh area's sides (north of
    the gauge in, south of it out), the dam's two faces and the Manayunk cut.
    Returns {port: [(tri, edge, length_ft)]}."""
    x0, y0, x1, y1 = AOI
    (da, db, (ux, uy)) = DAM
    dam_up = ((da[0] + ux * DAM_GAP_FT, da[1] + uy * DAM_GAP_FT), (db[0] + ux * DAM_GAP_FT, db[1] + uy * DAM_GAP_FT))
    out: dict[str, list[tuple[int, int, float]]] = {}
    for ti, k, a, b in edges:
        if not part["river"][ti]:
            continue
        pa, pb = verts[a, :2], verts[b, :2]
        mid = (pa + pb) / 2
        port = None
        if part["delaware"][ti] and (
            all(abs(p[0] - x0) < 0.5 or abs(p[0] - x1) < 0.5 for p in (pa, pb))
            or all(abs(p[1] - y0) < 0.5 or abs(p[1] - y1) < 0.5 for p in (pa, pb))
        ):
            port = "delaware_in" if mid[1] > GAUGE_Y else "delaware_out"
        elif _on_line(pa, *DAM[:2]) and _on_line(pb, *DAM[:2]):
            port = "schuylkill_in"
        elif _on_line(pa, *dam_up) and _on_line(pb, *dam_up):
            port = "pool_out"
        elif _on_line(pa, *MANAYUNK[:2]) and _on_line(pb, *MANAYUNK[:2]):
            port = "pool_in"
        if port:
            out.setdefault(port, []).append((ti, k, float(np.linalg.norm(pb - pa))))
    return out


def write_2dm(path: Path, verts, tris, n, edges, bcs: dict[tuple[int, int], str], hgl: np.ndarray) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n")
        f.write(";; Generated by scripts/build_philly_rivers_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {nn:.3f}\n" for (a, b, c), nn in zip(tris, n))
        # The rivers start at the tide's level and the pool at its own, not dry.
        zc = verts[tris, 2].mean(axis=1)
        f.write("\n[2D_INITIAL_HGL]\n;; TRI    WATER_SURFACE_ELEVATION (ft)\n")
        f.writelines(f"{i} {hgl[i]:.2f}\n" for i in np.flatnonzero(np.isfinite(hgl) & (zc < hgl)))
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        for ti, k, _, _ in edges:
            f.write(f"{ti} {k} {bcs.get((ti, k), 'WALL')}\n")


# ---------------------------------------------------------------- the model
def fmt_dt(s: str) -> tuple[str, str]:
    d, t = s.split(" ")
    y, m, dd = d.split("-")
    return f"{m}/{dd}/{y}", t + (":00" if t.count(":") == 1 else "")


def inp_text(tide: list, series: list[tuple[str, str, list[tuple[str, float]], list[float], float]]) -> str:
    """``series``: (name, comment, [(time, flow into the mesh, cfs)], band weights, sum of L_m * weight)."""
    sd, st_ = fmt_dt(START)
    rd, rt = fmt_dt(REPORT_START)
    ed, et = fmt_dt(END)
    L: list[str] = []
    L += ["[TITLE]",
          "Philadelphia rivers: the Delaware and the Schuylkill across the city on the 24 April 2024 spring tide.",
          "USGS CoNED topobathy, NOAA Philadelphia tide, USGS river flows. A 2D showcase built from public data.", ""]
    L += ["[OPTIONS]", ";;Option             Value",
          "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE",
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
          "MINIMUM_STEP         0.5", "THREADS              4", ""]
    # OpenSWMM needs one node; this one marks the tide gauge and carries no flow.
    gx, gy = 2699853.0, 229361.0
    L += ["[OUTFALLS]", ";;Name                 Elevation  Type       Stage Data       Gated    Route To",
          "Pier12_tide_gauge      -20        TIMESERIES TIDE             NO", ""]
    L += ["[TIMESERIES]", ";;Name  Date        Time   Value",
          f";; NOAA CO-OPS {TIDE_STATION} Philadelphia, PA: verified 6-minute water level, ft NAVD88 (LST)"]
    for t, v in tide:
        d, hm = fmt_dt(t)
        L.append(f"TIDE  {d}  {hm[:5]}  {v:.3f}")
    # OpenSWMM's 2D flow boundaries take a flow per metre of edge, negative into the mesh. Each
    # band's series is that band's share of the opening's flow per metre: -Q * k / sum(L_m * k).
    for name, comment, rows, ks, total in series:
        L += [";"] + [f";; {c}" for c in comment.splitlines()]
        for b, k in enumerate(ks):
            if not k:
                continue
            for t, q in rows:
                d, hm = fmt_dt(t)
                L.append(f"{name}{b + 1}  {d}  {hm[:5]}  {-q * k / total:.4f}")
    L += ["", "[REPORT]", "INPUT      NO", "CONTROLS   NO", "SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL", ""]
    L += ["[MAP]", f"DIMENSIONS {AOI[0]:.0f} {AOI[1]:.0f} {AOI[2]:.0f} {AOI[3]:.0f}", "Units      Feet", ""]
    L += ["[COORDINATES]", ";;Node                 X-Coord            Y-Coord", f"Pier12_tide_gauge      {gx:<18.2f} {gy:.2f}", ""]
    L += ["[2D_OPTIONS]", ";;Parameter            Value", "REPORT_2D              YES",
          f"OUTPUT_FILE            {NAME}.2d.h5", "RAINFALL_MODE          NONE",
          "COUPLING_AREA          AUTO", "DRY_DEPTH              0.003", "MAX_TIMESTEP           10",
          "CELL_CLOSURE           VFR", "FACE_RECONSTRUCTION    VFR_FACE", ""]
    L += ["[2D_MESH_FILE]", ";; FILE  <path relative to this .inp, or absolute>", f"FILE  {NAME}.2dm", ""]
    return "\n".join(L).rstrip() + "\n"


def run(inp: Path) -> float:
    from openswmm.engine import Solver

    t0 = time.time()
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        while True:
            el = s.step()
            if not el or el.total_seconds() <= 0:
                break
    dt = time.time() - t0
    print(f"  ran {inp.relative_to(REPO)} in {dt:.0f} s")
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
        subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(t), str(VIEWER), "philly-rivers"], check=True)
    shutil.copy(OUT / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")


def share(dest: Path, z, T, masks, tide_all, t_s, levels, dela_all, end_q, sch: float) -> None:
    """Write the pieces another model of these rivers can reuse (see the README written there)."""
    import rasterio
    import rasterio.features
    from shapely.geometry import LineString, mapping, shape
    from shapely.ops import unary_union

    dest.mkdir(parents=True, exist_ok=True)
    with rasterio.open(dest / "rivers_topobathy_20ft.tif", "w", driver="GTiff", width=z.shape[1], height=z.shape[0], count=1,
                       dtype="float32", crs=CRS, transform=T, nodata=-9999, compress="deflate", predictor=3, tiled=True) as d:
        d.write(np.where(np.isfinite(z), z, -9999).astype("float32"), 1)
    feats = []
    for name, key, note in (("delaware", "delaware", "tidal Delaware, Tinicum to Torresdale"),
                            ("schuylkill_tidal", "schuylkill", "tidal Schuylkill, mouth to the Fairmount Dam"),
                            ("fairmount_pool", "pool", f"Fairmount Dam pool to Manayunk, held near {POOL_LEVEL} ft NAVD88")):
        polys = [shape(g) for g, v in rasterio.features.shapes(masks[key].astype("uint8"), mask=masks[key], transform=T) if v == 1]
        geom = unary_union(polys).simplify(DEM_RES_FT / 2, preserve_topology=True)
        feats.append({"type": "Feature", "properties": {"name": name, "note": note}, "geometry": mapping(geom)})
    (da, db, _), (ma, mb, _) = DAM, MANAYUNK
    for name, a, b, note in (("fairmount_dam", da, db, f"the dam: downstream face of a {DAM_GAP_FT:.0f} ft gap"),
                             ("manayunk_cut", ma, mb, "upstream end of the pool")):
        feats.append({"type": "Feature", "properties": {"name": name, "note": note}, "geometry": mapping(LineString([a, b]))})
    x0, y0, x1, y1 = AOI
    feats.append({"type": "Feature", "properties": {"name": "delaware_north_end", "note": "Torresdale: the mesh area's east side"},
                  "geometry": mapping(LineString([(x1, y0), (x1, y1)]))})
    feats.append({"type": "Feature", "properties": {"name": "delaware_south_end", "note": "Tinicum: the mesh area's west side"},
                  "geometry": mapping(LineString([(x0, y0), (x0, y1)]))})
    (dest / "river_reaches.geojson").write_text(json.dumps({
        "type": "FeatureCollection", "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:EPSG::2272"}},
        "features": feats}))
    (dest / "boundary_series.json").write_text(json.dumps({
        "units": {"level": "ft NAVD88", "flow": "cfs", "time": "EST (LST), 2024-04-24"},
        "tide_levels_smoothed": {"times": [t for t, _ in tide_all],
                                 **{f"{g[0]} {g[1]}": [round(float(v), 3) for v in lv] for g, lv in zip(TIDE_GAUGES, levels)}},
        "tide_note": f"NOAA 6-minute water levels, 30-minute running mean. Burlington is MSL + {MSL_NAVD_BUR} ft (assumed).",
        "delaware_penns_landing": {"site": DELAWARE, "positive": "downstream (ebb)", "rows": dela_all},
        "delaware_north_end_in": {"note": "flow into the mesh at Torresdale (the AOI's east side), cfs; negative leaves it (the flood)",
                                  "rows": [(t, round(a, 1)) for (t, _), (a, _) in zip(dela_all, end_q)]},
        "delaware_south_end_out": {"note": "flow out of the mesh at Tinicum (the AOI's west side), cfs; negative enters it (the flood)",
                                   "rows": [(t, round(b, 1)) for (t, _), (_, b) in zip(dela_all, end_q)]},
        "schuylkill": {"site": SCHUYLKILL, "daily_mean_cfs": sch,
                       "note": "in at the Manayunk cut, out of the pool at the dam's upstream face, in again at its downstream face"},
        "aoi": AOI, "pool_level": POOL_LEVEL,
    }, indent=1))
    print(f"  shared files in {dest}")


def _secs(t: str) -> float:
    return (datetime.strptime(t, "%Y-%m-%d %H:%M") - datetime.strptime(START, "%Y-%m-%d %H:%M")).total_seconds()  # noqa: DTZ007


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if "--package-only" in sys.argv:
        package()
        return 0
    src = OUT / "site-data"
    src.mkdir(exist_ok=True)
    if FETCH or not DEM.exists():
        fetch_terrain(DEM)
        print(f"  terrain: {DEM.stat().st_size / 1e6:.1f} MB")
    for station, gname, datum, _, _ in TIDE_GAUGES:
        if FETCH or not tide_file(station).exists():
            fetch_tide(tide_file(station), station, gname, datum)
    if FETCH or not (src / "usgs_flows.json").exists():
        fetch_flows(src / "usgs_flows.json")

    tide_all = json.loads(tide_file(TIDE_STATION).read_text())["rows"]
    flows = json.loads((src / "usgs_flows.json").read_text())
    tide = [r for r in tide_all if START <= r[0] <= END]
    dela = [r for r in flows["delaware"]["rows"] if START <= r[0] <= END]
    sch = float(flows["schuylkill"]["daily_mean"])

    z, T, masks = load_rivers(DEM)
    verts, tris, n, part = build_mesh(z, T, masks)
    edges = boundary_edges(tris)
    ports_raw = river_ports(verts, edges, part)
    print("  ports:", {p: len(v) for p, v in ports_raw.items()})
    want = {"delaware_in", "delaware_out", "schuylkill_in", "pool_out", "pool_in"}
    if set(ports_raw) != want:
        raise SystemExit(f"expected ports {sorted(want)}, got {sorted(ports_raw)}")

    # Flow boundaries everywhere (OpenSWMM's stage boundaries, on water this deep, set up a
    # standing slosh). The Delaware at its ends, downstream positive, by continuity with the
    # Penn's Landing gauge:
    #   Q_north = Q_gauge + sum over the river north of the gauge of A_i * dh_i/dt,
    #   Q_south = Q_gauge + Q_schuylkill - sum over the river south of it (and the tidal
    #             Schuylkill) of A_i * dh_i/dt,
    # A_i a cell's area while it is below the water, h_i the tide where it is: interpolated
    # along the river between Marcus Hook, Philadelphia and Burlington, so the far ends rise
    # and fall when the tide reaches them. The pool passes the Schuylkill's flow on.
    from pyproj import Transformer

    to_ft = Transformer.from_crs("EPSG:4326", CRS, always_xy=True)
    t_s = np.array([_secs(t) for t, _ in tide_all])
    levels, rates = [], []
    for station, _, _, offset, _ in TIDE_GAUGES:
        rec = dict((t, v + offset) for t, v in json.loads(tide_file(station).read_text())["rows"])
        lv = np.array([rec.get(t, np.nan) for t, _ in tide_all])
        ok = np.isfinite(lv)
        lv = np.interp(t_s, t_s[ok], lv[ok])
        lv = np.convolve(np.pad(lv, 2, mode="edge"), np.ones(5) / 5, mode="valid")
        levels.append(lv)
        rates.append(np.gradient(lv, t_s))
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    zc = verts[tris, 2].mean(axis=1)
    e1 = verts[tris[:, 1], :2] - verts[tris[:, 0], :2]
    e2 = verts[tris[:, 2], :2] - verts[tris[:, 0], :2]
    area = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]) / 2
    tidal = part["river"] & ~part["pool"]
    north = tidal & part["delaware"] & (cy > GAUGE_Y)
    south = tidal & ~north
    # Each cell's place along the river: + north of the Penn's Landing gauge, - south of it; the
    # tidal Schuylkill takes its mouth's. The two outer gauges lie beyond the mesh's ends.
    gauge_x, gauge_y = to_ft.transform(*TIDE_GAUGES[1][4])
    ch, Tc = river_chainage(masks, T, (gauge_x, gauge_y))
    from scipy.ndimage import distance_transform_edt

    fill = distance_transform_edt(np.isnan(ch), return_distances=False, return_indices=True)
    ch = ch[tuple(fill)]
    rc = np.clip(((cy - Tc.f) / Tc.e).astype(int), 0, ch.shape[0] - 1)
    cc = np.clip(((cx - Tc.c) / Tc.a).astype(int), 0, ch.shape[1] - 1)
    s = ch[rc, cc] * np.where(north, 1.0, -1.0)
    sch_cells = tidal & part["schuylkill"]
    mouth = sch_cells & ~part["delaware"]
    s[sch_cells] = float(s[south & ~sch_cells & (np.abs(s) > 0)][np.argmin(
        np.hypot(cx[south & ~sch_cells & (np.abs(s) > 0)] - cx[mouth][np.argmax(-np.abs(s[mouth]))],
                 cy[south & ~sch_cells & (np.abs(s) > 0)] - cy[mouth][np.argmax(-np.abs(s[mouth]))]))])
    ends = []
    for sel, gauge in ((south, 0), (north, 2)):
        j = np.flatnonzero(sel & part["delaware"])[np.argmax(np.abs(s[sel & part["delaware"]]))]
        gx, gy = to_ft.transform(*TIDE_GAUGES[gauge][4])
        ends.append(s[j] + np.sign(s[j]) * math.hypot(gx - cx[j], gy - cy[j]))
    s_g = np.array([ends[0], 0.0, ends[1]])
    print(f"  tide gauges along the river: {', '.join(f'{v / 5280:+.1f} mi' for v in s_g)} from Penn's Landing")

    def at(series: list[np.ndarray], ts: float, where: np.ndarray) -> np.ndarray:
        g = np.array([np.interp(ts, t_s, v) for v in series])
        return np.interp(where, s_g, g)

    times = [t for t, _ in dela]
    rows: dict[str, list[tuple[str, float]]] = {"delaware_in": [], "delaware_out": []}
    for t, q in dela:
        ts = _secs(t)
        wet_now = zc < at(levels, ts, s)
        flux = area * at(rates, ts, s) * wet_now
        rows["delaware_in"].append((t, q + float(flux[north].sum())))
        rows["delaware_out"].append((t, -(q + sch - float(flux[south].sum()))))
    rows["schuylkill_in"] = [(t, sch) for t in times]
    rows["pool_in"] = [(t, sch) for t in times]
    rows["pool_out"] = [(t, -sch) for t in times]
    start_level = at(levels, 0.0, s)
    if SHARE:
        def ends(t: str, q: float) -> tuple[float, float]:
            ts = _secs(t)
            flux = area * at(rates, ts, s) * (zc < at(levels, ts, s))
            return q + float(flux[north].sum()), q + sch - float(flux[south].sum())

        everything = flows["delaware"]["rows"]
        share(SHARE, z, T, masks, tide_all, t_s, levels, everything, [ends(t, q) for t, q in everything], sch)
    for p in ("delaware_in", "delaware_out"):
        qs = [abs(q) for _, q in rows[p]]
        print(f"  {p}: up to {max(qs):,.0f} cfs")
    print(f"  river area: Delaware north of the gauge {area[north].sum() / 43560:,.0f} acres, south and tidal Schuylkill "
          f"{area[south].sum() / 43560:,.0f}, pool {area[part['pool']].sum() / 43560:,.0f}")

    labels = {
        "delaware_in": f"Into the Delaware at Torresdale: USGS {DELAWARE} Penn's Landing tidal discharge (cfs, EST)"
                       " plus the river area north of the gauge x the tide's rise",
        "delaware_out": "Out of the Delaware at Tinicum: the Penn's Landing flow and the Schuylkill's, less the river area"
                        " south of the gauge and in the tidal Schuylkill x the tide's rise",
        "schuylkill_in": f"USGS {SCHUYLKILL} Schuylkill River at Philadelphia, {START[:10]} daily mean {sch:,.0f} cfs, over the Fairmount Dam",
        "pool_in": f"The same {sch:,.0f} cfs into the Fairmount Dam's pool at Manayunk",
        "pool_out": f"The same {sch:,.0f} cfs out of the pool at the Fairmount Dam",
    }
    bcs: dict[tuple[int, int], str] = {}
    series = []
    for port, es in sorted(ports_raw.items()):
        level = POOL_LEVEL if port.startswith("pool") else MEAN_LEVEL
        deep = []
        for ti, k, ln in es:
            a, b = (v for j, v in enumerate(tris[ti]) if j != k)
            depth = level - (verts[a, 2] + verts[b, 2]) / 2
            if depth >= MIN_INFLOW_DEPTH:
                deep.append((ti, k, ln * 0.3048, depth))
        if not deep:
            raise SystemExit(f"{port}: no edge deeper than {MIN_INFLOW_DEPTH} ft")
        conv = np.array([e[3] ** (5 / 3) for e in deep])
        nb = min(FLOW_BANDS, len(deep))
        cuts = np.quantile(conv, np.linspace(0, 1, nb + 1))
        idx = np.clip(np.searchsorted(cuts, conv, side="right") - 1, 0, nb - 1)
        ks = [float(conv[idx == b].mean()) if (idx == b).any() else 0.0 for b in range(nb)]
        total = float(sum(e[2] * ks[i] for e, i in zip(deep, idx)))
        name = port.upper() + "_Q"
        for e, i in zip(deep, idx):
            bcs[(e[0], e[1])] = f"TS_FLOW {name}{i + 1}"
        series.append((name, labels[port] + f"\nshared over the opening's {nb} conveyance bands (depth^5/3)", rows[port], ks, total))
        print(f"  {port}: {len(deep)} of {len(es)} edges, {sum(e[2] for e in deep):.0f} m wide, "
              f"{min(e[3] for e in deep):.0f} to {max(e[3] for e in deep):.0f} ft deep")
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles ({int(part['river'].sum()):,} in the rivers), {len(edges):,} outer edges")

    hgl = np.full(len(tris), np.nan)
    hgl[tidal] = start_level[tidal]
    hgl[part["pool"]] = POOL_LEVEL
    write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, edges, bcs, hgl)
    (OUT / f"{NAME}.inp").write_text(inp_text(tide, series))
    import pyproj

    (OUT / "saturday-swmm-project.json").write_text(json.dumps({
        "crs": CRS, "crs_proj4": pyproj.CRS(CRS).to_proj4(), "crs_source": "user"}, indent=2) + "\n")
    if RUN:
        run(OUT / f"{NAME}.inp")
        if PACKAGE:
            package()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
