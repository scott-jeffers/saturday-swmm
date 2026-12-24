"""Generate an OpenSWMM 2D triangle mesh with HydroCouple MeshKit.

The mesh follows the drawn area exactly, keeps cell edges along creeks, channels and any
line layers chosen as break lines (streets, curbs, walls), puts a vertex on every junction
inside the area so manholes couple to the surface at their own location, and sizes cells
from the terrain: small where the ground bends, up to the largest size where it's flat.

All MeshKit specifics live in :mod:`app.services.meshkit_adapter`; this module gathers the
geometry (area, network, GIS layers, DEM) and turns MeshKit's result into INP sections.

Example builders can call :meth:`MeshGenerateService.build` directly with their own lines,
points and terrain grid (see ``scripts/``).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Optional, Sequence

from fastapi import HTTPException

from app.services import meshkit_adapter as mk
from app.services import channel_joins as cj
from app.services import river_channels as rc
from app.services import roads as rd


class _LazyNumpy:
    """``numpy``, imported on first use: the in-browser backend (Pyodide) imports this module
    through the API routers but has no NumPy, and never meshes."""

    def __getattr__(self, name: str):
        import numpy

        return getattr(numpy, name)


np = _LazyNumpy()

#: Most cells the interactive generator makes (preview GeoJSON gets heavy above this).
MAX_CELLS = 250_000
NODATA_FAIL_FRAC = 0.05
#: Largest terrain grid handed to MeshKit; finer DEMs are averaged down.
MAX_RASTER_CELLS = 16_000_000
#: Default terrain tolerance, in metres (converted to the model's vertical units).
DEFAULT_TERRAIN_TOLERANCE_M = 0.10
#: Fixed points and break lines are kept at least this many smallest cells apart.
CLEARANCE = 0.75
#: Default discharge coefficient for node ↔ surface exchange ([2D_VERTEX_NODE_MAP] CD).
DEFAULT_COUPLING_CD = 0.65
#: Cross-section shapes that are open channels: their links become break lines.
OPEN_CHANNEL_SHAPES = {
    "IRREGULAR",
    "TRAPEZOIDAL",
    "RECT_OPEN",
    "TRIANGULAR",
    "PARABOLIC",
    "POWER",
    "STREET",
}
METRES_PER_UNIT = {"m": 1.0, "ft": 0.3048}


@dataclass
class GeneratedMesh:
    vertices: list[tuple[float, float, float]]  # x, y, z
    triangles: list[tuple[int, int, int, float]]  # v1, v2, v3, mannings_n
    max_size: float
    min_size: float
    mannings_n: float
    dem_layer_id: Optional[str] = None
    #: SWMM node → mesh vertex for nodes placed on the mesh.
    node_vertices: dict[str, int] = field(default_factory=dict)
    breakline_count: int = 0
    terrain_tolerance: float = 0.0
    report: dict[str, Any] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    #: River channel cells: v1, v2, v3, v4, mannings_n. Cells are numbered triangles first.
    quads: list[tuple[int, int, int, int, float]] = field(default_factory=list)
    #: Unified cell index -> starting water surface (channels started full).
    initial_hgl: dict[int, float] = field(default_factory=dict)
    channel_count: int = 0
    channel_cells: int = 0
    deepest_cut: float = 0.0
    road_strips: int = 0
    road_corners: int = 0
    road_cells: int = 0
    road_length: float = 0.0

    @property
    def vertex_count(self) -> int:
        return len(self.vertices)

    @property
    def triangle_count(self) -> int:
        return len(self.triangles)

    @property
    def cell_size(self) -> float:  # back-compat name for the largest cell size
        return self.max_size

    def bounds(self) -> dict[str, float]:
        xs = [v[0] for v in self.vertices]
        ys = [v[1] for v in self.vertices]
        return {"minx": min(xs), "miny": min(ys), "maxx": max(xs), "maxy": max(ys)}

    def size_stats(self) -> dict[str, float]:
        if not self.triangles:
            return {}
        v = np.asarray(self.vertices, dtype="float64")
        t = np.asarray([tri[:3] for tri in self.triangles], dtype="int64")
        h = mk.nominal_sizes(v, t)
        p5, p50, p95 = np.percentile(h, [5, 50, 95])
        return {
            "smallest": float(h.min()),
            "p5": float(p5),
            "median": float(p50),
            "p95": float(p95),
            "largest": float(h.max()),
        }

    def to_geojson(self) -> dict[str, Any]:
        features: list[dict[str, Any]] = []
        cells = [(t[:3], t[3]) for t in self.triangles] + [(q[:4], q[4]) for q in self.quads]
        for ti, (vs, n) in enumerate(cells):
            ps = [self.vertices[v] for v in vs]
            ring = [[p[0], p[1]] for p in ps] + [[ps[0][0], ps[0][1]]]
            zs = [p[2] for p in ps]
            features.append(
                {
                    "type": "Feature",
                    "id": f"triangle:{ti}",
                    "geometry": {"type": "Polygon", "coordinates": [ring]},
                    "properties": {
                        "object_type": "triangle",
                        "triangle_index": ti,
                        "id": str(ti),
                        "mannings_n": n,
                        "z_min": min(zs),
                        "z_max": max(zs),
                        "preview": True,
                        "quad": len(vs) == 4,
                    },
                }
            )
        return {"type": "FeatureCollection", "features": features}


# ---------------------------------------------------------------- geometry helpers
def normalize_polygon(ring: list[list[float]]) -> list[tuple[float, float]]:
    """Validate and return open ring of (x, y)."""
    if not ring or len(ring) < 3:
        raise HTTPException(status_code=400, detail="polygon must have at least 3 vertices")
    pts: list[tuple[float, float]] = []
    for i, p in enumerate(ring):
        if len(p) < 2:
            raise HTTPException(status_code=400, detail=f"polygon vertex {i} invalid")
        pts.append((float(p[0]), float(p[1])))
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) < 3:
        raise HTTPException(status_code=400, detail="polygon must have at least 3 distinct vertices")
    return pts


def polygon_bbox(pts: Sequence[tuple[float, float]]) -> tuple[float, float, float, float]:
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys))


def bbox_polygon(minx: float, miny: float, maxx: float, maxy: float) -> list[tuple[float, float]]:
    if maxx <= minx or maxy <= miny:
        raise HTTPException(status_code=400, detail="AOI must have positive width and height")
    return [(minx, miny), (maxx, miny), (maxx, maxy), (minx, maxy)]


def _domain(polygon: Sequence[tuple[float, float]], holes: Sequence[Sequence[tuple[float, float]]] = ()):
    from shapely.geometry import Polygon

    poly = Polygon(polygon, [h for h in holes if len(h) >= 3])
    if not poly.is_valid:
        poly = poly.buffer(0)
    if poly.is_empty or poly.area <= 0:
        raise HTTPException(status_code=400, detail="polygon has no area")
    if poly.geom_type == "MultiPolygon":
        poly = max(poly.geoms, key=lambda g: g.area)
    return poly


def prepare_sources(
    polygon: Sequence[tuple[float, float]],
    breaklines: Sequence[Sequence[tuple[float, float]]],
    fixed_points: dict[str, tuple[float, float]],
    min_size: float,
    holes: Sequence[Sequence[tuple[float, float]]] = (),
) -> tuple[list[tuple[float, float]], list[list[tuple[float, float]]], list[list[tuple[float, float]]], dict[str, tuple[float, float]], list[str]]:
    """Clean the geometry for MeshKit.

    Returns (outer ring, holes, break lines, fixed points kept, warnings). Lines and points are
    kept half a smallest cell inside the edge; break lines never come closer to one another than
    half a smallest cell (see :func:`_clean_breaklines`); and a line passing within half a cell of
    a fixed point is bent through it, so no sliver cells form between a manhole and its creek.
    Every feature closer together than the smallest cell would force cells that small, and the
    smallest cell sets the 2D time step.
    """
    from shapely.geometry import Point

    warnings: list[str] = []
    domain = _domain(polygon, holes)
    inset = domain.buffer(-0.5 * min_size)
    if inset.is_empty:
        inset = domain

    # Fixed points: inside the inset, at least half a smallest cell apart.
    kept: dict[str, tuple[float, float]] = {}
    too_close: list[str] = []
    for name, (x, y) in fixed_points.items():
        p = Point(x, y)
        if not inset.covers(p):
            continue
        if any((x - a) ** 2 + (y - b) ** 2 < (CLEARANCE * min_size) ** 2 for a, b in kept.values()):
            too_close.append(name)
            continue
        kept[name] = (float(x), float(y))
    if too_close:
        warnings.append(
            f"{len(too_close)} nodes sit closer than {CLEARANCE * min_size:g} to another node and aren't placed on the mesh: "
            + ", ".join(too_close[:8])
            + ("…" if len(too_close) > 8 else "")
        )

    lines = _clean_breaklines(breaklines, inset, min_size)
    lines = _thread_points(lines, kept, min_size)

    outer = [(float(x), float(y)) for x, y, *_ in domain.exterior.coords][:-1]
    holes = [[(float(x), float(y)) for x, y, *_ in r.coords][:-1] for r in domain.interiors]
    return outer, holes, lines, kept, warnings


def _thin_vertices(g, spacing: float):
    """Drop interior vertices closer than ``spacing`` to the last kept one or to the far end."""
    from shapely.geometry import LineString

    c = list(g.coords)
    if len(c) <= 2:
        return g
    keep = [c[0]]
    end = c[-1]
    for p in c[1:-1]:
        if math.dist(p[:2], keep[-1][:2]) >= spacing and math.dist(p[:2], end[:2]) >= spacing:
            keep.append(p)
    keep.append(end)
    return LineString(keep)



def _clean_breaklines(breaklines, inset, min_size: float) -> list[list[tuple[float, float]]]:
    """Clip, chain, de-duplicate and space out break lines.

    Links that continue one another are chained into one line. Longest lines go first; each
    later line loses whatever lies within half a smallest cell of the lines already kept. That
    drops duplicates (two barrels, a creek and its overflow pipe drawn on top of each other),
    stops lines that run alongside one another from forming a sliver strip, and replaces each
    crossing with a short gap, so lines never cross (MeshKit requires crossings to be noded) or
    meet at a sharp wedge.
    """
    import shapely
    from shapely.geometry import LineString

    parts = []
    for coords in breaklines:
        if len(coords) < 2:
            continue
        g = LineString(coords).intersection(inset)
        for piece in getattr(g, "geoms", [g]):
            if piece.geom_type == "LineString" and piece.length > 0:
                parts.append(piece)
    if not parts:
        return []
    merged = shapely.line_merge(shapely.unary_union(parts))
    chains = sorted(
        (g for g in getattr(merged, "geoms", [merged]) if g.geom_type == "LineString"),
        key=lambda g: g.length,
        reverse=True,
    )
    gap = CLEARANCE * min_size
    kept_lines: list = []
    kept_buffers: list = []
    for g in chains:
        g = g.simplify(0.1 * min_size, preserve_topology=False)
        if kept_buffers:
            tree = shapely.STRtree(kept_buffers)
            near = tree.query(g, predicate="intersects")
            if len(near):
                g = g.difference(shapely.unary_union([kept_buffers[i] for i in near]))
        for piece in getattr(g, "geoms", [g]):
            if piece.geom_type != "LineString" or piece.length < min_size:
                continue
            piece = _thin_vertices(piece, 0.3 * min_size)
            kept_lines.append(piece)
            kept_buffers.append(piece.buffer(gap, quad_segs=2))
    return [[(float(x), float(y)) for x, y, *_ in g.coords] for g in kept_lines]


def _thread_points(
    lines: list[list[tuple[float, float]]],
    points: dict[str, tuple[float, float]],
    min_size: float,
) -> list[list[tuple[float, float]]]:
    """Make lines and fixed points agree where they come within half a smallest cell.

    A line vertex next to a point (a link ending at its node) moves onto the point, so the
    line runs through the manhole's vertex. Elsewhere the line is cut back around the point,
    leaving the point's vertex in a short gap rather than a sliver beside it.
    """
    if not lines or not points:
        return lines
    import shapely
    from shapely.geometry import LineString, Point

    xy = list(points.values())
    pts = [Point(p) for p in xy]
    tree = shapely.STRtree(pts)
    reach = CLEARANCE * min_size
    out: list[list[tuple[float, float]]] = []
    for coords in lines:
        line = LineString(coords)
        hits = tree.query(line.buffer(reach, quad_segs=2), predicate="intersects")
        if not len(hits):
            out.append(coords)
            continue
        coords = list(coords)
        cut = []
        for i in hits:
            q = xy[i]
            j = min(range(len(coords)), key=lambda k: math.dist(coords[k], q))
            if math.dist(coords[j], q) <= 0.3 * min_size:
                coords[j] = q
            else:
                cut.append(pts[i].buffer(reach, quad_segs=2))
        g = LineString(coords)
        if not g.is_simple:
            g, cut = line, [pts[i].buffer(reach, quad_segs=2) for i in hits]
        if cut:
            g = g.difference(shapely.unary_union(cut))
        for piece in getattr(g, "geoms", [g]):
            if piece.geom_type == "LineString" and piece.length >= 0.5 * min_size:
                piece = _thin_vertices(piece, 0.3 * min_size)
                out.append([(float(x), float(y)) for x, y, *_ in piece.coords])
    return out


def breakline_corridors(
    lines: Sequence[Sequence[tuple[float, float]]],
    polygon: Sequence[tuple[float, float]],
    half_width: float,
    keep_out: Sequence[Sequence[tuple[float, float]]] = (),
) -> list[list[tuple[float, float]]]:
    """Outlines of the strips ``half_width`` either side of the break lines, inside the area
    and outside the ``keep_out`` rings (river channels, whose quads keep their own spacing)."""
    if not lines or half_width <= 0:
        return []
    from shapely.geometry import LineString

    # Short pieces, not whole lines or their union: MeshKit bounds a size region by its bounding
    # box when sizing (conservative, see its README), so a long diagonal strip would refine the
    # whole box around it; and a union of a looped network has holes, which plain rings can't hold.
    from shapely.ops import substring

    domain = _domain(polygon)
    if keep_out:
        from shapely.geometry import Polygon
        from shapely.ops import unary_union

        domain = domain.difference(unary_union([Polygon(r).buffer(0) for r in keep_out if len(r) >= 3]))
    step = 3.0 * half_width
    rings: list[list[tuple[float, float]]] = []
    for c in lines:
        if len(c) < 2:
            continue
        line = LineString(c)
        n = max(1, math.ceil(line.length / step))
        for k in range(n):
            piece = substring(line, k * line.length / n, (k + 1) * line.length / n)
            strip = piece.buffer(half_width, quad_segs=2).intersection(domain)
            for g in getattr(strip, "geoms", [strip]):
                if g.geom_type == "Polygon" and not g.is_empty:
                    rings.append([(float(x), float(y)) for x, y, *_ in g.exterior.coords][:-1])
    return rings


# ---------------------------------------------------------------- terrain
def read_dem_raster(
    path: Path,
    bounds: tuple[float, float, float, float],
    *,
    min_spacing: float = 0.0,
    identity: str = "",
) -> mk.Raster:
    """Read the DEM over ``bounds`` (project CRS) as a MeshKit terrain grid, south row first.

    The grid is averaged down when it's finer than a quarter of ``min_spacing`` (no use
    resolving detail below the smallest cell) or bigger than ``MAX_RASTER_CELLS``.
    """
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.windows import from_bounds

    with rasterio.open(path) as src:
        dx, dy = abs(src.transform.a), abs(src.transform.e)
        x0, y0, x1, y1 = bounds
        # Two cells of the grid as read (after any averaging down) past the area on every side.
        pad = 2 * max(dx, dy, 0.25 * min_spacing)
        win = from_bounds(x0 - pad, y0 - pad, x1 + pad, y1 + pad, src.transform)
        win = win.round_offsets().round_lengths()
        width, height = max(2, int(win.width)), max(2, int(win.height))
        factor = 1.0
        if min_spacing > 0 and max(dx, dy) < 0.25 * min_spacing:
            factor = 0.25 * min_spacing / max(dx, dy)
        if width * height / factor**2 > MAX_RASTER_CELLS:
            factor = math.sqrt(width * height / MAX_RASTER_CELLS)
        out_w = max(2, int(round(width / factor)))
        out_h = max(2, int(round(height / factor)))
        data = src.read(
            1,
            window=win,
            out_shape=(out_h, out_w),
            resampling=Resampling.average if factor > 1 else Resampling.nearest,
            masked=True,
            boundless=True,
        )
        arr = np.asarray(data.astype("float64").filled(np.nan))
        if src.nodata is not None and not math.isnan(src.nodata):
            arr[arr == src.nodata] = np.nan
        wt = src.window_transform(win)
    sx = wt.a * width / out_w
    sy = abs(wt.e) * height / out_h
    left, top = wt.c, wt.f
    heights = arr[::-1, :].copy()  # south row first
    origin = (left + 0.5 * sx, top - (out_h - 0.5) * sy)
    return mk.Raster(heights=heights, origin=origin, spacing=(sx, sy), identity=identity)


def fill_raster_gaps(r: mk.Raster, polygon: Sequence[tuple[float, float]]) -> tuple[mk.Raster, list[str]]:
    """Fill DEM holes from their surroundings (MeshKit needs a height everywhere it looks).

    Refuses when more than ``NODATA_FAIL_FRAC`` of the samples inside the area are missing.
    """
    missing = ~np.isfinite(r.heights)
    if not missing.any():
        return r, []
    import shapely

    rows, cols = np.nonzero(missing)
    domain = _domain(polygon)
    inside_missing = int(
        shapely.contains_xy(domain, r.origin[0] + cols * r.spacing[0], r.origin[1] + rows * r.spacing[1]).sum()
    )
    jj, ii = np.mgrid[0 : r.heights.shape[0], 0 : r.heights.shape[1]]
    inside_total = int(
        shapely.contains_xy(domain, r.origin[0] + ii.ravel() * r.spacing[0], r.origin[1] + jj.ravel() * r.spacing[1]).sum()
    )
    frac = inside_missing / max(inside_total, 1)
    if frac > NODATA_FAIL_FRAC or missing.all():
        raise HTTPException(
            status_code=400,
            detail=(
                f"The DEM has no data under {frac:.1%} of the mesh area (the limit is {NODATA_FAIL_FRAC:.0%}). "
                "Draw the area inside the DEM or use a DEM that covers it."
            ),
        )
    from rasterio.fill import fillnodata

    h = r.heights.astype("float32")
    filled = fillnodata(np.where(missing, 0, h), mask=(~missing).astype("uint8"), max_search_distance=max(h.shape))
    out = mk.Raster(heights=filled.astype("float64"), origin=r.origin, spacing=r.spacing, identity=r.identity)
    warnings = [f"Filled DEM gaps under {frac:.1%} of the area from the surrounding ground."] if inside_missing else []
    return out, warnings


def sample_raster(r: mk.Raster, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    """Bilinear sample of a MeshKit raster (NaN outside or next to no-data), as MeshKit reads it."""
    h = r.heights
    fx = (xs - r.origin[0]) / r.spacing[0]
    fy = (ys - r.origin[1]) / r.spacing[1]
    i0 = np.floor(fx).astype(int)
    j0 = np.floor(fy).astype(int)
    ok = (i0 >= 0) & (j0 >= 0) & (i0 < h.shape[1] - 1) & (j0 < h.shape[0] - 1)
    out = np.full(xs.shape, np.nan)
    i, j = i0[ok], j0[ok]
    tx, ty = fx[ok] - i, fy[ok] - j
    out[ok] = (
        h[j, i] * (1 - tx) * (1 - ty)
        + h[j, i + 1] * tx * (1 - ty)
        + h[j + 1, i] * (1 - tx) * ty
        + h[j + 1, i + 1] * tx * ty
    )
    # Edge vertices exactly on the last row/column.
    edge = ~ok & (i0 >= 0) & (j0 >= 0) & (i0 <= h.shape[1] - 1) & (j0 <= h.shape[0] - 1)
    out[edge] = h[np.minimum(j0[edge], h.shape[0] - 1), np.minimum(i0[edge], h.shape[1] - 1)]
    return out


def fill_nodata_nearest(xs: np.ndarray, ys: np.ndarray, zs: np.ndarray) -> tuple[np.ndarray, list[str]]:
    """Fill NaN Z from the nearest vertex that has one; refuse when too many are missing."""
    missing = ~np.isfinite(zs)
    n = len(zs)
    if not missing.any():
        return zs, []
    frac = missing.sum() / max(n, 1)
    if frac > NODATA_FAIL_FRAC or missing.all():
        raise HTTPException(
            status_code=400,
            detail=(
                f"The DEM has no data under {int(missing.sum()):,} of {n:,} mesh vertices ({frac:.1%}). "
                f"The limit is {NODATA_FAIL_FRAC:.0%}. Draw the area inside the DEM or use a DEM that covers it."
            ),
        )
    import shapely

    good = np.flatnonzero(~missing)
    tree = shapely.STRtree(shapely.points(xs[good], ys[good]))
    miss = np.flatnonzero(missing)
    src, hit = tree.query_nearest(shapely.points(xs[miss], ys[miss]), all_matches=False)
    out = zs.copy()
    out[miss[src]] = zs[good[hit]]
    return out, [f"Filled {int(missing.sum()):,} vertices with no DEM data from their nearest neighbour."]


# ---------------------------------------------------------------- project sources
def network_sources(
    inp: Path, *, follow_channels: bool = True, pin_nodes: bool = True
) -> tuple[list[list[tuple[float, float]]], dict[str, tuple[float, float]]]:
    """Open-channel links as break lines, and junction locations as fixed points."""
    from app.services.inp_model_service import inp_model_service

    model = inp_model_service.load(inp)
    lines: list[list[tuple[float, float]]] = []
    if follow_channels:
        for lid, attrs in model.conduits.items():
            xs = model.xsections.get(lid)
            if not xs or str(xs.get("shape", "")).upper() not in OPEN_CHANNEL_SHAPES:
                continue
            coords = inp_model_service._link_coords(
                model, lid, attrs.get("from_node", ""), attrs.get("to_node", "")
            )
            if len(coords) >= 2:
                lines.append([(float(x), float(y)) for x, y in coords])
    pins: dict[str, tuple[float, float]] = {}
    if pin_nodes:
        for nid in model.junctions:
            if nid in model.coordinates:
                x, y = model.coordinates[nid]
                pins[nid] = (float(x), float(y))
    return lines, pins


def layer_frame(layer_id: str, bounds: Optional[tuple[float, float, float, float]] = None):
    """A GIS vector layer's own features (not its simplified preview) in the project CRS, as a
    GeoDataFrame; ``bounds`` keeps those touching a box."""
    import geopandas as gpd

    from app.services.gis_service import gis_service

    man = gis_service._read_manifest()
    L = next((x for x in man.get("layers", []) if x.get("id") == layer_id), None)
    if not L or L.get("type") != "vector":
        raise HTTPException(status_code=400, detail=f"Layer {layer_id!r} isn't a vector layer in this project")
    src = gis_service._gis_root() / L["source_rel"] if L.get("source_rel") else Path(L.get("source_path", ""))
    df = gpd.read_file(src)
    if L.get("source_crs"):  # the CRS chosen at import wins over the file's own claim
        df = df.set_crs(L["source_crs"], allow_override=True)
    target = L.get("crs") or gis_service.project_crs()
    if df.crs is not None:
        df = df.to_crs(target)
    return df.cx[bounds[0] : bounds[2], bounds[1] : bounds[3]] if bounds else df


def layer_lines(layer_ids: Sequence[str]) -> list[list[tuple[float, float]]]:
    """Lines (and polygon outlines) of GIS vector layers, in the project CRS."""
    out: list[list[tuple[float, float]]] = []
    for lid in layer_ids:
        for geom in layer_frame(lid).geometry:
            if geom is None or geom.is_empty:
                continue
            for g in getattr(geom, "geoms", [geom]):
                if g.geom_type == "LineString":
                    out.append([(float(x), float(y)) for x, y, *_ in g.coords])
                elif g.geom_type == "Polygon":
                    for ring in [g.exterior, *g.interiors]:
                        out.append([(float(x), float(y)) for x, y, *_ in ring.coords])
    return out


def prepare_channels(
    channels: Sequence[rc.Channel],
    outer: Sequence[tuple[float, float]],
    holes: Sequence[Sequence[tuple[float, float]]],
    lines: list[list[tuple[float, float]]],
    pins: dict[str, tuple[float, float]],
    min_size: float,
    max_size: float,
    to_edge: bool = True,
) -> tuple[
    list[rc.Channel],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[list[tuple[float, float]]],
    dict[str, tuple[float, float]],
    dict[str, tuple[float, float]],
    list[str],
]:
    """Fit river channels into the area and keep everything else out of them.

    Returns (channels as meshed, MeshKit quad regions, quads made here as MeshKit fixed patches,
    break lines, fixed points, junctions inside a channel, warnings). Each channel is cut back to the area (half a smallest cell
    inside its edge); break lines lose the parts inside a channel (a creek link drawn down
    the river would otherwise cross its quads); junctions inside a channel are coupled to the
    nearest channel vertex after meshing instead of being fixed points. Where one channel runs
    into another, its quads end on the other's (:mod:`app.services.channel_joins`).
    """
    if not channels:
        return [], [], [], lines, pins, {}, []
    import shapely
    from shapely.geometry import LineString, Point, Polygon

    warnings: list[str] = []
    domain = _domain(outer, holes)
    shapely.prepare(domain)

    def inside(x: float, y: float) -> bool:
        return bool(domain.covers(Point(x, y)))

    def out_to_edge(bank: list[tuple[float, float]], k: int, step: int) -> list[tuple[float, float]]:
        """The bank's points from station k outwards (step -1 or 1) up to where it crosses the
        area's edge, that crossing last; empty when the bank ends before reaching the edge."""
        pts: list[tuple[float, float]] = []
        j = k
        while 0 <= j + step < len(bank):
            hit = LineString([bank[j], bank[j + step]]).intersection(domain.boundary)
            hits = [g for g in getattr(hit, "geoms", [hit]) if g.geom_type == "Point"]
            if hits:
                p = min(hits, key=lambda g: g.distance(Point(bank[j])))
                if math.dist((p.x, p.y), bank[j]) > 1e-9:
                    pts.append((float(p.x), float(p.y)))
                return pts
            pts.append(bank[j + step])
            j += step
        return []

    reaches: list[cj.Reach] = []
    plans: list[dict[str, Any]] = []
    for i, ch in enumerate(channels):
        label = ch.name or f"Channel {i + 1}"
        try:
            plan = rc.quad_regions(ch, min_size=min_size, max_size=max_size)
            full_l, full_r = plan["left"], plan["right"]
            clipped = rc.clip_to(ch, inside, along=plan["h_along"])
            if clipped is None:
                warnings.append(f"{label} is outside the 2D area and was left out.")
                continue
            if len(clipped.left) < len(full_l) and to_edge:
                warnings.append(f"{label} runs past the edge of the 2D area; it was cut back to the area.")
                # Run the cut ends out to the area's edge, so no sliver of small triangles
                # sits between the channel and the boundary (where its inflow or outflow goes).
                a = full_l.index(clipped.left[0])
                b = full_l.index(clipped.left[-1])
                cl, cr = list(clipped.left), list(clipped.right)
                if a > 0:
                    el, er = out_to_edge(full_l, a, -1), out_to_edge(full_r, a, -1)
                    if el and er:
                        cl, cr = el[::-1] + cl, er[::-1] + cr
                if b < len(full_l) - 1:
                    el, er = out_to_edge(full_l, b, 1), out_to_edge(full_r, b, 1)
                    if el and er:
                        cl, cr = cl + el, cr + er
                clipped = rc.Channel(**{**clipped.__dict__, "left": cl, "right": cr})
            plan = rc.quad_regions(clipped, min_size=min_size, max_size=max_size)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"{label}: {exc}") from exc
        poly = Polygon(rc.ring(plan["left"], plan["right"]))
        if not poly.is_valid:
            raise HTTPException(
                status_code=400,
                detail=f"{label}'s banks cross each other (a bend tighter than the channel is wide?). "
                "Draw the banks further apart there or narrow the channel.",
            )
        fitted = rc.Channel(**{**clipped.__dict__, "left": plan["left"], "right": plan["right"]})
        reaches.append(cj.Reach(fitted, plan["across"], plan["h_along"], label))
        plans.append(plan)
    if not reaches:
        return [], [], [], lines, pins, {}, warnings
    try:
        joined = cj.join(reaches, min_size=min_size, max_size=max_size, gap=CLEARANCE * min_size)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    warnings.extend(joined.warnings)
    kept: list[rc.Channel] = []
    regions: list[dict[str, Any]] = []
    patches: list[dict[str, Any]] = []
    for m in joined.channels:
        if m.rows:
            patches.append(m.patch())
            kept.append(m.channel)
            continue
        plan = plans[m.source]
        if m.changed:
            plan = rc.quad_regions(rc.Channel(**{**m.channel.__dict__, "across": m.across}), min_size=min_size, max_size=max_size)
        kept.append(rc.Channel(**{**m.channel.__dict__, "left": plan["left"], "right": plan["right"]}))
        for r in plan["regions"]:
            regions.append({**r, "h_along": plan["h_along"], "h_across": plan["h_across"], "tag": m.label})

    union = shapely.unary_union([Polygon(rc.ring(c.left, c.right)) for c in kept])
    keep_out = union.buffer(CLEARANCE * min_size, quad_segs=2)
    out_lines: list[list[tuple[float, float]]] = []
    for coords in lines:
        g = LineString(coords).difference(keep_out)
        for piece in getattr(g, "geoms", [g]):
            if piece.geom_type == "LineString" and piece.length >= min_size:
                out_lines.append([(float(x), float(y)) for x, y, *_ in piece.coords])
    out_pins: dict[str, tuple[float, float]] = {}
    in_channel: dict[str, tuple[float, float]] = {}
    for name, xy in pins.items():
        if keep_out.covers(Point(xy)):
            in_channel[name] = xy
        else:
            out_pins[name] = xy
    if in_channel:
        warnings.append(
            f"{len(in_channel)} junctions sit in a river channel; each is coupled to the channel vertex nearest it."
        )
    return kept, regions, patches, out_lines, out_pins, in_channel, warnings


