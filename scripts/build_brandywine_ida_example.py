"""Build the East Branch Brandywine river channel example: Hurricane Ida's flood through Downingtown.

    python scripts/build_brandywine_ida_example.py            # build from cached data, run, package
    python scripts/build_brandywine_ida_example.py --no-run   # write the model, skip the run

A 2D-only model of the East Branch Brandywine Creek from Downingtown down to the USGS gauge
below it, made to show river channel meshing (bank-following quadrilaterals, December 2026):

* Creek line: USGS NHD flowlines (hydro.nationalmap.gov, layer 6), East Branch Brandywine Creek.
* Terrain: USGS 3DEP elevation (The National Map 3DEPElevation image service, NAVD88) at 5 ft in
  EPSG:2272 (Pennsylvania South, US ft) (``site-data/dem.tif``, feet).
* Flow: USGS 01480870 East Branch Brandywine Creek below Downingtown, instantaneous discharge
  for 1 to 2 September 2021 (Ida's remnants; the gauge's record peak, 21,000 cfs at 23:45 EDT).

The channel is meshed the way the app's River channels panel does it (MeshGenerateService with a
centerline and a width): the NHD line is moved onto the middle of the lidar's flat water surface
and the width read off it at each station, the channel gets quads 4 across with its own
Manning's n (0.035), its bed is cut 4 ft below the lidar water surface (a parabola across) and it
starts full to that surface. Everything else is triangles (n 0.06, wooded and built-up valley floor).

Assumed, not measured: the bed depth and both roughness values, and the gauge's flow used as the
inflow at the top of the reach (the gauge is at the bottom; the 2.4 square miles between add
little). The flood plain is walled at the model's sides, 1,500 ft out from the creek. Normal
depth out of the bottom edge. Screening only, not engineering work.
"""

from __future__ import annotations

import json
import math
import os
import shutil
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

NAME = "Brandywine_Ida"
OUT = REPO / "examples" / NAME
SITE = OUT / "site-data"
VIEWER = REPO / "frontend" / "public" / "examples" / "brandywine-ida"
RUN = "--no-run" not in sys.argv
CRS = "EPSG:2272"
GAUGE = "01480870"
GAUGE_LL = (-75.6732715, 39.9687191)
TOP_LL = (-75.6912, 39.9905)  # where the model starts: below the Lincoln Highway bridge in Downingtown
START, END = "2021-09-01 16:00", "2021-09-02 06:00"  # EDT
REPORT_STEP = "00:10:00"
HALF_FT = float(os.environ.get("HALF_FT", 1200))  # flood plain each side of the creek
MAX_FT, MIN_FT = float(os.environ.get("MAX_FT", 80)), float(os.environ.get("MIN_FT", 40))
DEM_FT = 5.0
CHANNEL_N, PLAIN_N = 0.035, 0.06
BED_FT = 4.0
ACROSS = int(os.environ.get("ACROSS", 4))
EDGE_SLOPE = 0.002
INFLOW_ABOVE_FT = 12.0  # the inflow is shared over the top edge where the ground is this far above the creek


