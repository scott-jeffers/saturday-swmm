"""Build the Philadelphia rivers example: the Delaware and the Schuylkill around Center City.

    python scripts/build_philly_rivers_example.py             # build from cached data and run
    python scripts/build_philly_rivers_example.py --fetch     # download the terrain, tide and flows again
    python scripts/build_philly_rivers_example.py --no-run    # write the model, skip the run
    python scripts/build_philly_rivers_example.py --package   # run, then package it for the browser

A showcase, kept as light as a 2D model can be: no sewers, no rain, one run. Only the two tidal
rivers either side of Center City are meshed, with a strip of bank, so the map shows the water
moving on one spring tide: the flood pushing up both rivers, slack water, then the ebb.

* Terrain and river bed: the USGS CoNED New Jersey / Delaware topobathymetric model (2015,
  NAVD88), which merges 3DEP lidar with the USACE and NOAA soundings of the Delaware's shipping
  channel. Averaged to 10 ft in EPSG:2272 (Pennsylvania South, US ft). The Schuylkill below the
  Fairmount Dam is hydro-flattened there at 0 ft NAVD88 with no soundings, so its bed is assumed:
  1 ft deeper for every SCH_BED_SLOPE ft from the bank, down to SCH_MAX_DEPTH.
* Tide: NOAA CO-OPS 8545240, Philadelphia (Pier 12 North), 6-minute water levels in NAVD88 ft,
  on 24 April 2024 (a spring tide, the day after the full moon). It sets the water level where
  both rivers leave the mesh.
* Delaware flow: USGS 01467200, Delaware River at Penn's Landing, the index-velocity gauge that
  measures the tidal discharge itself (about 200,000 cfs each way at full flood and ebb). It
  enters the mesh along the Delaware's northern edge.
* Schuylkill flow: USGS 01474500, Schuylkill River at Philadelphia (Fairmount Dam), that day's
  mean, entering along the Schuylkill's northern edge.
* Mesh: HydroCouple MeshKit, over the rivers and BANK_FT of bank, with the water's edge as a
  break line and cells graded from NEAR_FT at the banks to MAX_FT mid-river.

Needs ``hydrocouple.meshkit==0.3.0`` (imported as ``meshkit``) besides the backend's requirements.
The USGS flows are cached in site-data; ``--fetch`` needs waterservices.usgs.gov.

Outputs: ``examples/Philadelphia_Rivers``; with ``--package``, the browser copy in
``frontend/public/examples/philly-rivers`` (via ``scripts/build_viewer_2d_example.py``).
"""

from __future__ import annotations

import json
import math
import re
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
FETCH = "--fetch" in sys.argv
RUN = "--no-run" not in sys.argv
PACKAGE = "--package" in sys.argv

CRS = "EPSG:2272"
#: The mesh area, EPSG:2272 ft: from the Schuylkill below the Fairmount Dam (it leaves through
#: the west side) to the Camden waterfront, Spring Garden Street to Washington Avenue.
AOI = (2684000.0, 229500.0, 2707500.0, 240500.0)
DEM_RES_FT = 10.0
#: The mesh covers the rivers and this much of their banks.
BANK_FT = 100.0
#: MeshKit sizing (ft): cells NEAR_FT at the water's edge, growing to MAX_FT mid-river; the
#: mesh surface stays within TERRAIN_TOL_FT of the terrain raster at the banks (more where cells are bigger); outlines simplified to SIMPLIFY_FT.
NEAR_FT = 50.0
MAX_FT = 250.0
TERRAIN_TOL_FT = 3.0
SIMPLIFY_FT = 30.0
CONED = (
    "/vsicurl/https://noaa-nos-coastal-lidar-pds.s3.amazonaws.com/dem/"
    "NewJersey_Delaware_Coned_Topobathy_DEM_2015_5040/NewJersey_Delaware_Coned_Topobathy_DEM_2015_EPSG-26918.vrt"
)
#: The Schuylkill's hydro-flattened surface in CoNED (ft NAVD88), and its assumed bed.
SCH_FLAT = 0.0
SCH_BED_SLOPE = 3.0
SCH_MAX_DEPTH = 16.0

