"""Build the storage-node LID example and its scenarios, then run them.

    python scripts/build_storage_lid_example.py          # write and run
    python scripts/build_storage_lid_example.py --no-run # write the .inp files only

OpenSWMM 6 can put a layered LID (ponding, media, aggregate, native-soil
bottom) on a storage node, so ordinary pipes, orifices and weirs connect to
it at any layer and control rules can operate them. This example is a
synthetic parking lot and roof draining to one bioretention cell:

* Base, "Smart valve": the underdrain orifice is held almost closed for
  30 hours so water stays in the media (treatment and infiltration), then
  opens.
* "Passive underdrain": the same cell with the valve always open.
* "Plain detention pond": the same footprint and outlets, no LID layers.

The site, soils and design values are illustrative, not calibrated. Runs use
OpenSWMM 6 (EPA SWMM 5 has no LIDs on nodes); the .rpt/.out go next to each
.inp so the app opens the example ready to compare.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples" / "Storage_LID"
STEM = "Storage_LID"
DREXEL = ROOT / "examples" / "Drexel_Campus" / "Drexel_Campus.inp"

SCENARIOS = [
    # id, name, folder, description
    ("base", "Smart valve", None, "Bioretention cell on a storage node; the underdrain valve holds water for 30 hours, then opens."),
    ("s-passive", "Passive underdrain", "passive", "The same cell with the underdrain valve always open (no control rules)."),
    ("s-pond", "Plain detention pond", "pond", "The same footprint and outlets as an ordinary storage pond: no media, aggregate or seepage."),
]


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
Storage-node LID: a bioretention cell modelled as an OpenSWMM 6 storage node
A synthetic 2-acre parking lot and roof drain to one bioretention cell (BIO1). The cell is a
storage node with a layered LID: 12 in of ponding, 18 in of engineered media, 12 in of stone
and a seeping bottom. Its underdrain (UD) is an ordinary orifice at the bottom of the stone,
held nearly closed by a control rule for 30 hours; the overflow (OVF) weir sits 1 in below the rim.
Illustrative values, not a design. Needs OpenSWMM 6: EPA SWMM 5 has no LIDs on nodes.

[OPTIONS]
;;Option             Value
FLOW_UNITS           CFS
INFILTRATION         HORTON
FLOW_ROUTING         DYNWAVE
LINK_OFFSETS         DEPTH
MIN_SLOPE            0
ALLOW_PONDING        NO
SKIP_STEADY_STATE    NO
QUALITY_SOLVER       LEGACY
START_DATE           06/01/2024
START_TIME           00:00:00
REPORT_START_DATE    06/01/2024
REPORT_START_TIME    00:00:00
END_DATE             06/04/2024
END_TIME             00:00:00
SWEEP_START          01/01
SWEEP_END            12/31
DRY_DAYS             5
REPORT_STEP          00:05:00
WET_STEP             00:01:00
DRY_STEP             00:05:00
ROUTING_STEP         0:00:01
VARIABLE_STEP        0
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
LOT              RG1              BIO1             1.6      95       300      1.5      600
ROOF             RG1              BIO1             0.4      100      120      1        0

[SUBAREAS]
;;Subcatchment   N-Imperv   N-Perv     S-Imperv   S-Perv     PctZero    RouteTo    PctRouted
LOT              0.012      0.15       0.05       0.2        25         OUTLET
ROOF             0.012      0.15       0.05       0.2        100        OUTLET

[INFILTRATION]
;;Subcatchment   Param1     Param2     Param3     Param4     Param5
LOT              3          0.5        4          7          0
ROOF             3          0.5        4          7          0

[LID_CONTROLS]
;;Name           Type/Layer Parameters
;;-------------- ---------- ----------
;Bioretention cell on a storage node: ponding, engineered media, stone, seeping bottom
Bioretention     NODE
Bioretention     SURFACE    12         0.1
Bioretention     MEDIA      18         0.45       0.20       0.08       2          10         3
Bioretention     AGGREGATE  12         0.40       100
Bioretention     BOTTOM     0.1        0

[LID_NODES]
;;Storage node   LID control      Init. sat. %
BIO1             Bioretention     10

[LID_NODE_OUTLETS]
;;Link           Layer      Top / bottom
UD               3          BOTTOM

[LID_LAYER_TREATMENT]
Bioretention    1     TSS         30        0         -
Bioretention    2     TSS         80        0.5       -

[JUNCTIONS]
;;Name           Elevation  MaxDepth   InitDepth  SurDepth   Aponded
J1               98         6          0          0          0

[OUTFALLS]
;;Name           Elevation  Type       Stage Data       Gated    Route To
OUT1             96         FREE                        NO

[STORAGE]
;;Name           Elev.    MaxDepth   InitDepth  Shape      Curve Type/Params            SurDepth  Fevap    Psi      Ksat     IMD
BIO1             100      3.5        0          FUNCTIONAL 0         0         6000     0        0

[CONDUITS]
;;Name           From Node        To Node          Length     Roughness  InOffset   OutOffset  InitFlow   MaxFlow
C1               J1               OUT1             150        0.013      0          0          0          0

[ORIFICES]
;;Name           From Node        To Node          Type         Offset     Qcoeff     Gated    CloseTime
UD               BIO1             J1               SIDE         0          0.6        NO       0

[WEIRS]
;;Name           From Node        To Node          Type         CrestHt    Qcoeff     Gated    EndCon   EndCoeff   Surcharge  RoadWidth  RoadSurf
OVF              BIO1             J1               TRANSVERSE   3.4        3.33       NO       0        0          NO

[XSECTIONS]
;;Link           Shape        Geom1            Geom2      Geom3      Geom4      Barrels    Culvert
C1               CIRCULAR     1.5              0          0          0          1
UD               CIRCULAR     0.33             0          0          0
OVF              RECT_OPEN    1.0              4          0          0

[CONTROLS]
;Hold water in the cell for treatment and infiltration, then drain it slowly.
RULE HOLD_FOR_TREATMENT
IF SIMULATION TIME < 30
THEN ORIFICE UD SETTING = 0.05
ELSE ORIFICE UD SETTING = 0.3
PRIORITY 1

[POLLUTANTS]
;;Name           Units  Crain      Cgw        Crdii      Kdecay     SnowOnly   Co-Pollutant     Co-Frac    Cdwf       Cinit
TSS              MG/L   0          0          0          0          NO         *                0          0          0

[LANDUSES]
;;               Sweeping   Fraction   Last
;;Name           Interval   Available  Swept
Parking          0          0          0
Roof             0          0          0

[COVERAGES]
;;Subcatchment   Land Use         Percent
LOT              Parking          100
ROOF             Roof             100

[BUILDUP]
;;Land Use       Pollutant        Function   Coeff1     Coeff2     Coeff3     Per Unit
Parking          TSS              EXP        60         0.5        0          AREA
Roof             TSS              EXP        10         0.5        0          AREA

[WASHOFF]
;;Land Use       Pollutant        Function   Coeff1     Coeff2     SweepRmvl  BmpRmvl
Parking          TSS              EXP        2          1.8        0          0
Roof             TSS              EXP        2          1.8        0          0

[TIMESERIES]
;;Name           Date       Time       Value
; NOAA Atlas 14 2-yr 24-hr depth 3.26 in, NRCS Type II, 5-min intensities (in/hr)
{storm}

[REPORT]
;;Reporting Options
SUBCATCHMENTS ALL
NODES ALL
LINKS ALL

[MAP]
DIMENSIONS 2691380 235380 2691920 235760
Units      Feet

[COORDINATES]
;;Node           X-Coord            Y-Coord
J1               2691700.0          235520.0
OUT1             2691850.0          235470.0
BIO1             2691600.0          235560.0

[VERTICES]
;;Link           X-Coord            Y-Coord
OVF              2691650.0          235585.0

[POLYGONS]
;;Subcatchment   X-Coord            Y-Coord
LOT              2691400.0          235580.0
LOT              2691560.0          235580.0
LOT              2691560.0          235740.0
LOT              2691400.0          235740.0
ROOF             2691580.0          235620.0
ROOF             2691700.0          235620.0
ROOF             2691700.0          235740.0
ROOF             2691580.0          235740.0

[SYMBOLS]
;;Gage           X-Coord            Y-Coord
RG1              2691480.0          235760.0
"""


