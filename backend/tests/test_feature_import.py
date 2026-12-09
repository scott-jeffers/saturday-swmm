"""GIS features become model elements in one edit: points, lines (snapped), polygons."""

from __future__ import annotations

import shutil
from pathlib import Path

from fastapi.testclient import TestClient

SAMPLE = Path(__file__).resolve().parents[2] / "examples" / "sample.inp"
H = {"X-Saturday-SWMM": "1"}


def _open(tmp_path: Path):
    from app.main import app

    proj = tmp_path / "p"
    proj.mkdir()
    shutil.copy(SAMPLE, proj / "model.inp")
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    assert c.post("/api/projects/open", json={"path": str(proj)}, headers=H).status_code == 200
    return c, proj / "model.inp"


def _obj(c, kind, oid):
    r = c.get(f"/api/model/objects/{kind}/{oid}")
    assert r.status_code == 200, r.text
    return r.json()["attributes"]


def test_points_lines_and_polygons(tmp_path: Path):
    c, inp = _open(tmp_path)
    before = inp.read_text()

    # Points → junctions, with rim → max depth, and a duplicate skipped.
    r = c.post("/api/model/import-features", headers=H, json={
        "kind": "junction", "layer": "manholes",
        "items": [
            {"id": "MH-A", "x": 2690800.0, "y": 236900.0, "elevation": 105.0, "rim": 113.0},
            {"id": "J1", "x": 0, "y": 0},
            {"x": 2690900.0, "y": 237000.0},
        ],
    })
    assert r.status_code == 200, r.text
    res = r.json()
    assert res["added"] == 2 and res["skipped_count"] == 1 and res["skipped"][0]["id"] == "J1"
    a = _obj(c, "node", "MH-A")
    assert a["elevation"] == 105.0 and a["max_depth"] == 8.0

    # A line from J2 (within the snap) to MH-A, drawn uphill: turned round, offsets from inverts.
    r = c.post("/api/model/import-features", headers=H, json={
        "kind": "conduit", "snap": 10,
        "items": [
            {"id": "P1", "points": [[2690802, 236901], [2690600, 236950], [2690401, 236899]], "in_invert": 105.5, "out_invert": 110.0, "diameter": 1.5},
            {"id": "P2", "points": [[2691500, 237500], [2691600, 237600]]},
            {"id": "P3", "points": [[2693000, 239000], [2693100, 239100]]},
        ],
        "create_nodes": False,
    })
    res = r.json()
    assert res["added"] == 1, res
    assert {s["id"] for s in res["skipped"]} == {"P2", "P3"}
    p1 = _obj(c, "link", "P1")
    assert (p1["from_node"], p1["to_node"]) == ("J2", "MH-A")
    assert p1["in_offset"] == 0.5 and p1["out_offset"] == 0.5
    assert 1300 < p1["length"] < 1400  # metre map, feet model

    # With create_nodes, the unmatched ends become junctions.
    r = c.post("/api/model/import-features", headers=H, json={
        "kind": "conduit", "snap": 5, "items": [{"id": "P2", "points": [[2691500, 237500], [2691600, 237600]], "in_invert": 99, "out_invert": 98}],
    })
    assert r.json()["added"] == 1 and r.json()["nodes_made"] == 2

    # A polygon drains to the node nearest its middle.
    r = c.post("/api/model/import-features", headers=H, json={
        "kind": "subcatchment",
        "items": [{"id": "LOT1", "polygon": [[2690780, 236880], [2690820, 236880], [2690820, 236920], [2690780, 236920]], "pct_imperv": 60}],
    })
    assert r.json()["added"] == 1
    s = _obj(c, "subcatchment", "LOT1")
    assert s["outlet"] == "MH-A" and s["pct_imperv"] == 60.0 and s["raingage"] == "RG1"

    # Each import is one undo step.
    for _ in range(4):
        assert c.post("/api/edits/undo", headers=H).status_code == 200
    assert inp.read_text() == before
