"""Storage-node LIDs layer by layer: recorded during a run, served per node."""

import json
import os
import shutil
from pathlib import Path

import pytest

from app.services import lid_node_record

EX = Path(__file__).resolve().parents[2] / "examples" / "Storage_LID"


def test_record_samples_each_report_step(tmp_path):
    pytest.importorskip("openswmm.engine")
    from openswmm.engine import Solver

    inp = tmp_path / "m.inp"
    shutil.copy(EX / "Storage_LID.inp", inp)
    out = inp.with_suffix(".out")
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(out)) as s:
        rec = lid_node_record.LidNodeRecorder(s)
        assert rec.active and list(rec.nodes) == ["BIO1"]
        while True:
            e = s.step()
            if not e or e.total_seconds() <= 0:
                break
            rec.sample()
    p = rec.write(out)
    assert p == tmp_path / "m.lidnodes.json"
    doc = json.loads(p.read_text())
    assert doc["units"] == "ft" and doc["step_sec"] > 0
    node = doc["nodes"]["BIO1"]
    assert [l["kind"] for l in node["layers"]] == ["SURFACE", "MEDIA", "AGGREGATE"]
    # One row per report step, one value per cell, cells top first.
    assert len(node["moisture"]) == doc["count"] > 10
    assert all(len(r) == len(node["cells"]) for r in node["moisture"])
    assert node["cells"][0]["layer"] == 1 and node["cells"][-1]["layer"] == 3
    assert node["cells"][0]["top"] > node["cells"][-1]["bottom"]
    # The cell gets wet in the storm.
    assert max(max(r[1:]) for r in node["moisture"]) > min(node["moisture"][0][1:])


def test_read_one_node_list_and_stale(tmp_path):
    out = tmp_path / "m.out"
    out.write_bytes(b"x")
    assert lid_node_record.read(out)["available"] is False
    rec = {"control": "C", "layers": [], "cells": [{"layer": 1, "bottom": 0, "top": 1}], "moisture": [[0.1], [0.2]]}
    side = tmp_path / "m.lidnodes.json"
    side.write_text(json.dumps({"version": 1, "units": "ft", "start": "2025-06-01T00:00:00", "step_sec": 300, "count": 2, "nodes": {"B": rec, "A": rec}}))
    r = lid_node_record.read(out)
    assert r["available"] and r["nodes"] == ["A", "B"] and "moisture" not in r
    r = lid_node_record.read(out, "B")
    assert r["moisture"] == [[0.1], [0.2]] and r["control"] == "C" and r["step_sec"] == 300
    assert lid_node_record.read(out, "Z")["available"] is False
    # Results newer than the record (an EPA run since): not shown.
    t = side.stat().st_mtime
    os.utime(out, (t + 60, t + 60))
    assert lid_node_record.read(out, "B") == {"available": False, "nodes": [], "stale": True}


def test_model_without_lid_nodes_writes_nothing(tmp_path):
    pytest.importorskip("openswmm.engine")
    from openswmm.engine import Solver

    src = Path(__file__).resolve().parents[2] / "examples" / "sample.inp"
    inp = tmp_path / "s.inp"
    shutil.copy(src, inp)
    out = inp.with_suffix(".out")
    stale = lid_node_record.path_for(out)
    stale.write_text("{}")
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(out)) as s:
        rec = lid_node_record.LidNodeRecorder(s)
        assert not rec.active
    assert rec.write(out) is None and not stale.exists()


def test_app_run_records_layers_and_archives_them(tmp_path):
    """A run from the app writes the record; the API serves it for the run and its archived copy."""
    import re
    import time

    pytest.importorskip("openswmm.engine")
    from fastapi.testclient import TestClient

    from app.main import app

    H = {"X-Saturday-SWMM": "1"}
    proj = tmp_path / "p"
    proj.mkdir()
    text = (EX / "Storage_LID.inp").read_text()
    text = re.sub(r"^END_DATE\s+\S+", "END_DATE 06/01/2024", text, flags=re.M)
    text = re.sub(r"^END_TIME\s+\S+", "END_TIME 14:00:00", text, flags=re.M)
    (proj / "p.inp").write_text(text)
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    assert c.post("/api/projects/open", json={"path": str(proj)}, headers=H).status_code == 200
    assert c.post("/api/runs", json={"simulation_engine": "openswmm"}, headers=H).status_code == 200
    for _ in range(600):
        st = c.get("/api/runs/current").json()
        if st["status"] != "running":
            break
        time.sleep(0.05)
    assert st["status"] == "completed", st
    c.get("/api/runs/current")  # the poll after completion archives the run
    assert (proj / "p.lidnodes.json").is_file()
    r = c.get("/api/runs/archive/current/lid-node-layers").json()
    assert r["available"] and r["nodes"] == ["BIO1"]
    r = c.get("/api/runs/archive/current/lid-node-layers", params={"node": "BIO1"}).json()
    assert r["control"] == "Bioretention" and len(r["moisture"]) == r["count"]
    runs = c.get("/api/runs/archive").json()["runs"]
    assert runs
    a = c.get(f"/api/runs/archive/{runs[0]['id']}/lid-node-layers", params={"node": "BIO1"}).json()
    assert a["available"] and a["moisture"] == r["moisture"]
