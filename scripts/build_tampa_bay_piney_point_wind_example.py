"""Build model 2 of the Piney Point release: the bay with wind, rivers and more mixing.

    python scripts/build_tampa_bay_piney_point_wind_example.py            # build and run
    python scripts/build_tampa_bay_piney_point_wind_example.py --no-run   # write the model only
    python scripts/build_tampa_bay_piney_point_wind_example.py --package-only

Model 1 (scripts/build_tampa_bay_piney_point_example.py) moves the release with the tide
alone. Next to USF's TBCOM tracer run it spreads too slowly: by 10 April 2021 USF's plume
has reached the bay mouth and the Gulf while model 1's is still bunched up at Port Manatee.
Model 2 keeps model 1's data and method and changes six things:

* Wind: the hourly mean of six stations' 10 m wind (NOAA CO-OPS 8726520 St. Petersburg,
  8726607 Old Port Tampa, 8726724 Clearwater Beach; ASOS PIE, TPA and SRQ from the Iowa
  Environmental Mesonet), uniform over the mesh, through OpenSWMM's [2D_OPTIONS]
  WIND_STRESS (Wu 1982 drag). WIND_STRESS is a contributed engine patch
  (docs: openswmm.engine docs/design/2d-wind-stress.md); until it is in a released
  OpenSWMM this model runs only with an engine built from that patch, so the run uses the
  command-line engine named by OPENSWMM_CLI.
* Rivers: the Alafia (USGS 02301500), Little Manatee (02300500) and Manatee (02299950)
  daily flows enter as flow boundaries at their mouths. The Hillsborough (02304500) is on
  the list too, but it ran at 0 cfs below its dam in April 2021.
* Mixing: DISPERSION 20 m²/s (about 215 ft²/s), the order of the tidal dispersion
  reported for estuary mouths of this size, in place of model 1's 1 m²/s. It was not tuned.
* The bay mouth: cells of 600 ft from Egmont Key to the Skyway (1,200 ft in model 1).
* The model area reaches north to about Tarpon Springs (28.24° N, model 1 28.12° N), so a
  plume drifting north along the Pinellas beaches is not cut off by the tide boundary.
* The release: 25 cfs from noon on 30 March, 38.5 cfs from 2 April to the end of 8 April,
  28.7 million ft³ in all, the reported total (model 1: 30.3 million ft³).

Everything else is model 1: CUDEM topobathy, the Clearwater Beach tide on the Gulf edges,
2D shallow water with local time stepping (here 6 levels, model 1 4), no density, no
shelf currents.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_tampa_bay_piney_point_example as m1  # noqa: E402

NAME = "Tampa_Bay_Piney_Point_Wind"
OUT = m1.REPO / "examples" / NAME
VIEWER = m1.REPO / "frontend" / "public" / "examples" / "tampa-bay-piney-point-wind"

m1.NAME, m1.OUT, m1.VIEWER = NAME, OUT, VIEWER
m1.LONLAT = (-83.25, 27.30, -82.35, 28.24)
m1.RELEASE = [
    ("2021-03-28 00:00", 0.0), ("2021-03-30 11:00", 0.0), ("2021-03-30 12:00", 25.0), ("2021-04-02 00:00", 25.0),
    ("2021-04-02 01:00", 38.5), ("2021-04-09 00:00", 38.5), ("2021-04-09 01:00", 0.0), ("2021-04-30 00:00", 0.0),
]
DISPERSION_M2S = 20.0
LTS_TIERS = 6
#: The bay mouth, Egmont Key to the Skyway (lon, lat box), meshed at MOUTH_FT.
MOUTH = (-82.80, 27.55, -82.60, 27.66)
MOUTH_FT = 600.0

#: River mouths (lon, lat) and their USGS daily-flow gauges.
RIVERS = {
    "ALAFIA": ("02301500", (-82.405, 27.857)),
    "LITTLE_MANATEE": ("02300500", (-82.478, 27.676)),
    "MANATEE": ("02299950", (-82.575, 27.503)),
    "HILLSBOROUGH": ("02304500", (-82.458, 27.940)),
}
RIVER_EDGE_FT = 3000.0
USGS = "https://waterservices.usgs.gov/nwis/dv/"

WIND_COOPS = ["8726520", "8726607", "8726724"]
WIND_ASOS = ["PIE", "TPA", "SRQ"]
MESONET = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"


# ---------------------------------------------------------------- data
def fetch_rivers(dest: Path) -> None:
    d = m1.get_json(USGS, {"sites": ",".join(s for s, _ in RIVERS.values()), "parameterCd": "00060",
                           "startDT": m1.START[:10], "endDT": m1.END[:10], "format": "json"})
    out = {}
    for ts in d["value"]["timeSeries"]:
        site = ts["sourceInfo"]["siteCode"][0]["value"]
        out[site] = [(r["dateTime"][:10], float(r["value"])) for r in ts["values"][0]["value"]]
    (dest / "usgs_river_flows.json").write_text(json.dumps({"units": "cfs, daily mean", "sites": out}))
    print(f"  rivers: {', '.join(f'{k} {sum(v for _, v in r) / len(r):.0f} cfs' for k, r in out.items())}")


def fetch_wind(dest: Path) -> None:
    import csv
    import io
    import time
    import urllib.error
    import urllib.request

    begin, end = m1.START[:10].replace("-", ""), m1.END[:10].replace("-", "")
    rows: dict[str, list] = {}
    for st in WIND_COOPS:
        d = m1.get_json(m1.NOAA, {"station": st, "product": "wind", "begin_date": begin, "end_date": end,
                                  "time_zone": "lst", "units": "metric", "interval": "h", "format": "json",
                                  "application": "Saturday-SWMM"})
        rows[f"coops_{st}"] = [(r["t"], r["s"], r["d"]) for r in d["data"]]
    y0, mo0, d0 = m1.START[:10].split("-")
    y1, mo1, d1 = m1.END[:10].split("-")
    for st in WIND_ASOS:
        q = (f"{MESONET}?station={st}&data=sknt&data=drct&year1={y0}&month1={int(mo0)}&day1={int(d0) - 1}"
             f"&year2={y1}&month2={int(mo1)}&day2={int(d1) + 1}&tz=Etc/GMT%2B5&format=onlycomma&latlon=no"
             "&missing=M&trace=T&report_type=3")
        for attempt in range(6):  # the mesonet service rate-limits (HTTP 429)
            try:
                with urllib.request.urlopen(urllib.request.Request(q, headers=m1.H), timeout=120) as r:
                    text = r.read().decode()
                break
            except urllib.error.HTTPError as e:
                if e.code != 429 or attempt == 5:
                    raise
                time.sleep(15 * (attempt + 1))
        rows[f"asos_{st}"] = [(x["valid"], x["sknt"], x["drct"]) for x in csv.DictReader(io.StringIO(text))]
    (dest / "wind_stations.json").write_text(json.dumps({
        "time_zone": "LST (UTC-5)", "coops": "speed m/s, direction from (deg)", "asos": "speed knots, direction from (deg)",
        "rows": rows}))
    print(f"  wind: {', '.join(f'{k} {len(v)}' for k, v in rows.items())}")


def wind_series(src: Path) -> list[tuple[str, float, float]]:
    """Hourly station-mean wind: (LST time, speed m/s, from-bearing unwrapped)."""
    import pandas as pd

    data = json.loads((src / "wind_stations.json").read_text())["rows"]
    us, vs = [], []
    for k, rows in data.items():
        df = pd.DataFrame(rows, columns=["t", "s", "d"])
        t = pd.to_datetime(df["t"])
        s = pd.to_numeric(df["s"], errors="coerce") * (0.514444 if k.startswith("asos") else 1.0)
        d = np.radians(pd.to_numeric(df["d"], errors="coerce"))
        f = pd.DataFrame({"u": (-s * np.sin(d)).values, "v": (-s * np.cos(d)).values}, index=t).resample("1h").mean()
        us.append(f["u"])
        vs.append(f["v"])
    win = slice(m1.START, m1.END)
    U = pd.concat(us, axis=1).mean(axis=1).loc[win].interpolate(limit_direction="both")
    V = pd.concat(vs, axis=1).mean(axis=1).loc[win].interpolate(limit_direction="both")
    spd = np.hypot(U.values, V.values)
    frm = np.degrees(np.unwrap(np.arctan2(-U.values, -V.values)))
    return [(f"{t:%Y-%m-%d %H:%M}", float(s), float(d)) for t, s, d in zip(U.index, spd, frm)]


# ---------------------------------------------------------------- the model
_build_mesh = m1.build_mesh


def build_mesh(z, T, port_xy):
    """Model 1's mesh with the bay mouth refined: MeshKit takes the smallest region size."""
    from pyproj import Transformer
    from shapely.geometry import box

    tr = Transformer.from_crs("EPSG:4326", m1.CRS, always_xy=True)
    x0, y0 = tr.transform(MOUTH[0], MOUTH[1])
    x1, y1 = tr.transform(MOUTH[2], MOUTH[3])
    mouth = box(x0, y0, x1, y1)
    import meshkit

    real_run = meshkit.run

    def run(request, **kw):
        request["size_field"]["regions"].append({"ring": [list(c) for c in mouth.exterior.coords[:-1]], "size": MOUTH_FT})
        return real_run(request, **kw)

    meshkit.run = run
    try:
        return _build_mesh(z, T, port_xy)
    finally:
        meshkit.run = real_run


