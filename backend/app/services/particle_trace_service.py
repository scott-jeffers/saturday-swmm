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
    PENDING,
    STRANDED,
    UNPLACED,
    Dispersion,
    Release,
    TraceResult,
    TraceSettings,
    TracerMesh,
    run_trace,
)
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
}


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
    summary: dict[str, Any]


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
        if nodes.ndim != 2 or nodes.shape[1] != 3:
            raise HTTPException(
                status_code=400,
                detail="Spill tracking works on triangle meshes; this mesh has other cells.",
            )
        xy = np.stack(
            [np.asarray(handle["Mesh2_node_x"][:]), np.asarray(handle["Mesh2_node_y"][:])], axis=1
        )
        try:
            mesh = TracerMesh(xy, nodes)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Can't track particles on this mesh: {exc}")
        if "Mesh2_face_mannings_n" in handle:
            mesh.manning_n = np.asarray(handle["Mesh2_face_mannings_n"][:], dtype=np.float64)
        self._mesh = _MeshCache(h5_path, mtime, mesh)
        return mesh

    @staticmethod
    def _metres_per_unit(handle: Any) -> float:
        try:
            return float(handle["crs"].attrs.get("metres_per_model_unit", 1.0)) or 1.0
        except Exception:
            return 1.0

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
        if not points:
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
            if flux.shape[-1] != 3:
                raise HTTPException(status_code=400, detail="Spill tracking works on triangle meshes.")

            def frame(k: int):
                c = np.asarray(coupling[k], dtype=np.float64) if coupling is not None else None
                return (
                    np.asarray(depth[k], dtype=np.float64),
                    np.asarray(flux[k], dtype=np.float64),
                    c,
                )

            pts = np.asarray(points, dtype=np.float64) * m_per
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
                    Release(points=pts, start=max(0.0, float(start_sec)), duration=max(0.0, float(duration_sec)), particles=n),
                    settings,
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
            summary = self._summary(res, n, elapsed, kind, coupling is not None, mesh.triangle_count)
            self._trace = _Trace(h5_path, h5_path.stat().st_mtime, res, weights, summary)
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
            )
        }
        # When each particle first left the model edge, as time since its release.
        left = res.state == EXITED_EDGE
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
        """int32 triangle[F·N] | float32 (w1, w2)[F·N] | uint8 state[F·N], little-endian."""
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
        )

    def clear(self) -> None:
        self._trace = None


particle_trace_service = ParticleTraceService()
