"""Roads on the 2D mesh: strips of quads along the pavement, crown, curbs, pavement n."""

from __future__ import annotations

import math

import numpy as np
import pytest

from app.services import meshkit_adapter as mk
from app.services import river_channels as rc
from app.services import roads as rd
from app.services.mesh_generate_service import MeshGenerateService

AREA = [(0.0, 0.0), (1000.0, 0.0), (1000.0, 800.0), (0.0, 800.0)]


def _plane(sx=0.0, sy=0.0, z0=100.0):
    xs = np.arange(-20.0, 1021.0, 5.0)
    ys = np.arange(-20.0, 821.0, 5.0)
    X, Y = np.meshgrid(xs, ys)
    return mk.Raster(heights=z0 + sx * X + sy * Y, origin=(xs[0], ys[0]), spacing=(5.0, 5.0), identity=f"{sx},{sy}")


def _build(roads, raster=None, **kw):
    return MeshGenerateService().build(
        polygon=AREA, max_size=60.0, min_size=20.0, raster=raster or _plane(), terrain_tolerance=1.0,
        horizontal_unit="ft", vertical_unit="ft", roads=roads, **kw
    )


def _lay(rows, **kw):
    kw = {"gap": 15.0, "max_size": 57.0, **kw}
    return rd.strips([rd.from_dict(r) for r in rows], AREA, **kw)


MAIN = {"name": "Main", "centerline": [[100, 400], [900, 400]], "width": 32}
SIDE = {"name": "Side", "centerline": [[500, 400], [500, 700]], "width": 24}


def test_a_straight_road_is_rows_of_quads_with_curb_strips():
    (s,), warnings = _lay([MAIN])
    assert not warnings
    assert len(s.rows[0]) == 4 + 1 + 2
    assert s.length == pytest.approx(800, abs=1)
    row = sorted(p[1] for p in s.rows[5])
    assert row == pytest.approx([380, 384, 392, 400, 408, 416, 420])
    assert all(math.dist(a[0], b[0]) <= 40 + 1e-6 for a, b in zip(s.rows, s.rows[1:]))
    p = s.patch()
    for q in p["quads"]:
        c = [p["xy"][v] for v in q]
        assert sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(c, c[1:] + c[:1])) > 0
    ends = [e for edge in p["boundary"] for e in edge]
    assert all(ends.count(v) == 2 for v in set(ends))


def test_no_curb_no_curb_strip():
    (s,), _ = _lay([{**MAIN, "curb_height": 0, "across": 2}])
    assert len(s.rows[0]) == 3 and list(s.pavement) == [0, 1, 2]


def test_edges_drawn_either_way_round_give_the_same_road():
    a, b = [[100, 416], [900, 416]], [[900, 384], [100, 384]]
    one, _ = _lay([{"left": a, "right": b}])
    two, _ = _lay([{"left": b, "right": a}])
    assert one[0].length == pytest.approx(two[0].length)
    for s in (*one, *two):
        assert rd._sound(s)


def test_cells_are_shorter_on_a_grade():
    flat, _ = _lay([MAIN])
    steep, _ = _lay([{**MAIN, "grade": 0.02}])
    assert math.dist(steep[0].rows[0][0], steep[0].rows[1][0]) == pytest.approx(20, abs=0.5)
    assert len(steep[0].rows) > 1.9 * len(flat[0].rows)


def test_side_streets_open_into_the_main_road():
    strips, _ = _lay([MAIN, SIDE])
    assert sorted(s.name for s in strips) == ["Main", "Main", "Side"]
    # No curb across the mouth of the side street, and room for triangles between the strips.
    for s in strips:
        for row in s.rows:
            for x, y in row:
                assert not (abs(x - 500) < 12 and abs(y - 400) < 25)
    from shapely.geometry import Polygon

    p = [Polygon(s.outline()) for s in strips]
    assert min(p[i].distance(p[j]) for i in range(3) for j in range(i)) >= 15


