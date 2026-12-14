"""US site data: live 3DEP / NLCD downloads (skipped offline) and SSURGO → infiltration from a fixture."""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

SAMPLE = Path(__file__).resolve().parents[2] / "examples" / "sample.inp"
H = {"X-Saturday-SWMM": "1"}
LIVE = os.environ.get("SATURDAY_LIVE_TESTS") == "1"


def _open(tmp_path: Path):
    from app.main import app

    proj = tmp_path / "p"
    proj.mkdir()
    shutil.copy(SAMPLE, proj / "model.inp")
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    assert c.post("/api/projects/open", json={"path": str(proj)}, headers=H).status_code == 200
    assert c.put("/api/projects/crs", json={"crs": "EPSG:2272"}, headers=H).status_code == 200
    return c, proj


def test_hsg_and_params():
    from app.services.site_data_service import hsg_letter, infiltration_params, parse_sda

    assert hsg_letter("B/D") == "D" and hsg_letter("a") == "A" and hsg_letter(None) is None
    p = infiltration_params("B", 1.0, "GREEN_AMPT", us=False)
    assert p["suction"] == pytest.approx(3.5 * 25.4) and p["ksat"] == pytest.approx(25.4)
    assert infiltration_params("C", None, "CURVE_NUMBER", us=True)["cn"] == 74
    assert parse_sda({"Table": [["mukey", "hsg"], ["1", "A"]]}) == [{"mukey": "1", "hsg": "A"}]


def test_soils_to_infiltration(tmp_path: Path):
    from pyproj import Transformer

    c, proj = _open(tmp_path)
    # One soil (group C) over the west half of the model, group A over the east half.
    t = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True)
    ring = lambda x0, x1: [list(t.transform(x, y)) for x, y in ((x0, 236000), (x1, 236000), (x1, 238000), (x0, 238000), (x0, 236000))]
    feats = [
        {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring(2689000, 2690800)]}, "properties": {"mukey": "1", "hsg": "C", "ksat_um_s": 2.0}},
        {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring(2690800, 2693000)]}, "properties": {"mukey": "2", "hsg": "A", "ksat_um_s": None}},
    ]
    (proj / "site-data").mkdir()
    (proj / "site-data" / "ssurgo_soils.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    s = c.get("/api/site-data/soils").json()
    assert s["method"] == "HORTON"
    by = {r["id"]: r for r in s["subcatchments"]}
    assert by["S1"]["hsg"] == "C" and by["S1"]["covered_pct"] > 99
    r = c.post("/api/site-data/soils/apply", json={}, headers=H)
    assert r.status_code == 200, r.text
    infil = c.get("/api/model/sections/INFILTRATION").json()["rows"]
    s1 = next(x for x in infil if x["values"][0] == "S1")
    assert float(s1["values"][1]) == pytest.approx(3.0)  # Horton max rate, group C, in/hr
    assert c.get("/api/edits").json()["undo"][0].startswith("Set infiltration from SSURGO")


@pytest.mark.skipif(not LIVE, reason="set SATURDAY_LIVE_TESTS=1 to call USGS and MRLC")
def test_live_dem_and_impervious(tmp_path: Path):
    c, proj = _open(tmp_path)
    r = c.post("/api/site-data/dem", json={"resolution_m": 10}, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["vertical_unit"] == "ft" and (proj / r.json()["file"]).is_file()
    r = c.post("/api/site-data/impervious", headers=H)
    assert r.status_code == 200, r.text
    rows = r.json()["subcatchments"]
    assert rows and all(0 <= x["nlcd"] <= 100 for x in rows)
    r = c.post("/api/site-data/impervious/apply", json={"ids": [rows[0]["id"]]}, headers=H)
    assert r.status_code == 200 and r.json()["changed"] == [rows[0]["id"]]


def test_nlcd_mean_counts_zero_percent_cells(tmp_path: Path):
    """MRLC declares 0 as nodata, but 0 % impervious is real and must be averaged in."""
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin
    from shapely.geometry import box

    from app.services.site_data_service import nlcd_mean

    a = np.zeros((10, 10), dtype="uint8")
    a[:, :5] = 80  # half the area 80 %, half 0 %
    p = tmp_path / "nlcd.tif"
    with rasterio.open(p, "w", driver="GTiff", width=10, height=10, count=1, dtype="uint8", crs="EPSG:5070", transform=from_origin(0, 300, 30, 30), nodata=0) as dst:
        dst.write(a, 1)
    with rasterio.open(p) as src:
        mean, cells = nlcd_mean(src, box(0, 0, 300, 300))
        assert cells == 100 and abs(mean - 40.0) < 1e-6
        # a sliver smaller than a cell still gets a value
        assert nlcd_mean(src, box(10, 10, 20, 20)) is not None


def test_site_values_write_precomputed_values(tmp_path: Path):
    """Saturday-SWMM Online works the values out in the page and only asks the editor to write them."""
    c, _proj = _open(tmp_path)
    r = c.post("/api/model/site-values", json={"section": "SUBCATCHMENTS", "values": {"S1": {"4": "42.5"}}, "label": "Set % impervious from NLCD for 1 subcatchments"}, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["changed"] == ["S1"]
    rows = c.get("/api/model/sections/SUBCATCHMENTS").json()["rows"]
    assert next(x for x in rows if x["values"][0] == "S1")["values"][4] == "42.5"
    assert c.get("/api/edits").json()["undo"][0].startswith("Set % impervious from NLCD")
    r = c.post("/api/model/site-values", json={"section": "INFILTRATION", "values": {"S1": {"1": "3", "2": "0.1", "3": "4", "4": "7", "5": "0"}}, "width": 6}, headers=H)
    assert r.status_code == 200, r.text
    bad = c.post("/api/model/site-values", json={"section": "CONDUITS", "values": {"C1": {"1": "x"}}}, headers=H)
    assert bad.status_code == 422
    bad = c.post("/api/model/site-values", json={"section": "SUBCATCHMENTS", "values": {"S1": {"4": "1 ; x"}}}, headers=H)
    assert bad.status_code == 422
