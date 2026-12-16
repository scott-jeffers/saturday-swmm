"""Run one Saturday-SWMM Runner job in its own process.

    python -m app.runner_job <job folder>

The job folder holds ``job.json`` (model, engine, scenario, storm) and ``project/`` (the
project folder Saturday-SWMM Online sent). This process opens that project with the app's
own API, exactly as Desktop would, runs it, and leaves the results in ``results/``:

* the .rpt and .out of the run,
* for a 2D run, the browser's ``.ss2d.gz`` package (see app/services/ss2d_export.py),
* ``run.json``: engine, engine version, scenario, storm and the SHA-256 of every input.

Progress goes to ``status.json`` (rewritten as the run moves); a file named ``cancel`` in
the job folder stops the run. Its own process keeps it apart from a project open in
Desktop, and a crash in an engine can't take the Runner down with it.
"""

from __future__ import annotations

import gzip
import json
import os
import re
import shutil
import sys
import time
import traceback
from pathlib import Path
from typing import Any

H = {"X-Saturday-SWMM": "1"}


def _write(path: Path, data: dict[str, Any]) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    tmp.replace(path)


_THREADS = re.compile(rb"^([ \t]*THREADS[ \t]+)(\d+)", re.IGNORECASE | re.MULTILINE)


def cap_threads(project: Path, share: str | None) -> None:
    """Runs side by side share the cores: a model's [OPTIONS] THREADS above its share is lowered
    in this run's copy (the results don't depend on it)."""
    if not share or not share.isdigit():
        return
    n = int(share)
    for inp in project.rglob("*.inp"):
        try:
            data = inp.read_bytes()
        except OSError:
            continue
        new = _THREADS.sub(lambda m: m.group(1) + str(min(int(m.group(2)), n)).encode(), data)
        if new != data:
            inp.write_bytes(new)


def run(job_dir: Path) -> int:
    job = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    status_path = job_dir / "status.json"
    state: dict[str, Any] = {"status": "running", "progress": 0.0, "message": "Opening the model", "error": None, "files": []}

    def put(**kw: Any) -> None:
        state.update(kw)
        _write(status_path, state)

    put()
    try:
        from fastapi.testclient import TestClient

        from app.main import app

        proj = job_dir / "project"
        cap_threads(proj, os.environ.get("SATURDAY_SWMM_RUN_THREADS"))
        c = TestClient(app, base_url="http://127.0.0.1:8000")
        r = c.post("/api/projects/open", json={"path": str(proj)}, headers=H)
        if r.status_code != 200:
            raise RuntimeError(f"Couldn't open the model: {r.json().get('detail', r.text)}")
        crs = r.json().get("crs")
        scenario = job.get("scenario") or "base"
        if scenario != "base":
            r = c.put("/api/scenarios/active", json={"id": scenario}, headers=H)
            if r.status_code != 200:
                raise RuntimeError(f"No scenario {scenario!r} in the model that was sent")
        storm = job.get("storm") or "model"
        if storm != "model":
            r = c.put("/api/storms/active", json={"id": storm}, headers=H)
            if r.status_code != 200:
                raise RuntimeError(f"No storm {storm!r} in the model that was sent")

        engine = job.get("engine") or "auto"
        body: dict[str, Any] = {} if engine == "auto" else {"simulation_engine": engine}
        r = c.post("/api/runs", json=body, headers=H)
        if r.status_code != 200:
            raise RuntimeError(r.json().get("detail", r.text))
        engine = r.json().get("engine") or engine
        put(message="Running", engine=engine)

        cancelled = False
        while True:
            st = c.get("/api/runs/current").json()
            put(progress=float(st.get("progress") or 0.0), message=st.get("message") or "Running")
            if st.get("status") != "running":
                break
            if not cancelled and (job_dir / "cancel").exists():
                c.delete("/api/runs/current", headers=H)
                cancelled = True
            time.sleep(0.25)
        if st.get("status") != "completed":
            put(status="cancelled" if cancelled or st.get("status") == "cancelled" else "failed", error=st.get("error") or st.get("message"))
            return 1

        from app.services.project_service import project_service
        from app.services.run_archive_service import engine_version, input_hashes

        res = job_dir / "results"
        res.mkdir(exist_ok=True)
        files: list[str] = []
        out, rpt = project_service.out_path(), project_service.rpt_path()
        for f in (rpt, out):
            if f.is_file():
                shutil.copy2(f, res / f.name)
                files.append(f.name)
        twod = None
        h5 = project_service.twod_h5_path()
        if h5 is not None and h5.is_file():
            put(message="Packing the 2D results")
            from app.services.ss2d_export import pack_ss2d

            payload, _, _ = pack_ss2d(c, crs)
            twod = f"{out.stem}.ss2d.gz"
            with gzip.open(res / twod, "wb", compresslevel=6) as fh:
                fh.write(payload)
            files.append(twod)
        run_inp = project_service.results_inp()
        meta = {
            "engine": engine,
            "engine_version": engine_version(engine),
            "scenario_id": scenario,
            "storm_id": storm,
            "inp": run_inp.name,
            "out": out.name if out.name in files else None,
            "rpt": rpt.name if rpt.name in files else None,
            "twod": twod,
            "ran_on": "this computer (Runner)",
            "finished": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "inputs": input_hashes(run_inp, proj) if run_inp.is_file() else {},
        }
        _write(res / "run.json", meta)
        files.append("run.json")
        put(status="completed", progress=100.0, message="Done", files=files, run=meta)
        return 0
    except Exception as exc:  # report it to the page rather than die silently
        put(status="failed", error=str(exc) or type(exc).__name__, trace=traceback.format_exc()[-4000:])
        return 1


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    raise SystemExit(run(Path(sys.argv[1])))
