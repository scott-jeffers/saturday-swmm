"""Build the Norfolk coastal flooding example: The Hague and Ghent, Norfolk, Virginia.

    python scripts/build_norfolk_coastal_example.py            # build from cached data and run every scenario
    python scripts/build_norfolk_coastal_example.py --fetch    # download the lidar, sewers and tides again
    python scripts/build_norfolk_coastal_example.py --no-run   # write the models, skip the runs
    python scripts/build_norfolk_coastal_example.py --only s-2100   # run one scenario

A 1D-2D model of the neighbourhoods around The Hague, the tidal basin by the Chrysler Museum
of Art, where seawater comes up through the storm drains and over the bulkheads on the highest
tides. Built entirely from public data:

* Terrain: USGS 3DEP 1 m lidar (``VA_HamptonRoads_B23``, NAVD88), averaged to 5 ft in
  EPSG:2284 (Virginia South, US ft). Open water is hydro-flattened in the lidar (-2.19 ft), so
  its bed is assumed: it deepens 1 ft for every 20 ft from the shore, to 10 ft below that.
* Storm sewers: the City of Norfolk's published storm pipes (upstream and downstream inverts,
  sizes) and structures (rim and invert elevations), both in NAVD88 ft.
* Tide: NOAA CO-OPS station 8638610, Sewells Point, 6-minute water levels in NAVD88 ft: the
  15 November 2024 king tide and Tropical Storm Ophelia's surge on 22-23 September 2023.
* Mesh: a regular 25 ft triangle grid. Open-water edges follow the tide (TS_STAGE); land edges
  let water out at normal depth.
* Coupling: every storm-sewer structure on the mesh exchanges water with the surface both ways,
  so a high tide pushes up through the outfalls and out of the inlets.

Scenarios: the king tide; the same tide with check valves on every outfall; the king tide on
2050 and 2100 sea levels; Ophelia's surge with about 4 inches of rain; and Ophelia with a
tide gate across the mouth of The Hague and check valves.

Outputs: ``examples/Norfolk_Coastal``. Package each run for the browser with
``python scripts/build_viewer_2d_example.py`` with ``--package`` (after each run) or ``--package-only`` (finished runs).
"""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "examples" / "Norfolk_Coastal"
NAME = "Norfolk_Coastal"
VIEWER = REPO / "frontend" / "public" / "examples" / "norfolk-coastal"
FETCH = "--fetch" in sys.argv
RUN = "--no-run" not in sys.argv
PACKAGE = "--package" in sys.argv
ONLY = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None

CRS = "EPSG:2284"
#: The mesh area, EPSG:2284 ft: The Hague, its mouth on the Elizabeth River, Ghent to the
#: north and the low ground east of the Chrysler Museum.
AOI = (12125600.0, 3476600.0, 12129900.0, 3481000.0)
CELL_FT = 40.0
DEM_RES_FT = 5.0
LIDAR = (
    "/vsicurl/https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/"
    "VA_HamptonRoads_B23/TIFF/USGS_1M_18_{tile}_VA_HamptonRoads_B23.tif"
)
LIDAR_TILES = ("x38y408", "x38y409")
#: The lidar's hydro-flattened water surface, ft NAVD88.
WATER_Z = -2.19
#: Assumed bathymetry: 1 ft deeper per this many feet from shore, down to WATER_Z - MAX_DEPTH.
BED_SLOPE_FT = 20.0
MAX_DEPTH = 6.0

NORFOLK = "https://gisshare.norfolk.gov/server/rest/services/PublicWorks/StormwaterWetlands/MapServer"
NOAA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
STATION = "8638610"

#: Events: (id, tide file, start, end) in local standard time.
KING = ("king-tide-2024-11-15", "2024-11-15 05:00", "2024-11-15 11:00")
OPHELIA = ("ophelia-2023-09-23", "2023-09-22 23:00", "2023-09-23 05:00")
#: Sea level rise added to the 2024 king tide (ft), rounded from NOAA's 2022 Intermediate
#: scenario for Sewells Point, which includes the land sinking there.
SLR = {"s-2050": 1.5, "s-2100": 4.0}
#: Ophelia's rain: about 4 in over 6 hours (close to Norfolk's 10-year 6-hour depth in NOAA
#: Atlas 14), peaking with the surge at 02:00.
RAIN_IN = 4.0
RAIN_START = "2023-09-22 23:00"
RAIN_HOURS = 6
#: The tide gate across the mouth of The Hague (EPSG:2284 ft), as the city's coastal storm
#: risk management project proposes near the Brambleton Avenue bridge. Closed, its top is
#: at GATE_TOP; the basin behind it starts at GATE_POOL.
GATE = ((12126330.0, 3477930.0), (12127000.0, 3477520.0))
GATE_TOP = 8.0
GATE_POOL = 0.0

REPORT_STEP = "00:10:00"
EDGE_SLOPE = 0.003
#: A rough strip of open water inside the tide boundary, to damp waves off it.
SPONGE_FT = 150.0
SPONGE_N = 0.06
POND_COUPLED = 0.0
H = {"User-Agent": "Saturday-SWMM example builder (https://saturday-swmm.com)"}


# ---------------------------------------------------------------- downloads
def get_json(url: str, params: dict) -> dict:
    full = url + "?" + urllib.parse.urlencode(params)
    for k in range(8):
        try:
            with urllib.request.urlopen(urllib.request.Request(full, headers=H), timeout=120) as r:
                return json.load(r)
        except Exception as e:  # the city's server drops connections now and then
            if k == 7:
                raise
            print(f"  retry ({e})")
            time.sleep(5 + 5 * k)
    raise RuntimeError


