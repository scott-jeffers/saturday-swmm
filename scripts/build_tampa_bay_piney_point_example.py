"""Build the Tampa Bay example: the Piney Point release of spring 2021, carried by the tides.

    python scripts/build_tampa_bay_piney_point_example.py            # build from cached data and run
    python scripts/build_tampa_bay_piney_point_example.py --fetch    # download the topobathy and tides again
    python scripts/build_tampa_bay_piney_point_example.py --no-run   # write the model, skip the run
    python scripts/build_tampa_bay_piney_point_example.py --package-only   # package a finished run for the browser

From 30 March to 9 April 2021 about 814 million litres (28.7 million ft³) of wastewater from
the old Piney Point phosphate plant's leaking gypsum-stack pond were pumped into Tampa Bay at
Port Manatee to stop the stack failing. This model follows that water around the bay on the
real tides, a 2D shallow-water run of the whole bay and about 30 km of the Gulf, with the
release carried as a pollutant on the mesh (OpenSWMM 6's 2D water-quality transport).

Built entirely from public data:

* Topobathy: NOAA NCEI Continuously Updated DEM (CUDEM), the 1/9 arc-second tiles of the
  bay and the 1/3 arc-second tiles offshore, NAVD88 m, from NOAA's open data bucket on AWS.
  Averaged to a 150 ft grid in EPSG:2237 (Florida West, US ft); open water is depth below
  0 ft NAVD88, cut to the part joined to the Gulf, with channels under about 600 ft wide
  and islands under 0.5 km² dropped.
* Tide: NOAA CO-OPS 8726724 Clearwater Beach, verified 6-minute water level (ft NAVD88, LST),
  on the three open Gulf sides of the mesh.
* The release: 25 cfs from noon on 30 March, raised to 41 cfs on 2 April until the end of 8
  April, about 30.3 million ft³ in all, about 5 % more than the reported total (814 million
  litres, 28.7 million ft³). Reports give that total and the first pumping rate (11,000 gpm,
  about 25 cfs); the day-by-day rate is assumed.
* Mesh: HydroCouple MeshKit, about 500 ft at Port Manatee, 1,200 ft in the bay and up to
  5,000 ft offshore, with a rough strip just inside the tide boundary to damp reflections.

The pollutant, Piney_Point, enters at 1 mg/L: its concentration anywhere is the fraction of
the water there that came from Piney Point. Map it on the 2D surface as "Piney_Point" (a log
scale from 1 down to one part in a million), as the University of South Florida's Tampa Bay
Coastal Ocean Model (TBCOM) tracer runs showed it in April 2021.

Simplifications, for the scale of the whole bay: no wind (the plume's drift north along the
Pinellas beaches in USF's runs was wind-driven), no rivers or rain, no density or temperature,
one tide gauge for the whole Gulf edge, and cells far coarser than USF's (down to 20 m).

Outputs: ``examples/Tampa_Bay_Piney_Point``; ``--package`` (after the run) or
``--package-only`` writes the browser viewer's files to
``frontend/public/examples/tampa-bay-piney-point``.

The run takes about two hours on four cores (47,761 cells, 23 days, local time stepping).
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
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
NAME = "Tampa_Bay_Piney_Point"
OUT = REPO / "examples" / NAME
VIEWER = REPO / "frontend" / "public" / "examples" / "tampa-bay-piney-point"
FETCH = "--fetch" in sys.argv
RUN = "--no-run" not in sys.argv
PACKAGE = "--package" in sys.argv

CRS = "EPSG:2237"
#: CUDEM tiles: the 1/9 arc-second (about 3 m) tiles over the bay and near shore, read at
#: their 8x overview, and the 1/3 arc-second tiles further out in the Gulf.
CUDEM = "https://noaa-nos-coastal-lidar-pds.s3.amazonaws.com/dem/"
CUDEM_NINTH = [
    "n27X50_w082X50", "n27X50_w082X75", "n27X75_w082X50", "n27X75_w082X75", "n27X75_w083X00",
    "n28X00_w082X50", "n28X00_w082X75", "n28X00_w083X00", "n28X25_w082X50", "n28X25_w082X75",
    "n28X25_w083X00", "n28X00_w082X25", "n27X50_w082X25",
]
CUDEM_THIRD = ["n27X50_w083X00", "n27X75_w083X25", "n28X00_w083X25", "n28X25_w083X25"]
#: The merge grid (lon/lat, NAD83), 1/2400 degree.
LONLAT = (-83.25, 27.30, -82.35, 28.12)
LL_RES = 1 / 2400
DEM_RES_FT = 150.0
#: Columns of the projected grid dropped on the Gulf side: the mesh reaches about 30 km out.
GULF_CROP_COLS = 250

#: Mesh sizes (ft): the bay, Port Manatee, near the shore elsewhere, offshore; and how far
#: the mesh may depart from the bed before MeshKit refines it.
BAY_FT = 1200.0
PORT_FT = 500.0
NEAR_FT = 1800.0
MAX_FT = 5000.0
TERRAIN_TOL_FT = 15.0
#: East of this x (ft) is the bay and the beaches' near shore: cells no bigger than BAY_FT.
BAY_X = 405000.0
PORT_RADIUS_FT = 8000.0
SPONGE_FT = 4000.0
SPONGE_N = 0.04
WATER_N = 0.022

#: Port Manatee, where the release was pumped in (lon, lat).
PORT = (-82.563, 27.636)
#: Shore edges within this distance of PORT, under at least 3 ft of water, take the release.
PORT_EDGE_FT = 1500.0

NOAA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
TIDE_STATION = "8726724"  # Clearwater Beach
#: Gauges inside the bay, kept to check the model's tide against.
CHECK_STATIONS = {"8726384": "Port Manatee", "8726520": "St. Petersburg", "8726607": "Old Port Tampa", "8726674": "East Bay"}
START = "2021-03-29 00:00"
END = "2021-04-21 00:00"
REPORT_STEP = "01:00:00"
#: The release (time, cfs): about 30.3 million ft³ over 9.5 days.
RELEASE = [
    ("2021-03-28 00:00", 0.0), ("2021-03-30 11:00", 0.0), ("2021-03-30 12:00", 25.0), ("2021-04-02 00:00", 25.0),
    ("2021-04-02 01:00", 41.0), ("2021-04-09 00:00", 41.0), ("2021-04-09 01:00", 0.0), ("2021-04-30 00:00", 0.0),
]
POLLUTANT = "Piney_Point"
#: The web copy keeps every this many hours of the hourly run (the USF animations were 6-hourly).
WEB_EVERY = 3
H = {"User-Agent": "Saturday-SWMM example builder (https://saturday-swmm.com)"}


# ---------------------------------------------------------------- downloads
def get_json(url: str, params: dict) -> dict:
    full = url + "?" + urllib.parse.urlencode(params)
    for k in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(full, headers=H), timeout=120) as r:
                return json.load(r)
        except Exception as e:
            if k == 5:
                raise
            print(f"  retry ({e})")
            time.sleep(5 + 5 * k)
    raise RuntimeError


def fetch_tides(dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    for st in [TIDE_STATION, *CHECK_STATIONS]:
        d = get_json(NOAA, {
            "station": st, "product": "water_level", "begin_date": START[:10].replace("-", ""),
            "end_date": END[:10].replace("-", ""), "datum": "NAVD", "units": "english", "time_zone": "lst",
            "format": "json", "application": "Saturday-SWMM",
        })
        rows = [(r["t"], float(r["v"])) for r in d["data"] if r.get("v") not in (None, "")]
        (dest / f"noaa_{st}_tide.json").write_text(json.dumps(
            {"station": st, "datum": "NAVD88", "units": "ft", "time_zone": "LST", "rows": rows}))
        print(f"  tide {st}: {len(rows)} readings")


def fetch_dem(path: Path) -> None:
    """CUDEM merged on a lon/lat grid, gaps filled from the nearest cell, then averaged to
    DEM_RES_FT in EPSG:2237 and cut to the mesh area (ft NAVD88)."""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject, transform_bounds
    from scipy.ndimage import distance_transform_edt

    W, S, E, N = LONLAT
    nx, ny = int(round((E - W) / LL_RES)), int(round((N - S) / LL_RES))
    T0 = from_origin(W, N, LL_RES, LL_RES)
    ll = np.full((ny, nx), np.nan, np.float32)
    tiles = [(f"NCEI_ninth_Topobathy_2014_8483/FL/ncei19_{k}_2020v1.tif", 2) for k in CUDEM_NINTH]
    tiles += [(f"NCEI_third_Topobathy_2014_8580/FL/ncei13_{k}_2020v1.tif", None) for k in CUDEM_THIRD]
    env = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif"}
    with rasterio.Env(**env):
        for rel, ov in tiles:
            kw = {"OVERVIEW_LEVEL": ov} if ov is not None else {}
            with rasterio.open("/vsicurl/" + CUDEM + rel, **kw) as d:
                a = d.read(1, masked=True).filled(np.nan).astype(np.float32)
                part = np.full_like(ll, np.nan)
                reproject(a, part, src_transform=d.transform, src_crs=d.crs, dst_transform=T0, dst_crs="EPSG:4269",
                          resampling=Resampling.average, src_nodata=np.nan, dst_nodata=np.nan)
                m = np.isnan(ll) & ~np.isnan(part)
                ll[m] = part[m]
            print(f"  {rel.rsplit('/', 1)[-1]}: {int(m.sum()):,} cells")
    # The far south-west corner of the Gulf has no tile: fill it from the nearest cell.
    idx = distance_transform_edt(np.isnan(ll), return_distances=False, return_indices=True)
    ll = ll[tuple(idx)]
    b = transform_bounds("EPSG:4269", CRS, W, S, E, N)
    R = DEM_RES_FT
    x0 = math.ceil(b[0] / R) * R + 3000
    x1 = math.floor(b[2] / R) * R - 3000
    y0 = math.ceil(b[1] / R) * R + 3000
    y1 = math.floor(b[3] / R) * R - 3000
    w, h = int((x1 - x0) / R), int((y1 - y0) / R)
    z = np.full((h, w), np.nan, np.float32)
    reproject(ll, z, src_transform=T0, src_crs="EPSG:4269", dst_transform=from_origin(x0, y1, R, R), dst_crs=CRS,
              resampling=Resampling.average)
    z = (z / 0.3048)[:, GULF_CROP_COLS:]
    x0 += GULF_CROP_COLS * R
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="GTiff", width=z.shape[1], height=z.shape[0], count=1, dtype="float32",
                       crs=CRS, transform=from_origin(x0, y1, R, R), compress="deflate", predictor=3, tiled=True,
                       zlevel=9) as d:
        d.write(z.astype(np.float32), 1)


# ---------------------------------------------------------------- the open water and the mesh
def water_domain(z: np.ndarray):
    """Open water joined to the Gulf: narrow channels and small islands dropped."""
    from scipy import ndimage as nd

    k = nd.iterate_structure(nd.generate_binary_structure(2, 1), 2)
    w = nd.binary_opening(z < 0.0, k)
    lab, n = nd.label(w)
    dom = lab == (np.argmax(nd.sum(w, lab, range(1, n + 1))) + 1)
    holes = nd.binary_fill_holes(dom) & ~dom
    hl, hn = nd.label(holes)
    hs = nd.sum(holes, hl, range(1, hn + 1))
    small = np.isin(hl, np.flatnonzero(hs * DEM_RES_FT**2 * 0.0929 < 0.5e6) + 1)
    return dom | small


def build_mesh(z: np.ndarray, T, port_xy: tuple[float, float]):
    import meshkit
    import rasterio.features
    from shapely.geometry import Point, Polygon, box, shape

    dom = water_domain(z)
    polys = [shape(g) for g, v in rasterio.features.shapes(dom.astype("uint8"), mask=dom, transform=T) if v == 1]
    P = max(polys, key=lambda p: p.area).simplify(250, preserve_topology=True).buffer(0)
    if P.geom_type != "Polygon":
        P = max(P.geoms, key=lambda p: p.area)
    holes = [h for h in P.interiors if Polygon(h).area > 0.5e6 / 0.0929]
    P = Polygon(P.exterior, holes)
    points: list[tuple[float, float]] = []
    paths: list[dict] = []

    def add(cs, kind: str) -> None:
        cs = list(cs)[:-1]
        i0 = len(points)
        points.extend((float(a), float(b)) for a, b in cs)
        paths.append({"vertices": list(range(i0, len(points))), "kind": kind, "closed": True})

    add(P.exterior.coords, "outer")
    for h in P.interiors:
        add(h.coords, "hole")
    bay = box(BAY_X, 1.0e6, 6.0e5, 1.4e6)
    port = Point(*port_xy).buffer(PORT_RADIUS_FT)
    regions = [{"ring": [list(c) for c in bay.exterior.coords[:-1]], "size": BAY_FT},
               {"ring": [list(c) for c in port.exterior.coords[:-1]], "size": PORT_FT}]
    # MeshKit samples the terrain at cell centres; pad a cell so the outline's corners are inside.
    zf = np.pad(np.where(np.isfinite(z), z, 50.0), 2, mode="edge")
    raster = {"heights": np.ascontiguousarray(zf[::-1].astype("float64")),
              "origin": [T.c - 1.5 * T.a, T.f + T.e * (z.shape[0] + 1.5)], "spacing": [T.a, -T.e]}
    request = {
        "points": np.asarray(points), "paths": paths,
        "options": {"maximum_size": MAX_FT, "minimum_target": PORT_FT * 0.75, "minimum_angle_degrees": 28,
                    "terrain_tolerance": TERRAIN_TOL_FT, "smoothing_passes": 2, "strict_sizing": False,
                    "terrain_policy": {"mode": "target_size", "reference_size": BAY_FT, "maximum_tolerance": 4 * TERRAIN_TOL_FT},
                    "coarsen_passes": 3},
        "metadata": {"horizontal_metres_per_unit": 0.3048, "vertical_metres_per_unit": 0.3048, "crs": CRS,
                     "description": "Tampa Bay and the Gulf shelf (Saturday-SWMM example)"},
        "size_field": {"near_size": NEAR_FT, "gradation": 0.15, "max_size": MAX_FT, "regions": regions},
    }
    t0 = time.time()
    res = meshkit.run(request, raster=raster, provider_identity="NOAA NCEI CUDEM topobathy")
    rep = res.report
    verts = np.array(res.vertices, copy=True)
    tris = np.array(res.cells, copy=True)[np.array(res.cell_types) == 3][:, :3].astype(np.int64)
    if not len(tris):
        raise SystemExit(f"MeshKit: {rep.get('status')} {rep.get('message')}")
    print(f"  MeshKit {meshkit.__version__}: {rep.get('status')} in {time.time() - t0:.0f} s, "
          f"{P.area * 0.0929 / 1e6:,.0f} km² of water")
    # Counter-clockwise triangles.
    p = verts[tris, :2]
    cr = (p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 2, 0] - p[:, 0, 0]) * (p[:, 1, 1] - p[:, 0, 1])
    tris = np.where((cr < 0)[:, None], tris[:, [0, 2, 1]], tris)
    return verts, tris


def boundary_edges(tris: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Exterior edges as (triangle, OpenSWMM local edge, va, vb); edge k is opposite vertex k."""
    occ: dict[tuple[int, int], list[tuple[int, int, int, int]]] = {}
    for ti, (a, b, c) in enumerate(tris):
        for k, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, k, int(p), int(q)))
    return sorted(v[0] for v in occ.values() if len(v) == 1)


