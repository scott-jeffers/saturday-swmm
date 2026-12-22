"""Build the blue-green roof example: three identical city streets, three kinds of roof.

    python scripts/build_blue_green_roof_example.py            # write the model and scenarios, then run them
    python scripts/build_blue_green_roof_example.py --no-run   # write the model and scenarios only
    python scripts/build_blue_green_roof_example.py --viewer   # also package the base run for the browser viewer

A synthetic block: three parallel streets, side by side, each lined with eight
four-storey buildings (18,000 ft2 of roof each, 3.3 acres per street). The streets
are the same in every way except their roofs:

* **Conventional**: roofs drain straight to the leaders.
* **Green**: an extensive green roof on every building, an OpenSWMM 6 storage-node
  LID: 2 in of ponding, 4 in of engineered media and a 1 in drainage mat on a sealed
  deck. The roof drain leaves from the bottom of the mat, free flowing; a scupper
  takes water that ponds above the media.
* **Blue-green**: the same 2 in of ponding and 4 in of media over a 4 in "blue"
  crate layer (95 % voids) on a sealed deck. The roof drain is a 2.5 in flow
  restrictor anchored at the bottom of the crates, run by control rules: it stays
  shut while it has rained in the last 24 hours (the roof holds the storm) and
  opens a day after the rain stops, unless the crates are nearly full.

Each street has a storm sewer under it that is too small for its roofs, as old
city sewers often are (12 to 18 in). The manholes exchange water with a 2D street
surface (6 ft triangles, curbs, sidewalks, a sag 150 ft from the south end): when
the sewer surcharges, water comes up the manholes and ponds in the sag, as deep
as the curb and more, before it spills south. The streets are walled off from each
other by the buildings, so the three run side by side on one mesh.

Scenarios (contributing area is the roof that drains onto each LID, as a ratio to
the LID's own area; 1:1 means the whole roof is planted):

* Base, **Layered, whole roof planted (1:1)**.
* **Passive blue-green outlet**: no control rules; the restrictor is always open.
* **Contributing area 2:1**, **4:1** and **8:1**: half, a quarter and an eighth of
  each roof is planted; the rest of the roof drains onto it.
* **Richards 1D**: the green and blue-green roofs with OpenSWMM 6's Richards flow
  and van Genuchten retention, so suction, wicking and the capillary barrier over
  the mat and crates are modelled.
* **SWMM 5 style LIDs**: the same roofs as classic subcatchment LIDs, as they'd be
  drawn in EPA SWMM 5: a GREEN_ROOF unit, and the common stand-in for a blue-green
  roof, a sealed bioretention cell with an underdrain. Classic LID drains can't be
  run by control rules, so this blue-green roof is passive.

Storms (``storms/``) are NOAA Atlas 14 at Exton, PA (south-east Pennsylvania):
2-year 24-hour, 100-year 1-hour cloudburst and 100-year 24-hour (the model's
own, 7.46 in), each followed by 48 dry hours so the roofs can be seen releasing water.

Every run also writes ``<stem>.lidnodes.json``: the water in each layer of one
roof on each LID street, at every report step, for the roof section in the app.

Illustrative values, not a design. Runs need OpenSWMM 6 (EPA SWMM 5 has no LIDs
on nodes and no 2D surface).
"""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples" / "Blue_Green_Roof_Block"
STEM = "Blue_Green_Roof_Block"
STORMS_SRC = ROOT / "examples" / "Exton_2D" / "storms"

# ---------------------------------------------------------------- layout (US survey ft, EPSG:2272)
#: South-west corner of the block: open ground in South Philadelphia, so the map's
#: basemap doesn't show real streets under the synthetic ones.
X0, Y0 = 2688400.0, 216700.0
STRIP_W = 300.0  # one street and the buildings either side
ROW_HALF = 30.0  # right-of-way half width: 18 ft of road and a 12 ft sidewalk
ROAD_HALF = 18.0
LENGTH = 720.0
CELL = 6.0
CURB = 0.5  # ft
CROWN = 0.36  # ft (2 % over 18 ft)
SAG_Y, CREST_Y, CREST_RISE = 150.0, 60.0, 0.8  # sag, then a low crest before the south edge
GRADE = 0.01
GROUND = 100.0  # road gutter at the sag
ROOF_ELEV = 140.0  # four storeys
BUILDING_DEPTH = 120.0
BUILDING_LEN, BUILDING_GAP, BUILDING_Y0 = 150.0, 5.0, 80.0
MANHOLE_Y = [600.0, 450.0, 300.0, 150.0]
MH_DEPTH = 6.0
#: Trunk sewer, upstream to downstream (in): too small for the roofs on purpose.
PIPE_IN = [12, 15, 18, 18]
OUTFALL_DY = -60.0
N_ROAD = 0.016
EDGE_SLOPE = 0.01

STRIPS = [
    # key, label
    ("CONV", "Conventional roofs"),
    ("GREEN", "Green roofs"),
    ("BLUE", "Blue-green roofs"),
]
#: The roof each LID street reports layer by layer (the one over the sag manhole).
SECTION_ROOF = "W1"

