"""2D mesh generation with HydroCouple MeshKit."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path

import numpy as np
import pytest
from fastapi import HTTPException

from app.services import meshkit_adapter as mk
from app.services.inp_model_service import InpModelService
from app.services.mesh_generate_service import (
    MeshGenerateService,
    breakline_corridors,
    prepare_sources,
    read_dem_raster,
    sample_raster,
)

SQUARE = [(0.0, 0.0), (200.0, 0.0), (200.0, 200.0), (0.0, 200.0)]


def _sizes(mesh) -> np.ndarray:
    v = np.asarray(mesh.vertices)
    t = np.asarray([tri[:3] for tri in mesh.triangles])
    return mk.nominal_sizes(v, t)


def _write_dem(path: Path, fn, *, x0=-10.0, y0=-10.0, cell=1.0, n=221) -> Path:
    import rasterio
    from rasterio.transform import from_origin

    xs = x0 + (np.arange(n) + 0.5) * cell
    ys = y0 + n * cell - (np.arange(n) + 0.5) * cell  # north row first, as GeoTIFFs are
    X, Y = np.meshgrid(xs, ys)
    z = fn(X, Y).astype("float32")
    with rasterio.open(
        path, "w", driver="GTiff", width=n, height=n, count=1, dtype="float32",
        crs="EPSG:32618", transform=from_origin(x0, y0 + n * cell, cell, cell), nodata=-9999,
    ) as d:
        d.write(z, 1)
    return path


def test_pinned_meshkit_version_is_installed():
    assert mk.version() == mk.TESTED_MESHKIT


def test_flat_mesh_follows_the_polygon_exactly():
    poly = [(0.0, 0.0), (100.0, 0.0), (130.0, 60.0), (40.0, 110.0), (-20.0, 50.0)]
    mesh = MeshGenerateService().build(polygon=poly, max_size=10.0, constant_z=2.5)
    from shapely.geometry import Polygon

    area = sum(
        Polygon([mesh.vertices[a][:2], mesh.vertices[b][:2], mesh.vertices[c][:2]]).area
        for a, b, c, _n in mesh.triangles
    )
    assert area == pytest.approx(Polygon(poly).area, rel=1e-9)  # no jagged clip
    assert all(v[2] == 2.5 for v in mesh.vertices)
    assert all(n == 0.03 for *_v, n in mesh.triangles)
    assert _sizes(mesh).max() <= 10.0 + 1e-6
    assert mesh.report["status"].startswith("complete")


def test_holes_are_left_out():
    hole = [(80.0, 80.0), (120.0, 80.0), (120.0, 120.0), (80.0, 120.0)]
    mesh = MeshGenerateService().build(polygon=SQUARE, holes=[hole], max_size=15.0, constant_z=0.0)
    v = np.asarray(mesh.vertices)
    t = np.asarray([tri[:3] for tri in mesh.triangles])
    c = v[t].mean(axis=1)
    assert not ((c[:, 0] > 80) & (c[:, 0] < 120) & (c[:, 1] > 80) & (c[:, 1] < 120)).any()
    assert len(mesh.triangles) > 50


def test_triangles_are_counter_clockwise():
    mesh = MeshGenerateService().build(polygon=SQUARE, max_size=20.0, constant_z=0.0)
    v = np.asarray(mesh.vertices)
    t = np.asarray([tri[:3] for tri in mesh.triangles])
    a = v[t[:, 1], :2] - v[t[:, 0], :2]
    b = v[t[:, 2], :2] - v[t[:, 0], :2]
    assert ((a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) > 0).all()


def test_fixed_points_become_vertices():
    pins = {"MH1": (50.3, 60.7), "MH2": (150.0, 140.0), "OUTSIDE": (500.0, 500.0)}
    mesh = MeshGenerateService().build(polygon=SQUARE, max_size=20.0, constant_z=0.0, fixed_points=pins)
    assert set(mesh.node_vertices) == {"MH1", "MH2"}
    for name, vid in mesh.node_vertices.items():
        assert mesh.vertices[vid][:2] == pytest.approx(pins[name])


def test_breaklines_are_followed_and_cells_are_finer_along_them():
    creek = [(10.0, 100.0), (80.0, 110.0), (190.0, 95.0)]
    mesh = MeshGenerateService().build(
        polygon=SQUARE, max_size=30.0, min_size=6.0, constant_z=0.0, breaklines=[creek]
    )
    assert mesh.breakline_count == 1
    v = np.asarray(mesh.vertices)
    t = np.asarray([tri[:3] for tri in mesh.triangles])
    # Every creek vertex inside the area is a mesh vertex …
    for x, y in creek[1:-1]:
        assert np.min(np.hypot(v[:, 0] - x, v[:, 1] - y)) < 1e-6
    # … and cells near the creek are smaller than far from it.
    from shapely.geometry import LineString, Point

    line = LineString(creek)
    c = v[t].mean(axis=1)
    d = np.array([line.distance(Point(x, y)) for x, y in c[:, :2]])
    h = _sizes(mesh)
    assert np.median(h[d < 10]) < 0.5 * np.median(h[d > 60])


def test_crossing_and_duplicate_breaklines_are_cleaned():
    lines = [
        [(20.0, 20.0), (180.0, 180.0)],
        [(20.0, 180.0), (180.0, 20.0)],  # crosses the first
        [(20.0, 20.3), (180.0, 180.3)],  # a duplicate barrel 0.3 off the first
    ]
    outer, holes, clean, pins, warnings = prepare_sources(SQUARE, lines, {}, 8.0)
    from shapely.geometry import LineString

    geoms = [LineString(c) for c in clean]
    for i in range(len(geoms)):
        for j in range(i + 1, len(geoms)):
            assert geoms[i].distance(geoms[j]) >= 0.5 * 8.0 - 1e-9
    mesh = MeshGenerateService().build(polygon=SQUARE, max_size=20.0, min_size=8.0, constant_z=0.0, breaklines=lines)
    assert _sizes(mesh).min() > 0.25 * 8.0


def test_corridors_are_short_pieces():
    rings = breakline_corridors([[(0.0, 0.0), (300.0, 300.0)]], [(-50, -50), (350, -50), (350, 350), (-50, 350)], 10.0)
    assert len(rings) > 5  # chopped, so MeshKit's bounding-box sizing stays tight


def test_dem_drives_heights_and_sizes(tmp_path: Path):
    # A flat terrace with a curved channel: cells shrink where the ground bends.
    def ground(X, Y):
        return 100.0 + 3.0 * np.exp(-((Y - 100.0 - 20 * np.sin(X / 30.0)) ** 2) / 200.0) * -1.0

    dem = _write_dem(tmp_path / "dem.tif", ground)
    r = read_dem_raster(dem, (0.0, 0.0, 200.0, 200.0))
    assert r.heights.shape[0] >= 200 and r.spacing == pytest.approx((1.0, 1.0))
    assert sample_raster(r, np.array([50.5]), np.array([10.5]))[0] == pytest.approx(ground(50.5, 10.5), abs=1e-3)

    svc = MeshGenerateService()
    flat = svc.build(polygon=SQUARE, max_size=30.0, min_size=4.0, dem_path=dem, terrain_tolerance=0.0)
    fit = svc.build(polygon=SQUARE, max_size=30.0, min_size=4.0, dem_path=dem, terrain_tolerance=0.05)
    assert fit.triangle_count > flat.triangle_count
    v = np.asarray(fit.vertices)
    assert np.allclose(v[:, 2], ground(v[:, 0], v[:, 1]), atol=0.05)


def test_dem_nodata_refused(tmp_path: Path):
    dem = _write_dem(tmp_path / "half.tif", lambda X, Y: np.where(X < 100, 10.0, -9999.0))
    with pytest.raises(HTTPException) as ei:
        MeshGenerateService().build(polygon=SQUARE, max_size=20.0, dem_path=dem)
    assert ei.value.status_code == 400 and "no data" in ei.value.detail


def test_cell_limit_is_a_clear_error():
    with pytest.raises(HTTPException) as ei:
        MeshGenerateService().build(polygon=[(0, 0), (5000, 0), (5000, 5000), (0, 5000)], max_size=2.0, constant_z=0.0, max_cells=10_000)
    assert ei.value.status_code == 400
    assert "10,000 cells" in ei.value.detail


def test_bad_sizes_refused():
    with pytest.raises(HTTPException):
        MeshGenerateService().build(polygon=SQUARE, max_size=10.0, min_size=20.0, constant_z=0.0)


PROJECT_INP = """\
[TITLE]
Test

