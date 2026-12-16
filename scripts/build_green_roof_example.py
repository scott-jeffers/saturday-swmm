"""Build the green roof example (OpenSWMM 6 Richards 1D vs the layered model), then run it.

    python scripts/build_green_roof_example.py          # write and run
    python scripts/build_green_roof_example.py --no-run # write the .inp files only

Two identical 10,000 ft2 roofs share a rain gage. GREEN_ROOF drains onto an
extensive green roof modelled as an OpenSWMM 6 storage-node LID (GR1): 1 in of
ponding over 4 in of engineered media and a 1 in drainage layer. The roof drain
(DRAIN) is an orifice anchored at the bottom of the drainage layer; the scupper
(SCUPPER, a weir along the roof edge) takes water that ponds above the media. BARE_ROOF is a conventional
roof for reference.

* Base, "Layered (SWMM style)": OpenSWMM's default storage-node LID physics. Each
  layer drains above field capacity at its conductivity, as SWMM 5 LIDs do.
* "Richards 1D": the same roof with a [LID_RICHARDS] block, so water moves by the
  Richards equation with van Genuchten retention: suction between layers, the
  capillary barrier at the media/stone interface, and drainage set by the
  retention curves. The retention values are chosen so the media's drained
  moisture matches its field capacity (0.30), so the two models start from the
  same soil.

Known engine issue (openswmm 6.0.0a4.dev3): with Richards flow, a link anchored
inside a porous layer drains at most about one cell's free water per routing step,
so the roof drain is throttled and most excess leaves through the scupper. The
example notes this; re-run it once the engine is fixed.

Values are illustrative, not calibrated. Runs use OpenSWMM 6 only.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples" / "Green_Roof_Richards"
STEM = "Green_Roof_Richards"
DREXEL = ROOT / "examples" / "Drexel_Campus" / "Drexel_Campus.inp"

ENGINE_NOTE = (
    "OpenSWMM 6.0.0a4 limits a Richards roof drain to about one cell of water per routing step, "
    "so most excess leaves through the scupper here; re-run once the engine is fixed."
)
SCENARIOS = [
    # id, name, folder, description
    ("base", "Layered (SWMM style)", None, "Extensive green roof as a storage-node LID with OpenSWMM's default layered flow, as in SWMM 5 LIDs."),
    ("s-richards", "Richards 1D", "richards", "The same green roof with Richards 1D flow and van Genuchten retention in the media and drainage layer. " + ENGINE_NOTE),
]

# van Genuchten–Mualem retention (alpha and Ss per metre). Media: drains to ~0.31 in a 4 in layer (field capacity 0.30).
RICHARDS = """[LID_RICHARDS]
;;Control       OPTIONS  Cells  AbsTol  RelTol  MaxStep_s
ExtGreenRoof    OPTIONS  6      1e-6    1e-4    30
;;Control       Layer    ThetaR  Alpha_1/m  n     l     Ss_1/m
ExtGreenRoof    2        0.05    25         2.0   0.5   1e-4
ExtGreenRoof    3        0.02    15         2.2   0.5   1e-4

"""


def storm_rows() -> list[str]:
    """NOAA Atlas 14 2-yr 24-hr (3.26 in) on NRCS Type II, 5-minute intensities: the Drexel example's storm."""
    out: list[str] = []
    sec = None
    for ln in DREXEL.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\s*\[([^\]]+)\]", ln)
        if m:
            sec = m.group(1).upper()
            continue
        if sec == "TIMESERIES" and ln.strip().startswith("2yr24hr"):
            t = ln.split()
            out.append(f"2yr24hr          {t[1]:<10} {t[2]}")
    if not out:
        raise SystemExit("Couldn't read the 2yr24hr storm from the Drexel example")
    return out


