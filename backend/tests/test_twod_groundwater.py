"""Groundwater under the 2D mesh (OpenSWMM 6 [2D_AQUIFER]): variables, units and the report."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

h5py = pytest.importorskip("h5py")

from app.services.rpt_service import parse_report
from app.services.twod_output_service import TwoDOutputService


def _write_gw_h5(path: Path, *, us: bool) -> None:
    """Three periods, two cells; the file is SI like the engine's."""
    table = np.array([[9.0, 8.0], [9.5, 8.2], [10.0, 8.1]], dtype=np.float32)  # m
    with h5py.File(path, "w") as f:
        f.create_dataset("Mesh2_face_depth", data=np.zeros((3, 2), dtype=np.float32))
        f.create_dataset("time", data=np.arange(3, dtype=np.float64) / 24)
        f.create_dataset("Mesh2_face_z", data=np.array([10.0, 12.0]))
        f.create_dataset("Mesh2_face_area", data=np.array([100.0, 50.0]))
        f.create_dataset("Mesh2_face_gw_table_elev", data=table)
        f.create_dataset("Mesh2_face_gw_hg", data=table - 5)
        f.create_dataset("Mesh2_face_gw_infil_in", data=np.full((3, 2), 1e-6, dtype=np.float32))
        f.create_dataset("Mesh2_face_gw_dunne", data=np.array([[0, 0], [0, 0], [1e-4, 0]], dtype=np.float32))
        f.create_dataset("Mesh2_face_gw_node_exchange", data=np.zeros((3, 2), dtype=np.float32))
        crs = f.create_dataset("crs", data=0)
        crs.attrs["metres_per_model_unit"] = 0.3048 if us else 1.0


def _vals(snap) -> np.ndarray:
    return np.frombuffer(snap.body, dtype=np.float32)


def test_groundwater_variables_listed_in_model_units(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "us.2d.h5"
    _write_gw_h5(h5, us=True)
    try:
        units = {v.id: v.unit for v in svc.metadata(h5).variables}
        assert units["depth"] == "m"
        assert units["gw_depth"] == "ft" and units["gw_rise"] == "ft"
        assert units["gw_dunne"] == "in/hr" and units["gw_node"] == "ft³/s"
    finally:
        svc.invalidate()


def test_depth_to_water_and_rise(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "si.2d.h5"
    _write_gw_h5(h5, us=False)
    try:
        assert _vals(svc.snapshot_binary(h5, 0, variable="gw_depth")) == pytest.approx([1.0, 4.0])
        assert _vals(svc.snapshot_binary(h5, 2, variable="gw_rise")) == pytest.approx([1.0, 0.1], abs=1e-5)
        # Depth to water's peak view is the shallowest it got; the others are maxima.
        assert _vals(svc.envelope_binary(h5, variable="gw_depth")) == pytest.approx([0.0, 3.8], abs=1e-5)
        assert _vals(svc.envelope_binary(h5, variable="gw_rise")) == pytest.approx([1.0, 0.2], abs=1e-5)
        series = svc.face_series(h5, 1, variable="gw_rise")
        assert series.unit == "m" and series.values == pytest.approx([0.0, 0.2, 0.1], abs=1e-5)
    finally:
        svc.invalidate()


def test_surfacing_is_a_rate_per_cell_area(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "us.2d.h5"
    _write_gw_h5(h5, us=True)
    try:
        snap = svc.snapshot_binary(h5, 2, variable="gw_dunne")
        # 1e-4 m³/s over 100 m² = 1e-6 m/s = 0.1417 in/hr
        assert snap.unit == "in/hr"
        assert _vals(snap)[0] == pytest.approx(1e-6 * 3600 / 0.0254, rel=1e-4)
        assert _vals(svc.snapshot_binary(h5, 0, variable="gw_depth")) == pytest.approx([1 / 0.3048, 4 / 0.3048], rel=1e-5)
    finally:
        svc.invalidate()


def test_no_groundwater_without_an_aquifer(tmp_path: Path):
    svc = TwoDOutputService()
    h5 = tmp_path / "plain.2d.h5"
    with h5py.File(h5, "w") as f:
        f.create_dataset("Mesh2_face_depth", data=np.zeros((2, 3), dtype=np.float32))
    try:
        assert [v.id for v in svc.metadata(h5).variables] == ["depth"]
        # An unknown or missing variable falls back to depth, as before.
        assert svc.snapshot_binary(h5, 0, variable="gw_depth").variable == "depth"
    finally:
        svc.invalidate()


REPORT_2D = """
  **************************        Volume        Volume
  2D Surface Routing Continuity  cubic meters      10^6 ltr
  **************************     ---------     ---------
  Rainfall Inflow ..........     11040.172        11.040
  Infiltration Loss ........      7910.247         7.910
  Continuity Error (%) .....         0.000


  **************************        Volume        Volume
  2D Aquifer Continuity          cubic meters      10^6 ltr
  **************************     ---------     ---------
  Initial Stored Volume ....   4097529.851      4097.530
  Saturation Excess Return .         0.245         0.000
  Final Stored Volume ......   4105003.954      4105.004
    (Recharge, internal) ...       224.912         0.225
  Continuity Error (%) .....         0.000
"""


def test_report_has_the_2d_continuity_blocks():
    blocks = {b["title"]: b for b in parse_report(REPORT_2D)["continuity"]}
    surface = blocks["2D Surface Routing Continuity"]
    assert surface["units"] == ["cubic meters", "10^6 ltr"]
    aquifer = blocks["2D Aquifer Continuity"]
    assert [r[0] for r in aquifer["rows"]] == [
        "Initial Stored Volume", "Saturation Excess Return", "Final Stored Volume",
        "(Recharge, internal)", "Continuity Error (%)",
    ]
    assert aquifer["rows"][1][1] == 0.245
