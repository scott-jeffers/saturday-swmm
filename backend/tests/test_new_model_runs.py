"""A model drawn from a blank .inp runs: the first subcatchment brings a rain gage."""
from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app
from app.services.blank_inp import render_blank_inp
from app.services.inp_model_service import inp_model_service

H = {"X-Saturday-SWMM": "1"}


def _draw(tmp_path: Path, flow_units: str = "CFS") -> Path:
    inp = tmp_path / "new.inp"
    inp.write_text(render_blank_inp("New", flow_units=flow_units), encoding="utf-8")
    c = TestClient(app, headers=H)
    assert c.post("/api/projects/open", json={"path": str(tmp_path)}).status_code == 200
    for i, (x, kind) in enumerate(((0, "junction"), (300, "junction"), (600, "outfall"))):
        r = c.post("/api/model/objects/node", json={"node_kind": kind, "x": x, "y": 0, "id": f"N{i}"})
        assert r.status_code == 200, r.text
    for a, b in (("N0", "N1"), ("N1", "N2")):
        assert c.post("/api/model/objects/link", json={"from_node": a, "to_node": b}).status_code == 200
    sub = c.post("/api/model/objects/subcatchment", json={"outlet": "N0", "polygon": [[-200, 0], [0, 0], [0, 200], [-200, 200]]})
    assert sub.status_code == 200, sub.text
    return inp


def test_first_subcatchment_adds_design_storm_gage(tmp_path: Path) -> None:
    inp = _draw(tmp_path)
    model = inp_model_service.load(inp)
    gages = [ln.split() for _, ln in model.sections["RAINGAGES"] if ln.strip() and not ln.startswith(";")]
    assert gages == [["RG1", "INTENSITY", "0:30", "1", "TIMESERIES", "2yr24hr"]]
    rows = [ln.split() for _, ln in model.sections["TIMESERIES"] if ln.startswith("2yr24hr")]
    assert len(rows) == 49
    # Half-hour intensities add up to the storm depth.
    assert abs(sum(float(r[2]) for r in rows) * 0.5 - 3.3) < 1e-3
    assert next(ln for _, ln in model.sections["SUBCATCHMENTS"] if ln.startswith("S1")).split()[1] == "RG1"


def test_si_model_gets_storm_in_mm(tmp_path: Path) -> None:
    rows = [ln.split() for _, ln in inp_model_service.load(_draw(tmp_path, "CMS")).sections["TIMESERIES"] if ln.startswith("2yr24hr")]
    assert abs(sum(float(r[2]) for r in rows) * 0.5 - 84) < 1e-2


def test_existing_gage_is_kept(tmp_path: Path) -> None:
    inp = _draw(tmp_path)
    c = TestClient(app, headers=H)
    c.post("/api/projects/open", json={"path": str(tmp_path)})
    assert c.post("/api/model/objects/subcatchment", json={"outlet": "N1", "raingage": "Nope", "polygon": [[300, 10], [400, 10], [400, 100]]}).status_code == 200
    model = inp_model_service.load(inp)
    assert len([ln for _, ln in model.sections["RAINGAGES"] if ln.strip() and not ln.startswith(";")]) == 1
    assert next(ln for _, ln in model.sections["SUBCATCHMENTS"] if ln.startswith("S2")).split()[1] == "RG1"


def test_drawn_model_runs_in_epa_swmm(tmp_path: Path) -> None:
    from swmm.toolkit import solver

    inp = _draw(tmp_path)
    # The browser and desktop runs leave out [END], which EPA SWMM 5.2 doesn't know.
    run = tmp_path / "run.inp"
    run.write_text("".join(ln for ln in inp.read_text().splitlines(keepends=True) if ln.strip().upper() != "[END]"))
    solver.swmm_run(str(run), str(tmp_path / "run.rpt"), str(tmp_path / "run.out"))
    rpt = (tmp_path / "run.rpt").read_text()
    assert "ERROR" not in rpt
    assert "Total Precipitation" in rpt
