from __future__ import annotations

import json
import zipfile
from pathlib import Path

import pytest
from fastapi import HTTPException

from app.services.gis_service import gis_service
from app.services.project_service import project_service

POLY = {
    "type": "FeatureCollection",
    "features": [
        {
            "type": "Feature",
            "properties": {"name": "Parcel A", "area": 12},
            "geometry": {"type": "Polygon", "coordinates": [[[-75.19, 39.95], [-75.18, 39.95], [-75.18, 39.96], [-75.19, 39.95]]]},
        },
        {"type": "Feature", "properties": {"name": "Inlet", "kind": "B"}, "geometry": {"type": "Point", "coordinates": [-75.185, 39.955]}},
    ],
}


@pytest.fixture()
def project(tmp_path: Path) -> Path:
    (tmp_path / "demo.inp").write_text("[OPTIONS]\nFLOW_UNITS CFS\n\n[JUNCTIONS]\nJ1 0 0\n\n[COORDINATES]\nJ1 2690000 235000\n", encoding="utf-8")
    project_service.open_project(str(tmp_path))
    project_service.set_crs("EPSG:2272")
    return tmp_path


def test_geojson_and_zip_import(project: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    src = tmp_path_factory.mktemp("src")
    gj = src / "parcels.geojson"
    gj.write_text(json.dumps(POLY), encoding="utf-8")
    layer = gis_service.ingest_vector(str(gj))
    assert layer["type"] == "vector" and layer["feature_count"] == 2
    assert layer["fields"] == ["name", "area", "kind"]
    assert set(layer["geometry_types"]) == {"Polygon", "Point"}
    assert layer["bounds"]["west"] == pytest.approx(-75.19, abs=1e-3)

    z = src / "bundle.zip"
    with zipfile.ZipFile(z, "w") as zf:
        zf.write(gj, "inner/parcels.geojson")
    assert gis_service.ingest_vector(str(z), name="Zipped")["name"] == "Zipped"

    bad = src / "notes.txt"
    bad.write_text("x")
    with pytest.raises(HTTPException):
        gis_service.ingest_vector(str(bad))


def test_style_patch_web_and_geojson_layers(project: Path) -> None:
    a = gis_service.add_geojson_layer("Inlets", POLY, source="https://example.com/FeatureServer/0")
    styled = gis_service.patch_layer(a["id"], {"style": {"color": "#ff0000", "label_field": "name"}})
    assert styled["style"] == {"color": "#ff0000", "label_field": "name"}
    cleared = gis_service.patch_layer(a["id"], {"style": {"label_field": ""}})
    assert cleared["style"] == {"color": "#ff0000"}
    grad = {"attr": "area", "palette": "Viridis", "mode": "classes", "classes": 3, "method": "jenks", "scale": {"mode": "classes", "edges": [0, 1, 2, 3], "colors": ["#000000", "#555555", "#ffffff"]}}
    graded = gis_service.patch_layer(a["id"], {"style": {"graduated": grad}})
    assert graded["style"]["graduated"]["attr"] == "area"
    ungraded = gis_service.patch_layer(a["id"], {"style": {"graduated": {}}})
    assert "graduated" not in ungraded["style"]

    w = gis_service.add_web_layer("Imagery", {"kind": "xyz", "url": "https://tiles.example.com/{z}/{x}/{y}.png"})
    assert w["type"] == "tiles" and w["web"]["kind"] == "xyz" and w["preview_url"] is None
    assert w["z_order"] > a["z_order"]
    with pytest.raises(HTTPException):
        gis_service.add_web_layer("Bad", {"kind": "xyz", "url": "file:///etc/passwd"})

    ids = [L["id"] for L in gis_service.list_layers()["layers"]]
    assert a["id"] in ids and w["id"] in ids
    gis_service.delete_layer(w["id"])
    assert w["id"] not in [L["id"] for L in gis_service.list_layers()["layers"]]


def test_cad_and_gpx_import(project: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    """DXF drawings take the project's coordinate system; GPX is lon/lat."""
    pyogrio = pytest.importorskip("pyogrio")
    shapely = pytest.importorskip("shapely.geometry")
    import geopandas as gpd  # noqa: PLC0415

    src = tmp_path_factory.mktemp("cad")
    dxf = src / "survey.dxf"
    gpd.GeoDataFrame({"Layer": ["CURB"]}, geometry=[shapely.LineString([(2690000, 235000), (2690100, 235050)])]).to_file(dxf, driver="DXF")
    layer = gis_service.ingest_vector(str(dxf))
    assert layer["feature_count"] == 1
    assert layer["bounds"]["west"] == pytest.approx(-75.2, abs=0.3)  # Philadelphia, via EPSG:2272

    gpx = src / "walk.gpx"
    gpd.GeoDataFrame({"name": ["Inlet"]}, geometry=[shapely.Point(-75.185, 39.955)], crs="EPSG:4326").to_file(gpx, driver="GPX")
    trk = src / "trk.gpx"
    trk.write_text(
        '<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1">'
        '<wpt lat="39.955" lon="-75.185"><name>Inlet</name></wpt>'
        '<trk><name>Walk</name><trkseg><trkpt lat="39.95" lon="-75.19"/><trkpt lat="39.96" lon="-75.18"/></trkseg></trk></gpx>',
        encoding="utf-8",
    )
    assert gis_service.ingest_vector(str(gpx))["feature_count"] >= 1
    both = gis_service.ingest_vector(str(trk))
    assert both["feature_count"] == 2 and set(both["geometry_types"]) == {"LineString", "Point"}
    assert pyogrio  # imported for the skip


def _shapefile(folder: Path, stem: str, geoms: list, crs: str | None) -> list[Path]:
    import geopandas as gpd  # noqa: PLC0415

    folder.mkdir(parents=True, exist_ok=True)
    gpd.GeoDataFrame({"name": [f"{stem}{i}" for i in range(len(geoms))]}, geometry=geoms, crs=crs).to_file(folder / f"{stem}.shp")
    return sorted(folder.glob(f"{stem}.*"))


def test_archives_any_case_and_several_shapefiles(project: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    """Zips from Windows tools use .SHP/.DBF; a zip can hold several shapefiles, each its own layer."""
    shapely = pytest.importorskip("shapely.geometry")
    src = tmp_path_factory.mktemp("zips")
    parts = _shapefile(src / "a", "inlets", [shapely.Point(2690000, 235000)], "EPSG:2272")
    upper = src / "upper.zip"
    with zipfile.ZipFile(upper, "w") as zf:
        for p in parts:
            zf.write(p, p.stem + p.suffix.upper())
    layer = gis_service.ingest_vector(str(upper))
    assert layer["feature_count"] == 1 and layer["source_crs"] == "EPSG:2272"

    more = _shapefile(src / "b", "pipes", [shapely.LineString([(2690000, 235000), (2690100, 235050)])], "EPSG:2272")
    two = src / "two.zip"
    with zipfile.ZipFile(two, "w") as zf:
        for p in parts + more:
            zf.write(p, f"GIS/{p.name}")
    before = len(gis_service.list_layers()["layers"])
    first = gis_service.ingest_vector(str(two), name="two")
    names = [L["name"] for L in gis_service.list_layers()["layers"]]
    assert len(names) == before + 2 and {"inlets", "pipes"} <= set(names)
    assert "Also added" in (first["warning"] or "")


def test_projected_geojson_without_crs_reads_as_project(project: Path, tmp_path: Path) -> None:
    """State Plane GeoJSON without a "crs" member used to land nowhere (bounds of NaN)."""
    gj = tmp_path / "sp.geojson"
    gj.write_text(json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {}, "geometry": {"type": "Point", "coordinates": [2690000, 235000]}}]}))
    layer = gis_service.ingest_vector(str(gj))
    assert layer["source_crs"] == "EPSG:2272"
    assert layer["bounds"]["west"] == pytest.approx(-75.2, abs=0.3)
    assert "No coordinate system" in layer["warning"]


