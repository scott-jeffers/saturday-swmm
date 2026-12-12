"""Water speed, depth × velocity and the AIDR flood hazard class from a 2D run."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

h5py = pytest.importorskip("h5py")

from app.services.twod_output_service import TwoDOutputService, hazard_class


def _write(path: Path, *, us: bool) -> None:
    depth = np.array([[0.0, 0.2, 1.0], [0.005, 0.4, 3.0]], dtype=np.float32)  # m
    vx = np.array([[1.0, 0.6, 0.3], [2.0, 0.6, 0.6]], dtype=np.float32)  # m/s
    vy = np.array([[0.0, 0.8, 0.0], [0.0, 0.8, 0.8]], dtype=np.float32)
    with h5py.File(path, "w") as f:
        f.create_dataset("Mesh2_face_depth", data=depth)
        f.create_dataset("Mesh2_face_vx", data=vx)
        f.create_dataset("Mesh2_face_vy", data=vy)
        f.create_dataset("time", data=np.arange(2, dtype=np.float64) / 24)
        crs = f.create_dataset("crs", data=0)
        crs.attrs["metres_per_model_unit"] = 0.3048 if us else 1.0


def _vals(snap) -> np.ndarray:
    return np.frombuffer(snap.body, dtype=np.float32)


def test_hazard_classes_follow_the_aidr_curves():
    d = [0.0, 0.2, 0.4, 1.0, 0.25, 1.5, 3.0, 5.0]
    v = [0.0, 1.0, 1.0, 0.3, 2.5, 0.6, 1.0, 0.0]
    assert list(hazard_class(d, v)) == [0, 1, 2, 3, 5, 4, 5, 6]


def test_speed_dv_and_hazard_in_model_units(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "us.2d.h5"
    _write(h5, us=True)
    try:
        units = {v.id: v.unit for v in svc.metadata(h5).variables}
        assert units["speed"] == "ft/s" and units["dv"] == "ft²/s" and units["hazard"] == ""
        speed = svc.snapshot_binary(h5, 0, variable="speed")
        # A dry cell has no speed even when the engine left a velocity there.
        assert _vals(speed) == pytest.approx([0.0, 1.0 / 0.3048, 0.3 / 0.3048], rel=1e-5)
        dv = svc.snapshot_binary(h5, 1, variable="dv")
        assert _vals(dv) == pytest.approx([0.0, 0.4 * 1.0 / 0.3048**2, 3.0 * 1.0 / 0.3048**2], rel=1e-5)
        assert list(_vals(svc.snapshot_binary(h5, 1, variable="hazard"))) == [0, 2, 5]
        # The peak view is each cell's worst class over the run.
        assert list(_vals(svc.envelope_binary(h5, variable="hazard"))) == [0, 2, 5]
        assert svc.face_series(h5, 2, variable="hazard").values == [3.0, 5.0]
    finally:
        svc.invalidate()