m1.build_mesh = build_mesh
_write_2dm = m1.write_2dm
RIVER_EDGES: dict[str, list[tuple[int, int, float]]] = {}


def write_2dm(path, verts, tris, n, level, edges, sea, port):
    """Model 1's mesh file, with the river mouths' shore edges as flow boundaries."""
    from pyproj import Transformer

    tr = Transformer.from_crs("EPSG:4326", m1.CRS, always_xy=True)
    taken = set(sea) | set(port)
    for name, (_, ll) in RIVERS.items():
        xy = tr.transform(*ll)
        cand = []
        # Prefer wet shore edges close to the mouth; shallow river mouths (the
        # Little Manatee) may only have edges near 0 ft, so widen the search.
        for zmax, reach in ((-1.0, 3), (2.0, 3), (2.0, 7)):
            for ti, k, a, b in edges:
                if (ti, k) in taken:
                    continue
                mx, my = (verts[a, :2] + verts[b, :2]) / 2
                zb = (verts[a, 2] + verts[b, 2]) / 2
                d = math.dist((mx, my), xy)
                if d < RIVER_EDGE_FT * reach and zb < zmax:
                    cand.append((d, ti, k, math.dist(verts[a, :2], verts[b, :2]) * 0.3048))
            if cand:
                break
        cand.sort()
        near = [c for c in cand if c[0] < cand[0][0] + RIVER_EDGE_FT][:4] if cand else []
        if not near:
            raise SystemExit(f"no shore edge near the {name} mouth")
        RIVER_EDGES[name] = [(ti, k, L) for _, ti, k, L in near]
        taken |= {(ti, k) for _, ti, k, _ in near}
        print(f"  {name}: {len(near)} edges, nearest {near[0][0]:.0f} ft from the mouth")
    _write_2dm(path, verts, tris, n, level, edges, sea, port)
    text = path.read_text()
    lines = []
    for ln in text.splitlines():
        p = ln.split()
        if len(p) >= 3 and p[2] == "WALL":
            key = (int(p[0]), int(p[1]))
            for name, es in RIVER_EDGES.items():
                if any((ti, k) == key for ti, k, _ in es):
                    ln = f"{p[0]} {p[1]} TS_FLOW RIVER_{name}"
        lines.append(ln)
    path.write_text("\n".join(lines) + "\n")


