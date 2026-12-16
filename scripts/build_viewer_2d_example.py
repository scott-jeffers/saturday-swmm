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
import shutil
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

H = {"X-Saturday-SWMM": "1"}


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

    from app.services.ss2d_export import pack_ss2d

    payload, header, verts = pack_ss2d(c, crs)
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
        f"({len(verts):,} vertices, {header['triangle_count']:,} triangles, {header['period_count']} periods, peak {header['peak_depth_max']:.2f} m"
        + (f", plus {', '.join(v['id'] for v in header['extra'])})" if header.get("extra") else ")")
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
