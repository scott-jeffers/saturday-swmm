from __future__ import annotations

import json
from pathlib import Path

from app.services.project_service import ProjectService


def test_graphs_saved_in_project_folder(tmp_path: Path) -> None:
    (tmp_path / "m.inp").write_text("[TITLE]\nx\n\n[OPTIONS]\nFLOW_UNITS CFS\n", encoding="utf-8")
    svc = ProjectService()
    svc.open_project(str(tmp_path))
    assert svc.get_graphs() == []
    assert svc.set_graphs([]) == []
    assert not (tmp_path / "graphs.json").exists()
    g = {"id": "g1", "name": "Outfall", "series": ["node:OF1|total_inflow"], "runs": None, "baseline": None}
    assert svc.set_graphs([g, "junk"]) == [g]
    assert json.loads((tmp_path / "graphs.json").read_text(encoding="utf-8"))["graphs"] == [g]
    again = ProjectService()
    again.open_project(str(tmp_path))
    assert again.get_graphs() == [g]
