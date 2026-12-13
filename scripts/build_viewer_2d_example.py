"""Package a finished 1D-2D run for the browser viewer.

    python scripts/build_viewer_2d_example.py <project_dir> <outdir> [name] [--scenario ID]

Reads the run through the app's own 2D API (so the mesh and the per-cell
values line up exactly as on the desktop map) and writes, into <outdir>:

    <name>.inp, <name>.rpt, <name>.out   the model and its 1D results
    <name>.ss2d.gz                       mesh + depth per report period (see
                                         frontend/src/viewer/twod.ts), and any
                                         groundwater or water-quality surface
                                         variables the run wrote (OpenSWMM 6
                                         [2D_AQUIFER], 2D pollutant transport)

and the mesh's ground heights to ``<outdir>/../meshz/<mesh stem>.z.gz``
(see scripts/build_viewer_mesh_z.py).

With ``--scenario ID`` it packages that scenario's run instead and writes only
``<name>.rpt``, ``<name>.out`` and ``<name>.ss2d.gz`` (the viewer rebuilds the
scenario's model from the base model and ``scenarios.patch.json``).

Depths are stored as whole millimetres (uint16), which keeps a day-long run
of a 150k-cell mesh to a few MB once gzipped.
"""

from __future__ import annotations

import gzip
import json
import shutil
import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

H = {"X-Saturday-SWMM": "1"}
DEPTH_SCALE = 0.001  # stored unit: millimetres
VEL_SCALE = 0.01  # stored unit: cm/s


def main() -> int:
    args = sys.argv[1:]
    scenario = None
    if "--scenario" in args:
        k = args.index("--scenario")
        scenario = args[k + 1]
        del args[k:k + 2]
    proj = Path(args[0]).resolve()
    out_dir = Path(args[1]).resolve()
    name = args[2] if len(args) > 2 else "bellinge-2d"
    out_dir.mkdir(parents=True, exist_ok=True)

    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app, base_url="http://127.0.0.1:8000")
    r = c.post("/api/projects/open", json={"path": str(proj)}, headers=H)
    r.raise_for_status()
    info = r.json()
    crs = info.get("crs")
    inp = Path(info["inp_path"])
    if scenario:
        r = c.put("/api/scenarios/active", json={"id": scenario}, headers=H)
        r.raise_for_status()
        active = next(s for s in r.json()["scenarios"] if s["id"] == scenario)
        inp = proj / active["inp"]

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
            raise SystemExit(f"{path}: {arr.size} values for {n_t} triangles")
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
            raise SystemExit(f"{path}: {arr.size} values for {n_t} triangles")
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
    pkg = out_dir / f"{name}.ss2d.gz"
    with gzip.open(pkg, "wb", compresslevel=9) as f:
        f.write(payload)

    # The mesh's ground heights, for the cross-section tool (shared by every package on this mesh).
    if header["source"]:
        from app.services.twod_mesh_service import twod_mesh_service

        from build_viewer_mesh_z import write_mesh_z

        mz = np.asarray(twod_mesh_service.load(inp).vertices, dtype=np.float64)[:, :3]
        if len(mz) == len(verts):
            print(write_mesh_z(mz, header["source"], out_dir.parent).name)

    if scenario:  # leave the project as it was found
        c.put("/api/scenarios/active", json={"id": "base"}, headers=H).raise_for_status()
    else:
        shutil.copy(inp, out_dir / f"{name}.inp")
    for ext in (".rpt", ".out"):
        src = inp.with_suffix(ext)
        if src.is_file():
            shutil.copy(src, out_dir / f"{name}{ext}")
    print(
        f"{pkg.name}: {pkg.stat().st_size / 1e6:.1f} MB "
        f"({len(verts):,} vertices, {n_t:,} triangles, {n_p} periods, peak {header['peak_depth_max']:.2f} m"
        + (f", plus {', '.join(v['id'] for v in extra)})" if extra else ")")
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