# ---------------------------------------------------------------- roofs
#: Layered values. Media: porosity, field capacity, wilting point, Ksat in/hr, K slope, suction in.
GREEN_LID = """;;Extensive green roof: 2 in ponding, 4 in engineered media, 1 in drainage mat, sealed deck
GreenRoof        NODE
GreenRoof        SURFACE      2      0.8
GreenRoof        MEDIA        4      0.45   0.30   0.10   6      10     2.4
GreenRoof        AGGREGATE    1      0.40   80
GreenRoof        BOTTOM       0      0"""
BLUE_LID = """;;Blue-green roof: 2 in ponding, 4 in engineered media, 4 in crate (blue) layer at 95 % voids, sealed deck
BlueGreenRoof    NODE
BlueGreenRoof    SURFACE      2      0.8
BlueGreenRoof    MEDIA        4      0.45   0.30   0.10   6      10     2.4
BlueGreenRoof    AGGREGATE    4      0.95   500
BlueGreenRoof    BOTTOM       0      0"""
LID_DEPTH_FT = {"GREEN": (2 + 4 + 1) / 12, "BLUE": (2 + 4 + 4) / 12}
#: Restrictor on the blue-green roof drain (ft): about a day to empty full crates.
RESTRICTOR_D = 2.5 / 12
#: Starting saturation (%): a roof that has drained since the last storm.
INIT_SAT = 10
#: The valve opens early when the water in the stack is within this much of the media top (ft).
NEAR_FULL = (4 + 4 - 0.5) / 12

#: 3 cells per layer and looser tolerances than the green roof example's: 16 roofs with 6 cells
#: take about 6 minutes per 13 hours of storm, these about 1, and peaks agree within about 15 %.
RICHARDS = """[LID_RICHARDS]
;;Control       OPTIONS  Cells  AbsTol  RelTol  MaxStep_s
GreenRoof       OPTIONS  3      1e-5    1e-3    60
BlueGreenRoof   OPTIONS  3      1e-5    1e-3    60
;;Control       Layer    ThetaR  Alpha_1/m  n     l     Ss_1/m
GreenRoof       2        0.05    25         2.0   0.5   1e-4
GreenRoof       3        0.02    15         2.2   0.5   1e-4
;;Crates: a sharper curve (alpha 30, n 3) stops OpenSWMM 6.0.0a4 with "Richards adaptive-step limit exceeded"
BlueGreenRoof   2        0.05    25         2.0   0.5   1e-4
BlueGreenRoof   3        0.02    15         2.2   0.5   1e-4

"""

# Classic (SWMM 5) LIDs for the "SWMM 5 style" scenario.
CLASSIC_LIDS = """[LID_CONTROLS]
;;Name           Type/Layer   Parameters
;;Green roof, as EPA SWMM 5 draws it: 2 in berm, 4 in soil, 1 in drainage mat
GreenRoofSWMM5   GR
GreenRoofSWMM5   SURFACE      2      0.0    0.1    1.0    5
GreenRoofSWMM5   SOIL         4      0.45   0.30   0.10   6      10     2.4
GreenRoofSWMM5   DRAINMAT     1      0.40   0.1
;;Blue-green roof stand-in: a sealed bioretention cell (no seepage) whose underdrain is the 2 in restrictor
BlueGreenSWMM5   BC
BlueGreenSWMM5   SURFACE      2      0.0    0.1    1.0    5
BlueGreenSWMM5   SOIL         4      0.45   0.30   0.10   6      10     2.4
BlueGreenSWMM5   STORAGE      4      0.95   0      0
BlueGreenSWMM5   DRAIN        {coef:.4f} 0.5    0      6

"""


# ---------------------------------------------------------------- geometry
def strip_x0(i: int) -> float:
    return X0 + i * STRIP_W


def centre_x(i: int) -> float:
    return strip_x0(i) + STRIP_W / 2


def road_profile(y: np.ndarray | float):
    """Gutter elevation along the street: 1 % down to the sag, a low crest, then down to the south edge."""
    y = np.asarray(y, dtype=float)
    up = GROUND + GRADE * (y - SAG_Y)
    mid = GROUND + (SAG_Y - y) / (SAG_Y - CREST_Y) * CREST_RISE
    low = GROUND + CREST_RISE - GRADE * (CREST_Y - y)
    return np.where(y >= SAG_Y, up, np.where(y >= CREST_Y, mid, low))