def test_dxf_with_fit_point_spline_still_reads(project: Path, tmp_path: Path) -> None:
    """GDAL gives up on a whole drawing at a fit-point SPLINE: read it without the spline."""
    ents = [
        "0", "LINE", "8", "C-STRM-PIPE", "10", "2690000", "20", "235000", "30", "0", "11", "2690100", "21", "235050", "31", "0",
        "0", "SPLINE", "8", "C-STRM-PIPE", "70", "8", "71", "3", "72", "0", "73", "0", "74", "3",
        "11", "2690000", "21", "235000", "31", "0", "11", "2690050", "21", "235080", "31", "0", "11", "2690120", "21", "235020", "31", "0",
    ]
    text = "\n".join(["0", "SECTION", "2", "HEADER", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", *ents, "0", "ENDSEC", "0", "EOF"]) + "\n"
    dxf = tmp_path / "plan.dxf"
    dxf.write_text(text)
    try:
        layer = gis_service.ingest_vector(str(dxf))
    except HTTPException as exc:  # pragma: no cover - only if this GDAL reads neither
        pytest.fail(f"DXF not read: {exc.detail}")
    assert layer["feature_count"] >= 1


@pytest.mark.parametrize(
    ("name", "content", "says"),
    [
        ("cut.geojson", '{"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"Po', "valid GeoJSON"),
        ("table.geojson", "id,x,y\n1,2,3\n", "valid GeoJSON"),
        ("page.kml", "<html><body>404</body></html>", "KML"),
        ("empty.kml", "", "KML"),
        ("broken.zip", "PK\x03\x04garbage", "zip"),
        ("alone.shp", "\x00" * 100, ".shx and .dbf"),
    ],
)
def test_broken_files_get_a_reason_and_leave_nothing_behind(project: Path, tmp_path: Path, name: str, content: str, says: str) -> None:
    f = tmp_path / name
    f.write_text(content, encoding="latin-1")
    with pytest.raises(HTTPException) as err:
        gis_service.ingest_vector(str(f))
    assert err.value.status_code == 400 and says in str(err.value.detail)
    assert "vec_" not in str(err.value.detail)  # no internal file names
    source = project / "gis" / "source"
    assert not any(source.iterdir())