def road_grade(road: rd.Road, raster: Optional[mk.Raster], step: float) -> float:
    """The slope along a road that three quarters of it stays under, off the DEM."""
    if raster is None:
        return 0.0
    _, mid, _ = rd.sections_of(road, step)
    z = sample_raster(raster, np.array([p[0] for p in mid]), np.array([p[1] for p in mid]))
    # Over five stations: from one to the next, lidar noise reads as slope.
    k = min(5, len(mid) - 1)
    run = np.array([math.dist(a, b) for a, b in zip(mid, mid[k:])])
    rise = np.abs(z[k:] - z[:-k])
    ok = np.isfinite(rise) & (run > 0.5 * step)
    return float(np.percentile(rise[ok] / run[ok], 75)) if ok.any() else 0.0


#: How many times larger a cell may be than its neighbor in a mesh with roads. The strip behind a
#: curb is 4 ft wide: held to MeshKit's usual 2, it rings every street with small triangles.
BESIDE_CURBS = 4.0
#: With roads the triangles may be sharper, degrees: it takes far fewer to grade away from the road's cells.
SHARPEST_BY_ROADS = 20.0


def longest_cell(strips: Sequence[rd.Strip]) -> float:
    """A little over the longest edge of the roads' cells: MeshKit refuses a patch whose cells
    are larger than the size asked for where they sit."""
    return 1.05 * max((math.dist(a, b) for s in strips for r, q in zip(s.rows, s.rows[1:]) for a, b in zip(r, q)), default=0.0)