NOAA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
TIDE_STATION = "8545240"
USGS_IV = "https://waterservices.usgs.gov/nwis/iv/"
USGS_DV = "https://waterservices.usgs.gov/nwis/dv/"
DELAWARE = "01467200"
SCHUYLKILL = "01474500"
#: The run, in local standard time (EST), as the tide gauge reports: from low-water slack at
#: Penn's Landing, through the flood and high water, to the late ebb.
START = "2024-04-24 09:30"
END = "2024-04-24 21:00"
REPORT_STEP = "00:10:00"
#: Inflow is shared across a river's opening by conveyance, depth^(5/3) below MEAN_LEVEL, in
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


def fetch_tide(dest: Path) -> None:
    day = START[:10].replace("-", "")
    d = json.loads(get(NOAA, {
        "station": TIDE_STATION, "product": "water_level", "begin_date": day, "end_date": day,
        "datum": "NAVD", "units": "english", "time_zone": "lst", "format": "json", "application": "Saturday-SWMM",
    }))
    rows = [(r["t"], float(r["v"])) for r in d["data"] if r.get("v") not in (None, "")]
    dest.write_text(json.dumps({"station": TIDE_STATION, "name": "Philadelphia, PA", "datum": "NAVD88", "units": "ft",
                                "time_zone": "LST", "rows": rows}))
    print(f"  tide: {len(rows)} readings, {min(v for _, v in rows):.2f} to {max(v for _, v in rows):.2f} ft NAVD88")


def fetch_flows(dest: Path) -> None:
    """The Delaware's tidal discharge at Penn's Landing (5-minute, converted to EST) and the
    Schuylkill's daily mean at the Fairmount Dam."""
    a = datetime.strptime(START, "%Y-%m-%d %H:%M") - timedelta(hours=1)  # noqa: DTZ007
    b = datetime.strptime(END, "%Y-%m-%d %H:%M") + timedelta(hours=1)  # noqa: DTZ007
    d = json.loads(get(USGS_IV, {"format": "json", "sites": DELAWARE, "parameterCd": "00060",
                                 "startDT": a.strftime("%Y-%m-%dT%H:%M-05:00"), "endDT": b.strftime("%Y-%m-%dT%H:%M-05:00")}))
    vals = d["value"]["timeSeries"][0]["values"][0]["value"]
    rows = []
    for v in vals:
        t = datetime.fromisoformat(v["dateTime"])
        est = (t - t.utcoffset() - timedelta(hours=5)).replace(tzinfo=None)
        if est.minute % 15 == 0:
            rows.append((est.strftime("%Y-%m-%d %H:%M"), float(v["value"])))
    dv = get(USGS_DV, {"format": "rdb", "sites": SCHUYLKILL, "parameterCd": "00060", "startDT": START[:10], "endDT": START[:10]}).decode()
    sch = next(float(ln.split("\t")[3]) for ln in dv.splitlines() if ln.startswith("USGS\t"))
    dest.write_text(json.dumps({
        "delaware": {"site": DELAWARE, "name": "Delaware River at Penn's Landing, Philadelphia, PA", "units": "cfs",
                     "time_zone": "EST", "positive": "downstream (ebb)", "rows": rows},
        "schuylkill": {"site": SCHUYLKILL, "name": "Schuylkill River at Philadelphia, PA", "units": "cfs",
                       "date": START[:10], "daily_mean": sch},
    }, indent=1))
    print(f"  Delaware: {len(rows)} readings, {min(v for _, v in rows):,.0f} to {max(v for _, v in rows):,.0f} cfs; Schuylkill {sch:,.0f} cfs")


