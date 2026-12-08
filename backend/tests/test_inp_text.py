"""The INP text page: the open model's text and another scenario's, for comparing."""

from __future__ import annotations

import shutil
from pathlib import Path

from fastapi.testclient import TestClient

SAMPLE = Path(__file__).resolve().parents[2] / "examples" / "sample.inp"
H = {"X-Saturday-SWMM": "1"}


def test_scenario_inp_text(tmp_path: Path):
    from app.main import app

    proj = tmp_path / "proj"
    proj.mkdir()
    shutil.copy(SAMPLE, proj / "model.inp")
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    assert c.post("/api/projects/open", json={"path": str(proj)}, headers=H).status_code == 200
    child = next(s for s in c.post("/api/scenarios", json={"name": "Child"}, headers=H).json()["scenarios"] if s["name"] == "Child")

    text = c.get("/api/inp").json()["text"]
    assert c.put("/api/inp", json={"text": text.replace("[TITLE]", "[TITLE]\nChild edit", 1)}, headers=H).status_code == 200

    base = c.get("/api/inp/scenario/base").json()
    assert base["id"] == "base" and "Child edit" not in base["text"]
    mine = c.get(f"/api/inp/scenario/{child['id']}").json()
    assert "Child edit" in mine["text"]
    assert c.get("/api/inp/scenario/nope").status_code == 404