# ---------------------------------------------------------------- the model
def fmt_dt(s: str) -> tuple[str, str]:
    d, t = s.split(" ")
    y, m, dd = d.split("-")
    return f"{m}/{dd}/{y}", t


def write_2dm(path: Path, verts, tris, n, level: float, edges, sea: set, port: set) -> None:
    zc = verts[tris, 2].mean(axis=1)
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n")
        f.write(";; Generated by scripts/build_tampa_bay_piney_point_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2237\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {nn:.3f}\n" for (a, b, c), nn in zip(tris, n))
        # The bay starts full to the tide's level at the start, not dry.
        f.write("\n[2D_INITIAL_HGL]\n;; TRI    WATER_SURFACE_ELEVATION (ft)\n")
        f.writelines(f"{i} {level:.2f}\n" for i in np.flatnonzero(zc < level))
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        for ti, k, _, _ in edges:
            bc = "TS_STAGE TIDE" if (ti, k) in sea else "TS_FLOW PINEY_POINT" if (ti, k) in port else "WALL"
            f.write(f"{ti} {k} {bc}\n")


def inp_text(tide: list, port_edges: list, port_len_m: float, gauge_xy: tuple[float, float], aoi) -> str:
    sd, st_ = fmt_dt(START)
    ed, et = fmt_dt(END)
    L: list[str] = []
    L += ["[TITLE]",
          "Piney Point, spring 2021: about 28 million ft³ of wastewater pumped into Tampa Bay at Port Manatee,",
          "carried by the tides. NOAA CUDEM topobathy, NOAA Clearwater Beach tide. A demonstration built from public data.", ""]
    L += ["[OPTIONS]", ";;Option             Value",
          "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE",
          "LINK_OFFSETS         DEPTH", "MIN_SLOPE            0", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
          f"START_DATE           {sd}", f"START_TIME           {st_}",
          f"REPORT_START_DATE    {sd}", f"REPORT_START_TIME    {st_}",
          f"END_DATE             {ed}", f"END_TIME             {et}",
          "SWEEP_START          01/01", "SWEEP_END            12/31", "DRY_DAYS             0",
          f"REPORT_STEP          {REPORT_STEP}", "WET_STEP             00:05:00", "DRY_STEP             00:05:00",
          "ROUTING_STEP         0:00:05", "RULE_STEP            00:00:00", "THREADS              4", ""]
    L += ["[POLLUTANTS]", ";;Name           Units  Crain  Cgw    Crdii  Kdecay SnowOnly Co-Pollutant Co-Frac Cdwf Cinit",
          f"{POLLUTANT:<16} MG/L   0      0      0      0      NO       *            0       0    0", ""]
    # OpenSWMM needs one node; this one marks Port Manatee and carries no flow.
    L += ["[OUTFALLS]", ";;Name                 Elevation  Type       Stage Data       Gated    Route To",
          "Port_Manatee           -20        TIMESERIES TIDE             NO", ""]
    L += ["[TIMESERIES]", ";;Name  Date        Time   Value",
          f";; NOAA CO-OPS {TIDE_STATION} Clearwater Beach, FL: verified 6-minute water level, ft NAVD88 (LST)"]
    for t, v in tide:
        d, hm = fmt_dt(t)
        L.append(f"TIDE  {d}  {hm}  {v:.3f}")
    L += [";", f";; The Piney Point release at Port Manatee, cfs, shared over {len(port_edges)} shore edges "
          f"({port_len_m:.0f} m): OpenSWMM's 2D flow boundary takes a flow per metre of edge, negative into the mesh"]
    for t, q in RELEASE:
        d, hm = fmt_dt(t)
        L.append(f"PINEY_POINT  {d}  {hm}  {-q / port_len_m:.5f}")
    L += ["", "[REPORT]", "INPUT      NO", "CONTROLS   NO", "SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL", ""]
    L += ["[MAP]", f"DIMENSIONS {aoi[0]:.0f} {aoi[1]:.0f} {aoi[2]:.0f} {aoi[3]:.0f}", "Units      Feet", ""]
    L += ["[COORDINATES]", ";;Node                 X-Coord            Y-Coord", f"Port_Manatee           {gauge_xy[0]:<18.1f} {gauge_xy[1]:.1f}", ""]
    L += ["[2D_OPTIONS]", ";;Parameter            Value", "REPORT_2D              YES",
          f"OUTPUT_FILE            {NAME}.2d.h5", "RAINFALL_MODE          NONE",
          ";; Spreading of the release on top of the mesh's own mixing, m²/s",
          "DISPERSION             1.0",
          "REPORT_2D_VARIABLES    DEPTH VELOCITY SPECIES ENVELOPES",
          "DRY_DEPTH              0.003", "MAX_TIMESTEP           30",
          "CELL_CLOSURE           VFR", "FACE_RECONSTRUCTION    VFR_FACE", ""]
    L += ["[2D_BOUNDARY_QUALITY]", ";; TRI  EDGE  POLLUTANT  CONC: the release enters at 1 mg/L, so the map shows the share of Piney Point water"]
    L += [f"{ti} {k} {POLLUTANT} 1" for ti, k in port_edges]
    L += ["", "[2D_MESH_FILE]", ";; FILE  <path relative to this .inp, or absolute>", f"FILE  {NAME}.2dm", ""]
    return "\n".join(L).rstrip() + "\n"


