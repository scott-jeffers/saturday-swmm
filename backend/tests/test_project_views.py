from __future__ import annotations

import json
from pathlib import Path

from app.services.project_service import ProjectService


def _project(folder: Path) -> ProjectService:
    (folder / "demo.inp").write_text("[TITLE]\nDemo\n\n[OPTIONS]\nFLOW_UNITS CFS\n\n[JUNCTIONS]\nJ1  0  0\n", encoding="utf-8")
    svc = ProjectService()
    svc.open_project(str(folder))
    return svc


def test_views_start_empty(tmp_path: Path) -> None:
    assert _project(tmp_path).get_views() == {"graphs": None, "profiles": None}


def test_views_saved_in_settings_and_reopened(tmp_path: Path) -> None:
    svc = _project(tmp_path)
    g = [{"id": "g1", "name": "Outfall", "series": ["node:O1"], "runs": None, "baseline": None}]
    assert svc.set_views({"graphs": g})["graphs"] == g
    settings = json.loads((tmp_path / ".saturday-swmm.json").read_text(encoding="utf-8"))
    assert settings["saved_graphs"] == g
    assert "saved_profiles" not in settings
    p = [{"name": "J1 → O1", "start": "J1", "end": "O1", "via": []}]
    svc.set_views({"profiles": p})
    again = ProjectService()
    again.open_project(str(tmp_path))
    assert again.get_views() == {"graphs": g, "profiles": p}
    # Other settings stay as they were.
    assert "crs" in json.loads((tmp_path / ".saturday-swmm.json").read_text(encoding="utf-8"))


def test_views_api(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services.project_service import project_service

    (tmp_path / "demo.inp").write_text("[TITLE]\nDemo\n\n[JUNCTIONS]\nJ1  0  0\n", encoding="utf-8")
    project_service.open_project(str(tmp_path))
    c = TestClient(app)
    h = {"X-Saturday-SWMM": "1"}
    assert c.get("/api/projects/views").json() == {"graphs": None, "profiles": None}
    r = c.put("/api/projects/views", json={"graphs": [{"id": "g1", "name": "A", "series": []}]}, headers=h)
    assert r.status_code == 200
    assert r.json()["graphs"][0]["id"] == "g1"
    assert r.json()["profiles"] is None
