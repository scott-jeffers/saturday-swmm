"""Build the full Valley Creek 1D-2D flagship example (Exton to Downingtown, about 20.6 sq mi).

    python scripts/build_valley_creek_example.py            # build from cached source data
    python scripts/build_valley_creek_example.py --fetch    # download the source data again
    python scripts/build_valley_creek_example.py --no-run   # write the model, skip the runs

The 1D network is built by the downtown Exton builder (``build_exton_example.py``), pointed
at Valley Creek's mouth on the East Branch Brandywine instead of downtown Exton: the same
public data (Chester County MS4 inventory, USGS 3DEP lidar and NHD, StreamStats, Chester
County roads, NLCD and SSURGO), the same estimated pipe sizes and depths, the same traced
subcatchments. The county inventory has pipes for West Whiteland only, so East Whiteland,
Uwchlan and the other townships in the watershed drain through their mapped and traced
creeks, swales and road culverts.

The 2D surface (``build_valley_creek_2d``) covers the valley floors of Valley Creek and its
tributaries, meshed with HydroCouple MeshKit.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_exton_example as E  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
E.OUT = REPO / "examples" / "Valley_Creek"
E.SRC = E.OUT / "source"
E.VIEWER = REPO / "frontend" / "public" / "examples" / "valley-creek"
E.NAME = "Valley_Creek"
#: Valley Creek just above its mouth on the East Branch Brandywine (Downingtown).
E.OUTLET_LL = (-75.6665, 39.9690)
#: Everything the watershed can touch (lon/lat).
E.BIG_LL = (-75.692, 39.960, -75.570, 40.064)
E.FETCH_LL = E.BIG_LL
E.arcgis_query.__defaults__ = (E.BIG_LL, "*")

TITLE = [
    "Valley Creek 1D-2D flagship demo: the whole 20.6 sq mi watershed from Exton to Downingtown, with West Whiteland's",
    "storm sewers (sizes and depths ESTIMATED), creeks, culverts and a MeshKit 2D surface. Built from public data; not a township model.",
]


def retitle(path: Path) -> None:
    lines = path.read_text().splitlines()
    i = lines.index("[TITLE]")
    j = next(k for k in range(i + 1, len(lines)) if lines[k].startswith("["))
    lines[i + 1:j] = TITLE + [""]
    path.write_text("\n".join(lines) + "\n")


def fetch_sources() -> None:
    """The Exton builder's downloads, with the slow county road service tried last and retried."""
    import time

    real = E.arcgis_query

    def query(url, env=E.BIG_LL, fields="*"):
        for attempt in range(6):
            try:
                return real(url, env, fields)
            except Exception as exc:  # noqa: BLE001 - public services drop connections
                if attempt == 5:
                    raise
                print(f"  {url.rsplit('/', 2)[-2]}: {exc}; retrying", flush=True)
                time.sleep(30 * (attempt + 1))

    E.arcgis_query = query
    try:
        E.fetch_sources()
    finally:
        E.arcgis_query = real


#: Lidar below this (ft) is a quarry pit, not ground water can drain from: the mouth of
#: Valley Creek is at about 198 ft.
PIT_BELOW_FT = 190.0


def fill_pits(path: Path) -> int:
    """Fill quarry pits in a lidar grid to their spill level (priority flood around them).

    The bare-earth lidar shows an open quarry near Downingtown about 60 ft below sea level.
    Left in, the creek beds traced through it drag every invert downstream below the creek's
    mouth. Filled, the pit is a flat at its rim, the level water would spill out of it at.
    """
    import heapq

    import numpy as np
    import rasterio

    with rasterio.open(path) as src:
        z = src.read(1).astype("float64")
        prof = src.profile
    pit = (z > -9000) & (z < PIT_BELOW_FT)
    if not pit.any():
        return 0
    r, c = np.where(pit)
    pad = int(4000 / abs(prof["transform"].a))  # cells: 4,000 ft around the pit
    r0, r1 = max(r.min() - pad, 0), min(r.max() + pad, z.shape[0] - 1)
    c0, c1 = max(c.min() - pad, 0), min(c.max() + pad, z.shape[1] - 1)
    w = z[r0:r1 + 1, c0:c1 + 1].copy()
    h, wd = w.shape
    seen = np.zeros_like(w, dtype=bool)
    heap = []
    for i in range(h):
        for j in (0, wd - 1):
            heap.append((w[i, j], i, j)); seen[i, j] = True
    for j in range(wd):
        for i in (0, h - 1):
            if not seen[i, j]:
                heap.append((w[i, j], i, j)); seen[i, j] = True
    heapq.heapify(heap)
    while heap:
        v, i, j = heapq.heappop(heap)
        for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            a, b = i + di, j + dj
            if 0 <= a < h and 0 <= b < wd and not seen[a, b]:
                seen[a, b] = True
                if w[a, b] < v:
                    w[a, b] = v
                heapq.heappush(heap, (w[a, b], a, b))
    # Keep only the depressions that hold a pit; other hollows in the window stay as they are.
    from scipy.ndimage import label

    orig = z[r0:r1 + 1, c0:c1 + 1]
    lab, _ = label(w > orig + 0.01)
    keep = np.isin(lab, np.unique(lab[pit[r0:r1 + 1, c0:c1 + 1] & (lab > 0)]))
    filled = int(keep.sum())
    z[r0:r1 + 1, c0:c1 + 1] = np.where(keep, w, orig)
    with rasterio.open(path, "w", **prof) as dst:
        dst.write(z.astype(prof["dtype"]), 1)
    return filled


