"""Build the downtown Exton 1D-2D flooding example from the Exton stormwater model.

    python scripts/build_exton_2d_example.py            # build from cached data and run
    python scripts/build_exton_2d_example.py --fetch    # download the lidar again
    python scripts/build_exton_2d_example.py --no-run   # write the model, skip the runs

Starts from ``examples/Exton_Stormwater`` (built by ``build_exton_example.py``) and
adds a 2D street and floodplain surface along Valley Creek through downtown Exton,
around the crossroads of Lincoln Highway (Business US 30) and Pottstown Pike (PA 100):

* Terrain: USGS 3DEP 1 m lidar (2024, ``PA_17County_D24``), read straight from the
  USGS staged-products bucket and averaged to 5 ft. Each mesh vertex takes the
  ground height under it.
* Mesh: HydroCouple MeshKit, the app's mesher (about 11,000 cells). Cells are about 30 ft
  along the creeks, which the mesh follows as break lines, and at each storm-sewer
  structure, which gets its own vertex. They grow to 120 ft on the open floodplain and
  shrink where the lidar bends. The outline gets a vertex in every channel it crosses, so
  it never dams a creek. Manning's n follows NLCD 2021 imperviousness: about 0.016 on
  pavement, up to 0.06 on grass and woods. (Until December 2026 this was a regular 20 ft
  grid of 90,000 cells. The flooded area and peak levels match it closely, and the run
  takes about a third of the time.)
* Coupling: every storm-sewer structure and creek node on the mesh exchanges water
  with the surface, both ways. Creek cross-sections stop at their banks inside the
  mesh, so water that leaves the channel runs out over the floodplain in 2D
  instead of being held in a 15 ft deep 1D section.
* Edges: water leaves the mesh at normal depth on every outer edge (OpenSWMM numbers a
  triangle's edges by the vertex opposite them; see ``boundary_edges``).
* Rain falls on the subcatchments only (``RAINFALL_MODE NONE``); the surface gets
  what the sewers and creeks can't carry.
* Storm: the NOAA Atlas 14 100-year 1-hour cloudburst (2.83 in), 11:30 to 12:30,
  run 11:00 to 14:30 with 5-minute reporting. The flooding peaks around 13:45, as the
  creek brings down the upstream runoff; the short window keeps the run under a minute.

A second scenario, **Wider creek**, widens every creek channel on the mesh (Valley Creek,
Lionville Run and the short tributary reaches) 2.5 times at bank-full, with the same depth
and slope: benched channels, the kind of restoration that keeps more of a storm in the
creek. It cuts the flooded area by more than half.

Outputs: ``examples/Exton_2D`` (app). For the browser viewer, package each run with
``scripts/build_viewer_2d_example.py``::

    python scripts/build_viewer_2d_example.py examples/Exton_2D frontend/public/examples/exton-2d exton-2d
    python scripts/build_viewer_2d_example.py examples/Exton_2D frontend/public/examples/exton-2d exton-2d-wider --scenario s-wider
"""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import sys
from pathlib import Path

import numpy as np
import rasterio
import rasterio.errors
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform_bounds
from shapely.geometry import Point, Polygon

REPO = Path(__file__).resolve().parents[1]
SRC_DIR = REPO / "examples" / "Exton_Stormwater"
SRC_INP = SRC_DIR / "Exton_Stormwater.inp"
OUT = REPO / "examples" / "Exton_2D"
NAME = "Exton_2D"
FETCH = "--fetch" in sys.argv
RUN = "--no-run" not in sys.argv

sys.path.insert(0, str(REPO / "backend"))

