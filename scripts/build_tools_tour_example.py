"""Build the "Tools tour" example: one model set up so each analysis tool has something to show.

    python scripts/build_tools_tour_example.py          # write, run, copy to the online viewer
    python scripts/build_tools_tour_example.py --no-run # write the .inp files only

It starts from the Drexel campus sewers without LID (examples/Drexel_Campus,
scenario "No LID") and changes them on purpose:

* Pipes are resized so the 10-year 24-hour storm, the model's own rainfall,
  passes every pipe, then four pipes are made two sizes too small. Design
  checks → Pipe capacity fails on them and its Fix link resizes them.
* Pipe C030 is entered as 10 ft long (it is 236 ft on the map) and the model
  routes with a fixed 30-second step. The status report flags C030 and its
  neighbours for flow instability: Runs → Problems lists them.
* The base model is run under its own 10-year storm and, as the app runs
  library storms, the 2- and 100-year storms, so Runs → Worst case has three
  storms to combine.
* Scenario "Rain year" runs a synthetic year of hourly rain (about 44 in on
  about 115 wet days, like Philadelphia; not a real record) with monthly
  evaporation and 1-hour reporting, for Results → Statistics.
* Two GIS layers, proposed manholes and pipes west of MH059, are ready for
  Map → Layers → Add to the model.

Desktop example: examples/Tools_Tour (the base run under its 10-year storm and
the rain year run, with the 2- and 100-year storms in the storm library, a click
away). Online: frontend/public/examples/tools-tour (all four runs).
"""

from __future__ import annotations

import argparse
import json
import math
import random
import re
import shutil
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "scripts"))

EX = ROOT / "examples" / "Tools_Tour"
STEM = "Tools_Tour"
VIEWER = ROOT / "frontend" / "public" / "examples" / "tools-tour"
VSTEM = "tools-tour"
DREXEL = ROOT / "examples" / "Drexel_Campus"
CRS = "EPSG:2272"

SIZES = [1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 7.0, 8.0]  # ft
UNDERSIZED = ["C020", "C040", "C062", "C068"]  # two sizes too small after sizing
SHORT_LINK, SHORT_LENGTH = "C030", 10.0
STORMS = {"2yr": 3.26, "10yr": 4.82, "100yr": 7.70}  # NOAA Atlas 14 24-hour depths, in (Philadelphia)
YEAR = 2025
# Pan evaporation-based monthly rates for Philadelphia, in/day (illustrative).
EVAP = [0.02, 0.03, 0.06, 0.10, 0.14, 0.17, 0.19, 0.16, 0.12, 0.07, 0.04, 0.02]

SCENARIOS = [
    ("base", "Existing pipes", None,
     "Drexel campus sewers with four undersized pipes and a 10-ft pipe routed with a fixed 30-second step. Rain: 10-year 24-hour storm."),
    ("s-year", "Rain year", "rain-year",
     "The same sewers under a synthetic year of hourly rain (about 44 in, Philadelphia-like), with monthly evaporation and 1-hour reporting, for statistics."),
]


# ---------------------------------------------------------------- .inp text helpers
def rows(text: str, section: str) -> list[list[str]]:
    m = re.search(r"^\[" + section + r"\]\n(.*?)(?=^\[|\Z)", text, re.S | re.M)
    return [ln.split() for ln in (m.group(1) if m else "").splitlines() if ln.strip() and not ln.lstrip().startswith(";")]


def set_option(text: str, key: str, value: str) -> str:
    return re.sub(rf"^({key}\s+)\S+", lambda m: m.group(1) + value, text, count=1, flags=re.M)


def set_diameter(text: str, link: str, d: float) -> str:
    return re.sub(rf"^({re.escape(link)}\s+CIRCULAR\s+)\S+", lambda m: m.group(1) + f"{d:.2f}", text, count=1, flags=re.M)


def set_length(text: str, link: str, length: float) -> str:
    return re.sub(rf"^({re.escape(link)}\s+\S+\s+\S+\s+)\S+", lambda m: m.group(1) + f"{length:.1f}", text, count=1, flags=re.M)


