"""OpenSWMM user flags ([USER_FLAGS], [USER_FLAG_VALUES]): set, cleared, kept in step with the model, and kept out of EPA runs."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.services.epa_inp import sanitize_for_pyswmm
from app.services.scenario_service_parse import parse_inp, render_inp

SAMPLE = Path(__file__).resolve().parents[2] / "examples" / "sample.inp"
H = {"X-Saturday-SWMM": "1"}
INSPECTED = {"name": "Inspected", "type": "BOOLEAN", "description": "Seen on site?"}


@pytest.fixture
def model(tmp_path: Path):
    from app.main import app

    proj = tmp_path / "p"
    proj.mkdir()
    shutil.copy(SAMPLE, proj / "model.inp")
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    assert c.post("/api/projects/open", json={"path": str(proj)}, headers=H).status_code == 200
    return c, proj / "model.inp"


def _post(c, status=200, **body):
    r = c.post("/api/model/flags", json=body, headers=H)
    assert r.status_code == status, r.text
    return r.json()


def _rows(c, sec):
    return [r["values"] for r in c.get(f"/api/model/sections/{sec}").json()["rows"]]


def _on(kind, oid, flag, value):
    return {"object_type": kind, "id": oid, "flag": flag, "value": value}


def test_declare_set_clear_and_undo(model):
    c, inp = model
    before = inp.read_text()
    _post(c, define=[INSPECTED], values=[_on("link", "C1", "INSPECTED", "true")])
    assert _rows(c, "USER_FLAGS") == [["INSPECTED", "BOOLEAN", "Seen on site?"]]
    assert _rows(c, "USER_FLAG_VALUES") == [["LINK", "C1", "INSPECTED", "YES"]]
    # The engine reads a value by its flag's type, so the flags come first.
    text = inp.read_text()
    assert text.index("[USER_FLAGS]") < text.index("[USER_FLAG_VALUES]")
    _post(c, values=[_on("link", "c1", "inspected", "no")])
    assert _rows(c, "USER_FLAG_VALUES") == [["LINK", "C1", "INSPECTED", "NO"]]
    _post(c, values=[_on("link", "C1", "INSPECTED", "")])
    assert "[USER_FLAG_VALUES]" not in inp.read_text() and "[USER_FLAGS]" in inp.read_text()
    for _ in range(3):
        c.post("/api/edits/undo", headers=H)
    assert inp.read_text() == before


def test_one_bad_value_writes_nothing(model):
    c, inp = model
    before = inp.read_text()
    good = _on("link", "C1", "INSPECTED", "YES")
    _post(c, 400, define=[INSPECTED], values=[good, _on("link", "C1", "INSPECTED", "maybe")])
    _post(c, 404, define=[INSPECTED], values=[good, _on("link", "nope", "INSPECTED", "YES")])
    _post(c, 400, values=[good])
    _post(c, 400, define=[{"name": "two words", "type": "STRING"}])
    assert inp.read_text() == before


def test_flags_declared_after_values_in_the_file_are_put_first(model):
    c, inp = model
    inp.write_text(inp.read_text() + "\n[USER_FLAG_VALUES]\nLINK C1 INSPECTED YES")
    msgs = [i["message"] for i in c.get("/api/model/check").json()["issues"]]
    assert any("isn’t declared" in m for m in msgs)
    _post(c, define=[INSPECTED])
    text = inp.read_text()
    assert text.index("[USER_FLAGS]") < text.index("[USER_FLAG_VALUES]")
    assert _rows(c, "USER_FLAG_VALUES") == [["LINK", "C1", "INSPECTED", "YES"]]


def test_removing_a_flag_and_changing_its_type(model):
    c, inp = model
    note = {"name": "NOTE", "type": "STRING", "description": ""}
    _post(c, define=[INSPECTED, note], values=[_on("link", "C1", "INSPECTED", "YES"), _on("link", "C1", "NOTE", "two words; here")])
    assert ["LINK", "C1", "NOTE", "two words; here"] in _rows(c, "USER_FLAG_VALUES")
    _post(c, 400, define=[{**note, "type": "REAL"}])
    _post(c, remove=["INSPECTED"])
    assert _rows(c, "USER_FLAGS") == [["NOTE", "STRING"]]
    assert _rows(c, "USER_FLAG_VALUES") == [["LINK", "C1", "NOTE", "two words; here"]]


def test_flags_follow_split_merge_and_delete(model):
    c, _ = model
    a = c.get("/api/model/objects/link/C1").json()["attributes"]
    _post(c, define=[INSPECTED], values=[_on("link", "C1", "INSPECTED", "YES"), _on("node", a["from_node"], "INSPECTED", "NO")])
    s = c.post("/api/model/tools/split", json={"link": "C1", "fraction": 0.5}, headers=H).json()
    rows = _rows(c, "USER_FLAG_VALUES")
    assert [r for r in rows if r[0] == "LINK"] == [["LINK", lid, "INSPECTED", "YES"] for lid in s["links"]]
    # Merging the new node back drops the first half, and its flags with it.
    m = c.post("/api/model/tools/merge", json={"keep": s["node"], "remove": a["from_node"]}, headers=H)
    assert m.status_code == 200, m.text
    assert _rows(c, "USER_FLAG_VALUES") == [["LINK", s["links"][1], "INSPECTED", "YES"]]
    assert c.delete(f"/api/model/objects/link/{s['links'][1]}", headers=H).status_code == 200
    assert _rows(c, "USER_FLAG_VALUES") == []


def test_scenarios_keep_every_flag_on_an_object():
    text = "[USER_FLAGS]\nA BOOLEAN\nB BOOLEAN\n\n[USER_FLAG_VALUES]\nNODE J1 A YES\nNODE J1 B NO\n"
    assert list(parse_inp(text)["USER_FLAG_VALUES"][2]) == ["NODE J1 A", "NODE J1 B"]
    assert render_inp(parse_inp(text)) == text


def test_model_check(model):
    c, inp = model
    inp.write_text(inp.read_text() + "\n[USER_FLAGS]\nN INTEGER\n\n[USER_FLAG_VALUES]\nLINK C1 N lots\nNODE GONE N 1\nPIPE C1 N 1\n")
    msgs = " ".join(i["message"] for i in c.get("/api/model/check").json()["issues"])
    assert "isn’t INTEGER" in msgs and "GONE, which doesn’t exist" in msgs and "“PIPE”" in msgs


def test_epa_runs_without_the_flags_and_openswmm_reads_them(model, tmp_path: Path):
    from swmm.toolkit import solver

    c, inp = model
    _post(c, define=[INSPECTED], values=[_on("link", "C1", "INSPECTED", "YES")])
    body, report = sanitize_for_pyswmm(inp.read_text())
    assert {"USER_FLAGS", "USER_FLAG_VALUES"} <= set(report.removed_sections)
    assert "USER_FLAG" not in body
    run = tmp_path / "epa.inp"
    run.write_text(body)
    solver.swmm_run(str(run), str(run.with_suffix(".rpt")), str(run.with_suffix(".out")))

    engine = pytest.importorskip("openswmm.engine")
    s = engine.Solver(str(inp), str(tmp_path / "o.rpt"), str(tmp_path / "o.out"))
    s.open()
    try:
        assert [d.name for d in s.userflags.definitions()] == ["INSPECTED"]
        assert s.userflags.get_value("LINK", "C1", "INSPECTED") in ("YES", "TRUE", "1", "true", True, 1)
    finally:
        s.close()