def fetch_norfolk(dest: Path) -> None:
    """Storm structures, pipes and ditches around the mesh, as published (EPSG:2284 ft)."""
    x0, y0, x1, y1 = AOI
    pad = 300.0
    env = {"xmin": x0 - pad, "ymin": y0 - pad, "xmax": x1 + pad, "ymax": y1 + pad, "spatialReference": {"wkid": 2284}}
    dest.mkdir(parents=True, exist_ok=True)
    for name, layer in (("structures", 0), ("pipes", 2)):
        feats: list = []
        off = 0
        while True:
            d = get_json(f"{NORFOLK}/{layer}/query", {
                "where": "1=1", "geometry": json.dumps(env), "geometryType": "esriGeometryEnvelope",
                "inSR": "2284", "outSR": "2284", "spatialRel": "esriSpatialRelIntersects", "outFields": "*",
                "returnGeometry": "true", "f": "json", "resultOffset": off, "resultRecordCount": 1000,
                "orderByFields": "OBJECTID",
            })
            fs = d.get("features", [])
            feats += fs
            off += len(fs)
            if not fs or not d.get("exceededTransferLimit"):
                break
        (dest / f"norfolk_storm_{name}.json").write_text(json.dumps(feats))
        print(f"  {name}: {len(feats)}")


def fetch_tide(dest: Path, ev: tuple[str, str, str]) -> None:
    name, a, b = ev
    day = lambda s: s[:10].replace("-", "")
    d = get_json(NOAA, {
        "station": STATION, "product": "water_level", "begin_date": day(a), "end_date": day(b),
        "datum": "NAVD", "units": "english", "time_zone": "lst", "format": "json",
        "application": "Saturday-SWMM",
    })
    rows = [(r["t"], float(r["v"])) for r in d["data"] if r.get("v") not in (None, "")]
    rows = [r for r in rows if a <= r[0] <= b]
    dest.mkdir(parents=True, exist_ok=True)
    (dest / f"{name}.json").write_text(json.dumps({"station": STATION, "datum": "NAVD88", "units": "ft", "time_zone": "LST", "rows": rows}))
    print(f"  tide {name}: {len(rows)} readings, peak {max(v for _, v in rows):.2f} ft NAVD88")


def fetch_lidar(path: Path) -> None:
    import rasterio
    import rasterio.errors
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject, transform_bounds

    x0, y0, x1, y1 = AOI
    x0, y0, x1, y1 = x0 - 100, y0 - 100, x1 + 100, y1 + 100
    w, h = math.ceil((x1 - x0) / DEM_RES_FT), math.ceil((y1 - y0) / DEM_RES_FT)
    T = from_origin(x0, y1, DEM_RES_FT, DEM_RES_FT)
    dst = np.full((h, w), np.nan, dtype="float32")
    env = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif"}
    with rasterio.Env(**env):
        for tile in LIDAR_TILES:
            with rasterio.open(LIDAR.format(tile=tile)) as s:
                b = transform_bounds(CRS, s.crs, x0 - 200, y0 - 200, x1 + 200, y1 + 200)
                try:
                    win = s.window(*b).intersection(rasterio.windows.Window(0, 0, s.width, s.height))
                except rasterio.errors.WindowError:
                    continue
                a = s.read(1, window=win, masked=True).filled(np.nan).astype("float32")
                part = np.full((h, w), np.nan, dtype="float32")
                reproject(
                    a, part, src_transform=s.window_transform(win), src_crs=s.crs, src_nodata=np.nan,
                    dst_transform=T, dst_crs=CRS, dst_nodata=np.nan, resampling=Resampling.average,
                )
                dst = np.where(np.isfinite(dst), dst, part)
    if not np.isfinite(dst).all():
        raise SystemExit(f"lidar has {int((~np.isfinite(dst)).sum())} empty cells in the mesh area")
    ft = (dst / 0.3048).astype("float32")
    path.parent.mkdir(parents=True, exist_ok=True)
    prof = {
        "driver": "GTiff", "width": w, "height": h, "count": 1, "dtype": "float32", "crs": CRS,
        "transform": T, "nodata": -9999, "compress": "deflate", "predictor": 3, "tiled": True,
    }
    import rasterio as rio

    with rio.open(path, "w", **prof) as d:
        d.write(np.round(ft * 100) / 100, 1)


# ---------------------------------------------------------------- terrain and mesh
def terrain(dem: Path):
    """The lidar with an assumed bed under open water; returns (z grid, transform)."""
    import rasterio
    from scipy.ndimage import distance_transform_edt

    with rasterio.open(dem) as s:
        z = s.read(1).astype("float64")
        T = s.transform
    water = z < WATER_Z + 0.08
    dist = distance_transform_edt(water) * DEM_RES_FT
    bed = WATER_Z - np.minimum(MAX_DEPTH, dist / BED_SLOPE_FT)
    return np.where(water, bed, z), T, water