def longest_side(patches: Sequence[dict[str, Any]]) -> float:
    """As :func:`longest_cell`, for channel quads made here."""
    return 1.05 * max((math.dist(p["xy"][a], p["xy"][b]) for p in patches for q in p["quads"] for a, b in zip(q, q[1:] + q[:1])), default=0.0)


def road_rings(laid: rd.Layout) -> list[list[tuple[float, float]]]:
    """The outlines of the strips and the corners."""
    return [s.outline() for s in laid.strips] + [r for c in laid.corners for r in c.outlines()]


def road_patches(laid: rd.Layout) -> list[dict[str, Any]]:
    return [s.patch() for s in laid.strips] + [p for c in laid.corners for p in c.patches()]


def corner_points(laid: rd.Layout) -> list[tuple[float, float]]:
    return [p for c in laid.corners for p in c.seeds]


def patch_surrounds(rings: Sequence[Sequence[tuple[float, float]]], longest: float, min_size: float) -> list[list[tuple[float, float]]]:
    """Rings round the roads (and channel quads made here) that the fine corridors along break
    lines keep out of: their small cells grade up at 0.25 a unit, and would ask for smaller
    cells than a road has."""
    from shapely.geometry import Polygon

    grow = max(CLEARANCE * min_size, (longest - min_size) / 0.25)
    return [[(x, y) for x, y in Polygon(r).buffer(grow, quad_segs=2).exterior.coords][:-1] for r in rings]


