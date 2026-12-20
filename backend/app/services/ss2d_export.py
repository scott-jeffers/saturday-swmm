"""Pack a finished 1D-2D run into the browser viewer's ``.ss2d`` format.

Shared by ``scripts/build_viewer_2d_example.py`` (the Online examples) and the Saturday-SWMM
Runner (runs started from Saturday-SWMM Online on this computer). Reads the run through the
app's own 2D API on a client whose project is open, so the mesh and per-cell values line up
exactly as on the desktop map. Layout: frontend/src/viewer/twod.ts.

Depths are stored as whole millimetres (uint16), which keeps a day-long run of a 150k-cell
mesh to a few MB once gzipped.
"""

from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Any, Optional

import numpy as np

DEPTH_SCALE = 0.001  # stored unit: millimetres
VEL_SCALE = 0.01  # stored unit: cm/s


def pack_ss2d(c: Any, crs: Optional[str]) -> tuple[bytes, dict[str, Any], np.ndarray]:
    """(uncompressed .ss2d bytes, its header, mesh vertices) for the open project's 2D run."""
    tinfo = c.get("/api/2d/info").json()
    mesh = c.get("/api/2d/mesh").json()
    verts = np.asarray(mesh["vertices"], dtype=np.float64)
    tris = np.asarray(mesh["triangles"], dtype=np.uint32)
    periods = c.get("/api/2d/periods").json()
    n_p = int(periods["period_count"])
    n_t = len(tris)

    def binary(path: str) -> np.ndarray:
        resp = c.get(path)
        resp.raise_for_status()
        arr = np.frombuffer(resp.content, dtype=np.float32)
        if arr.size != n_t:
            raise ValueError(f"{path}: {arr.size} values for {n_t} triangles")
        return arr

    env = binary("/api/2d/envelope/binary?variable=depth")
    depth = np.empty((n_p, n_t), dtype=np.uint16)
    vel = np.zeros((n_p, 2, n_t), dtype=np.int16)
    pmax: list[float] = []
    for p in range(n_p):
        v = np.nan_to_num(binary(f"/api/2d/snapshot/binary?period={p}&variable=depth"), nan=0.0)
        v = np.clip(v, 0.0, 65.535)
        depth[p] = np.rint(v / DEPTH_SCALE).astype(np.uint16)
        pmax.append(float(v.max()))
        for k, var in enumerate(("vx", "vy")):
            u = np.nan_to_num(binary(f"/api/2d/snapshot/binary?period={p}&variable={var}"), nan=0.0)
            # Velocity only matters where there is water to move.
            u[v < 0.005] = 0.0
            vel[p, k] = np.rint(np.clip(u, -327.0, 327.0) / VEL_SCALE).astype(np.int16)

    # Other surface variables (groundwater under the mesh, water quality), kept as float32 in the API's units.
    meta = c.get("/api/2d/metadata").json()
    extra = [v for v in meta.get("variables") or [] if str(v.get("id", "")).startswith("gw_") or v.get("id") == "wq"]
    extra_blocks: list[bytes] = []

    def values(path: str) -> np.ndarray:
        # The JSON routes: some groundwater units (ft³/s) aren't ASCII, which the test client can't put in a header.
        resp = c.get(path)
        resp.raise_for_status()
        arr = np.asarray(resp.json()["values"], dtype=np.float64)
        if arr.size != n_t:
            raise ValueError(f"{path}: {arr.size} values for {n_t} triangles")
        return np.nan_to_num(arr)

    def log_steps(a: np.ndarray, top: float) -> np.ndarray:
        """Concentrations on a log grid (20 steps a decade, about 12 %), nothing below a
        ten-millionth of the run's peak: the map shows six decades, and gzip packs it far smaller."""
        if top <= 0:
            return np.zeros_like(a)
        k = np.round(np.log10(np.clip(a, top * 1e-7, None)) * 20) / 20
        return np.where(a >= top * 1e-7, 10.0**k, 0.0)

    for v in extra:
        vid = v["id"]
        e = values(f"/api/2d/envelope?variable={vid}")
        rows = np.stack([values(f"/api/2d/snapshot?period={p}&variable={vid}") for p in range(n_p)])
        if vid == "wq":
            top = float(e.max())
            e, rows = log_steps(e, top), log_steps(rows, top)
        extra_blocks += [e.astype("<f4").tobytes(), rows.astype("<f4").tobytes()]

    times_sec = periods.get("times_sec") or [float(i) for i in range(n_p)]
    step = float(times_sec[1] - times_sec[0]) if len(times_sec) > 1 else 0.0
    header = {
        "crs": crs,
        "vertex_count": int(len(verts)),
        "triangle_count": int(n_t),
        "period_count": n_p,
        "times": periods.get("times") or [str(i) for i in range(n_p)],
        "times_sec": times_sec,
        "report_step_sec": step,
        "dry_depth": float(tinfo.get("dry_depth") or 0.0001),
        "depth_scale": DEPTH_SCALE,
        "velocity_scale": VEL_SCALE,
        "unit": "m",
        "period_max": pmax,
        "peak_depth_max": float(np.nan_to_num(env).max()),
        "source": Path(tinfo["mesh_file"]).name if tinfo.get("mesh_file") else None,
    }
    quads = int((mesh.get("counts") or {}).get("quads") or 0)
    if quads:
        # River channel cells: each drawn as two triangles after the triangle cells.
        header["quad_count"] = quads
    if extra:
        header["extra"] = [{"id": v["id"], "label": v.get("label") or v["id"], "unit": v.get("unit") or ""} for v in extra]
    hb = json.dumps(header, separators=(",", ":")).encode()
    head = b"SS2D" + struct.pack("<II", 3 if extra else 2, len(hb)) + hb
    head += b"\0" * ((-len(head)) % 8)
    payload = b"".join(
        [
            head,
            verts.astype("<f8").tobytes(),
            tris.astype("<u4").tobytes(),
            np.nan_to_num(env).astype("<f4").tobytes(),
            depth.astype("<u2").tobytes(),
            vel.astype("<i2").tobytes(),
        ]
    )
    if extra:
        payload += b"\0" * ((-len(payload)) % 4) + b"".join(extra_blocks)
    return payload, header, verts
