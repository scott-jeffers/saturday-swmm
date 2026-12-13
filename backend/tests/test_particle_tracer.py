"""Spill tracking on saved 2D results: the particle solver and its service."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from app.services.particle_tracer import (
    ACTIVE,
    EXITED_EDGE,
    PENDING,
    STRANDED,
    UNPLACED,
    Dispersion,
    Release,
    TraceSettings,
    TracerMesh,
    run_trace,
)


def strip_mesh(nx: int = 40, ny: int = 4, dx: float = 10.0) -> TracerMesh:
    """A channel nx·dx long and ny·dx wide, each square split into two triangles."""
    xs, ys = np.meshgrid(np.arange(nx + 1) * dx, np.arange(ny + 1) * dx, indexing="ij")
    xy = np.stack([xs.ravel(), ys.ravel()], axis=1)
    vid = lambda i, j: i * (ny + 1) + j  # noqa: E731
    tris = []
    for i in range(nx):
        for j in range(ny):
            a, b, c, d = vid(i, j), vid(i + 1, j), vid(i + 1, j + 1), vid(i, j + 1)
            tris += [(a, b, c), (a, c, d)]
    return TracerMesh(xy, np.array(tris))


def uniform_flux(mesh: TracerMesh, u: float, v: float, h: float) -> np.ndarray:
    """Outward edge flux (m³/s) of a uniform flow (u, v) at depth h. Edge e is opposite corner e."""
    out = np.zeros((mesh.triangle_count, 3))
    P = mesh.xy[mesh.tri]
    C = P.mean(axis=1)
    for e in range(3):
        a, b = P[:, (e + 1) % 3], P[:, (e + 2) % 3]
        t = b - a
        n = np.stack([t[:, 1], -t[:, 0]], axis=1)  # length-scaled normal
        mid = (a + b) / 2
        n *= np.sign(np.einsum("nd,nd->n", n, mid - C))[:, None]
        out[:, e] = h * (n[:, 0] * u + n[:, 1] * v)
    return out


def frames_of(mesh, fluxes, depth=1.0):
    d = np.full(mesh.triangle_count, depth)
    return lambda k: (d, fluxes[k], None)


def test_mesh_neighbours_are_symmetric():
    m = strip_mesh(5, 3)
    for t in range(m.triangle_count):
        for e in range(3):
            nb = m.nbr[t, e]
            if nb >= 0:
                assert m.nbr[nb, m.entry[t, e]] == t
    # A 5x3 grid of squares has 2*(5+3) boundary edges.
    assert int((m.nbr < 0).sum()) == 16


def test_uniform_flow_carries_particles_its_speed_times_time():
    m = strip_mesh()
    f = uniform_flux(m, 0.1, 0.0, 1.0)
    times = np.arange(0, 1201, 300.0)  # 20 minutes in 5-minute frames
    res = run_trace(
        m, times, frames_of(m, [f] * len(times)),
        Release(points=np.array([[20.0, 20.0]]), particles=50),
        TraceSettings(dispersion=Dispersion(kind="none")),
    )
    assert (res.state[-1] == ACTIVE).all()
    # 0.1 m/s for 1200 s: 120 m downstream, no sideways drift.
    np.testing.assert_allclose(res.pos[-1, :, 0], 140.0, atol=1e-6)
    np.testing.assert_allclose(res.pos[-1, :, 1], 20.0, atol=1e-6)
    np.testing.assert_allclose(res.pos[2, :, 0], 80.0, atol=1e-6)


def test_particles_leave_through_the_open_outflow_edge():
    m = strip_mesh()
    f = uniform_flux(m, 0.5, 0.0, 1.0)
    times = np.arange(0, 1201, 300.0)
    res = run_trace(
        m, times, frames_of(m, [f] * len(times)),
        Release(points=np.array([[300.0, 20.0]]), particles=40),
        TraceSettings(dispersion=Dispersion(kind="none")),
    )
    # 100 m to the outlet at 0.5 m/s: gone after 200 s, so by the first frame after it.
    assert (res.state[1] == EXITED_EDGE).all()
    assert sum(res.edge_exits.values()) == 40


def test_a_tide_brings_the_spill_back():
    """Flood then ebb of the same strength: the cloud returns to where it started."""
    m = strip_mesh()
    times = np.arange(0, 2401, 300.0)
    ebb = uniform_flux(m, 0.1, 0.0, 1.0)
    flood = uniform_flux(m, -0.1, 0.0, 1.0)
    # Piecewise-linear in time between frames: +u for 0-1200 s, -u for 1200-2400 s,
    # with the turn of the tide inside the 1200 s frame on both sides.
    fluxes = [ebb, ebb, ebb, ebb, ebb * 0, flood, flood, flood, flood]
    res = run_trace(
        m, times, frames_of(m, fluxes),
        Release(points=np.array([[200.0, 20.0]]), particles=20),
        TraceSettings(dispersion=Dispersion(kind="none")),
    )
    peak = res.pos[4, :, 0].mean()
    assert peak > 290.0  # carried downstream first
    np.testing.assert_allclose(res.pos[-1, :, 0], 200.0, atol=1e-6)


def test_dispersion_spreads_but_walls_hold():
    m = strip_mesh(20, 4)
    zero = np.zeros((m.triangle_count, 3))
    times = np.arange(0, 3601, 600.0)
    res = run_trace(
        m, times, frames_of(m, [zero] * len(times)),
        Release(points=np.array([[100.0, 20.0]]), particles=400),
        TraceSettings(dispersion=Dispersion(kind="constant", longitudinal=0.05, transverse=0.05), seed=3),
    )
    p = res.pos[-1]
    assert (res.state[-1] == ACTIVE).all()  # still water: nothing leaves
    assert p[:, 1].min() >= -1e-9 and p[:, 1].max() <= 40 + 1e-9
    # Unbounded along the channel: variance 2·D·t = 360 m².
    assert np.var(p[:, 0]) == pytest.approx(360.0, rel=0.25)


def test_dry_cells_strand_and_late_releases_wait():
    m = strip_mesh(10, 2)
    times = np.array([0.0, 600.0, 1200.0])
    f = uniform_flux(m, 0.05, 0.0, 1.0)
    d_dry = np.zeros(m.triangle_count)
    res = run_trace(
        m, times, lambda k: (d_dry, f, None),
        Release(points=np.array([[20.0, 10.0], [999.0, 999.0]]), start=300.0, particles=10),
        TraceSettings(dispersion=Dispersion(kind="none"), max_step=600.0),
    )
    assert (res.state[0][::2] == PENDING).all()
    assert (res.state[1][::2] == STRANDED).all()
    np.testing.assert_allclose(res.pos[-1, ::2], [[20.0, 10.0]] * 5)  # dry ground holds them
    assert (res.state[:, 1::2] == UNPLACED).all()  # the second point is off the mesh


@pytest.fixture
def mini_results(tmp_path: Path) -> Path:
    h5py = pytest.importorskip("h5py")
    m = strip_mesh(30, 3)
    f = uniform_flux(m, 0.2, 0.0, 0.5)
    n = 7
    path = tmp_path / "mini.2d.h5"
    with h5py.File(path, "w") as h:
        h["Mesh2_node_x"] = m.xy[:, 0]
        h["Mesh2_node_y"] = m.xy[:, 1]
        h["Mesh2_face_nodes"] = m.tri.astype(np.int32)
        h["Mesh2_face_depth"] = np.full((n, m.triangle_count), 0.5, dtype=np.float32)
        h["Mesh2_edge_flux"] = np.repeat(f[None].astype(np.float32), n, axis=0)
        h["time"] = 45000.0 + np.arange(n) * 300.0 / 86400.0
        crs = h.create_dataset("crs", data=0)
        crs.attrs["metres_per_model_unit"] = 0.3048
    return path


def test_service_runs_and_packs_frames(mini_results: Path):
    from app.services.particle_trace_service import ParticleTraceService
    from app.services.twod_output_service import twod_output_service

    svc = ParticleTraceService()
    try:
        # 30 m, 15 m in metres is (98.4, 49.2) in the model's feet.
        s = svc.run(mini_results, points=[(30 / 0.3048, 15 / 0.3048)], start_sec=0, duration_sec=0, particles=25, dispersion="none")
        assert s["frame_count"] == 7 and s["particle_count"] == 25
        assert s["counts"]["active"][0] == 25
        # 270 m to the outlet at 0.2 m/s: everything has left by 1800 s.
        assert s["counts"]["exited_edge"][-1] == 25
        assert s["first_exit_sec"] == pytest.approx(1500.0)
        body = svc.frames_binary(mini_results)
        F, N = 7, 25
        assert len(body) == F * N * (4 + 8 + 1 + 8)
        tri = np.frombuffer(body[: F * N * 4], dtype="<i4").reshape(F, N)
        w = np.frombuffer(body[F * N * 4 : F * N * 12], dtype="<f4").reshape(F, N, 2)
        assert (tri[0] >= 0).all() and (tri[-1] == -1).all()
        assert ((w[0] >= -1e-6) & (w[0].sum(axis=1)[:, None] <= 1 + 1e-6)).all()
    finally:
        twod_output_service.invalidate()


def test_service_refuses_results_without_edge_flows(mini_results: Path):
    import h5py
    from fastapi import HTTPException

    from app.services.particle_trace_service import ParticleTraceService
    from app.services.twod_output_service import twod_output_service

    with h5py.File(mini_results, "a") as h:
        del h["Mesh2_edge_flux"]
    try:
        with pytest.raises(HTTPException) as e:
            ParticleTraceService().run(mini_results, points=[(1, 1)], start_sec=0, duration_sec=0, particles=5, dispersion="none")
        assert e.value.status_code == 400
        assert "REPORT_2D_VARIABLES" in e.value.detail
    finally:
        twod_output_service.invalidate()


# ---------------------------------------------------------------------------
# The pipes
# ---------------------------------------------------------------------------

from app.services.particle_tracer import EXITED_OUTFALL, IN_PIPES  # noqa: E402
from app.services.pipe_tracer import PipeFrame, PipeNetwork  # noqa: E402


def chain(lengths=(100.0, 100.0), cells=None) -> PipeNetwork:
    """A → B → … → O (an outfall), along y = 20 on the strip mesh."""
    k = len(lengths)
    xs = np.concatenate([[10.0], 10.0 + np.cumsum(lengths)])
    xy = np.stack([xs, np.full(k + 1, 20.0)], axis=1)
    return PipeNetwork(
        node_ids=[f"N{i}" for i in range(k + 1)],
        link_ids=[f"L{i}" for i in range(k)],
        link_from=np.arange(k),
        link_to=np.arange(1, k + 1),
        length=np.array(lengths),
        outfall=np.array([False] * k + [True]),
        node_xy=xy,
        link_paths=[xy[i : i + 2] for i in range(k)],
        node_cells=cells or {},
        cell_nodes={},
    )


def still_surface(m: TracerMesh, n_frames: int):
    zero = np.zeros((m.triangle_count, 3))
    d = np.ones(m.triangle_count)
    return lambda k: (d, zero, None)


def test_a_spill_in_a_manhole_rides_the_pipes_to_the_outfall():
    m = strip_mesh()
    net = chain()
    times = np.arange(0, 601, 100.0)
    pf = PipeFrame(flow=np.array([1.0, 1.0]), speed=np.array([0.5, 0.5]), volume=np.zeros(3))
    res = run_trace(
        m, times, still_surface(m, len(times)),
        Release(points=np.zeros((0, 2)), node=0, particles=10),
        TraceSettings(dispersion=Dispersion(kind="none")),
        network=net, pipe_frame=lambda k: pf,
    )
    # 100 m at 0.5 m/s: halfway down the first pipe at 100 s, at the outfall after 400 s.
    assert (res.state[1] == IN_PIPES).all()
    np.testing.assert_allclose(res.pipe_pos[1, :, 0], 60.0)
    assert (res.state[3] == IN_PIPES).all() and (res.state[4] == EXITED_OUTFALL).all()
    assert res.outfall_exits == {2: 10}


def test_flow_splits_at_a_junction_in_proportion():
    m = strip_mesh()
    xy = np.array([[10.0, 20.0], [60.0, 10.0], [60.0, 30.0]])
    net = PipeNetwork(
        node_ids=["A", "O1", "O2"], link_ids=["a", "b"],
        link_from=np.array([0, 0]), link_to=np.array([1, 2]), length=np.array([50.0, 50.0]),
        outfall=np.array([False, True, True]), node_xy=xy, link_paths=[xy[[0, 1]], xy[[0, 2]]],
    )
    pf = PipeFrame(flow=np.array([3.0, 1.0]), speed=np.array([1.0, 1.0]), volume=np.zeros(3))
    times = np.array([0.0, 300.0])
    res = run_trace(
        m, times, still_surface(m, 2), Release(points=np.zeros((0, 2)), node=0, particles=2000),
        TraceSettings(dispersion=Dispersion(kind="none"), seed=5), network=net, pipe_frame=lambda k: pf,
    )
    assert (res.state[-1] == EXITED_OUTFALL).all()
    assert res.outfall_exits[1] / 2000 == pytest.approx(0.75, abs=0.03)


def test_a_full_storage_unit_holds_particles_for_volume_over_outflow():
    m = strip_mesh()
    net = chain(lengths=(1e-3, 1e-3))  # all the time is spent mixing in N0
    vol = np.array([600.0, 0.0, 0.0])  # 600 m³ draining at 1 m³/s: mean stay 600 s
    pf = PipeFrame(flow=np.array([1.0, 1.0]), speed=np.array([1.0, 1.0]), volume=vol)
    times = np.arange(0, 3001, 600.0)
    res = run_trace(
        m, times, still_surface(m, len(times)), Release(points=np.zeros((0, 2)), node=0, particles=4000),
        TraceSettings(dispersion=Dispersion(kind="none"), seed=2), network=net, pipe_frame=lambda k: pf,
    )
    left = (res.state == EXITED_OUTFALL).mean(axis=1)
    np.testing.assert_allclose(left, 1 - np.exp(-times / 600.0), atol=0.03)


def test_a_surcharged_manhole_puts_the_spill_on_the_street():
    m = strip_mesh()
    cell = int(m.locate(np.array([[110.0, 20.0]]))[0])
    net = chain(cells={1: np.array([cell])})
    zero = np.zeros((m.triangle_count, 3))
    d = np.ones(m.triangle_count)
    up = np.zeros(m.triangle_count)
    up[cell] = 1.0 / m.area[cell]  # 1 m³/s out of N1 onto its cell
    pf = PipeFrame(flow=np.array([1.0, 0.0]), speed=np.array([1.0, 0.0]), volume=np.zeros(3))
    times = np.arange(0, 301, 100.0)
    res = run_trace(
        m, times, lambda k: (d, zero, up), Release(points=np.zeros((0, 2)), node=0, particles=20),
        TraceSettings(dispersion=Dispersion(kind="none")), network=net, pipe_frame=lambda k: pf,
    )
    assert (res.state[-1] == ACTIVE).all()
    assert (res.tri[-1] == cell).all()


def test_a_culvert_ending_in_an_outfall_on_the_mesh_hands_the_spill_back_to_the_creek():
    m = strip_mesh()
    cell = int(m.locate(np.array([[210.0, 20.0]]))[0])
    net = chain(cells={2: np.array([cell])})  # the outfall O discharges onto its cell
    zero = np.zeros((m.triangle_count, 3))
    d = np.ones(m.triangle_count)
    up = np.zeros(m.triangle_count)
    up[cell] = 1.0 / m.area[cell]
    pf = PipeFrame(flow=np.array([1.0, 1.0]), speed=np.array([1.0, 1.0]), volume=np.zeros(3))
    times = np.arange(0, 401, 100.0)
    res = run_trace(
        m, times, lambda k: (d, zero, up), Release(points=np.zeros((0, 2)), node=0, particles=20),
        TraceSettings(dispersion=Dispersion(kind="none")), network=net, pipe_frame=lambda k: pf,
    )
    # 200 m of pipe at 1 m/s, then back on the surface below the culvert, not out of the model.
    assert (res.state[-1] == ACTIVE).all()
    assert (res.tri[-1] == cell).all()
    assert res.outfall_exits == {}


def test_an_inlet_takes_surface_water_into_the_pipes():
    m = strip_mesh()
    cell = int(m.locate(np.array([[10.0, 20.0]]))[0])
    net = chain()
    net.cell_nodes = {cell: np.array([0])}
    zero = np.zeros((m.triangle_count, 3))
    d = np.full(m.triangle_count, 0.1)
    sink = np.zeros(m.triangle_count)
    sink[cell] = -0.01  # m/s: drains a 0.1 m film in about 10 s
    pf = PipeFrame(flow=np.array([1.0, 1.0]), speed=np.array([1.0, 1.0]), volume=np.zeros(3))
    times = np.arange(0, 601, 100.0)
    res = run_trace(
        m, times, lambda k: (d, zero, sink), Release(points=np.array([[10.0, 20.0]]), particles=50),
        TraceSettings(dispersion=Dispersion(kind="none"), seed=4), network=net, pipe_frame=lambda k: pf,
    )
    assert (res.state[-1] == EXITED_OUTFALL).all()


def test_spreading_in_a_pipe_follows_taylor_dispersion():
    m = strip_mesh()
    net = chain(lengths=(1000.0,))
    net.depth = np.array([1.0])
    times = np.arange(0, 401, 100.0)
    pf = PipeFrame(flow=np.array([1.0]), speed=np.array([1.0]), volume=np.zeros(2))
    res = run_trace(
        m, times, still_surface(m, len(times)),
        Release(points=np.zeros((0, 2)), node=0, particles=4000),
        TraceSettings(dispersion=Dispersion(kind="elder"), seed=3),
        network=net, pipe_frame=lambda k: pf,
    )
    x = res.pipe_pos[-1, :, 0]
    # D = 0.25 · 1 m · 1 m/s; after 400 s the cloud is centred 400 m on with σ = √(2·D·t) ≈ 14 m.
    assert x.mean() == pytest.approx(410.0, abs=1.5)
    assert x.std() == pytest.approx(np.sqrt(2 * 0.25 * 400), rel=0.1)


def test_a_2d_run_asks_for_the_coupling_flows_unless_the_model_chose():
    from app.services.twod_coupling import with_coupling_output

    text = "[OPTIONS]\nFLOW_UNITS CFS\n\n[2D_OPTIONS]\nMESH_FILE a.2dm\nREPORT_2D YES\n\n[JUNCTIONS]\n"
    out, changed = with_coupling_output(text)
    assert changed and "REPORT_2D_VARIABLES    DEFAULT COUPLING\n" in out
    assert out.index("COUPLING") < out.index("[JUNCTIONS]")
    chose = text.replace("REPORT_2D YES", "REPORT_2D YES\nREPORT_2D_VARIABLES DEPTH")
    assert with_coupling_output(chose) == (chose, False)
    assert with_coupling_output(text.replace("REPORT_2D YES", "REPORT_2D NO"))[1] is False
    assert with_coupling_output("[OPTIONS]\n")[1] is False


def test_the_tide_carries_a_spill_at_an_outfall_up_the_pipe():
    m = strip_mesh()
    net = chain()
    times = np.arange(0, 301, 100.0)
    # Flow runs inland, outfall → N0: a spill at the outfall rides up the pipes instead of leaving.
    pf = PipeFrame(flow=np.array([-1.0, -1.0]), speed=np.array([1.0, 1.0]), volume=np.zeros(3))
    res = run_trace(
        m, times, still_surface(m, len(times)),
        Release(points=np.zeros((0, 2)), node=2, particles=5),
        TraceSettings(dispersion=Dispersion(kind="none")),
        network=net, pipe_frame=lambda k: pf,
    )
    assert (res.state[1] == IN_PIPES).all()
    np.testing.assert_allclose(res.pipe_pos[1, :, 0], 110.0)  # 100 m up from the outfall at x = 210
    assert res.outfall_exits == {}
    # With the flow going out to sea it leaves at once.
    pf_out = PipeFrame(flow=np.array([1.0, 1.0]), speed=np.array([1.0, 1.0]), volume=np.zeros(3))
    res = run_trace(
        m, times, still_surface(m, len(times)),
        Release(points=np.zeros((0, 2)), node=2, particles=5),
        TraceSettings(dispersion=Dispersion(kind="none")),
        network=net, pipe_frame=lambda k: pf_out,
    )
    assert res.outfall_exits == {2: 5}