def keep_out_of_roads(
    laid: rd.Layout,
    lines: list[list[tuple[float, float]]],
    pins: dict[str, tuple[float, float]],
    min_size: float,
) -> tuple[list[list[tuple[float, float]]], dict[str, tuple[float, float]], dict[str, tuple[float, float]]]:
    """(break lines outside the roads, fixed points outside them, junctions in them)."""
    if not laid.strips and not laid.corners:
        return lines, pins, {}
    import shapely
    from shapely.geometry import LineString, Point, Polygon

    area = shapely.unary_union([Polygon(r) for r in road_rings(laid)]).buffer(CLEARANCE * min_size, quad_segs=2)
    shapely.prepare(area)
    out_lines = []
    for coords in lines:
        g = LineString(coords).difference(area)
        for piece in getattr(g, "geoms", [g]):
            if piece.geom_type == "LineString" and piece.length >= min_size:
                out_lines.append([(float(x), float(y)) for x, y, *_ in piece.coords])
    in_road = {name: xy for name, xy in pins.items() if area.covers(Point(xy))}
    return out_lines, {name: xy for name, xy in pins.items() if name not in in_road}, in_road


def with_channel_ends(
    outer: Sequence[tuple[float, float]],
    channels: Sequence[rc.Channel],
    min_size: float,
    extra: Sequence[Sequence[float]] = (),
) -> list[tuple[float, float]]:
    """The area's edge with the ends of channels that run out to it as vertices of its own.

    A channel cut back to the edge ends on it only to rounding; MeshKit reads a hair's breadth
    either way as the edge crossing the channel's quads, so the edge goes through them exactly.
    ``extra`` are more points to put in it where they lie on it (the quad regions' corners)."""
    ring = [tuple(p) for p in outer]
    ends = [p for c in channels for p in (c.left[0], c.left[-1], c.right[0], c.right[-1])] + [tuple(p[:2]) for p in extra]
    tol = 1e-3 * min_size
    adds: dict[int, list[tuple[float, tuple[float, float]]]] = {}
    for x, y in ends:
        for k, (ax, ay) in enumerate(ring):
            bx, by = ring[(k + 1) % len(ring)]
            l2 = (bx - ax) ** 2 + (by - ay) ** 2
            if not l2:
                continue
            t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2
            d = abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / math.sqrt(l2)
            if 0 < t < 1 and d < tol and math.dist((x, y), (ax, ay)) > tol and math.dist((x, y), (bx, by)) > tol:
                if all(math.dist((x, y), q) > 1e-9 for _, q in adds.get(k, [])):
                    adds.setdefault(k, []).append((t, (float(x), float(y))))
                break
    if not adds:
        return list(ring)
    out: list[tuple[float, float]] = []
    for k, p in enumerate(ring):
        out.append(p)
        out.extend(q for _, q in sorted(adds.get(k, [])))
    return out