def free_dead_ends(path: Path) -> list[str]:
    """Creek ends that don't reach the outlet (a tributary that sinks into a pond or quarry,
    or leaves the watershed) drain to a free outfall through a short open channel, so water
    there leaves the model instead of piling up in a dead-end node."""
    text = path.read_text()
    lines = text.splitlines()
    sec, links_from, junc, coords = None, set(), {}, {}
    for ln in lines:
        s = ln.strip()
        if s.startswith("["):
            sec = s
            continue
        if not s or s.startswith(";"):
            continue
        t = s.split()
        if sec in ("[CONDUITS]", "[ORIFICES]", "[WEIRS]", "[OUTLETS]", "[PUMPS]"):
            links_from.add(t[1])
        elif sec == "[JUNCTIONS]":
            junc[t[0]] = float(t[1])
        elif sec == "[COORDINATES]":
            coords[t[0]] = (float(t[1]), float(t[2]))
    dead = [n for n in junc if n not in links_from and E.re.match(r"^T\d+-\d+$", n)]
    add = {
        "[OUTFALLS]": [f"{n}_OUT{'':<14}{junc[n] - 0.1:<10.2f}FREE                    NO" for n in dead],
        "[CONDUITS]": [f"{n}_END{'':<14}{n:<22}{n}_OUT{'':<14}20.0     0.040  {junc[n]:.2f}   {junc[n] - 0.1:.2f}   0  0" for n in dead],
        "[XSECTIONS]": [f"{n}_END{'':<14}RECT_OPEN  6  30  0  0  1" for n in dead],
        "[COORDINATES]": [f"{n}_OUT{'':<14}{coords[n][0] + 15:.2f}  {coords[n][1]:.2f}" for n in dead],
    }
    for name, rows in add.items():
        k = lines.index(name) + 1
        while k < len(lines) and lines[k].strip() and not lines[k].startswith("["):
            k += 1
        lines[k:k] = rows
    path.write_text("\n".join(lines) + "\n")
    return dead


def main() -> None:
    E.OUT.mkdir(parents=True, exist_ok=True)
    print("source data …", flush=True)
    fetch_sources()
    for tag in ("5ft", "10ft"):
        n = fill_pits(E.SRC / f"usgs_3dep_{tag}.tif")
        print(f"  {tag} lidar: {n:,} quarry-pit cells filled to their spill level", flush=True)
    E.build()
    E.name_links()
    inp = E.OUT / f"{E.NAME}.inp"
    (E.OUT / "saturday-swmm-project.json").write_text(json.dumps({"crs": "EPSG:2272"}, indent=2) + "\n")
    E.from_g5()
    E.design({})
    E.write_inp(inp)
    print("site data (NLCD, SSURGO, 3DEP) …", flush=True)
    imperv, infil = E.site_data()
    E.design_again(imperv)
    E.write_inp(inp, imperv, infil)
    retitle(inp)
    dead = free_dead_ends(inp)
    print(f"  creek ends that don't reach the outlet, now draining to free outfalls: {', '.join(dead) or 'none'}", flush=True)
    nj = sum(1 for v in E.nodes.values() if v["kind"] not in ("outfall", "free_outfall", "basin"))
    print(f"wrote {inp.name}: {nj} junctions, {sum(1 for l in E.links if l['kind'] in ('pipe', 'channel', 'culvert', 'outlet_channel'))} conduits, "
          f"{sum(1 for v in E.nodes.values() if v['kind'] == 'basin')} basins, {len(E.subcatchments)} subcatchments, {len(E.transects)} transects", flush=True)
    E.gis_files()
    E.gis()
    E.storms()
    if "--no-run" not in sys.argv:
        E.run(inp)
        E.validate(imperv, infil)


if __name__ == "__main__":
    import threading

    # The whole watershed's creek network is deeper than Python's default recursion allows.
    sys.setrecursionlimit(200_000)
    threading.stack_size(512 * 1024 * 1024)
    t = threading.Thread(target=main)
    t.start()
    t.join()