#: Valley Creek's floor through downtown, EPSG:2272 (ft). Hand-drawn on the lidar
#: hillshade: from the Valley Road culvert down past the Lionville Run confluence.
AOI = [
    (2558500, 258400), (2558400, 261300), (2560800, 261600), (2562000, 261100),
    (2563500, 261300), (2565200, 262400), (2566300, 262400), (2566300, 261400),
    (2564700, 260400), (2563600, 259500), (2562300, 259000), (2560600, 258300),
]
#: Nodes closer than 1.5 × CELL_FT to the mesh edge stay 1D.
CELL_FT = 20.0
#: MeshKit sizing (ft): smallest cell along the creeks and at structures, largest on the
#: open floodplain, the lidar fit that splits a cell, and how fast cells grow away from
#: the creeks and structures.
MESH_MIN_FT = 30.0
MESH_MAX_FT = 120.0
MESH_TERRAIN_TOL_FT = 3.0
MESH_GRADATION = 0.5
DEM_RES_FT = 5.0
LIDAR = (
    "/vsicurl/https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/"
    "PA_17County_D24/TIFF/USGS_1M_18_{tile}_PA_17County_D24.tif"
)
LIDAR_TILES = ("x44y443", "x44y444")

STORM_FILE = "100-year-1-hour-cloudburst.dat"
START, END = "11:00:00", "14:30:00"
REPORT_START, REPORT_STEP = "11:00:00", "00:05:00"

#: Exchange area at a creek node, as a share of its bank-full channel area: the
#: creek spills along its whole reach. Every other node uses OpenSWMM's AUTO area
#: (1.25 × its largest pipe, 0.05 to 2 m²).
CREEK_AREA_SHARE = 1.25
#: OpenSWMM replaces a coupled node's ponded area with the 2D cells around it.
POND_COUPLED = 0.0
EDGE_SLOPE = 0.005
#: The Wider creek scenario: bank-full channel width on the mesh, times this.
WIDEN = 2.5


# ---------------------------------------------------------------- inp text helpers
class Inp:
    """An .inp as ordered sections of raw lines (comments kept)."""

    def __init__(self, text: str):
        self.order: list[str] = []
        self.sec: dict[str, list[str]] = {}
        cur = "__head__"
        self.order.append(cur)
        self.sec[cur] = []
        for line in text.splitlines():
            m = re.match(r"^\s*\[([^\]]+)\]", line)
            if m:
                cur = m.group(1).upper()
                if cur not in self.sec:
                    self.order.append(cur)
                    self.sec[cur] = []
                continue
            self.sec[cur].append(line)

    def rows(self, name: str):
        """(index, tokens) of the data rows of a section."""
        for i, line in enumerate(self.sec.get(name, [])):
            s = line.split(";")[0].strip()
            if s:
                yield i, s.split()

    def set_section(self, name: str, lines: list[str], before: str | None = None) -> None:
        if name not in self.sec:
            if before and before in self.order:
                self.order.insert(self.order.index(before), name)
            else:
                self.order.append(name)
        self.sec[name] = lines

    def text(self) -> str:
        out: list[str] = []
        for name in self.order:
            if name != "__head__":
                out.append(f"[{name}]")
            out.extend(self.sec[name])
        return "\n".join(out).rstrip() + "\n"