def run(inp: Path) -> None:
    from openswmm.engine import Solver

    t0 = last = time.time()
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        while True:
            el = s.step()
            if not el or el.total_seconds() <= 0:
                break
            if time.time() - last > 300:
                last = time.time()
                print(f"  {el} simulated, {time.time() - t0:.0f} s", flush=True)
    print(f"  ran {inp.relative_to(REPO)} in {time.time() - t0:.0f} s")


def check_tides(verts, tris) -> None:
    """The model's tide at the bay's gauges against NOAA's, from the finished run."""
    import h5py
    from pyproj import Transformer

    stations = {"8726384": (-82.5621, 27.6387), "8726520": (-82.6269, 27.7606), "8726607": (-82.5528, 27.8578), "8726674": (-82.4250, 27.9228)}
    tr = Transformer.from_crs("EPSG:4326", CRS, always_xy=True)
    cx, cy = verts[tris, 0].mean(axis=1), verts[tris, 1].mean(axis=1)
    with h5py.File(OUT / f"{NAME}.2d.h5") as f:
        head = f["Mesh2_face_head"][:] / 0.3048  # the file is SI
        days = f["time"][:]
    from datetime import datetime, timedelta

    times = [(datetime(1899, 12, 30) + timedelta(days=float(d))).strftime("%Y-%m-%d %H:%M") for d in days]
    for st, (lon, lat) in stations.items():
        x, y = tr.transform(lon, lat)
        i = int(np.argmin((cx - x) ** 2 + (cy - y) ** 2))
        obs = dict(map(tuple, json.loads((OUT / "site-data" / f"noaa_{st}_tide.json").read_text())["rows"]))
        pairs = [(head[k, i], obs[t]) for k, t in enumerate(times) if t in obs and k >= 24]
        m, o = np.array(pairs).T
        print(f"  {CHECK_STATIONS[st]}: model range {m.max() - m.min():.2f} ft vs {o.max() - o.min():.2f} ft, "
              f"RMS difference {np.sqrt(np.mean((m - m.mean() - o + o.mean()) ** 2)):.2f} ft (means removed)")


