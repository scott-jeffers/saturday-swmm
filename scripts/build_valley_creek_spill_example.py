"""Build the Valley Creek tanker spill example: a spill in Exton carried down the flooding creek.

    python scripts/build_valley_creek_spill_example.py              # write the model, run it, track, package
    python scripts/build_valley_creek_spill_example.py --no-run     # write the model only
    python scripts/build_valley_creek_spill_example.py --track-only # track and package a finished run

A made-up but plausible accident on the Valley Creek model (``examples/Valley_Creek``, built
by ``build_valley_creek_2d.py``): at 11:45, a quarter of an hour into the 100-year 1-hour cloudburst
as the flood reaches downtown Exton, a tanker overturns on Lincoln Highway (US 30) where it
crosses Valley Creek, and its load pours into the creek just below the road. The app's spill tracker follows 1,000
particles of it down the flooding creek on the 2D surface and through the road culverts in
1D. By 17:00 about a third are held in the pipes (a detention basin and the culvert under
Pottstown Pike), most of the rest have pooled where the creek backs up above the US 30 Exton
Bypass embankment, and the first few have slipped through its culvert, about two miles down.

The model is the Valley Creek example unchanged except for:

* the run window, 11:00 to END, long enough to follow the spill down the valley;
* ``REPORT_2D_VARIABLES DEFAULT COUPLING``, so the run saves the flow between each mesh cell
  and the pipes (the tracker needs it to follow particles through the culverts);
* the run writes ``.Valley_Creek_Spill.2d-coupling.json`` (which node each mesh vertex is tied
  to), as a run in the app does.

Why particles and not a pollutant: OpenSWMM 6.0.0a4's 2D water-quality transport carries a
pollutant from the pipes onto the mesh, but water that drains from the mesh into a culvert
inlet takes none of it with it, so a dye released on the creek stops at the first culvert.

Outputs: ``examples/Valley_Creek_Spill`` (the desktop example), and the web viewer's files in
``frontend/public/examples/valley-creek-spill`` (the 1D-2D run, thinned to every
WEB_EVERY_MIN minutes, and the saved spill).
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

SRC = REPO / "examples" / "Valley_Creek"
OUT = REPO / "examples" / "Valley_Creek_Spill"
NAME = "Valley_Creek_Spill"
VIEWER = REPO / "frontend" / "public" / "examples" / "valley-creek-spill"
WEB = "valley-creek-spill"

END = "17:00:00"
#: Where the tanker's load goes into the creek: the deepest creek cell just below the Lincoln
#: Highway culvert in Exton (ft, EPSG:2272).
SPILL_XY = (2563011.7, 260197.5)
#: When: 11:45, as the flood reaches this reach of the creek (it is dry there until 11:40).
SPILL_TIME = "11:45"
PARTICLES = 1000

TITLE = """[TITLE]
Valley Creek tanker spill: a made-up accident on the Valley Creek 1D-2D model. At 11:45, in the
100-year 1-hour cloudburst, a tanker overturns on Lincoln Highway (US 30) where it crosses Valley
Creek in Exton and its load pours into the creek. Run it, then right-click the creek just below
the road, Release a spill here, at 11:45. Built from public data; pipe sizes and depths are
ESTIMATED. Not a township or regulatory model.
"""

PLACES = [
    ("Tanker crash on Lincoln Highway (made up)", SPILL_XY),
    ("US 30 Exton Bypass embankment", (2555620, 254824)),
    ("Downingtown: Valley Creek meets the East Branch Brandywine", (2552516, 237901)),
]

RUN = "--no-run" not in sys.argv and "--track-only" not in sys.argv


def model_text() -> str:
    text = (SRC / "Valley_Creek.inp").read_text()
    text = re.sub(r"(?ms)^\[TITLE\].*?(?=^\[)", TITLE + "\n", text, count=1)
    text = re.sub(r"(?m)^END_TIME\s+\S+", f"END_TIME             {END}", text)
    text = re.sub(r"(?m)^OUTPUT_FILE(\s+)Valley_Creek\.2d\.h5", rf"OUTPUT_FILE\g<1>{NAME}.2d.h5", text)
    text = re.sub(r"(?m)^FILE(\s+)Valley_Creek\.2dm", rf"FILE\g<1>{NAME}.2dm", text)
    from app.services.twod_coupling import with_coupling_output

    text, added = with_coupling_output(text)
    if not added:
        raise SystemExit("couldn't ask the run for the coupling output")
    return text


def write_model() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{NAME}.inp").write_text(model_text())
    shutil.copy(SRC / "Valley_Creek.2dm", OUT / f"{NAME}.2dm")
    shutil.copy(SRC / "saturday-swmm-project.json", OUT / "saturday-swmm-project.json")
    shutil.copytree(SRC / "storms", OUT / "storms", dirs_exist_ok=True)


def run() -> None:
    from openswmm.engine import Solver

    from app.services.twod_coupling import record_vertex_nodes

    inp = OUT / f"{NAME}.inp"
    t0 = last = time.time()
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        record_vertex_nodes(s, inp)
        while True:
            el = s.step()
            if not el or el.total_seconds() <= 0:
                break
            if time.time() - last > 300:
                last = time.time()
                print(f"  {el} simulated, {time.time() - t0:.0f} s", flush=True)
    print(f"  ran {inp.relative_to(REPO)} in {time.time() - t0:.0f} s")


def spill_period() -> int:
    """The saved 2D frame at SPILL_TIME."""
    import h5py
    import numpy as np

    with h5py.File(OUT / f"{NAME}.2d.h5") as f:
        t = np.asarray(f["time"][:], dtype=float)  # days (OLE dates)
    hh, mm = (int(x) for x in SPILL_TIME.split(":"))
    of_day = np.round((t - np.floor(t)) * 86400)
    return int(np.argmin(np.abs(of_day - (hh * 3600 + mm * 60))))


def package() -> None:
    """The web viewer's copy of the run, then the spill tracked on it."""
    subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(OUT), str(VIEWER), WEB], check=True)
    # The coupling sidecar sits beside the model; the tracker reads it there.
    subprocess.run([
        sys.executable, str(REPO / "scripts" / "build_viewer_spill.py"), str(OUT), str(VIEWER / WEB),
        "--title", "Tanker spill in Exton, in a 100-year cloudburst",
        "--note", "Made up, not a real incident: a tanker's load pours into Valley Creek at the Lincoln Highway crossing at 11:45 and rides the flood down the valley.",
        "--xy", str(SPILL_XY[0]), str(SPILL_XY[1]), "--period", str(spill_period()), "--particles", str(PARTICLES), "--seed", "7",
        "--label", f"2025-06-01 {SPILL_TIME}",
    ], check=True)
    write_gis()
    shutil.copy(OUT / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")


def write_gis() -> None:
    from pyproj import Transformer

    to_ll = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True).transform
    feats = []
    for name, xy in PLACES:
        x, y = to_ll(*xy)
        feats.append({"type": "Feature", "properties": {"name": name}, "geometry": {"type": "Point", "coordinates": [round(x, 6), round(y, 6)]}})
    gdir = VIEWER / "gis"
    gdir.mkdir(parents=True, exist_ok=True)
    (gdir / "places.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))


def main() -> int:
    if "--track-only" not in sys.argv:
        write_model()
        print(f"  wrote {OUT.relative_to(REPO)}")
    if RUN:
        run()
    if (OUT / f"{NAME}.2d.h5").exists() and "--no-run" not in sys.argv:
        package()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