# ---------------------------------------------------------------- terrain
def fetch_lidar(path: Path, bounds: tuple[float, float, float, float]) -> None:
    """USGS 3DEP 1 m lidar (metres, UTM 18N), averaged onto a 5 ft EPSG:2272 grid, in feet."""
    x0, y0, x1, y1 = bounds
    w, h = math.ceil((x1 - x0) / DEM_RES_FT), math.ceil((y1 - y0) / DEM_RES_FT)
    T = from_origin(x0, y1, DEM_RES_FT, DEM_RES_FT)
    dst = np.full((h, w), np.nan, dtype="float32")
    env = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif"}
    with rasterio.Env(**env):
        for tile in LIDAR_TILES:
            with rasterio.open(LIDAR.format(tile=tile)) as s:
                b = transform_bounds("EPSG:2272", s.crs, x0 - 200, y0 - 200, x1 + 200, y1 + 200)
                try:
                    win = s.window(*b).intersection(rasterio.windows.Window(0, 0, s.width, s.height))
                except rasterio.errors.WindowError:
                    continue  # this tile doesn't reach the mesh area
                a = s.read(1, window=win, masked=True).filled(np.nan).astype("float32")
                part = np.full((h, w), np.nan, dtype="float32")
                reproject(
                    a, part, src_transform=s.window_transform(win), src_crs=s.crs, src_nodata=np.nan,
                    dst_transform=T, dst_crs="EPSG:2272", dst_nodata=np.nan, resampling=Resampling.average,
                )
                dst = np.where(np.isfinite(dst), dst, part)
    if not np.isfinite(dst).all():
        raise SystemExit(f"lidar has {int((~np.isfinite(dst)).sum())} empty cells in the mesh area")
    ft = (dst / 0.3048).astype("float32")
    path.parent.mkdir(parents=True, exist_ok=True)
    prof = {
        "driver": "GTiff", "width": w, "height": h, "count": 1, "dtype": "float32", "crs": "EPSG:2272",
        "transform": T, "nodata": -9999, "compress": "deflate", "predictor": 3, "tiled": True,
    }
    with rasterio.open(path, "w", **prof) as d:
        d.write(np.round(ft * 100) / 100, 1)


