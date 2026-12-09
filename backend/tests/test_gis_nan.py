from __future__ import annotations

import json
from pathlib import Path

from app.services.fs_utils import finite_json


def test_finite_json_nulls_nan_and_infinity() -> None:
    v = {"a": float("nan"), "b": [1.5, float("inf"), {"c": -float("inf")}], "d": "NaN", "e": 2}
    assert json.dumps(finite_json(v), allow_nan=False) == '{"a": null, "b": [1.5, null, {"c": null}], "d": "NaN", "e": 2}'


def test_vector_preview_with_nan_is_served_as_valid_json(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services.project_service import project_service

    (tmp_path / "demo.inp").write_text("[TITLE]\nDemo\n\n[JUNCTIONS]\nJ1  0  0\n", encoding="utf-8")
    project_service.open_project(str(tmp_path))
    preview = tmp_path / "gis" / "preview"
    preview.mkdir(parents=True)
    (tmp_path / "gis" / "layers.json").write_text(
        json.dumps({"layers": [{"id": "vec_x", "type": "vector", "preview_rel": "preview/vec_x.geojson"}]}), encoding="utf-8"
    )
    (preview / "vec_x.geojson").write_text(
        '{"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"name": NaN}, '
        '"geometry": {"type": "Point", "coordinates": [0, 0]}}]}',
        encoding="utf-8",
    )
    r = TestClient(app).get("/api/gis/preview/vec_x/vector.geojson")
    assert r.status_code == 200
    data = json.loads(r.text, parse_constant=lambda c: (_ for _ in ()).throw(ValueError(c)))
    assert data["features"][0]["properties"]["name"] is None
    assert "NaN" not in (preview / "vec_x.geojson").read_text(encoding="utf-8")