m1.write_2dm = write_2dm
_inp_text = m1.inp_text


def inp_text(tide, port_edges, port_len_m, gauge_xy, aoi):
    text = _inp_text(tide, port_edges, port_len_m, gauge_xy, aoi)
    src = OUT / "site-data"
    flows = json.loads((src / "usgs_river_flows.json").read_text())["sites"]
    rows = [";", ";; River inflows, USGS daily mean flow (cfs) at the gauge, shared over the mouth's edges, "
            "per metre of edge, negative into the mesh"]
    for name, (site, _) in RIVERS.items():
        L = sum(e[2] for e in RIVER_EDGES[name])
        rows.append(f";; {name}: USGS {site}, {len(RIVER_EDGES[name])} edges ({L:.0f} m)")
        for day, q in flows.get(site, []):
            d, hm = m1.fmt_dt(f"{day} 12:00")
            rows.append(f"RIVER_{name}  {d}  {hm}  {-q / L:.5f}")
        if not flows.get(site):
            rows.append(f"RIVER_{name}  {m1.fmt_dt(m1.START)[0]}  00:00  0")
    rows += [";", ";; Station-mean 10 m wind (CO-OPS 8726520 8726607 8726724, ASOS PIE TPA SRQ), m/s, LST"]
    w = wind_series(src)
    for t, s, _ in w:
        d, hm = m1.fmt_dt(t)
        rows.append(f"WIND_SPEED  {d}  {hm}  {s:.3f}")
    rows.append(";; Direction the wind blows from, degrees clockwise from north, unwrapped across north")
    for t, _, f in w:
        d, hm = m1.fmt_dt(t)
        rows.append(f"WIND_DIR  {d}  {hm}  {f:.1f}")
    text = text.replace("\n\n[REPORT]", "\n" + "\n".join(rows) + "\n\n[REPORT]", 1)
    text = text.replace("DISPERSION             1.0", f"DISPERSION             {DISPERSION_M2S:g}")
    text = text.replace("MAX_TIMESTEP           30", f"MAX_TIMESTEP           30\nLTS_TIERS              {LTS_TIERS}\n"
                        ";; Wind on the water (contributed OpenSWMM patch: docs/design/2d-wind-stress.md)\n"
                        "WIND_STRESS            YES\nWIND_SPEED_SERIES      WIND_SPEED\n"
                        "WIND_DIRECTION_SERIES  WIND_DIR\nWIND_SPEED_UNITS       MPS\nWIND_DRAG              WU1982")
    text = text.replace("Piney Point, spring 2021:", "Piney Point, spring 2021 (model 2: wind, rivers, more mixing):", 1)
    return text