def sample(path: Path, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    with rasterio.open(path) as s:
        return np.array([v[0] for v in s.sample(zip(xs, ys))], dtype="float64")


def mannings_from_nlcd(xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    """n from NLCD 2021 percent impervious: 0.016 paved → 0.06 open ground."""
    path = SRC_DIR / "site-data" / "nlcd_2021_impervious.tif"
    with rasterio.open(path) as s:
        tx, ty = Transformer.from_crs("EPSG:2272", s.crs, always_xy=True).transform(xs, ys)
        imp = np.array([v[0] for v in s.sample(zip(tx, ty))], dtype="float64")
    imp = np.clip(np.where(imp > 100, 0, imp), 0, 100) / 100.0
    return np.round(0.06 - 0.044 * imp, 3)


# ---------------------------------------------------------------- mesh
def _ring_with_low_points(poly: Polygon, dem: Path) -> list[tuple[float, float]]:
    """The mesh outline with a vertex at every channel it crosses.

    Vertex heights come from the lidar under each vertex, so an outline edge that steps from
    bank to bank over a creek or swale would dam it, and water reaching that edge of the mesh
    could not leave. Walking the outline every 5 ft, each spot at least 1 ft lower than the
    ground 40 ft to either side becomes an outline vertex.
    """
    edge = poly.exterior
    ds = np.arange(0.0, edge.length, 5.0)
    pts = [edge.interpolate(d) for d in ds]
    z = sample(dem, np.array([q.x for q in pts]), np.array([q.y for q in pts]))
    k = 8  # 40 ft either side
    zz = np.concatenate([z[-k:], z, z[:k]])
    cuts = []
    for i in range(len(z)):
        w = zz[i:i + 2 * k + 1]
        if np.isfinite(z[i]) and z[i] <= np.nanmin(w) and min(np.nanmax(w[:k]), np.nanmax(w[k + 1:])) - z[i] >= 1.0:
            cuts.append(float(ds[i]))
    corners = [(edge.project(Point(c)), c) for c in list(edge.coords)[:-1]]
    extra = [(d, tuple(edge.interpolate(d).coords[0])) for d in cuts]
    ring, last = [], None
    for d, c in sorted(corners + extra, key=lambda r: r[0]):
        if last is None or d - last > 1.0:
            ring.append(c)
            last = d
    return ring


def build_mesh(dem: Path, src: "Inp"):
    """Mesh the valley floor with HydroCouple MeshKit, the app's mesher.

    Cells are about MESH_MIN_FT along the creeks (which the mesh follows as break lines) and
    at every storm-sewer structure (each becomes a mesh vertex, so it couples to the ground
    right above it), and grow to MESH_MAX_FT on the open floodplain. Where the lidar bends
    more than MESH_TERRAIN_TOL_FT away from a flat cell, MeshKit splits the cell further.
    No fine corridor is forced along the creeks: small cells in deep water set the 2D time
    step, and a corridor of them made the run slower than the old 20 ft grid.
    """
    from app.services import meshkit_adapter as mk
    from app.services.mesh_generate_service import (
        _clean_breaklines, _thread_points, read_dem_raster,
    )

    poly = Polygon(AOI)
    inner = poly.buffer(-1.5 * CELL_FT)
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    bends: dict[str, list[tuple[float, float]]] = {}
    for _, t in src.rows("VERTICES"):
        bends.setdefault(t[0], []).append((float(t[1]), float(t[2])))
    shape = {t[0]: t[1] for _, t in src.rows("XSECTIONS")}
    creeks = [
        [co[t[1]], *bends.get(lid, []), co[t[2]]]
        for _, t in src.rows("CONDUITS")
        for lid in (t[0],)
        if shape.get(lid) == "IRREGULAR" and t[1] in co and t[2] in co
    ]
    on_mesh = sorted(n for _, t in src.rows("JUNCTIONS") for n in (t[0],) if n in co and inner.contains(Point(co[n])))
    creek_nodes = {t[i] for _, t in src.rows("CONDUITS") if shape.get(t[0]) == "IRREGULAR" for i in (1, 2)}
    lines = _clean_breaklines(creeks, inner, MESH_MIN_FT)
    # A structure becomes a mesh vertex only when it is at least a smallest cell from the
    # structures already placed and from the creek lines (creek nodes first, they sit on
    # them). Closer ones would leave slivers whose short time step slows the whole 2D run;
    # they couple to the nearest free vertex instead.
    from scipy.spatial import cKDTree
    from shapely.geometry import MultiLineString

    creek_geom = MultiLineString(lines) if lines else None
    nodes: list[str] = []
    for nd in sorted(on_mesh, key=lambda k: (k not in creek_nodes, k)):
        p = co[nd]
        if nodes and cKDTree([co[k] for k in nodes]).query(p)[0] < MESH_MIN_FT:
            continue
        if nd not in creek_nodes and creek_geom is not None and creek_geom.distance(Point(p)) < MESH_MIN_FT:
            continue
        nodes.append(nd)
    points = {n: co[n] for n in nodes}
    lines = _thread_points(lines, points, MESH_MIN_FT)
    ring = _ring_with_low_points(poly, dem)
    ft = 0.3048006096  # US survey foot
    out = mk.run(mk.MeshJob(
        outer=ring,
        max_size=MESH_MAX_FT,
        min_size=MESH_MIN_FT,
        breaklines=lines,
        fixed_points=[points[n] for n in nodes],
        near_size=1.5 * MESH_MIN_FT,
        raster=read_dem_raster(dem, poly.buffer(50).bounds, min_spacing=MESH_MIN_FT),
        terrain_tolerance=MESH_TERRAIN_TOL_FT,
        gradation=MESH_GRADATION,
        horizontal_metres_per_unit=ft,
        vertical_metres_per_unit=ft,
        crs="EPSG:2272",
    ))
    for w in out.warnings:
        print(f"  MeshKit: {w}")
    tris = np.asarray(out.triangles, dtype="int64")
    xy = np.asarray(out.vertices, dtype="float64")[:, :2]
    z = sample(dem, xy[:, 0], xy[:, 1])
    verts = np.column_stack([xy, z])
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    n = mannings_from_nlcd(cx, cy)
    return verts, tris, n


def boundary_edges(tris: np.ndarray) -> list[tuple[int, int]]:
    """Exterior edges as (triangle, OpenSWMM local edge).

    OpenSWMM numbers a triangle's edges by the vertex opposite them: edge k joins the two
    vertices other than vertex k (edge 0 = v2-v3). Numbering them v1-v2, v2-v3, v3-v1 instead
    put most of the outflow edges on interior edges, where the engine ignores them.
    """
    occ: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for ti, (a, b, c) in enumerate(tris):
        for e, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, e))
    return sorted(v[0] for v in occ.values() if len(v) == 1)


