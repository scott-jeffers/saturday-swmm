"""Track a spill on a finished 1D-2D run and save it for the web viewer to play.

    python scripts/build_viewer_spill.py <project_dir> <out_prefix> --title TEXT
        (--xy X Y | --node ID) [--period N] [--particles 1000] [--duration-sec 0]
        [--dispersion elder] [--seed 1] [--note TEXT]

Runs the app's own spill tracker (POST /api/2d/spill) on the project's saved
results, so the run needs the flow across cell edges (and, to follow the pipes,
the coupling output a 2D run through the app saves). Writes:

    <out_prefix>.spill.json     title, release, settings and the tracker's summary
    <out_prefix>.spill.bin.gz   the frames, as GET /api/2d/spill/frames sends them

``--period N`` releases at the N-th saved 2D frame (default 0). The run must be
the one the example's .ss2d.gz was built from, so the triangles line up; the
script checks the triangle count against ``<out_prefix>.ss2d.gz`` when present.
Register the run's .rpt name in SAVED_SPILLS (frontend/src/viewer/examples.ts).
"""

from __future__ import annotations

import argparse
import gzip
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

H = {"X-Saturday-SWMM": "1"}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("out_prefix")
    ap.add_argument("--title", required=True)
    ap.add_argument("--note", default=None)
    ap.add_argument("--xy", nargs=2, type=float)
    ap.add_argument("--node")
    ap.add_argument("--period", type=int, default=0)
    ap.add_argument("--particles", type=int, default=1000)
    ap.add_argument("--duration-sec", type=float, default=0.0)
    ap.add_argument("--dispersion", default="elder")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--label", help="release time as shown (default: the 2D frame's time)")
    a = ap.parse_args()
    if not a.xy and not a.node:
        ap.error("give --xy X Y or --node ID")

    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app, base_url="http://127.0.0.1:8000")
    opened = c.post("/api/projects/open", json={"path": str(Path(a.project).resolve())}, headers=H)
    opened.raise_for_status()
    inp_path = Path(opened.json()["inp_path"])
    periods = c.get("/api/2d/periods").json()
    start_sec = float(periods["times_sec"][a.period])
    label = a.label or str(periods["times"][a.period]).replace("T", " ")[:16]
    body = {
        "points": [list(a.xy)] if a.xy and not a.node else [],
        "node": a.node,
        "start_sec": start_sec,
        "duration_sec": a.duration_sec,
        "particles": a.particles,
        "dispersion": a.dispersion,
        "seed": a.seed,
    }
    r = c.post("/api/2d/spill", json=body, headers=H)
    if r.status_code != 200:
        print(r.status_code, r.text, file=sys.stderr)
        return 1
    summary = r.json()
    frames = c.get("/api/2d/spill/frames").content

    out = Path(a.out_prefix)
    pkg = out.with_name(out.name + ".ss2d.gz")
    if pkg.exists():
        raw = gzip.decompress(pkg.read_bytes())
        hlen = struct.unpack("<I", raw[8:12])[0]
        header = json.loads(raw[12 : 12 + hlen])
        if int(header["triangle_count"]) != summary["triangle_count"]:
            print(f"{pkg.name} has {header['triangle_count']} triangles; the run has {summary['triangle_count']}", file=sys.stderr)
            return 1

    if a.node and a.xy is None:
        from app.services.inp_model_service import inp_model_service

        xy = [float(v) for v in inp_model_service.load(inp_path).coordinates[a.node]]
    else:
        xy = list(a.xy)
    saved = {
        "title": a.title,
        "note": a.note,
        "release": {"xy": xy, "start_sec": start_sec, "start_label": label, "node": a.node},
        "settings": {"particles": a.particles, "duration_sec": a.duration_sec, "dispersion": a.dispersion},
        "summary": summary,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.with_name(out.name + ".spill.json").write_text(json.dumps(saved, separators=(",", ":")) + "\n")
    out.with_name(out.name + ".spill.bin.gz").write_bytes(gzip.compress(frames, 9, mtime=0))
    c_ = summary["counts"]
    print(
        f"{summary['particle_count']} particles, {summary['frame_count']} frames, released {label}; "
        f"end: on water {c_['active'][-1]}, stranded {c_['stranded'][-1]}, edge {c_['exited_edge'][-1]}, "
        f"pipes {c_.get('in_pipes', [0])[-1]}, outfalls {c_.get('exited_outfall', [0])[-1]}; "
        f"frames {len(frames) / 1e6:.1f} MB raw"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