def package() -> None:
    """Package the finished run for the browser viewer, via scripts/build_viewer_2d_example.py.

    The web copy keeps every WEB_EVERY-th hour (the desktop run reports hourly): the 2D results
    are thinned to those hours, and the 1D results (one marker node) come from a quick run of
    the model without its mesh at that report step, so the two line up period for period.
    """
    import subprocess
    import tempfile

    import h5py
    from openswmm.engine import Solver

    step = f"{WEB_EVERY:02d}:00:00"
    with tempfile.TemporaryDirectory() as td:
        t = Path(td)
        text = re.sub(r"(?m)^REPORT_STEP\s+\S+", f"REPORT_STEP          {step}", (OUT / f"{NAME}.inp").read_text())
        (t / f"{NAME}.inp").write_text(text)
        shutil.copy(OUT / f"{NAME}.2dm", t / f"{NAME}.2dm")
        shutil.copy(OUT / "saturday-swmm-project.json", t / "saturday-swmm-project.json")
        # 1D only: drop the 2D sections.
        one_d = re.sub(r"(?ms)^\[2D_[A-Z_]+\].*?(?=^\[|\Z)", "", text)
        (t / "oned.inp").write_text(one_d)
        with Solver(str(t / "oned.inp"), str(t / f"{NAME}.rpt"), str(t / f"{NAME}.out")) as s:
            while (el := s.step()) and el.total_seconds() > 0:
                pass
        # The 2D results at the same hours: period k of the file is k + 1 hours in.
        with h5py.File(OUT / f"{NAME}.2d.h5") as src, h5py.File(t / f"{NAME}.2d.h5", "w") as dst:
            n = int(src["time"].shape[0])
            keep = np.arange(WEB_EVERY - 1, n, WEB_EVERY)

            def copy(name, obj):
                if isinstance(obj, h5py.Dataset):
                    data = obj[keep] if obj.ndim and obj.shape[0] == n else obj[()]
                    ds = dst.create_dataset(name, data=data)
                    for k, v in obj.attrs.items():
                        ds.attrs[k] = v
                elif isinstance(obj, h5py.Group):
                    g = dst.require_group(name)
                    for k, v in obj.attrs.items():
                        g.attrs[k] = v

            src.visititems(copy)
            for k, v in src.attrs.items():
                dst.attrs[k] = v
        subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(t), str(VIEWER),
                        "tampa-bay-piney-point"], check=True)


