from __future__ import annotations

import json
from pathlib import Path

from app.services.project_service import ProjectService


def test_profiles_saved_in_project_folder(tmp_path: Path) -> None:
    (tmp_path / "m.inp").write_text("[TITLE]\nx\n\n[OPTIONS]\nFLOW_UNITS CFS\n", encoding="utf-8")
    svc = ProjectService()
    svc.open_project(str(tmp_path))
    assert svc.get_profiles() == []
    assert svc.set_profiles([]) == []
    assert not (tmp_path / "profiles.json").exists()
    p = {"name": "J1 → OF1", "start": "J1", "end": "OF1", "via": []}
    assert svc.set_profiles([p, "junk"]) == [p]
    assert json.loads((tmp_path / "profiles.json").read_text(encoding="utf-8"))["profiles"] == [p]
    again = ProjectService()
    again.open_project(str(tmp_path))
    assert again.get_profiles() == [p]
    assert again.set_profiles([]) == []
    assert json.loads((tmp_path / "profiles.json").read_text(encoding="utf-8"))["profiles"] == []