def ground(dx: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Street surface: crowned road, curbs, sidewalks sloping 2 % up to the buildings."""
    a = np.abs(dx)
    z = road_profile(y)
    road = z + CROWN * (1 - np.minimum(a, ROAD_HALF) / ROAD_HALF)
    walk = z + CURB + 0.02 * (a - ROAD_HALF)
    return np.where(a <= ROAD_HALF + 1e-6, road, walk)


def buildings(i: int) -> list[tuple[str, tuple[float, float, float, float]]]:
    """(name, (x0, y0, x1, y1)) for the strip's eight buildings: W1..W4 and E1..E4, south to north."""
    out = []
    xw0, xw1 = strip_x0(i), strip_x0(i) + BUILDING_DEPTH
    xe0, xe1 = strip_x0(i) + STRIP_W - BUILDING_DEPTH, strip_x0(i) + STRIP_W
    for k in range(4):
        y0 = Y0 + BUILDING_Y0 + k * (BUILDING_LEN + BUILDING_GAP)
        out.append((f"W{k + 1}", (xw0, y0, xw1, y0 + BUILDING_LEN)))
        out.append((f"E{k + 1}", (xe0, y0, xe1, y0 + BUILDING_LEN)))
    return out


ROOF_AREA = BUILDING_DEPTH * BUILDING_LEN  # ft2


def manhole(i: int, k: int) -> tuple[str, float, float, float]:
    """(name, x, y, rim) of manhole k (0 = upstream) in strip i: at the west gutter."""
    key = STRIPS[i][0]
    x = centre_x(i) - ROAD_HALF
    y = MANHOLE_Y[k]
    rim = float(road_profile(y))
    return f"{key}_MH{k + 1}", x, Y0 + y, rim


def roof_manhole(name: str) -> int:
    """Leaders run to the manhole level with the building's middle: storey 1 (south) is over the sag."""
    k = int(name[1:]) - 1
    return 3 - k


# ---------------------------------------------------------------- mesh
def build_mesh():
    verts: list[tuple[float, float, float]] = []
    tris: list[tuple[int, int, int]] = []
    south_edges: list[tuple[int, int]] = []
    nx = int(round(2 * ROW_HALF / CELL))
    ny = int(round(LENGTH / CELL))
    for i in range(len(STRIPS)):
        base = len(verts)
        xs = centre_x(i) - ROW_HALF + np.arange(nx + 1) * CELL
        ys = np.arange(ny + 1) * CELL
        for y in ys:
            z = ground(xs - centre_x(i), np.full_like(xs, y))
            verts.extend((float(x), float(Y0 + y), float(zz)) for x, zz in zip(xs, z))

        def vid(ix: int, iy: int) -> int:
            return base + iy * (nx + 1) + ix

        for iy in range(ny):
            for ix in range(nx):
                a, b, c, d = vid(ix, iy), vid(ix + 1, iy), vid(ix + 1, iy + 1), vid(ix, iy + 1)
                # alternate the diagonal so the grid has no bias
                if (ix + iy) % 2 == 0:
                    t1, t2 = (a, b, c), (a, c, d)
                else:
                    t1, t2 = (a, b, d), (b, c, d)
                if iy == 0:
                    # a-b is t1's south edge. OpenSWMM numbers edges by the opposite
                    # vertex, and a-b is opposite t1's third vertex: edge 2.
                    south_edges.append((len(tris), 2))
                tris.append(t1)
                tris.append(t2)
    return np.array(verts), np.array(tris, dtype=np.int64), south_edges


def nearest_vertex(verts: np.ndarray, x: float, y: float) -> int:
    d = (verts[:, 0] - x) ** 2 + (verts[:, 1] - y) ** 2
    return int(np.argmin(d))


def write_2dm(path: Path, verts, tris, coupling, edges) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {STEM}.inp\n")
        f.write(";; Generated by scripts/build_blue_green_roof_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.3f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N\n")
        f.writelines(f"{a} {b} {c} {N_ROAD:.3f}\n" for a, b, c in tris)
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD\n")
        f.writelines(f"{v}  {node}  0.65\n" for v, node in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        f.writelines(f"{t} {e} NORMAL_FLOW {EDGE_SLOPE}\n" for t, e in edges)


# ---------------------------------------------------------------- the model
def fmt_row(*vals, w: int = 16) -> str:
    return "".join(f"{str(v):<{w}} " for v in vals).rstrip()


def build_inp(ratio: float = 1.0, rules: bool = True, richards: bool = False, classic: bool = False) -> tuple[str, list[tuple[int, str]]]:
    """The model text, and (vertex, manhole) coupling rows."""
    subs, subareas, infil, polys = [], [], [], []
    juncs, outfalls, storage, conduits, orifices, weirs, xsect = [], [], [], [], [], [], []
    coords, vertices, lid_nodes, lid_outlets, lid_usage, controls = [], [], [], [], [], []
    tags = []
    coupling_xy: list[tuple[float, float, str]] = []

    lid_area = ROOF_AREA / ratio
    # Blue-green classic drain coefficient from the restrictor: q (in/hr) = C * h(in)^0.5 per unit of LID area.
    a_or = math.pi * RESTRICTOR_D ** 2 / 4
    q_per_sqrt_ft = 0.65 * a_or * math.sqrt(2 * 32.2)  # cfs per ft^0.5 of head
    coef = q_per_sqrt_ft / lid_area * 12 * 3600 / math.sqrt(12)  # in/hr per in^0.5

    for i, (key, label) in enumerate(STRIPS):
        # sewer
        mhs = [manhole(i, k) for k in range(4)]
        for name, x, y, rim in mhs:
            juncs.append(fmt_row(name, f"{rim - MH_DEPTH:.2f}", MH_DEPTH, 0, 0, 0))
            coords.append(fmt_row(name, f"{x:.1f}", f"{y:.1f}"))
            coupling_xy.append((x, y, name))
            tags.append(f"Node       {name:<16} {key}")
        of = f"{key}_OF"
        of_inv = mhs[-1][3] - MH_DEPTH - 1.0
        outfalls.append(fmt_row(of, f"{of_inv:.2f}", "FREE", "", "NO"))
        coords.append(fmt_row(of, f"{mhs[-1][1]:.1f}", f"{Y0 + OUTFALL_DY:.1f}"))
        chain = [m[0] for m in mhs] + [of]
        inv = [m[3] - MH_DEPTH for m in mhs] + [of_inv]
        ys = [m[2] for m in mhs] + [Y0 + OUTFALL_DY]
        for k in range(4):
            cname = f"{key}_P{k + 1}"
            conduits.append(fmt_row(cname, chain[k], chain[k + 1], f"{abs(ys[k] - ys[k + 1]):.0f}", 0.013, f"{inv[k]:.2f}", f"{inv[k + 1]:.2f}", 0, 0))
            xsect.append(fmt_row(cname, "CIRCULAR", f"{PIPE_IN[k] / 12:.4f}", 0, 0, 0, 1))
            tags.append(f"Link       {cname:<16} {key}")

        # street: four subcatchments, one per manhole
        xc = centre_x(i)
        bounds = [LENGTH, 525.0, 375.0, 225.0, 0.0]
        for k in range(4):
            s = f"{key}_STREET{k + 1}"
            a = (bounds[k] - bounds[k + 1]) * 2 * ROW_HALF / 43560
            subs.append(fmt_row(s, "RG", mhs[k][0], f"{a:.4f}", 100, f"{2 * ROW_HALF:.0f}", 1, 0))
            subareas.append(fmt_row(s, 0.015, 0.1, 0.05, 0.1, 25, "OUTLET"))
            infil.append(fmt_row(s, 3, 0.5, 4, 7, 0))
            for px, py in ((xc - ROW_HALF, bounds[k + 1]), (xc + ROW_HALF, bounds[k + 1]), (xc + ROW_HALF, bounds[k]), (xc - ROW_HALF, bounds[k])):
                polys.append(fmt_row(s, f"{px:.1f}", f"{Y0 + py:.1f}"))
            tags.append(f"Subcatch   {s:<16} {key}")

        # roofs
        for bname, (bx0, by0, bx1, by1) in buildings(i):
            r = f"{key}_{bname}"
            mh = mhs[roof_manhole(bname)]
            cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
            rd = f"{r}_RD"  # roof drain body, 2 ft under the deck
            juncs.append(fmt_row(rd, ROOF_ELEV - 2, 2, 0, 0, 0))
            front = bx1 if bname.startswith("W") else bx0
            coords.append(fmt_row(rd, f"{front:.1f}", f"{cy:.1f}"))
            leader = f"{r}_LEADER"
            conduits.append(fmt_row(leader, rd, mh[0], f"{abs(front - mh[1]) + abs(cy - mh[2]) + 40:.0f}", 0.013, ROOF_ELEV - 2, f"{mh[3] - MH_DEPTH + 2:.2f}", 0, 0))
            xsect.append(fmt_row(leader, "CIRCULAR", 0.5, 0, 0, 0, 1))
            vertices.append(fmt_row(leader, f"{front:.1f}", f"{mh[2]:.1f}"))
            tags.append(f"Link       {leader:<16} {key}")
            tags.append(f"Node       {rd:<16} {key}")
            for px, py in ((bx0, by0), (bx1, by0), (bx1, by1), (bx0, by1)):
                polys.append(fmt_row(r, f"{px:.1f}", f"{py:.1f}"))
            tags.append(f"Subcatch   {r:<16} {key}")
            width = BUILDING_LEN
            if key == "CONV" or classic:
                subs.append(fmt_row(r, "RG", rd, f"{ROOF_AREA / 43560:.4f}", 100, width, 2, 0))
                subareas.append(fmt_row(r, 0.012, 0.1, 0.05, 0.1, 25, "OUTLET"))
                infil.append(fmt_row(r, 3, 0.5, 4, 7, 0))
                if classic and key != "CONV":
                    ctl = "GreenRoofSWMM5" if key == "GREEN" else "BlueGreenSWMM5"
                    # LID area ft2, width, initial saturation %, % of the rest of the roof that drains onto it, to pervious
                    lid_usage.append(fmt_row(r, ctl, 1, f"{lid_area:.1f}", f"{BUILDING_LEN:.0f}", INIT_SAT, 100, 0))
                continue
            node = f"{r}_LID"
            storage.append(fmt_row(node, ROOF_ELEV, f"{LID_DEPTH_FT[key]:.8f}", 0, "FUNCTIONAL", 0, 0, f"{lid_area:.1f}", 0, 0))
            coords.append(fmt_row(node, f"{cx:.1f}", f"{cy:.1f}"))
            tags.append(f"Node       {node:<16} {key}")
            subs.append(fmt_row(r, "RG", node, f"{ROOF_AREA / 43560:.4f}", 100, width, 2, 0))
            subareas.append(fmt_row(r, 0.012, 0.1, 0, 0.1, 100, "OUTLET"))
            infil.append(fmt_row(r, 3, 0.5, 4, 7, 0))
            ctl = "GreenRoof" if key == "GREEN" else "BlueGreenRoof"
            lid_nodes.append(fmt_row(node, ctl, INIT_SAT))
            drain, scup = f"{r}_DRAIN", f"{r}_SCUPPER"
            orifices.append(fmt_row(drain, node, rd, "BOTTOM", ROOF_ELEV, 0.65, "NO", 0))
            dia = 0.5 if key == "GREEN" else RESTRICTOR_D
            xsect.append(fmt_row(drain, "CIRCULAR", f"{dia:.4f}", 0, 0, 0))
            lid_outlets.append(fmt_row(drain, 3, "BOTTOM"))
            crest = ROOF_ELEV + LID_DEPTH_FT[key] - 2 / 12
            weirs.append(fmt_row(scup, node, rd, "TRANSVERSE", f"{crest:.4f}", 3.33, "NO", 0, 0))
            xsect.append(fmt_row(scup, "RECT_OPEN", f"{2 / 12:.4f}", 20, 0, 0))
            lid_outlets.append(fmt_row(scup, 1, "BOTTOM"))
            vertices.append(fmt_row(drain, f"{front:.1f}", f"{cy:.1f}"))
            tags.append(f"Link       {drain:<16} {key}")
            tags.append(f"Link       {scup:<16} {key}")

    blue_drains = [f"BLUE_{b}_DRAIN" for b, _ in buildings(2)]
    if rules and not classic:
        controls.append(";Hold the storm on the blue-green roofs: the restrictors stay shut while it has rained in the last 24 hours.")
        controls.append("RULE BLUE_HOLD")
        controls.append("IF GAGE RG 24-HR_DEPTH > 0.01")
        controls.append("THEN " + "\n AND ".join(f"ORIFICE {d} SETTING = 0" for d in blue_drains))
        controls.append("ELSE " + "\n AND ".join(f"ORIFICE {d} SETTING = 1" for d in blue_drains))
        controls.append("PRIORITY 1")
        controls.append("")
        controls.append(";…but a roof whose crates and media are nearly full lets water go early.")
        for b, _ in buildings(2):
            controls.append(f"RULE BLUE_{b}_FULL")
            controls.append(f"IF NODE BLUE_{b}_LID DEPTH > {NEAR_FULL:.4f}")
            controls.append(f"THEN ORIFICE BLUE_{b}_DRAIN SETTING = 1")
            controls.append("PRIORITY 2")
            controls.append("")

    # 2D coupling at the manholes
    # (computed by the caller once the mesh exists)
    storm = f"storms/{MODEL_STORM}.dat"
    title = [
        "Blue-green roofs vs green roofs vs conventional roofs: three identical streets in the 100-year 24-hour storm (7.46 in).",
        f"Each street has eight 18,000 ft2 roofs over an undersized storm sewer whose manholes spill onto a 2D street.",
        f"Contributing roof area to LID area {ratio:g}:1."
        + (" Smart blue-green outlets (control rules)." if rules and not classic else " Passive blue-green outlets.")
        + (" Richards 1D flow in the green and blue-green roofs." if richards else "")
        + (" Classic SWMM 5 LIDs on the roof subcatchments." if classic else ""),
        "Synthetic and illustrative, not a design. Needs OpenSWMM 6.",
    ]

    sec: list[tuple[str, list[str]]] = [
        ("TITLE", [";;Project Title/Notes", *title]),
        ("OPTIONS", [
            "FLOW_UNITS           CFS",
            "INFILTRATION         HORTON",
            "FLOW_ROUTING         DYNWAVE",
            "LINK_OFFSETS         ELEVATION",
            "MIN_SLOPE            0",
            "ALLOW_PONDING        NO",
            "SKIP_STEADY_STATE    NO",
            "START_DATE           06/01/2025",
            "START_TIME           00:00:00",
            "REPORT_START_DATE    06/01/2025",
            "REPORT_START_TIME    00:00:00",
            "END_DATE             06/04/2025",
            "END_TIME             00:00:00",
            "SWEEP_START          01/01",
            "SWEEP_END            12/31",
            "DRY_DAYS             3",
            "REPORT_STEP          00:05:00",
            "WET_STEP             00:01:00",
            "DRY_STEP             00:05:00",
            "ROUTING_STEP         0:00:02",
            "RULE_STEP            00:01:00",
            "INERTIAL_DAMPING     PARTIAL",
            "NORMAL_FLOW_LIMITED  BOTH",
            "FORCE_MAIN_EQUATION  H-W",
            "VARIABLE_STEP        0.75",
            "LENGTHENING_STEP     0",
            "MIN_SURFAREA         12.566",
            "MAX_TRIALS           8",
            "HEAD_TOLERANCE       0.005",
            "SYS_FLOW_TOL         5",
            "LAT_FLOW_TOL         5",
            "MINIMUM_STEP         0.5",
            "THREADS              4",
        ]),
        ("EVAPORATION", [";;Data Source    Parameters", "CONSTANT         0.15", "DRY_ONLY         NO"]),
        ("RAINGAGES", [";;Name  Format  Interval  SCF  Source", f'RG  VOLUME  0:05  1.0  FILE  "{storm}"  STORM  IN']),
        ("SUBCATCHMENTS", [";;Name           Rain Gage        Outlet           Area             %Imperv          Width            %Slope           CurbLen", *subs]),
        ("SUBAREAS", [";;Subcatchment   N-Imperv         N-Perv           S-Imperv         S-Perv           PctZero          RouteTo", *subareas]),
        ("INFILTRATION", [";;Subcatchment   MaxRate          MinRate          Decay            DryTime          MaxInfil", *infil]),
    ]
    if classic:
        sec.append(("LID_CONTROLS", CLASSIC_LIDS.format(coef=coef).splitlines()[1:-1]))
        sec.append(("LID_USAGE", [";;Subcatchment   LID Process      Number           Area             Width            InitSat          FromImp          ToPerv", *lid_usage]))
    else:
        sec.append(("LID_CONTROLS", [";;Name           Type/Layer   Parameters", *GREEN_LID.splitlines(), "", *BLUE_LID.splitlines()]))
        if richards:
            sec.append(("LID_RICHARDS", RICHARDS.splitlines()[1:-1]))
        sec.append(("LID_NODES", [";;Node           Control          InitSat%", *lid_nodes]))
        sec.append(("LID_NODE_OUTLETS", [";;Link           Layer   Position", *lid_outlets]))
    sec += [
        ("JUNCTIONS", [";;Name           Elevation        MaxDepth         InitDepth        SurDepth         Aponded", *juncs]),
        ("OUTFALLS", [";;Name           Elevation        Type             Stage Data       Gated", *outfalls]),
    ]
    if storage:
        sec.append(("STORAGE", [";;Name           Elev.            MaxDepth         InitDepth        Shape            Curve/Params", *storage]))
    sec.append(("CONDUITS", [";;Name           From Node        To Node          Length           Roughness        InOffset         OutOffset        InitFlow         MaxFlow", *conduits]))
    if orifices:
        sec.append(("ORIFICES", [";;Name           From Node        To Node          Type             Offset           Qcoeff           Gated            CloseTime", *orifices]))
    if weirs:
        sec.append(("WEIRS", [";;Name           From Node        To Node          Type             CrestHt          Qcoeff           Gated            EndCon           EndCoeff", *weirs]))
    sec.append(("XSECTIONS", [";;Link           Shape            Geom1            Geom2            Geom3            Geom4            Barrels", *xsect]))
    if controls:
        sec.append(("CONTROLS", controls))
    sec += [
        ("REPORT", [";;Reporting Options", "SUBCATCHMENTS ALL", "NODES ALL", "LINKS ALL"]),
        ("TAGS", tags),
        ("MAP", [f"DIMENSIONS {X0 - 40:.1f} {Y0 + OUTFALL_DY - 40:.1f} {X0 + 3 * STRIP_W + 40:.1f} {Y0 + LENGTH + 40:.1f}", "Units      Feet"]),
        ("COORDINATES", [";;Node           X-Coord          Y-Coord", *coords]),
        ("VERTICES", [";;Link           X-Coord          Y-Coord", *vertices]),
        ("POLYGONS", [";;Subcatchment   X-Coord          Y-Coord", *polys]),
        ("SYMBOLS", [";;Gage           X-Coord          Y-Coord", f"RG               {X0 - 20:.1f}          {Y0 + LENGTH + 20:.1f}"]),
        ("2D_OPTIONS", [
            ";;Parameter            Value",
            "REPORT_2D              YES",
            f"OUTPUT_FILE            {STEM}.2d.h5",
            "RAINFALL_MODE          NONE",
            "COUPLING_AREA          AUTO",
            "DRY_DEPTH              0.003",
            "MAX_TIMESTEP           5",
            "CELL_CLOSURE           VFR",
            "FACE_RECONSTRUCTION    VFR_FACE",
        ]),
        ("2D_MESH_FILE", [";; FILE  <path relative to this .inp, or absolute>", f"FILE  {STEM}.2dm"]),
    ]
    text = "\n\n".join(f"[{name}]\n" + "\n".join(lines) for name, lines in sec) + "\n"
    return text, coupling_xy  # type: ignore[return-value]


# ---------------------------------------------------------------- scenarios
SCENARIOS = [
    # id, name, folder, kwargs, description
    ("base", "Layered, whole roof planted (1:1)", None, {},
     "Three identical streets: conventional roofs, green roofs and blue-green roofs with smart outlets. Each roof is planted edge to edge. OpenSWMM's default layered LID flow."),
    ("s-passive", "Passive blue-green outlet", "passive", {"rules": False},
     "The blue-green roofs without control rules: the 2.5 in restrictor is always open, so the roofs drain while it rains."),
    ("s-ratio-2", "Contributing area 2:1", "ratio-2", {"ratio": 2.0},
     "Half of each roof is planted; the other half drains onto it."),
    ("s-ratio-4", "Contributing area 4:1", "ratio-4", {"ratio": 4.0},
     "A quarter of each roof is planted; the other three quarters drain onto it."),
    ("s-ratio-8", "Contributing area 8:1", "ratio-8", {"ratio": 8.0},
     "An eighth of each roof is planted; the rest drains onto it."),
    ("s-richards", "Richards 1D", "richards", {"richards": True},
     "The green and blue-green roofs with OpenSWMM 6's Richards 1D flow and van Genuchten retention: suction, wicking and the capillary barrier over the mat and crates. "
     "OpenSWMM 6.0.0a4 lets a link anchored in a porous layer drain only about one cell of water per routing step, so the roof drains run far below their size here; re-run once the engine is fixed."),
    ("s-swmm5", "SWMM 5 style LIDs", "swmm5", {"classic": True},
     "The same roofs drawn as classic subcatchment LIDs, as in EPA SWMM 5: a green roof unit, and a sealed bioretention cell with the restrictor as its underdrain for the blue-green roof. Classic LID drains can't be run by control rules, so it is passive."),
]

STORMS = ["2-year-24-hour", "100-year-1-hour-cloudburst", "100-year-24-hour"]
AFTER_HOURS = 48.0
MODEL_STORM = "100-year-24-hour"


def write_storms() -> None:
    d = EX / "storms"
    d.mkdir(parents=True, exist_ok=True)
    idx = json.loads((STORMS_SRC / "storms.json").read_text(encoding="utf-8"))
    keep = []
    for s in idx["storms"]:
        if s["id"] in STORMS:
            shutil.copy(STORMS_SRC / s["file"], d / s["file"])
            s = dict(s, after_hours=AFTER_HOURS)
            keep.append(s)
    keep.sort(key=lambda s: STORMS.index(s["id"]))
    (d / "storms.json").write_text(json.dumps({"version": 1, "storms": keep}, indent=2) + "\n", encoding="utf-8")


def normalize() -> None:
    """Open the project once in the app, which writes each scenario as it keeps them, so a
    fresh copy of the example opens without rewriting its files."""
    sys.path.insert(0, str(ROOT / "backend"))
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app, base_url="http://127.0.0.1:8000")
    r = c.post("/api/projects/open", json={"path": str(EX)}, headers={"X-Saturday-SWMM": "1"})
    r.raise_for_status()


def write() -> dict[str, Path]:
    EX.mkdir(parents=True, exist_ok=True)
    verts, tris, edges = build_mesh()
    texts: dict[str, str] = {}
    coupling: list[tuple[int, str]] = []
    for sid, _, _, kw, _ in SCENARIOS:
        text, cxy = build_inp(**kw)
        texts[sid] = text
        if sid == "base":
            coupling = [(nearest_vertex(verts, x, y), n) for x, y, n in cxy]
    write_2dm(EX / f"{STEM}.2dm", verts, tris, coupling, edges)
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles, {len(edges)} outflow edges, {len(coupling)} manholes coupled")
    write_storms()
    write_gis()

    paths: dict[str, Path] = {}
    for sid, _, folder, _, _ in SCENARIOS:
        p = EX / f"{STEM}.inp" if folder is None else EX / "scenarios" / folder / f"{STEM}.inp"
        p.parent.mkdir(parents=True, exist_ok=True)
        text = texts[sid]
        if folder is not None:
            # the mesh and storms live beside the base model
            text = text.replace(f"FILE  {STEM}.2dm", f"FILE  ../../{STEM}.2dm").replace('"storms/', '"../../storms/')
            (p.parent / ".parent.inp").write_text(texts["base"], encoding="utf-8", newline="\n")
        p.write_text(text, encoding="utf-8", newline="\n")
        paths[sid] = p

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
            for sid, name, _, _, desc in SCENARIOS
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
    normalize()
    return paths


# ---------------------------------------------------------------- map layers
ROOF_LAYERS = [
    # key, layer name, colour
    ("CONV", "Conventional roofs", "#9aa0a8"),
    ("GREEN", "Green roofs", "#4f9d4a"),
    ("BLUE", "Blue-green roofs", "#2c9fb8"),
]


def gis_layers() -> dict[str, dict]:
    """GeoJSON (lon/lat) for the roofs of each street and a label at the head of each street."""
    from pyproj import Transformer

    tr = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True)

    def ll(x: float, y: float) -> list[float]:
        lon, lat = tr.transform(x, y)
        return [round(lon, 7), round(lat, 7)]

    out: dict[str, dict] = {}
    for i, (key, name, _) in enumerate(ROOF_LAYERS):
        feats = []
        for b, (x0, y0, x1, y1) in buildings(i):
            ring = [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]
            feats.append({"type": "Feature", "properties": {"roof": f"{key}_{b}", "type": name[:-1]}, "geometry": {"type": "Polygon", "coordinates": [ring]}})
        out[key] = {"type": "FeatureCollection", "features": feats}
    out["LABELS"] = {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"name": name}, "geometry": {"type": "Point", "coordinates": ll(centre_x(i), Y0 + LENGTH + 18)}}
            for i, (_, name, _) in enumerate(ROOF_LAYERS)
        ],
    }
    return out


