"""Add a MeshKit 2D surface to the full Valley Creek model and run the flagship storm.

    python scripts/build_valley_creek_2d.py            # mesh, write and run
    python scripts/build_valley_creek_2d.py --no-run   # mesh and write only

Starts from ``examples/Valley_Creek`` (1D, built by ``build_valley_creek_example.py``) and
meshes the whole watershed with HydroCouple MeshKit:

* Cells about MESH_MIN_FT along the creeks and roads (break lines: the mesh keeps cell edges
  on creek centrelines and road crowns) and at every storm-sewer structure and creek node,
  each of which gets its own vertex and exchanges water with the surface both ways. Cells
  grow to MESH_MAX_FT on open ground and shrink where the lidar bends.
* Terrain: USGS 3DEP lidar (5 ft). Manning's n from NLCD 2021 imperviousness.
* Creek cross-sections stop at their banks on the mesh, so water that leaves a channel
  spreads over the floodplain in 2D.
* Rain falls on the subcatchments (RAINFALL_MODE NONE); the surface gets what the
  sewers, swales and creeks can't carry.
* Storm: NOAA Atlas 14 100-year 1-hour cloudburst (2.83 in), 11:30 to 12:30, run over the
  window that holds the flood's peak (START to END).
* Edges: normal-depth outflow wherever water reaches the outline (in practice, the creek
  at the mouth); the rest of the outline is the watershed divide.

Outputs: ``examples/Valley_Creek`` (the 2D model replaces the 1D .inp).
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, MultiLineString, Point, Polygon, shape
from shapely.ops import unary_union

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "scripts"))
import build_exton_2d_example as B  # noqa: E402

OUT = REPO / "examples" / "Valley_Creek"
NAME = "Valley_Creek"
DEM = OUT / "source" / "usgs_3dep_5ft.tif"
ROADS = OUT / "source" / "roads.geojson"
RUN = "--no-run" not in sys.argv

MESH_MIN_FT = float(os.environ.get("VC_MIN", 60))
MESH_MAX_FT = float(os.environ.get("VC_MAX", 200))
MESH_TERRAIN_TOL_FT = float(os.environ.get("VC_TOL", 0))
MESH_GRADATION = float(os.environ.get("VC_GRAD", 0.5))
#: Road classes the mesh follows as break lines.
ROAD_CLASSES = tuple(os.environ.get("VC_ROADS", "Highway,Primary,Secondary").split(","))

STORM_FILE = "100-year-1-hour-cloudburst.dat"
START = os.environ.get("VC_START", "11:00:00")
END = os.environ.get("VC_END", "16:30:00")

TITLE = [
    "Valley Creek 1D-2D flagship demo: the whole 20.6 sq mi watershed from Exton to Downingtown. West Whiteland's storm",
    "sewers (pipe sizes and depths ESTIMATED), creeks, swales and road culverts, with a MeshKit 2D surface. 100-year 1-hour cloudburst.",
    "Built from public data; not a township or regulatory model.",
]


def outline(src: B.Inp) -> Polygon:
    """The watershed outline the 1D model was traced in (its GIS layer)."""
    from pyproj import Transformer

    path = next((OUT / "gis" / "source").glob("vec_valley_creek_watershed*.geojson"))
    fc = json.loads(path.read_text())
    tr = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True).transform
    g = unary_union([shape(f["geometry"]) for f in fc["features"]])
    from shapely.ops import transform

    g = transform(tr, g)
    if g.geom_type == "MultiPolygon":
        g = max(g.geoms, key=lambda q: q.area)
    return Polygon(g.exterior).buffer(30).simplify(25)


#: The 2D surface covers the valley floors: ground at most this far above the nearest creek bed.
HAND_FT = float(os.environ.get("VC_HAND", 8))
#: Outline smoothing (ft): closes gaps and drops the lidar's stair-steps.
SMOOTH_FT = float(os.environ.get("VC_SMOOTH", 150))


def floodplain(src: B.Inp, poly: Polygon) -> Polygon:
    """The valley floors of Valley Creek and every creek and swale in the model.

    Height above the nearest channel (HAND): the 10 ft lidar against the bed of the nearest
    point on any 1D channel within 2,000 ft. Ground within HAND_FT of its channel is meshed;
    hillsides above stay 1D (their inlets and swales carry the water down to the mesh).
    """
    import rasterio
    from rasterio.features import shapes
    from scipy.spatial import cKDTree

    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    bends: dict[str, list] = {}
    for _, t in src.rows("VERTICES"):
        bends.setdefault(t[0], []).append((float(t[1]), float(t[2])))
    shape_ = {t[0]: t[1] for _, t in src.rows("XSECTIONS")}
    pts = []
    for _, t in src.rows("CONDUITS"):
        if shape_.get(t[0]) == "IRREGULAR" and t[1] in co and t[2] in co:
            ln = LineString([co[t[1]], *bends.get(t[0], []), co[t[2]]])
            pts += [ln.interpolate(d).coords[0] for d in np.arange(0.0, ln.length, 20.0)]
    pts = np.asarray(pts)
    with rasterio.open(OUT / "source" / "usgs_3dep_10ft.tif") as s:
        z = s.read(1).astype("float64")
        tr = s.transform
    z[z < -1000] = np.nan
    r, c = rasterio.transform.rowcol(tr, pts[:, 0], pts[:, 1])
    r, c = np.clip(np.asarray(r), 1, z.shape[0] - 2), np.clip(np.asarray(c), 1, z.shape[1] - 2)
    bed = np.nanmin(np.stack([z[r + i, c + j] for i in (-1, 0, 1) for j in (-1, 0, 1)]), axis=0)
    rr, cc = np.mgrid[0:z.shape[0], 0:z.shape[1]]
    xs, ys = rasterio.transform.xy(tr, rr.ravel(), cc.ravel())
    d, k = cKDTree(pts).query(np.c_[xs, ys], distance_upper_bound=2000.0)
    ok = np.isfinite(d)
    hand = np.full(d.shape, np.inf)
    hand[ok] = z.ravel()[ok] - bed[k[ok]]
    mask = (hand <= HAND_FT).reshape(z.shape).astype("uint8")
    zone = unary_union([shape(g) for g, v in shapes(mask, mask=mask.astype(bool), transform=tr) if v])
    zone = zone.buffer(SMOOTH_FT).buffer(-SMOOTH_FT).intersection(poly.buffer(-5))
    if zone.geom_type == "MultiPolygon":
        zone = max(zone.geoms, key=lambda q: q.area)
    # Fill pockets of high ground under 5 acres; bigger islands stay out of the mesh.
    holes = [h for h in zone.interiors if Polygon(h).area > 5 * 43560]
    return Polygon(zone.exterior, holes).simplify(SMOOTH_FT / 3)


def road_lines(poly: Polygon) -> list[list[tuple[float, float]]]:
    from pyproj import Transformer
    from shapely.ops import transform

    tr = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True).transform
    out = []
    for f in json.loads(ROADS.read_text())["features"]:
        if (f["properties"].get("ROAD_CLASS") or "") not in ROAD_CLASSES:
            continue
        g = transform(tr, shape(f["geometry"]))
        for part in getattr(g, "geoms", [g]):
            if part.intersects(poly):
                out.append([tuple(c[:2]) for c in part.simplify(5).coords])
    return out


def spaced(ring, gap: float) -> list[tuple[float, float]]:
    """A ring with no two consecutive corners closer than ``gap``: short outline edges would
    leave slivers there, and the smallest cell sets the 2D time step."""
    out: list[tuple[float, float]] = []
    for x, y in ring:
        if not out or np.hypot(x - out[-1][0], y - out[-1][1]) >= gap:
            out.append((float(x), float(y)))
    while len(out) > 3 and np.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) < gap:
        out.pop()
    return out


def build_mesh(src: B.Inp, poly: Polygon):
    from app.services import meshkit_adapter as mk
    from app.services.mesh_generate_service import _clean_breaklines, _thread_points, read_dem_raster
    from scipy.spatial import cKDTree

    inner = poly.buffer(-1.5 * B.CELL_FT)
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    bends: dict[str, list] = {}
    for _, t in src.rows("VERTICES"):
        bends.setdefault(t[0], []).append((float(t[1]), float(t[2])))
    shape_ = {t[0]: t[1] for _, t in src.rows("XSECTIONS")}
    creeks = [[co[t[1]], *bends.get(t[0], []), co[t[2]]] for _, t in src.rows("CONDUITS")
              if shape_.get(t[0]) == "IRREGULAR" and t[1] in co and t[2] in co]
    creek_nodes = {t[i] for _, t in src.rows("CONDUITS") if shape_.get(t[0]) == "IRREGULAR" for i in (1, 2)}
    on_mesh = sorted(n for _, t in src.rows("JUNCTIONS") for n in (t[0],) if n in co and inner.contains(Point(co[n])))
    # Creeks first: road lines that come close to a creek give way to it.
    lines = _clean_breaklines(creeks + road_lines(poly), inner, MESH_MIN_FT)
    creek_geom = MultiLineString([LineString(c) for c in creeks]) if creeks else None
    nodes: list[str] = []
    tree_pts: list[tuple[float, float]] = []
    tree = None
    for nd in sorted(on_mesh, key=lambda k: (k not in creek_nodes, k)):
        p = co[nd]
        if tree_pts:
            if len(tree_pts) % 200 == 0 or tree is None:
                tree = cKDTree(tree_pts)
            near = min(tree.query(p)[0], min((np.hypot(p[0] - q[0], p[1] - q[1]) for q in tree_pts[tree.n:]), default=1e9))
            if near < MESH_MIN_FT:
                continue
        if nd not in creek_nodes and creek_geom is not None and creek_geom.distance(Point(p)) < MESH_MIN_FT:
            continue
        nodes.append(nd)
        tree_pts.append(p)
    points = {n: co[n] for n in nodes}
    lines = _thread_points(lines, points, MESH_MIN_FT)
    ring = spaced(B._ring_with_low_points(Polygon(poly.exterior), DEM), MESH_MIN_FT)
    holes = [spaced(list(h.coords)[:-1], MESH_MIN_FT) for h in poly.interiors]
    ft = 0.3048006096
    t0 = time.time()
    out = mk.run(mk.MeshJob(
        outer=ring, holes=[h for h in holes if len(h) >= 3], max_size=MESH_MAX_FT, min_size=MESH_MIN_FT, breaklines=lines,
        fixed_points=[points[n] for n in nodes], near_size=1.5 * MESH_MIN_FT,
        raster=read_dem_raster(DEM, poly.buffer(50).bounds, min_spacing=MESH_MIN_FT),
        terrain_tolerance=MESH_TERRAIN_TOL_FT, gradation=MESH_GRADATION,
        horizontal_metres_per_unit=ft, vertical_metres_per_unit=ft, crs="EPSG:2272",
    ))
    print(f"  MeshKit: {len(lines)} break lines, {len(nodes)} fixed vertices, {time.time() - t0:.0f} s")
    for w in out.warnings:
        print(f"  MeshKit: {w}")
    tris = np.asarray(out.triangles, dtype="int64")
    xy = np.asarray(out.vertices, dtype="float64")[:, :2]
    z = B.sample(DEM, xy[:, 0], xy[:, 1])
    verts = np.column_stack([xy, z])
    n = B.mannings_from_nlcd(verts[tris, 0].mean(axis=1), verts[tris, 1].mean(axis=1))
    return verts, tris, n


def main() -> int:
    inp1d = OUT / f"{NAME}_1D.inp"
    if not inp1d.exists():
        (OUT / f"{NAME}.inp").rename(inp1d)
    src = B.Inp(inp1d.read_text())
    poly = outline(src)
    print(f"  outline {poly.area / 27878400:.1f} sq mi")
    # Point the downtown builder's helpers at this model.
    B.AOI = list(poly.exterior.coords)[:-1]
    B.OUT, B.NAME, B.SRC_DIR = OUT, NAME, OUT
    B.STORM_FILE, B.START, B.END, B.REPORT_START = STORM_FILE, START, END, START
    verts, tris, n = build_mesh(src, poly)
    edges = B.boundary_edges(tris)
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles, {len(edges):,} outer edges")
    model, coupling = B.build_inp(src, verts)
    model.sec["TITLE"] = TITLE + [""]
    B.write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, coupling, edges)
    for k, v in B.twod_sections(NAME).items():
        model.set_section(k, v)
    (OUT / f"{NAME}.inp").write_text(model.text())
    print(f"  coupled nodes: {len(coupling)} ({sum(1 for _, _, a in coupling if a)} on the creeks)")
    if RUN:
        B.run(OUT / f"{NAME}.inp")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
