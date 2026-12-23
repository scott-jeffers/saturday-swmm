"""Run and package the Exton roads and creek example.

    python scripts/build_exton_roads_example.py            # run the four scenarios and package them
    python scripts/build_exton_roads_example.py --package  # package the runs that are there for the online viewer
    python scripts/build_exton_roads_example.py --only quad-corners   # just that scenario

The models in examples/Exton_Roads_Creek are kept as built. They start from the Downtown Exton
2D example, with the streets meshed by the app's Roads option, Valley Creek and Lionville Run as
river channels, and the 10-year storm. The street edges come from West Whiteland Township's
impervious surface mapping, which is not in this repository, so the meshes can't be rebuilt from
here. ATTRIBUTION.md says how each one was made.

The runs go side by side, one thread each, and take one to two hours.
Needs OpenSWMM 6 for the 2D surface.
"""

from __future__ import annotations

import gzip
import shutil
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "scripts")]
NAME = "Exton_Roads_Creek"
EX = ROOT / "examples" / NAME
VIEWER = ROOT / "frontend" / "public" / "examples" / "exton-roads"
#: scenario id, its folder under scenarios/, the viewer's file suffix
SCENARIOS = [("base", None, ""), ("s-street-rain", "street-rain", "-street-rain"), ("s-curbed-corners", "curbed-corners", "-curbed-corners"),
             ("s-quad-corners", "quad-corners", "-quad-corners")]
if "--only" in sys.argv:
    SCENARIOS = [s for s in SCENARIOS if s[1] == sys.argv[sys.argv.index("--only") + 1]]


def model(folder: str | None) -> Path:
    return (EX / "scenarios" / folder if folder else EX) / f"{NAME}.inp"


def run(inp: Path) -> str:
    from openswmm.engine import Solver

    t0 = time.time()
    text = inp.read_text(encoding="utf-8")
    one = inp.with_name(f"{NAME}.one-thread.inp")  # the runs share the machine better with a thread each
    one.write_text("\n".join("THREADS  1" if x.startswith("THREADS") else x for x in text.splitlines()) + "\n", encoding="utf-8")
    try:
        with Solver(str(one), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
            while True:
                e = s.step()
                if not e or e.total_seconds() <= 0:
                    break
    finally:
        one.unlink()
    return f"ran {inp.relative_to(EX)} in {(time.time() - t0) / 60:.0f} min"


def package() -> None:
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services.ss2d_export import pack_ss2d
    from app.services.twod_mesh_service import twod_mesh_service
    from build_viewer_mesh_z import write_mesh_z

    c = TestClient(app, base_url="http://127.0.0.1:8000", headers={"X-Saturday-SWMM": "1"})
    c.post("/api/projects/open", json={"path": str(EX)}).raise_for_status()
    VIEWER.mkdir(parents=True, exist_ok=True)
    for sid, folder, suffix in SCENARIOS:
        c.put("/api/scenarios/active", json={"id": sid}).raise_for_status()
        inp = model(folder)
        payload, header, _ = pack_ss2d(c, "EPSG:2272")
        stem = VIEWER / f"{VIEWER.name}{suffix}"
        # no time stamp, so packaging the same run again gives the same file
        Path(f"{stem}.ss2d.gz").write_bytes(gzip.compress(payload, 9, mtime=0))
        for ext in (".rpt", ".out"):
            shutil.copy(inp.with_suffix(ext), f"{stem}{ext}")
        # each scenario has a mesh of its own
        write_mesh_z(np.asarray(twod_mesh_service.load(inp).vertices, dtype=np.float64)[:, :3], header["source"], VIEWER.parent)
        print(f"  {stem.name}: {Path(f'{stem}.ss2d.gz').stat().st_size / 1e6:.1f} MB, {header['triangle_count']:,} cells drawn, peak depth {header['peak_depth_max'] / 0.3048:.2f} ft")
    c.put("/api/scenarios/active", json={"id": "base"}).raise_for_status()
    shutil.copy(model(None), VIEWER / f"{VIEWER.name}.inp")
    shutil.copy(EX / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")
    shutil.copytree(EX / "storms", VIEWER / "storms", dirs_exist_ok=True)


def main() -> int:
    if "--package" not in sys.argv:
        with ProcessPoolExecutor(len(SCENARIOS)) as pool:
            for line in pool.map(run, [model(f) for _, f, _ in SCENARIOS]):
                print(" ", line)
    package()
    print("now run scripts/build_viewer_scenarios.py and scripts/make_example_thumbs.py")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
