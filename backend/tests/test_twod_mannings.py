"""Writing per-cell Manning's n back to the mesh (2D roughness from land cover)."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import HTTPException

from app.services.twod_mesh_service import TwoDMeshService
from tests.test_twod_mesh import MINI_INP


def test_write_mannings_in_the_inp(tmp_path: Path):
    inp = tmp_path / "mini.inp"
    inp.write_text(MINI_INP, encoding="utf-8")
    svc = TwoDMeshService()
    r = svc.write_mannings(inp, [0.12, 0.016])
    assert r["in_inp"] is True and r["cells"] == 2
    text = inp.read_text()
    assert "0 1 2 0.1200" in text and "1 3 2 0.0160" in text
    assert ";;  V1   V2   V3   MANNINGS_N" in text  # comments kept
    assert [t[3] for t in svc.load(inp).triangles] == [0.12, 0.016]


def test_write_mannings_in_a_mesh_file(tmp_path: Path):
    head, rest = MINI_INP.split("[2D_VERTICES]", 1)
    verts_tris, vmap = rest.split("[2D_VERTEX_NODE_MAP]", 1)
    (tmp_path / "mini.2dm").write_text("[2D_VERTICES]" + verts_tris, encoding="utf-8")
    inp = tmp_path / "mini.inp"
    inp.write_text(head + "[2D_MESH_FILE]\nFILE mini.2dm\n\n[2D_VERTEX_NODE_MAP]" + vmap, encoding="utf-8")
    svc = TwoDMeshService()
    r = svc.write_mannings(inp, [0.05, 0.06])
    assert r["in_inp"] is False
    assert "0.0500" in (tmp_path / "mini.2dm").read_text()
    with pytest.raises(HTTPException):
        svc.write_mannings(inp, [0.05])


def test_opening_a_folder_skips_the_hidden_run_copy(tmp_path: Path):
    from app.services.project_service import ProjectService

    (tmp_path / "model.inp").write_text("[TITLE]\n", encoding="utf-8")
    (tmp_path / ".model.run.inp").write_text("[TITLE]\n", encoding="utf-8")
    assert ProjectService._find_inp(tmp_path).name == "model.inp"