def get(url: str, params: dict, dest: Path) -> Path:
    if dest.exists():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params), headers={"User-Agent": "saturday-swmm-example-builder"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                dest.write_bytes(r.read())
            return dest
        except Exception as e:  # 3DEP's gateway 502s now and then
            if attempt == 3:
                raise
            print(f"  retry {dest.name}: {e}")
            time.sleep(3 * (attempt + 1))
    return dest


def to_xy():
    import pyproj

    return pyproj.Transformer.from_crs("EPSG:4326", CRS, always_xy=True).transform


# ---------------------------------------------------------------- creek line
def creek_line() -> list[tuple[float, float]]:
    """The NHD flowline from TOP_LL down to the gauge, chained upstream to downstream, in feet."""
    lon0, lat0 = min(TOP_LL[0], GAUGE_LL[0]) - 0.01, min(TOP_LL[1], GAUGE_LL[1]) - 0.01
    lon1, lat1 = max(TOP_LL[0], GAUGE_LL[0]) + 0.01, max(TOP_LL[1], GAUGE_LL[1]) + 0.01
    f = get("https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/6/query", {
        "geometry": f"{lon0},{lat0},{lon1},{lat1}", "geometryType": "esriGeometryEnvelope", "inSR": 4326,
        "spatialRel": "esriSpatialRelIntersects", "where": "gnis_name = 'East Branch Brandywine Creek'",
        "outFields": "gnis_name", "outSR": 4326, "f": "geojson"}, SITE / "nhd_flowlines.geojson")
    T = to_xy()
    segs = [[T(x, y) for x, y in ft["geometry"]["coordinates"]] for ft in json.loads(f.read_text())["features"]]
    # NHD draws each piece downstream; chain them end to start.
    starts = {tuple(np.round(s[0], 1)): s for s in segs}
    ends = {tuple(np.round(s[-1], 1)) for s in segs}
    head = next(s for s in segs if tuple(np.round(s[0], 1)) not in ends)
    line = list(head)
    while (nxt := starts.get(tuple(np.round(line[-1], 1)))) is not None and nxt is not head:
        line += nxt[1:]
        head = nxt
    line = np.asarray(line)
    a = np.argmin(np.hypot(*(line - np.asarray(T(*TOP_LL))).T))
    b = np.argmin(np.hypot(*(line - np.asarray(T(*GAUGE_LL))).T))
    return [tuple(p) for p in line[a : b + 1]]


# ---------------------------------------------------------------- terrain
def fetch_dem(bounds: tuple[float, float, float, float]) -> Path:
    """3DEP at DEM_FT over ``bounds`` (feet), written in feet."""
    import rasterio

    path = SITE / "dem.tif"
    if path.exists():
        return path
    x0, y0, x1, y1 = bounds
    w, h = math.ceil((x1 - x0) / DEM_FT), math.ceil((y1 - y0) / DEM_FT)
    raw = get("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage", {
        "bbox": f"{x0},{y0},{x0 + w * DEM_FT},{y0 + h * DEM_FT}", "bboxSR": 2272, "imageSR": 2272, "size": f"{w},{h}",
        "format": "tiff", "pixelType": "F32", "noData": -9999, "interpolation": "RSP_BilinearInterpolation",
        "f": "image"}, SITE / "dem_m.tif")
    with rasterio.open(raw) as s:
        z = s.read(1, masked=True).filled(np.nan)
        prof = s.profile
    z = np.where(np.isfinite(z) & (z > -1000), z / 0.3048, -9999.0).astype("float32")
    prof.update(dtype="float32", nodata=-9999, compress="deflate", predictor=3)
    with rasterio.open(path, "w", **prof) as d:
        d.write(z, 1)
    raw.unlink()
    return path


def sampler(dem: Path):
    import rasterio

    with rasterio.open(dem) as s:
        z = s.read(1, masked=True).filled(np.nan)
        T = s.transform

    def at(xs, ys):
        c = (np.asarray(xs) - T.c) / T.a - 0.5
        r = (np.asarray(ys) - T.f) / T.e - 0.5
        c0 = np.clip(np.floor(c).astype(int), 0, z.shape[1] - 2)
        r0 = np.clip(np.floor(r).astype(int), 0, z.shape[0] - 2)
        tx, ty = np.clip(c - c0, 0, 1), np.clip(r - r0, 0, 1)
        return ((z[r0, c0] * (1 - tx) + z[r0, c0 + 1] * tx) * (1 - ty)
                + (z[r0 + 1, c0] * (1 - tx) + z[r0 + 1, c0 + 1] * tx) * ty)

    return at


def fit_to_water(line, at, step: float = 50.0, reach: float = 120.0, tol: float = 0.15):
    """Move the NHD line onto the middle of the lidar's flat water surface and read its width.

    Lidar doesn't see through water: the DEM is flattened across a creek, so at each station the
    run of ground within ``tol`` ft of the lowest point near the line is the water."""
    from app.services import river_channels as rc

    n = max(3, round(rc.length(line) / step))
    st = np.asarray(rc.resample(line, n + 1))
    d = np.gradient(st, axis=0)
    d /= np.hypot(*d.T)[:, None]
    nrm = np.stack([-d[:, 1], d[:, 0]], axis=1)
    k = np.arange(-reach, reach + 0.1, DEM_FT / 2)
    mids, widths = [], []
    for p, nv in zip(st, nrm):
        xs, ys = p[0] + nv[0] * k, p[1] + nv[1] * k
        z = at(xs, ys)
        near = np.abs(k) <= 60
        i0 = np.flatnonzero(near)[np.nanargmin(z[near])]
        lo, hi = i0, i0
        while lo > 0 and abs(z[lo - 1] - z[i0]) < tol:
            lo -= 1
        while hi < len(k) - 1 and abs(z[hi + 1] - z[i0]) < tol:
            hi += 1
        widths.append(k[hi] - k[lo])
        mids.append((k[hi] + k[lo]) / 2)
    widths = np.clip(np.asarray(widths), 30, 160)
    mids = np.asarray(mids)
    ker = np.ones(7) / 7
    sm = lambda v: np.convolve(np.pad(v, 3, mode="edge"), ker, mode="valid")  # noqa: E731
    center = st + nrm * sm(mids)[:, None]
    return [tuple(p) for p in center], float(np.median(sm(widths)))


# ---------------------------------------------------------------- the model
def fmt(t: datetime) -> tuple[str, str]:
    return t.strftime("%m/%d/%Y"), t.strftime("%H:%M:%S")


def flows() -> list[tuple[datetime, float]]:
    f = get("https://nwis.waterservices.usgs.gov/nwis/iv/", {
        "format": "json", "sites": GAUGE, "parameterCd": "00060",
        "startDT": "2021-09-01T00:00-04:00", "endDT": "2021-09-02T12:00-04:00"}, SITE / f"usgs_{GAUGE}_iv.json")
    v = json.loads(f.read_text())["value"]["timeSeries"][0]["values"][0]["value"]
    rows = [(datetime.fromisoformat(r["dateTime"][:16]), float(r["value"])) for r in v]
    t0, t1 = datetime.fromisoformat(START), datetime.fromisoformat(END)
    return [(t, q) for t, q in rows if t0 <= t <= t1]


def main() -> int:
    from shapely.geometry import LineString, Polygon

    from app.services import river_channels as rc
    from app.services.inp_model_service import inp_model_service
    from app.services.mesh_generate_service import MeshGenerateService
    from app.services.twod_mesh_service import cell_edge_vertices

    OUT.mkdir(parents=True, exist_ok=True)
    nhd = creek_line()
    corridor = LineString(nhd).buffer(HALF_FT, cap_style=2, join_style=1).simplify(20)
    bx = corridor.bounds
    dem = fetch_dem((bx[0] - 200, bx[1] - 200, bx[2] + 200, bx[3] + 200))
    at = sampler(dem)
    center, width = fit_to_water(nhd, at)
    print(f"creek: {rc.length(nhd):,.0f} ft of NHD line, lidar water {width:.0f} ft wide (median)")
    # The area: the corridor around the fitted creek, its ends square across the valley.
    area = LineString(center).buffer(HALF_FT, cap_style=2, join_style=1).simplify(20)
    if not isinstance(area, Polygon):
        raise SystemExit("the corridor isn't one piece")
    ring = list(area.exterior.coords)[:-1]
    # Run the creek a little past both ends so the channel reaches the edge.
    c = np.asarray(center)
    ext = lambda a, b: tuple(a + (a - b) / np.hypot(*(a - b)) * 100.0)  # noqa: E731
    center_x = [ext(c[0], c[1])] + center + [ext(c[-1], c[-2])]

    ch = rc.from_dict({"name": "East Branch Brandywine Creek", "centerline": center_x, "width": width,
                       "mannings_n": CHANNEL_N, "depth": BED_FT, "shape": "parabolic", "across": ACROSS, "start_full": True})
    t0 = time.time()
    mesh = MeshGenerateService().build(
        polygon=ring, max_size=MAX_FT, min_size=MIN_FT, mannings_n=PLAIN_N, dem_path=dem, terrain_tolerance=float(os.environ.get("TOL", 0)),
        horizontal_unit="ft", vertical_unit="ft", crs=CRS, channels=[ch])
    nt = len(mesh.triangles)
    print(f"mesh in {time.time() - t0:.0f} s: {len(mesh.vertices):,} vertices, {nt:,} triangles, {len(mesh.quads):,} channel quads, "
          f"bed cut up to {mesh.deepest_cut:.1f} ft; repairs {mesh.report.get('channel_repairs')}")
    for w in mesh.warnings:
        print("  warning:", w)

    # Boundary sides: which cells' sides are on the outside, and on which end of the valley.
    cells = [tuple(t[:3]) for t in mesh.triangles] + [tuple(q[:4]) for q in mesh.quads]
    occ: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for ci, vs in enumerate(cells):
        for k, (a, b) in enumerate(cell_edge_vertices(vs)):
            occ.setdefault((min(a, b), max(a, b)), []).append((ci, k))
    V = np.asarray(mesh.vertices)
    c0, c1 = np.asarray(center_x[1]), np.asarray(center_x[-2])
    d0 = (c0 - np.asarray(center_x[2])) / np.hypot(*(c0 - np.asarray(center_x[2])))
    d1 = (c1 - np.asarray(center_x[-3])) / np.hypot(*(c1 - np.asarray(center_x[-3])))
    zw_top, zw_bot = float(at([c0[0]], [c0[1]])[0]), float(at([c1[0]], [c1[1]])[0])
    inflow, outflow = [], []
    for (a, b), users in occ.items():
        if len(users) != 1:
            continue
        m = (V[a, :2] + V[b, :2]) / 2
        L = float(np.hypot(*(V[a, :2] - V[b, :2])))
        if np.dot(m - c0, d0) > -25 and np.hypot(*(m - c0)) <= HALF_FT + 50:
            zb = (V[a, 2] + V[b, 2]) / 2
            if zb < zw_top + INFLOW_ABOVE_FT:
                inflow.append((users[0], L, max(0.5, zw_top + INFLOW_ABOVE_FT - zb)))
        elif np.dot(m - c1, d1) > -25 and np.hypot(*(m - c1)) <= HALF_FT + 50:
            outflow.append(users[0])
    if not inflow or not outflow:
        raise SystemExit(f"ends not found: {len(inflow)} inflow, {len(outflow)} outflow sides")
    # OpenSWMM's flow boundary is a flow per metre of side, negative into the mesh. Share the
    # gauge's flow by conveyance (depth below the inflow level ^ 5/3) over a few bands.
    conv = np.array([e[2] ** (5 / 3) for e in inflow])
    nb = min(4, len(inflow))
    cuts = np.quantile(conv, np.linspace(0, 1, nb + 1))
    band = np.clip(np.searchsorted(cuts, conv, side="right") - 1, 0, nb - 1)
    ks = [float(conv[band == i].mean()) if (band == i).any() else 0.0 for i in range(nb)]
    total = float(sum(e[1] * 0.3048 * ks[i] for e, i in zip(inflow, band)))
    print(f"inflow over {len(inflow)} sides ({sum(e[1] for e in inflow):,.0f} ft), normal depth out over {len(outflow)}")

    q = flows()
    print(f"USGS {GAUGE}: {len(q)} readings, peak {max(v for _, v in q):,.0f} cfs")

    # The model: a node OpenSWMM needs (the gauge, no flow) and the 2D surface, written by the app.
    sd, st = fmt(datetime.fromisoformat(START))
    ed, et = fmt(datetime.fromisoformat(END))
    T = to_xy()
    gx, gy = T(*GAUGE_LL)
    L = ["[TITLE]", "East Branch Brandywine Creek through Downingtown in Hurricane Ida (1-2 September 2021).",
         "River channel meshed with bank-following quads. USGS 3DEP lidar, NHD creek line, USGS 01480870 flows.", "",
         "[OPTIONS]", "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE",
         "LINK_OFFSETS         DEPTH", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
         f"START_DATE           {sd}", f"START_TIME           {st}", f"REPORT_START_DATE    {sd}", f"REPORT_START_TIME    {st}",
         f"END_DATE             {ed}", f"END_TIME             {et}", "SWEEP_START          01/01", "SWEEP_END            12/31",
         "DRY_DAYS             0", f"REPORT_STEP          {REPORT_STEP}", "WET_STEP             00:05:00", "DRY_STEP             00:05:00",
         "ROUTING_STEP         0:00:05", "INERTIAL_DAMPING     PARTIAL", "NORMAL_FLOW_LIMITED  BOTH", "VARIABLE_STEP        0.75",
         "MIN_SURFAREA         12.566", "THREADS              4", "",
         "[OUTFALLS]", ";;Name            Elevation  Type   Stage Data  Gated", "USGS_01480870     180        FREE               NO", "",
         "[TIMESERIES]", f";; USGS {GAUGE} East Branch Brandywine Creek below Downingtown, PA: instantaneous discharge (cfs, EDT),",
         ";; as flow per metre of the inflow sides (negative into the mesh), shared over 4 conveyance bands"]
    for i, k in enumerate(ks):
        for t, v in q:
            d, h = fmt(t)
            L.append(f"IDA_Q{i + 1}  {d}  {h[:5]}  {-v * k / total:.4f}")
    L += ["", "[REPORT]", "INPUT      NO", "CONTROLS   NO", "NODES ALL", "LINKS ALL", "",
          "[MAP]", f"DIMENSIONS {bx[0]:.0f} {bx[1]:.0f} {bx[2]:.0f} {bx[3]:.0f}", "Units      Feet", "",
          "[COORDINATES]", ";;Node            X-Coord            Y-Coord", f"USGS_01480870     {gx:.2f}  {gy:.2f}", ""]
    inp = OUT / f"{NAME}.inp"
    inp.write_text("\n".join(L) + "\n")
    inp_model_service.write_2d_mesh(
        inp, vertices=mesh.vertices, triangles=mesh.triangles, quads=mesh.quads, initial_hgl=mesh.initial_hgl,
        output_file=f"{NAME}.2d.h5", dry_depth=0.003, report_2d=True, replace=True)
    # Boundary sides, then 2D options the app doesn't write.
    rows = [f"{ci} {k} TS_FLOW IDA_Q{band[j] + 1}" for j, ((ci, k), _, _) in enumerate(inflow)]
    rows += [f"{ci} {k} NORMAL_FLOW {EDGE_SLOPE}" for ci, k in outflow]
    text = inp.read_text()
    text = text.replace("[2D_OPTIONS]\n", "[2D_OPTIONS]\nRAINFALL_MODE             NONE\n", 1)
    text = text.rstrip() + "\n\n[2D_BOUNDARY_CONDITIONS]\n;; CELL  EDGE  TYPE  PARAM_1\n" + "\n".join(rows) + "\n"
    inp.write_text(text)
    import pyproj

    (OUT / "saturday-swmm-project.json").write_text(json.dumps({
        "crs": CRS, "crs_proj4": pyproj.CRS(CRS).to_proj4(), "crs_source": "user"}, indent=2) + "\n")
    (OUT / "ATTRIBUTION.md").write_text(
        "# East Branch Brandywine Creek in Hurricane Ida\n\n"
        "Built from public data by scripts/build_brandywine_ida_example.py (Saturday-SWMM), December 2026.\n\n"
        "- Terrain: U.S. Geological Survey, 3D Elevation Program (3DEP), The National Map 3DEPElevation image service. Public domain.\n"
        "- Creek line: U.S. Geological Survey, National Hydrography Dataset (NHD) flowlines. Public domain.\n"
        f"- Flows: U.S. Geological Survey, gauge {GAUGE} East Branch Brandywine Creek below Downingtown, PA, instantaneous discharge, "
        "1-2 September 2021. Public domain.\n\n"
        f"Assumed, not measured: the bed {BED_FT:.0f} ft below the lidar water surface, Manning's n {CHANNEL_N} in the channel "
        f"and {PLAIN_N} on the flood plain, the gauge's flow entering at the top of the reach, walls {HALF_FT:,.0f} ft out from the creek. "
        "A demonstration, not engineering work.\n")
    print(f"wrote {inp.relative_to(REPO)}")
    if RUN:
        from openswmm.engine import Solver

        t0 = time.time()
        s = Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out")))
        s.run()
        s.close()
        print(f"ran in {time.time() - t0:.0f} s")
        package()
    return 0


def package() -> None:
    import subprocess
    import tempfile

    VIEWER.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        t = Path(td)
        for ext in (".inp", ".rpt", ".out", ".2d.h5"):
            shutil.copy(OUT / f"{NAME}{ext}", t / f"{NAME}{ext}")
        shutil.copy(OUT / "saturday-swmm-project.json", t / "saturday-swmm-project.json")
        subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(t), str(VIEWER), "brandywine-ida"], check=True)
    shutil.copy(OUT / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")


if __name__ == "__main__":
    raise SystemExit(main())