def _drop_sections(text: str, names: set[str]) -> str:
    out: list[str] = []
    skip = False
    for ln in text.splitlines(keepends=True):
        m = re.match(r"^\s*\[([^\]]+)\]", ln)
        if m:
            skip = m.group(1).upper() in names
            if skip:
                continue
        if not skip:
            out.append(ln)
    return re.sub(r"\n{3,}", "\n\n", "".join(out))


def _retitle(text: str, title: str) -> str:
    return re.sub(r"\[TITLE\]\n;;Project Title/Notes\n.*?\n\n", f"[TITLE]\n;;Project Title/Notes\n{title}\n\n", text, count=1, flags=re.S)


def passive(text: str) -> str:
    text = re.sub(r"\[CONTROLS\]\n.*?\n\n(?=\[)", "[CONTROLS]\n\n", text, flags=re.S)
    return _retitle(text, "Storage-node LID, Passive underdrain scenario: the same bioretention cell with no control\nrules, so the underdrain is always open. Compare with Smart valve.")


def pond(text: str) -> str:
    text = _drop_sections(text, {"LID_CONTROLS", "LID_NODES", "LID_NODE_OUTLETS", "LID_LAYER_TREATMENT"})
    text = re.sub(r"\[CONTROLS\]\n.*?\n\n(?=\[)", "[CONTROLS]\n\n", text, flags=re.S)
    return _retitle(text, "Storage-node LID, Plain detention pond scenario: BIO1 is an ordinary storage pond with the same\nfootprint, depth and outlets, but no media, stone or seepage. Compare with Smart valve.")


def write() -> dict[str, Path]:
    EX.mkdir(parents=True, exist_ok=True)
    base = base_inp()
    paths = {"base": EX / f"{STEM}.inp"}
    texts = {"base": base, "s-passive": passive(base), "s-pond": pond(base)}
    for sid, _, folder, _ in SCENARIOS:
        if folder:
            paths[sid] = EX / "scenarios" / folder / f"{STEM}.inp"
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
        print(f"{sid:10} continuity {errs}  ->  {rpt.relative_to(ROOT)}")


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
