"""River channels on the 2D mesh: bank-following quads, channel n, cut-in bed, quad-aware readers."""

from __future__ import annotations

import math
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from app.services import river_channels as rc
from app.services.mesh_generate_service import MeshGenerateService

AREA = [(-20.0, -20.0), (620.0, -20.0), (620.0, 320.0), (-20.0, 320.0)]
#: The river runs in one side and out the other.
CROSSED = [(30.0, -20.0), (570.0, -20.0), (570.0, 320.0), (30.0, 320.0)]


def _meander(width=40.0, amp=60.0):
    t = np.linspace(0.0, 1.0, 200)
    c = list(zip(t * 600.0, amp * np.sin(t * 2 * np.pi * 1.5) + 150.0))
    return rc.banks_from_centerline(c, width), c


def _ground(x, y, centre):
    """Hydro-flattened lidar: a flat 10.0 water surface in the channel, banks rising away from it."""
    cx = np.asarray([p[0] for p in centre])
    cy = np.asarray([p[1] for p in centre])
    d = np.sqrt((x[..., None] - cx) ** 2 + (y[..., None] - cy) ** 2).min(axis=-1)
    return np.where(d <= 20.0, 10.0, 10.0 + 0.05 * (d - 20.0))


def _raster(centre):
    from app.services import meshkit_adapter as mk

    xs = np.arange(-30.0, 631.0, 2.0)
    ys = np.arange(-30.0, 331.0, 2.0)
    X, Y = np.meshgrid(xs, ys)
    return mk.Raster(heights=_ground(X, Y, centre), origin=(xs[0], ys[0]), spacing=(2.0, 2.0), identity="test")


def test_banks_from_centerline_are_width_apart():
    (L, R), _ = _meander()
    assert rc.mean_width(L, R) == pytest.approx(40.0, rel=0.02)
    # Banks drawn the wrong way round are turned to run the same way.
    a, b = rc.oriented(L, list(reversed(R)))
    assert math.dist(a[0], b[0]) < 45


def test_profile_shapes():
    assert rc.profile(0.5, "parabolic") == pytest.approx(1.0)
    assert rc.profile(0.0, "parabolic") == 0.0
    assert rc.profile(0.1, "trapezoid") == pytest.approx(0.4)
    assert rc.profile(0.5, "trapezoid") == 1.0
    assert rc.profile(0.01, "flat") == 1.0 and rc.profile(1.0, "flat") == 0.0