[OPTIONS]
FLOW_UNITS           CMS

[JUNCTIONS]
J1   10   2   0   0   0
J2    9   2   0   0   0
J3    8   2   0   0   0
FAR   0   2   0   0   0

[OUTFALLS]
O1    7   FREE

[CONDUITS]
C1   J1   J2   90   0.035   0   0
P1   J2   J3   90   0.013   0   0
C2   J3   O1   90   0.035   0   0

[XSECTIONS]
C1   TRAPEZOIDAL   1.5   3   2   2   1
P1   CIRCULAR      0.6   0   0   0   1
C2   RECT_OPEN     1.5   3   0   0   1

[COORDINATES]
J1    20.0   100.0
J2   100.0   105.0
J3   150.0    95.0
FAR  900.0   900.0
O1   190.0    90.0

[END]
"""


@pytest.fixture()
def project(tmp_path: Path):
    from app.services.gis_service import gis_service
    from app.services.project_service import project_service

    (tmp_path / "m.inp").write_text(PROJECT_INP, encoding="utf-8")
    project_service.open_project(str(tmp_path))
    project_service.set_crs("EPSG:32618")
    dem = _write_dem(tmp_path / "ground.tif", lambda X, Y: 10.0 - 0.01 * X + 0.002 * np.abs(Y - 100.0))
    gis_service.ingest_dem(str(dem), source_crs="EPSG:32618")
    streets = {
        "type": "FeatureCollection",
        "features": [{"type": "Feature", "properties": {}, "geometry": {"type": "LineString", "coordinates": [[100.0, 10.0], [100.0, 60.0]]}}],
    }
    (tmp_path / "streets.geojson").write_text(json.dumps(streets), encoding="utf-8")
    layer = gis_service.ingest_vector(str(tmp_path / "streets.geojson"), source_crs="EPSG:32618")
    return tmp_path, layer["id"]


def test_project_mesh_uses_channels_junctions_and_layers(project):
    root, street_layer = project
    from app.services.mesh_generate_service import network_sources

    lines, pins = network_sources(root / "m.inp")
    assert len(lines) == 2  # the trapezoidal and open rectangular links, not the pipe
    assert set(pins) == {"J1", "J2", "J3", "FAR"}

    mesh = MeshGenerateService().build_for_project(
        root / "m.inp", polygon=SQUARE, max_size=20.0, min_size=5.0, breakline_layer_ids=[street_layer]
    )
    assert set(mesh.node_vertices) == {"J1", "J2", "J3"}  # FAR is outside the area
    assert mesh.breakline_count >= 3
    v = np.asarray(mesh.vertices)
    assert np.min(np.hypot(v[:, 0] - 100.0, v[:, 1] - 30.0)) < 4.0  # follows the street

    off = MeshGenerateService().build_for_project(
        root / "m.inp", polygon=SQUARE, max_size=20.0, min_size=5.0, follow_channels=False, pin_nodes=False
    )
    assert off.node_vertices == {} and off.breakline_count == 0


def test_generate_endpoint_writes_mesh_and_coupling(project):
    root, _ = project
    from app.api.twod import mesh_generate, mesh_preview
    from app.models.schemas import MeshGenerateRequest

    body = MeshGenerateRequest(polygon=[list(p) for p in SQUARE], cell_size=20.0, min_cell_size=5.0)
    preview = mesh_preview(body)
    assert preview.counts["nodes_on_mesh"] == 3
    assert preview.mesher.startswith("HydroCouple MeshKit")
    assert preview.sizes["largest"] <= 20.0 + 1e-6

    out = mesh_generate(body)
    assert out.written["coupled_nodes"] == 3
    text = (root / "m.inp").read_text(encoding="utf-8")
    assert text.count("[2D_VERTEX_NODE_MAP]") == 1
    from app.services.twod_mesh_service import twod_mesh_service
    from app.services.inp_model_service import inp_model_service

    model = inp_model_service.load(root / "m.inp")
    mapping = twod_mesh_service.parse_2d_vertex_node_map(model)
    assert sorted(e["coupled_node"] for e in mapping.values()) == ["J1", "J2", "J3"]
    verts = out.mesh.vertices if hasattr(out.mesh, "vertices") else None
    del verts


def test_write_2d_mesh_sections():
    base = """\