def test_a_street_that_changes_name_is_not_an_intersection():
    a = {"name": "A", "centerline": [[100, 400], [500, 400]], "width": 30}
    b = {"name": "B", "centerline": [[500, 400], [900, 400]], "width": 30}
    strips, _ = _lay([a, b])
    assert len(strips) == 2
    assert sum(s.length for s in strips) > 750


def test_roads_keep_clear_of_the_edge_and_of_channels():
    river = [(480.0, 0.0), (520.0, 0.0), (520.0, 800.0), (480.0, 800.0)]
    strips, _ = _lay([{"centerline": [[-50, 400], [1100, 400]], "width": 30}], avoid=[river])
    assert len(strips) == 2
    xs = [x for s in strips for row in s.rows for x, _ in row]
    assert min(xs) >= 15 and max(xs) <= 985
    assert not any(465 < x < 535 for x in xs)


def test_tight_bends_and_loops_never_fold():
    hairpin = {"name": "H", "centerline": [[200, 200], [600, 200], [600, 240], [200, 240]], "width": 24}
    corner = {"name": "C", "centerline": [[200, 500], [500, 500], [500, 700]], "width": 30}
    strips, _ = _lay([hairpin, corner])
    assert strips and all(rd._sound(s) for s in strips)
    from shapely.geometry import Polygon

    p = [Polygon(s.outline()) for s in strips]
    assert all(q.is_valid for q in p)
    assert all(p[i].distance(p[j]) >= 15 for i in range(len(p)) for j in range(i))


def test_a_road_outside_the_area_is_reported():
    strips, warnings = _lay([{"name": "Far", "centerline": [[2000, 0], [2500, 0]], "width": 30}])
    assert strips == [] and "Far" in warnings[0]


def test_bad_roads_are_refused():
    for bad in ({}, {"centerline": [[0, 0], [1, 0]]}, {**MAIN, "across": 99}, {**MAIN, "cross_slope": -1}):
        with pytest.raises(ValueError):
            rd.from_dict(bad)