def sample_grid(z: np.ndarray, T, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    """Bilinear sample of a north-up grid at points."""
    c = (xs - T.c) / T.a - 0.5
    r = (ys - T.f) / T.e - 0.5
    c0 = np.clip(np.floor(c).astype(int), 0, z.shape[1] - 2)
    r0 = np.clip(np.floor(r).astype(int), 0, z.shape[0] - 2)
    fc = np.clip(c - c0, 0, 1)
    fr = np.clip(r - r0, 0, 1)
    return (
        z[r0, c0] * (1 - fc) * (1 - fr) + z[r0, c0 + 1] * fc * (1 - fr)
        + z[r0 + 1, c0] * (1 - fc) * fr + z[r0 + 1, c0 + 1] * fc * fr
    )


def build_mesh(z: np.ndarray, T, water: np.ndarray):
    """A regular grid with alternating diagonals (the app's own layout) over the AOI."""
    x0, y0, x1, y1 = AOI
    nx = int((x1 - x0) / CELL_FT) + 1
    ny = int((y1 - y0) / CELL_FT) + 1
    gx = x0 + np.arange(nx) * CELL_FT
    gy = y0 + np.arange(ny) * CELL_FT
    X, Y = np.meshgrid(gx, gy)
    verts = np.column_stack([X.ravel(), Y.ravel(), sample_grid(z, T, X.ravel(), Y.ravel())])
    tris = []
    for iy in range(ny - 1):
        for ix in range(nx - 1):
            v00 = iy * nx + ix
            v10 = v00 + 1
            v01 = v00 + nx
            v11 = v01 + 1
            if (ix + iy) % 2 == 0:
                tris += [(v00, v10, v11), (v00, v11, v01)]
            else:
                tris += [(v00, v10, v01), (v10, v11, v01)]
    tris = np.array(tris, dtype="int64")
    # Manning's n: open water, then streets and yards (the lidar is bare earth, buildings
    # included as ground, so a single urban value stands in for both).
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    wet = sample_grid(water.astype("float64"), T, cx, cy) > 0.5
    n = np.where(wet, 0.025, 0.035)
    return verts, tris, n, wet


def boundary_edges(tris: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Exterior edges as (triangle, OpenSWMM local edge, va, vb).

    OpenSWMM numbers a triangle's edges by the vertex opposite them: edge k joins the two
    vertices other than vertex k (checked against Surface2D.get_cell_neighbours).
    """
    occ: dict[tuple[int, int], list[tuple[int, int, int, int]]] = {}
    for ti, (a, b, c) in enumerate(tris):
        for k, (p, q) in enumerate(((b, c), (c, a), (a, b))):
            occ.setdefault((min(p, q), max(p, q)), []).append((ti, k, int(p), int(q)))
    return sorted(v[0] for v in occ.values() if len(v) == 1)


def raise_gate(verts: np.ndarray) -> np.ndarray:
    """Vertices along the tide gate line, raised to the gate's top (closed gate)."""
    from shapely.geometry import LineString, Point

    line = LineString(GATE)
    out = verts.copy()
    for i, (x, y, z) in enumerate(verts):
        if line.distance(Point(x, y)) <= CELL_FT * 0.75:
            out[i, 2] = max(z, GATE_TOP)
    return out


def write_2dm(path: Path, verts, tris, n, coupling, edges, sea_edges: set[tuple[int, int]], note: str,
              wet=None, start_level: float | None = None) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp{note}\n")
        f.write(";; Generated by scripts/build_norfolk_coastal_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2284\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {nn:.3f}\n" for (a, b, c), nn in zip(tris, n))
        if wet is not None and start_level is not None:
            # Open water starts at the tide's level, not dry: filling an empty harbour
            # through the boundary sends a surge through the whole mesh.
            f.write("\n[2D_INITIAL_HGL]\n;; TRI    WATER_SURFACE_ELEVATION (ft)\n")
            f.writelines(f"{i} {start_level:.2f}\n" for i in np.flatnonzero(wet))
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD\n")
        f.writelines(f"{vid}  {node}  0.65\n" for vid, node in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        for ti, k, _, _ in edges:
            if (ti, k) in sea_edges:
                f.write(f"{ti} {k} TS_STAGE TIDE\n")
            elif wet is not None and wet[ti]:
                f.write(f"{ti} {k} WALL\n")
            else:
                f.write(f"{ti} {k} NORMAL_FLOW {EDGE_SLOPE}\n")


# ---------------------------------------------------------------- storm sewers
def size_in(s: str | None, geom: str | None) -> tuple[str, float, float]:
    """(shape, geom1 ft, geom2 ft) from Norfolk's PIPE_SIZE text such as 15'' or 60''X42''."""
    nums = [float(v) for v in re.findall(r"\d+(?:\.\d+)?", (s or "").replace('"', "''"))]
    nums = [v for v in nums if v > 0]
    if len(nums) >= 2:
        h, w = sorted(nums[:2])
        return "RECT_CLOSED", round(h / 12, 2), round(w / 12, 2)
    d = nums[0] if nums else 15.0
    if d > 144:  # a typo in inches, or a size in another unit: fall back to the commonest size
        d = 15.0
    return "CIRCULAR", round(d / 12, 2), 0.0


def build_network(z: np.ndarray, T, water: np.ndarray, src: Path):
    """Nodes and conduits from the city's pipes and structures inside the mesh."""
    from scipy.spatial import cKDTree

    x0, y0, x1, y1 = AOI
    inside = lambda x, y, m=0.0: x0 + m <= x <= x1 - m and y0 + m <= y <= y1 - m
    st = [f for f in json.loads((src / "norfolk_storm_structures.json").read_text()) if f.get("geometry")]
    pipes = [f for f in json.loads((src / "norfolk_storm_pipes.json").read_text()) if f.get("geometry", {}).get("paths")]
    sxy = np.array([(f["geometry"]["x"], f["geometry"]["y"]) for f in st])
    stree = cKDTree(sxy)

    nodes: dict[str, dict] = {}

    def node_at(x: float, y: float) -> str:
        d, i = stree.query((x, y))
        if d <= 6.0:
            a = st[i]["attributes"]
            nid = re.sub(r"[^A-Za-z0-9_.-]", "_", str(a.get("STRUCTURE_NUMBER") or "").strip()) or f"S{a['OBJECTID']}"
            if nid not in nodes:
                nodes[nid] = {"x": float(sxy[i][0]), "y": float(sxy[i][1]), "rim": a.get("RIM_ELEVATION_FT"),
                              "inv": a.get("INVERT_ELEVATION_FT"), "type": a.get("STRUCTURE_TYPE") or "", "inverts": []}
            return nid
        nid = f"P{round(float(x))}_{round(float(y))}"
        if nid not in nodes:
            nodes[nid] = {"x": x, "y": y, "rim": None, "inv": None, "type": "", "inverts": []}
        return nid

    links: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for f in pipes:
        a = f["attributes"]
        path = f["geometry"]["paths"][0]
        (ax, ay), (bx, by) = path[0][:2], path[-1][:2]
        if not (inside(ax, ay, CELL_FT) and inside(bx, by, CELL_FT)):
            continue
        if (a.get("PIPE_GEOMETRY") or "") == "UK" and not a.get("PIPE_SIZE"):
            continue
        u, v = node_at(ax, ay), node_at(bx, by)
        if u == v or (u, v) in seen or (v, u) in seen:
            continue
        seen.add((u, v))
        ui, di = a.get("UPSTREAM_INVERT"), a.get("DOWNSTREAM_INVERT")
        ui = ui if isinstance(ui, (int, float)) and -30 < ui < 30 and ui != 0 else None
        di = di if isinstance(di, (int, float)) and -30 < di < 30 and di != 0 else None
        shape, g1, g2 = size_in(a.get("PIPE_SIZE"), a.get("PIPE_GEOMETRY"))
        length = float(a.get("PIPE_LENGTH_FT") or 0) or sum(
            math.dist(path[k][:2], path[k + 1][:2]) for k in range(len(path) - 1))
        lid = re.sub(r"[^A-Za-z0-9_.-]", "_", str(a.get("PIPE_ID") or "").strip()) or f"L{a['OBJECTID']}"
        while any(l["id"] == lid for l in links):
            lid += "b"
        links.append({"id": lid, "u": u, "v": v, "ui": ui, "di": di, "shape": shape, "g1": g1, "g2": g2,
                      "len": max(10.0, round(length, 1)), "path": [tuple(p[:2]) for p in path]})
        if ui is not None:
            nodes[u]["inverts"].append(ui)
        if di is not None:
            nodes[v]["inverts"].append(di)

    # Keep the parts of the network that drain to the water: each connected piece with an outfall.
    deg: dict[str, int] = {}
    for l in links:
        deg[l["u"]] = deg.get(l["u"], 0) + 1
        deg[l["v"]] = deg.get(l["v"], 0) + 1
    wdist = None
    from scipy.ndimage import distance_transform_edt

    wdist = distance_transform_edt(~water) * DEM_RES_FT
    for nid, n in nodes.items():
        n["ground"] = float(sample_grid(z, T, np.array([n["x"]]), np.array([n["y"]]))[0])
        n["to_water"] = float(sample_grid(wdist, T, np.array([n["x"]]), np.array([n["y"]]))[0])
        n["outfall"] = deg.get(nid, 0) == 1 and (n["to_water"] <= 40.0 or n["type"] in ("OF", "EW", "HW"))
    adj: dict[str, list[str]] = {}
    for l in links:
        adj.setdefault(l["u"], []).append(l["v"])
        adj.setdefault(l["v"], []).append(l["u"])
    keep: set[str] = set()
    for start in [k for k, n in nodes.items() if n.get("outfall")]:
        if start in keep:
            continue
        stack = [start]
        while stack:
            k = stack.pop()
            if k in keep:
                continue
            keep.add(k)
            stack += adj.get(k, [])
    links = [l for l in links if l["u"] in keep and l["v"] in keep]
    nodes = {k: n for k, n in nodes.items() if k in keep}

    # Inverts and rims.
    for n in nodes.values():
        cands = list(n["inverts"])
        if isinstance(n["inv"], (int, float)) and -30 < n["inv"] < 30 and n["inv"] != 0:
            cands.append(float(n["inv"]))
        n["inv_ft"] = min(cands) if cands else None
        rim = n["rim"] if isinstance(n["rim"], (int, float)) and -5 < n["rim"] < 40 and n["rim"] != 0 else None
        n["rim_ft"] = rim if rim is not None and abs(rim - n["ground"]) < 3.0 else n["ground"]
    # Missing inverts: from the neighbours' inverts, else 4 ft below the ground.
    for _ in range(20):
        changed = False
        for k, n in nodes.items():
            if n["inv_ft"] is None:
                nb = [nodes[m]["inv_ft"] for m in adj.get(k, []) if m in nodes and nodes[m]["inv_ft"] is not None]
                if nb:
                    n["inv_ft"] = min(min(nb), n["rim_ft"] - 2.0)
                    changed = True
        if not changed:
            break
    for n in nodes.values():
        if n["inv_ft"] is None:
            n["inv_ft"] = n["rim_ft"] - 4.0
        n["inv_ft"] = min(n["inv_ft"], n["rim_ft"] - 1.0)
    for l in links:
        u, v = nodes[l["u"]], nodes[l["v"]]
        ui = l["ui"] if l["ui"] is not None else u["inv_ft"]
        di = l["di"] if l["di"] is not None else v["inv_ft"]
        # Offsets never lift a pipe's crown above the rim (bad inverts in the published data).
        l["off_u"] = round(min(max(0.0, ui - u["inv_ft"]), max(0.0, u["rim_ft"] - u["inv_ft"] - l["g1"])), 2)
        l["off_v"] = round(min(max(0.0, di - v["inv_ft"]), max(0.0, v["rim_ft"] - v["inv_ft"] - l["g1"])), 2)
        # A pipe never pokes out above the rims at either end.
        top = min(u["rim_ft"] - u["inv_ft"], v["rim_ft"] - v["inv_ft"])
        if l["shape"] == "CIRCULAR":
            l["g1"] = round(max(0.5, min(l["g1"], top - 0.2)), 2)
    return nodes, links


# ---------------------------------------------------------------- the model
def fmt_dt(s: str) -> tuple[str, str]:
    d, t = s.split(" ")
    y, m, dd = d.split("-")
    return f"{m}/{dd}/{y}", t + (":00" if t.count(":") == 1 else "")


def tide_rows(ev, offset: float = 0.0) -> list[str]:
    data = json.loads((OUT / "tides" / f"{ev[0]}.json").read_text())["rows"]
    out = [";; NOAA CO-OPS 8638610 Sewells Point, verified 6-minute water level, ft NAVD88"
           + (f", plus {offset:g} ft of sea level rise" if offset else "")]
    for t, v in data:
        d, hm = fmt_dt(t)
        out.append(f"TIDE  {d}  {hm[:5]}  {v + offset:.3f}")
    return out


def rain_rows() -> list[str]:
    """About RAIN_IN over RAIN_HOURS as 5-minute intensities (in/hr), a symmetric peaked storm."""
    from datetime import datetime, timedelta

    n = RAIN_HOURS * 12
    k = np.arange(n) + 0.5
    w = np.exp(-0.5 * ((k - n / 2) / (n / 7)) ** 2)
    depth = RAIN_IN * w / w.sum()
    t0 = datetime.strptime(RAIN_START, "%Y-%m-%d %H:%M")  # noqa: DTZ007 (local standard time, as the tides)
    out = [f";; About {RAIN_IN:g} in over {RAIN_HOURS} hours, peaking with Ophelia's surge (assumed shape)"]
    for i, dd in enumerate(depth):
        t = t0 + timedelta(minutes=5 * i)
        out.append(f"RAIN  {t:%m/%d/%Y}  {t:%H:%M}  {dd * 12:.3f}")
    t = t0 + timedelta(minutes=5 * n)
    out.append(f"RAIN  {t:%m/%d/%Y}  {t:%H:%M}  0")
    return out


def inp_text(nodes, links, ev, *, offset=0.0, rain=False, gated: set[str] | None = None,
             mesh_file=f"{NAME}.2dm", title: list[str] | None = None) -> str:
    sd, st_ = fmt_dt(ev[1])
    ed, et = fmt_dt(ev[2])
    gated = gated or set()
    L: list[str] = []
    L += ["[TITLE]"] + (title or []) + [""]
    L += ["[OPTIONS]", ";;Option             Value",
          "FLOW_UNITS           CFS", "INFILTRATION         HORTON", "FLOW_ROUTING         DYNWAVE",
          "LINK_OFFSETS         DEPTH", "MIN_SLOPE            0", "ALLOW_PONDING        NO", "SKIP_STEADY_STATE    NO",
          f"START_DATE           {sd}", f"START_TIME           {st_}",
          f"REPORT_START_DATE    {sd}", f"REPORT_START_TIME    {st_}",
          f"END_DATE             {ed}", f"END_TIME             {et}",
          "SWEEP_START          01/01", "SWEEP_END            12/31", "DRY_DAYS             0",
          f"REPORT_STEP          {REPORT_STEP}", "WET_STEP             00:05:00", "DRY_STEP             00:05:00",
          "ROUTING_STEP         0:00:05", "RULE_STEP            00:00:00", "INERTIAL_DAMPING     PARTIAL",
          "NORMAL_FLOW_LIMITED  BOTH", "FORCE_MAIN_EQUATION  H-W", "VARIABLE_STEP        0.75",
          "LENGTHENING_STEP     2", "MIN_SURFAREA         12.566", "MAX_TRIALS           8",
          "HEAD_TOLERANCE       0.005", "SYS_FLOW_TOL         5", "LAT_FLOW_TOL         5",
          "MINIMUM_STEP         1", f"THREADS              {max(1, min(8, os.cpu_count() or 1))}", ""]
    L += ["[RAINGAGES]", ";;Name  Format     Interval  SCF  Source",
          f"Norfolk  INTENSITY  0:05      1.0  TIMESERIES {'RAIN' if rain else 'NO_RAIN'}", ""]
    juncs = {k: n for k, n in nodes.items() if not n["outfall"]}
    outs = {k: n for k, n in nodes.items() if n["outfall"]}
    L += ["[JUNCTIONS]", ";;Name                 Elevation  MaxDepth   InitDepth  SurDepth   Aponded"]
    for k, n in sorted(juncs.items()):
        L.append(f"{k:<22} {n['inv_ft']:<10.2f} {max(1.0, n['rim_ft'] - n['inv_ft']):<10.2f} 0          0          {POND_COUPLED:g}")
    L += ["", "[OUTFALLS]", ";;Name                 Elevation  Type       Stage Data       Gated    Route To"]
    for k, n in sorted(outs.items()):
        L.append(f"{k:<22} {n['inv_ft']:<10.2f} TIMESERIES TIDE             {'YES' if k in gated else 'NO'}")
    L += ["", "[CONDUITS]", ";;Name                 From Node              To Node                Length     Roughness  InOffset   OutOffset  InitFlow   MaxFlow"]
    for l in links:
        L.append(f"{l['id']:<22} {l['u']:<22} {l['v']:<22} {l['len']:<10.1f} 0.013      {l['off_u']:<10.2f} {l['off_v']:<10.2f} 0          0")
    L += ["", "[XSECTIONS]", ";;Link                 Shape        Geom1      Geom2      Geom3      Geom4      Barrels    Culvert"]
    for l in links:
        L.append(f"{l['id']:<22} {l['shape']:<12} {l['g1']:<10.2f} {l['g2']:<10.2f} 0          0          1")
    L += ["", "[TIMESERIES]", ";;Name  Date        Time   Value"]
    L += tide_rows(ev, offset)
    L += [";", "NO_RAIN  0:00  0", "NO_RAIN  1:00  0"]
    if rain:
        L += [";"] + rain_rows()
    L += ["", "[REPORT]", "INPUT      NO", "CONTROLS   NO", "SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL", ""]
    L += ["[MAP]", f"DIMENSIONS {AOI[0]:.0f} {AOI[1]:.0f} {AOI[2]:.0f} {AOI[3]:.0f}", "Units      Feet", ""]
    L += ["[COORDINATES]", ";;Node                 X-Coord            Y-Coord"]
    for k, n in sorted(nodes.items()):
        L.append(f"{k:<22} {n['x']:<18.2f} {n['y']:.2f}")
    L += ["", "[VERTICES]", ";;Link                 X-Coord            Y-Coord"]
    for l in links:
        for x, y in l["path"][1:-1]:
            L.append(f"{l['id']:<22} {x:<18.2f} {y:.2f}")
    cx, cy = (AOI[0] + AOI[2]) / 2, (AOI[1] + AOI[3]) / 2
    L += ["", "[SYMBOLS]", ";;Gage                 X-Coord            Y-Coord", f"Norfolk                {cx:<18.2f} {cy:.2f}", ""]
    L += ["[2D_OPTIONS]", ";;Parameter            Value", "REPORT_2D              YES",
          f"OUTPUT_FILE            {NAME}.2d.h5",
          f"RAINFALL_MODE          {'NATURAL_NEIGHBOUR' if rain else 'NONE'}",
          "COUPLING_AREA          AUTO", "DRY_DEPTH              0.003", "MAX_TIMESTEP           10",
          "CELL_CLOSURE           VFR", "FACE_RECONSTRUCTION    VFR_FACE", ""]
    L += ["[2D_MESH_FILE]", ";; FILE  <path relative to this .inp, or absolute>", f"FILE  {mesh_file}", ""]
    return "\n".join(L).rstrip() + "\n"


SCENARIOS = [
    # id, name, parent, description
    ("base", "King tide, no rain", None,
     "The 15 November 2024 king tide as Sewells Point recorded it (3.8 ft NAVD88 at 8 am), on a dry day. Seawater backs up through the outfalls and bubbles out of the inlets."),
    ("s-valves", "King tide with check valves", "base",
     "The same tide with a check valve (flap gate) on every storm-sewer outfall: the tide no longer comes up through the drains, but where the shore is low it still comes over the top, so most of the flooding stays."),
    ("s-2050", "King tide in 2050", "base",
     "The same tide on 2050 sea levels: 1.5 ft higher (rounded from NOAA's 2022 Intermediate scenario for Sewells Point)."),
    ("s-2100", "King tide in 2100", "base",
     "The same tide on 2100 sea levels: 4 ft higher (rounded from NOAA's 2022 Intermediate scenario for Sewells Point)."),
    ("s-ophelia", "Ophelia: surge plus rain", "base",
     "Tropical Storm Ophelia's surge on 23 September 2023 (4.1 ft NAVD88 at 2 am) with about 4 inches of rain in 6 hours peaking at high tide: rain and seawater meet in the streets."),
    ("s-gate", "Ophelia with a tide gate and check valves", "s-ophelia",
     "A tide gate across the mouth of The Hague, closed at low water before the storm, and check valves on every outfall. Rain still falls inside the gate, so the basin fills from the land side only."),
]


def write_models(nodes, links, verts, tris, n, coupling, edges, sea_edges, wet) -> dict[str, Path]:
    title = [
        "Norfolk coastal flooding demo: The Hague and Ghent, Norfolk, Virginia. City storm sewers, USGS lidar,",
        "NOAA Sewells Point tides. A demonstration built from public data, not the City of Norfolk's model.",
    ]
    outs = sorted(k for k, v in nodes.items() if v["outfall"])
    # Outfalls inside the tide gate: on the basin side of the gate line.
    from shapely.geometry import LineString, Point

    gate = LineString(GATE)
    (gx0, gy0), (gx1, gy1) = GATE
    side = lambda x, y: (gx1 - gx0) * (y - gy0) - (gy1 - gy0) * (x - gx0)
    paths: dict[str, Path] = {}
    def lvl(ev) -> float:
        """The tide at the start of the run: the harbour starts full to it."""
        rows = json.loads((OUT / "tides" / f"{ev[0]}.json").read_text())["rows"]
        return next((v for t, v in rows if t >= ev[1]), rows[-1][1])

    write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, coupling, edges, sea_edges, "", wet, lvl(KING))
    for sid, _name, _parent, _desc in SCENARIOS:
        if sid == "base":
            text = inp_text(nodes, links, KING, title=title)
            p = OUT / f"{NAME}.inp"
        else:
            sdir = OUT / "scenarios" / sid.removeprefix("s-")
            sdir.mkdir(parents=True, exist_ok=True)
            p = sdir / f"{NAME}.inp"
            mesh = f"../../{NAME}.2dm"
            if sid in SLR:
                # Sea level rise starts the water higher too.
                write_2dm(sdir / f"{NAME}.2dm", verts, tris, n, coupling, edges, sea_edges, f" (+{SLR[sid]:g} ft sea level)", wet, lvl(KING) + SLR[sid])
                mesh = f"{NAME}.2dm"
            elif sid == "s-ophelia":
                write_2dm(sdir / f"{NAME}.2dm", verts, tris, n, coupling, edges, sea_edges, " (Ophelia)", wet, lvl(OPHELIA))
                mesh = f"{NAME}.2dm"
            if sid == "s-valves":
                text = inp_text(nodes, links, KING, gated=set(outs), mesh_file=mesh, title=title)
            elif sid in SLR:
                text = inp_text(nodes, links, KING, offset=SLR[sid], mesh_file=mesh, title=title)
            elif sid == "s-ophelia":
                text = inp_text(nodes, links, OPHELIA, rain=True, mesh_file=mesh, title=title)
            elif sid == "s-gate":
                write_2dm(sdir / f"{NAME}.2dm", raise_gate(verts), tris, n, coupling, edges, sea_edges, " (tide gate closed)", wet, lvl(OPHELIA))
                text = inp_text(nodes, links, OPHELIA, rain=True, gated=set(outs), mesh_file=f"{NAME}.2dm", title=title)
                # Behind the closed gate the basin is held at the pool level, not the tide.
                inner = [k for k in outs if side(nodes[k]["x"], nodes[k]["y"]) > 0 and gate.distance(Point(nodes[k]["x"], nodes[k]["y"])) < 4000]
                lines = text.splitlines()
                for i, ln in enumerate(lines):
                    tok = ln.split()
                    if tok and tok[0] in inner and len(tok) >= 4 and tok[2] == "TIMESERIES":
                        lines[i] = f"{tok[0]:<22} {tok[1]:<10} FIXED      {GATE_POOL:<16.2f} YES"
                text = "\n".join(lines) + "\n"
            else:
                raise SystemExit(sid)
        p.write_text(text)
        paths[sid] = p
    (OUT / "scenarios.json").write_text(json.dumps({
        "version": 1,
        "scenarios": [
            {"id": sid, "name": nm, "parent": par, "inp": str(paths[sid].relative_to(OUT)).replace("\\", "/"),
             "created": "2026-12-09T00:00:00+00:00", "description": desc}
            for sid, nm, par, desc in SCENARIOS
        ],
    }, indent=2) + "\n")
    return paths


def run(inp: Path) -> None:
    from openswmm.engine import Solver

    t0 = time.time()
    with Solver(str(inp), str(inp.with_suffix(".rpt")), str(inp.with_suffix(".out"))) as s:
        while True:
            el = s.step()
            if not el or el.total_seconds() <= 0:
                break
    print(f"  ran {inp.relative_to(REPO)} in {time.time() - t0:.0f} s")


def write_gis(nodes, links, src: Path) -> None:
    """Map layers for the viewer, in lon/lat: the city's pipes and structures, the tide gate."""
    from pyproj import Transformer

    tr = Transformer.from_crs(CRS, "EPSG:4326", always_xy=True)
    gdir = VIEWER / "gis"
    gdir.mkdir(parents=True, exist_ok=True)
    x0, y0, x1, y1 = AOI
    st = json.loads((src / "norfolk_storm_structures.json").read_text())
    feats = []
    for f in st:
        g = f.get("geometry")
        a = f["attributes"]
        if not g or not (x0 <= g["x"] <= x1 and y0 <= g["y"] <= y1):
            continue
        if a.get("STRUCTURE_TYPE") != "OF":
            continue
        lon, lat = tr.transform(g["x"], g["y"])
        feats.append({"type": "Feature", "properties": {"id": a.get("STRUCTURE_NUMBER"), "type": a.get("GENERAL_TYPE")},
                      "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]}})
    (gdir / "outfalls.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    lon, lat = tr.transform([p[0] for p in GATE], [p[1] for p in GATE])
    (gdir / "tide_gate.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [{
        "type": "Feature", "properties": {"name": "Tide gate (proposed, closed)"},
        "geometry": {"type": "LineString", "coordinates": [[round(a, 6), round(b, 6)] for a, b in zip(lon, lat)]}}]}))


def package(sid: str) -> None:
    """Package one finished run for the browser viewer, via scripts/build_viewer_2d_example.py.

    Each scenario folder is copied, with its mesh, to a scratch project folder (the packager opens
    it through the app's own API, which writes its own state files there), then packaged as
    ``norfolk-coastal[-<scenario>]``.
    """
    import subprocess
    import tempfile

    folder = OUT if sid == "base" else OUT / "scenarios" / sid[2:]
    inp = folder / f"{NAME}.inp"
    if not (folder / f"{NAME}.2d.h5").exists():
        raise SystemExit(f"{sid}: no 2D results in {folder}; run it first")
    mesh = folder / f"{NAME}.2dm"
    if not mesh.exists():
        mesh = OUT / f"{NAME}.2dm"
    name = "norfolk-coastal" + ("" if sid == "base" else "-" + sid[2:])
    with tempfile.TemporaryDirectory() as td:
        t = Path(td)
        text = re.sub(r"(?m)^(FILE\s+)\S+.*$", lambda m: m.group(1) + f"{NAME}.2dm", inp.read_text())
        (t / inp.name).write_text(text)
        shutil.copy(mesh, t / f"{NAME}.2dm")
        for ext in (".rpt", ".out", ".2d.h5"):
            shutil.copy(folder / f"{NAME}{ext}", t / f"{NAME}{ext}")
        shutil.copy(OUT / "saturday-swmm-project.json", t / "saturday-swmm-project.json")
        subprocess.run([sys.executable, str(REPO / "scripts" / "build_viewer_2d_example.py"), str(t), str(VIEWER), name], check=True)
    if sid != "base":
        # The browser needs the model only once; scenarios load as result sets beside it.
        (VIEWER / f"{name}.inp").unlink(missing_ok=True)


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if "--package-only" in sys.argv:
        for sid in ("base", "s-valves", "s-2050", "s-2100", "s-ophelia", "s-gate"):
            if not ONLY or sid == ONLY:
                package(sid)
        return 0
    src = OUT / "site-data"
    dem = src / "usgs_3dep_lidar_5ft.tif"
    if FETCH or not dem.exists():
        fetch_lidar(dem)
        print(f"  lidar: {dem.stat().st_size / 1e6:.1f} MB")
    if FETCH or not (src / "norfolk_storm_pipes.json").exists():
        fetch_norfolk(src)
    for ev in (KING, OPHELIA):
        if FETCH or not (OUT / "tides" / f"{ev[0]}.json").exists():
            fetch_tide(OUT / "tides", ev)

    z, T, water = terrain(dem)
    verts, tris, n, wet = build_mesh(z, T, water)
    edges = boundary_edges(tris)
    # Sea edges: exterior edges whose midpoint is in open water.
    # Sea edges: exterior edges of open-water cells, on one side of the mesh only. With the tide
    # set on two sides (south and west), the stage boundaries pass a current round the corner
    # between them that never dies down; on one side, with a rough strip inside it, they don't.
    x0, y0, x1, y1 = AOI
    sides: dict[str, list[tuple[int, int]]] = {}
    for ti, k, a, b in edges:
        if not wet[ti]:
            continue
        mx, my = (verts[a, 0] + verts[b, 0]) / 2, (verts[a, 1] + verts[b, 1]) / 2
        side = min((abs(mx - x0), "W"), (abs(mx - x1), "E"), (abs(my - y0), "S"), (abs(my - y1), "N"))[1]
        sides.setdefault(side, []).append((ti, k))
    sea_side = max(sides, key=lambda s_: len(sides[s_]))
    sea_edges = set(sides[sea_side])
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    from scipy.spatial import cKDTree as _KD

    sea_tris = np.array(sorted({ti for ti, _ in sea_edges}))
    dist, _ = _KD(np.c_[cx[sea_tris], cy[sea_tris]]).query(np.c_[cx, cy])
    n = np.where(wet & (dist <= SPONGE_FT), SPONGE_N, n)
    print(f"  tide boundary on the {sea_side} side ({', '.join(f'{k} {len(v)}' for k, v in sides.items())} open-water edges)")
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles, {len(edges):,} outer edges ({len(sea_edges)} on the water)")

    nodes, links = build_network(z, T, water, src)
    n_out = sum(1 for v in nodes.values() if v["outfall"])
    print(f"  sewers: {len(nodes)} nodes ({n_out} outfalls), {len(links)} pipes")

    # Couple every junction to its nearest free vertex on land.
    from scipy.spatial import cKDTree

    tree = cKDTree(verts[:, :2])
    used: set[int] = set()
    coupling: list[tuple[int, str]] = []
    for k in sorted(nodes):
        nd = nodes[k]
        if nd["outfall"]:
            continue
        _, idx = tree.query((nd["x"], nd["y"]), k=8)
        vid = next((int(v) for v in idx if int(v) not in used), None)
        if vid is None:
            continue
        used.add(vid)
        coupling.append((vid, k))
    print(f"  coupled nodes: {len(coupling)}")

    paths = write_models(nodes, links, verts, tris, n, coupling, edges, sea_edges, wet)
    import pyproj

    (OUT / "saturday-swmm-project.json").write_text(json.dumps({
        "crs": CRS, "crs_proj4": pyproj.CRS(CRS).to_proj4(), "crs_source": "user"}, indent=2) + "\n")
    write_gis(nodes, links, src)

    if RUN:
        for sid, p in paths.items():
            if ONLY and sid != ONLY:
                continue
            run(p)
            if PACKAGE:
                package(sid)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