# ---------------------------------------------------------------- the model
def build_inp(src: Inp, verts: np.ndarray, widen: float = 1.0):
    """Return (inp text, coupling rows) for the 2D model."""
    from scipy.spatial import cKDTree

    m = src
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in m.rows("COORDINATES")}
    xs_tsect = {t[0]: t[2] for _, t in m.rows("XSECTIONS") if t[1] == "IRREGULAR"}
    conduits = {t[0]: t for _, t in m.rows("CONDUITS")}
    junction_rows = {t[0]: (i, t) for i, t in m.rows("JUNCTIONS")}
    inner = Polygon(AOI).buffer(-1.5 * CELL_FT)

    # Junctions on the mesh (storage basins and the outfall stay 1D).
    on_mesh = {n for n in junction_rows if n in co and inner.contains(Point(co[n]))}

    # ---- creek cross-sections stop at their banks on the mesh
    tsect_bank: dict[str, float] = {}
    tsect_area: dict[str, float] = {}
    tsect_lines = m.sec["TRANSECTS"]
    blocks: list[list[str]] = []
    cur: list[str] = []
    for line in tsect_lines:
        if line.strip().startswith("NC") and cur:
            blocks.append(cur)
            cur = []
        cur.append(line)
    if cur:
        blocks.append(cur)
    clip_ids = {
        xs_tsect[lid] for lid, t in conduits.items()
        if lid in xs_tsect and t[1] in on_mesh and t[2] in on_mesh
    }
    new_tsect: list[str] = []
    for blk in blocks:
        x1 = next((ln for ln in blk if ln.strip().startswith("X1")), None)
        if x1 is None or x1.split()[1] not in clip_ids:
            new_tsect.extend(blk)
            continue
        tid = x1.split()[1]
        vals = [float(v) for ln in blk if ln.strip().startswith("GR") for v in ln.split()[1:]]
        z, sta = vals[0::2], vals[1::2]
        tok = x1.split()
        lb, rb = float(tok[3]), float(tok[4])
        il = min(range(len(sta)), key=lambda k: abs(sta[k] - lb))
        ir = min(range(len(sta)), key=lambda k: abs(sta[k] - rb))
        bank = min(z[il], z[ir])
        mid = 0.5 * (sta[il] + sta[ir])
        pts = [(min(z[k], bank), mid + (sta[k] - mid) * widen) for k in range(il, ir + 1)]
        pts[0] = (bank, pts[0][1])
        pts[-1] = (bank, pts[-1][1])
        tsect_bank[tid] = bank
        tsect_area[tid] = sum(
            0.5 * ((bank - pts[k][0]) + (bank - pts[k + 1][0])) * (pts[k + 1][1] - pts[k][1])
            for k in range(len(pts) - 1)
        )
        out = [ln for ln in blk if ln.strip().startswith("NC")]
        out.append(f"X1 {tid} {len(pts)} {pts[0][1]:.1f} {pts[-1][1]:.1f} 0.0 0.0 0.0 0.0 0.0")
        for k in range(0, len(pts), 5):
            out.append("GR " + " ".join(f"{a:.2f} {b:.1f}" for a, b in pts[k:k + 5]))
        out.append("")
        new_tsect.extend(out)
    m.sec["TRANSECTS"] = new_tsect

    # ---- channel node rims drop to the lowest bank of their clipped reaches
    rim: dict[str, float] = {}
    for lid, t in conduits.items():
        tid = xs_tsect.get(lid)
        if tid not in tsect_bank:
            continue
        for node, off in ((t[1], float(t[5])), (t[2], float(t[6]))):
            r = off + tsect_bank[tid]
            rim[node] = min(rim.get(node, r), r)
    # ... but never below the top of another conduit that meets them there.
    geom1 = {t[0]: float(t[2]) for _, t in m.rows("XSECTIONS") if t[1] != "IRREGULAR"}
    tsect_top: dict[str, float] = {}
    for blk in blocks:
        x1 = next((ln for ln in blk if ln.strip().startswith("X1")), None)
        if x1:
            z = [float(v) for ln in blk if ln.strip().startswith("GR") for v in ln.split()[1::2]]
            tsect_top[x1.split()[1]] = max(z)
    top: dict[str, float] = {}
    for lid, t in conduits.items():
        tid = xs_tsect.get(lid)
        h = tsect_bank.get(tid, tsect_top.get(tid)) if tid else geom1.get(lid)
        if h is None:
            continue
        for node, off in ((t[1], float(t[5])), (t[2], float(t[6]))):
            top[node] = max(top.get(node, -1e9), off + h)
    lines = m.sec["JUNCTIONS"]
    for node, (i, t) in junction_rows.items():
        if node not in on_mesh:
            continue
        inv, dmax = float(t[1]), float(t[2])
        if node in rim:
            dmax = max(0.5, rim[node] - inv, top.get(node, -1e9) - inv)
        lines[i] = f"{node:<22}{inv:<10.2f}{dmax:<10.2f}0         0         {POND_COUPLED:g}"

    # ---- storm and dates
    m.sec["RAINGAGES"] = [
        ";;Name  Format  Interval  SCF  Source",
        f'Exton  VOLUME  0:05  1.0  FILE  "storms/{STORM_FILE}"  STORM  IN',
        "",
    ]
    opts = m.sec["OPTIONS"]
    setv = {
        "START_TIME": START, "REPORT_START_TIME": REPORT_START, "END_DATE": "06/01/2025", "END_TIME": END,
        "REPORT_STEP": REPORT_STEP, "THREADS": str(max(1, min(8, os.cpu_count() or 1))),
    }
    for i, ln in enumerate(opts):
        k = ln.split()[0] if ln.strip() and not ln.startswith(";") else None
        if k in setv:
            opts[i] = f"{k:<20} {setv.pop(k)}"
    for k, v in setv.items():
        opts.insert(len(opts) - 1, f"{k:<20} {v}")
    # The 1D model's design storm series isn't used any more.
    m.sec["TITLE"] = [
        "Downtown Exton 1D-2D flooding demo: Valley Creek and its storm sewers with a 2D street and floodplain surface,",
        "100-year 1-hour cloudburst. A demonstration built from public data, not the township's model.",
        "",
    ]

    # ---- coupling: each node on the mesh to its nearest free vertex
    creek_area: dict[str, float] = {}
    for lid, t in conduits.items():
        a = tsect_area.get(xs_tsect.get(lid, ""))
        if a:
            for node in (t[1], t[2]):
                creek_area[node] = max(creek_area.get(node, 0.0), CREEK_AREA_SHARE * a)
    tree = cKDTree(verts[:, :2])
    used: set[int] = set()
    coupling: list[tuple[int, str, float | None]] = []
    for node in sorted(on_mesh, key=lambda n: (n not in creek_area, n)):
        _, idx = tree.query(co[node], k=8)
        vid = next((int(v) for v in idx if int(v) not in used), None)
        if vid is None:
            continue
        used.add(vid)
        coupling.append((vid, node, round(creek_area[node], 1) if node in creek_area else None))
    return m, coupling


