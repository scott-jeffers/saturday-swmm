"""Cross-section along a line, and water in an area, on the 2D surface."""

from __future__ import annotations

from pathlib import Path

import h5py
import numpy as np
from pyproj import Transformer

from app.services.inp_model_service import inp_model_service
from app.services.twod_mesh_service import twod_mesh_service
from app.services.twod_section_service import TwoDSectionService, _points_in_polygon
from tests.test_twod_mesh import MINI_INP

TO_WGS = Transformer.from_crs("EPSG:3857", "EPSG:4326", always_xy=True)


def _wgs(pts):
    return [list(TO_WGS.transform(x, y)) for x, y in pts]


def _mini(tmp_path: Path) -> Path:
    inp = tmp_path / "mini.inp"
    inp.write_text(MINI_INP, encoding="utf-8")
    inp_model_service.invalidate()
    twod_mesh_service.invalidate()
    return inp


def test_points_in_polygon():
    ring = np.array([[0, 0], [2, 0], [2, 2], [0, 2]], dtype=float)
    inside = _points_in_polygon(np.array([1.0, 3.0, 0.5]), np.array([1.0, 1.0, 1.9]), ring)
    assert inside.tolist() == [True, False, True]


def test_section_samples_ground_from_the_vertices(tmp_path: Path):
    inp = _mini(tmp_path)
    r = TwoDSectionService().section(inp, _wgs([(0.05, 0.5), (0.95, 0.5)]), "EPSG:3857", None)
    assert r["unit"] == "m" and abs(r["length"] - 0.9) < 1e-6
    assert all(f in (0, 1) for f in r["face"])
    # Ground between the corners' heights (1.0 to 1.2), and both cells' beds reported.
    assert all(1.0 - 1e-9 <= g <= 1.2 + 1e-9 for g in r["ground"])
    assert set(r["face_bed"]) == {"0", "1"}
    assert r["max_depth"] == {}


def test_region_adds_up_water_in_the_cells_inside(tmp_path: Path):
    inp = _mini(tmp_path)
    h5 = tmp_path / "mini.2d.h5"
    with h5py.File(h5, "w") as f:
        f["Mesh2_face_depth"] = np.array([[0.0, 0.0], [0.2, 0.0], [0.4, 0.1]], dtype="f4")
        f["Mesh2_face_area"] = np.array([0.5, 0.5], dtype="f8")
        f["time"] = np.array([0.0, 1 / 24, 2 / 24])
    # Only cell 0's centre (1/3, 1/3) is inside this box.
    ring = _wgs([(0.0, 0.0), (0.45, 0.0), (0.45, 0.45), (0.0, 0.45)])
    r = TwoDSectionService().region(inp, ring, "EPSG:3857", h5)
    assert r["cells"] == 1
    assert r["volume"] == [0.0, 0.1, 0.2]
    assert r["deepest"] == [0.0, 0.2, 0.4]
    assert r["peak_period"] == 2
    assert r["times"][1] == "01:00:00"
