"""Ensure periods() never materializes a large Mesh2_face_depth cube."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest

from app.services.twod_output_service import TwoDOutputService


def test_periods_omits_peak_when_max_depth_missing(monkeypatch: pytest.MonkeyPatch):
    svc = TwoDOutputService()

    class FakeDepth:
        shape = (10_000, 50_000)  # huge on purpose

        def __getitem__(self, key):
            raise AssertionError("Mesh2_face_depth must not be fully sliced for periods()")

    handle = {
        "Mesh2_face_depth": FakeDepth(),
        # no Mesh2_face_max_depth
    }

    monkeypatch.setattr(svc, "_open", lambda path: handle)
    monkeypatch.setattr(svc, "_period_count", lambda h: 10_000)
    monkeypatch.setattr(svc, "_time_labels", lambda h, n: ([str(i) for i in range(n)], list(range(n))))

    resp = svc.periods(Path("fake.2d.h5"))
    assert resp.period_count == 10_000
    assert resp.peak_depth_max is None


def test_envelope_chunked_path_never_full_slice(monkeypatch: pytest.MonkeyPatch):
    svc = TwoDOutputService()
    import numpy as np

    n_periods, n_faces = 64, 8
    data = np.arange(n_periods * n_faces, dtype=np.float32).reshape(n_periods, n_faces)

    class FakeDs:
        shape = (n_periods, n_faces)
        dtype = np.dtype("float32")

        def __getitem__(self, key):
            # Allow row / chunk slices only — reject bare [:]
            if key == slice(None) or key == ():
                raise AssertionError("full ds[:] not allowed for large envelope")
            return data[key]

    handle = {
        "Mesh2_face_depth": FakeDs(),
        "Mesh2_face_vx": FakeDs(),  # unused
    }
    # Force large-file path
    monkeypatch.setattr(
        "app.services.twod_output_service._dataset_size_bytes",
        lambda ds: 200 * 1024 * 1024,
    )
    monkeypatch.setattr(svc, "_open", lambda path: handle)

    env = svc.envelope_binary(Path("fake.2d.h5"), variable="depth")
    values = np.frombuffer(env.body, dtype=np.float32)
    expected = data.max(axis=0)
    assert np.allclose(values, expected)


def test_periods_flood_peak_is_largest_flooded_area(monkeypatch: pytest.MonkeyPatch):
    """Peak is the period with the most flooded ground, not the deepest single cell."""
    import numpy as np

    svc = TwoDOutputService()
    # Period 1: one deep cell (3 m). Period 2: three cells flooded 0.5 m.
    depth = np.array(
        [
            [0.0, 0.0, 0.0, 0.0],
            [3.0, 0.0, 0.0, 0.0],
            [0.5, 0.5, 0.5, 0.0],
            [0.1, 0.1, 0.0, 0.0],
        ],
        dtype=np.float32,
    )

    class Rows:
        shape = depth.shape
        dtype = depth.dtype

        def __getitem__(self, key):
            if not isinstance(key, int):
                raise AssertionError("flood peak must read one period at a time")
            return depth[key]

    handle = {"Mesh2_face_depth": Rows(), "Mesh2_face_area": np.ones(4)}
    monkeypatch.setattr(svc, "_open", lambda path: handle)
    monkeypatch.setattr(svc, "_period_count", lambda h: 4)
    monkeypatch.setattr(svc, "_time_labels", lambda h, n: ([f"t{i}" for i in range(n)], list(range(n))))

    resp = svc.periods(Path("fake.2d.h5"))
    assert resp.peak_period == 2
    assert resp.peak_time == "t2"
    assert resp.peak_flooded_area == pytest.approx(3.0)


def test_periods_flood_peak_falls_back_to_volume(monkeypatch: pytest.MonkeyPatch):
    import numpy as np

    svc = TwoDOutputService()
    depth = np.array([[0.0, 0.0], [0.05, 0.0], [0.1, 0.1], [0.02, 0.0]], dtype=np.float32)

    class Rows:
        shape = depth.shape
        dtype = depth.dtype

        def __getitem__(self, key):
            return depth[key]

    handle = {"Mesh2_face_depth": Rows()}
    monkeypatch.setattr(svc, "_open", lambda path: handle)
    monkeypatch.setattr(svc, "_period_count", lambda h: 4)
    monkeypatch.setattr(svc, "_time_labels", lambda h, n: ([f"t{i}" for i in range(n)], list(range(n))))

    resp = svc.periods(Path("fake.2d.h5"))
    assert resp.peak_period == 2