def split_channel_ends(
    outer: Sequence[tuple[float, float]], regions: list[dict[str, Any]]
) -> tuple[list[tuple[float, float]], list[dict[str, Any]]]:
    """Cut each channel end that lies along the area's edge into its cells' widths, in both.

    MeshKit splits a quad region's side into cells itself; along a slanted edge of the area
    those points miss the edge by a rounding error and it reads the edge as crossing the
    channel. With the points given (the same numbers in the edge and in the region) it doesn't."""
    ring = [tuple(p) for p in outer]
    where = {p: i for i, p in enumerate(ring)}
    n = len(ring)
    adds: dict[int, list[tuple[float, float]]] = {}
    out_regions = []
    for r in regions:
        pts = [tuple(p) for p in r["ring"]]
        corners = list(r["corners"])
        h = float(r["h_across"])
        m = len(pts)
        new_pts: list[tuple[float, float]] = []
        shift = [0] * m
        extra = 0
        for i in range(m):
            new_pts.append(pts[i])
            shift[i] = extra
            a, b = pts[i], pts[(i + 1) % m]
            ia, ib = where.get(a), where.get(b)
            if ia is None or ib is None or ((ia + 1) % n != ib and (ib + 1) % n != ia):
                continue
            # No piece longer than the cell width, or MeshKit splits it again off the edge.
            k = max(1, math.ceil(math.dist(a, b) / h - 1e-9))
            while math.dist(a, b) / k > h:
                k += 1
            mid = [(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k) for j in range(1, k)]
            new_pts.extend(mid)
            extra += len(mid)
            if (ia + 1) % n == ib:
                adds[ia] = mid
            else:
                adds[ib] = mid[::-1]
        out_regions.append({**r, "ring": new_pts, "corners": [c + shift[c] for c in corners]})
    if not adds:
        return list(ring), regions
    edge: list[tuple[float, float]] = []
    for i, p in enumerate(ring):
        edge.append(p)
        edge.extend(adds.get(i, []))
    return edge, out_regions


