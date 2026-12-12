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
        assert len(body) == F * N * (4 + 8 + 1)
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