def replace_section(text: str, section: str, body: str) -> str:
    return re.sub(r"^\[" + section + r"\]\n.*?(?=^\[|\Z)", lambda _: f"[{section}]\n{body.rstrip()}\n\n", text, count=1, flags=re.S | re.M)


def diameters(text: str) -> dict[str, float]:
    return {r[0]: float(r[2]) for r in rows(text, "XSECTIONS") if r[1] == "CIRCULAR"}


def flow_ratios(rpt: str) -> dict[str, float]:
    """Max/full flow of each conduit, from the Link Flow Summary."""
    out, on = {}, False
    for ln in rpt.splitlines():
        if "Link Flow Summary" in ln:
            on = True
            continue
        if on and ("Flow Classification" in ln or "Conduit Surcharge" in ln):
            break
        p = ln.split()
        if on and len(p) >= 8 and p[1] == "CONDUIT":
            out[p[0]] = float(p[6])
    return out


def storm_series(name: str, depth: float) -> list[str]:
    from build_drexel_example import type2_series

    series = f"{name}24hr"
    lines = [f"; NOAA Atlas 14 {name[:-2]}-yr 24-hr depth {depth} in, NRCS Type II, 5-min intensities (in/hr)"]
    for k, (_, v) in enumerate(type2_series(depth)):
        m = k * 5
        lines.append(f"{series:<16} {m // 60}:{m % 60:02d}      {v:.4f}")
    return lines


def with_storm(text: str, name: str) -> str:
    """The model with its rain gage reading one design storm (and only that storm's series)."""
    ts = ";;Name           Date       Time       Value\n" + "\n".join(storm_series(name, STORMS[name])) + "\n"
    text = replace_section(text, "TIMESERIES", ts)
    return re.sub(r"^(RG1\s+INTENSITY\s+\S+\s+\S+\s+TIMESERIES\s+)\S+", lambda m: m.group(1) + f"{name}24hr", text, count=1, flags=re.M)


# ---------------------------------------------------------------- engine
def run_text(text: str, name: str) -> tuple[str, Path, Path]:
    """Run an .inp text with EPA SWMM 5.2 (what Saturday-SWMM Online runs); returns (.rpt text, .rpt, .out)."""
    from swmm.toolkit import solver

    d = Path(tempfile.mkdtemp())
    inp = d / f"{name}.inp"
    inp.write_text(text, encoding="utf-8")
    rpt, out = inp.with_suffix(".rpt"), inp.with_suffix(".out")
    solver.swmm_run(str(inp), str(rpt), str(out))
    return rpt.read_text(encoding="utf-8", errors="replace"), rpt, out


# ---------------------------------------------------------------- the models
def sized(text: str) -> str:
    """Resize pipes until the 10-year storm leaves every one at or under 95% of full flow."""
    for i in range(6):
        rpt, _, _ = run_text(text, "sizing")
        ratio, d = flow_ratios(rpt), diameters(text)
        bad = {k: v for k, v in ratio.items() if v > 0.95}
        print(f"sizing pass {i + 1}: {len(bad)} pipes over 95% full")
        if not bad:
            return text
        for k, v in bad.items():
            need = d[k] * (v / 0.8) ** 0.375  # Manning: Q ∝ D^(8/3)
            text = set_diameter(text, k, max(next((s for s in SIZES if s >= need - 1e-6), SIZES[-1]), d[k] + 0.25))
    raise SystemExit("Pipe sizing didn't settle")


def base_inp() -> str:
    text = (DREXEL / "scenarios" / "no-lid" / "Drexel_Campus.inp").read_text(encoding="utf-8")
    text = replace_section(
        text, "TITLE",
        "Tools tour: Drexel campus sewers (no LID), set up to show Saturday-SWMM's analysis tools.\n"
        "Four pipes are two sizes too small and C030 is entered 10 ft long with a fixed 30-second routing step, on purpose.\n"
        "Pipes are assumed, not Philadelphia Water's. See ATTRIBUTION.md.",
    )
    text = with_storm(text, "10yr")
    text = sized(text)
    d = diameters(text)
    for k in UNDERSIZED:
        text = set_diameter(text, k, SIZES[SIZES.index(d[k]) - 2])
    text = set_length(text, SHORT_LINK, SHORT_LENGTH)
    text = set_option(set_option(text, "ROUTING_STEP", "0:00:30"), "VARIABLE_STEP", "0.00")
    return text