def base_inp() -> str:
    storm = "\n".join(storm_rows())
    return f"""[TITLE]
;;Project Title/Notes
Green roof: OpenSWMM 6 Richards 1D vs the layered model
Two identical 10,000 ft2 roofs. GREEN_ROOF drains onto an extensive green roof (GR1), a storage node
with a layered LID: 1 in of ponding, 4 in of engineered media and a 1 in drainage layer on a sealed deck.
The roof drain (DRAIN) leaves from the bottom of the drainage layer; the scupper (SCUPPER) takes water
that ponds above the media. BARE_ROOF is a conventional roof for reference. Layered (SWMM style) scenario.
Illustrative values, not a design. Needs OpenSWMM 6: EPA SWMM 5 has no LIDs on nodes.

[OPTIONS]
;;Option             Value
FLOW_UNITS           CFS
INFILTRATION         HORTON
FLOW_ROUTING         DYNWAVE
LINK_OFFSETS         ELEVATION
MIN_SLOPE            0
ALLOW_PONDING        NO
SKIP_STEADY_STATE    NO
START_DATE           06/01/2024
START_TIME           00:00:00
REPORT_START_DATE    06/01/2024
REPORT_START_TIME    00:00:00
END_DATE             06/03/2024
END_TIME             00:00:00
SWEEP_START          01/01
SWEEP_END            12/31
DRY_DAYS             3
REPORT_STEP          00:05:00
WET_STEP             00:01:00
DRY_STEP             00:05:00
ROUTING_STEP         0:00:05
INERTIAL_DAMPING     PARTIAL
NORMAL_FLOW_LIMITED  BOTH
FORCE_MAIN_EQUATION  H-W
MIN_SURFAREA         12.566
MAX_TRIALS           8
HEAD_TOLERANCE       0.005
SYS_FLOW_TOL         5
LAT_FLOW_TOL         5
MINIMUM_STEP         0.5
THREADS              1

[EVAPORATION]
;;Data Source    Parameters
CONSTANT         0.15
DRY_ONLY         NO

[RAINGAGES]
;;Name           Format    Interval SCF      Source
RG1              INTENSITY 0:05     1.0      TIMESERIES 2yr24hr

[SUBCATCHMENTS]
;;Name           Rain Gage        Outlet           Area     %Imperv  Width    %Slope   CurbLen  SnowPack
;;The roof deck under the green roof: its rain goes straight onto GR1.
GREEN_ROOF       RG1              GR1              0.2296   100      100      2        0
BARE_ROOF        RG1              J_BARE           0.2296   100      100      2        0

[SUBAREAS]
;;Subcatchment   N-Imperv   N-Perv     S-Imperv   S-Perv     PctZero    RouteTo
GREEN_ROOF       0.012      0.1        0          0          100        OUTLET
BARE_ROOF        0.012      0.1        0.05       0          25         OUTLET

[INFILTRATION]
;;Subcatchment   Param1     Param2     Param3     Param4     Param5
GREEN_ROOF       3          0.5        4          7          0
BARE_ROOF        3          0.5        4          7          0

[LID_CONTROLS]
;;Name           Type/Layer   Parameters
;;Extensive green roof: 1 in ponding, 4 in engineered media, 1 in drainage stone, sealed deck
ExtGreenRoof     NODE
ExtGreenRoof     SURFACE      1      0.8
ExtGreenRoof     MEDIA        4      0.45   0.30   0.10   6      10     2.4
ExtGreenRoof     AGGREGATE    1      0.40   80
ExtGreenRoof     BOTTOM       0      0

[LID_NODES]
;;Node           Control          InitSat%
GR1              ExtGreenRoof     30

[LID_NODE_OUTLETS]
;;Link           Layer   Position
DRAIN            3       BOTTOM
SCUPPER          1       BOTTOM

[JUNCTIONS]
;;Name           Elevation  MaxDepth   InitDepth  SurDepth   Aponded
J_GR             0          6          0          0          0
J_BARE           0          6          0          0          0
J_ST             -1.5       6          0          0          0

[OUTFALLS]
;;Name           Elevation  Type       Stage Data       Gated    Route To
OUT1             -4         FREE                        NO

[STORAGE]
;;Name           Elev.    MaxDepth   InitDepth  Shape      Curve Type/Params            SurDepth  Fevap
GR1              30       0.5        0          FUNCTIONAL 0          0          10000    0         0

[CONDUITS]
;;Name           From Node        To Node          Length     Roughness  InOffset   OutOffset  InitFlow   MaxFlow
LEADER_GR        J_GR             J_ST             50         0.013      0          -1.5       0          0
DOWNSPOUT        J_BARE           J_ST             50         0.013      0          -1.5       0          0
OUTLET           J_ST             OUT1             100        0.013      -1.5       -4         0          0

[ORIFICES]
;;Name           From Node        To Node          Type         Offset     Qcoeff     Gated    CloseTime
DRAIN            GR1              J_GR             BOTTOM       30         0.65       NO       0

[WEIRS]
;;Name           From Node        To Node          Type         CrestHt    Qcoeff     Gated    EndCon   EndCoeff
;;Scupper along the roof edge: a 20 ft overflow at the top of the media
SCUPPER          GR1              J_GR             TRANSVERSE   30.4167    3.33       NO       0        0

[XSECTIONS]
;;Link           Shape        Geom1            Geom2      Geom3      Geom4      Barrels    Culvert
SCUPPER          RECT_OPEN    0.0833           20         0          0
LEADER_GR        CIRCULAR     0.5              0          0          0          1
DOWNSPOUT        CIRCULAR     0.5              0          0          0          1
OUTLET           CIRCULAR     1                0          0          0          1
DRAIN            CIRCULAR     1                0          0          0

[TIMESERIES]
;;Name           Date       Time       Value
;;NOAA Atlas 14 2-year 24-hour depth (3.26 in) on an NRCS Type II distribution
{storm}

[REPORT]
;;Reporting Options
SUBCATCHMENTS ALL
NODES ALL
LINKS ALL

[MAP]
DIMENSIONS 2691350.0 235350.0 2691900.0 235650.0
Units      Feet

[COORDINATES]
;;Node           X-Coord            Y-Coord
GR1              2691500.0          235560.0
J_GR             2691600.0          235540.0
J_BARE           2691600.0          235440.0
J_ST             2691700.0          235490.0
OUT1             2691850.0          235490.0

[POLYGONS]
;;Subcatchment   X-Coord            Y-Coord
GREEN_ROOF       2691400.0          235610.0
GREEN_ROOF       2691500.0          235610.0
GREEN_ROOF       2691500.0          235510.0
GREEN_ROOF       2691400.0          235510.0
BARE_ROOF        2691400.0          235490.0
BARE_ROOF        2691500.0          235490.0
BARE_ROOF        2691500.0          235390.0
BARE_ROOF        2691400.0          235390.0

[SYMBOLS]
;;Gage           X-Coord            Y-Coord
RG1              2691380.0          235630.0
"""