[TITLE]
Test

[OPTIONS]
FLOW_UNITS           CMS

[JUNCTIONS]
J1               0      2      0      0      0

[COORDINATES]
J1               0.0      0.0

[2D_VERTICES]
       0.000        0.000       1.0000
       1.000        0.000       1.0000
       0.000        1.000       1.0000

[2D_TRIANGLES]
      0     1     2   0.030

[2D_VERTEX_NODE_MAP]
0  J1  0.5

[END]
"""
    with tempfile.TemporaryDirectory() as tmp:
        inp = Path(tmp) / "m.inp"
        inp.write_text(base, encoding="utf-8")
        svc = InpModelService()
        mesh = MeshGenerateService().build(polygon=[(0, 0), (10, 0), (10, 5), (0, 5)], max_size=5.0, constant_z=1.0)
        written = svc.write_2d_mesh(inp, vertices=mesh.vertices, triangles=mesh.triangles, replace=True)
        assert written["triangle_count"] == mesh.triangle_count
        text = inp.read_text(encoding="utf-8")
        assert text.count("[2D_VERTICES]") == 1
        assert text.count("[2D_TRIANGLES]") == 1
        assert text.count("[2D_OPTIONS]") == 1
        assert "[2D_VERTEX_NODE_MAP]" not in text  # stale coupling dropped
        assert "OUTPUT_FILE               m.2d.h5" in text
        in_verts = False
        n_v = 0
        for line in text.splitlines():
            s = line.strip()
            if s.startswith("[") and s.endswith("]"):
                in_verts = s.upper() == "[2D_VERTICES]"
                continue
            if in_verts and s and not s.startswith(";"):
                n_v += 1
        assert n_v == mesh.vertex_count


@pytest.mark.parametrize("action", ["save settings", "rebuild mesh"])
def test_2d_options_the_app_does_not_show_are_kept(tmp_path, action):
    inp = tmp_path / "m.inp"
    inp.write_text(
        """\