def fetch_terrain(path: Path) -> None:
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject, transform_bounds

    x0, y0, x1, y1 = AOI
    x0, y0, x1, y1 = x0 - 200, y0 - 200, x1 + 200, y1 + 200
    w, h = math.ceil((x1 - x0) / DEM_RES_FT), math.ceil((y1 - y0) / DEM_RES_FT)
    T = from_origin(x0, y1, DEM_RES_FT, DEM_RES_FT)
    dst = np.full((h, w), np.nan, dtype="float32")
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(CONED) as s:
        b = transform_bounds(CRS, s.crs, x0 - 100, y0 - 100, x1 + 100, y1 + 100)
        win = s.window(*b).round_offsets().round_lengths()
        k = 3  # 1 m -> 3 m on read, then averaged to 10 ft
        a = s.read(1, window=win, masked=True, out_shape=(int(win.height // k), int(win.width // k)),
                   resampling=Resampling.average).filled(np.nan).astype("float32")
        st = s.window_transform(win) * rasterio.Affine.scale(win.width / a.shape[1], win.height / a.shape[0])
        reproject(a, dst, src_transform=st, src_crs=s.crs, src_nodata=np.nan,
                  dst_transform=T, dst_crs=CRS, dst_nodata=np.nan, resampling=Resampling.average)
    if not np.isfinite(dst).all():
        raise SystemExit(f"terrain has {int((~np.isfinite(dst)).sum())} empty cells")
    ft = np.round(dst / 0.3048 * 10) / 10
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="GTiff", width=w, height=h, count=1, dtype="float32", crs=CRS, transform=T,
                       nodata=-9999, compress="deflate", predictor=3, tiled=True) as d:
        d.write(ft.astype("float32"), 1)


# ---------------------------------------------------------------- terrain and mesh
def terrain(dem: Path):
    """The topobathy with the Schuylkill's assumed bed; returns (z, transform, river mask)."""
    import rasterio
    from scipy.ndimage import distance_transform_edt, label

    with rasterio.open(dem) as s:
        z = s.read(1).astype("float64")
        T = s.transform
    # The rivers: ground below the flattened level, in the pieces that reach the mesh's edges.
    low = z < SCH_FLAT + 0.05
    lab, _ = label(low)
    x0, y0, x1, y1 = AOI
    c0, c1 = int((x0 - T.c) / T.a), int((x1 - T.c) / T.a)
    r0, r1 = int((y1 - T.f) / T.e), int((y0 - T.f) / T.e)
    edge = np.concatenate([lab[r0, c0:c1], lab[r1, c0:c1], lab[r0:r1, c0], lab[r0:r1, c1]])
    big = [k for k in np.unique(edge[edge > 0]) if (lab == k).sum() > 2000]
    river = np.isin(lab, big)
    # The Schuylkill: deepen away from the bank. All of it in the west half, not just the
    # flattened part, so the bed runs on without a sill where CoNED's own soundings begin.
    cols = T.c + (np.arange(z.shape[1]) + 0.5) * T.a
    sch = river & (cols < (x0 + x1) / 2)[None, :]
    dist = distance_transform_edt(sch) * DEM_RES_FT
    z = np.where(sch, np.minimum(z, SCH_FLAT - np.minimum(SCH_MAX_DEPTH, dist / SCH_BED_SLOPE)), z)
    return z, T, river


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


def build_mesh(z: np.ndarray, T, river: np.ndarray):
    """A MeshKit mesh of the rivers and their banks.

    The domain is every point within BANK_FT of a river, cut to the mesh area. The water's
    edge is a break line, so cells line up with the bulkheads and banks; sizes grade from
    NEAR_FT there out to MAX_FT mid-river (the Schuylkill, narrow, stays at NEAR_FT), and the
    terrain raster refines wherever the bed departs from the mesh by more than TERRAIN_TOL_FT.
    """
    import meshkit
    import rasterio.features
    from scipy.ndimage import distance_transform_edt
    from shapely.geometry import LineString, MultiLineString, box, shape
    from shapely.ops import unary_union

    x0, y0, x1, y1 = AOI
    area_box = box(x0, y0, x1, y1)
    inner_box = box(x0 + 2 * NEAR_FT, y0 + 2 * NEAR_FT, x1 - 2 * NEAR_FT, y1 - 2 * NEAR_FT)
    near = distance_transform_edt(~river) * DEM_RES_FT <= BANK_FT

    def polys(mask: np.ndarray, min_area: float):
        out = [shape(g) for g, v in rasterio.features.shapes(mask.astype("uint8"), mask=mask, transform=T) if v == 1]
        return [p for p in out if p.area >= min_area]

    # Simplify first, then cut: the cut edges stay exactly on the mesh area's sides.
    domain = unary_union(polys(near, 200_000.0)).simplify(2 * SIMPLIFY_FT, preserve_topology=True).intersection(area_box)
    domain = [g for g in getattr(domain, "geoms", [domain]) if g.area > 200_000.0]
    # The water's edge, smoothed over about 50 ft so pier slips and notches in the bulkheads
    # don't call for sliver cells: they still get cells, just not their own break lines.
    from scipy.ndimage import binary_closing, binary_opening

    k = np.ones((5, 5), dtype=bool)
    smooth = binary_opening(binary_closing(river, k), k)
    banks = []
    for p in polys(smooth, 20_000.0):
        ring = p.exterior.simplify(SIMPLIFY_FT)
        cut = LineString(ring.coords).intersection(inner_box)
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
    # The Schuylkill's band, kept fine: it is only 300 to 500 ft wide.
    mid = (x0 + x1) / 2
    regions = [{"ring": [list(c) for c in g.exterior.coords[:-1]], "size": NEAR_FT} for g in domain if g.centroid.x < mid]
    # The raster: MeshKit wants node samples with rows increasing in +Y.
    raster = {"heights": np.ascontiguousarray(z[::-1].astype("float64")),
              "origin": [T.c + T.a / 2, T.f + T.e * (z.shape[0] - 0.5)], "spacing": [T.a, -T.e]}
    request = {
        "points": np.asarray(points, dtype="float64"),
        "paths": paths,
        "options": {"maximum_size": MAX_FT, "minimum_target": NEAR_FT * 0.75, "minimum_angle_degrees": 28,
                    "terrain_tolerance": TERRAIN_TOL_FT, "smoothing_passes": 2, "strict_sizing": False,
                    # Looser on the terrain where cells are big: mid-river, not at the banks.
                    "terrain_policy": {"mode": "target_size", "reference_size": NEAR_FT, "maximum_tolerance": 4 * TERRAIN_TOL_FT},
                    "coarsen_passes": 3},
        "metadata": {"horizontal_metres_per_unit": 0.3048, "vertical_metres_per_unit": 0.3048, "crs": CRS,
                     "description": "Philadelphia rivers (Saturday-SWMM example)"},
        "size_field": {"near_size": NEAR_FT, "gradation": 0.35, "max_size": MAX_FT, "regions": regions},
    }
    res = meshkit.run(request, raster=raster, provider_identity="USGS CoNED NJ/DE topobathy 2015, 10 ft")
    rep = res.report
    if rep.get("status") not in ("ok", "complete", "success") and not rep.get("complete"):
        raise SystemExit(f"MeshKit: {rep.get('status')} {rep.get('code')} {rep.get('message')}")
    verts = np.array(res.vertices, copy=True)
    cells = np.array(res.cells, copy=True)
    tris = cells[np.array(res.cell_types) == 3][:, :3].astype(np.int64)
    if len(tris) != len(cells):
        raise SystemExit("MeshKit returned quadrilaterals; this example asks for triangles only")
    print(f"  MeshKit {meshkit.__version__}: {rep.get('status')}, {len(domain)} river areas, {len(banks)} bank lines")
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    wet = sample_grid(river.astype("float64"), T, cx, cy) > 0.5
    # Manning's n: the river bed, then bulkheads, piers and banks.
    n = np.where(wet, 0.025, 0.035)
    return verts, tris, n, wet


def boundary_edges(tris: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Exterior edges as (triangle, OpenSWMM local edge, va, vb); edge k is opposite vertex k."""
    occ: dict[tuple[int, int], list[tuple[int, int, int, int]]] = {}
    for ti, (a, b, c) in enumerate(tris):
        for k, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, k, int(p), int(q)))
    return sorted(v[0] for v in occ.values() if len(v) == 1)


def river_openings(verts, edges, wet):
    """The wet edges on the mesh area's sides, grouped into runs: one per river crossing a side.
    Returns {(side, river): [(tri, edge, length_ft)]} with the river named by where it crosses."""
    # The grid's own extent (the last row and column can stop short of the AOI).
    x0, y0 = verts[:, 0].min(), verts[:, 1].min()
    x1, y1 = verts[:, 0].max(), verts[:, 1].max()
    tol = 0.5
    runs: dict[str, list[tuple[float, int, int, float]]] = {}
    for ti, k, a, b in edges:
        if not wet[ti]:
            continue
        (ax, ay), (bx, by) = verts[a, :2], verts[b, :2]
        side = None
        if abs(ax - x0) < tol and abs(bx - x0) < tol:
            side, pos = "W", (ay + by) / 2
        elif abs(ax - x1) < tol and abs(bx - x1) < tol:
            side, pos = "E", (ay + by) / 2
        elif abs(ay - y0) < tol and abs(by - y0) < tol:
            side, pos = "S", (ax + bx) / 2
        elif abs(ay - y1) < tol and abs(by - y1) < tol:
            side, pos = "N", (ax + bx) / 2
        if side:
            runs.setdefault(side, []).append((pos, ti, k, math.dist((ax, ay), (bx, by))))
    out: dict[tuple[str, str], list[tuple[int, int, float]]] = {}
    for side, es in runs.items():
        es.sort()
        groups: list[list] = [[es[0]]]
        for e in es[1:]:
            (groups[-1].append(e) if e[0] - groups[-1][-1][0] <= MAX_FT * 4 else groups.append([e]))
        for g in groups:
            if len(g) < 3:
                continue
            mid = (g[0][0] + g[-1][0]) / 2
            # The Delaware is the wide river to the east; the Schuylkill crosses the west half.
            name = "delaware" if (side in "NS" and mid > (x0 + x1) / 2) or side == "E" else "schuylkill"
            out.setdefault((side, name), []).extend((ti, k, ln) for _, ti, k, ln in g)
    return out


def write_2dm(path: Path, verts, tris, n, edges, bcs: dict[tuple[int, int], str], wet, start_level: float) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n")
        f.write(";; Generated by scripts/build_philly_rivers_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {nn:.3f}\n" for (a, b, c), nn in zip(tris, n))
        # The rivers start at the tide's level, not dry.
        zc = verts[tris, 2].mean(axis=1)
        f.write("\n[2D_INITIAL_HGL]\n;; TRI    WATER_SURFACE_ELEVATION (ft)\n")
        f.writelines(f"{i} {start_level:.2f}\n" for i in np.flatnonzero(wet & (zc < start_level)))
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
    ed, et = fmt_dt(END)
    L: list[str] = []
    L += ["[TITLE]",
          "Philadelphia rivers: the Delaware and the Schuylkill around Center City on the 24 April 2024 spring tide.",
          "USGS CoNED topobathy, NOAA Philadelphia tide, USGS river flows. A 2D showcase built from public data.", ""]
    L += ["[OPTIONS]", ";;Option             Value",
          "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE",
          "LINK_OFFSETS         DEPTH", "MIN_SLOPE            0", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
          f"START_DATE           {sd}", f"START_TIME           {st_}",
          f"REPORT_START_DATE    {sd}", f"REPORT_START_TIME    {st_}",
          f"END_DATE             {ed}", f"END_TIME             {et}",
          "SWEEP_START          01/01", "SWEEP_END            12/31", "DRY_DAYS             0",
          f"REPORT_STEP          {REPORT_STEP}", "WET_STEP             00:05:00", "DRY_STEP             00:05:00",
          "ROUTING_STEP         0:00:05", "RULE_STEP            00:00:00", "INERTIAL_DAMPING     PARTIAL",
          "NORMAL_FLOW_LIMITED  BOTH", "FORCE_MAIN_EQUATION  H-W", "VARIABLE_STEP        0.75",
          "LENGTHENING_STEP     0", "MIN_SURFAREA         12.566", "MAX_TRIALS           8",
          "HEAD_TOLERANCE       0.005", "SYS_FLOW_TOL         5", "LAT_FLOW_TOL         5",
          "MINIMUM_STEP         0.5", "THREADS              4", ""]
    # OpenSWMM needs one node; this one marks the tide gauge and carries no flow.
    gx, gy = 2697600.0, 229420.0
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
        shutil.copy(OUT / ".saturday-swmm.json", t / ".saturday-swmm.json")
        subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(t), str(VIEWER), "philly-rivers"], check=True)
    shutil.copy(OUT / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if "--package-only" in sys.argv:
        package()
        return 0
    src = OUT / "site-data"
    src.mkdir(exist_ok=True)
    dem = src / "coned_topobathy_10ft.tif"
    if FETCH or not dem.exists():
        fetch_terrain(dem)
        print(f"  terrain: {dem.stat().st_size / 1e6:.1f} MB")
    if FETCH or not (src / "noaa_8545240_tide.json").exists():
        fetch_tide(src / "noaa_8545240_tide.json")
    if FETCH or not (src / "usgs_flows.json").exists():
        fetch_flows(src / "usgs_flows.json")

    tide_all = json.loads((src / "noaa_8545240_tide.json").read_text())["rows"]
    flows = json.loads((src / "usgs_flows.json").read_text())
    tide = [r for r in tide_all if START <= r[0] <= END]
    dela = [r for r in flows["delaware"]["rows"] if START <= r[0] <= END]
    sch = float(flows["schuylkill"]["daily_mean"])

    z, T, river = terrain(dem)
    verts, tris, n, wet = build_mesh(z, T, river)
    edges = boundary_edges(tris)
    opens = river_openings(verts, edges, wet)
    print("  river openings:", {f"{s} {r}": len(v) for (s, r), v in opens.items()})
    bcs: dict[tuple[int, int], str] = {}
    # Each river comes in from the north (the Delaware round the north-east corner, so on the
    # east side too) with its gauged flow, and leaves (the Delaware south, the Schuylkill west)
    # with that flow less what the water between them takes to follow the tide:
    #   Q_out = Q_in - A(t) * dh/dt,  A(t) the river's area below the tide at t.
    # Flow boundaries at both ends: OpenSWMM's tide (stage) boundaries, on water this deep, set
    # up a standing slosh that piled the Delaware 4 m high at the north end.
    ports: dict[str, list[tuple[int, int, float, float]]] = {}
    for (side, name), es in opens.items():
        port = f"{name}_{'in' if side == 'N' or (side == 'E' and name == 'delaware') else 'out'}"
        for ti, k, ln in es:
            a, b = (v for j, v in enumerate(tris[ti]) if j != k)
            ports.setdefault(port, []).append((ti, k, ln * 0.3048, MEAN_LEVEL - (verts[a, 2] + verts[b, 2]) / 2))
    if set(ports) != {"delaware_in", "delaware_out", "schuylkill_in", "schuylkill_out"}:
        raise SystemExit(f"expected each river to cross the mesh, got {sorted(ports)}")

    # dh/dt of the tide (ft/s), from the 6-minute record smoothed over half an hour.
    t_s = np.array([(datetime.strptime(t, "%Y-%m-%d %H:%M") - datetime.strptime(START, "%Y-%m-%d %H:%M")).total_seconds()  # noqa: DTZ007
                    for t, _ in tide_all])
    lv = np.convolve(np.array([v for _, v in tide_all]), np.ones(5) / 5, mode="same")
    dhdt = np.gradient(lv, t_s)
    cx = verts[tris, 0].mean(axis=1)
    zc = verts[tris, 2].mean(axis=1)
    e1 = verts[tris[:, 1], :2] - verts[tris[:, 0], :2]
    e2 = verts[tris[:, 2], :2] - verts[tris[:, 0], :2]
    area = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]) / 2
    west = cx < (AOI[0] + AOI[2]) / 2
    times = [t for t, _ in dela]
    rows: dict[str, list[tuple[str, float]]] = {}
    for name, q_in, part in (("delaware", [q for _, q in dela], ~west), ("schuylkill", [sch] * len(times), west)):
        rows[f"{name}_in"] = list(zip(times, q_in))
        out = []
        for t, q in zip(times, q_in):
            ts = (datetime.strptime(t, "%Y-%m-%d %H:%M") - datetime.strptime(START, "%Y-%m-%d %H:%M")).total_seconds()  # noqa: DTZ007
            level = float(np.interp(ts, t_s, lv))
            a_ft2 = float(area[part & wet & (zc < level)].sum())
            out.append((t, -(q - a_ft2 * float(np.interp(ts, t_s, dhdt)))))
        rows[f"{name}_out"] = out
        print(f"  {name}: {area[part & wet].sum() / 43560:.0f} acres of river; outflow "
              f"{min(-q for _, q in out):,.0f} to {max(-q for _, q in out):,.0f} cfs")

    series = []
    labels = {
        "delaware_in": f"USGS {DELAWARE} Delaware River at Penn's Landing, tidal discharge (cfs, EST), into the north end",
        "delaware_out": "Out of the Delaware's south end: the Penn's Landing flow less the river area x the tide's rise",
        "schuylkill_in": f"USGS {SCHUYLKILL} Schuylkill River at Philadelphia, {START[:10]} daily mean {sch:,.0f} cfs, into the north end",
        "schuylkill_out": "Out of the Schuylkill's west end: its flow less the river area x the tide's rise",
    }
    for port, es in sorted(ports.items()):
        deep = [e for e in es if e[3] >= MIN_INFLOW_DEPTH]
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
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles ({int(wet.sum()):,} in the rivers), {len(edges):,} outer edges")

    write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, edges, bcs, wet, tide[0][1])
    (OUT / f"{NAME}.inp").write_text(inp_text(tide, series))
    import pyproj

    (OUT / ".saturday-swmm.json").write_text(json.dumps({
        "crs": CRS, "crs_proj4": pyproj.CRS(CRS).to_proj4(), "crs_source": "user"}, indent=2) + "\n")
    if RUN:
        run(OUT / f"{NAME}.inp")
        if PACKAGE:
            package()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