def write_gis(port_xy_ll: tuple[float, float]) -> None:
    gdir = VIEWER / "gis"
    gdir.mkdir(parents=True, exist_ok=True)
    pts = [("Port Manatee: the release", *port_xy_ll), ("Piney Point gypsum stacks", -82.5254, 27.6266)]
    pts += [(f"NOAA tide gauge: {CHECK_STATIONS[s]}", lon, lat) for s, (lon, lat) in
            {"8726384": (-82.5621, 27.6387), "8726520": (-82.6269, 27.7606), "8726607": (-82.5528, 27.8578), "8726674": (-82.4250, 27.9228)}.items()]
    pts.append(("NOAA tide gauge: Clearwater Beach (Gulf boundary)", -82.8317, 27.9783))
    (gdir / "places.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"name": n}, "geometry": {"type": "Point", "coordinates": [round(x, 5), round(y, 5)]}}
        for n, x, y in pts]}))


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if "--package-only" in sys.argv:
        package()
        return 0
    import rasterio
    from pyproj import Transformer

    src = OUT / "site-data"
    dem = src / "cudem_topobathy_150ft.tif"
    if FETCH or not dem.exists():
        fetch_dem(dem)
        print(f"  topobathy: {dem.stat().st_size / 1e6:.1f} MB")
    if FETCH or not (src / f"noaa_{TIDE_STATION}_tide.json").exists():
        fetch_tides(src)
    with rasterio.open(dem) as d:
        z = d.read(1).astype(np.float64)
        T = d.transform
    port_xy = Transformer.from_crs("EPSG:4326", CRS, always_xy=True).transform(*PORT)
    verts, tris = build_mesh(z, T, port_xy)
    edges = boundary_edges(tris)
    X0, Y0 = verts[:, 0].min(), verts[:, 1].min()
    X1, Y1 = verts[:, 0].max(), verts[:, 1].max()
    sea: set[tuple[int, int]] = set()
    port: list[tuple[int, int, float]] = []
    for ti, k, a, b in edges:
        mx, my = (verts[a, :2] + verts[b, :2]) / 2
        zb = (verts[a, 2] + verts[b, 2]) / 2
        # The Gulf: the west side and the north and south ends out on the shelf.
        if (abs(mx - X0) < 1 or abs(my - Y0) < 1 or abs(my - Y1) < 1) and zb < -3:
            sea.add((ti, k))
        if math.dist((mx, my), port_xy) < PORT_EDGE_FT and zb < -3:
            port.append((ti, k, math.dist(verts[a, :2], verts[b, :2]) * 0.3048))
    if not port:
        raise SystemExit("no shore edge at Port Manatee to take the release")
    cx, cy = verts[tris, 0].mean(axis=1), verts[tris, 1].mean(axis=1)
    from scipy.spatial import cKDTree

    st = np.array(sorted({e[0] for e in sea}))
    dist, _ = cKDTree(np.c_[cx[st], cy[st]]).query(np.c_[cx, cy])
    n = np.where(dist < SPONGE_FT, SPONGE_N, WATER_N)
    tide = [r for r in json.loads((src / f"noaa_{TIDE_STATION}_tide.json").read_text())["rows"] if START <= r[0] <= END]
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles; {len(sea)} Gulf edges, {len(port)} release edges")
    write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, tide[0][1], edges, sea, {(a, b) for a, b, _ in port})
    port_len = sum(e[2] for e in port)
    (OUT / f"{NAME}.inp").write_text(inp_text(tide, [(a, b) for a, b, _ in port], port_len, port_xy, (X0, Y0, X1, Y1)))
    import pyproj

    (OUT / "saturday-swmm-project.json").write_text(json.dumps({
        "crs": CRS, "crs_proj4": pyproj.CRS(CRS).to_proj4(), "crs_source": "user"}, indent=2) + "\n")
    write_gis(PORT)
    if RUN:
        run(OUT / f"{NAME}.inp")
    if (OUT / f"{NAME}.2d.h5").exists():
        check_tides(verts, tris)
    if PACKAGE:
        package()
    return 0


if __name__ == "__main__":
    sys.exit(main())
