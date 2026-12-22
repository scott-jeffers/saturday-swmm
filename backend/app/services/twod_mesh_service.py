"""Parse OpenSWMM [2D_*] INP / .2dm sections into mesh GeoJSON."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path
import re
from typing import Any, Optional

from fastapi import HTTPException

from app.services.fs_utils import atomic_write_text
from app.services.inp_model_service import ParsedModel, _f, _is_comment, _tokenize, inp_model_service

# Above this triangle count, skip per-feature GeoJSON and ship indexed arrays.
# Keep in sync with frontend MESH_LARGE_THRESHOLD / docs/ARCHITECTURE.md.
MESH_GEOJSON_TRIANGLE_LIMIT = 20_000
_GEOJSON_TRIANGLE_LIMIT = MESH_GEOJSON_TRIANGLE_LIMIT  # alias for callers


@dataclass
class TwoDOptions:
    output_file: Optional[str] = None
    report_2d: bool = True
    dry_depth: Optional[float] = None
    raw: dict[str, str] = field(default_factory=dict)


@dataclass
class TwoDMesh:
    path: Path
    mtime: float
    options: TwoDOptions
    vertices: list[tuple[float, float, float]]  # (x, y, z)
    triangles: list[tuple[int, int, int, float]]  # (v1, v2, v3, mannings_n)
    vertex_node_map: dict[int, dict[str, Any]] = field(default_factory=dict)
    # (triangle_index, edge 0..2) -> {bc_type, param1, param2, group}
    boundary_conditions: dict[tuple[int, int], dict[str, Any]] = field(default_factory=dict)
    mesh_file: Optional[str] = None
    # The boundary rows were written with the old v1-v2, v2-v3, v3-v1 edge numbering
    # (Saturday-SWMM's boundary editor before the fix). boundary_conditions holds them
    # renumbered; the file on disk still has the old numbers until renumbered.
    legacy_edge_numbering: bool = False
    #: [2D_QUADS] cells (river channels): v1, v2, v3, v4, mannings_n. OpenSWMM numbers
    #: cells triangles first, then quads, so quad j is cell len(triangles) + j.
    quads: list[tuple[int, int, int, int, float]] = field(default_factory=list)
    _display: Optional[tuple[list[tuple[int, int, int]], Optional[list[int]]]] = field(default=None, repr=False)

    @property
    def has_mesh(self) -> bool:
        return len(self.vertices) > 0 and (len(self.triangles) > 0 or len(self.quads) > 0)

    @property
    def cell_count(self) -> int:
        return len(self.triangles) + len(self.quads)

    def cell(self, index: int) -> tuple[tuple[int, ...], float]:
        """(vertex indices, Manning's n) of unified cell ``index``."""
        nt = len(self.triangles)
        if index < nt:
            t = self.triangles[index]
            return (t[0], t[1], t[2]), t[3]
        q = self.quads[index - nt]
        return (q[0], q[1], q[2], q[3]), q[4]

    def display(self) -> tuple[list[tuple[int, int, int]], Optional[list[int]]]:
        """The mesh as the map draws it: triangles, each quad split in two (a,b,c)+(a,c,d).

        Returns (display triangles, cell of each display triangle). The second is None for an
        all-triangle mesh, where display triangle i is cell i. See :func:`display_split`.
        """
        if self._display is None:
            self._display = display_split([t[:3] for t in self.triangles], [q[:4] for q in self.quads])
        return self._display

    def bounds(self) -> Optional[tuple[float, float, float, float]]:
        if not self.vertices:
            return None
        xs = [v[0] for v in self.vertices]
        ys = [v[1] for v in self.vertices]
        return (min(xs), min(ys), max(xs), max(ys))


# OpenSWMM / SWMM6 2D edge BC types (INP strings).
BC_TYPES = (
    "WALL",
    "NORMAL_FLOW",
    "SPECIFIED_STAGE",
    "SPECIFIED_FLOW",
    "RATING_CURVE",
    "TS_STAGE",
    "TS_FLOW",
)
DEFAULT_BC_TYPE = "WALL"

# The edge number of a data row in [2D_BOUNDARY_CONDITIONS]: the second token.
_BC_EDGE_RE = re.compile(r"^(\s*\S+\s+)([0-2])(?=\s|$)")


def display_split(
    triangles: Any, quads: Any
) -> tuple[list[tuple[int, int, int]], Optional[list[int]]]:
    """Triangles to draw a mixed mesh with, and the cell each one belongs to.

    The map, the result readers and the browser package (.ss2d) all work on triangles. A
    quad cell is drawn as two triangles, (a, b, c) and (a, c, d), after every triangle cell,
    and per-cell results are repeated onto both halves (``cell_of``). With no quads the
    triangles are the cells and ``cell_of`` is None. ``twod_output_service`` splits the
    HDF5's cells the same way.
    """
    tris = [(int(t[0]), int(t[1]), int(t[2])) for t in triangles]
    if not len(quads):
        return tris, None
    nt = len(tris)
    cell_of = list(range(nt))
    for j, q in enumerate(quads):
        a, b, c, d = int(q[0]), int(q[1]), int(q[2]), int(q[3])
        tris.append((a, b, c))
        tris.append((a, c, d))
        cell_of += [nt + j, nt + j]
    return tris, cell_of


def cell_edge_vertices(vs: tuple[int, ...]) -> tuple[tuple[int, int], ...]:
    """A cell's sides in OpenSWMM's local edge order: edge k = (v[k+1], v[k+2]) (mod n).

    For a triangle that is the side opposite vertex k (:func:`triangle_edge_vertices`).
    """
    n = len(vs)
    return tuple((vs[(k + 1) % n], vs[(k + 2) % n]) for k in range(n))


def triangle_edge_vertices(v1: int, v2: int, v3: int) -> tuple[tuple[int, int], ...]:
    """A triangle's sides in OpenSWMM's local edge order.

    OpenSWMM numbers a triangle's edges by the vertex opposite them: edge k joins
    the two vertices other than vertex k, so edge 0 = v2-v3, 1 = v3-v1, 2 = v1-v2
    (the order Surface2D.get_cell_neighbours reports).
    """
    return ((v2, v3), (v3, v1), (v1, v2))


def legacy_edge_to_engine(edge: int) -> int:
    """The engine's number for the side the old editor numbered ``edge``.

    The old numbering was 0 = v1-v2, 1 = v2-v3, 2 = v3-v1.
    """
    return (edge + 2) % 3


def uses_legacy_edge_numbering(
    open_edges: set[tuple[int, int]], rows: Any
) -> bool:
    """Whether boundary rows were numbered the old way.

    True when every row sits on an exterior side under the old numbering and at
    least one does not under the engine's. The old editor only accepted exterior
    sides, so a file it wrote passes the first test; a correctly numbered file
    fails the first test as soon as one row lands on a side the old numbering
    called interior.
    """
    keys = list(rows)
    if not keys:
        return False
    legacy_open = {(ti, (k + 1) % 3) for ti, k in open_edges}
    return all(key in legacy_open for key in keys) and any(
        key not in open_edges for key in keys
    )


class TwoDMeshService:
    def __init__(self) -> None:
        self._cache: Optional[TwoDMesh] = None

    def invalidate(self) -> None:
        self._cache = None

    def load(self, inp_path: Path) -> TwoDMesh:
        model = inp_model_service.load(inp_path)
        mesh_ref = self.resolve_mesh_file(model)
        mtime = model.mtime
        if mesh_ref is not None and mesh_ref.is_file():
            mtime = max(mtime, mesh_ref.stat().st_mtime)
        if (
            self._cache is not None
            and self._cache.path == inp_path
            and math.isclose(self._cache.mtime, mtime, abs_tol=1e-9)
        ):
            return self._cache
        mesh = self._build(model, cache_mtime=mtime)
        self._cache = mesh
        return mesh

    def has_2d_mesh(self, inp_path: Path) -> bool:
        return self.load(inp_path).has_mesh

    def parse_2d_mesh_file_ref(self, model: ParsedModel) -> Optional[str]:
        """Return the FILE= path from [2D_MESH_FILE], if present."""
        for _, raw in model.sections.get("2D_MESH_FILE", []):
            if _is_comment(raw):
                continue
            toks = _tokenize(raw)
            if len(toks) >= 2 and toks[0].upper() == "FILE":
                return toks[1]
            if len(toks) == 1 and not toks[0].startswith("["):
                return toks[0]
        return None

    def resolve_mesh_file(self, model: ParsedModel) -> Optional[Path]:
        ref = self.parse_2d_mesh_file_ref(model)
        if not ref:
            return None
        candidate = Path(ref)
        if not candidate.is_absolute():
            candidate = model.path.parent / candidate
        return candidate

    def parse_2d_options(self, model: ParsedModel) -> TwoDOptions:
        opts = TwoDOptions()
        for _, raw in model.sections.get("2D_OPTIONS", []):
            if _is_comment(raw):
                continue
            toks = _tokenize(raw)
            if len(toks) < 2:
                continue
            key = toks[0].upper()
            value = toks[1]
            opts.raw[key] = value
            if key == "OUTPUT_FILE":
                opts.output_file = value
            elif key == "REPORT_2D":
                opts.report_2d = value.upper() in {"YES", "Y", "TRUE", "1"}
            elif key == "DRY_DEPTH":
                opts.dry_depth = _f(value)
        return opts

    def parse_2d_vertices(self, model: ParsedModel) -> list[tuple[float, float, float]]:
        verts: list[tuple[float, float, float]] = []
        for _, raw in model.sections.get("2D_VERTICES", []):
            if _is_comment(raw):
                continue
            toks = _tokenize(raw)
            if len(toks) < 2:
                continue
            x, y = _f(toks[0]), _f(toks[1])
            if x is None or y is None:
                continue
            z = _f(toks[2], 0.0) if len(toks) >= 3 else 0.0
            verts.append((x, y, z if z is not None else 0.0))
        return verts

    def parse_2d_triangles(
        self, model: ParsedModel
    ) -> list[tuple[int, int, int, float]]:
        tris: list[tuple[int, int, int, float]] = []
        for _, raw in model.sections.get("2D_TRIANGLES", []):
            if _is_comment(raw):
                continue
            toks = _tokenize(raw)
            if len(toks) < 3:
                continue
            try:
                v1, v2, v3 = int(toks[0]), int(toks[1]), int(toks[2])
            except ValueError:
                continue
            n = _f(toks[3], 0.0) if len(toks) >= 4 else 0.0
            tris.append((v1, v2, v3, n if n is not None else 0.0))
        return tris

    def parse_2d_quads(self, model: ParsedModel) -> list[tuple[int, int, int, int, float]]:
        quads: list[tuple[int, int, int, int, float]] = []
        for _, raw in model.sections.get("2D_QUADS", []):
            if _is_comment(raw):
                continue
            toks = _tokenize(raw)
            if len(toks) < 4:
                continue
            try:
                v = [int(toks[k]) for k in range(4)]
            except ValueError:
                continue
            n = _f(toks[4], 0.0) if len(toks) >= 5 else 0.0
            quads.append((v[0], v[1], v[2], v[3], n if n is not None else 0.0))
        return quads

    def parse_2d_vertex_node_map(
        self, model: ParsedModel
    ) -> dict[int, dict[str, Any]]:
        mapping: dict[int, dict[str, Any]] = {}
        for _, raw in model.sections.get("2D_VERTEX_NODE_MAP", []):
            if _is_comment(raw):
                continue
            toks = _tokenize(raw)
            if len(toks) < 2:
                continue
            try:
                vid = int(toks[0])
            except ValueError:
                continue
            entry: dict[str, Any] = {"coupled_node": toks[1]}
            if len(toks) >= 3:
                cd = _f(toks[2])
                if cd is not None:
                    entry["cd"] = cd
            if len(toks) >= 4:
                area = _f(toks[3])
                if area is not None:
                    entry["area"] = area
            mapping[vid] = entry
        return mapping

    def parse_2d_boundary_conditions(
        self, model: ParsedModel
    ) -> dict[tuple[int, int], dict[str, Any]]:
        """Parse [2D_BOUNDARY_CONDITIONS]: TRI EDGE TYPE [PARAM1 [PARAM2 [GROUP]]]."""
        out: dict[tuple[int, int], dict[str, Any]] = {}
        for _, raw in model.sections.get("2D_BOUNDARY_CONDITIONS", []):
            if _is_comment(raw):
                continue
            toks = _tokenize(raw)
            if len(toks) < 3:
                continue
            try:
                tri = int(toks[0])
                edge = int(toks[1])
            except ValueError:
                continue
            if edge < 0 or edge > 3:
                continue
            bc_type = toks[2].upper()
            entry: dict[str, Any] = {"bc_type": bc_type}
            if len(toks) >= 4:
                p1 = _f(toks[3])
                if p1 is not None:
                    entry["param1"] = p1
                elif toks[3] != "*":
                    entry["param2"] = toks[3]
            if len(toks) >= 5:
                if toks[4] != "*":
                    entry["param2"] = toks[4]
            if len(toks) >= 6:
                entry["group"] = toks[5]
            out[(tri, edge)] = entry
        return out

    def open_boundary_edges(
        self, mesh: TwoDMesh
    ) -> list[tuple[int, int, int, int]]:
        """Return exterior edges as (triangle_index, edge, va, vb).

        Edges use OpenSWMM's numbering; see ``triangle_edge_vertices``.
        """
        n_verts = len(mesh.vertices)
        # undirected key -> list of (cell, edge, va, vb)
        occ: dict[tuple[int, int], list[tuple[int, int, int, int]]] = {}
        for ti in range(mesh.cell_count):
            vs, _n = mesh.cell(ti)
            if min(vs) < 0 or max(vs) >= n_verts:
                continue
            for edge, (a, b) in enumerate(cell_edge_vertices(vs)):
                key = (a, b) if a < b else (b, a)
                occ.setdefault(key, []).append((ti, edge, a, b))
        open_edges: list[tuple[int, int, int, int]] = []
        for entries in occ.values():
            if len(entries) == 1:
                open_edges.append(entries[0])
        return open_edges

    def _build(self, model: ParsedModel, *, cache_mtime: float) -> TwoDMesh:
        options = self.parse_2d_options(model)
        vertices = self.parse_2d_vertices(model)
        triangles = self.parse_2d_triangles(model)
        quads = self.parse_2d_quads(model)
        vertex_node_map = self.parse_2d_vertex_node_map(model)
        boundary_conditions = self.parse_2d_boundary_conditions(model)
        mesh_file: Optional[str] = None

        mesh_path = self.resolve_mesh_file(model)
        if (not vertices or not (triangles or quads)) and mesh_path is not None:
            if mesh_path.is_file():
                side = inp_model_service.parse_file_uncached(
                    mesh_path, sections_only=True
                )
                if not vertices:
                    vertices = self.parse_2d_vertices(side)
                if not triangles and not quads:
                    triangles = self.parse_2d_triangles(side)
                    quads = self.parse_2d_quads(side)
                if not vertex_node_map:
                    vertex_node_map = self.parse_2d_vertex_node_map(side)
                if not boundary_conditions:
                    boundary_conditions = self.parse_2d_boundary_conditions(side)
                mesh_file = str(mesh_path)
            else:
                # Keep reference visible in info even when the sidecar is missing.
                mesh_file = str(mesh_path)

        mesh = TwoDMesh(
            path=model.path,
            mtime=cache_mtime,
            options=options,
            vertices=vertices,
            triangles=triangles,
            vertex_node_map=vertex_node_map,
            boundary_conditions=boundary_conditions,
            mesh_file=mesh_file,
            quads=quads,
        )
        if boundary_conditions and mesh.has_mesh and not quads:
            open_set = {(ti, k) for ti, k, _a, _b in self.open_boundary_edges(mesh)}
            if uses_legacy_edge_numbering(open_set, boundary_conditions):
                mesh.legacy_edge_numbering = True
                mesh.boundary_conditions = {
                    (ti, legacy_edge_to_engine(k)): entry
                    for (ti, k), entry in boundary_conditions.items()
                }
        return mesh

    def renumber_legacy_boundary_edges(self, inp_path: Path) -> dict[str, Any]:
        """Rewrite old-numbered [2D_BOUNDARY_CONDITIONS] rows to the engine's numbering.

        Checks the INP and its mesh file separately and rewrites only the edge
        number of each row in a file whose rows are numbered the old way, leaving
        the rest of each line as it was. Returns the files changed and row counts.
        """
        model = inp_model_service.load(inp_path)
        mesh = self.load(inp_path)
        files: list[dict[str, Any]] = []
        if not mesh.has_mesh:
            return {"files": files, "rows": 0}
        open_set = {(ti, k) for ti, k, _a, _b in self.open_boundary_edges(mesh)}
        targets: list[ParsedModel] = [model]
        mesh_path = self.resolve_mesh_file(model)
        if mesh_path is not None and mesh_path.is_file():
            targets.append(
                inp_model_service.parse_file_uncached(mesh_path, sections_only=True)
            )
        for parsed in targets:
            rows = self.parse_2d_boundary_conditions(parsed)
            if not uses_legacy_edge_numbering(open_set, rows):
                continue
            lines = list(parsed.lines)
            changed = 0
            for idx, raw in parsed.sections.get("2D_BOUNDARY_CONDITIONS", []):
                if _is_comment(raw):
                    continue
                m = _BC_EDGE_RE.match(raw)
                if not m:
                    continue
                new_edge = legacy_edge_to_engine(int(m.group(2)))
                lines[idx] = f"{m.group(1)}{new_edge}{raw[m.end():]}"
                changed += 1
            if changed:
                atomic_write_text(Path(parsed.path), "".join(lines))
                files.append({"path": str(parsed.path), "rows": changed})
        if files:
            inp_model_service.invalidate()
            self.invalidate()
        return {"files": files, "rows": sum(f["rows"] for f in files)}

    def write_mannings(self, inp_path: Path, values: list[float]) -> dict[str, Any]:
        """Set every triangle's Manning's n, in whichever file holds [2D_TRIANGLES].

        Only the n token of each row changes; comments, other sections and the
        vertex order stay as they were. ``values`` is in triangle order.
        """
        model = inp_model_service.load(inp_path)
        target: ParsedModel = model
        if not self.parse_2d_triangles(model) and not self.parse_2d_quads(model):
            mesh_path = self.resolve_mesh_file(model)
            if mesh_path is None or not mesh_path.is_file():
                raise HTTPException(status_code=404, detail="This model has no 2D mesh.")
            target = inp_model_service.parse_file_uncached(mesh_path, sections_only=True)
        rows = [(idx, raw, 3) for idx, raw in target.sections.get("2D_TRIANGLES", []) if not _is_comment(raw) and len(_tokenize(raw)) >= 3]
        rows += [(idx, raw, 4) for idx, raw in target.sections.get("2D_QUADS", []) if not _is_comment(raw) and len(_tokenize(raw)) >= 4]
        if len(rows) != len(values):
            raise HTTPException(status_code=409, detail=f"The mesh has {len(rows)} cells but {len(values)} values were given.")
        lines = list(target.lines)
        for (idx, raw, nv), n in zip(rows, values):
            toks = _tokenize(raw)
            rest = toks[nv + 1 :]
            nl = "\n" if raw.endswith("\n") else ""
            lines[idx] = " ".join(toks[:nv]) + f" {float(n):.4f}" + ("".join(f" {t}" for t in rest)) + nl
        atomic_write_text(Path(target.path), "".join(lines))
        inp_model_service.invalidate()
        self.invalidate()
        return {"file": str(target.path), "cells": len(values), "in_inp": target is model}

    def resolve_h5_path(self, inp_path: Path, results_inp: Optional[Path] = None) -> Optional[Path]:
        """Resolve OUTPUT_FILE relative to the INP directory, if configured.

        ``results_inp``: the run copy the results came from (a library storm's), when it isn't ``inp_path``.
        """
        mesh = self.load(inp_path)
        if not mesh.has_mesh:
            return None
        name = mesh.options.output_file
        if not name:
            return None
        candidate = Path(name)
        if not candidate.is_absolute():
            candidate = (results_inp or inp_path).parent / candidate
        return candidate

    def info(self, inp_path: Path, results_inp: Optional[Path] = None) -> dict[str, Any]:
        mesh = self.load(inp_path)
        h5 = self.resolve_h5_path(inp_path, results_inp) if mesh.has_mesh else None
        boundary_edge_count = 0
        if mesh.has_mesh:
            boundary_edge_count = len(self.open_boundary_edges(mesh))
        return {
            "has_mesh": mesh.has_mesh,
            "vertex_count": len(mesh.vertices),
            "triangle_count": len(mesh.triangles),
            "quad_count": len(mesh.quads),
            "output_file": mesh.options.output_file,
            "report_2d": mesh.options.report_2d,
            "dry_depth": mesh.options.dry_depth,
            "twod_path": str(h5) if h5 else None,
            "has_results": bool(h5 and h5.is_file()),
            "mesh_file": mesh.mesh_file,
            "boundary_edge_count": boundary_edge_count,
            "legacy_edge_numbering": mesh.legacy_edge_numbering,
        }

    def face_info(self, inp_path: Path, face_index: int) -> dict[str, Any]:
        """Static mesh properties for one cell, by its drawn triangle (``face_index``).

        On a mesh with quads the map's triangle ``face_index`` is half of a quad; the answer
        is about the whole cell (``cell_index``, four ``vertices``).
        """
        mesh = self.load(inp_path)
        if not mesh.has_mesh:
            raise HTTPException(status_code=404, detail="Project has no 2D mesh")
        tris, cell_of = mesh.display()
        n = len(tris)
        if face_index < 0 or face_index >= n:
            raise HTTPException(
                status_code=404,
                detail=f"Face index {face_index} out of range (0..{n - 1})",
            )
        cell = cell_of[face_index] if cell_of is not None else face_index
        vs, mannings_n = mesh.cell(cell)
        ps = [mesh.vertices[v] for v in vs]
        zs = [p[2] for p in ps]
        # Shoelace area in projected CRS units²
        area = abs(sum(ps[i][0] * ps[(i + 1) % len(ps)][1] - ps[(i + 1) % len(ps)][0] * ps[i][1] for i in range(len(ps))) / 2.0)
        out: dict[str, Any] = {
            "triangle_index": face_index,
            "cell_index": cell,
            "cell_kind": "quad" if len(vs) == 4 else "triangle",
            "mannings_n": float(mannings_n),
            "z_min": float(min(zs)),
            "z_max": float(max(zs)),
            "z_mean": float(sum(zs) / len(zs)),
            "area": float(area),
            "vertices": [[float(p[0]), float(p[1]), float(p[2])] for p in ps],
        }
        for vid in vs:
            if vid in mesh.vertex_node_map:
                entry = mesh.vertex_node_map[vid]
                out["coupled_node"] = entry.get("coupled_node")
                if "cd" in entry:
                    out["cd"] = entry["cd"]
                if "area" in entry:
                    out["coupling_area"] = entry["area"]
                break
        return out

    def boundaries_payload(self, inp_path: Path, crs: str = "EPSG:25832") -> dict[str, Any]:
        mesh = self.load(inp_path)
        if not mesh.has_mesh:
            raise HTTPException(status_code=404, detail="Project has no 2D mesh")

        features: list[dict[str, Any]] = []
        for ti, edge, va, vb in self.open_boundary_edges(mesh):
            p0 = mesh.vertices[va]
            p1 = mesh.vertices[vb]
            explicit = mesh.boundary_conditions.get((ti, edge))
            if explicit:
                bc_type = str(explicit.get("bc_type") or DEFAULT_BC_TYPE).upper()
                param1 = explicit.get("param1")
                param2 = explicit.get("param2")
                group = explicit.get("group")
                is_default = False
            else:
                bc_type = DEFAULT_BC_TYPE
                param1 = None
                param2 = None
                group = None
                is_default = True
            fid = f"{ti}:{edge}"
            features.append(
                {
                    "type": "Feature",
                    "id": f"2d_boundary:{fid}",
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [[p0[0], p0[1]], [p1[0], p1[1]]],
                    },
                    "properties": {
                        "object_type": "2d_boundary",
                        "id": fid,
                        "triangle_index": ti,
                        "edge": edge,
                        "bc_type": bc_type,
                        "param1": param1,
                        "param2": param2,
                        "group": group,
                        "is_default": is_default,
                    },
                }
            )

        return {
            "crs": crs,
            "geojson": {"type": "FeatureCollection", "features": features},
            "count": len(features),
            "bc_types": list(BC_TYPES),
        }

    def to_geojson(self, inp_path: Path) -> dict[str, Any]:
        mesh = self.load(inp_path)
        if not mesh.has_mesh:
            raise HTTPException(status_code=404, detail="Project has no 2D mesh")

        # Map vertex index -> coupled node (if any vertex of a triangle is coupled)
        vert_coupled = mesh.vertex_node_map
        features: list[dict[str, Any]] = []
        n_verts = len(mesh.vertices)

        tris, cell_of = mesh.display()
        for ti, (v1, v2, v3) in enumerate(tris):
            if v1 < 0 or v2 < 0 or v3 < 0 or v1 >= n_verts or v2 >= n_verts or v3 >= n_verts:
                continue
            cell = cell_of[ti] if cell_of is not None else ti
            mannings_n = mesh.cell(cell)[1]
            p1, p2, p3 = mesh.vertices[v1], mesh.vertices[v2], mesh.vertices[v3]
            ring = [
                [p1[0], p1[1]],
                [p2[0], p2[1]],
                [p3[0], p3[1]],
                [p1[0], p1[1]],
            ]
            zs = [p1[2], p2[2], p3[2]]
            props: dict[str, Any] = {
                "object_type": "triangle",
                "triangle_index": ti,
                "id": str(ti),
                "mannings_n": mannings_n,
                "z_min": min(zs),
                "z_max": max(zs),
            }
            if cell_of is not None:
                props["cell_index"] = cell
                props["quad"] = cell >= len(mesh.triangles)
            for vid in (v1, v2, v3):
                if vid in vert_coupled:
                    props["coupled_node"] = vert_coupled[vid]["coupled_node"]
                    if "cd" in vert_coupled[vid]:
                        props["cd"] = vert_coupled[vid]["cd"]
                    if "area" in vert_coupled[vid]:
                        props["coupling_area"] = vert_coupled[vid]["area"]
                    break
            features.append(
                {
                    "type": "Feature",
                    "id": f"triangle:{ti}",
                    "geometry": {"type": "Polygon", "coordinates": [ring]},
                    "properties": props,
                }
            )

        return {"type": "FeatureCollection", "features": features}

    def mesh_payload(self, inp_path: Path, crs: str = "EPSG:25832") -> dict[str, Any]:
        mesh = self.load(inp_path)
        if not mesh.has_mesh:
            raise HTTPException(status_code=404, detail="Project has no 2D mesh")
        b = mesh.bounds()
        bounds = None
        if b:
            bounds = {"minx": b[0], "miny": b[1], "maxx": b[2], "maxy": b[3]}

        tris, cell_of = mesh.display()
        n_tris = len(tris)
        # Compact XY verts + triangle indices for large meshes (client builds GeoJSON).
        vertices_xy = [[v[0], v[1]] for v in mesh.vertices]
        triangles_idx = [[t[0], t[1], t[2]] for t in tris]

        if n_tris > _GEOJSON_TRIANGLE_LIMIT:
            geojson: dict[str, Any] = {"type": "FeatureCollection", "features": []}
        else:
            geojson = self.to_geojson(inp_path)

        return {
            "crs": crs,
            "bounds": bounds,
            "geojson": geojson,
            "vertices": vertices_xy,
            "triangles": triangles_idx,
            "counts": {
                "vertices": len(mesh.vertices),
                "triangles": n_tris,
                "cells": mesh.cell_count,
                "quads": len(mesh.quads),
            },
            # Cell of each drawn triangle, only when quads are split for drawing.
            "cell_of": cell_of,
            "options": {
                "output_file": mesh.options.output_file,
                "report_2d": mesh.options.report_2d,
                "dry_depth": mesh.options.dry_depth,
            },
            "mesh_file": mesh.mesh_file,
        }


twod_mesh_service = TwoDMeshService()
