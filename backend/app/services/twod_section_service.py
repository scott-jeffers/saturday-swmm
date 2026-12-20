"""A cross-section across the 2D surface: ground and water along a drawn line.

The OpenSWMM GUI (SWMMVis) has a "2D mesh profile" that traces a polyline over the
mesh and draws the bed, the water depth and the water surface along it. This is
the same idea, written for Saturday-SWMM: the backend samples the line once
(which cell each point falls in, the ground there from the mesh's vertex heights,
the cell's own bed and its deepest water over the run), and the browser adds the
water at the time on the slider from the depth it already has for the map.

Lengths come back in the model's length unit (ft or m); 2D results are SI, so
depths are divided by the file's metres-per-model-unit.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

MAX_SAMPLES = 1500


class _TriangleGrid:
    """Uniform bucket grid of triangle bounding boxes, for point location."""

    def __init__(self, vx: Any, vy: Any, tri: Any) -> None:
        import numpy as np

        self.vx, self.vy, self.tri = vx, vy, tri
        x0, x1 = float(vx.min()), float(vx.max())
        y0, y1 = float(vy.min()), float(vy.max())
        n = max(1, int(math.sqrt(len(tri) / 4)))
        self.x0, self.y0 = x0, y0
        self.dx = max((x1 - x0) / n, 1e-9)
        self.dy = max((y1 - y0) / n, 1e-9)
        self.n = n
        tx = vx[tri]
        ty = vy[tri]
        i0 = np.clip(((tx.min(axis=1) - x0) / self.dx).astype(int), 0, n - 1)
        i1 = np.clip(((tx.max(axis=1) - x0) / self.dx).astype(int), 0, n - 1)
        j0 = np.clip(((ty.min(axis=1) - y0) / self.dy).astype(int), 0, n - 1)
        j1 = np.clip(((ty.max(axis=1) - y0) / self.dy).astype(int), 0, n - 1)
        self.buckets: dict[int, list[int]] = {}
        for t in range(len(tri)):
            for i in range(i0[t], i1[t] + 1):
                for j in range(j0[t], j1[t] + 1):
                    self.buckets.setdefault(i * n + j, []).append(t)

    def locate(self, x: float, y: float) -> Optional[tuple[int, float, float, float]]:
        """Triangle containing (x, y) and its barycentric weights, or None."""
        i = int((x - self.x0) / self.dx)
        j = int((y - self.y0) / self.dy)
        if not (0 <= i < self.n and 0 <= j < self.n):
            return None
        for t in self.buckets.get(i * self.n + j, ()):
            a, b, c = self.tri[t]
            ax, ay = self.vx[a], self.vy[a]
            bx, by = self.vx[b], self.vy[b]
            cx, cy = self.vx[c], self.vy[c]
            det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(det) < 1e-18:
                continue
            w1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det
            w2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det
            w3 = 1.0 - w1 - w2
            if w1 >= -1e-9 and w2 >= -1e-9 and w3 >= -1e-9:
                return t, float(w1), float(w2), float(w3)
        return None


class TwoDSectionService:
    def __init__(self) -> None:
        self._grid_key: Optional[tuple[str, float]] = None
        self._grid: Optional[_TriangleGrid] = None

    def _grid_for(self, mesh: Any) -> _TriangleGrid:
        import numpy as np

        key = (str(mesh.path), float(mesh.mtime))
        if self._grid is None or self._grid_key != key:
            v = np.asarray(mesh.vertices, dtype="float64")
            # The drawn triangles (a quad is two), so face numbers match the map's.
            t = np.asarray(mesh.display()[0], dtype="int64").reshape(-1, 3)
            self._grid = _TriangleGrid(v[:, 0], v[:, 1], t)
            self._grid_key = key
        return self._grid

    def section(self, inp_path: Path, coords_wgs: list[list[float]], crs: str, h5: Optional[Path] = None) -> dict[str, Any]:
        import numpy as np
        from pyproj import Transformer

        from app.services.inp_model_service import inp_model_service
        from app.services.twod_mesh_service import twod_mesh_service

        if len(coords_wgs) < 2:
            raise HTTPException(status_code=422, detail="Draw a line with at least two points.")
        mesh = twod_mesh_service.load(inp_path)
        if not mesh.has_mesh:
            raise HTTPException(status_code=404, detail="This model has no 2D mesh.")
        tr = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
        pts = [tr.transform(float(c[0]), float(c[1])) for c in coords_wgs]
        seg = [math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1)]
        total = sum(seg)
        if total <= 0:
            raise HTTPException(status_code=422, detail="The line has no length.")
        grid = self._grid_for(mesh)
        # A sample every ~sixth of a typical cell edge, within MAX_SAMPLES.
        v = np.asarray(mesh.vertices, dtype="float64")
        t = grid.tri
        edge = float(np.median(np.hypot(v[t[:, 0], 0] - v[t[:, 1], 0], v[t[:, 0], 1] - v[t[:, 1], 1]))) if len(t) else total
        n = int(min(MAX_SAMPLES, max(150, total / max(edge / 6, 1e-6))))
        dist = np.linspace(0.0, total, n + 1)
        cum = np.concatenate([[0.0], np.cumsum(seg)])
        faces: list[int] = []
        ground: list[Optional[float]] = []
        for d in dist:
            k = min(int(np.searchsorted(cum, d, side="right")) - 1, len(seg) - 1)
            f = (d - cum[k]) / seg[k] if seg[k] > 0 else 0.0
            x = pts[k][0] + f * (pts[k + 1][0] - pts[k][0])
            y = pts[k][1] + f * (pts[k + 1][1] - pts[k][1])
            hit = grid.locate(x, y)
            if hit is None:
                faces.append(-1)
                ground.append(None)
                continue
            ti, w1, w2, w3 = hit
            a, b, c = t[ti]
            faces.append(int(ti))
            ground.append(round(float(w1 * v[a, 2] + w2 * v[b, 2] + w3 * v[c, 2]), 4))
        # Each cell's own bed: the mean of its corners (what the depth sits on).
        used = sorted({f for f in faces if f >= 0})
        cell_of = mesh.display()[1]
        face_bed = {
            f: float(v[list(mesh.cell(cell_of[f])[0]) if cell_of is not None else t[f], 2].mean()) for f in used
        }

        # Units: 2D results are SI; the mesh is in the model's length unit.
        us = (inp_model_service.get_flow_units(inp_path) or "CFS").upper() in ("CFS", "GPM", "MGD")
        mpu = 0.3048 if us else 1.0
        max_depth: dict[int, float] = {}
        if h5 is not None and h5.is_file() and used:
            try:
                from app.services.twod_output_service import twod_output_service

                env = twod_output_service.envelope_binary(h5, variable="depth")
                arr = np.frombuffer(env.body, dtype="<f4")
                for f in used:
                    if f < len(arr) and math.isfinite(float(arr[f])):
                        max_depth[f] = float(arr[f]) / mpu
            except HTTPException:
                pass
        return {
            "length": round(total, 3),
            "unit": "ft" if us else "m",
            "metres_per_unit": mpu,
            "distance": [round(float(d), 3) for d in dist],
            "face": faces,
            "ground": ground,
            "face_bed": {str(f): round(z, 4) for f, z in face_bed.items()},
            "max_depth": {str(f): round(z, 4) for f, z in max_depth.items()},
            "points": [[round(p[0], 3), round(p[1], 3)] for p in pts],
        }

    def region(self, inp_path: Path, ring_wgs: list[list[float]], crs: str, h5: Optional[Path], dry: float = 0.01) -> dict[str, Any]:
        """Water in an area over the run: volume, flooded area and deepest water in a drawn polygon.

        Cells count when their centre is inside the polygon. Results come back in the
        model's units: ft³ and acres for US models, m³ and hectares otherwise. After the
        OpenSWMM GUI's 2D region aggregates.
        """
        import numpy as np
        from pyproj import Transformer

        from app.services.inp_model_service import inp_model_service
        from app.services.twod_mesh_service import twod_mesh_service

        if len(ring_wgs) < 3:
            raise HTTPException(status_code=422, detail="Draw an area with at least three points.")
        mesh = twod_mesh_service.load(inp_path)
        if not mesh.has_mesh:
            raise HTTPException(status_code=404, detail="This model has no 2D mesh.")
        if h5 is None or not h5.is_file():
            raise HTTPException(status_code=404, detail="Run the model first: there are no 2D results yet.")
        tr = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
        ring = np.asarray([tr.transform(float(c[0]), float(c[1])) for c in ring_wgs], dtype="float64")
        v = np.asarray(mesh.vertices, dtype="float64")
        t = np.asarray([tri[:3] for tri in mesh.triangles], dtype="int64").reshape(-1, 3)
        cells = [list(mesh.cell(i)[0]) for i in range(mesh.cell_count)] if mesh.quads else [list(r) for r in t]
        cx = np.asarray([v[c, 0].mean() for c in cells]) if mesh.quads else v[t, 0].mean(axis=1)
        cy = np.asarray([v[c, 1].mean() for c in cells]) if mesh.quads else v[t, 1].mean(axis=1)
        inside = _points_in_polygon(cx, cy, ring)
        idx = np.nonzero(inside)[0]
        us = (inp_model_service.get_flow_units(inp_path) or "CFS").upper() in ("CFS", "GPM", "MGD")
        mpu = 0.3048 if us else 1.0
        from app.services.twod_output_service import twod_output_service

        handle = twod_output_service._open(h5)
        n = int(handle["Mesh2_face_depth"].shape[0])
        times, times_sec = twod_output_service._time_labels(handle, n)
        if "Mesh2_face_area" in handle:
            area_m2 = np.asarray(handle["Mesh2_face_area"][:], dtype="float64")[idx]
        else:
            area_m2 = np.asarray(
                [abs(sum(v[c[k], 0] * v[c[(k + 1) % len(c)], 1] - v[c[(k + 1) % len(c)], 0] * v[c[k], 1] for k in range(len(c)))) / 2 for c in (cells[i] for i in idx)],
                dtype="float64",
            ) * mpu * mpu
        volume: list[float] = []
        wet_area: list[float] = []
        deepest: list[float] = []
        mean_depth: list[float] = []
        ds = handle["Mesh2_face_depth"]
        dry_m = dry * mpu
        for p in range(n):
            d = np.asarray(ds[p, :], dtype="float64")[idx] if len(idx) else np.zeros(0)
            d = np.where(np.isfinite(d), np.maximum(d, 0.0), 0.0)
            wet = d > dry_m
            vol = float((d * area_m2).sum())
            wa = float(area_m2[wet].sum())
            volume.append(vol)
            wet_area.append(wa)
            deepest.append(float(d.max()) if d.size else 0.0)
            mean_depth.append(vol / wa if wa > 0 else 0.0)
        vol_f = 1 / mpu**3
        area_f = (1 / 4046.8564224) if us else (1 / 10000.0)
        len_f = 1 / mpu
        r = lambda a, f: [float(f"{x * f:.6g}") for x in a]  # noqa: E731
        peak = int(np.argmax(volume)) if volume else 0
        return {
            "cells": int(len(idx)),
            "area": float(f"{float(area_m2.sum()) * area_f:.6g}"),
            "units": {"volume": "ft³" if us else "m³", "area": "ac" if us else "ha", "depth": "ft" if us else "m"},
            "times": times,
            "times_sec": times_sec,
            "volume": r(volume, vol_f),
            "wet_area": r(wet_area, area_f),
            "deepest": r(deepest, len_f),
            "mean_depth": r(mean_depth, len_f),
            "peak_period": peak,
        }


def _points_in_polygon(x: Any, y: Any, ring: Any) -> Any:
    """Even-odd point-in-polygon for many points (numpy, no extra dependency)."""
    import numpy as np

    inside = np.zeros(len(x), dtype=bool)
    xs, ys = ring[:, 0], ring[:, 1]
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi, xj, yj = xs[i], ys[i], xs[j], ys[j]
        cross = ((yi > y) != (yj > y)) & (x < (xj - xi) * (y - yi) / np.where(yj - yi == 0, 1e-300, yj - yi) + xi)
        inside ^= cross
        j = i
    return inside


twod_section_service = TwoDSectionService()
