"""
Read OpenSWMM 2D HDF5 results (*.2d.h5).

OpenSWMM 6.x Default2DOutputPlugin writes a CF-1.11 / UGRID-1.0 file:

  time                     (n_periods,)          days since simulation start
  Mesh2_face_depth         (n_periods, n_faces)  overland depth [m]
  Mesh2_face_head          (n_periods, n_faces)  hydraulic head [m]
  Mesh2_face_vx/vy         (n_periods, n_faces)  cell velocity [m/s]
  Mesh2_face_nodes         (n_faces, 3)          triangle connectivity
  Mesh2_node_x/y/z         (n_nodes,)            mesh vertices
  Mesh2_face_max_depth     (n_faces,)            envelope max depth
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

from app.models.schemas import (
    OutVariableInfo,
    TimeSeriesResponse,
    TwoDMetadata,
    TwoDPeriodsResponse,
    TwoDSnapshotResponse,
)

#: Depth (m) a surface cell must exceed to count as flooded when finding the flood peak.
FLOOD_PEAK_DEPTH_M = 0.15
#: Largest depth cube (bytes) periods() scans, one period at a time, for the flood peak.
FLOOD_PEAK_MAX_BYTES = 1024 * 1024 * 1024

logger = logging.getLogger(__name__)

# Logical variable id -> (dataset path, label, unit)
_VARS: dict[str, tuple[str, str, str]] = {
    "depth": ("Mesh2_face_depth", "Depth", "m"),
    "head": ("Mesh2_face_head", "Head", "m"),
    "vx": ("Mesh2_face_vx", "Velocity X", "m/s"),
    "vy": ("Mesh2_face_vy", "Velocity Y", "m/s"),
    "rainfall": ("Mesh2_face_rainfall", "Rainfall", "m/s"),
    "coupling_flux": ("Mesh2_face_coupling_flux", "Coupling flux", "m/s"),
}

# Groundwater beneath the mesh (OpenSWMM 6 [2D_AQUIFER], hydrology reference ch. 9).
# id -> (datasets read, label, kind). Shown in the model's units: lengths in ft or m,
# per-area rates in in/hr or mm/hr, flows in ft³/s or m³/s. Depth to water table and
# water-table rise are derived from the water-table elevation.
_GW_VARS: dict[str, tuple[tuple[str, ...], str, str]] = {
    "gw_depth": (("Mesh2_face_gw_table_elev", "Mesh2_face_z"), "Depth to water table", "len"),
    "gw_rise": (("Mesh2_face_gw_table_elev",), "Water table rise", "len"),
    "gw_table": (("Mesh2_face_gw_table_elev",), "Water table elevation", "len"),
    "gw_hg": (("Mesh2_face_gw_hg",), "Saturated thickness", "len"),
    "gw_infil": (("Mesh2_face_gw_infil_in",), "Soaking into the ground", "rate"),
    "gw_dunne": (("Mesh2_face_gw_dunne", "Mesh2_face_area"), "Groundwater surfacing", "rate_vol"),
    "gw_node": (("Mesh2_face_gw_node_exchange",), "Seepage into creeks and pipes", "flow"),
    # Derived from depth and velocity (after the OpenSWMM GUI's hazard ideas): water
    # speed, depth × velocity, and the AIDR flood hazard class H1–H6 (0 = dry).
    "speed": (("Mesh2_face_vx", "Mesh2_face_vy", "Mesh2_face_depth"), "Water speed", "vel"),
    "dv": (("Mesh2_face_vx", "Mesh2_face_vy", "Mesh2_face_depth"), "Depth × velocity", "dv"),
    "hazard": (("Mesh2_face_vx", "Mesh2_face_vy", "Mesh2_face_depth"), "Flood hazard", "class"),
}
# Water quality on the surface (OpenSWMM 6 2D transport: [POLLUTANTS] with
# [2D_BOUNDARY_QUALITY] / [2D_INITIAL_QUALITY]). The map offers the first species
# reported, in its own units; the map colours it on a log scale.
_WQ_PATH = "Mesh2_face_species_conc"
WQ_VAR = "wq"



#: Below this depth (m) a cell is dry for speed, depth × velocity and hazard.
HAZARD_DRY_M = 0.01
#: AIDR (2017) Guideline 7-3 flood hazard vulnerability curves: class upper limits as
#: (depth m, velocity m/s, depth × velocity m²/s); past H5 is H6.
HAZARD_LIMITS = ((0.3, 2.0, 0.3), (0.5, 2.0, 0.6), (1.2, 2.0, 0.6), (2.0, 2.0, 1.0), (4.0, 4.0, 4.0))


def hazard_class(depth, speed):
    """AIDR flood hazard class per cell: 0 dry, 1 (H1) … 6 (H6)."""
    import numpy as np

    d = np.asarray(depth, dtype=np.float64)
    v = np.asarray(speed, dtype=np.float64)
    dv = d * v
    out = np.full(d.shape, 6.0)
    for k in range(len(HAZARD_LIMITS) - 1, -1, -1):
        dm, vm, dvm = HAZARD_LIMITS[k]
        out = np.where((d <= dm) & (v <= vm) & (dv <= dvm), k + 1.0, out)
    return np.where(d > HAZARD_DRY_M, out, 0.0)
#: The map's colours read low → high; for depth to water table the shallow end matters,
#: so its peak view is the shallowest it got.
_GW_ENVELOPE_MIN = {"gw_depth"}

# Never load a full time×face cube into RAM above this size (~100 MB float32).
_FULL_LOAD_BYTES_LIMIT = 100 * 1024 * 1024
# Chunk size (periods) for incremental max-over-time when Mesh2_face_max_depth is absent.
_ENVELOPE_CHUNK_PERIODS = 32


def _gw_unit(kind: str, us: bool) -> str:
    return {
        "len": "ft" if us else "m",
        "rate": "in/hr" if us else "mm/hr",
        "rate_vol": "in/hr" if us else "mm/hr",
        "flow": "ft³/s" if us else "m³/s",
        "vel": "ft/s" if us else "m/s",
        "dv": "ft²/s" if us else "m²/s",
        "class": "",
    }[kind]


def _gw_factor(kind: str, us: bool) -> float:
    """SI file value -> display unit."""
    if kind == "len":
        return 1 / 0.3048 if us else 1.0
    if kind in ("rate", "rate_vol"):  # m/s
        return 3600 / 0.0254 if us else 3600 * 1000.0
    if kind == "vel":
        return 1 / 0.3048 if us else 1.0
    if kind == "dv":
        return 1 / 0.3048**2 if us else 1.0
    if kind == "class":
        return 1.0
    return 1 / 0.3048**3 if us else 1.0  # m³/s


@dataclass
class BinarySnapshot:
    """Raw float32 payload + metadata for binary HTTP responses."""

    body: bytes
    triangle_count: int
    period: int
    value_min: float
    value_max: float
    variable: str
    unit: str
    time: Optional[str] = None


def _dataset_size_bytes(ds: Any) -> int:
    try:
        import numpy as np

        dtype = np.dtype(ds.dtype)
        n = int(np.prod(ds.shape))
        return int(n * dtype.itemsize)
    except Exception:
        try:
            shape = ds.shape
            return int(shape[0]) * int(shape[1]) * 4
        except Exception:
            return 0


def _json_values(arr: Any, variable: str) -> list[float]:
    """Values for a JSON response: mm-scale for depths and the like (shrinks JSON and improves
    gzip), significant figures for concentrations, which span many decades."""
    if variable == WQ_VAR:
        return [float(f"{v:.4g}") for v in arr]
    return [round(float(v), 4) for v in arr]


class TwoDOutputService:
    def __init__(self) -> None:
        self._cache_path: Optional[Path] = None
        self._cache_mtime: float = 0.0
        self._cache_handle: Any = None

    def invalidate(self) -> None:
        if self._cache_handle is not None:
            try:
                self._cache_handle.close()
            except Exception:
                pass
        self._cache_path = None
        self._cache_mtime = 0.0
        self._cache_handle = None
        self._cell_of_cache = None

    def _require_h5py(self):
        try:
            import h5py
        except Exception as exc:
            raise HTTPException(
                status_code=500,
                detail=(
                    "2D results unavailable (h5py import failed: "
                    f"{exc}). Restart the backend so h5py loads before OpenSWMM."
                ),
            ) from exc
        return h5py

    def _open(self, h5_path: Optional[Path]):
        if h5_path is None or not h5_path.is_file():
            raise HTTPException(
                status_code=404,
                detail="2D results file not found. Run a simulation with REPORT_2D YES.",
            )
        h5py = self._require_h5py()
        mtime = h5_path.stat().st_mtime
        if (
            self._cache_handle is not None
            and self._cache_path == h5_path
            and abs(self._cache_mtime - mtime) < 1e-9
        ):
            return self._cache_handle
        self.invalidate()
        try:
            handle = h5py.File(str(h5_path), "r", locking=False)
        except TypeError:
            handle = h5py.File(str(h5_path), "r")
        if "Mesh2_face_depth" not in handle:
            handle.close()
            raise HTTPException(
                status_code=400,
                detail="Unrecognized 2D HDF5 layout (missing Mesh2_face_depth).",
            )
        self._cache_path = h5_path
        self._cache_mtime = mtime
        self._cache_handle = handle
        return handle

    def _available_variables(self, handle) -> list[OutVariableInfo]:
        out: list[OutVariableInfo] = []
        for vid, (path, label, unit) in _VARS.items():
            if path in handle:
                out.append(OutVariableInfo(id=vid, label=label, unit=unit))
        wq = self._wq_info(handle)
        if wq:
            out.append(OutVariableInfo(id=WQ_VAR, label=wq[0], unit=wq[1]))
        us = self._is_us(handle)
        for vid, (paths, label, kind) in _GW_VARS.items():
            if all(p in handle for p in paths):
                out.append(OutVariableInfo(id=vid, label=label, unit=_gw_unit(kind, us)))
        return out

    @staticmethod
    def _is_us(handle) -> bool:
        """US customary model? The file is SI; its crs carries the model's length unit."""
        try:
            f = float(handle["crs"].attrs.get("metres_per_model_unit", 1.0))
        except Exception:
            return False
        return abs(f - 0.3048) < 1e-3

    def _gw_rows(self, handle, var_key: str, rows: Any) -> Any:
        """A groundwater variable for the periods ``rows`` (int, slice or ...), in display units.

        Returns a (periods, faces) array for a slice, (faces,) for one period."""
        import numpy as np

        paths, _label, kind = _GW_VARS[var_key]
        us = self._is_us(handle)
        ds = handle[paths[0]]
        if isinstance(rows, tuple):  # (slice, face) for one cell's series
            a = np.asarray(ds[rows], dtype=np.float64)
            face = rows[1]
        else:
            a = np.asarray(ds[rows, :], dtype=np.float64)
            face = slice(None)
        if kind in ("vel", "dv", "class"):
            sel = rows if isinstance(rows, tuple) else (rows, slice(None))
            vy = np.asarray(handle[paths[1]][sel], dtype=np.float64)
            dep = np.asarray(handle[paths[2]][sel], dtype=np.float64)
            speed = np.where(dep > HAZARD_DRY_M, np.hypot(a, vy), 0.0)
            if kind == "vel":
                a = speed
            elif kind == "dv":
                a = dep * speed
            else:
                a = hazard_class(dep, speed)
        elif var_key == "gw_depth":
            a = np.asarray(handle[paths[1]][face], dtype=np.float64) - a
        elif var_key == "gw_rise":
            a = a - np.asarray(ds[0, face], dtype=np.float64)
        elif kind == "rate_vol":
            area = np.asarray(handle[paths[1]][face], dtype=np.float64)
            a = a / np.where(area > 0, area, np.inf)
        return a * _gw_factor(kind, us)

    @staticmethod
    def _wq_info(handle) -> Optional[tuple[str, str]]:
        """(name, unit) of the first species on the surface, when the run reported any."""
        if _WQ_PATH not in handle:
            return None
        ds = handle[_WQ_PATH]
        if len(getattr(ds, "shape", ())) != 3 or ds.shape[1] < 1:
            return None

        def first(key: str, default: str) -> str:
            v = ds.attrs.get(key)
            if isinstance(v, bytes):
                v = v.decode("utf-8", "replace")
            if v is None:
                return default
            if not isinstance(v, str):
                v = str(v[0] if len(v) else default)
            return (v.split(",")[0].strip() or default)

        return first("species_names", "Water quality"), first("species_units", "")

    def _wq_rows(self, handle, rows: Any) -> Any:
        """The first species' concentration for ``rows`` (int, slice, or (slice, face))."""
        import numpy as np

        ds = handle[_WQ_PATH]
        if isinstance(rows, tuple):
            return np.asarray(ds[rows[0], 0, rows[1]], dtype=np.float64)
        return np.asarray(ds[rows, 0, :], dtype=np.float64)

    def _period_count(self, handle) -> int:
        return int(handle["Mesh2_face_depth"].shape[0])

    def _cell_of(self, handle) -> Any:
        """Cell of each drawn triangle on a mesh with quads, else None.

        The map draws a quad as two triangles after every triangle cell (see
        ``twod_mesh_service.display_split``); per-cell results are repeated onto both halves
        here, so every reader of these routes keeps working on triangles.
        """
        cached = getattr(self, "_cell_of_cache", None)
        if cached is not None and cached[0] is handle:
            return cached[1]
        out = None
        if "Mesh2_face_nv" in handle:
            import numpy as np

            nv = np.asarray(handle["Mesh2_face_nv"][:]).reshape(-1)
            if (nv == 4).any():
                out = np.concatenate([np.nonzero(nv != 4)[0], np.repeat(np.nonzero(nv == 4)[0], 2)])
        self._cell_of_cache = (handle, out)
        return out

    def _drawn(self, handle, arr: Any) -> Any:
        """Per-cell values onto the drawn triangles (unchanged for an all-triangle mesh)."""
        cell_of = self._cell_of(handle)
        return arr if cell_of is None or arr.size == 0 else arr[cell_of]

    def cell_of_face(self, h5_path: Optional[Path], face_index: int) -> int:
        """The cell a drawn triangle belongs to."""
        cell_of = self._cell_of(self._open(h5_path))
        if cell_of is None:
            return face_index
        if face_index < 0 or face_index >= len(cell_of):
            raise HTTPException(status_code=404, detail=f"Face index {face_index} out of range (0..{len(cell_of) - 1})")
        return int(cell_of[face_index])

    def _triangle_count(self, handle) -> int:
        cell_of = self._cell_of(handle)
        return int(handle["Mesh2_face_depth"].shape[1]) if cell_of is None else int(len(cell_of))

    def _time_labels(self, handle, n: int) -> tuple[list[str], list[float]]:
        times_sec: list[float] = []
        times: list[str] = []
        if "time" in handle:
            arr = [float(t) for t in handle["time"][:n]]
            t0 = arr[0] if arr else 0.0
            for t in arr:
                # File units claim "days since simulation start" but values are
                # absolute SWMM DateTime days. Use elapsed from first period.
                sec = (t - t0) * 86400.0
                times_sec.append(sec)
                total = int(round(sec))
                h, rem = divmod(max(total, 0), 3600)
                m, s = divmod(rem, 60)
                if h >= 24:
                    d, h2 = divmod(h, 24)
                    times.append(f"{d}d {h2:02d}:{m:02d}:{s:02d}")
                else:
                    times.append(f"{h:02d}:{m:02d}:{s:02d}")
        else:
            times = [str(i) for i in range(n)]
            times_sec = [float(i) for i in range(n)]
        return times, times_sec

    def _gw_var(self, handle, variable: str) -> Optional[str]:
        key = (variable or "").lower()
        if key in _GW_VARS and all(p in handle for p in _GW_VARS[key][0]):
            return key
        return None

    def _resolve_var(self, handle, variable: str) -> tuple[str, str, str]:
        var_key = (variable or "depth").lower()
        if var_key not in _VARS or _VARS[var_key][0] not in handle:
            if "Mesh2_face_depth" not in handle:
                raise HTTPException(
                    status_code=404, detail=f"Unknown 2D variable: {variable}"
                )
            var_key = "depth"
        path, _label, unit = _VARS[var_key]
        return var_key, path, unit

    def _row_to_f32(self, row: Any) -> tuple[Any, float, float]:
        import numpy as np

        arr = np.asarray(row, dtype=np.float32)
        if arr.size == 0:
            return arr, 0.0, 0.0
        vmin = float(arr.min())
        vmax = float(arr.max())
        return arr, vmin, vmax

    def _max_over_time_chunked(self, ds: Any) -> Any:
        """Per-face max along time without loading the full cube."""
        import numpy as np

        n_periods = int(ds.shape[0])
        n_faces = int(ds.shape[1])
        if n_periods < 1 or n_faces < 1:
            return np.zeros(0, dtype=np.float32)
        maxima = np.full(n_faces, -np.inf, dtype=np.float64)
        for start in range(0, n_periods, _ENVELOPE_CHUNK_PERIODS):
            end = min(start + _ENVELOPE_CHUNK_PERIODS, n_periods)
            chunk = np.asarray(ds[start:end, :], dtype=np.float64)
            maxima = np.maximum(maxima, chunk.max(axis=0))
        maxima = np.where(np.isfinite(maxima), maxima, 0.0)
        return maxima.astype(np.float32)

    def metadata(
        self, h5_path: Optional[Path], *, out_path: Optional[Path] = None
    ) -> TwoDMetadata:
        handle = self._open(h5_path)
        period_count = self._period_count(handle)
        out_period_count: Optional[int] = None
        periods_match: Optional[bool] = None
        report_step: Optional[float] = None
        if out_path and out_path.is_file():
            try:
                from openswmm.engine import OutputReader

                with OutputReader(str(out_path)) as out:
                    out_period_count = int(out.period_count)
                    try:
                        from datetime import timedelta

                        step = out.report_step
                        if isinstance(step, timedelta):
                            report_step = step.total_seconds()
                        else:
                            report_step = float(step)
                    except Exception:
                        pass
                periods_match = out_period_count == period_count
            except Exception:
                pass
        if report_step is None and period_count >= 2 and "time" in handle:
            t0 = float(handle["time"][0])
            t1 = float(handle["time"][1])
            report_step = (t1 - t0) * 86400.0
        return TwoDMetadata(
            path=str(h5_path),
            period_count=period_count,
            triangle_count=self._triangle_count(handle),
            variables=self._available_variables(handle),
            report_step_sec=report_step,
            out_period_count=out_period_count,
            periods_match_out=periods_match,
        )

    def periods(self, h5_path: Optional[Path]) -> TwoDPeriodsResponse:
        handle = self._open(h5_path)
        n = self._period_count(handle)
        times, times_sec = self._time_labels(handle, n)
        peak_depth_max: Optional[float] = None
        if "Mesh2_face_max_depth" in handle:
            import numpy as np

            arr = np.asarray(handle["Mesh2_face_max_depth"][:], dtype=np.float64)
            peak_depth_max = float(arr.max()) if arr.size else 0.0
        elif "Mesh2_face_depth" in handle and n > 0:
            # Never load the full time×face cube for peak metadata.
            logger.warning(
                "Mesh2_face_max_depth missing; peak_depth_max omitted "
                "(avoid full HDF5 load). Re-run with REPORT_2D for envelope dataset."
            )
            peak_depth_max = None
        peak_period, peak_area = self._flood_peak(handle, n)
        return TwoDPeriodsResponse(
            period_count=n,
            times=times,
            times_sec=times_sec,
            peak_depth_max=peak_depth_max,
            peak_period=peak_period,
            peak_time=times[peak_period] if peak_period is not None and peak_period < len(times) else None,
            peak_flooded_area=peak_area,
        )

    def _flood_peak(self, handle, n: int) -> tuple[Optional[int], Optional[float]]:
        """The report period with the largest flooded area on the surface.

        Flooded means deeper than FLOOD_PEAK_DEPTH_M (about half a foot), the
        depth a flood map is usually drawn at. When nothing gets that deep the
        period with the most water on the surface is used. Reads one period at
        a time, so the time x face cube is never loaded whole.
        """
        if n < 1 or "Mesh2_face_depth" not in handle:
            return None, None
        import numpy as np

        ds = handle["Mesh2_face_depth"]
        shape = getattr(ds, "shape", ())
        if len(shape) != 2 or shape[0] < n:
            return None, None
        if _dataset_size_bytes(ds) > FLOOD_PEAK_MAX_BYTES:
            # Too big to scan on every load; the time bar falls back to the 1D peak.
            return None, None
        area = None
        if "Mesh2_face_area" in handle:
            area = np.asarray(handle["Mesh2_face_area"][:], dtype=np.float64)
            if area.shape != (shape[1],):
                area = None
        if area is None:
            area = np.ones(shape[1])
        flooded = np.zeros(n)
        volume = np.zeros(n)
        for p in range(n):
            d = np.nan_to_num(np.asarray(ds[p], dtype=np.float64))
            flooded[p] = float(area[d > FLOOD_PEAK_DEPTH_M].sum())
            volume[p] = float((np.clip(d, 0.0, None) * area).sum())
        if flooded.max() > 0:
            p = int(flooded.argmax())
            return p, float(flooded[p])
        if volume.max() > 0:
            return int(volume.argmax()), 0.0
        return None, None

    def envelope(
        self,
        h5_path: Optional[Path],
        *,
        variable: str = "depth",
    ) -> TwoDSnapshotResponse:
        """Per-triangle max-over-time (uses Mesh2_face_max_depth when available)."""
        binary = self.envelope_binary(h5_path, variable=variable)
        import numpy as np

        arr = np.frombuffer(binary.body, dtype=np.float32)
        values = _json_values(arr, binary.variable)
        return TwoDSnapshotResponse(
            period=binary.period,
            time=binary.time or "max envelope",
            triangle_count=binary.triangle_count,
            values=values,
            value_min=binary.value_min,
            value_max=binary.value_max,
            variable=binary.variable,
            unit=binary.unit,
        )

    def envelope_binary(
        self,
        h5_path: Optional[Path],
        *,
        variable: str = "depth",
    ) -> BinarySnapshot:
        handle = self._open(h5_path)
        var_key = (variable or "depth").lower()
        unit = "m"
        import numpy as np

        gw = self._gw_var(handle, variable)
        wq = self._wq_info(handle) if var_key == WQ_VAR else None
        if wq:
            unit = wq[1]
            n_periods = int(handle[_WQ_PATH].shape[0])
            acc = np.zeros(int(handle[_WQ_PATH].shape[2]))
            for start in range(0, n_periods, _ENVELOPE_CHUNK_PERIODS):
                acc = np.maximum(acc, self._wq_rows(handle, slice(start, min(start + _ENVELOPE_CHUNK_PERIODS, n_periods))).max(axis=0))
            arr = acc.astype(np.float32)
        elif gw:
            var_key, unit = gw, _gw_unit(_GW_VARS[gw][2], self._is_us(handle))
            n_periods = int(handle[_GW_VARS[gw][0][0]].shape[0])
            pick = np.min if gw in _GW_ENVELOPE_MIN else np.max
            acc = None
            for start in range(0, n_periods, _ENVELOPE_CHUNK_PERIODS):
                part = pick(self._gw_rows(handle, gw, slice(start, min(start + _ENVELOPE_CHUNK_PERIODS, n_periods))), axis=0)
                acc = part if acc is None else pick(np.vstack([acc, part]), axis=0)
            arr = np.asarray(acc if acc is not None else [], dtype=np.float32)
        elif var_key == "depth" and "Mesh2_face_max_depth" in handle:
            arr = np.asarray(handle["Mesh2_face_max_depth"][:], dtype=np.float32)
            unit = "m"
        else:
            var_key, path, unit = self._resolve_var(handle, variable)
            ds = handle[path]
            size = _dataset_size_bytes(ds)
            if size > 0 and size <= _FULL_LOAD_BYTES_LIMIT:
                arr = np.asarray(ds[:], dtype=np.float32).max(axis=0)
            else:
                # Chunked max — never materialize the full cube for large files.
                arr = self._max_over_time_chunked(ds)
        arr = self._drawn(handle, np.asarray(arr))

        if arr.size == 0:
            body = b""
            vmin = vmax = 0.0
        else:
            vmin = float(arr.min())
            vmax = float(arr.max())
            body = np.asarray(arr, dtype=np.float32).tobytes(order="C")

        return BinarySnapshot(
            body=body,
            triangle_count=int(arr.size),
            period=-1,
            value_min=vmin,
            value_max=vmax,
            variable=var_key,
            unit=unit,
            time="max envelope",
        )

    def snapshot(
        self,
        h5_path: Optional[Path],
        period: int,
        *,
        variable: str = "depth",
    ) -> TwoDSnapshotResponse:
        binary = self.snapshot_binary(h5_path, period, variable=variable)
        import numpy as np

        arr = np.frombuffer(binary.body, dtype=np.float32)
        values = _json_values(arr, binary.variable)
        return TwoDSnapshotResponse(
            period=binary.period,
            time=binary.time,
            triangle_count=binary.triangle_count,
            values=values,
            value_min=binary.value_min,
            value_max=binary.value_max,
            variable=binary.variable,
            unit=binary.unit,
        )

    def snapshot_binary(
        self,
        h5_path: Optional[Path],
        period: int,
        *,
        variable: str = "depth",
    ) -> BinarySnapshot:
        handle = self._open(h5_path)
        gw = self._gw_var(handle, variable)
        wq = self._wq_info(handle) if (variable or "").lower() == WQ_VAR else None
        if wq:
            var_key, unit = WQ_VAR, wq[1]
            n_periods = int(handle[_WQ_PATH].shape[0])
        elif gw:
            var_key, unit = gw, _gw_unit(_GW_VARS[gw][2], self._is_us(handle))
            n_periods = int(handle[_GW_VARS[gw][0][0]].shape[0])
        else:
            var_key, path, unit = self._resolve_var(handle, variable)
            ds = handle[path]
            n_periods = int(ds.shape[0])
        if period < 0 or period >= n_periods:
            raise HTTPException(
                status_code=400,
                detail=f"Period {period} out of range (0..{n_periods - 1})",
            )
        if wq:
            row = self._wq_rows(handle, period)
        elif gw:
            row = self._gw_rows(handle, gw, period)
        else:
            row = ds[period, :]
        arr, vmin, vmax = self._row_to_f32(row)
        arr = self._drawn(handle, arr)
        time_label: Optional[str] = None
        times, _ = self._time_labels(handle, n_periods)
        if period < len(times):
            time_label = times[period]
        return BinarySnapshot(
            body=arr.tobytes(order="C"),
            triangle_count=int(arr.size),
            period=period,
            value_min=vmin,
            value_max=vmax,
            variable=var_key,
            unit=unit,
            time=time_label,
        )

    def face_series(
        self,
        h5_path: Optional[Path],
        face_index: int,
        *,
        variable: str = "depth",
    ) -> TimeSeriesResponse:
        """Time series for one mesh face (triangle), matching 1D TimeSeriesResponse."""
        handle = self._open(h5_path)
        gw = self._gw_var(handle, variable)
        wq = self._wq_info(handle) if (variable or "").lower() == WQ_VAR else None
        if wq:
            var_key, (label, unit) = WQ_VAR, wq
            full = handle[_WQ_PATH]
            n_periods, n_faces = int(full.shape[0]), int(full.shape[2])
        elif gw:
            var_key, label = gw, _GW_VARS[gw][1]
            unit = _gw_unit(_GW_VARS[gw][2], self._is_us(handle))
            ds = handle[_GW_VARS[gw][0][0]]
        else:
            var_key, path, unit = self._resolve_var(handle, variable)
            label = _VARS[var_key][1]
            ds = handle[path]
        if not wq:
            n_periods = int(ds.shape[0])
            n_faces = int(ds.shape[1])
        cell_of = self._cell_of(handle)
        if cell_of is not None:
            # The map's triangle -> its cell (a quad is drawn as two triangles).
            if face_index < 0 or face_index >= len(cell_of):
                raise HTTPException(status_code=404, detail=f"Face index {face_index} out of range (0..{len(cell_of) - 1})")
            face_index = int(cell_of[face_index])
        if face_index < 0 or face_index >= n_faces:
            raise HTTPException(
                status_code=404,
                detail=f"Face index {face_index} out of range (0..{n_faces - 1})",
            )
        if n_periods < 1:
            raise HTTPException(status_code=400, detail="2D output has no reporting periods")

        import numpy as np

        if wq:
            col = self._wq_rows(handle, (slice(None), face_index))
        elif gw:
            col = self._gw_rows(handle, gw, (slice(None), face_index))
        else:
            col = np.asarray(ds[:, face_index], dtype=np.float64)
        # Concentrations span many decades: keep significant figures, not decimals.
        values = [float(f"{v:.4g}") for v in col] if wq else [round(float(v), 6) for v in col]
        times, times_sec = self._time_labels(handle, n_periods)
        report_step = 0.0
        if len(times_sec) >= 2:
            report_step = float(times_sec[1] - times_sec[0])
        elif len(times_sec) == 1:
            report_step = float(times_sec[0]) if times_sec[0] > 0 else 0.0

        return TimeSeriesResponse(
            object_id=str(face_index),
            variable=var_key,
            variable_label=label,
            unit=unit,
            report_step_sec=report_step,
            values=values,
            times_sec=times_sec[: len(values)],
            times=times[: len(values)],
        )


twod_output_service = TwoDOutputService()