def write_2dm(path: Path, verts, tris, n, coupling, edges) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n")
        f.write(";; Generated by scripts/build_exton_2d_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {nn:.3f}\n" for (a, b, c), nn in zip(tris, n))
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD    AREA\n")
        f.writelines(f"{vid}  {node}  0.65" + (f"  {area:g}" if area else "") + "\n" for vid, node, area in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        f.writelines(f"{ti} {e} NORMAL_FLOW {EDGE_SLOPE}\n" for ti, e in edges)


def twod_sections(stem: str) -> dict[str, list[str]]:
    return {
        "2D_OPTIONS": [
            ";;Parameter            Value",
            "REPORT_2D              YES",
            f"OUTPUT_FILE            {stem}.2d.h5",
            "RAINFALL_MODE          NONE",
            "COUPLING_AREA          AUTO",
            "DRY_DEPTH              0.003",
            "MAX_TIMESTEP           10",
            "CELL_CLOSURE           VFR",
            "FACE_RECONSTRUCTION    VFR_FACE",
            "",
        ],
        "2D_MESH_FILE": [";; FILE  <path relative to this .inp, or absolute>", f"FILE  {NAME}.2dm", ""],
    }


def run(inp: Path) -> None:
    import time

    from openswmm.engine import Solver

    t0 = time.time()
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        while True:
            el = s.step()
            if not el or el.total_seconds() <= 0:
                break
    print(f"  ran {inp.relative_to(REPO)} in {time.time() - t0:.0f} s")


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    dem = OUT / "site-data" / "usgs_3dep_lidar_5ft.tif"
    if FETCH or not dem.exists():
        x0, y0, x1, y1 = Polygon(AOI).bounds
        fetch_lidar(dem, (x0 - 100, y0 - 100, x1 + 100, y1 + 100))
        print(f"  lidar: {dem.stat().st_size / 1e6:.1f} MB")

    base_text = SRC_INP.read_text()
    verts, tris, n = build_mesh(dem, Inp(base_text))
    edges = boundary_edges(tris)
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles, {len(edges):,} outer edges")

    # storms and map extras
    shutil.copytree(SRC_DIR / "storms", OUT / "storms", dirs_exist_ok=True)
    for sub in ("gis",):
        shutil.copytree(SRC_DIR / sub, OUT / sub, dirs_exist_ok=True)
    shutil.copy(SRC_DIR / "saturday-swmm-project.json", OUT / "saturday-swmm-project.json")

    model, coupling = build_inp(Inp(base_text), verts)
    write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, coupling, edges)
    for k, v in twod_sections(NAME).items():
        model.set_section(k, v)
    (OUT / f"{NAME}.inp").write_text(model.text())
    n_ch = sum(1 for _, _, a in coupling if a)
    print(f"  coupled nodes: {len(coupling)} ({n_ch} on the creeks)")

    # Scenario: the creeks widened on the mesh (same mesh and coupling).
    sdir = OUT / "scenarios" / "wider-creek"
    sdir.mkdir(parents=True, exist_ok=True)
    shutil.copytree(OUT / "storms", sdir / "storms", dirs_exist_ok=True)
    smodel, _ = build_inp(Inp(base_text), verts, widen=WIDEN)
    for k, v in twod_sections(NAME).items():
        if k == "2D_MESH_FILE":
            v = [v[0], f"FILE  ../../{NAME}.2dm", ""]
        smodel.set_section(k, v)
    smodel.sec["TITLE"].insert(
        2, f"Scenario: the creek channels on the mesh widened {WIDEN:g} times at bank-full (benched channels, assumed)."
    )
    (sdir / f"{NAME}.inp").write_text(smodel.text())
    (OUT / "scenarios.json").write_text(json.dumps({
        "version": 1,
        "scenarios": [
            {"id": "base", "name": "Existing creek", "parent": None, "inp": f"{NAME}.inp",
             "created": "2026-12-08T00:00:00+00:00",
             "description": "Valley Creek, its storm sewers and culverts as they are, under the 100-year 1-hour cloudburst."},
            {"id": "s-wider", "name": "Wider creek", "parent": "base", "inp": f"scenarios/wider-creek/{NAME}.inp",
             "created": "2026-12-08T00:00:00+00:00",
             "description": f"The creek channels on the mesh widened {WIDEN:g} times (benched, same depth and slope), so more of the storm stays in the creek."},
        ],
    }, indent=2) + "\n")

    if RUN:
        run(OUT / f"{NAME}.inp")
        run(sdir / f"{NAME}.inp")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
