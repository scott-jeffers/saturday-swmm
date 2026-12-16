"""Build the Valley Creek groundwater example: OpenSWMM 6's aquifer under the 2D mesh.

    python scripts/build_exton_groundwater_example.py            # build and run both scenarios
    python scripts/build_exton_groundwater_example.py --no-run   # write the model, skip the runs

Starts from ``examples/Exton_Stormwater`` and the lidar cached by
``build_exton_2d_example.py``, and lays the same downtown Exton valley floor out as a
2D surface with OpenSWMM 6's integrated two-zone groundwater kernel beneath it
(``[2D_AQUIFER]``, hydrology reference chapter 9). What it shows:

* Rain falls on the mesh (``RAINFALL_MODE NATURAL_NEIGHBOUR``). Subcatchments whose
  centre lies on the mesh are removed, so the valley floor isn't rained on twice.
* Every cell soaks rain into the aquifer below it at the soil's own rate
  (the aquifer owns each cell's infiltration and sets its intake). Paved cells barely do.
* The water table starts shallow beside the creeks and deeper on the terraces,
  in three bands by height above the nearest creek. During the storm it rises; where
  it reaches the ground, the aquifer pushes water back onto the surface (Dunne
  saturation-excess flow), and that water runs off in 2D.
* Groundwater moves downhill cell to cell by Darcy's law and seeps into Valley Creek
  and Lionville Run through their beds (``[2D_AQUIFER_NODE]``), so the creeks keep
  gaining water for days after the rain stops.
* Storm: NOAA Atlas 14 2-year 24-hour (3.25 in, NRCS Type II), run for two days.

A second scenario, "Classic infiltration", turns the aquifer off
(``[2D_OPTIONS] GROUNDWATER NO``): the same cells then lose infiltrated water for good,
through ``[2D_INFILTRATION_DEFAULTS]``, which is what a 2D model without the new
kernel does.

Outputs: ``examples/Exton_Groundwater`` (app). Its ``ATTRIBUTION.md`` is kept by hand; update
it when the soil, bands or storm below change.
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point, Polygon

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "scripts"))
import build_exton_2d_example as base  # noqa: E402

NAME = "Exton_Groundwater"
OUT = REPO / "examples" / NAME
DEM = REPO / "examples" / "Exton_2D" / "site-data" / "usgs_3dep_lidar_5ft.tif"
RUN = "--no-run" not in sys.argv

#: Coarser than the flood demo: groundwater varies over hundreds of feet, and the run
#: covers two days instead of five hours.
CELL_FT = 100.0
STORM_FILE = "2-year-24-hour.dat"
START_DATE, END_DATE = "06/01/2025", "06/03/2025"
REPORT_STEP = "00:30:00"

#: Cells more than this share impervious (NLCD 2021) are pavement and roofs.
PAVED_SHARE = 0.5

#: Valley floor: sandy loam alluvium over weathered carbonate bedrock (Chester Valley).
#: Ks in in/hr, column thickness in ft, Russo-Gardner alpha in 1/ft, deep loss in in/hr.
SOIL = {"ks": 2.0, "zs": 20.0, "theta_s": 0.40, "theta_r": 0.05, "alpha": 1.2, "c_loss": 0.005}
#: Pavement and roofs: cracks and joints only.
PAVED_KS = 0.05
#: (tag, height above the creek up to, starting depth to the water table), ft. Beside the
#: creeks the ground is nearly saturated already, as in a riparian wetland.
BANDS = [("CREEKSIDE", 3.0, 1.5), ("FLOODPLAIN", 8.0, 4.0), ("TERRACE", 1e9, 8.0)]

#: Creek bed conductance: 1 ft of sandy streambed at 2 in/hr.
BED_KC, BED_DC = 2.0, 1.0


def creek_lines(m: base.Inp) -> list[LineString]:
    """Valley Creek and Lionville Run centrelines: the IRREGULAR (transect) conduits."""
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in m.rows("COORDINATES")}
    irregular = {t[0] for _, t in m.rows("XSECTIONS") if t[1] == "IRREGULAR"}
    verts: dict[str, list[tuple[float, float]]] = {}
    for _, t in m.rows("VERTICES"):
        verts.setdefault(t[0], []).append((float(t[1]), float(t[2])))
    out = []
    for _, t in m.rows("CONDUITS"):
        if t[0] in irregular and t[1] in co and t[2] in co:
            out.append(LineString([co[t[1]], *verts.get(t[0], []), co[t[2]]]))
    return out


def creek_nodes(m: base.Inp, on_mesh: set[str]) -> list[str]:
    irregular = {t[0] for _, t in m.rows("XSECTIONS") if t[1] == "IRREGULAR"}
    nodes: set[str] = set()
    for _, t in m.rows("CONDUITS"):
        if t[0] in irregular:
            nodes.update(n for n in (t[1], t[2]) if n in on_mesh)
    return sorted(nodes)


def height_above_creek(cx, cy, cz, lines: list[LineString]) -> np.ndarray:
    """HAND: each cell's ground above the lidar ground at the nearest creek point."""
    from scipy.spatial import cKDTree

    pts = []
    for ln in lines:
        n = max(2, int(ln.length // 10))
        pts.extend(ln.interpolate(k / (n - 1), normalized=True).coords[0] for k in range(n))
    pts = np.array(pts)
    zc = base.sample(DEM, pts[:, 0], pts[:, 1])
    _, idx = cKDTree(pts).query(np.c_[cx, cy])
    return cz - zc[idx]


def drop_mesh_subcatchments(m: base.Inp, area: Polygon) -> int:
    """Remove subcatchments centred on the mesh (rain falls on the mesh there instead)."""
    poly: dict[str, list[tuple[float, float]]] = {}
    psec = next(k for k in m.sec if k.upper() == "POLYGONS")
    for _, t in m.rows(psec):
        poly.setdefault(t[0], []).append((float(t[1]), float(t[2])))
    gone = {s for s, p in poly.items() if len(p) >= 3 and area.contains(Polygon(p).centroid)}
    for sec in ("SUBCATCHMENTS", "SUBAREAS", "INFILTRATION", psec, "LID_USAGE", "COVERAGES", "LOADINGS"):
        if sec not in m.sec:
            continue
        m.sec[sec] = [
            ln for ln in m.sec[sec]
            if not (ln.split(";")[0].split() and ln.split(";")[0].split()[0] in gone)
        ]
    if "TAGS" in m.sec:
        m.sec["TAGS"] = [ln for ln in m.sec["TAGS"] if not (len(ln.split()) >= 2 and ln.split()[0] == "Subcatch" and ln.split()[1] in gone)]
    return len(gone)


def write_2dm(path: Path, verts, tris, n, tags, coupling, edges) -> None:
    with open(path, "w", newline="\n") as f:
        f.write(";; OpenSWMM 2D Mesh File\n")
        f.write(f";; Source project: {NAME}.inp\n")
        f.write(";; Generated by scripts/build_exton_groundwater_example.py (Saturday-SWMM)\n")
        f.write(";; UNITS: US survey foot\n;; SOURCE_CRS: EPSG:2272\n")
        f.write("[2D_VERTICES]\n;; X            Y            Z\n")
        f.writelines(f"{x:.1f} {y:.1f} {z:.2f}\n" for x, y, z in verts)
        f.write("\n[2D_TRIANGLES]\n;; V1   V2   V3   MANNINGS_N  INIT_DEPTH  TAG\n")
        f.writelines(f"{a} {b} {c} {nn:.3f} 0 {tg}\n" for (a, b, c), nn, tg in zip(tris, n, tags))
        f.write("\n[2D_VERTEX_NODE_MAP]\n;; VERTEX    SWMM_NODE_NAME    CD    AREA\n")
        f.writelines(f"{vid}  {node}  0.65" + (f"  {area:g}" if area else "") + "\n" for vid, node, area in coupling)
        f.write("\n[2D_BOUNDARY_CONDITIONS]\n;; TRI    EDGE  TYPE             PARAM_1\n")
        f.writelines(f"{ti} {e} NORMAL_FLOW {base.EDGE_SLOPE}\n" for ti, e in edges)


def twod_sections(creek: list[str], aquifer_on: bool = True) -> dict[str, list[str]]:
    s = SOIL
    rows = []
    for tag, _, depth in BANDS:
        hg0 = s["zs"] - depth
        rows.append(f"TAG {tag:<17}{s['ks']:<7g}{s['zs']:<6g}{s['theta_s']:<8g}{s['theta_r']:<8g}{s['alpha']:<7g}HG0 {hg0:g}  C_LOSS {s['c_loss']:g}")
        rows.append(f"TAG {tag + '_PAVED':<17}{PAVED_KS:<7g}{s['zs']:<6g}{s['theta_s']:<8g}{s['theta_r']:<8g}{s['alpha']:<7g}HG0 {hg0:g}  C_LOSS {s['c_loss']:g}")
    infil = [";;Tag              Method      Suction  Ksat  IMD"]
    for tag, _, _ in BANDS:
        infil.append(f"{tag:<19}GREEN_AMPT  4.3      {s['ks']:<6g}0.25")
        infil.append(f"{tag + '_PAVED':<19}GREEN_AMPT  4.3      {PAVED_KS:<6g}0.25")
    return {
        "2D_OPTIONS": [
            ";;Parameter            Value",
            "REPORT_2D              YES",
            f"OUTPUT_FILE            {NAME}.2d.h5",
            "REPORT_2D_VARIABLES    DEPTH VELOCITY ENVELOPES GROUNDWATER",
            "RAINFALL_MODE          NATURAL_NEIGHBOUR",
            "INFILTRATION           YES",
            f"GROUNDWATER            {'AUTO' if aquifer_on else 'NO'}",
            "COUPLING_AREA          AUTO",
            "DRY_DEPTH              0.003",
            "MAX_TIMESTEP           20",
            "CELL_CLOSURE           VFR",
            "FACE_RECONSTRUCTION    VFR_FACE",
            "",
        ],
        "2D_MESH_FILE": [";; FILE  <path relative to this .inp, or absolute>", f"FILE  {NAME}.2dm", ""],
        "2D_INFILTRATION_OPTIONS": ["INFIL_STEP           0:05:00", ""],
        # Used only when the aquifer is off (the classic-infiltration scenario): with the
        # aquifer on, it owns every cell and these rows are skipped.
        "2D_INFILTRATION_DEFAULTS": [*infil, ""],
        "2D_AQUIFER_OPTIONS": [
            ";;Keyword        Value",
            "SOIL_CHAR        RUSSO",
            # Qu and Duffy's closed-form unsaturated zone in every cell: AUTO would give the
            # more capillary cells sigma-layer columns, which triples the run time here.
            "CLOSURE          CLOSED_FORM",
            "FORCE_CLOSED_FORM YES",
            "NODE_ENROLMENT   ROWS",
            "",
        ],
        "2D_AQUIFER": [
            ";;Scope                Ks     Zs    ThetaS  ThetaR  Alpha  Options",
            ";;Ks in/hr, Zs ft (ground to aquifer bottom), Alpha 1/ft, HG0 ft of saturated soil at the start",
            *rows,
            "",
        ],
        "2D_AQUIFER_NODE": [
            ";;Node              Cell  Options (Cell: 1-based mesh cell under the node; KC in/hr, DC ft of creek bed)",
        ],
    }


def main() -> int:
    from scipy.spatial import cKDTree

    if not DEM.exists():
        raise SystemExit(f"{DEM.relative_to(REPO)} is missing: run scripts/build_exton_2d_example.py --fetch first")
    OUT.mkdir(parents=True, exist_ok=True)

    base.CELL_FT = CELL_FT
    base.STORM_FILE = STORM_FILE
    verts, tris, n = base.build_mesh(DEM)
    edges = base.boundary_edges(tris)
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles, {len(edges):,} outer edges")

    src = base.Inp(base.SRC_INP.read_text())
    lines = creek_lines(src)
    model, coupling = base.build_inp(src, verts)

    # ---- cells: height above the creek and cover → tag
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    cz = verts[tris, 2].mean(axis=1)
    hand = height_above_creek(cx, cy, cz, lines)
    paved = n <= round(0.06 - 0.044 * PAVED_SHARE, 3)
    tags = []
    for h, p in zip(hand, paved):
        tag = next(t for t, top, _ in BANDS if h <= top)
        tags.append(tag + ("_PAVED" if p else ""))
    counts = {t: tags.count(t) for t in sorted(set(tags))}
    print(f"  cell tags: {counts}")

    # ---- rain on the mesh instead of the subcatchments that sit on it
    gone = drop_mesh_subcatchments(model, Polygon(base.AOI))
    print(f"  subcatchments removed (on the mesh): {gone}")

    # ---- storm and two-day run
    model.sec["RAINGAGES"] = [
        ";;Name  Format  Interval  SCF  Source",
        f'Exton  VOLUME  0:05  1.0  FILE  "storms/{STORM_FILE}"  STORM  IN',
        "",
    ]
    setv = {
        "START_DATE": START_DATE, "START_TIME": "00:00:00", "REPORT_START_DATE": START_DATE,
        "REPORT_START_TIME": "00:00:00", "END_DATE": END_DATE, "END_TIME": "00:00:00",
        "REPORT_STEP": REPORT_STEP, "THREADS": "1",
        # Steps of 15 s, with short creek reaches lengthened to match: one short reach of
        # Lionville Run otherwise holds the whole model to 1-2 s steps.
        "ROUTING_STEP": "0:00:15", "LENGTHENING_STEP": "15",
    }
    opts = model.sec["OPTIONS"]
    for i, ln in enumerate(opts):
        k = ln.split()[0] if ln.strip() and not ln.startswith(";") else None
        if k in setv:
            opts[i] = f"{k:<21} {setv.pop(k)}"
    for k, v in setv.items():
        opts.insert(len(opts) - 1, f"{k:<21} {v}")
    model.sec["EVAPORATION"] = [";;Type  Value", "CONSTANT  0.15", "DRY_ONLY  YES", ""]
    model.sec["TITLE"] = [
        "Valley Creek groundwater demo: OpenSWMM 6's two-zone aquifer under a 2D surface of the downtown Exton valley floor,",
        "2-year 24-hour storm and a day of recession. A demonstration built from public data, not a calibrated groundwater model.",
        "",
    ]

    # ---- creek beds exchange with the aquifer
    on_mesh = {node for _, node, _ in coupling}
    creek = creek_nodes(model, on_mesh)
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in model.rows("COORDINATES")}
    tree = cKDTree(np.c_[cx, cy])
    secs = twod_sections(creek)
    node_rows = secs["2D_AQUIFER_NODE"][:1]
    for node in creek:
        _, ti = tree.query(co[node])
        node_rows.append(f"{node:<20}{int(ti) + 1:<6}KC {BED_KC:g}  DC {BED_DC:g}")
    node_rows.append("")
    secs["2D_AQUIFER_NODE"] = node_rows
    print(f"  creek nodes exchanging with the aquifer: {len(creek)}")

    write_2dm(OUT / f"{NAME}.2dm", verts, tris, n, tags, coupling, edges)
    for k, v in secs.items():
        model.set_section(k, v)
    (OUT / f"{NAME}.inp").write_text(model.text())

    # ---- scenario: the same model without the aquifer
    sdir = OUT / "scenarios" / "classic"
    sdir.mkdir(parents=True, exist_ok=True)
    off = base.Inp((OUT / f"{NAME}.inp").read_text())
    off.set_section("2D_OPTIONS", twod_sections(creek, aquifer_on=False)["2D_OPTIONS"])
    off.sec["2D_MESH_FILE"] = [";; FILE  <path relative to this .inp, or absolute>", f"FILE  ../../{NAME}.2dm", ""]
    off.sec["RAINGAGES"] = [ln.replace('"storms/', '"../../storms/') for ln in off.sec["RAINGAGES"]]
    (sdir / f"{NAME}.inp").write_text(off.text())
    (OUT / "scenarios.json").write_text(json.dumps({
        "version": 1,
        "scenarios": [
            {
                "id": "base", "name": "Groundwater under the mesh", "parent": None, "inp": f"{NAME}.inp",
                "created": "2026-12-09T00:00:00+00:00",
                "description": "OpenSWMM 6's two-zone aquifer under every cell: rain soaks in, the water table rises, "
                               "returns to the surface where it reaches the ground, and seeps into the creeks for days.",
            },
            {
                "id": "s-classic", "name": "Classic infiltration", "parent": "base",
                "inp": f"scenarios/classic/{NAME}.inp", "created": "2026-12-09T00:00:00+00:00",
                "description": "The aquifer switched off ([2D_OPTIONS] GROUNDWATER NO): infiltrated water is lost, "
                               "as in a 2D model without the new groundwater kernel.",
            },
        ],
    }, indent=2) + "\n")

    shutil.copytree(base.SRC_DIR / "storms", OUT / "storms", dirs_exist_ok=True)
    shutil.copytree(base.SRC_DIR / "gis", OUT / "gis", dirs_exist_ok=True)
    shutil.copy(base.SRC_DIR / "saturday-swmm-project.json", OUT / "saturday-swmm-project.json")

    if RUN:
        base.run(OUT / f"{NAME}.inp")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