def level_channels(r: mk.Raster, channels: Sequence[rc.Channel]) -> mk.Raster:
    """The DEM MeshKit checks the mesh against, with each channel replaced by the surface its
    stations span: inside each piece between two stations, the plane through the DEM at the
    piece's four bank points (two triangles), carried a little past both ends. (The browser's
    MeshKit inserts the channel as a fixed patch, which it refuses outright on a miss, so the
    browser levels a little past the banks too; MeshKit's quad regions here only repair, and
    the wider band would cost the floodplain cells along the banks their fit.)

    A channel's quads are cut in and given their own bed after meshing, so judging them
    against the lidar is pointless and costly: the banks sit on the step from the flattened
    water up to the bank, so the quads beside them miss the terrain tolerance and MeshKit
    halves their spacing (several times over) to repair them. Vertex heights still come
    from the real DEM.
    """
    h = r.heights.copy()
    (x0, y0), (dx, dy) = r.origin, r.spacing
    rows, cols = h.shape

    def plane(tri: list[tuple[float, float]], zs: list[float]) -> None:
        (ax, ay), (bx, by), (cx, cy) = tri
        det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(det) < 1e-12 or not all(np.isfinite(zs)):
            return
        c0 = max(0, int(math.floor((min(ax, bx, cx) - x0) / dx)))
        c1 = min(cols - 1, int(math.ceil((max(ax, bx, cx) - x0) / dx)))
        r0 = max(0, int(math.floor((min(ay, by, cy) - y0) / dy)))
        r1 = min(rows - 1, int(math.ceil((max(ay, by, cy) - y0) / dy)))
        if c1 < c0 or r1 < r0:
            return
        jj, ii = np.mgrid[r0 : r1 + 1, c0 : c1 + 1]
        X, Y = x0 + ii * dx, y0 + jj * dy
        l1 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / det
        l2 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / det
        l3 = 1.0 - l1 - l2
        inside = (l1 >= -1e-9) & (l2 >= -1e-9) & (l3 >= -1e-9)
        sub = h[r0 : r1 + 1, c0 : c1 + 1]
        sub[inside] = (l1 * zs[0] + l2 * zs[1] + l3 * zs[2])[inside]

    # Past each end too (a DEM cell and a half, at the end's heights): where a channel runs
    # out through the edge of the area, MeshKit looks at the DEM just beyond its last piece.
    e = 1.5 * max(dx, dy)

    def beyond(a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
        d = math.hypot(a[0] - b[0], a[1] - b[1]) or 1.0
        return (a[0] + (a[0] - b[0]) / d * e, a[1] + (a[1] - b[1]) / d * e)

    for ch in channels:
        n = min(len(ch.left), len(ch.right))
        if n < 2:
            continue
        L0, R0 = list(ch.left[:n]), list(ch.right[:n])
        zl = list(sample_raster(r, np.array([p[0] for p in L0]), np.array([p[1] for p in L0])))
        zr = list(sample_raster(r, np.array([p[0] for p in R0]), np.array([p[1] for p in R0])))
        L = [beyond(L0[0], L0[1]), *L0, beyond(L0[-1], L0[-2])]
        R = [beyond(R0[0], R0[1]), *R0, beyond(R0[-1], R0[-2])]
        zl = [zl[0], *zl, zl[-1]]
        zr = [zr[0], *zr, zr[-1]]
        for j in range(len(L) - 1):
            plane([L[j], L[j + 1], R[j + 1]], [zl[j], zl[j + 1], zr[j + 1]])
            plane([L[j], R[j + 1], R[j]], [zl[j], zr[j + 1], zr[j]])
    return mk.Raster(heights=h, origin=r.origin, spacing=r.spacing, identity=r.identity + ":channels")


# ---------------------------------------------------------------- service
class MeshGenerateService:
    #: [2D_VERTEX_NODE_MAP] discharge coefficient for nodes placed on the mesh.
    coupling_cd = DEFAULT_COUPLING_CD

    def build(
        self,
        *,
        polygon: Sequence[tuple[float, float]],
        max_size: float,
        min_size: Optional[float] = None,
        mannings_n: float = 0.03,
        dem_layer_id: Optional[str] = None,
        dem_path: Optional[Path] = None,
        raster: Optional[mk.Raster] = None,
        constant_z: Optional[float] = None,
        terrain_tolerance: Optional[float] = None,
        breaklines: Sequence[Sequence[tuple[float, float]]] = (),
        fixed_points: Optional[dict[str, tuple[float, float]]] = None,
        holes: Sequence[Sequence[tuple[float, float]]] = (),
        gradation: float = 0.25,
        horizontal_unit: str = "m",
        vertical_unit: str = "m",
        crs: str = "",
        max_cells: int = MAX_CELLS,
        channels: Sequence[rc.Channel] = (),
        roads: Sequence[dict[str, Any]] = (),
    ) -> GeneratedMesh:
        """Mesh ``polygon`` with MeshKit.

        ``max_size``/``min_size`` are nominal cell edge lengths in XY units (``min_size`` defaults
        to half ``max_size``). Terrain comes from
        ``raster``, else ``dem_path``, else the project DEM ``dem_layer_id``; ``constant_z``
        meshes a flat surface. ``holes`` are rings left out of the mesh (buildings, islands).
        ``fixed_points`` (name → XY) become vertices, reported in
        ``node_vertices``. ``terrain_tolerance`` is in Z units (default 0.1 m).
        ``channels`` are river channels meshed with bank-following quads, given their own
        Manning's n and a bed cut below the DEM (see :mod:`app.services.river_channels`).
        Where one runs into another, its quads end on the other's (see :mod:`app.services.channel_joins`).
        ``roads`` (the API's ``MeshRoad`` rows) are meshed with rows of quads along the
        pavement, with a crown and curbs (see :mod:`app.services.roads`).
        """
        if max_size <= 0:
            raise HTTPException(status_code=400, detail="The largest cell size must be positive")
        min_size = float(min_size) if min_size and min_size > 0 else max_size / 2.0
        if min_size > max_size:
            raise HTTPException(status_code=400, detail="The smallest cell size can't be larger than the largest")
        mannings = mannings_n if mannings_n > 0 else 0.03

        outer, holes, lines, pins, warnings = prepare_sources(
            polygon, breaklines, dict(fixed_points or {}), min_size, holes=holes
        )
        source = (outer, lines, pins)
        chans, regions, joined, lines, pins, inside_pins, ch_warn = prepare_channels(
            channels, outer, holes, lines, pins, min_size, max_size
        )
        warnings.extend(ch_warn)
        outer = with_channel_ends(outer, chans, min_size, extra=[p for r in regions for p in r["ring"]] + [p for q in joined for p in q["xy"]])
        outer, regions = split_channel_ends(outer, regions)
        ends_on_edge = len(outer) > len(source[0])

        if raster is None and constant_z is None:
            if dem_path is None:
                from app.services.gis_service import gis_service

                dem_path = gis_service._resolve_dem_path(dem_layer_id)
            raster = read_dem_raster(
                dem_path, polygon_bbox(outer), min_spacing=min_size, identity=str(dem_layer_id or dem_path.name)
            )
        if raster is not None and constant_z is None:
            raster, fill_warn = fill_raster_gaps(raster, outer)
            warnings.extend(fill_warn)
        if constant_z is not None:
            raster = None
            dem_layer_id = None
            warnings.append(f"Used constant Z={constant_z}")

        v_m = METRES_PER_UNIT.get(vertical_unit, 1.0)
        unit_ft = 0.3048 / METRES_PER_UNIT.get(horizontal_unit, 1.0)
        road_specs: list[rd.Road] = []
        for i, row in enumerate(roads):
            try:
                road = rd.from_dict(row, unit_ft=unit_ft)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=f"{row.get('name') or f'Road {i + 1}'}: {exc}") from exc
            road.grade = road.grade or road_grade(road, raster, rd.STATION_FT * unit_ft) * v_m / METRES_PER_UNIT.get(horizontal_unit, 1.0)
            road_specs.append(road)

        def lay_roads() -> rd.Layout:
            return rd.layout(
                road_specs,
                outer,
                holes,
                gap=CLEARANCE * min_size,
                max_size=0.95 * max_size,  # MeshKit holds a patch's cells to the size field, with rounding
                unit_ft=unit_ft,
                z_unit_ft=0.3048 / v_m,
                avoid=[rc.ring(c.left, c.right) for c in chans],
            )

        def corridors() -> list[tuple[list[tuple[float, float]], float]]:
            clear = [rc.ring(c.left, c.right) for c in chans] + patch_surrounds(road_rings(laid), longest_cell(laid.strips), min_size)
            clear += patch_surrounds([rc.ring(c.left, c.right) for c in chans] if joined else [], longest_side(joined), min_size)
            return [(ring, min_size) for ring in breakline_corridors(lines, outer, 2.0 * min_size, keep_out=clear)]

        laid = lay_roads()
        warnings.extend(laid.warnings)
        lines, pins, road_pins = keep_out_of_roads(laid, lines, pins, min_size)
        tol = terrain_tolerance if terrain_tolerance is not None else DEFAULT_TERRAIN_TOLERANCE_M / v_m
        job = mk.MeshJob(
            outer=outer,
            holes=holes,
            breaklines=lines,
            fixed_points=[*pins.values(), *corner_points(laid)],
            size_regions=corridors(),
            near_size=max(0.5 * max_size, longest_cell(laid.strips), longest_side(joined)) if laid.strips or joined else 0.0,
            max_size=float(max_size),
            min_size=min_size,
            raster=level_channels(raster, chans) if raster is not None and chans else raster,
            terrain_tolerance=float(tol) if raster is not None else 0.0,
            gradation=gradation,
            adjacent_ratio=BESIDE_CURBS if laid.strips else 2.0,
            minimum_angle=SHARPEST_BY_ROADS if laid.strips else 28.0,
            flat_elevation=float(constant_z or 0.0),
            horizontal_metres_per_unit=METRES_PER_UNIT.get(horizontal_unit, 1.0),
            vertical_metres_per_unit=v_m,
            crs=crs,
            max_cells=int(max_cells),
            quad_regions=regions,
            fixed_patches=joined + road_patches(laid),
        )
        try:
            try:
                out = mk.run(job)
            except mk.MeshKitError:
                if not ends_on_edge:
                    raise
                # MeshKit can read a channel's end on a slanted edge of the area as crossing it;
                # then stop the channels half a smallest cell inside the edge instead.
                outer, lines, pins = source
                chans, regions, joined, lines, pins, inside_pins, _ = prepare_channels(
                    channels, outer, holes, lines, pins, min_size, max_size, to_edge=False
                )
                laid = lay_roads()
                lines, pins, road_pins = keep_out_of_roads(laid, lines, pins, min_size)
                job = replace(
                    job,
                    outer=outer,
                    breaklines=lines,
                    fixed_points=[*pins.values(), *corner_points(laid)],
                    size_regions=corridors(),
                    raster=level_channels(raster, chans) if raster is not None and chans else raster,
                    quad_regions=regions,
                    fixed_patches=joined + road_patches(laid),
                )
                out = mk.run(job)
                warnings.append("The river channels stop just inside the 2D area's edge: MeshKit couldn't end them on it there.")
        except mk.MeshKitError as exc:
            raise HTTPException(status_code=400, detail=f"Meshing failed: {exc}") from exc

        xs, ys = out.vertices[:, 0], out.vertices[:, 1]
        if raster is not None:
            zs, fill_warn = fill_nodata_nearest(xs, ys, sample_raster(raster, xs, ys))
            warnings.extend(fill_warn)
        else:
            zs = np.full(len(xs), float(constant_z or 0.0))
        warnings.extend(out.warnings)

        vertices = [(float(x), float(y), float(z)) for x, y, z in zip(xs, ys, zs)]
        triangles = [(int(a), int(b), int(c), mannings) for a, b, c in out.triangles]
        quads = [(int(a), int(b), int(c), int(d), mannings) for a, b, c, d in (out.quads if out.quads is not None else [])]
        node_vertices = {name: vid for name, vid in zip(pins.keys(), out.fixed_vertex)}
        applied = rc.apply(vertices, triangles, quads, chans)
        vertices, triangles, quads = applied.vertices, applied.triangles, applied.quads
        paved = rd.apply(vertices, quads, laid.strips, laid.corners, triangles)
        vertices, quads, triangles = paved.vertices, paved.quads, paved.triangles
        node_vertices.update(rd.couple(road_pins, vertices, paved.gutters))
        if road_pins:
            warnings.append(f"{len(road_pins)} junctions sit in a road; each is coupled to the gutter vertex nearest it.")
        if inside_pins:
            # Junctions in a channel couple to the channel vertex nearest them.
            vx, vy = out.vertices[:, 0], out.vertices[:, 1]
            for name, (x, y) in inside_pins.items():
                node_vertices[name] = int(np.argmin((vx - x) ** 2 + (vy - y) ** 2))
        report = dict(out.report)
        report["meshkit_version"] = out.meshkit_version
        return GeneratedMesh(
            vertices=vertices,
            triangles=triangles,
            max_size=float(max_size),
            min_size=min_size,
            mannings_n=mannings,
            dem_layer_id=dem_layer_id,
            node_vertices=node_vertices,
            breakline_count=len(lines),
            terrain_tolerance=float(tol) if raster is not None else 0.0,
            report=report,
            warnings=warnings,
            quads=quads,
            initial_hgl=applied.initial_hgl,
            channel_count=len(chans),
            channel_cells=applied.channel_cells,
            deepest_cut=applied.deepest_cut,
            road_strips=sum(not s.joins for s in laid.strips),
            road_corners=len(laid.corners) + sum(s.joins for s in laid.strips),
            road_cells=paved.road_cells,
            road_length=sum(s.length for s in laid.strips),
        )

    def build_for_project(
        self,
        inp: Path,
        *,
        polygon: Sequence[tuple[float, float]],
        max_size: float,
        min_size: Optional[float] = None,
        mannings_n: float = 0.03,
        dem_layer_id: Optional[str] = None,
        constant_z: Optional[float] = None,
        terrain_tolerance: Optional[float] = None,
        follow_channels: bool = True,
        pin_nodes: bool = True,
        breakline_layer_ids: Sequence[str] = (),
        crs: str = "",
        channels: Sequence[rc.Channel] = (),
        roads: Sequence[dict[str, Any]] = (),
    ) -> GeneratedMesh:
        """Mesh an area of the open project, with its channels, junctions and chosen line layers."""
        from app.services.inp_model_service import inp_model_service, length_unit_from_proj4
        from app.services.project_service import project_service

        lines, pins = network_sources(inp, follow_channels=follow_channels, pin_nodes=pin_nodes)
        lines = lines + layer_lines(breakline_layer_ids)
        h_unit = length_unit_from_proj4(project_service.get_crs_proj4()) or inp_model_service.detect_length_unit(inp)
        return self.build(
            polygon=polygon,
            max_size=max_size,
            min_size=min_size,
            mannings_n=mannings_n,
            dem_layer_id=dem_layer_id,
            constant_z=constant_z,
            terrain_tolerance=terrain_tolerance,
            breaklines=lines,
            fixed_points=pins,
            horizontal_unit=h_unit,
            vertical_unit=inp_model_service.detect_length_unit(inp),
            crs=crs,
            channels=channels,
            roads=roads,
        )

    def preview_payload(self, mesh: GeneratedMesh, *, crs: str = "EPSG:25832") -> dict[str, Any]:
        return {
            "crs": crs,
            "bounds": mesh.bounds(),
            "geojson": mesh.to_geojson(),
            "counts": {
                "vertices": mesh.vertex_count,
                "triangles": mesh.triangle_count,
                "nodes_on_mesh": len(mesh.node_vertices),
                "breaklines": mesh.breakline_count,
                "quads": len(mesh.quads),
                "channels": mesh.channel_count,
                "channel_cells": mesh.channel_cells,
                "road_strips": mesh.road_strips,
                "road_corners": mesh.road_corners,
                "road_cells": mesh.road_cells,
                "road_length": round(mesh.road_length),
            },
            "sizes": mesh.size_stats(),
            "warnings": mesh.warnings,
            "cell_size": mesh.max_size,
            "min_cell_size": mesh.min_size,
            "terrain_tolerance": mesh.terrain_tolerance,
            "mannings_n": mesh.mannings_n,
            "dem_layer_id": mesh.dem_layer_id,
            "mesher": f"HydroCouple MeshKit {mesh.report.get('meshkit_version', '')}".strip(),
        }


mesh_generate_service = MeshGenerateService()