def write_gis() -> dict[str, dict]:
    """The same layers as the project's background GIS (gis/layers.json), as the app saves them."""
    layers = gis_layers()
    g = EX / "gis"
    (g / "source").mkdir(parents=True, exist_ok=True)
    (g / "preview").mkdir(parents=True, exist_ok=True)
    rows = []
    specs = [(k, n, {"color": c, "fill_opacity": 0.85, "line_width": 0.8}) for k, n, c in ROOF_LAYERS]
    specs.append(("LABELS", "Street names", {"color": "#1f2937", "point_radius": 0, "label_field": "name"}))
    for z, (key, name, style) in enumerate(specs):
        fc = layers[key]
        lid = f"vec_{re.sub(r'[^a-z0-9]+', '_', name.lower()).strip('_')}"
        text = json.dumps(fc)
        (g / "source" / f"{lid}.geojson").write_text(text, encoding="utf-8")
        (g / "preview" / f"{lid}.geojson").write_text(text, encoding="utf-8")
        coords = [c for f in fc["features"] for c in (f["geometry"]["coordinates"][0] if f["geometry"]["type"] == "Polygon" else [f["geometry"]["coordinates"]])]
        gtype = fc["features"][0]["geometry"]["type"]
        meta = {"feature_count": len(fc["features"]), "geometry_types": [gtype], "source_crs": "EPSG:4326", "crs": "EPSG:2272", "vertex_count": len(coords), "warning": None}
        (g / "preview" / f"{lid}_meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        rows.append({
            "id": lid, "name": name, "type": "vector", "crs": "EPSG:2272", "source_crs": "EPSG:4326",
            "visible": True, "opacity": 0.9, "z_order": z,
            "bounds": {"west": min(c[0] for c in coords), "south": min(c[1] for c in coords), "east": max(c[0] for c in coords), "north": max(c[1] for c in coords)},
            "feature_count": len(fc["features"]), "geometry_types": [gtype], "fields": list(fc["features"][0]["properties"]),
            "warning": None,
            "source_rel": f"source/{lid}.geojson", "preview_rel": f"preview/{lid}.geojson", "meta_rel": f"preview/{lid}_meta.json",
            "style": style,
        })
    (g / "layers.json").write_text(json.dumps({"layers": rows}, indent=2) + "\n", encoding="utf-8")
    return layers


