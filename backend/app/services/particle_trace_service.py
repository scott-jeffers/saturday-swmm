"""
Spill tracking on a saved 2D run: release particles on the mesh and follow them
through the saved results (see particle_tracer.py for the method and credit).

The last trace is kept in memory for the map to fetch as a compact binary:
per frame and particle, the triangle it sits in and its barycentric weights,
so the browser places it on the mesh it already has in WGS84 with no
reprojection.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import numpy as np
from fastapi import HTTPException

from app.services.particle_tracer import (
    ACTIVE,
    EXITED_1D,
    EXITED_EDGE,
    EXITED_OUTFALL,
    IN_PIPES,
    PENDING,
    STRANDED,
    UNPLACED,
    Dispersion,
    Release,
    TraceResult,
    TraceSettings,
    CellSplit,
    TracerMesh,
    run_trace,
)
from app.services.pipe_tracer import PipeFrame, PipeNetwork
from app.services.twod_output_service import twod_output_service

logger = logging.getLogger(__name__)

MAX_PARTICLES = 5000
STATE_NAMES = {
    PENDING: "not yet released",
    ACTIVE: "on the water",
    STRANDED: "stranded on dry ground",
    EXITED_EDGE: "left the model edge",
    EXITED_1D: "drained into the pipes",
    UNPLACED: "released off the mesh",
    IN_PIPES: "in the pipes",
    EXITED_OUTFALL: "left through an outfall",
}
# Model units → SI, by the .out's flow units: (flow → m³/s, length → m).
_FLOW_SI = {"CFS": 0.028316846592, "GPM": 6.30901964e-5, "MGD": 0.0438126364, "CMS": 1.0, "LPS": 0.001, "MLD": 1 / 86.4}


@dataclass
class _MeshCache:
    path: Path
    mtime: float
    mesh: TracerMesh


@dataclass
class _Trace:
    path: Path
    mtime: float
    result: TraceResult
    weights: np.ndarray  # (F, N, 2) float32 w1, w2
    pipe_xy: np.ndarray  # (F, N, 2) float32, model units from the origin; NaN off the pipes
    summary: dict[str, Any]


@dataclass
class _Pipes:
    network: PipeNetwork
    frame: Any  # k -> PipeFrame
    reason: Optional[str] = None
    extra: Any = None  # k -> cell ↔ pipe flow (m/s) the coupling output leaves out, or None


class ParticleTraceService:
    def __init__(self) -> None:
        self._mesh: Optional[_MeshCache] = None
        self._trace: Optional[_Trace] = None
        self._lock = threading.Lock()

    # ---- helpers ----

    def _mesh_for(self, handle: Any, h5_path: Path) -> TracerMesh:
        mtime = h5_path.stat().st_mtime
        if self._mesh and self._mesh.path == h5_path and abs(self._mesh.mtime - mtime) < 1e-9:
            return self._mesh.mesh
        nodes = np.asarray(handle["Mesh2_face_nodes"][:])
        nv = np.asarray(handle["Mesh2_face_nv"][:]) if "Mesh2_face_nv" in handle else None
        xy = np.stack(
            [np.asarray(handle["Mesh2_node_x"][:]), np.asarray(handle["Mesh2_node_y"][:])], axis=1
        )
        try:
            split = CellSplit(nodes, nv, xy)
            mesh = TracerMesh(xy, split.tri)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Can't track particles on this mesh: {exc}")
        mesh.split = split
        if "Mesh2_face_mannings_n" in handle:
            mesh.manning_n = split.per_cell(np.asarray(handle["Mesh2_face_mannings_n"][:], dtype=np.float64))
        self._mesh = _MeshCache(h5_path, mtime, mesh)
        return mesh

    @staticmethod
    def _metres_per_unit(handle: Any) -> float:
        try:
            return float(handle["crs"].attrs.get("metres_per_model_unit", 1.0)) or 1.0
        except Exception:
            return 1.0

    # ---- the pipes ----

    def _pipes(
        self,
        handle: Any,
        mesh: TracerMesh,
        m_per: float,
        inp_path: Optional[Path],
        out_path: Optional[Path],
        frames: int,
    ) -> tuple[Optional[_Pipes], Optional[str]]:
        """The pipe network and its saved results, or None and why particles stay on the surface."""
        if "Mesh2_face_coupling_flux" not in handle:
            return None, "this run didn't save the flow between the surface and the pipes; run the model again"
        if inp_path is None or out_path is None or not out_path.is_file():
            return None, "there are no pipe results"
        from app.services.twod_coupling import load_coupling

        coupling = load_coupling(inp_path)
        if coupling is None:
            return None, "the run didn't record which manholes meet the mesh; run the model again"
        vertex_node, cell_node = coupling
        try:
            from openswmm.engine import OutLinkVar, OutNodeVar, OutputReader

            from app.services.inp_model_service import inp_model_service

            model = inp_model_service.load(inp_path)
            out = OutputReader(str(out_path))
        except Exception as exc:
            return None, f"couldn't read the pipe results ({exc})"
        try:
            if int(out.period_count) != frames:
                out.close()
                return None, "the pipe and surface results have different report times"
            units = str(getattr(out.flow_units, "name", out.flow_units)).upper()
            q_si = _FLOW_SI.get(units, 1.0)
            us = units in ("CFS", "GPM", "MGD")
            len_si = 0.3048 if us else 1.0
            vol_si = len_si**3
            node_ids = [str(x) for x in out.node_ids]
            link_ids = [str(x) for x in out.link_ids]
            nindex = {nid: i for i, nid in enumerate(node_ids)}
            nodes = model.all_nodes()
            links = model.all_links()
            frm = np.zeros(len(link_ids), dtype=np.int64)
            to = np.zeros(len(link_ids), dtype=np.int64)
            length = np.zeros(len(link_ids))
            depth = np.zeros(len(link_ids))
            paths: list[np.ndarray] = []
            node_xy = np.array(
                [model.coordinates.get(nid, (np.nan, np.nan)) for nid in node_ids], dtype=np.float64
            ) * m_per
            for i, lid in enumerate(link_ids):
                a = links.get(lid)
                if a is None or a["from_node"] not in nindex or a["to_node"] not in nindex:
                    out.close()
                    return None, f"link {lid} in the results isn't in the model"
                frm[i], to[i] = nindex[a["from_node"]], nindex[a["to_node"]]
                if a.get("link_kind") == "conduit":
                    length[i] = max(float(a.get("length") or 0.0), 0.0) * len_si
                    depth[i] = max(float((model.xsections.get(lid) or {}).get("geom1") or 0.0), 0.0) * len_si
                verts = [tuple(v) for v in model.vertices.get(lid, [])]
                pts = [node_xy[frm[i]] / m_per, *verts, node_xy[to[i]] / m_per]
                paths.append(np.asarray(pts, dtype=np.float64) * m_per)
            outfall = np.array([nodes.get(nid, {}).get("node_kind") == "outfall" for nid in node_ids])

            # Cells that ever trade water with the pipes, and the node each belongs to.
            cflux = handle["Mesh2_face_coupling_flux"]
            active = np.zeros(cflux.shape[1], dtype=bool)
            for k0 in range(0, cflux.shape[0], 32):
                active |= np.any(np.asarray(cflux[k0 : k0 + 32]) != 0, axis=0)
            # Results are per cell; the tracer's triangles are the cells with quads halved.
            cell_of = mesh.split.cell_of if getattr(mesh, "split", None) is not None else np.arange(mesh.triangle_count)
            cells = np.flatnonzero(active[cell_of])
            cell_nodes: dict[int, list[int]] = {}
            for c in cells.tolist():
                cand: list[int] = []
                cc = int(cell_of[c])
                if cc in cell_node and cell_node[cc] in nindex:
                    cand.append(nindex[cell_node[cc]])
                for v in mesh.tri[c].tolist():
                    nid = vertex_node.get(int(v))
                    if nid in nindex and nindex[nid] not in cand:
                        cand.append(nindex[nid])
                if cand:
                    cell_nodes[c] = cand
            node_cells: dict[int, list[int]] = {}
            for c, cand in cell_nodes.items():
                for k in cand:
                    node_cells.setdefault(k, []).append(c)
            # Nodes tied to a mesh vertex whose exchange the engine leaves out of the coupling
            # output (on Valley Creek, every culvert: the inlet drains the creek above the road,
            # the outlet, an outfall, pours back onto it below). Their flow comes from the 1D
            # results instead, spread over the cells around the vertex: see ``extra`` below.
            silent: dict[int, list[int]] = {}
            heard = set(node_cells)
            by_vertex: dict[int, list[int]] = {}
            for v, nid in vertex_node.items():
                k = nindex.get(nid)
                if k is not None and k not in heard:
                    by_vertex.setdefault(int(v), []).append(k)
            if by_vertex:
                touch = np.isin(mesh.tri, np.fromiter(by_vertex, dtype=np.int64)).any(axis=1)
                for c in np.flatnonzero(touch).tolist():
                    for v in mesh.tri[c].tolist():
                        for k in by_vertex.get(int(v), []):
                            if c not in silent.setdefault(k, []):
                                silent[k].append(c)
            for k, cs in silent.items():
                node_cells.setdefault(k, []).extend(cs)
                if not outfall[k]:
                    for c in cs:
                        cell_nodes.setdefault(c, [k])
            silent_nodes = np.fromiter(silent, dtype=np.int64, count=len(silent))
            silent_cells = [np.asarray(silent[int(k)], dtype=np.int64) for k in silent_nodes]
            silent_area = np.array([float(mesh.area[c].sum()) for c in silent_cells])
            fill_cache: dict[int, np.ndarray] = {}

            def extra(k: int) -> Optional[np.ndarray]:
                """Cell ↔ pipe flow (m/s, + onto the surface) at the silent nodes at frame k."""
                if not len(silent_nodes):
                    return None
                if k not in fill_cache:
                    lat = np.asarray(out.node_result(k, OutNodeVar.LATERAL_INFLOW), dtype=np.float64) * q_si
                    tot = np.asarray(out.node_result(k, OutNodeVar.TOTAL_INFLOW), dtype=np.float64) * q_si
                    add = np.zeros(mesh.triangle_count)
                    for j, k_ in enumerate(silent_nodes.tolist()):
                        # An outfall pours all it takes in onto the mesh; any other node takes in
                        # from the mesh what reaches it from outside the pipes.
                        q = tot[k_] if outfall[k_] else -max(lat[k_], 0.0)
                        if q and silent_area[j] > 0:
                            add[silent_cells[j]] += q / silent_area[j]
                    fill_cache[k] = add
                    fill_cache.pop(k - 3, None)
                return fill_cache[k]

            net = PipeNetwork(
                node_ids=node_ids,
                link_ids=link_ids,
                link_from=frm,
                link_to=to,
                length=length,
                outfall=outfall,
                node_xy=node_xy,
                link_paths=paths,
                node_cells={k: np.asarray(v, dtype=np.int64) for k, v in node_cells.items()},
                cell_nodes={k: np.asarray(v, dtype=np.int64) for k, v in cell_nodes.items()},
                depth=depth,
            )
            cache: dict[int, PipeFrame] = {}

            def frame(k: int) -> PipeFrame:
                if k not in cache:
                    cache[k] = PipeFrame(
                        flow=np.asarray(out.link_result(k, OutLinkVar.FLOW), dtype=np.float64) * q_si,
                        speed=np.abs(np.asarray(out.link_result(k, OutLinkVar.VELOCITY), dtype=np.float64)) * len_si,
                        volume=np.asarray(out.node_result(k, OutNodeVar.VOLUME), dtype=np.float64) * vol_si,
                    )
                    cache.pop(k - 3, None)
                return cache[k]

            return _Pipes(net, frame, extra=extra), None
        except Exception as exc:
            try:
                out.close()
            except Exception:
                pass
            logger.exception("spill tracking: pipe network")
            return None, f"couldn't read the pipe results ({exc})"

    # ---- API ----

    def run(
        self,
        h5_path: Optional[Path],
        *,
        points: list[tuple[float, float]],
        start_sec: float,
        duration_sec: float,
        particles: int,
        dispersion: str,
        seed: int = 1,
        node: Optional[str] = None,
        inp_path: Optional[Path] = None,
        out_path: Optional[Path] = None,
    ) -> dict[str, Any]:
        handle = twod_output_service._open(h5_path)  # 404/400 with a clear message
        assert h5_path is not None
        if "Mesh2_edge_flux" not in handle:
            raise HTTPException(
                status_code=400,
                detail=(
                    "This 2D run didn't save the flow across cell edges, which spill tracking "
                    "needs. Set REPORT_2D_VARIABLES to DEFAULT in the 2D options and run again."
                ),
            )
        if not points and not node:
            raise HTTPException(status_code=400, detail="Pick where the spill starts.")
        n = int(max(1, min(int(particles), MAX_PARTICLES)))
        kind = dispersion if dispersion in ("none", "elder") else "elder"
        with self._lock:
            mesh = self._mesh_for(handle, h5_path)
            m_per = self._metres_per_unit(handle)
            raw_t = np.asarray(handle["time"][:], dtype=np.float64) * 86400.0
            depth = handle["Mesh2_face_depth"]
            flux = handle["Mesh2_edge_flux"]
            coupling = handle["Mesh2_face_coupling_flux"] if "Mesh2_face_coupling_flux" in handle else None
            split: CellSplit = mesh.split
            if flux.shape[-1] < 3 or (split.quads and flux.shape[-1] < 4):
                raise HTTPException(status_code=400, detail="This run's edge flows don't match its cells.")

            pipes, pipes_reason = self._pipes(handle, mesh, m_per, inp_path, out_path, len(raw_t))

            def frame(k: int):
                c = split.per_cell(np.asarray(coupling[k], dtype=np.float64)) if coupling is not None else None
                more = pipes.extra(k) if pipes is not None and pipes.extra is not None else None
                if c is not None and more is not None:
                    c = c + more
                return (
                    split.per_cell(np.asarray(depth[k], dtype=np.float64)),
                    split.flux(np.asarray(flux[k], dtype=np.float64)),
                    c,
                )
            release_node: Optional[int] = None
            if node:
                if pipes is None:
                    raise HTTPException(status_code=400, detail=f"Can't release into a manhole: {pipes_reason}")
                try:
                    release_node = pipes.network.node_ids.index(node)
                except ValueError:
                    raise HTTPException(status_code=404, detail=f"Node {node} isn't in the results.")
            pts = np.asarray(points or [(0.0, 0.0)], dtype=np.float64).reshape(-1, 2) * m_per
            settings = TraceSettings(
                dry_depth=0.001,
                dispersion=Dispersion(kind=kind),
                seed=int(seed),
            )
            t0 = time.perf_counter()
            try:
                res = run_trace(
                    mesh,
                    raw_t,
                    frame,
                    Release(
                        points=pts,
                        start=max(0.0, float(start_sec)),
                        duration=max(0.0, float(duration_sec)),
                        particles=n,
                        node=release_node,
                    ),
                    settings,
                    network=pipes.network if pipes else None,
                    pipe_frame=pipes.frame if pipes else None,
                )
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc))
            elapsed = time.perf_counter() - t0
            if res.unplaced == n:
                raise HTTPException(
                    status_code=400,
                    detail="That spot is off the 2D mesh. Release the spill on the mesh.",
                )
            weights = np.zeros(res.tri.shape + (2,), dtype=np.float32)
            on = res.tri >= 0
            if np.any(on):
                fi, pi = np.nonzero(on)
                w = mesh.weights(res.tri[fi, pi].astype(np.int64), res.pos[fi, pi])
                weights[fi, pi, 0] = w[:, 1]
                weights[fi, pi, 1] = w[:, 2]
            pipe_xy = np.full(res.tri.shape + (2,), np.nan, dtype=np.float32)
            origin = [0.0, 0.0]
            if pipes is not None and res.pipe_pos is not None:
                xy = pipes.network.node_xy / m_per
                origin = [float(np.nanmin(xy[:, 0])), float(np.nanmin(xy[:, 1]))]
                pipe_xy = (res.pipe_pos / m_per - np.array(origin)).astype(np.float32)
            summary = self._summary(res, n, elapsed, kind, pipes is not None, mesh.triangle_count)
            summary["pipe_origin"] = origin
            summary["pipes_note"] = pipes_reason
            summary["outfalls"] = sorted(
                ({"id": pipes.network.node_ids[k], "particles": int(c)} for k, c in res.outfall_exits.items()),
                key=lambda r: -r["particles"],
            ) if pipes is not None else []
            self._trace = _Trace(h5_path, h5_path.stat().st_mtime, res, weights, pipe_xy, summary)
            logger.info("spill trace: %d particles, %d frames in %.1f s", n, len(res.times), elapsed)
            return summary

    @staticmethod
    def _summary(
        res: TraceResult, n: int, elapsed: float, kind: str, has_coupling: bool, triangles: int
    ) -> dict[str, Any]:
        counts = {
            name: [int(c) for c in (res.state == code).sum(axis=1)]
            for code, name in (
                (PENDING, "pending"),
                (ACTIVE, "active"),
                (STRANDED, "stranded"),
                (EXITED_EDGE, "exited_edge"),
                (EXITED_1D, "exited_pipes"),
                (UNPLACED, "unplaced"),
                (IN_PIPES, "in_pipes"),
                (EXITED_OUTFALL, "exited_outfall"),
            )
        }
        # When each particle first left the model (mesh edge or outfall), as time since its release.
        left = (res.state == EXITED_EDGE) | (res.state == EXITED_OUTFALL)
        first = np.where(left.any(axis=0), left.argmax(axis=0), -1)
        travel = [
            float(res.times[f] - res.released_at[p]) for p, f in enumerate(first.tolist()) if f >= 0
        ]
        return {
            "particle_count": n,
            "frame_count": int(len(res.times)),
            "times_sec": [float(t) for t in res.times],
            "counts": counts,
            "first_exit_sec": float(np.min(travel)) if travel else None,
            "median_exit_sec": float(np.median(travel)) if travel else None,
            "dispersion": kind,
            "tracks_pipes": has_coupling,
            "held_warnings": int(res.held_warnings),
            "unplaced": int(res.unplaced),
            "elapsed_sec": round(elapsed, 2),
            "triangle_count": int(triangles),
        }

    def frames_binary(self, h5_path: Optional[Path]) -> bytes:
        """int32 triangle[F·N] | float32 (w1, w2)[F·N] | uint8 state[F·N] |
        float32 (x, y)[F·N] in the pipes (model units from summary.pipe_origin, NaN elsewhere),
        little-endian."""
        tr = self._trace
        if tr is None or h5_path is None or tr.path != h5_path:
            raise HTTPException(status_code=404, detail="No spill trace yet. Release one first.")
        if not h5_path.is_file() or abs(h5_path.stat().st_mtime - tr.mtime) > 1e-9:
            raise HTTPException(status_code=409, detail="The 2D results changed. Release the spill again.")
        r = tr.result
        return (
            np.ascontiguousarray(r.tri, dtype="<i4").tobytes()
            + np.ascontiguousarray(tr.weights, dtype="<f4").tobytes()
            + np.ascontiguousarray(r.state, dtype=np.uint8).tobytes()
            + np.ascontiguousarray(tr.pipe_xy, dtype="<f4").tobytes()
        )

    def clear(self) -> None:
        self._trace = None


particle_trace_service = ParticleTraceService()