def test_meander_is_split_into_square_pieces_without_repairs():
    (L, R), _ = _meander()
    plan = rc.quad_regions(rc.Channel(left=L, right=R), min_size=5.0, max_size=25.0)
    assert plan["across"] == 8
    assert len(plan["regions"]) > 5
    mesh = MeshGenerateService().build(
        polygon=AREA, max_size=25.0, min_size=5.0, constant_z=0.0, channels=[rc.Channel(left=L, right=R)]
    )
    assert mesh.quads, "the channel is quads"
    assert mesh.report.get("channel_repairs") == 0  # MeshKit didn't have to halve the spacing
    # Every quad is in the channel, every channel cell is a quad, and none is a sliver.
    ring = rc.ring(L, R)
    v = np.asarray(mesh.vertices)
    for q in mesh.quads[:: max(1, len(mesh.quads) // 200)]:
        c = v[list(q[:4]), :2].mean(axis=0)
        assert rc.point_in_ring(c[0], c[1], ring)
    across_counts = len(mesh.quads) / (len(plan["left"]) - 1)
    assert 7 <= across_counts <= 12


def test_channel_cells_get_their_n_cut_bed_and_starting_water():
    (L, R), centre = _meander()
    ch = rc.Channel(left=L, right=R, mannings_n=0.04, depth=3.0, shape="parabolic")
    mesh = MeshGenerateService().build(
        polygon=AREA, max_size=25.0, min_size=5.0, raster=_raster(centre), terrain_tolerance=0.0, channels=[ch]
    )
    assert mesh.channel_count == 1
    assert all(q[4] == 0.04 for q in mesh.quads)
    assert {t[3] for t in mesh.triangles} == {0.03}
    v = np.asarray(mesh.vertices)
    zq = v[np.asarray([q[:4] for q in mesh.quads]).ravel(), 2]
    assert zq.min() == pytest.approx(7.0, abs=0.2)  # 3 below the water surface in the middle
    assert mesh.deepest_cut == pytest.approx(3.0, abs=0.2)
    # Floodplain vertices stay on the DEM (only the channel's own vertices are lowered).
    in_channel = {i for q in mesh.quads for i in q[:4]}
    zt = v[[i for t in mesh.triangles for i in t[:3] if i not in in_channel], 2]
    assert zt.min() >= 10.0 - 1e-6
    # Channel cells start full to the lidar water surface.
    nt = len(mesh.triangles)
    assert len(mesh.initial_hgl) == len(mesh.quads)
    assert all(c >= nt for c in mesh.initial_hgl)
    assert set(round(h, 3) for h in mesh.initial_hgl.values()) == {10.0}


def test_channel_past_the_edge_is_cut_back_and_lines_kept_out():
    (L, R), _ = _meander()
    area = [(100.0, -20.0), (400.0, -20.0), (400.0, 320.0), (100.0, 320.0)]
    creek = [(p[0], p[1]) for p in rc.resample([((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(L, R)], 60)]
    j9 = min(creek, key=lambda p: abs(p[0] - 250.0))
    mesh = MeshGenerateService().build(
        polygon=area,
        max_size=25.0,
        min_size=5.0,
        constant_z=0.0,
        breaklines=[creek],
        fixed_points={"J9": j9},
        channels=[rc.Channel(left=L, right=R, name="Main")],
    )
    assert any("cut back" in w for w in mesh.warnings)
    assert any("junctions sit in a river channel" in w for w in mesh.warnings)
    assert "J9" in mesh.node_vertices  # coupled to the nearest channel vertex
    x = np.asarray(mesh.vertices)[:, 0]
    assert x.min() >= 100.0 - 1e-6 and x.max() <= 400.0 + 1e-6


def test_crossing_banks_are_refused():
    from fastapi import HTTPException

    L = [(0.0, 0.0), (100.0, 0.0)]
    R = [(0.0, 10.0), (50.0, -20.0), (100.0, 10.0)]
    with pytest.raises(HTTPException):
        MeshGenerateService().build(polygon=AREA, max_size=25.0, min_size=5.0, constant_z=0.0, channels=[rc.Channel(left=L, right=R)])


def test_from_dict_reads_centerline_and_width():
    ch = rc.from_dict({"centerline": [[0, 0], [100, 0]], "width": 20, "shape": "trapezoid", "depth": 1})
    assert rc.mean_width(ch.left, ch.right) == pytest.approx(20.0)
    with pytest.raises(ValueError):
        rc.from_dict({"centerline": [[0, 0], [100, 0]], "width": 20, "shape": "zigzag"})


BASE_INP = """\
[TITLE]
River

[OPTIONS]
FLOW_UNITS           CMS
FLOW_ROUTING         DYNWAVE
START_DATE           01/01/2020
START_TIME           00:00:00
END_DATE             01/01/2020
END_TIME             00:20:00
REPORT_STEP          00:05:00
ROUTING_STEP         0:00:05

[JUNCTIONS]
J1   9   2   0   0   0

[OUTFALLS]
O1   8   FREE

[CONDUITS]
P1   J1   O1   30   0.013   0   0

[XSECTIONS]
P1   CIRCULAR   0.5   0   0   0   1

[COORDINATES]
J1   250.0   10.0
O1   280.0   10.0

[END]
"""


@pytest.fixture()
def river_project(tmp_path: Path):
    from app.services.project_service import project_service

    (tmp_path / "r.inp").write_text(BASE_INP, encoding="utf-8")
    project_service.open_project(str(tmp_path))
    project_service.set_crs("EPSG:32618")
    return tmp_path


def test_written_mesh_reads_back_with_quads(river_project):
    from app.services.inp_model_service import inp_model_service
    from app.services.twod_mesh_service import display_split, twod_mesh_service

    (L, R), centre = _meander()
    mesh = MeshGenerateService().build(
        polygon=CROSSED, max_size=40.0, min_size=8.0, raster=_raster(centre), terrain_tolerance=0.0,
        channels=[rc.Channel(left=L, right=R, depth=2.0)],
    )
    inp = river_project / "r.inp"
    w = inp_model_service.write_2d_mesh(
        inp, vertices=mesh.vertices, triangles=mesh.triangles, quads=mesh.quads, initial_hgl=mesh.initial_hgl
    )
    assert w["quad_count"] == len(mesh.quads)
    text = inp.read_text(encoding="utf-8")
    assert text.index("[2D_TRIANGLES]") < text.index("[2D_QUADS]") < text.index("[2D_INITIAL_HGL]")

    m = twod_mesh_service.load(inp)
    assert len(m.quads) == len(mesh.quads) and m.cell_count == len(mesh.triangles) + len(mesh.quads)
    payload = twod_mesh_service.mesh_payload(inp, crs="EPSG:32618")
    assert payload["counts"]["triangles"] == len(mesh.triangles) + 2 * len(mesh.quads)
    assert payload["cell_of"][-1] == m.cell_count - 1
    tris, cell_of = display_split([(0, 1, 2)], [(1, 3, 4, 2)])
    assert tris == [(0, 1, 2), (1, 3, 4), (1, 4, 2)] and cell_of == [0, 1, 1]

    # A drawn triangle of a quad reports its whole cell.
    nt = len(mesh.triangles)
    info = twod_mesh_service.face_info(inp, nt + 1)
    assert info["cell_index"] == nt and info["cell_kind"] == "quad" and len(info["vertices"]) == 4

    # Open edges include the quads' ends, numbered as OpenSWMM numbers a cell's sides.
    edges = twod_mesh_service.open_boundary_edges(m)
    quad_edges = [e for e in edges if e[0] >= nt]
    assert len(quad_edges) >= 2 * 5, "the channel's ends reach the area's edge"
    for cell, k, a, b in quad_edges:
        vs = m.cell(cell)[0]
        assert (a, b) == (vs[(k + 1) % 4], vs[(k + 2) % 4])

    # Manning's n can be rewritten per cell, quads included.
    vals = [0.05] * m.cell_count
    twod_mesh_service.write_mannings(inp, vals)
    m2 = twod_mesh_service.load(inp)
    assert all(q[4] == 0.05 for q in m2.quads)


def test_mesh_write_endpoint_applies_channels(river_project):
    from app.api.model import write_2d_mesh
    from app.models.schemas import MeshWriteRequest

    verts = [[0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10], [5, 5, 10], [20, 0, 10], [20, 10, 10]]
    body = MeshWriteRequest(
        vertices=verts,
        triangles=[[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]],
        quads=[[1, 5, 6, 2]],
        channels=[{"left": [[9, 0], [21, 0]], "right": [[9, 10], [21, 10]], "depth": 1.0, "mannings_n": 0.04}],
    )
    out = write_2d_mesh(body)
    assert out["info"]["quad_count"] == 1
    assert out["channel_cells"] == 1
    text = (river_project / "r.inp").read_text(encoding="utf-8")
    assert "[2D_QUADS]" in text and "0.0400" in text


def test_openswmm_runs_the_mixed_mesh(river_project):
    """OpenSWMM reads the written [2D_QUADS] + [2D_INITIAL_HGL] and reports results the map can draw."""
    pytest.importorskip("openswmm.engine")
    pytest.importorskip("h5py")
    from app.services.inp_model_service import inp_model_service
    from app.services.twod_mesh_service import twod_mesh_service
    from app.services.twod_output_service import twod_output_service

    (L, R), centre = _meander()
    mesh = MeshGenerateService().build(
        polygon=CROSSED, max_size=40.0, min_size=8.0, raster=_raster(centre), terrain_tolerance=0.0,
        channels=[rc.Channel(left=L, right=R, depth=2.0)],
    )
    inp = river_project / "r.inp"
    inp_model_service.write_2d_mesh(
        inp, vertices=mesh.vertices, triangles=mesh.triangles, quads=mesh.quads, initial_hgl=mesh.initial_hgl
    )
    from openswmm.engine import Solver

    Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))).run()
    rpt = inp.with_suffix(".rpt").read_text(encoding="utf-8", errors="replace")
    assert "quads" in rpt and "ERROR" not in rpt
    h5 = twod_mesh_service.resolve_h5_path(inp)
    twod_output_service.invalidate()
    snap = twod_output_service.snapshot_binary(h5, 0)
    n_drawn = len(mesh.triangles) + 2 * len(mesh.quads)
    assert snap.triangle_count == n_drawn
    depth = np.frombuffer(snap.body, dtype=np.float32)
    nt = len(mesh.triangles)
    # Both halves of a quad show its one value; the channel starts with water in it.
    assert depth[nt] == depth[nt + 1]
    assert float(depth[nt:].max()) > 0.5
    series = twod_output_service.face_series(h5, nt + 1)
    assert len(series.values) >= 1


def test_terrain_tolerance_doesnt_refine_the_channel():
    """With terrain sizing on, the hydro-flattened water's step up to the banks would fail the
    channel's quads on the tolerance (MeshKit then halves their spacing); the channel is
    levelled in the DEM MeshKit checks against, so it keeps its spacing."""
    (L, R), centre = _meander()
    raster = _raster(centre)
    ch = rc.Channel(left=L, right=R, depth=2.0)
    mesh = MeshGenerateService().build(
        polygon=AREA, max_size=25.0, min_size=5.0, raster=raster, terrain_tolerance=0.1, channels=[ch]
    )
    assert mesh.report.get("channel_repairs") == 0
    plain = MeshGenerateService().build(
        polygon=AREA, max_size=25.0, min_size=5.0, raster=raster, terrain_tolerance=0.0, channels=[ch]
    )
    assert len(mesh.quads) == len(plain.quads)
    plan = rc.quad_regions(ch, min_size=5.0, max_size=25.0)
    # The real DEM is untouched: floodplain vertices still sit on it.
    from app.services.mesh_generate_service import level_channels

    flat = level_channels(raster, [rc.Channel(left=plan["left"], right=plan["right"])])
    assert not np.array_equal(flat.heights, raster.heights)
    assert raster.heights.min() == pytest.approx(10.0)


def test_channel_running_out_of_the_area_keeps_its_spacing_with_terrain_sizing():
    (L, R), centre = _meander()
    raster = _raster(centre)
    ch = rc.Channel(left=L, right=R, depth=2.0)
    on = MeshGenerateService().build(polygon=CROSSED, max_size=25.0, min_size=5.0, raster=raster, terrain_tolerance=0.1, channels=[ch])
    off = MeshGenerateService().build(polygon=CROSSED, max_size=25.0, min_size=5.0, raster=raster, terrain_tolerance=0.0, channels=[ch])
    assert on.report.get("channel_repairs") == 0
    assert len(on.quads) == len(off.quads)


def test_channel_out_of_a_slanted_edge_far_from_the_origin():
    """State-plane coordinates and an area whose edges are slanted where the channel leaves it
    (MeshKit used to read the channel's end on such an edge as crossing it)."""
    a = math.radians(33.0)
    ox, oy = 2545123.4, 246789.1

    def rot(x: float, y: float) -> tuple[float, float]:
        return (ox + x * math.cos(a) - y * math.sin(a), oy + x * math.sin(a) + y * math.cos(a))

    area = [rot(0, -300), rot(2000, -300), rot(2000, 300), rot(0, 300)]
    center = [rot(x, 40 * math.sin(x / 300)) for x in range(-200, 2201, 50)]
    ch = rc.from_dict({"centerline": center, "width": 45, "across": 6})
    mesh = MeshGenerateService().build(polygon=area, max_size=70.0, min_size=25.0, constant_z=0.0, channels=[ch])
    assert len(mesh.quads) > 100
    assert any("cut back" in w for w in mesh.warnings)


def test_spill_tracker_splits_quads_and_keeps_their_flow():
    from app.services.particle_tracer import CellSplit, TracerMesh

    xy = np.array([[0, 0], [10, 0], [10, 4], [0, 4], [5, -6]], dtype=float)
    nodes = np.array([[1, 0, 4, -1], [0, 1, 2, 3]])  # a triangle, then a quad
    split = CellSplit(nodes, np.array([3, 4]), xy)
    assert split.triangle_count == 3
    assert split.cell_of.tolist() == [0, 1, 1]
    assert split.tri.tolist() == [[1, 0, 4], [0, 1, 2], [0, 2, 3]]  # as the map draws them
    TracerMesh(xy, split.tri)
    f = np.array([[0.0, 0.0, 0.0, 0.0], [1.0, -0.5, 2.0, -3.5]])  # quad: net outflow -1
    tf = split.flux(f)
    # Each half takes half the quad's storage change, and the diagonal cancels between them.
    assert tf[1].sum() == pytest.approx(-0.5) and tf[2].sum() == pytest.approx(-0.5)
    assert tf[1, 1] == pytest.approx(-tf[2, 2])
    # The quad's own sides keep their flow: b-c (0), c-d (1), d-a (2), a-b (3).
    assert [tf[1, 0], tf[2, 0], tf[2, 1], tf[1, 2]] == [1.0, -0.5, 2.0, -3.5]


def test_channel_meshes_on_rough_sloping_lidar_with_terrain_sizing():
    """Real lidar water isn't flat: it slopes downstream and is noisy, so even the levelled DEM
    failed the channel's quads on the tolerance ("Mapped cell exceeds the terrain error
    tolerance"). The bed is cut in after meshing, so channel quads are left out of the
    terrain check (MeshKit 0.4 fit_terrain) and keep their spacing."""
    from app.services import meshkit_adapter as mk

    (L, R), centre = _meander()
    xs = np.arange(-30.0, 631.0, 2.0)
    ys = np.arange(-30.0, 331.0, 2.0)
    X, Y = np.meshgrid(xs, ys)
    heights = _ground(X, Y, centre) - 0.02 * X + np.random.default_rng(1).normal(0.0, 0.3, X.shape)
    raster = mk.Raster(heights=heights, origin=(xs[0], ys[0]), spacing=(2.0, 2.0), identity="rough")
    ch = rc.Channel(left=L, right=R, depth=2.0)
    on = MeshGenerateService().build(polygon=AREA, max_size=25.0, min_size=5.0, raster=raster, terrain_tolerance=0.1, channels=[ch])
    off = MeshGenerateService().build(polygon=AREA, max_size=25.0, min_size=5.0, raster=raster, terrain_tolerance=0.0, channels=[ch])
    assert len(on.quads) == len(off.quads) > 0


# ---------------------------------------------------------------- channels that meet
SQUARE = [(0.0, 0.0), (1000.0, 0.0), (1000.0, 1000.0), (0.0, 1000.0)]


def _line(points, width, name, **k):
    return rc.from_dict({"centerline": points, "width": width, "name": name, "depth": 3, "across": 2, **k})


def _canal(**k):
    return _line([(520, -10), (480, 1010)], 40, "Canal", **{"across": 4, **k})


def _slanted(degrees: float, stops: float = 0.0, width: float = 30.0, **k):
    """A ditch from the west that meets the canal ``degrees`` off square, ending ``stops`` short of its middle."""
    t = math.radians(degrees)
    return _line([(500 - d * math.cos(t), 500 + d * math.sin(t)) for d in (450.0, stops)], width, "Ditch", **k)


def _joined(*channels, **k):
    return MeshGenerateService().build(polygon=SQUARE, channels=channels, **{"max_size": 140.0, "min_size": 65.0, "constant_z": 10.0, **k})


@pytest.mark.parametrize("ditch", [
    _slanted(0, 150),  # stops well short of the bank, like a mapped line that ends early
    _slanted(0, 0),  # drawn to the canal's middle
    _slanted(45),
    _slanted(65),
    _slanted(65, 90),
    rc.from_dict({"centerline": [(500, 500), (100, 480)], "width": 30, "name": "Ditch", "across": 2}),  # drawn away from it
], ids=["short", "to the middle", "45 degrees", "65 degrees", "65 degrees, short", "starts there"])
def test_side_channel_runs_its_quads_into_the_main_one(ditch):
    canal = _canal()
    mesh = _joined(canal, ditch)
    v = mesh.vertices
    apart = _joined(canal, replace(ditch, join_start=False, join_end=False))
    canal_ring = rc.ring(canal.left, canal.right)

    def beside(m):
        """Edges shared by a quad in the canal and one outside it."""
        kinds: dict = {}
        for q in m.quads:
            inside = rc.point_in_ring(sum(m.vertices[i][0] for i in q[:4]) / 4, sum(m.vertices[i][1] for i in q[:4]) / 4, canal_ring)
            for a, b in zip(q[:4], q[1:4] + q[:1]):
                kinds.setdefault(frozenset((a, b)), set()).add(inside)
        return sum(len(k) == 2 for k in kinds.values())

    assert beside(mesh) == 2  # as many as the ditch is cells across
    assert beside(apart) == 0
    assert len({(round(p[0], 3), round(p[1], 3)) for p in v}) == len(v)


def test_main_channel_runs_through_and_a_crossing_joins_on_both_banks():
    from app.services import channel_joins as cj

    def reach(ch):
        plan = rc.quad_regions(ch, min_size=65.0, max_size=140.0)
        return cj.Reach(replace(ch, left=plan["left"], right=plan["right"]), plan["across"], plan["h_along"], ch.name)

    out = cj.join([reach(_canal()), reach(_line([(50, 450), (950, 560)], 25, "Cross"))], min_size=65.0, max_size=140.0, gap=48.0)
    assert out.joins == 2 and [m.source for m in out.channels] == [0, 1, 1]
    canal, west, east = out.channels
    assert canal.rows[0][0] == pytest.approx(reach(_canal()).channel.left[0])
    # Both end on the same rows of the canal's points, one on each bank.
    left, right = {r[0] for r in canal.rows}, {r[-1] for r in canal.rows}
    ends = [set(west.rows[-1]), set(east.rows[0])]
    assert (ends[0] <= left and ends[1] <= right) or (ends[0] <= right and ends[1] <= left)


def test_side_channels_almost_opposite_leave_one_to_triangles():
    mesh = _joined(_canal(), _slanted(0, width=40), _line([(500, 530), (900, 520)], 40, "East"))
    assert any("triangles fill the gap" in w for w in mesh.warnings)


def test_a_join_turned_off_keeps_a_channel_apart_and_a_far_one_isnt_joined():
    off = _joined(_canal(), _slanted(0, join_end=False))
    assert not any("Ditch" in w for w in off.warnings)
    far = _joined(_canal(), _slanted(0, 330))
    assert not any("run on" in w for w in far.warnings)


def test_channels_along_one_another_are_refused():
    from fastapi import HTTPException

    with pytest.raises(HTTPException, match="overlaps"):
        _joined(_canal(), _line([(530, 0), (490, 1000)], 40, "Twin"))


def _berm_raster():
    """Ground at 10 with a berm 1 high along a canal's bank at x = 140."""
    from app.services import meshkit_adapter as mk

    x = np.arange(-10.0, 311.0, 2.0)
    X, _ = np.meshgrid(x, x)
    return mk.Raster(heights=np.where((X > 120) & (X < 138), 11.0, 10.0), origin=(-10.0, -10.0), spacing=(2.0, 2.0), identity="berm")


def _ditch_through_berm(**k):
    return MeshGenerateService().build(
        polygon=[(0.0, 0.0), (300.0, 0.0), (300.0, 300.0), (0.0, 300.0)], max_size=40.0, min_size=20.0, raster=_berm_raster(), terrain_tolerance=0.0,
        channels=[
            _line([(150, 20), (150, 280)], 20, "Canal", across=4),
            _line([(20, 150), (110, 150)], 12, "Ditch", depth=2, **k),
        ],
    )


def test_a_joined_channels_bed_runs_level_to_the_main_one():
    mesh = _ditch_through_berm()
    middle = [p for p in mesh.vertices if abs(p[1] - 150) < 0.1 and 30 < p[0] < 141]
    assert len(middle) >= 5
    assert max(p[2] for p in middle) == pytest.approx(8.0, abs=1e-6)  # its own bed, above the canal's 7
    assert min(p[2] for p in mesh.vertices) == pytest.approx(7.0, abs=1e-6)
    # Water that starts over the berm would run off it: it starts at the ditch's level.
    assert max(mesh.initial_hgl.values()) <= 10.0 + 1e-6


def test_water_in_a_joined_ditch_reaches_the_canal(river_project):
    """430 cells, a fraction of a second: apart, the berm holds the ditch's water back."""
    pytest.importorskip("openswmm.engine")
    h5py = pytest.importorskip("h5py")
    from openswmm.engine import Solver

    from app.services.inp_model_service import inp_model_service
    from app.services.twod_mesh_service import twod_mesh_service

    inp = river_project / "r.inp"
    share = {}
    for joins in (False, True):
        inp.write_text(BASE_INP, encoding="utf-8")
        mesh = _ditch_through_berm(join_end=joins)
        nt = len(mesh.triangles)
        at = np.array([np.mean([mesh.vertices[i][:2] for i in q[:4]], axis=0) for q in mesh.quads])
        ditch, canal = at[:, 0] < 100, np.abs(at[:, 0] - 150) < 10
        inp_model_service.write_2d_mesh(
            inp, vertices=mesh.vertices, triangles=mesh.triangles, quads=mesh.quads,
            initial_hgl={nt + int(i): 9.5 for i in np.flatnonzero(ditch)},
        )
        Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))).run()
        with h5py.File(twod_mesh_service.resolve_h5_path(inp)) as h:
            names: list[str] = []
            h.visit(names.append)
            depth = np.array(h[next(n for n in names if "depth" in n.lower())])[:, nt:]
        share[joins] = float(depth[-1][canal].sum()) / float(depth[0][ditch].sum())
    assert share[False] < 0.01 < 0.1 < share[True]