# ---------------------------------------------------------------- running
def run(inp: Path) -> dict:
    """Run one model; record the section roofs layer by layer at each report step."""
    import time

    sys.path.insert(0, str(ROOT / "backend"))
    from app.services.lid_node_record import LidNodeRecorder
    from openswmm.engine import Solver

    t0 = time.time()
    rpt, out = inp.with_suffix(".rpt"), inp.with_suffix(".out")
    with Solver(str(inp), str(rpt), str(out)) as s:
        rec = LidNodeRecorder(s)
        while True:
            e = s.step()
            if not e or e.total_seconds() <= 0:
                break
            rec.sample()
    rec.write(inp)
    text = rpt.read_text(encoding="utf-8", errors="replace")
    errs = re.findall(r"Continuity Error \(%\) \.+\s+(-?[\d.]+)", text)
    print(f"  ran {inp.relative_to(ROOT)} in {time.time() - t0:.0f} s, continuity {errs}")
    return {}


def storm_cell(inp: Path, storm: str, ex: Path = EX) -> Path:
    """Write the run copy of a scenario under a library storm, where the app keeps it."""
    from datetime import datetime, timedelta

    sys.path.insert(0, str(ROOT / "backend"))
    from app.services.scenario_service import _rewrite_file_refs
    from app.services.storm_service import CELL_DIR, apply_storm

    s = next(x for x in json.loads((ex / "storms" / "storms.json").read_text(encoding="utf-8"))["storms"] if x["id"] == storm)
    run_inp = inp.parent / CELL_DIR / storm / inp.name
    run_inp.parent.mkdir(parents=True, exist_ok=True)
    text = _rewrite_file_refs(inp.read_text(encoding="utf-8"), inp.parent, run_inp.parent)
    start = datetime.fromisoformat(s["start"])
    end = datetime.fromisoformat(s["end"]) + timedelta(hours=float(s.get("after_hours") or 0))
    text = apply_storm(text, str((ex / "storms" / s["file"]).resolve()), s["station"], s["format"], s["interval"], s["units"], start, end)
    run_inp.write_text(text, encoding="utf-8", newline="\n")
    return run_inp