def rain_year(seed: int = 11) -> list[tuple[datetime, float]]:
    """A synthetic year of hourly rain, Philadelphia-like: storms arrive about every 3 days,
    summer storms are shorter and more intense, and the year totals 44 in."""
    rng = random.Random(seed)
    start = datetime(YEAR, 1, 1)
    rain: dict[int, float] = {}
    h = rng.expovariate(1 / 60)
    while h < 8760 - 48:
        month = (start + timedelta(hours=h)).month
        summer = month in (6, 7, 8, 9)
        dur = max(1, round(rng.gammavariate(1.4, 3.0 if summer else 6.5)))
        depth = rng.gammavariate(0.8, 0.5)
        peak = rng.uniform(0.2, 0.6) * dur
        w = [max(0.05, 1 - abs(i + 0.5 - peak) / max(dur * 0.6, 1)) for i in range(dur)]
        for i, wi in enumerate(w):
            rain[int(h) + i] = rain.get(int(h) + i, 0) + depth * wi / sum(w)
        h += dur + rng.expovariate(1 / 66)
    scale = 44.0 / sum(rain.values())
    return [(start + timedelta(hours=k), round(v * scale, 3)) for k, v in sorted(rain.items()) if round(v * scale, 3) > 0]


def year_inp(base: str) -> str:
    text = base
    series = rain_year()
    ts = [";;Name           Date       Time       Value", f"; Synthetic hourly rain for {YEAR}, about 44 in (Philadelphia-like). Not a real record."]
    ts += [f"RAINYEAR         {t:%m/%d/%Y} {t:%H:%M}      {v}" for t, v in series]
    text = replace_section(text, "TIMESERIES", "\n".join(ts) + "\n")
    text = re.sub(r"^RG1\s+INTENSITY\s+\S+\s+\S+\s+TIMESERIES\s+\S+", "RG1              INTENSITY 1:00     1.0      TIMESERIES RAINYEAR", text, count=1, flags=re.M)
    for k, v in (("START_DATE", f"01/01/{YEAR}"), ("REPORT_START_DATE", f"01/01/{YEAR}"), ("END_DATE", f"01/02/{YEAR + 1}"), ("END_TIME", "00:00:00"),
                 ("REPORT_STEP", "01:00:00"), ("WET_STEP", "00:05:00"), ("DRY_STEP", "01:00:00"), ("DRY_DAYS", "3")):
        text = set_option(text, k, v)
    text = replace_section(text, "EVAPORATION", ";;Data Source    Parameters\nMONTHLY          " + " ".join(f"{e:.2f}" for e in EVAP) + "\nDRY_ONLY         NO\n")
    # Report the outfall, the trunk and one undersized pipe: a year of every element at 1 hour would be ~100 MB.
    subs = [r[0] for r in rows(text, "SUBCATCHMENTS")][:3]
    last = next(r[0] for r in rows(text, "CONDUITS") if r[2] == "OF1")
    text = replace_section(text, "REPORT", ";;Reporting Options\nSUBCATCHMENTS " + " ".join(subs) + f"\nNODES OF1 MH030 MH062\nLINKS {last} C020 C030\n")
    return text