def test_channel_joins_endpoint_matches_what_the_mesh_writer_takes():
    from app.api.model import channel_joins
    from app.models.schemas import ChannelJoinsRequest, RiverChannel

    def row(ch):
        plan = rc.quad_regions(ch, min_size=65.0, max_size=140.0)
        return {"name": ch.name, "left": plan["left"], "right": plan["right"], "across": plan["across"], "h_along": plan["h_along"]}

    out = channel_joins(ChannelJoinsRequest(channels=[row(_canal()), row(_slanted(45))], min_size=65, max_size=140, gap=48))
    assert out["joins"] == 1 and all(c["patch"] for c in out["channels"])
    side = rc.from_dict(RiverChannel(**{k: out["channels"][1][k] for k in ("left", "right", "mouths")}).model_dump())
    assert len(side.mouths) == 1 and len(side.mouths[0].row) == 3


def test_a_hook_at_the_end_of_a_mapped_line_is_dropped():
    line = [(0, 0), (400, 0), (380, 1)]  # doubles back for less than the channel's width
    assert rc.without_hooks(line, 50) == [(0, 0), (400, 0)]
    assert rc.without_hooks(line[::-1], 50) == [(400, 0), (0, 0)]
    assert rc.without_hooks([(0, 0), (400, 0), (440, 10)], 50) == [(0, 0), (400, 0), (440, 10)]  # a gentle bend stays
    mesh = _joined(_canal(), _line([(50, 500), (510, 500), (492, 500)], 50, "Ditch"))
    assert not any("triangles fill the gap" in w for w in mesh.warnings)


@pytest.mark.parametrize("sizes", [(150.0, 45.0), (300.0, 75.0)])
def test_a_bend_too_sharp_for_the_cells_is_rounded(sizes):
    bend = _line([(480, 980), (700, 480), (400, 60)], 80, "Bend", across=3)
    mesh = _joined(bend, max_size=sizes[0], min_size=sizes[1])
    assert len(mesh.quads) > 20
    # Only near the bend: well away from it the channel is where it was drawn.
    v = mesh.vertices
    assert min(math.dist(p[:2], (480, 980)) for p in v) < 45 and min(math.dist(p[:2], (400, 60)) for p in v) < 45


def test_two_channels_that_make_a_corner_join():
    mesh = _joined(_line([(100, 500), (510, 500)], 60, "West", across=3), _line([(500, 510), (500, 950)], 40, "North"))
    assert not any("triangles fill the gap" in w for w in mesh.warnings)


def test_cells_too_wide_to_join_are_explained():
    mesh = _joined(_line([(500, 0), (500, 1000)], 320, "Wide", across=3), _slanted(0), max_size=100.0, min_size=45.0)
    assert any("more cells across" in w and "Wide" in w for w in mesh.warnings)