VIEWER = ROOT / "frontend" / "public" / "examples" / "blue-green-roof"
VIEWER_STEM = "blue-green-roof"


def package_viewer() -> None:
    """The base run for the browser viewer: model, results, 2D package, roof layers and map layers."""
    import subprocess

    subprocess.run([sys.executable, str(ROOT / "scripts" / "build_viewer_2d_example.py"), str(EX), str(VIEWER), VIEWER_STEM], check=True)
    shutil.copy(EX / f"{STEM}.lidnodes.json", VIEWER / f"{VIEWER_STEM}.lidnodes.json")
    shutil.copy(EX / "ATTRIBUTION.md", VIEWER / "ATTRIBUTION.md")
    (VIEWER / "gis").mkdir(exist_ok=True)
    layers = gis_layers()
    for key, fname in (("CONV", "roofs-conventional"), ("GREEN", "roofs-green"), ("BLUE", "roofs-blue-green"), ("LABELS", "street-names")):
        (VIEWER / "gis" / f"{fname}.geojson").write_text(json.dumps(layers[key]), encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-run", action="store_true")
    ap.add_argument("--only", help="run only this scenario id")
    ap.add_argument("--storms", action="store_true", help="also run every scenario under each library storm")
    ap.add_argument("--viewer", action="store_true", help="package the base run for the browser viewer")
    ap.add_argument("--keep", action="store_true", help="run the models as they are (don't write them again)")
    a = ap.parse_args()
    if a.keep:
        paths = {sid: EX / f"{STEM}.inp" if folder is None else EX / "scenarios" / folder / f"{STEM}.inp" for sid, _, folder, _, _ in SCENARIOS}
    else:
        paths = write()
    if not a.no_run:
        for sid, p in paths.items():
            if a.only and sid != a.only:
                continue
            run(p)
            if a.storms:
                for storm in STORMS:
                    if storm != MODEL_STORM:  # the model's own rain is the run above
                        run(storm_cell(p, storm))
    if a.viewer:
        package_viewer()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
