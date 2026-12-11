"""EPA SWMM 5 (PySWMM) standalone engine."""

from __future__ import annotations

import shutil
import time
from pathlib import Path

import pytest

pyswmm = pytest.importorskip("pyswmm")

from app.models.schemas import RunStatus  # noqa: E402
from app.services.pyswmm_run_service import PySwmmRunService, prepare_epa_inp  # noqa: E402

SAMPLE = Path(__file__).resolve().parents[2] / "examples" / "sample.inp"


def _wait(svc: PySwmmRunService, timeout: float = 60.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = svc.status()
        if st.status != RunStatus.running:
            return st
        time.sleep(0.05)
    raise AssertionError("run did not finish")


def test_prepare_strips_openswmm_only_content(tmp_path: Path):
    inp = tmp_path / "m.inp"
    inp.write_text(
        SAMPLE.read_text(encoding="utf-8") + "\n[2D_OPTIONS]\nFOO 1\n",
        encoding="utf-8",
    )
    epa, notes = prepare_epa_inp(inp)
    text = epa.read_text(encoding="utf-8")
    assert "[END]" not in text and "[2D_OPTIONS]" not in text
    assert any("2D" in n for n in notes)
    assert epa.name.startswith(".") and epa.parent == inp.parent


def test_pyswmm_run_produces_readable_out(tmp_path: Path):
    inp = tmp_path / "sample.inp"
    shutil.copy(SAMPLE, inp)
    svc = PySwmmRunService()
    st = svc.start(inp, inp.with_suffix(".rpt"), inp.with_suffix(".out"), live_rendering=True)
    assert st.engine == "pyswmm"
    st = _wait(svc)
    assert st.status == RunStatus.completed, st.error
    assert st.progress == 100.0
    # temp EPA copy is cleaned up; results are where the app expects them
    assert not list(tmp_path.glob(".*.epa-swmm5.inp"))
    from openswmm.engine import OutputReader

    r = OutputReader(str(inp.with_suffix(".out")))
    assert r.period_count > 0 and "J1" in list(r.node_ids)
    r.close()


def test_pyswmm_run_matches_epa_swmm_run_directly(tmp_path: Path):
    """The app's EPA path steps like swmm5 itself: same results, byte for byte."""
    app = tmp_path / "app"
    direct = tmp_path / "direct"
    app.mkdir()
    direct.mkdir()
    shutil.copy(SAMPLE, app / "sample.inp")
    svc = PySwmmRunService()
    inp = app / "sample.inp"
    svc.start(inp, inp.with_suffix(".rpt"), inp.with_suffix(".out"), live_rendering=False)
    st = _wait(svc)
    assert st.status == RunStatus.completed, st.error

    # Reference: the same input EPA SWMM reads in the app, run start to finish.
    shutil.copy(SAMPLE, direct / "sample.inp")
    ref_inp, _ = prepare_epa_inp(direct / "sample.inp")
    with pyswmm.Simulation(str(ref_inp), str(direct / "sample.rpt"), str(direct / "sample.out")) as sim:
        sim.execute()
    assert (app / "sample.out").read_bytes() == (direct / "sample.out").read_bytes()


def test_status_follows_the_engine_last_started(tmp_path: Path, monkeypatch):
    """After an EPA SWMM run, /api/runs/current reports it, not an older OpenSWMM result."""
    from fastapi.testclient import TestClient

    from app.api import runs
    from app.main import app
    from app.models.schemas import RunStatusResponse

    done = RunStatusResponse(status=RunStatus.completed, message="old openswmm result")
    monkeypatch.setattr(runs.run_service, "status", lambda: done)
    inp = tmp_path / "sample.inp"
    shutil.copy(SAMPLE, inp)
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    h = {"X-Saturday-SWMM": "1"}
    assert c.post("/api/projects/open", json={"path": str(tmp_path)}, headers=h).status_code == 200
    assert c.post("/api/runs", json={"simulation_engine": "pyswmm"}, headers=h).status_code == 200
    _wait(runs.pyswmm_run_service)
    st = c.get("/api/runs/current").json()
    assert st["engine"] == "pyswmm" and st["status"] == "completed"
