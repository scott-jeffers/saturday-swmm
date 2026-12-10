"""Add a MeshKit 2D surface to the full Valley Creek model and run the flagship storm.

    python scripts/build_valley_creek_2d.py            # mesh, write and run
    python scripts/build_valley_creek_2d.py --no-run   # mesh and write only
    VC_STORM=24h python scripts/build_valley_creek_2d.py --no-run
        # Valley_Creek_24h.inp: the 100-year 24-hour storm on a finer mesh, for a desktop run

Starts from ``examples/Valley_Creek`` (1D, built by ``build_valley_creek_example.py``) and
meshes the whole watershed with HydroCouple MeshKit:

* The creeks run in 2D, not 1D: every open creek and swale channel (and its road-overtopping
  weir) leaves the 1D network, and the mesh carries the creek. Cells are CREEK_FT along
  Valley Creek, TRIB_FT along the other mapped streams, about MESH_MIN_FT along roads and at
  every storm-sewer structure (each gets its own vertex), and up to MESH_MAX_FT on open
  ground. Creek centrelines are break lines, their vertices take the channel bed from the
  lidar and their cells a channel Manning's n.
* Culverts stay in 1D. The bare-earth lidar keeps road and rail embankments but not the pipes
  through them, so each creek is walked along the lidar and every embankment it meets with no
  culvert in the GIS data gets one (sized like the nearest culvert on the same creek), listed
  in gis/culverts_found_on_lidar.geojson.
* Every place 1D water ends (a storm outfall, the downstream end of a culvert) is an outfall
  coupled to the mesh; basin outlet boxes and other dead ends surcharge onto it.
* The Downingtown quarry fill that the 1D build put in the lidar buried about 9,000 ft of
  Valley Creek; the channel is cut back through it in a copy of the lidar (carve_creek).
* Terrain: USGS 3DEP lidar (5 ft). Manning's n from NLCD 2021 imperviousness.
* Rain falls on the subcatchments (RAINFALL_MODE NONE); their runoff enters the storm sewers or,
  where it drained to a creek, the mesh at that creek.
* Storm: NOAA Atlas 14 100-year 1-hour cloudburst (2.83 in), 11:30 to 12:30, run over the
  window that holds the flood's peak (START to END).
* Edges: normal-depth outflow wherever water reaches the outline (in practice, the creek
  at the mouth); the rest of the outline is the watershed divide.

Outputs: ``examples/Valley_Creek`` (the 2D model replaces the 1D .inp).
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, MultiLineString, Point, Polygon, shape
from shapely.ops import unary_union

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "scripts"))
import build_exton_2d_example as B  # noqa: E402

OUT = REPO / "examples" / "Valley_Creek"
NAME = "Valley_Creek"
#: The 2D model written (the 1D source is always NAME_1D.inp).
OUT_NAME = NAME + ("_24h" if os.environ.get("VC_STORM") == "24h" else "")
LIDAR = OUT / "source" / "usgs_3dep_5ft.tif"
#: The lidar with Valley Creek's channel cut back through the filled quarry (see carve_creek).
DEM = OUT / "source" / "usgs_3dep_5ft_creek.tif"
ROADS = OUT / "source" / "roads.geojson"
RUN = "--no-run" not in sys.argv

MESH_MIN_FT = float(os.environ.get("VC_MIN", 40 if os.environ.get("VC_STORM") == "24h" else 60))
#: Cells along Valley Creek itself, and along every other mapped (NHD) stream, and the half
#: width of each corridor.
_FINE = os.environ.get("VC_STORM", "cloudburst") == "24h"
CREEK_FT = float(os.environ.get("VC_CREEK", 15 if _FINE else 25))
CREEK_HALF_FT = float(os.environ.get("VC_CREEK_HALF", 60))
TRIB_FT = float(os.environ.get("VC_TRIB", 20 if _FINE else 35))
TRIB_HALF_FT = float(os.environ.get("VC_TRIB_HALF", 45))
#: Closest two storm structures (or a structure and a creek) may be and both get a vertex.
FIXED_GAP_FT = float(os.environ.get("VC_GAP", 50))
#: Manning's n of the creek channel cells (natural stream, some vegetation).
CHANNEL_N = 0.035
MESH_MAX_FT = float(os.environ.get("VC_MAX", 150 if _FINE else 200))
MESH_TERRAIN_TOL_FT = float(os.environ.get("VC_TOL", 0))
MESH_GRADATION = float(os.environ.get("VC_GRAD", 0.5))
#: Road classes the mesh follows as break lines.
ROAD_CLASSES = tuple(os.environ.get("VC_ROADS", "Highway,Primary,Secondary").split(","))

#: Which storm: "cloudburst" (the online example: 100-year 1-hour, 11:00 to 14:30) or "24h"
#: (100-year 24-hour NRCS Type II, the whole day, on a finer mesh, written as
#: Valley_Creek_24h.inp for a desktop run).
STORM = os.environ.get("VC_STORM", "cloudburst")
LONG = STORM == "24h"
STORM_FILE = "100-year-24-hour.dat" if LONG else "100-year-1-hour-cloudburst.dat"
START = os.environ.get("VC_START", "00:00:00" if LONG else "11:00:00")
END = os.environ.get("VC_END", "23:59:59" if LONG else "14:30:00")
#: The 24-hour run ends at midnight on the next day, after the creek has drained.
END_DATE = os.environ.get("VC_END_DATE", "06/02/2025" if LONG else "06/01/2025")
END_TIME = os.environ.get("VC_END_TIME", "00:00:00" if LONG else END)
REPORT_STEP = os.environ.get("VC_REPORT_STEP", "00:15:00" if LONG else "00:05:00")

TITLE = [
    "Valley Creek 1D-2D flagship demo: the whole 20.6 sq mi watershed from Exton to Downingtown. West Whiteland's storm",
    "sewers (pipe sizes and depths ESTIMATED) and road culverts in 1D; creeks and swales on a MeshKit 2D surface. 100-year 1-hour cloudburst.",
    "Built from public data; not a township or regulatory model.",
]



# ---------------------------------------------------------------- creeks on the mesh
#: Link cross-sections that are open channels: creeks (lidar transects), traced swales and the
#: outlet channels from storm outfalls and basins to the creek. On the 2D model they come out of
#: the 1D network and the water runs down them on the mesh instead, so it isn't carried twice.
OPEN_CHANNEL = {"IRREGULAR", "TRAPEZOIDAL", "RECT_OPEN"}
#: Rise (ft) of the ground along a creek line above the lowest bed upstream that counts as an
#: embankment across the creek (a road, railway or driveway fill).
BARRIER_FT = float(os.environ.get("VC_BARRIER", 4.0))
#: How far (ft) either side of the creek line a fill must stay high to count as one.
SIDE_FT = 100.0
#: Longest embankment (ft, along the creek) a culvert is added through.
BARRIER_MAX_FT = 400.0
#: An embankment this close (ft) to a culvert already in the model is that culvert's road.
CULVERT_NEAR_FT = 200.0
#: Coupling (exchange) area, m², of a detention basin on the mesh.
INFLOW_AREA_M2 = 5.0
COUPLE_STORAGE = os.environ.get("VC_COUPLE_STORAGE", "1") == "1"
#: Smallest surface area (sq ft) of a 1D node; see main().
MIN_SURFAREA_FT2 = float(os.environ.get("VC_MIN_SURFAREA", 100))
#: Route multi-inflow dead ends through a short channel to an outfall (off: they stay coupled junctions).
VIA_LINK = os.environ.get("VC_VIA_LINK", "0") == "1"


def _links(src: B.Inp) -> dict[str, tuple[str, str]]:
    out = {}
    for sec in ("CONDUITS", "ORIFICES", "WEIRS", "PUMPS", "OUTLETS"):
        for _, t in src.rows(sec):
            out[t[0]] = (t[1], t[2])
    return out


def _filter(src: B.Inp, sec: str, keep) -> None:
    """Drop the data rows of a section whose tokens fail keep(tokens); comments go with them."""
    lines = src.sec.get(sec)
    if lines is None:
        return
    out: list[str] = []
    pending: list[str] = []
    for line in lines:
        s = line.split(";")[0].strip()
        if not s:
            (pending if line.strip().startswith(";") and not line.strip().startswith(";;") else out).append(line)
            continue
        if keep(s.split()):
            out.extend(pending)
            out.append(line)
        pending = []
    src.sec[sec] = out + [""]


def creek_lines(src: B.Inp) -> list[tuple[str, list[tuple[float, float]]]]:
    """(link id, coordinates from upstream to downstream) of every creek and swale reach."""
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    bends: dict[str, list] = {}
    for _, t in src.rows("VERTICES"):
        bends.setdefault(t[0], []).append((float(t[1]), float(t[2])))
    shape_ = {t[0]: t[1] for _, t in src.rows("XSECTIONS")}
    out = []
    for _, t in src.rows("CONDUITS"):
        if shape_.get(t[0]) == "IRREGULAR" or (shape_.get(t[0]) == "RECT_OPEN" and t[0].endswith("_END")):
            if t[1] in co and t[2] in co:
                out.append((t[0], [co[t[1]], *bends.get(t[0], []), co[t[2]]]))
    return out


def find_missing_culverts(src: B.Inp, creeks, poly: Polygon) -> list[dict]:
    """Embankments that cross a creek line where the model has no culvert.

    Walks every creek and swale reach downstream on the 5 ft lidar, taking the lowest ground
    within 7.5 ft of the line as the bed. Where the bed rises more than BARRIER_FT above the
    lowest bed upstream and drops back within BARRIER_MAX_FT, something is built across the
    creek (bare-earth lidar keeps road and railway fills, but not the pipe through them). If no
    culvert in the model is near, one is added through it, sized like the nearest culvert.
    """
    import rasterio
    from scipy.spatial import cKDTree

    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    culv = [(0.5 * (co[t[1]][0] + co[t[2]][0]), 0.5 * (co[t[1]][1] + co[t[2]][1]), t[0])
            for _, t in src.rows("CONDUITS") if t[0].startswith("CULV_")]
    culv_creek = {t[0]: t[1].split("-")[0] for _, t in src.rows("CONDUITS") if t[0].startswith("CULV_")}
    size = {t[0]: (float(t[2]), float(t[3])) for _, t in src.rows("XSECTIONS") if t[0].startswith("CULV_")}
    ctree = cKDTree([(x, y) for x, y, _ in culv])
    inner = poly.buffer(-200)
    with rasterio.open(DEM) as s:
        z = s.read(1).astype("float64")
        tr = s.transform
    z[z < -1000] = np.nan
    found: list[dict] = []
    for lid, coords in creeks:
        ln = LineString(coords)
        if ln.length < 60:
            continue
        ss = np.arange(0.0, ln.length, 5.0)
        pts = np.array([ln.interpolate(d).coords[0] for d in ss])
        r, c = rasterio.transform.rowcol(tr, pts[:, 0], pts[:, 1])
        r = np.clip(np.asarray(r), 1, z.shape[0] - 2)
        c = np.clip(np.asarray(c), 1, z.shape[1] - 2)
        bed = np.nanmin(np.stack([z[r + i, c + j] for i in (-1, 0, 1) for j in (-1, 0, 1)]), axis=0)
        low = np.fmin.accumulate(bed)
        above = bed - low > BARRIER_FT
        k = 0
        while k < len(ss):
            if not above[k]:
                k += 1
                continue
            j = k
            while j < len(ss) and bed[j] > low[k] + 1.0:
                j += 1
            if j >= len(ss):
                break  # still high at the end of the reach: the next reach picks it up
            i0 = max(0, k - 4)
            i1 = min(len(ss) - 1, j + 3)
            mid = pts[(i0 + i1) // 2]
            # A fill across the valley is high along its crest too. If the ground beside the
            # line drops back to the creek bed, the line has just strayed onto a bank: the
            # creek runs next to it and needs no culvert.
            peak = k + int(np.nanargmax(bed[k:j]))
            p0 = np.asarray(ln.interpolate(max(ss[peak] - 10, 0)).coords[0])
            p1 = np.asarray(ln.interpolate(min(ss[peak] + 10, ln.length)).coords[0])
            tan = (p1 - p0) / max(np.hypot(*(p1 - p0)), 1e-9)
            side = pts[peak] + np.outer(np.arange(-SIDE_FT, SIDE_FT + 1, 5.0), [-tan[1], tan[0]])
            rs, cs = rasterio.transform.rowcol(tr, side[:, 0], side[:, 1])
            rs = np.clip(np.asarray(rs), 1, z.shape[0] - 2)
            cs = np.clip(np.asarray(cs), 1, z.shape[1] - 2)
            beside = np.nanmin(np.stack([z[rs + a, cs + b] for a in (-1, 0, 1) for b in (-1, 0, 1)]))
            across = beside > low[k] + 2.0
            if across and ss[i1] - ss[i0] <= BARRIER_MAX_FT and inner.contains(Point(mid)) and ctree.query(mid)[0] > CULVERT_NEAR_FT:
                # Sized like the nearest road culvert on the same creek (it carries about the
                # same flow), or the nearest one anywhere.
                creek = lid.split("_R")[0]
                same = [(np.hypot(x - mid[0], y - mid[1]), cid) for x, y, cid in culv if culv_creek[cid] == creek]
                near = min(same)[1] if same else culv[int(ctree.query(mid)[1])][2]
                found.append({
                    "reach": lid, "up": tuple(pts[i0]), "down": tuple(pts[i1]),
                    "inv_up": float(bed[i0]), "inv_down": float(min(bed[i1], bed[i0] - 0.1)),
                    "top": float(np.nanmax(bed[k:j])), "size": size.get(near, (3.0, 4.0)),
                    "length": float(ss[i1] - ss[i0]),
                })
            k = j + 1
    # one culvert per embankment where reaches overlap
    out: list[dict] = []
    for f in sorted(found, key=lambda f: -f["top"]):
        m = np.mean([f["up"], f["down"]], axis=0)
        if all(np.hypot(*(m - np.mean([g["up"], g["down"]], axis=0))) > CULVERT_NEAR_FT for g in out):
            out.append(f)
    return out


def creeks_to_2d(src: B.Inp, poly: Polygon):
    """Take the open channels out of the 1D network so the creeks run on the mesh.

    Returns the model, the creek lines (for the mesh), the culverts added through embankments,
    the outfalls that hand 1D water to the mesh, and the nodes that drain through one of them.
    """
    creeks = creek_lines(src)
    added = find_missing_culverts(src, creeks, poly)
    shape_ = {t[0]: t[1] for _, t in src.rows("XSECTIONS")}
    conduit_ids = {t[0] for _, t in src.rows("CONDUITS")}
    weir_ids = {t[0] for _, t in src.rows("WEIRS")}
    gone = {l for l in conduit_ids if shape_.get(l) in OPEN_CHANNEL}
    gone |= {w for w in weir_ids if w.startswith("RD_")}  # road overtopping: the mesh does it now
    links = {k: v for k, v in _links(src).items() if k not in gone}
    deg: dict[str, int] = {}
    for a, b in links.values():
        deg[a] = deg.get(a, 0) + 1
        deg[b] = deg.get(b, 0) + 1
    fed = {t[2] for _, t in src.rows("SUBCATCHMENTS")} | {t[0] for _, t in src.rows("INFLOWS")}
    outfalls = {t[0] for _, t in src.rows("OUTFALLS")}
    drop_nodes = {n for n in outfalls if not deg.get(n)}
    drop_nodes |= {t[0] for _, t in src.rows("JUNCTIONS") if not deg.get(t[0]) and t[0] not in fed}
    used_tsect = {t[2] for _, t in src.rows("XSECTIONS") if t[1] == "IRREGULAR" and t[0] not in gone}
    for sec in ("CONDUITS", "XSECTIONS", "LOSSES", "WEIRS", "VERTICES"):
        _filter(src, sec, lambda t: t[0] not in gone)
    for sec in ("JUNCTIONS", "OUTFALLS", "COORDINATES", "DWF"):
        _filter(src, sec, lambda t: t[0] not in drop_nodes)
    _filter(src, "INFLOWS", lambda t: t[0] not in drop_nodes)
    _filter(src, "TAGS", lambda t: not ((t[0] == "Link" and t[1] in gone) or (t[0] == "Node" and t[1] in drop_nodes)))
    # transects no reach uses any more
    blocks, cur = [], []
    for line in src.sec.get("TRANSECTS", []):
        if line.strip().startswith("NC") and cur:
            blocks.append(cur)
            cur = []
        cur.append(line)
    if cur:
        blocks.append(cur)
    keep_t = []
    for blk in blocks:
        x1 = next((ln for ln in blk if ln.strip().startswith("X1")), None)
        if x1 is None or x1.split()[1] in used_tsect:
            keep_t.extend(blk)
    src.sec["TRANSECTS"] = keep_t or [""]

    # culverts through embankments the county and road data don't show
    def add(sec: str, row: str) -> None:
        lines = src.sec[sec]
        while lines and not lines[-1].strip():
            lines.pop()
        lines.append(row)
        lines.append("")

    for k, f in enumerate(added, 1):
        u, d, lid = f"CX{k:03d}_U", f"CX{k:03d}_D", f"CULV_X{k:03d}"
        for n, (x, y), inv in ((u, f["up"], f["inv_up"]), (d, f["down"], f["inv_down"])):
            add("JUNCTIONS", f"{n:<22}{inv:<10.2f}{max(f['top'] - inv, f['size'][0] + 1):<10.2f}0         0         0")
            add("COORDINATES", f"{n:<22}{x:<18.3f}{y:.3f}")
        # LINK_OFFSETS ELEVATION: the offsets are the culvert's invert elevations.
        add("CONDUITS", f"{lid:<22}{u:<22}{d:<22}{max(f['length'], 20.0):<9.1f}0.013  {f['inv_up']:.2f}  {f['inv_down']:.2f}  0  0")
        add("XSECTIONS", f"{lid:<22}RECT_CLOSED  {f['size'][0]:g}  {f['size'][1]:g}  0  0  1")
        add("TAGS", f"Link  {lid}  culvert-from-lidar")
    # Every place 1D water now ends (a storm outfall, a basin outlet, the downstream end of a
    # culvert, a creek point subcatchments drain to) hands it to the mesh through an outfall:
    # OpenSWMM couples an outfall to the cells around it, which take its discharge and set its
    # tailwater. A node with one link becomes that outfall; a node with none or several (an
    # outfall takes one link) gets a short, wide channel to an outfall beside it.
    links = _links(src)
    n_out: dict[str, int] = {}
    n_in: dict[str, int] = {}
    for a, b in links.values():
        n_out[a] = n_out.get(a, 0) + 1
        n_in[b] = n_in.get(b, 0) + 1
    junc = {t[0]: (i, t) for i, t in src.rows("JUNCTIONS")}
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    ends = sorted(n for n in junc if not n_out.get(n))
    to_outfall = [n for n in ends if n_in.get(n) == 1]
    via_link = [n for n in ends if n_in.get(n, 0) != 1]
    _filter(src, "JUNCTIONS", lambda t: t[0] not in set(to_outfall))
    add("OUTFALLS", ";Water leaves the 1D network onto the 2D surface here")
    for n in to_outfall:
        add("OUTFALLS", f"{n:<22}{float(junc[n][1][1]):<10.2f}FREE                    YES")
    outlets = set(to_outfall)
    # A node with several inflows (a basin outlet box takes its orifice and spillway) stays a
    # junction coupled to the mesh: it surcharges onto the ground. Routed through a short channel
    # to a flap-gated outfall it lost its water whenever the mesh stood above the gate.
    for n in via_link if VIA_LINK else ():
        inv = float(junc[n][1][1])
        o, lid = f"{n}_2D", f"{n}_TO_2D"
        add("OUTFALLS", f"{o:<22}{inv - 0.1:<10.2f}FREE                    YES")
        add("COORDINATES", f"{o:<22}{co[n][0] + 15:<18.3f}{co[n][1]:.3f}")
        add("CONDUITS", f"{lid:<22}{n:<22}{o:<22}{20.0:<9.1f}0.015  {inv:.2f}  {inv - 0.1:.2f}  0  0")
        add("XSECTIONS", f"{lid:<22}RECT_OPEN    10  40  0  0  1")
        outlets.add(o)
    print(f"  creeks on the mesh: {len(gone)} channel links and road weirs out of 1D, {len(drop_nodes)} nodes dropped")
    print(f"  1D water onto the mesh: {len(to_outfall)} ends made outfalls, {len(via_link)} more {"through a short channel" if VIA_LINK else "left as junctions that surcharge onto the mesh"}")
    print(f"  culverts added through embankments with none in the data: {len(added)}")
    return src, creeks, added, outlets, set(via_link)


# ---------------------------------------------------------------- the creek through the quarry
#: Width (ft) of the channel cut back through the filled quarry ground.
CARVE_WIDTH_FT = 30.0
#: Shortest flat (ft along the creek) that counts as the quarry fill.
FLAT_MIN_FT = 500.0


def carve_creek() -> None:
    """Cut Valley Creek's channel back through the quarry fill, into a copy of the lidar.

    The 1D build fills the Downingtown quarry pit to its spill level so creek inverts don't
    follow it 60 ft below sea level. On the 2D surface that flat buries the creek for about
    1.5 miles, and the creek ponds behind it. Along Valley Creek (its 1D reaches, in order), every run of
    dead-flat ground at least FLAT_MIN_FT long gets a CARVE_WIDTH_FT channel whose bed falls
    evenly from the bed above the flat to the lowest bed in the 1,500 ft below it, and runs
    all the way there.
    """
    import rasterio
    import shapely
    from rasterio.features import rasterize

    # Valley Creek from source to mouth: its 1D reaches, in order.
    src = B.Inp((OUT / f"{NAME}_1D.inp").read_text())
    reaches = sorted((l for l in creek_lines(src) if l[0].startswith("VC_R")), key=lambda l: int(l[0][4:]))
    coords: list = []
    for _, c in reaches:
        coords += c if not coords else c[1:]
    main = [LineString(coords)] if len(coords) > 1 else []
    with rasterio.open(LIDAR) as s:
        z = s.read(1).astype("float64")
        prof = s.profile
        tr = s.transform
    nod = z < -1000
    cuts = []
    for ln in main:
        if ln.length < 2 * FLAT_MIN_FT:
            continue
        ss = np.arange(0.0, ln.length, 5.0)
        pts = np.array([ln.interpolate(d).coords[0] for d in ss])
        r, c = rasterio.transform.rowcol(tr, pts[:, 0], pts[:, 1])
        r = np.clip(np.asarray(r), 0, z.shape[0] - 1)
        c = np.clip(np.asarray(c), 0, z.shape[1] - 1)
        b = z[r, c]
        flat = np.r_[False, np.abs(np.diff(b)) < 0.005]
        k = 0
        while k < len(ss):
            if not flat[k]:
                k += 1
                continue
            j = k
            while j < len(ss) and flat[j]:
                j += 1
            if ss[min(j, len(ss) - 1)] - ss[k - 1] >= FLAT_MIN_FT:
                # Start at the creek bed above the flat (the fill's edge slopes up to it).
                w0 = max(k - 60, 0)
                i0 = w0 + int(np.nanargmin(b[w0:k])) if k > w0 else k
                # End at the lowest bed in the 1,500 ft below the flat, cutting through whatever
                # stands between (the quarry's far wall). Ending at the flat's edge instead left
                # a 44 ft hole there, with the creek ponding in it behind the wall.
                after = b[j:j + 300]
                i1 = j + int(np.nanargmin(after)) if after.size else j - 1
                lo = float(b[i1]) if after.size else float(b[i0]) - 1.0
                top, bot = float(b[i0]), min(lo, float(b[i0]) - 1.0)
                seg = LineString(pts[i0:i1 + 1])
                bed = np.linspace(top, bot, len(pts[i0:i1 + 1]))
                cuts.append((seg, bed, float(b[k])))
            k = j
    for seg, bed, level in cuts:
        mask = rasterize([(seg.buffer(CARVE_WIDTH_FT / 2), 1)], out_shape=z.shape, transform=tr, dtype="uint8").astype(bool)
        rr, cc = np.where(mask)
        xs, ys = rasterio.transform.xy(tr, rr, cc)
        along = shapely.line_locate_point(seg, shapely.points(np.c_[xs, ys]))
        target = np.interp(along, np.linspace(0, seg.length, len(bed)), bed)
        z[rr, cc] = np.minimum(z[rr, cc], target)
        print(f"  Valley Creek cut through {seg.length:,.0f} ft of quarry fill (flat at {level:.1f} ft), "
              f"bed {bed[0]:.1f} to {bed[-1]:.1f} ft")
    z[nod] = prof.get("nodata") if prof.get("nodata") is not None else -9999.0
    with rasterio.open(DEM, "w", **prof) as dst:
        dst.write(z.astype(prof["dtype"]), 1)

def outline(src: B.Inp) -> Polygon:
    """The watershed outline the 1D model was traced in (its GIS layer)."""
    from pyproj import Transformer

    path = next((OUT / "gis" / "source").glob("vec_valley_creek_watershed*.geojson"))
    fc = json.loads(path.read_text())
    tr = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True).transform
    g = unary_union([shape(f["geometry"]) for f in fc["features"]])
    from shapely.ops import transform

    g = transform(tr, g)
    if g.geom_type == "MultiPolygon":
        g = max(g.geoms, key=lambda q: q.area)
    return Polygon(g.exterior).buffer(30).simplify(25)


#: The 2D surface covers the valley floors: ground at most this far above the nearest creek bed.
HAND_FT = float(os.environ.get("VC_HAND", 8))
#: Outline smoothing (ft): closes gaps and drops the lidar's stair-steps.
SMOOTH_FT = float(os.environ.get("VC_SMOOTH", 150))


def floodplain(src: B.Inp, poly: Polygon) -> Polygon:
    """The valley floors of Valley Creek and every creek and swale in the model.

    Height above the nearest channel (HAND): the 10 ft lidar against the bed of the nearest
    point on any 1D channel within 2,000 ft. Ground within HAND_FT of its channel is meshed;
    hillsides above stay 1D (their inlets and swales carry the water down to the mesh).
    """
    import rasterio
    from rasterio.features import shapes
    from scipy.spatial import cKDTree

    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    bends: dict[str, list] = {}
    for _, t in src.rows("VERTICES"):
        bends.setdefault(t[0], []).append((float(t[1]), float(t[2])))
    shape_ = {t[0]: t[1] for _, t in src.rows("XSECTIONS")}
    pts = []
    for _, t in src.rows("CONDUITS"):
        if shape_.get(t[0]) == "IRREGULAR" and t[1] in co and t[2] in co:
            ln = LineString([co[t[1]], *bends.get(t[0], []), co[t[2]]])
            pts += [ln.interpolate(d).coords[0] for d in np.arange(0.0, ln.length, 20.0)]
    pts = np.asarray(pts)
    with rasterio.open(OUT / "source" / "usgs_3dep_10ft.tif") as s:
        z = s.read(1).astype("float64")
        tr = s.transform
    z[z < -1000] = np.nan
    r, c = rasterio.transform.rowcol(tr, pts[:, 0], pts[:, 1])
    r, c = np.clip(np.asarray(r), 1, z.shape[0] - 2), np.clip(np.asarray(c), 1, z.shape[1] - 2)
    bed = np.nanmin(np.stack([z[r + i, c + j] for i in (-1, 0, 1) for j in (-1, 0, 1)]), axis=0)
    rr, cc = np.mgrid[0:z.shape[0], 0:z.shape[1]]
    xs, ys = rasterio.transform.xy(tr, rr.ravel(), cc.ravel())
    d, k = cKDTree(pts).query(np.c_[xs, ys], distance_upper_bound=2000.0)
    ok = np.isfinite(d)
    hand = np.full(d.shape, np.inf)
    hand[ok] = z.ravel()[ok] - bed[k[ok]]
    mask = (hand <= HAND_FT).reshape(z.shape).astype("uint8")
    zone = unary_union([shape(g) for g, v in shapes(mask, mask=mask.astype(bool), transform=tr) if v])
    zone = zone.buffer(SMOOTH_FT).buffer(-SMOOTH_FT).intersection(poly.buffer(-5))
    if zone.geom_type == "MultiPolygon":
        zone = max(zone.geoms, key=lambda q: q.area)
    # Fill pockets of high ground under 5 acres; bigger islands stay out of the mesh.
    holes = [h for h in zone.interiors if Polygon(h).area > 5 * 43560]
    return Polygon(zone.exterior, holes).simplify(SMOOTH_FT / 3)


def road_lines(poly: Polygon) -> list[list[tuple[float, float]]]:
    from pyproj import Transformer
    from shapely.ops import transform

    tr = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True).transform
    out = []
    for f in json.loads(ROADS.read_text())["features"]:
        if (f["properties"].get("ROAD_CLASS") or "") not in ROAD_CLASSES:
            continue
        g = transform(tr, shape(f["geometry"]))
        for part in getattr(g, "geoms", [g]):
            if part.intersects(poly):
                out.append([tuple(c[:2]) for c in part.simplify(5).coords])
    return out


def spaced(ring, gap: float) -> list[tuple[float, float]]:
    """A ring with no two consecutive corners closer than ``gap``: short outline edges would
    leave slivers there, and the smallest cell sets the 2D time step."""
    out: list[tuple[float, float]] = []
    for x, y in ring:
        if not out or np.hypot(x - out[-1][0], y - out[-1][1]) >= gap:
            out.append((float(x), float(y)))
    while len(out) > 3 and np.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) < gap:
        out.pop()
    return out


def mapped_streams() -> tuple[list[LineString], list[LineString]]:
    """NHD flowlines in feet: (Valley Creek itself, every other mapped stream)."""
    from pyproj import Transformer
    from shapely.ops import transform

    tr = Transformer.from_crs("EPSG:4326", "EPSG:2272", always_xy=True).transform
    main, other = [], []
    for f in json.loads((OUT / "source" / "nhd_flowlines.geojson").read_text())["features"]:
        g = transform(tr, shape(f["geometry"]))
        name = str(f["properties"].get("gnis_name") or f["properties"].get("GNIS_NAME") or "")
        for part in getattr(g, "geoms", [g]):
            (main if name == "Valley Creek" else other).append(LineString([c[:2] for c in part.coords]))
    return main, other


def build_mesh(src: B.Inp, poly: Polygon, creeks, priority: set[str]):
    from app.services import meshkit_adapter as mk
    from app.services.mesh_generate_service import _clean_breaklines, _thread_points, breakline_corridors, read_dem_raster
    from scipy.spatial import cKDTree

    inner = poly.buffer(-1.5 * B.CELL_FT)
    co = {t[0]: (float(t[1]), float(t[2])) for _, t in src.rows("COORDINATES")}
    lines_c = [c for _, c in creeks]
    on_mesh = sorted(n for _, t in src.rows("JUNCTIONS") for n in (t[0],) if n in co and inner.contains(Point(co[n])))
    # Creeks first: road lines that come close to a creek give way to it.
    lines = _clean_breaklines(lines_c + road_lines(poly), inner, FIXED_GAP_FT)
    creek_geom = MultiLineString([LineString(c) for c in lines_c]) if lines_c else None
    nodes: list[str] = []
    tree_pts: list[tuple[float, float]] = []
    tree = None
    # Culvert ends and runoff points first, then the storm sewer structures.
    for nd in sorted(on_mesh, key=lambda k: (k not in priority, k)):
        p = co[nd]
        if tree_pts:
            if len(tree_pts) % 200 == 0 or tree is None:
                tree = cKDTree(tree_pts)
            near = min(tree.query(p)[0], min((np.hypot(p[0] - q[0], p[1] - q[1]) for q in tree_pts[tree.n:]), default=1e9))
            if near < FIXED_GAP_FT:
                continue
        if nd not in priority and creek_geom is not None and creek_geom.distance(Point(p)) < FIXED_GAP_FT:
            continue
        nodes.append(nd)
        tree_pts.append(p)
    points = {n: co[n] for n in nodes}
    lines = _thread_points(lines, points, FIXED_GAP_FT)
    # Finer cells along Valley Creek and every other mapped stream: their break lines get a
    # vertex every CREEK_FT (TRIB_FT), and the mesh grows out from those short edges.
    # (Size regions refine much more than the corridor: MeshKit sizes them by bounding box.)
    main, other = mapped_streams()
    near_main = unary_union(main).buffer(40) if main else None
    near_other = unary_union(other).buffer(40) if other else None
    dense = []
    for ln in lines:
        g = LineString(ln)
        step = None
        if near_main is not None and g.intersection(near_main).length > 0.5 * g.length:
            step = CREEK_FT
        elif near_other is not None and g.intersection(near_other).length > 0.5 * g.length:
            step = TRIB_FT
        dense.append([c[:2] for c in g.segmentize(step).coords] if step else ln)
    lines = dense
    regions: list = []
    ring = spaced(B._ring_with_low_points(Polygon(poly.exterior), DEM), FIXED_GAP_FT)
    holes = [spaced(list(h.coords)[:-1], FIXED_GAP_FT) for h in poly.interiors]
    ft = 0.3048006096
    t0 = time.time()
    out = mk.run(mk.MeshJob(
        outer=ring, holes=[h for h in holes if len(h) >= 3], max_size=MESH_MAX_FT, min_size=CREEK_FT, breaklines=lines,
        fixed_points=[points[n] for n in nodes], near_size=1.5 * MESH_MIN_FT, size_regions=regions,
        raster=read_dem_raster(DEM, poly.buffer(50).bounds, min_spacing=CREEK_FT),
        terrain_tolerance=MESH_TERRAIN_TOL_FT, gradation=MESH_GRADATION,
        horizontal_metres_per_unit=ft, vertical_metres_per_unit=ft, crs="EPSG:2272",
    ))
    print(f"  MeshKit: {len(lines)} break lines, {len(nodes)} fixed vertices, {time.time() - t0:.0f} s")
    for w in out.warnings:
        print(f"  MeshKit: {w}")
    tris = np.asarray(out.triangles, dtype="int64")
    xy = np.asarray(out.vertices, dtype="float64")[:, :2]
    z = B.sample(DEM, xy[:, 0], xy[:, 1])
    # Vertices on a creek take the lowest lidar ground within a few feet: the creek lines are
    # mapped, not surveyed, and a vertex on the bank would put a sill across the channel.
    if creek_geom is not None:
        import shapely

        on = shapely.distance(shapely.points(xy), creek_geom) < 10.0
        z[on] = bed_ground(xy[on])
    verts = np.column_stack([xy, z])
    n = B.mannings_from_nlcd(verts[tris, 0].mean(axis=1), verts[tris, 1].mean(axis=1))
    # Creek channels: natural-channel roughness in the corridor cells.
    cx = verts[tris, 0].mean(axis=1)
    cy = verts[tris, 1].mean(axis=1)
    if creek_geom is not None:
        import shapely

        n = np.where(shapely.distance(shapely.points(np.c_[cx, cy]), creek_geom) < 15.0, np.maximum(n, CHANNEL_N), n)
    return verts, tris, n


def bed_ground(xy: np.ndarray) -> np.ndarray:
    """Lowest 5 ft lidar ground in the 3 x 3 cells around each point."""
    import rasterio

    with rasterio.open(DEM) as s:
        z = s.read(1).astype("float64")
        tr = s.transform
    z[z < -1000] = np.nan
    r, c = rasterio.transform.rowcol(tr, xy[:, 0], xy[:, 1])
    r = np.clip(np.asarray(r), 1, z.shape[0] - 2)
    c = np.clip(np.asarray(c), 1, z.shape[1] - 2)
    return np.nanmin(np.stack([z[r + i, c + j] for i in (-1, 0, 1) for j in (-1, 0, 1)]), axis=0)


def write_added_culverts(added: list[dict]) -> None:
    """The culverts found on the lidar, as a GeoJSON layer for review (lon/lat)."""
    from pyproj import Transformer

    tr = Transformer.from_crs("EPSG:2272", "EPSG:4326", always_xy=True).transform
    feats = []
    for k, f in enumerate(added, 1):
        feats.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [list(tr(*f["up"])), list(tr(*f["down"]))]},
            "properties": {"id": f"CULV_X{k:03d}", "reach": f["reach"], "fill_ft": round(f["top"] - f["inv_up"], 1),
                           "size_ft": f"{f['size'][0]:g} x {f['size'][1]:g}"},
        })
    (OUT / "gis" / "culverts_found_on_lidar.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))


def main() -> int:
    inp1d = OUT / f"{NAME}_1D.inp"
    if not inp1d.exists():
        (OUT / f"{NAME}.inp").rename(inp1d)
    src = B.Inp(inp1d.read_text())
    carve_creek()
    poly = outline(src)
    print(f"  outline {poly.area / 27878400:.1f} sq mi")
    # Point the downtown builder's helpers at this model.
    B.AOI = list(poly.exterior.coords)[:-1]
    B.OUT, B.NAME, B.SRC_DIR = OUT, NAME, OUT
    B.STORM_FILE, B.START, B.END, B.REPORT_START = STORM_FILE, START, END, START
    src, creeks, added, outlets, feeders = creeks_to_2d(src, poly)
    priority = set(outlets) | {n for f in range(1, len(added) + 1) for n in (f"CX{f:03d}_U", f"CX{f:03d}_D")}
    priority |= {n for _, t in src.rows("CONDUITS") if t[0].startswith("CULV_") for n in (t[1], t[2])}
    verts, tris, n = build_mesh(src, poly, creeks, priority)
    edges = B.boundary_edges(tris)
    print(f"  mesh: {len(verts):,} vertices, {len(tris):,} triangles, {len(edges):,} outer edges")
    model, coupling = B.build_inp(src, verts)
    # A node that drains to the mesh through its own outfall stays coupled as well: when the
    # water on the mesh is above its outfall (the flap gate shuts), it surcharges onto the mesh.
    from scipy.spatial import cKDTree

    co = {t[0]: (float(t[1]), float(t[2])) for _, t in model.rows("COORDINATES")}
    inner = poly.buffer(-1.5 * B.CELL_FT)
    used = {v for v, _, _ in coupling}
    vtree = cKDTree(verts[:, :2])

    def couple(node: str, area: float | None) -> None:
        if node in co and inner.contains(Point(co[node])):
            _, idx = vtree.query(co[node], k=8)
            vid = next((int(v) for v in idx if int(v) not in used), None)
            if vid is not None:
                used.add(vid)
                coupling.append((vid, node, area))

    for o in sorted(outlets):
        couple(o, None)
    # Detention basins on the mesh are coupled too: a basin that fills spills onto the ground
    # around it, instead of losing the overflow.
    for _, t in model.rows("STORAGE") if COUPLE_STORAGE else ():
        couple(t[0], INFLOW_AREA_M2)
    # A surcharged manhole or inlet trades water with the surface every 2D step; at SWMM's
    # default 12.6 sq ft its head swung wildly, the pipes stopped converging and the 1D balance
    # drifted 15% after the storm. 100 sq ft (the structure and the ground just around it)
    # brings that to about 3%.
    opts = model.sec["OPTIONS"]
    for i, ln in enumerate(opts):
        if ln.split()[:1] == ["MIN_SURFAREA"]:
            opts[i] = f"{'MIN_SURFAREA':<22}{MIN_SURFAREA_FT2:g}"
    model.sec["TITLE"] = TITLE + [""]
    if LONG:
        model.sec["TITLE"][1] = model.sec["TITLE"][1].replace("100-year 1-hour cloudburst", "100-year 24-hour NRCS Type II storm (7.46 in)")
    for i, ln in enumerate(opts):
        k = ln.split()[:1]
        if k == ["END_DATE"]:
            opts[i] = f"{'END_DATE':<22}{END_DATE}"
        elif k == ["END_TIME"]:
            opts[i] = f"{'END_TIME':<22}{END_TIME}"
        elif k == ["REPORT_STEP"]:
            opts[i] = f"{'REPORT_STEP':<22}{REPORT_STEP}"
    B.write_2dm(OUT / f"{OUT_NAME}.2dm", verts, tris, n, coupling, edges)
    for k, v in B.twod_sections(OUT_NAME).items():
        model.set_section(k, v)
    (OUT / f"{OUT_NAME}.inp").write_text(model.text())
    (OUT / "gis").mkdir(exist_ok=True)
    write_added_culverts(added)
    print(f"  coupled nodes: {len(coupling)} ({sum(1 for _, nd, _ in coupling if nd in outlets)} outfalls onto the mesh)")
    if RUN:
        B.run(OUT / f"{OUT_NAME}.inp")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
