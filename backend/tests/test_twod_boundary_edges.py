"""2D boundary edges use OpenSWMM's local edge numbering.

OpenSWMM numbers a triangle's edges by the vertex opposite them: edge k joins the
two vertices other than vertex k. A [2D_BOUNDARY_CONDITIONS] row on any other
edge lands on the wrong side of the triangle, usually an interior one, and the
engine ignores it.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.services.twod_mesh_service import TwoDMeshService

# A 2 x 2 grid of cells, eight triangles, with both diagonal directions and
# every vertex order the builders use, so each local edge index is on the
# boundary somewhere.
MESH_INP = """\
[TITLE]
;; boundary edge numbering

[OPTIONS]
FLOW_UNITS           CMS
START_DATE           01/01/2020
START_TIME           00:00:00
END_DATE             01/01/2020
END_TIME             00:05:00
REPORT_STEP          00:05:00
ROUTING_STEP         5

[JUNCTIONS]
J1               0      2      0      0      0

[OUTFALLS]
O1               -1     FREE

[CONDUITS]
C1               J1     O1     10     0.01   0      0      0      0

[XSECTIONS]
C1               CIRCULAR   1   0   0   0   1

[COORDINATES]
J1               0.0      0.0
O1               10.0     0.0

[2D_OPTIONS]
REPORT_2D                 NO
DRY_DEPTH                 0.001

[2D_VERTICES]
;;  X     Y     Z
0  0  1.0
1  0  1.0
2  0  1.0
0  1  1.0
1  1  1.0
2  1  1.0
0  2  1.0
1  2  1.0
2  2  1.0

[2D_TRIANGLES]
;; V1 V2 V3 MANNINGS_N
0  1  4  0.03
0  4  3  0.03
1  2  5  0.03
1  5  4  0.03
3  4  6  0.03
4  7  6  0.03
5  8  4  0.03
8  7  4  0.03
"""


def _load(inp: Path) -> tuple[TwoDMeshService, object]:
    svc = TwoDMeshService()
    return svc, svc.load(inp)


def test_edge_k_is_opposite_vertex_k(tmp_path: Path):
    inp = tmp_path / "m.inp"
    inp.write_text(MESH_INP, encoding="utf-8")
    svc, mesh = _load(inp)
    edges = svc.open_boundary_edges(mesh)
    # 2 x 2 cells: 8 exterior edges.
    assert len(edges) == 8
    for ti, k, va, vb in edges:
        tri = mesh.triangles[ti][:3]
        assert {va, vb} == {tri[(k + 1) % 3], tri[(k + 2) % 3]}
        assert tri[k] not in (va, vb)
    # Triangle 0 is (0, 1, 4): its south side 0-1 is opposite vertex 4, edge 2.
    assert (0, 2) in {(ti, k) for ti, k, _, _ in edges}


def test_open_edges_match_the_engine(tmp_path: Path):
    pytest.importorskip("openswmm.engine")
    from openswmm.engine import Solver

    inp = tmp_path / "m.inp"
    inp.write_text(MESH_INP, encoding="utf-8")
    svc, mesh = _load(inp)
    ours = {(ti, k) for ti, k, _va, _vb in svc.open_boundary_edges(mesh)}

    with Solver(str(inp), str(tmp_path / "m.rpt"), str(tmp_path / "m.out")) as s:
        sf = s.surface2d
        assert sf.n_triangles == len(mesh.triangles)
        engine = {
            (ti, k)
            for ti in range(sf.n_triangles)
            for k, nb in enumerate(sf.get_cell_neighbours(ti))
            if nb < 0
        }
        assert all(sf.edge_is_exterior(ti, k) for ti, k in ours)

    assert ours == engine


def _with_rows(rows: list[tuple[int, int]]) -> str:
    body = "".join(f"{ti:6d}{k:6d}  NORMAL_FLOW   0.01\n" for ti, k in rows)
    return MESH_INP + "\n[2D_BOUNDARY_CONDITIONS]\n;;Triangle  Edge  Type  Param1\n" + body


def test_correct_rows_are_not_flagged(tmp_path: Path):
    inp = tmp_path / "m.inp"
    inp.write_text(MESH_INP, encoding="utf-8")
    svc = TwoDMeshService()
    rows = [(ti, k) for ti, k, _a, _b in svc.open_boundary_edges(svc.load(inp))]
    inp.write_text(_with_rows(rows), encoding="utf-8")
    svc.invalidate()
    mesh = svc.load(inp)
    assert mesh.legacy_edge_numbering is False
    assert set(mesh.boundary_conditions) == set(rows)


def test_old_numbering_is_read_and_renumbered(tmp_path: Path):
    from app.services.inp_model_service import inp_model_service

    inp = tmp_path / "m.inp"
    inp.write_text(MESH_INP, encoding="utf-8")
    svc = TwoDMeshService()
    right = sorted((ti, k) for ti, k, _a, _b in svc.open_boundary_edges(svc.load(inp)))
    # The old editor numbered sides 0 = v1-v2, 1 = v2-v3, 2 = v3-v1: the side the
    # engine calls k was saved as (k + 1) % 3.
    old = [(ti, (k + 1) % 3) for ti, k in right]
    inp.write_text(_with_rows(old), encoding="utf-8")
    inp_model_service.invalidate()
    svc.invalidate()

    mesh = svc.load(inp)
    assert mesh.legacy_edge_numbering is True
    # Read as the sides they were drawn on.
    assert sorted(mesh.boundary_conditions) == right
    assert svc.info(inp)["legacy_edge_numbering"] is True

    res = svc.renumber_legacy_boundary_edges(inp)
    assert res["rows"] == len(right) and res["files"][0]["path"] == str(inp)
    text = inp.read_text(encoding="utf-8")
    assert text == _with_rows(right)
    mesh = svc.load(inp)
    assert mesh.legacy_edge_numbering is False
    assert sorted(mesh.boundary_conditions) == right
    # Running it again changes nothing.
    assert svc.renumber_legacy_boundary_edges(inp) == {"files": [], "rows": 0}