[OPTIONS]
FLOW_UNITS           CFS

[2D_OPTIONS]
;;Parameter            Value
REPORT_2D              YES
OUTPUT_FILE            "my run.2d.h5"
RAINFALL_MODE          NONE
INFILTRATION           YES
DRY_DEPTH              0.004  ; checked
MAX_TIMESTEP           10
MIN_TIMESTEP           0.05
REL_TOLERANCE          0.005
ABS_TOLERANCE          0.0001
coupling_equalize      NO
REPORT_2D_VARIABLES    DEFAULT COUPLING

[2D_VERTICES]
0 0 1
10 0 1
0 10 1

[2D_TRIANGLES]
0 1 2 0.03

[END]
""",
        encoding="utf-8",
    )
    svc = InpModelService()
    for _ in range(2):  # doing it again must not add rows
        if action == "save settings":
            svc.set_2d_options_settings(inp, max_timestep=5)
        else:
            svc.write_2d_mesh(inp, vertices=[(0, 0, 1), (9, 0, 1), (0, 9, 1)], triangles=[(0, 1, 2, 0.05)])
    text = inp.read_text(encoding="utf-8")
    assert text.count("[2D_OPTIONS]") == 1
    rows = text.split("[2D_OPTIONS]\n")[1].split("\n\n")[0].splitlines()
    assert rows == [
        ";;Parameter            Value",
        "REPORT_2D              YES",
        'OUTPUT_FILE            "my run.2d.h5"',
        "RAINFALL_MODE          NONE",
        "INFILTRATION           YES",
        "DRY_DEPTH              0.004  ; checked",
        f"MAX_TIMESTEP              {'5.0' if action == 'save settings' else '10.0'}",
        "coupling_equalize      NO",
        "REPORT_2D_VARIABLES    DEFAULT COUPLING",
    ]


def test_dem_sample_endpoint(project):
    from app.api.gis import DemSampleRequest, sample_dem

    out = sample_dem(DemSampleRequest(points=[[20.0, 100.0], [100.0, 100.0], [1e7, 1e7]]))
    assert out["z"][0] == pytest.approx(10.0 - 0.2, abs=0.05)
    assert out["z"][1] == pytest.approx(10.0 - 1.0, abs=0.05)
    assert out["z"][2] is None
    assert out["cell"] > 0
