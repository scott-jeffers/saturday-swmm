"""The one place that talks to HydroCouple MeshKit (``hydrocouple.meshkit``, imports as ``meshkit``).

Saturday-SWMM meshes 2D surfaces with Caleb Buahin's MeshKit, the mesher extracted from the
OpenSWMM GUI (Apache-2.0, https://github.com/HydroCouple/Meshkit). Everything else in the app
builds a neutral :class:`MeshJob` and reads a neutral :class:`MeshOutput`; only this module knows
MeshKit's request keys and report fields. To adopt a new MeshKit release:

1. Bump the pin in ``backend/requirements.txt``, ``backend/pyproject.toml`` and the Windows lock,
   and ``TESTED_MESHKIT`` below.
2. Read MeshKit's CHANGELOG for renamed request keys or report fields and update
   :func:`to_request` / :func:`run` here.
3. Run ``pytest backend/tests/test_mesh_generate.py``.

Request reference: ``python/docs/guide/requests.rst`` in the MeshKit repository.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from typing import Any, Optional, Sequence


class _LazyNumpy:
    """``numpy``, imported on first use: the in-browser backend (Pyodide) imports this module
    through the API routers but has no NumPy, and never meshes."""

    def __getattr__(self, name: str):
        import numpy

        return getattr(numpy, name)


np = _LazyNumpy()


#: The MeshKit release this adapter was written and tested against.
TESTED_MESHKIT = "0.4.2"

#: Report statuses that carry a usable mesh.
_OK = {"complete", "complete_with_exceptions"}

#: Report counters that, when non-zero, become warnings for the user.
_EXCEPTION_COUNTERS = {
    "terrain_conflicts": "cells depart from the DEM by more than the terrain tolerance (usually sharp breaks narrower than the smallest cell)",
    "size_conflicts": "cells are larger than the size asked for there",
    "transition_conflicts": "neighbouring cells change size faster than asked",
    "edge_conflicts": "edges are shorter than the smallest edge allowed",
}


class MeshKitError(RuntimeError):
    """MeshKit refused or failed the job. ``code`` is MeshKit's own reason code."""

    def __init__(self, message: str, code: str = "", status: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.status = status


@dataclass
class Raster:
    """A terrain grid in the mesh's XY frame. Row 0 is the *southern* row (Y increases with row)."""

    heights: np.ndarray  # float32/float64 (rows, cols), NaN = no data
    origin: tuple[float, float]  # XY of heights[0, 0] (a sample point, not a pixel corner)
    spacing: tuple[float, float]  # positive dx, dy
    identity: str = ""


@dataclass
class MeshJob:
    """What to mesh, in plain geometry. All XY in one planar frame; Z in vertical units."""

    outer: Sequence[tuple[float, float]]  # domain ring, open or closed
    max_size: float  # largest cell (nominal edge length)
    min_size: float  # smallest target cell, used along break lines and around fixed points
    holes: Sequence[Sequence[tuple[float, float]]] = ()
    #: Lines the mesh must follow with cell edges (creeks, banks, curbs, street crowns).
    #: Must not cross one another except at shared vertices.
    breaklines: Sequence[Sequence[tuple[float, float]]] = ()
    #: Points that must become mesh vertices, e.g. manholes; returned by index in ``fixed_vertex``.
    fixed_points: Sequence[tuple[float, float]] = ()
    #: Areas meshed at a set size: (ring, size) rows, e.g. a corridor along each break line.
    size_regions: Sequence[tuple[Sequence[tuple[float, float]], float]] = ()
    #: Size at the constraints (edges, fixed points) where the size field starts; default max_size / 2.
    near_size: float = 0.0
    raster: Optional[Raster] = None
    #: Largest allowed gap between the mesh surface and the raster (Z units); 0 turns terrain
    #: sizing off. With a raster, cells shrink where the ground bends and grow where it's flat.
    terrain_tolerance: float = 0.0
    #: Growth of cell size per unit distance away from break lines, fixed points and edges.
    gradation: float = 0.25
    #: How many times larger a cell may be than its neighbor.
    adjacent_ratio: float = 2.0
    #: The sharpest corner a triangle may have, degrees (a goal: sharp corners in the outlines stay).
    minimum_angle: float = 28.0
    flat_elevation: float = 0.0
    horizontal_metres_per_unit: float = 1.0
    vertical_metres_per_unit: float = 1.0
    crs: str = ""
    max_cells: int = 20_000_000
    smoothing_passes: int = 2
    coarsen_passes: int = 2
    #: Four-sided areas filled with quadrilaterals (river channels): rows of
    #: ``{"ring", "corners", "h_along", "h_across", "along_angle"}``. Rings may share whole
    #: edges with one another but must not overlap, and no break line or fixed point may
    #: enter them. Any entry switches MeshKit to mixed cells.
    quad_regions: Sequence[dict[str, Any]] = ()
    #: Quads made beforehand and kept exactly as given (road strips): rows of ``{"xy", "quads",
    #: "boundary", "tag"}`` in the patch's own vertex numbers, quads counter-clockwise. They must
    #: not touch one another or any other constraint.
    fixed_patches: Sequence[dict[str, Any]] = ()


@dataclass
class MeshOutput:
    vertices: np.ndarray  # float64 (N, 3)
    triangles: np.ndarray  # int64 (M, 3), counter-clockwise
    fixed_vertex: list[int]  # mesh vertex of each MeshJob.fixed_points entry
    report: dict[str, Any]
    warnings: list[str] = field(default_factory=list)
    meshkit_version: str = ""
    #: int64 (Q, 4), counter-clockwise; empty unless the job had ``quad_regions`` or ``fixed_patches``.
    quads: Any = None


def _meshkit():
    try:
        import meshkit  # type: ignore[import-not-found]
    except ImportError as exc:  # pragma: no cover - packaging problem
        raise MeshKitError(
            "MeshKit isn't installed. Install it with: pip install hydrocouple.meshkit==" + TESTED_MESHKIT,
            code="not_installed",
        ) from exc
    return meshkit


def version() -> str:
    """Installed MeshKit version (from the package metadata), or "" if it isn't installed."""
    from importlib import metadata

    try:
        return metadata.version("hydrocouple.meshkit")
    except metadata.PackageNotFoundError:
        return ""


def _open_ring(ring: Sequence[Sequence[float]]) -> list[tuple[float, float]]:
    pts = [(float(p[0]), float(p[1])) for p in ring]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    return pts


def to_request(job: MeshJob) -> dict[str, Any]:
    """Translate a :class:`MeshJob` into a MeshKit 0.3 request dict."""
    points: list[tuple[float, float]] = []
    paths: list[dict[str, Any]] = []

    def add(coords: Sequence[tuple[float, float]]) -> list[int]:
        start = len(points)
        points.extend((float(x), float(y)) for x, y in coords)
        return list(range(start, len(points)))

    outer = _open_ring(job.outer)
    if len(outer) < 3:
        raise MeshKitError("The mesh area needs at least three corners.", code="domain")
    paths.append({"kind": "outer", "vertices": add(outer), "marker": 1})
    for hole in job.holes:
        ring = _open_ring(hole)
        if len(ring) >= 3:
            paths.append({"kind": "hole", "vertices": add(ring), "marker": 2})
    for line in job.breaklines:
        if len(line) >= 2:
            paths.append({"kind": "line", "vertices": add(line), "marker": 3})
    fixed_start = len(points)
    add(job.fixed_points)

    max_size = float(job.max_size)
    min_size = float(min(job.min_size, max_size))
    options: dict[str, Any] = {
        "cells": "mixed" if job.quad_regions or job.fixed_patches else "triangles",
        "maximum_size": max_size,
        "minimum_target": min_size,
        # Never refuse a mesh for a sharp ditch the smallest cell can't resolve: report it instead.
        "strict_sizing": False,
        "adjacent_ratio": float(job.adjacent_ratio),
        "minimum_angle_degrees": float(job.minimum_angle),
        "smoothing_passes": int(job.smoothing_passes),
        "coarsen_passes": int(job.coarsen_passes),
        "flat_elevation": float(job.flat_elevation),
        "limits": {"max_cells": int(job.max_cells), "max_vertices": int(job.max_cells)},
    }
    if job.raster is not None and job.terrain_tolerance > 0:
        options["terrain_tolerance"] = float(job.terrain_tolerance)

    request: dict[str, Any] = {
        "points": np.asarray(points, dtype="float64").reshape(-1, 2),
        "paths": paths,
        "options": options,
        "metadata": {
            "horizontal_metres_per_unit": float(job.horizontal_metres_per_unit),
            "vertical_metres_per_unit": float(job.vertical_metres_per_unit),
            "crs": job.crs or "",
            "description": "Saturday-SWMM 2D surface",
        },
    }
    # Grade from the constraints (and the fine corridors along break lines) up to max_size.
    if (job.breaklines or job.fixed_points or job.size_regions or job.fixed_patches) and min_size < max_size:
        near = float(job.near_size) if job.near_size > 0 else 0.5 * max_size
        request["size_field"] = {
            "near_size": max(min_size, min(near, max_size)),
            "gradation": float(job.gradation),
            "max_size": max_size,
            "regions": [
                {"ring": np.asarray(_open_ring(ring), dtype="float64").reshape(-1, 2), "size": float(size)}
                for ring, size in job.size_regions
                if len(_open_ring(ring)) >= 3
            ],
        }
    if job.quad_regions:
        request["quad_regions"] = [
            {
                "ring": np.asarray(_open_ring(q["ring"]), dtype="float64").reshape(-1, 2),
                "cells": "required_quads",
                "corners": [int(c) for c in q["corners"]],
                "h_along": float(q["h_along"]),
                "h_across": float(q["h_across"]),
                "along_angle_degrees": float(q.get("along_angle", 0.0)),
                "tag": str(q.get("tag", "channel")),
                # MeshKit 0.4+: the bed is cut in after meshing, so lidar (water, not bed)
                # must not refine or refuse the channel. Its cells are reported terrain_exempt.
                "fit_terrain": False,
            }
            for q in job.quad_regions
        ]
    if job.fixed_patches:
        request["fixed_patches"] = [
            {
                "xy": np.asarray(p["xy"], dtype="float64").reshape(-1, 2),
                "quads": np.asarray(p["quads"], dtype="int64").reshape(-1, 4),
                "boundary": np.asarray(p["boundary"], dtype="int64").reshape(-1, 2),
                "tag": str(p.get("tag", "road")),
                # Its crown and curbs are set after meshing, finer than the DEM shows them.
                "fit_terrain": False,
            }
            for p in job.fixed_patches
        ]
    request["_fixed_start"] = fixed_start  # stripped in run()
    return request


def _raster_dict(r: Raster) -> dict[str, Any]:
    h = np.ascontiguousarray(r.heights, dtype="float64")
    return {
        "heights": h,
        "origin": [float(r.origin[0]), float(r.origin[1])],
        "spacing": [float(r.spacing[0]), float(r.spacing[1])],
    }


def _origin(ring: Sequence[Sequence[float]]) -> tuple[float, float]:
    """A round point near the area (whole thousands of units), or (0, 0) for small coordinates."""
    xs = [float(p[0]) for p in ring]
    ys = [float(p[1]) for p in ring]
    if not xs or max(abs(min(xs)), abs(min(ys))) < 1e4:
        return 0.0, 0.0
    return math.floor(min(xs) / 1000.0) * 1000.0, math.floor(min(ys) / 1000.0) * 1000.0


def _shifted(job: MeshJob, ox: float, oy: float) -> MeshJob:
    def pts(line: Sequence[Sequence[float]]) -> list[tuple[float, float]]:
        return [(float(p[0]) - ox, float(p[1]) - oy) for p in line]

    raster = job.raster
    if raster is not None:
        raster = Raster(heights=raster.heights, origin=(float(raster.origin[0]) - ox, float(raster.origin[1]) - oy),
                        spacing=raster.spacing, identity=f"{raster.identity}@{ox:g},{oy:g}" if raster.identity else "")
    return replace(
        job,
        outer=pts(job.outer),
        holes=[pts(h) for h in job.holes],
        breaklines=[pts(b) for b in job.breaklines],
        fixed_points=pts(job.fixed_points),
        size_regions=[(pts(r), size) for r, size in job.size_regions],
        quad_regions=[{**q, "ring": pts(q["ring"])} for q in job.quad_regions],
        fixed_patches=[{**p, "xy": pts(p["xy"])} for p in job.fixed_patches],
        raster=raster,
    )


def run(job: MeshJob) -> MeshOutput:
    """Mesh ``job`` with MeshKit. Raises :class:`MeshKitError` when MeshKit refuses it."""
    mk = _meshkit()
    # Mesh near (0, 0): state-plane coordinates (millions of feet) leave MeshKit's geometry tests
    # too few digits where constraints meet along a slanted line (a channel's end on the area's
    # edge reads as crossing it). Subtracting a round origin is exact; it's added back below.
    ox, oy = _origin(job.outer)
    if ox or oy:
        job = _shifted(job, ox, oy)
    request = to_request(job)
    fixed_start = request.pop("_fixed_start")
    raster = _raster_dict(job.raster) if job.raster is not None else None
    try:
        result = mk.run(
            request,
            raster=raster,
            provider_identity=(job.raster.identity if job.raster is not None else ""),
        )
    except ValueError as exc:
        raise MeshKitError(f"MeshKit rejected the request: {exc}", code="request") from exc
    rep = result.report
    status = str(rep.get("status", ""))
    if status not in _OK:
        code = str(rep.get("code", ""))
        msg = str(rep.get("message", "")) or status
        if status == "resource_limit":
            msg = (
                f"The mesh would need more than {job.max_cells:,} cells. "
                "Raise the largest and smallest cell sizes or draw a smaller area."
            )
        raise MeshKitError(msg, code=code, status=status)

    verts = np.array(result.vertices, dtype="float64", copy=True).reshape(-1, 3)
    verts[:, 0] += ox
    verts[:, 1] += oy
    cells = np.array(result.cells, dtype="int64", copy=True).reshape(-1, 4)
    types = np.array(result.cell_types, dtype="uint8", copy=True).reshape(-1)
    if (types == 4).any() and not (job.quad_regions or job.fixed_patches):  # pragma: no cover
        raise MeshKitError("MeshKit returned quadrilaterals for a triangle mesh.")
    tris = cells[types == 3, :3]
    quads = cells[types == 4, :4]

    mapping = np.array(result.input_mapping, dtype="int64", copy=True).reshape(-1)
    fixed = [int(mapping[fixed_start + i]) for i in range(len(job.fixed_points))] if mapping.size else []

    warnings: list[str] = []
    for key, text in _EXCEPTION_COUNTERS.items():
        n = int(rep.get(key, 0) or 0)
        if n:
            warnings.append(f"{n:,} {text}.")
    if int(rep.get("terrain_unknown", 0) or 0):
        warnings.append(f"{int(rep['terrain_unknown']):,} cells have no DEM under part of them.")
    # MeshKit 0.4+: its own advisory notes (e.g. "looks like longitude/latitude").
    warnings.extend(str(w) for w in (rep.get("warnings") or []) if str(w).strip())

    summary = {
        k: rep.get(k)
        for k in (
            "status",
            "seconds",
            "vertices",
            "triangles",
            "terrain_conflicts",
            "size_conflicts",
            "transition_conflicts",
            "largest_adjacent_ratio",
            "largest_terrain_ratio",
            "constraint_audit_passed",
            "algorithm_version",
        )
        if k in rep
    }
    if job.quad_regions:
        summary["quads"] = int(len(quads))
        planning = rep.get("planning") or []
        summary["channel_repairs"] = int(sum(1 for p in planning if int(p.get("repair_rounds", 0) or 0) > 0))
        failed = [p for p in planning if str(p.get("disposition", "")).lower().startswith("required")]
        if failed:
            raise MeshKitError(
                "MeshKit couldn't fill a river channel with quads: " + str(failed[0].get("reason", "")),
                code="channel",
                status=status,
            )
    return MeshOutput(
        vertices=verts,
        triangles=tris,
        quads=quads,
        fixed_vertex=fixed,
        report=summary,
        warnings=warnings,
        meshkit_version=version(),
    )


def nominal_sizes(vertices: np.ndarray, triangles: np.ndarray) -> np.ndarray:
    """Side of the equilateral triangle with each cell's area (MeshKit's 'nominal size')."""
    a = vertices[triangles[:, 1], :2] - vertices[triangles[:, 0], :2]
    b = vertices[triangles[:, 2], :2] - vertices[triangles[:, 0], :2]
    area = 0.5 * np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0])
    return np.sqrt(4.0 * area / math.sqrt(3.0))