def _retitle(text: str, title: str) -> str:
    return re.sub(r"\[TITLE\]\n;;Project Title/Notes\n.*?\n\n", f"[TITLE]\n;;Project Title/Notes\n{title}\n\n", text, count=1, flags=re.S)


def richards(text: str) -> str:
    text = text.replace("[LID_NODES]", RICHARDS + "[LID_NODES]", 1)
    return _retitle(
        text,
        "Green roof, Richards 1D scenario: the same extensive green roof with OpenSWMM 6's Richards 1D flow and\n"
        "van Genuchten retention in the media and drainage layer, so suction and the capillary barrier at the\n"
        "media/stone interface are modelled. Compare with Layered (SWMM style).\n" + ENGINE_NOTE,
    )


def write() -> dict[str, Path]:
    EX.mkdir(parents=True, exist_ok=True)
    base = base_inp()
    paths = {"base": EX / f"{STEM}.inp", "s-richards": EX / "scenarios" / "richards" / f"{STEM}.inp"}
    texts = {"base": base, "s-richards": richards(base)}
    for sid, p in paths.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(texts[sid], encoding="utf-8", newline="\n")
        if sid != "base":
            # The parent as the child last saw it: scenario inheritance and "Update from parent" read it.
            (p.parent / ".parent.inp").write_text(base, encoding="utf-8", newline="\n")
    idx = {
        "version": 1,
        "scenarios": [
            {
                "id": sid,
                "name": name,
                "parent": None if sid == "base" else "base",
                "inp": str(paths[sid].relative_to(EX)).replace("\\", "/"),
                "created": "2026-12-09T00:00:00+00:00",
                "description": desc,
            }
            for sid, name, _, desc in SCENARIOS
        ],
    }
    (EX / "scenarios.json").write_text(json.dumps(idx, indent=2) + "\n", encoding="utf-8")
    (EX / "saturday-swmm-project.json").write_text(
        json.dumps(
            {
                "crs": "EPSG:2272",
                "crs_proj4": "+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 +lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs +type=crs",
                "crs_source": "user",
                "simulation_engine": "openswmm",
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return paths


def run(paths: dict[str, Path]) -> None:
    from openswmm.engine import Solver

    for sid, inp in paths.items():
        rpt, out = inp.with_suffix(".rpt"), inp.with_suffix(".out")
        with Solver(str(inp), str(rpt), str(out)) as s:
            while True:
                e = s.step()
                if not e or e.total_seconds() <= 0:
                    break
        text = rpt.read_text(encoding="utf-8", errors="replace")
        errs = re.findall(r"Continuity Error \(%\) \.+\s+(-?[\d.]+)", text)
        print(f"{sid:12} continuity {errs}  ->  {rpt.relative_to(ROOT)}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-run", action="store_true")
    a = ap.parse_args()
    paths = write()
    if not a.no_run:
        run(paths)
    return 0


if __name__ == "__main__":
    sys.exit(main())