m1.inp_text = inp_text


def run(inp: Path) -> None:
    cli = os.environ.get("OPENSWMM_CLI")
    if not cli:
        raise SystemExit("set OPENSWMM_CLI to an openswmm command-line engine built with WIND_STRESS")
    t0 = time.time()
    subprocess.run([cli, inp.name, inp.with_suffix(".rpt").name, inp.with_suffix(".out").name], cwd=inp.parent,
                   check=True, stdout=subprocess.DEVNULL)
    print(f"  ran {inp.relative_to(m1.REPO)} in {time.time() - t0:.0f} s")


m1.run = run


def main() -> int:
    src = OUT / "site-data"
    src.mkdir(parents=True, exist_ok=True)
    m1_src = m1.REPO / "examples" / "Tampa_Bay_Piney_Point" / "site-data"
    if not (src / "usgs_river_flows.json").exists() or m1.FETCH:
        fetch_rivers(src)
    if not (src / "wind_stations.json").exists() or m1.FETCH:
        fetch_wind(src)
    if not (src / f"noaa_{m1.TIDE_STATION}_tide.json").exists():
        for f in m1_src.glob("noaa_*_tide.json"):
            (src / f.name).write_bytes(f.read_bytes())
    return m1.main()


if __name__ == "__main__":
    sys.exit(main())
