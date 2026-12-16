"""The project manifest holds the settings; the legacy .saturday-swmm.json is read and retired."""

import json

from app.services import oswp_sidecar, project_manifest


def test_legacy_settings_are_read_and_moved(tmp_path):
    (tmp_path / ".saturday-swmm.json").write_text(json.dumps({"crs": "EPSG:2272", "map_style": {"a": 1}}))
    data = project_manifest.read(tmp_path)
    assert data["crs"] == "EPSG:2272"
    project_manifest.write(tmp_path, data)
    assert not (tmp_path / ".saturday-swmm.json").exists()
    m = json.loads((tmp_path / "saturday-swmm-project.json").read_text())
    assert m["format"] == 1 and m["crs"] == "EPSG:2272" and m["map_style"] == {"a": 1}


def test_manifest_wins_over_legacy(tmp_path):
    (tmp_path / ".saturday-swmm.json").write_text(json.dumps({"crs": "EPSG:1", "crs_proj4": "p"}))
    (tmp_path / "saturday-swmm-project.json").write_text(json.dumps({"format": 1, "crs": "EPSG:2"}))
    assert project_manifest.read(tmp_path) == {"crs": "EPSG:2", "crs_proj4": "p", "format": 1}


def test_oswp_sidecar_round_trip_keeps_other_keys(tmp_path):
    inp = tmp_path / "m.inp"
    inp.write_text("[TITLE]\n")
    assert oswp_sidecar.read_crs(inp) is None
    assert oswp_sidecar.write_crs(inp, "EPSG:2272")
    assert oswp_sidecar.read_crs(inp) == "EPSG:2272"
    # A sidecar SWMMVis wrote keeps everything else.
    data = json.loads((tmp_path / "m.oswp").read_text())
    data["basemaps"] = [{"type": "xyz", "url": "u"}]
    data["canvas"]["crsWkt"] = "OLD"
    (tmp_path / "m.oswp").write_text(json.dumps(data))
    assert oswp_sidecar.write_crs(inp, "EPSG:2264")
    data = json.loads((tmp_path / "m.oswp").read_text())
    assert data["basemaps"] == [{"type": "xyz", "url": "u"}]
    assert "crsWkt" not in data["canvas"]
    assert data["sessions"][0]["layer"] == {"crsAuthority": "EPSG", "crsCode": 2264}
    assert oswp_sidecar.read_crs(inp) == "EPSG:2264"


def test_oswp_not_written_for_non_epsg_or_unreadable(tmp_path):
    inp = tmp_path / "m.inp"
    inp.write_text("[TITLE]\n")
    assert not oswp_sidecar.write_crs(inp, "custom")
    (tmp_path / "m.oswp").write_text("not json")
    assert not oswp_sidecar.write_crs(inp, "EPSG:2272")
    assert (tmp_path / "m.oswp").read_text() == "not json"
