"""Water quality carried on the 2D mesh (OpenSWMM 6 2D transport): the "wq" surface variable."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

h5py = pytest.importorskip("h5py")

from app.services.twod_output_service import TwoDOutputService


def _write_wq_h5(path: Path) -> None:
    """Three periods, two cells, one species laid out as the engine writes it: [time, species, face]."""
    conc = np.array([[[0.0, 0.0]], [[0.5, 1e-7]], [[0.2, 3e-6]]], dtype=np.float32)
    with h5py.File(path, "w") as f:
        f.create_dataset("Mesh2_face_depth", data=np.ones((3, 2), dtype=np.float32))
        f.create_dataset("time", data=np.arange(3, dtype=np.float64) / 24)
        ds = f.create_dataset("Mesh2_face_species_conc", data=conc)
        ds.attrs["species_names"] = np.bytes_(b"Piney_Point")
        ds.attrs["species_units"] = np.bytes_(b"MG/L")


def _vals(snap) -> np.ndarray:
    return np.frombuffer(snap.body, dtype=np.float32)


def test_water_quality_listed_by_pollutant_name(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "wq.2d.h5"
    _write_wq_h5(h5)
    try:
        wq = next(v for v in svc.metadata(h5).variables if v.id == "wq")
        assert (wq.label, wq.unit) == ("Piney_Point", "MG/L")
    finally:
        svc.invalidate()


def test_water_quality_snapshot_envelope_and_series(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "wq.2d.h5"
    _write_wq_h5(h5)
    try:
        assert _vals(svc.snapshot_binary(h5, 1, variable="wq")) == pytest.approx([0.5, 1e-7])
        assert _vals(svc.envelope_binary(h5, variable="wq")) == pytest.approx([0.5, 3e-6])
        # Tiny concentrations survive the JSON routes (significant figures, not decimals).
        assert svc.snapshot(h5, 2, variable="wq").values == pytest.approx([0.2, 3e-6])
        series = svc.face_series(h5, 1, variable="wq")
        assert series.unit == "MG/L" and series.values == pytest.approx([0.0, 1e-7, 3e-6])
    finally:
        svc.invalidate()


def test_no_water_quality_without_species(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "dry.2d.h5"
    with h5py.File(h5, "w") as f:
        f.create_dataset("Mesh2_face_depth", data=np.ones((2, 2), dtype=np.float32))
    try:
        assert "wq" not in {v.id for v in svc.metadata(h5).variables}
        # Asking for it anyway falls back to depth, as for any unknown variable.
        assert svc.snapshot_binary(h5, 0, variable="wq").variable == "depth"
    finally:
        svc.invalidate()