def test_mesh_has_crown_curbs_and_pavement_n():
    # Ground tilting across the road: the road keeps the tilt and mean height, plus a crown.
    mesh = _build([{**MAIN, "mannings_n": 0.015}], _plane(sy=0.01))
    assert mesh.road_strips == 1 and mesh.road_cells == 4 * (len(mesh.quads) // 6)
    paved = [q for q in mesh.quads if q[4] == 0.015]
    assert len(paved) == mesh.road_cells
    assert {t[3] for t in mesh.triangles} == {0.03}
    v = np.asarray(mesh.vertices)

    def z(y):
        near = np.argmin((v[:, 0] - 500) ** 2 + 1e4 * (v[:, 1] - y) ** 2)
        assert v[near, 1] == pytest.approx(y, abs=1e-6)
        return v[near, 2]

    n, c, s = z(416), z(400), z(384)
    assert n - s == pytest.approx(0.32, abs=1e-6)  # the DEM's tilt over 32 ft
    assert c - (n + s) / 2 == pytest.approx(0.32, abs=1e-6)  # 2% over 16 ft
    assert (z(408) * 2 + c * 2 + z(392) * 2 + n + s) / 8 == pytest.approx(104.0, abs=1e-6)
    assert z(420) == pytest.approx(n + 0.5) and z(380) == pytest.approx(s + 0.5)


def test_zero_cross_slope_keeps_the_dem():
    mesh = _build([{**MAIN, "cross_slope": 0, "curb_height": 0}], _plane(sx=0.01, sy=0.01))
    for x, y, z in mesh.vertices:
        assert z == pytest.approx(100 + 0.01 * x + 0.01 * y, abs=1e-6)


def test_grade_is_read_from_the_dem():
    flat, steep = _build([MAIN]), _build([MAIN], _plane(sx=0.02))
    assert steep.road_cells > 1.8 * flat.road_cells


def test_inlets_couple_to_gutters_and_lines_stay_out():
    pins = {"MH1": (400.0, 401.0), "MH2": (404.0, 384.0), "MH3": (401.0, 418.0), "FAR": (400.0, 600.0)}
    creek = [(300.0, 100.0), (300.0, 700.0)]
    mesh = _build([MAIN, SIDE], fixed_points=pins, breaklines=[creek])
    v = mesh.vertices
    assert v[mesh.node_vertices["FAR"]][:2] == pytest.approx((400, 600))
    a, b = mesh.node_vertices["MH2"], mesh.node_vertices["MH3"]
    assert v[a][1] == pytest.approx(384) and v[b][1] == pytest.approx(416)
    for k in (a, b, mesh.node_vertices["MH1"]):
        assert v[k][1] in (pytest.approx(384), pytest.approx(416))
        assert abs(v[k][0] - 400) <= 40
    assert any("in a road" in w for w in mesh.warnings)


def test_metres_give_the_same_road():
    m = 0.3048
    ft, _ = _lay([MAIN])
    roads = [rd.from_dict({**MAIN, "centerline": [[100 * m, 400 * m], [900 * m, 400 * m]], "width": 32 * m}, unit_ft=m)]
    si, _ = rd.strips(roads, [(x * m, y * m) for x, y in AREA], gap=15 * m, max_size=57 * m, unit_ft=m, z_unit_ft=m)
    assert len(si[0].rows) == len(ft[0].rows)
    assert si[0].curb == pytest.approx(0.1524)
    assert si[0].rows[3][0] == pytest.approx([c * m for c in ft[0].rows[3][0]])


def test_roads_and_a_river_channel_together():
    river = rc.Channel(left=[(700.0, 0.0), (700.0, 800.0)], right=[(740.0, 0.0), (740.0, 800.0)], name="River")
    mesh = _build([MAIN, SIDE], channels=[river])
    assert mesh.channel_count == 1 and mesh.channel_cells and mesh.road_cells


def test_strips_survive_the_trip_through_the_browser():
    (s,), _ = _lay([MAIN])
    assert rd.strip_from_dict(s.to_dict()) == s
    with pytest.raises(ValueError):
        rd.strip_from_dict({"rows": [[[0, 0], [1, 0]]]})


# ---------------------------------------------------------------- through the API
INP = """\
[TITLE]
Street

[OPTIONS]
FLOW_UNITS           CFS
FLOW_ROUTING         DYNWAVE
START_DATE           01/01/2020
START_TIME           00:00:00
END_DATE             01/01/2020
END_TIME             00:10:00
REPORT_STEP          00:05:00
ROUTING_STEP         0:00:05

[JUNCTIONS]
IN1   95   5   0   0   0
MH1   95   5   0   0   0

[OUTFALLS]
O1   90   FREE

[CONDUITS]
P1   IN1   MH1   30    0.013   0   0
P2   MH1   O1    300   0.013   0   0

[XSECTIONS]
P1   CIRCULAR   1.5   0   0   0   1
P2   CIRCULAR   1.5   0   0   0   1

[COORDINATES]
IN1   2500300.0   200413.0
MH1   2500300.0   200600.0
O1    2500900.0   201900.0

[END]
"""
OX, OY = 2500000.0, 200000.0


def _at(line):
    return [[x + OX, y + OY] for x, y in line]


@pytest.fixture()
def street(tmp_path):
    from app.services.project_service import project_service

    (tmp_path / "s.inp").write_text(INP, encoding="utf-8")
    project_service.open_project(str(tmp_path))
    project_service.set_crs("EPSG:2272")
    return tmp_path


def test_desktop_and_browser_write_the_same_road(street):
    """The desktop's generator, and the two calls Saturday-SWMM Online makes around its own mesher."""
    from app.api.model import road_strips, write_2d_mesh
    from app.api.twod import mesh_generate, mesh_preview
    from app.models.schemas import MeshGenerateRequest, MeshWriteRequest, RoadStripsRequest
    from app.services.twod_mesh_service import twod_mesh_service

    road = {**MAIN, "centerline": _at(MAIN["centerline"])}
    body = MeshGenerateRequest(polygon=_at(AREA), cell_size=60, min_cell_size=20, constant_z=100.0, roads=[road])
    counts = mesh_preview(body).counts
    assert counts["road_strips"] == 1 and counts["road_cells"] and counts["road_length"] == 800
    mesh_generate(body)
    desk = twod_mesh_service.load(street / "s.inp")
    zs = sorted({round(v[2], 3) for v in desk.vertices})
    assert zs[0] < 100 < zs[-1]
    assert {q[4] for q in desk.quads} == {0.016, 0.03}

    laid = road_strips(RoadStripsRequest(roads=[road], area=_at(AREA), gap=15, max_size=57))
    s = laid["strips"][0]
    out = write_2d_mesh(
        MeshWriteRequest(
            vertices=[[x, y, 100.0] for x, y in s["patch"]["xy"]],
            quads=s["patch"]["quads"],
            road_strips=[{k: s[k] for k in ("name", "rows", "mannings_n", "curb", "cross_slope")}],
            road_nodes={"IN1": [OX + 300, OY + 413]},
        )
    )
    assert out["road_cells"] == counts["road_cells"]
    web = twod_mesh_service.load(street / "s.inp")
    assert len(web.quads) == len(desk.quads)

    def shape(m):
        paved = {v for q in m.quads for v in q[:4]}
        return sorted((round(m.vertices[v][0], 2), round(m.vertices[v][1], 2), round(m.vertices[v][2], 3)) for v in paved)

    assert shape(web) == shape(desk)
    from app.services.inp_model_service import inp_model_service

    (v,) = twod_mesh_service.parse_2d_vertex_node_map(inp_model_service.load(street / "s.inp"))
    assert web.vertices[int(v)][1] - OY == pytest.approx(416)


def test_bad_road_names_itself(street):
    from fastapi import HTTPException

    from app.api.twod import mesh_preview
    from app.models.schemas import MeshGenerateRequest

    bad = {"name": "Stub", "centerline": [[OX, OY]], "width": 20}
    with pytest.raises(HTTPException) as e:
        mesh_preview(MeshGenerateRequest(polygon=_at(AREA), cell_size=60, constant_z=1.0, roads=[bad]))
    assert e.value.status_code == 400 and "Stub" in e.value.detail


def test_layer_features_are_exact_and_in_the_project_crs(street, tmp_path_factory):
    import json

    import geopandas as gpd
    from shapely.geometry import LineString

    from app.api.gis import layer_features
    from app.services.gis_service import gis_service

    # A 1 ft jog, which the map's preview simplifies away.
    jog = [(OX, OY), (OX + 100, OY + 1), (OX + 200, OY)]
    far = [(OX + 9000, OY), (OX + 9100, OY)]
    src = tmp_path_factory.mktemp("gis") / "roads.geojson"
    gdf = gpd.GeoDataFrame({"ROAD_NAME": ["Main", "Far"]}, geometry=[LineString(jog), LineString(far)], crs="EPSG:2272")
    gdf.to_crs("EPSG:4326").to_file(src, driver="GeoJSON", COORDINATE_PRECISION=9)
    layer = gis_service.ingest_vector(str(src))
    fc = json.loads(layer_features(layer["id"], OX - 10, OY - 10, OX + 500, OY + 500).body)
    assert [f["properties"]["ROAD_NAME"] for f in fc["features"]] == ["Main"]
    got = fc["features"][0]["geometry"]["coordinates"]
    assert [c for p in got for c in p[:2]] == pytest.approx([c for p in jog for c in p], abs=0.02)


def test_openswmm_runs_a_street_with_curbs(street):
    pytest.importorskip("openswmm.engine")
    from app.services.inp_model_service import inp_model_service

    mesh = _build([{**MAIN, "across": 2}], fixed_points={"MH1": (300.0, 413.0)})
    inp = street / "s.inp"
    inp_model_service.write_2d_mesh(
        inp, vertices=mesh.vertices, triangles=mesh.triangles, quads=mesh.quads,
        vertex_node_map=[(v, n, 0.65) for n, v in mesh.node_vertices.items()],
    )
    from openswmm.engine import Solver

    Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))).run()
    rpt = inp.with_suffix(".rpt").read_text(encoding="utf-8", errors="replace")
    assert "quads" in rpt and "ERROR" not in rpt