# ---------------------------------------------------------------- GIS
def proposed_layers(base: str) -> tuple[dict, dict]:
    """Proposed manholes and pipes west of MH059 (lon/lat), for Map → Layers → Add to the model."""
    from pyproj import Transformer

    to_wgs = Transformer.from_crs(CRS, "EPSG:4326", always_xy=True)
    xy = {r[0]: (float(r[1]), float(r[2])) for r in rows(base, "COORDINATES")}
    j = {r[0]: (float(r[1]), float(r[2])) for r in rows(base, "JUNCTIONS")}
    x0, y0 = xy["MH059"]
    inv0 = j["MH059"][0]
    pts = []
    for i, (dx, dy) in enumerate([(-310, 15), (-620, 25), (-930, 60)], start=1):
        inv = inv0 + 0.01 * math.hypot(dx, dy) + 0.2 * i
        pts.append({"name": f"PMH{i}", "x": x0 + dx, "y": y0 + dy, "invert_ft": round(inv, 2), "rim_ft": round(inv + 6.5, 2), "depth_ft": 6.5})
    lonlat = {p["name"]: to_wgs.transform(p["x"], p["y"]) for p in pts}
    lonlat["MH059"] = to_wgs.transform(x0, y0)
    manholes = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {k: p[k] for k in ("name", "invert_ft", "rim_ft", "depth_ft")} | {"status": "Proposed"},
         "geometry": {"type": "Point", "coordinates": [round(c, 7) for c in lonlat[p["name"]]]}} for p in pts]}
    chain = ["PMH3", "PMH2", "PMH1", "MH059"]
    pipes = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"name": f"PC{i + 1}", "diameter_in": 12, "material": "RCP", "status": "Proposed"},
         "geometry": {"type": "LineString", "coordinates": [[round(c, 7) for c in lonlat[a]], [round(c, 7) for c in lonlat[b]]]}}
        for i, (a, b) in enumerate(zip(chain, chain[1:]))]}
    return manholes, pipes


GIS_LAYERS = [
    # file, name, visible, style
    ("buildings.geojson", "Building footprints", True, {"color": "#6b7280", "fill_opacity": 0.35, "line_width": 0.5}),
    ("proposed-manholes.geojson", "Proposed manholes (add to the model)", True, {"color": "#e4572e", "point_radius": 4, "label_field": "name"}),
    ("proposed-pipes.geojson", "Proposed pipes (add to the model)", True, {"color": "#e4572e", "line_width": 2.5, "label_field": "name"}),
]


def write_gis(base: str) -> None:
    out = VIEWER / "gis"
    out.mkdir(parents=True, exist_ok=True)
    shutil.copy(ROOT / "frontend" / "public" / "examples" / "drexel" / "gis" / "buildings.geojson", out / "buildings.geojson")
    manholes, pipes = proposed_layers(base)
    (out / "proposed-manholes.geojson").write_text(json.dumps(manholes, separators=(",", ":")) + "\n", encoding="utf-8")
    (out / "proposed-pipes.geojson").write_text(json.dumps(pipes, separators=(",", ":")) + "\n", encoding="utf-8")


def app_gis_layers() -> None:
    from app.services.gis_service import gis_service
    from app.services.project_service import project_service

    shutil.rmtree(EX / "gis", ignore_errors=True)
    project_service.open_project(str(EX))
    for fname, name, visible, style in GIS_LAYERS:
        layer = gis_service.ingest_vector(str(VIEWER / "gis" / fname), name=name)
        gis_service.patch_layer(layer["id"], {"visible": visible, "style": style})
    man_p = EX / "gis" / "layers.json"
    man = json.loads(man_p.read_text(encoding="utf-8"))
    for layer in man["layers"]:
        layer.pop("source_path", None)  # machine-specific
    man_p.write_text(json.dumps(man, indent=2) + "\n", encoding="utf-8")


def app_storms() -> None:
    """The 2- and 100-year storms in the desktop example's storm library, a click away on the Runs page."""
    from build_drexel_example import type2_series

    from app.services.project_service import project_service
    from app.services.storm_service import storm_service

    shutil.rmtree(EX / "storms", ignore_errors=True)
    project_service.open_project(str(EX))
    for rp, depth in ((2, STORMS["2yr"]), (100, STORMS["100yr"])):
        lines = []
        for k, (_, v) in enumerate(type2_series(depth)):
            m = k * 5
            lines.append(f"STORM 2024 6 1 {m // 60} {m % 60} {v / 12:.4f}")
        storm_service.create(f"{rp}-year 24-hour", "\n".join(lines), fmt="VOLUME", interval="0:05", units="IN", after_hours=6,
                             return_period=rp, duration_hr=24, note=f"NOAA Atlas 14 {rp}-year 24-hour {depth} in, NRCS Type II")


# ---------------------------------------------------------------- write and run
def write() -> dict[str, str]:
    shutil.rmtree(EX, ignore_errors=True)
    EX.mkdir(parents=True)
    base = base_inp()
    texts = {"base": base, "s-year": year_inp(base)}
    paths = {"base": EX / f"{STEM}.inp", "s-year": EX / "scenarios" / "rain-year" / f"{STEM}.inp"}
    for sid, p in paths.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(texts[sid], encoding="utf-8", newline="\n")
        if sid != "base":
            (p.parent / ".parent.inp").write_text(base, encoding="utf-8", newline="\n")
    idx = {"version": 1, "scenarios": [
        {"id": sid, "name": name, "parent": None if sid == "base" else "base", "inp": str(paths[sid].relative_to(EX)).replace("\\", "/"),
         "created": "2026-12-09T00:00:00+00:00", "description": desc}
        for sid, name, _, desc in SCENARIOS]}
    (EX / "scenarios.json").write_text(json.dumps(idx, indent=2) + "\n", encoding="utf-8")
    shutil.copy(DREXEL / "saturday-swmm-project.json", EX / "saturday-swmm-project.json")
    (EX / "ATTRIBUTION.md").write_text(
        "# Tools tour\n\n"
        "Built by `scripts/build_tools_tour_example.py` from the Drexel campus example (no-LID scenario); see "
        "`examples/Drexel_Campus/ATTRIBUTION.md` for its sources. The pipes are assumed, not Philadelphia Water's, and "
        "four undersized pipes and a 10-ft pipe with a fixed 30-second routing step are deliberate, to give the design "
        "checks and the status report something to find.\n\n"
        "Design storms: NOAA Atlas 14 24-hour depths for Philadelphia on the NRCS Type II distribution. The rain year is "
        "synthetic (random storms scaled to 44 in), not a gauge record. The proposed manholes and pipes are invented.\n",
        encoding="utf-8",
    )
    VIEWER.mkdir(parents=True, exist_ok=True)
    write_gis(base)
    app_gis_layers()
    app_storms()
    shutil.rmtree(VIEWER / "storms", ignore_errors=True)
    shutil.copytree(EX / "storms", VIEWER / "storms")
    return texts


def storm_cell(storm: str) -> str:
    """The base model as the app runs it under a library storm (its run copy), then the copy is removed."""
    from app.services.project_service import project_service
    from app.services.storm_service import storm_service

    project_service.open_project(str(EX))
    cell = storm_service.prepare_cell(EX / f"{STEM}.inp", storm)
    text = cell.read_text(encoding="utf-8")
    shutil.rmtree(cell.parent)
    if not any(cell.parent.parent.iterdir()):
        cell.parent.parent.rmdir()
    return text


def run(texts: dict[str, str]) -> None:
    base = texts["base"]
    jobs = [  # (inp text, viewer file stem, desktop copy next to)
        (base, VSTEM, EX / f"{STEM}.inp"),
        (storm_cell("2-year-24-hour"), f"{VSTEM}-2yr", None),
        (storm_cell("100-year-24-hour"), f"{VSTEM}-100yr", None),
        (texts["s-year"], f"{VSTEM}-year", EX / "scenarios" / "rain-year" / f"{STEM}.inp"),
    ]
    for text, stem, desk in jobs:
        rpt_text, rpt, out = run_text(text, stem)
        over = sorted(k for k, v in flow_ratios(rpt_text).items() if v > 1)
        cont = re.findall(r"Continuity Error \(%\) \.+\s+(-?[\d.]+)", rpt_text)
        print(f"{stem:20} {out.stat().st_size // 1024:>6} KB  continuity {cont}  over capacity {over}")
        shutil.copy(rpt, VIEWER / f"{stem}.rpt")
        shutil.copy(out, VIEWER / f"{stem}.out")
        if desk:
            shutil.copy(rpt, desk.with_suffix(".rpt"))
            shutil.copy(out, desk.with_suffix(".out"))
    (VIEWER / f"{VSTEM}.inp").write_text(base, encoding="utf-8", newline="\n")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-run", action="store_true")
    a = ap.parse_args()
    texts = write()
    if not a.no_run:
        run(texts)
    return 0


if __name__ == "__main__":
    sys.exit(main())
