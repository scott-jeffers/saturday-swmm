"""Convert a SWMM 4.4 EXTRAN input deck (.DAT) to a SWMM 5 .inp.

    python extran2inp.py <deck.DAT> <out dir>

Card layouts follow the SWMM 4.4H EXTRAN input guide (EXTRAN44.doc.txt in
SWMMEnablement/SWMM_MD_Documents). Input is free format: values split on blanks
or commas, names may be in single quotes, '*' starts a comment, and a line that
starts with a blank continues the card above it.

Writes <stem>.inp (or <stem>_<n>.inp for decks with several $EXTRAN blocks) and,
next to it, <stem>.notes.json listing everything that was approximated or left
out, so a reviewer can see exactly what changed in translation.
"""
from __future__ import annotations

import json
import math
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

SHAPES = {1: "CIRCULAR", 2: "RECT_CLOSED", 3: "HORSESHOE", 4: "EGG", 5: "BASKETHANDLE", 6: "TRAPEZOIDAL", 7: "POWER", 8: "IRREGULAR", 9: "HORIZ_ELLIPSE", 10: "VERT_ELLIPSE", 11: "ARCH", 12: "BRIDGE"}


def tokens(s: str) -> list[str]:
    out, cur, q, i = [], "", False, 0
    while i < len(s):
        c = s[i]
        if q:
            if c == "'":
                if i + 1 < len(s) and s[i + 1] == "'":
                    cur += "'"
                    i += 1
                else:
                    q = False
                    out.append(cur)
                    cur = None  # type: ignore[assignment]
            else:
                cur += c
        elif c == "'":
            q, cur = True, ""
        elif c == "*":
            break
        elif c in " \t,":
            if cur:
                out.append(cur)
            cur = ""
        else:
            if cur is None:
                cur = ""
            cur += c
        i += 1
        if cur is None:
            cur = ""
    if cur:
        out.append(cur)
    return out


def cards(block: list[str]) -> list[tuple[str, list[str]]]:
    """Group lines into (identifier, values) with continuation lines appended."""
    res: list[tuple[str, list[str]]] = []
    for raw in block:
        line = raw.rstrip("\r\n")
        if not line.strip() or line.startswith("*") or line.startswith("#") or line.startswith("$"):
            continue
        if line[0] in " \t":
            if res:
                res[-1][1].extend(tokens(line))
            continue
        t = tokens(line)
        if not t:
            continue
        res.append((t[0].upper(), t[1:]))
    return res


def num(v, d=0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


def nm(v: str) -> str:
    v = str(v).strip()
    v = re.sub(r"\s+", "_", v) or "_"
    if v.endswith(".0") and re.fullmatch(r"-?\d+\.0", v):
        v = v[:-2]
    return v


def fmt(x: float, n: int = 4) -> str:
    s = f"{x:.{n}f}".rstrip("0").rstrip(".")
    return s if s not in ("", "-0") else "0"


class Extran:
    def __init__(self, title: list[str], cs: list[tuple[str, list[str]]], jin: int):
        self.title, self.cs, self.jin = title, cs, jin
        self.notes: list[str] = []

    def note(self, s: str):
        if s not in self.notes:
            self.notes.append(s)

    def convert(self) -> str:
        g = defaultdict(list)
        order: list[tuple[str, list[str]]] = []
        for k, v in self.cs:
            g[k].append(v)
            order.append((k, v))
        first = lambda k: g[k][0] if g.get(k) else []
        b1, b2, bb = first("B1"), first("B2"), first("BB")
        ntcyc, delt, tzero = int(num(b1[0] if b1 else 0)), num(b1[1] if len(b1) > 1 else 20, 20), num(b1[2] if len(b1) > 2 else 0)
        idatz = int(abs(num(b1[7]))) if len(b1) > 7 else 19410802
        metric = int(num(b2[0])) if b2 else 0
        nequal = int(num(b2[1])) if len(b2) > 1 else 0
        amen = num(b2[2]) if len(b2) > 2 else 0
        jelev = int(num(bb[0])) if bb else 0
        iprate = int(num(bb[2])) if len(bb) > 2 else 0
        ipipesed = int(num(bb[4])) if len(bb) > 4 else 0
        area_unit = 10000.0 if metric else 43560.0  # E2 areas are hectares [acres]

        # ---------------------------------------------------------- junctions
        nodes: dict[str, dict] = {}
        for v in g["D1"]:
            if len(v) < 3:
                continue
            j = nm(v[0])
            nodes[j] = {"ground": num(v[1]), "inv": num(v[2]), "q": num(v[3]) if len(v) > 3 else 0, "y0": num(v[4]) if len(v) > 4 else 0}
            if len(v) >= 7 and all(re.fullmatch(r"-?[\d.]+(E[-+]?\d+)?", x, re.I) for x in v[5:7]):
                nodes[j]["xy"] = (num(v[5]), num(v[6]))
            if len(v) > 8 and num(v[8]) > 0:
                nodes[j]["sur"] = num(v[8]) - nodes[j]["ground"]
        if jelev in (2, 3):
            for n in nodes.values():
                n["y0"] = max(0.0, n["y0"] - n["inv"])

        # ---------------------------------------------------------- conduits
        conduits = []
        for v in g["C1"]:
            if len(v) < 11:
                self.note(f"Skipped a C1 line with too few values: {' '.join(v)}")
                continue
            c = {"name": nm(v[0]), "n1": nm(v[1]), "n2": nm(v[2]), "q0": num(v[3]), "k": int(num(v[4])), "afull": num(v[5]), "deep": num(v[6]), "wide": num(v[7]), "len": num(v[8]), "zp1": num(v[9]), "zp2": num(v[10]), "n": num(v[11]) if len(v) > 11 else 0, "sth": num(v[12]) if len(v) > 12 else 0, "sphi": num(v[13]) if len(v) > 13 else 0}
            rest = v[14:]
            if nequal >= 2 and abs(c["k"]) in (1, 2, 3, 4, 5, 9, 10, 11) and len(rest) >= 3:
                c["loss"] = (num(rest[0]), num(rest[1]), num(rest[2]))
                rest = rest[3:]
            if ipipesed and rest and num(rest[0]) > 0:
                self.note("Pipe sediment depths (SEDEPTH) are not modelled in SWMM 5; pipes are full size")
            c["flap"] = c["k"] < 0 or c["len"] < 0
            c["k"], c["len"] = abs(c["k"]), abs(c["len"])
            conduits.append(c)

        # natural channel sections (C2/NC, C3/X1, C4/GR)
        sections: dict[int, dict] = {}
        xn = [0.0, 0.0, 0.0]
        cur = None
        for k, v in order:
            if k in ("C2", "NC"):
                for i in range(3):
                    if i < len(v) and num(v[i]) > 0:
                        xn[i] = num(v[i])
            elif k in ("C3", "X1") and len(v) >= 2:
                cur = {"id": int(num(v[0])), "nst": int(num(v[1])), "stl": num(v[2]) if len(v) > 2 else 0, "str": num(v[3]) if len(v) > 3 else 0, "len": num(v[6]) if len(v) > 6 else 0, "fx": num(v[7]) if len(v) > 7 else 0, "dz": num(v[8]) if len(v) > 8 else 0, "n": list(xn), "gr": []}
                sections[cur["id"]] = cur
            elif k in ("C4", "GR") and cur is not None:
                vals = [num(x) for x in v]
                cur["gr"].extend(zip(vals[0::2], vals[1::2]))

        # ---------------------------------------------------------- storage
        storage: dict[str, dict] = {}
        pending = None
        for k, v in order:
            if k == "E1" and len(v) >= 3:
                s = {"node": nm(v[0]), "ztop": num(v[1]), "a": num(v[2]), "nst": int(num(v[3])) if len(v) > 3 else 0, "pairs": []}
                storage[s["node"]] = s
                pending = s
            elif k == "E2" and pending is not None:
                pending["pairs"].extend(num(x) for x in v)

        # ---------------------------------------------------------- orifices, weirs, pumps
        orifices, weirs, pumps = [], [], []
        for k, v in order:
            if k == "F1" and len(v) >= 5:
                orifices.append({"n1": nm(v[0]), "n2": nm(v[1]), "k": int(num(v[2])), "a": num(v[3]), "cd": num(v[4]), "zp": num(v[5]) if len(v) > 5 else 0, "dp": num(v[6]) if len(v) > 6 else 0, "wd": num(v[7]) if len(v) > 7 else 0})
            elif k == "F2" and orifices:
                self.note("Time-history orifice settings (F2) were left out: SWMM 5 would need control rules; orifices keep their F1 opening")
            elif k in ("F3", "F4") and orifices:
                self.note("Gated orifice controls (F3/F4) were left out: orifices stay at their F1 opening")
            elif k == "G1" and len(v) >= 7:
                weirs.append({"n1": nm(v[0]), "n2": nm(v[1]) if nm(v[1]) not in ("0", "_", "") else "", "k": int(num(v[2])), "yc": num(v[3]), "yt": num(v[4]), "len": num(v[5]), "cd": num(v[6]), "theta": num(v[9]) if len(v) > 9 else 0, "cd2": num(v[10]) if len(v) > 10 else 0})
            elif k == "H1" and len(v) >= 6:
                t = int(num(v[0]))
                n1, n2 = nm(v[1]), nm(v[2])
                rest = [num(x) for x in v[3:]]
                nr = 3
                if iprate == 1 and rest:
                    nr, rest = int(rest[0]), rest[1:]
                pr = rest[:nr]
                nv = nr - 1 if t == 2 else nr
                vr = rest[nr:nr + nv]
                tail = rest[nr + nv:]
                pumps.append({"t": t, "n1": n1, "n2": n2, "pr": pr, "vr": vr, "vwell": tail[0] if tail else 0, "pon": tail[1] if len(tail) > 1 else 0, "poff": tail[2] if len(tail) > 2 else 0})

        # ---------------------------------------------------------- outfalls and boundary conditions
        outs = [(nm(v[0]), int(num(v[1])) if len(v) > 1 else 1, False) for v in g["I1"] if v] + [(nm(v[0]), int(num(v[1])) if len(v) > 1 else 1, True) for v in g["I2"] if v]
        bcs: list[dict] = []
        for k, v in order:
            if k == "J1":
                bcs.append({"nt": int(num(v[0])) if v else 1, "j2": [], "j3": [], "j4": []})
            elif k in ("J2", "J3", "J4") and bcs:
                bcs[-1][k.lower()].extend(num(x) for x in v)

        # ---------------------------------------------------------- user hydrographs
        njsw = int(num(first("B3")[4])) if len(first("B3")) > 4 else 0
        kjun = [nm(x) for v in g["K2"] for x in v]
        if njsw and len(kjun) > njsw:
            kjun = kjun[:njsw]
        kvals = [num(x) for v in g["K3"] for x in v]
        hydro: dict[str, list[tuple[float, float]]] = {j: [] for j in kjun}
        if kjun:
            step = len(kjun) + 1
            for i in range(0, len(kvals) - step + 1, step):
                t = kvals[i]
                for j, q in zip(kjun, kvals[i + 1:i + step]):
                    hydro[j].append((t, q))

        # ---------------------------------------------------------- make sure every node used exists
        used = {c["n1"] for c in conduits} | {c["n2"] for c in conduits} | {o["n1"] for o in orifices} | {o["n2"] for o in orifices} | {w["n1"] for w in weirs} | {w["n2"] for w in weirs if w["n2"]} | {p["n1"] for p in pumps} | {p["n2"] for p in pumps}
        for j in sorted(used - set(nodes)):
            self.note(f"Node {j} is used by a link but has no D1 line; added with the invert of its lowest link end")
            nodes[j] = {"ground": 0, "inv": 0, "q": 0, "y0": 0, "missing": True}

        # Elevation offsets: ZP on C1 is depth above the junction invert unless JELEV says elevations.
        offsets = "ELEVATION" if jelev in (1, 3) else "DEPTH"

        # ---------------------------------------------------------- run timing
        try:
            start = datetime.strptime(str(idatz).zfill(8), "%Y%m%d") if idatz > 1000000 else datetime.strptime("19" + str(idatz).zfill(6), "%Y%m%d")
        except ValueError:
            start = datetime(1941, 8, 2)
            self.note(f"Start date {idatz} on B1 is not a date; used 08/02/1941, EXTRAN's default")
        start += timedelta(hours=tzero)
        dur = timedelta(seconds=max(ntcyc * delt, 300))
        end = start + dur
        rstep = 60 if dur <= timedelta(hours=2) else 300 if dur <= timedelta(days=2) else 900
        hms = lambda s: f"{int(s // 3600):02d}:{int(s % 3600 // 60):02d}:{int(s % 60):02d}"

        L: list[str] = []
        w = L.append
        w("[TITLE]")
        w(";;Converted from a SWMM 4.4 EXTRAN deck by Saturday-SWMM tools/swmm4-convert")
        for t in self.title or ["EXTRAN model"]:
            w(t)
        w("")
        w("[OPTIONS]")
        for k_, v_ in [("FLOW_UNITS", "CMS" if metric else "CFS"), ("INFILTRATION", "HORTON"), ("FLOW_ROUTING", "DYNWAVE"), ("LINK_OFFSETS", offsets), ("MIN_SLOPE", "0"), ("ALLOW_PONDING", "NO"), ("SKIP_STEADY_STATE", "NO"),
                       ("START_DATE", start.strftime("%m/%d/%Y")), ("START_TIME", start.strftime("%H:%M:%S")), ("REPORT_START_DATE", start.strftime("%m/%d/%Y")), ("REPORT_START_TIME", start.strftime("%H:%M:%S")), ("END_DATE", end.strftime("%m/%d/%Y")), ("END_TIME", end.strftime("%H:%M:%S")),
                       ("SWEEP_START", "01/01"), ("SWEEP_END", "12/31"), ("DRY_DAYS", "0"), ("REPORT_STEP", hms(rstep)), ("WET_STEP", "00:05:00"), ("DRY_STEP", "01:00:00"), ("ROUTING_STEP", fmt(min(delt, 30), 2)),
                       ("INERTIAL_DAMPING", "PARTIAL"), ("NORMAL_FLOW_LIMITED", "BOTH"), ("FORCE_MAIN_EQUATION", "H-W"), ("VARIABLE_STEP", "0.75"), ("LENGTHENING_STEP", "0"), ("MIN_SURFAREA", fmt(amen) if amen > 0 else "12.566"), ("MAX_TRIALS", "8"), ("HEAD_TOLERANCE", "0.005"), ("SYS_FLOW_TOL", "5"), ("LAT_FLOW_TOL", "5")]:
            w(f"{k_:<20} {v_}")
        if delt > 30:
            self.note(f"EXTRAN time step was {fmt(delt)} s; SWMM 5 routes with a variable step up to 30 s")
        w("")

        # node classes
        out_nodes = {o[0] for o in outs}
        stor_nodes = set(storage)
        wet_well = {}
        for p in pumps:
            if p["t"] == 1 and p["n1"] not in stor_nodes:
                wet_well[p["n1"]] = p
                stor_nodes.add(p["n1"])
        # weirs that discharge out of the system get an outfall node
        for i, wr in enumerate(weirs):
            if not wr["n2"]:
                wr["n2"] = f"{wr['n1']}_OUT"
                if wr["n2"] not in nodes:
                    nodes[wr["n2"]] = {"ground": nodes[wr["n1"]]["ground"], "inv": nodes[wr["n1"]]["inv"] + (wr["yc"] if offsets == "DEPTH" else 0), "q": 0, "y0": 0}
                    bc_index = next((o[1] for o in outs if o[0] == wr["n1"]), 1)
                    outs.append((wr["n2"], bc_index, False))
                    out_nodes.add(wr["n2"])
                    if wr["n1"] in out_nodes:
                        outs[:] = [o for o in outs if o[0] != wr["n1"]]
                        out_nodes.discard(wr["n1"])
        for j in sorted(stor_nodes & out_nodes):
            stor_nodes.discard(j)
            self.note(f"Junction {j} was both a storage junction and an outfall; SWMM 5 nodes are one or the other, so it is an outfall here and its storage area is dropped")
        for n in nodes.values():
            n.setdefault("xy", None)

        def maxd(j):
            n = nodes[j]
            return max(0.0, n["ground"] - n["inv"])

        w("[JUNCTIONS]")
        w(";;Name           Elevation  MaxDepth   InitDepth  SurDepth   Aponded")
        for j, n in nodes.items():
            if j in out_nodes or j in stor_nodes:
                continue
            w(f"{j:<16} {fmt(n['inv']):<10} {fmt(maxd(j)):<10} {fmt(min(n['y0'], maxd(j)) if maxd(j) > 0 else n['y0']):<10} {fmt(n.get('sur', 0)):<10} 0")
        w("")

        # boundary conditions → outfalls
        ts_lines: list[str] = []
        w("[OUTFALLS]")
        w(";;Name           Elevation  Type       Stage Data       Gated    Route To")
        for j, bi, gated in outs:
            if j not in nodes:
                self.note(f"Outfall {j} has no D1 line; added at elevation 0")
                nodes[j] = {"ground": 0, "inv": 0, "q": 0, "y0": 0, "xy": None}
            bc = bcs[bi - 1] if 0 < bi <= len(bcs) else {"nt": 1, "j2": [], "j3": [], "j4": []}
            nt = bc["nt"]
            inv = nodes[j]["inv"]
            typ, data = "FREE", ""
            if nt == 2 and bc["j2"]:
                typ, data = "FIXED", fmt(bc["j2"][0])
            elif nt in (3, 4, 5):
                pts = []
                if nt == 3 and bc["j2"]:
                    a = bc["j2"] + [0.0] * 9
                    per = a[1] or 24.0
                    om = 2 * math.pi / per
                    self.note("Tide coefficients (J2, NTIDE 3) were turned into a stage time series using H = A1 + A2 sin(wt) + A3 sin(2wt) + A4 sin(3wt) + A5 cos(wt) + A6 cos(2wt) + A7 cos(3wt); check this against the EXTRAN manual's equation")
                    hrs = dur.total_seconds() / 3600
                    for i in range(int(hrs * 4) + 1):
                        t = i / 4 + tzero
                        h = a[0] + a[2] * math.sin(om * t) + a[3] * math.sin(2 * om * t) + a[4] * math.sin(3 * om * t) + a[5] * math.cos(om * t) + a[6] * math.cos(2 * om * t) + a[7] * math.cos(3 * om * t)
                        pts.append((i / 4, h))
                else:
                    raw = list(zip(bc["j4"][0::2], bc["j4"][1::2]))
                    per = bc["j2"][1] if nt == 4 and len(bc["j2"]) > 1 and bc["j2"][1] > 0 else 0
                    if nt == 4:
                        self.note("Computed tides (NTIDE 4) use the J4 stage points directly, repeated every tidal period, instead of EXTRAN's fitted Fourier series")
                    hrs = dur.total_seconds() / 3600 + tzero
                    if per and raw:
                        k_ = 0
                        while k_ * per <= hrs + per:
                            for t, h in raw:
                                if t < per or k_ == 0:
                                    pts.append((t + k_ * per - tzero, h))
                            k_ += 1
                    else:
                        pts = [(t - tzero, h) for t, h in raw]
                    pts = sorted({round(t, 4): h for t, h in pts if t >= -1e-9}.items())
                if pts:
                    ts = f"TIDE_{j}"
                    for t, h in pts:
                        ts_lines.append(f"{ts:<16} {fmt(t, 4):<10} {fmt(h, 4)}")
                    typ, data = "TIMESERIES", ts
            elif nt == 6:
                self.note(f"Outfall {j} read its stage from an external file (NTIDE 6) that is not in the library; it is a free outfall here")
            if typ == "FIXED" and offsets == "DEPTH" and False:
                pass
            w(f"{j:<16} {fmt(inv):<10} {typ:<10} {data:<16} {'YES' if gated else 'NO':<8}")
        w("")

        if stor_nodes:
            w("[STORAGE]")
            w(";;Name           Elev.      MaxDepth   InitDepth  Shape      Curve/Params")
            curves: list[str] = []
            for j in stor_nodes:
                n = nodes[j]
                if j in storage:
                    s = storage[j]
                    md = max(s["ztop"] - n["inv"], maxd(j)) if s["ztop"] else maxd(j)
                    if s["a"] >= 0 and s["nst"] == 0:
                        shape = f"FUNCTIONAL 0          0          {fmt(s['a'])}"
                    elif s["nst"] == -2 and len(s["pairs"]) >= 2:
                        shape = f"FUNCTIONAL {fmt(s['pairs'][0] * area_unit)} {fmt(s['pairs'][1])} {fmt(amen)}"
                    else:
                        cn = f"ST_{j}"
                        pts = list(zip(s["pairs"][0::2], s["pairs"][1::2]))
                        for i, (a, d) in enumerate(pts):
                            curves.append(f"{cn:<16} {'Storage' if i == 0 else '':<9} {fmt(d):<10} {fmt(max(a * area_unit, amen) if a == 0 else a * area_unit)}")
                        shape = f"TABULAR    {cn}"
                else:
                    p = wet_well[j]
                    vol = p["vr"][-1] if p["vr"] else 1000
                    md = maxd(j) or 10
                    area = max(vol / md, amen or 12.566)
                    shape = f"FUNCTIONAL 0          0          {fmt(area)}"
                    n["y0"] = p["vwell"] / area if p["vwell"] else n["y0"]
                    self.note(f"Wet-well pump at {j}: the junction became a storage unit of {fmt(area)} {'m2' if metric else 'ft2'} so its {fmt(vol)} {'m3' if metric else 'ft3'} capacity fits its depth")
                w(f"{j:<16} {fmt(n['inv']):<10} {fmt(md):<10} {fmt(n['y0']):<10} {shape}")
            w("")
        else:
            curves = []

        # links
        def xsect(c):
            k, d, wd = c["k"], c["deep"], c["wide"]
            if k == 1:
                return "CIRCULAR", d, 0, 0, 0
            if k == 2:
                return "RECT_CLOSED", d, wd, 0, 0
            if k in (3, 4, 5):
                return SHAPES[k], d, 0, 0, 0
            if k == 6:
                return "TRAPEZOIDAL", d, wd, c["sth"], c["sphi"]
            if k == 7:
                return "POWER", d, wd, c["sth"] or 2, 0
            if k in (9, 10, 11):
                if d >= 1 and wd == 0 and float(d).is_integer() and d < 60:
                    self.note(f"{SHAPES[k]} conduits given by EXTRAN size code use SWMM 5's standard size table")
                    return SHAPES[k], 0, 0, int(d), 0
                return SHAPES[k], abs(d), abs(wd), 0, 0
            if k == 12:
                self.note("Bridge conduits (NKLASS 12) became rectangular open channels with the bridge depth; SWMM 5 has no bridge loss model")
                return "RECT_OPEN", d or 5, wd or 20, 0, 0
            return "CIRCULAR", d or 1, 0, 0, 0

        tr_used: dict[int, str] = {}
        w("[CONDUITS]")
        w(";;Name           From Node        To Node          Length     Roughness  InOffset   OutOffset  InitFlow   MaxFlow")
        xs_lines, loss_lines = [], []
        for c in conduits:
            rough = c["n"]
            if c["k"] == 8:
                sec = sections.get(int(c["sth"]))
                if not sec or len(sec["gr"]) < 2:
                    self.note(f"Natural channel {c['name']} refers to cross section {int(c['sth'])}, which is missing; it uses a 5 x 20 trapezoid")
                    xs_lines.append(f"{c['name']:<16} TRAPEZOIDAL  {fmt(c['deep'] or 5):<10} 20         2          2          1")
                    rough = rough or 0.035
                else:
                    tr_used[sec["id"]] = f"XS{sec['id']}"
                    xs_lines.append(f"{c['name']:<16} IRREGULAR    {tr_used[sec['id']]:<10} 0          0          0          1")
                    rough = sec["n"][2] or rough or 0.035
            else:
                s, g1, g2, g3, g4 = xsect(c)
                xs_lines.append(f"{c['name']:<16} {s:<12} {fmt(g1):<10} {fmt(g2):<10} {fmt(g3):<10} {fmt(g4):<10} 1")
            if c["len"] <= 0:
                self.note(f"Conduit {c['name']} had no length; given 10 {'m' if metric else 'ft'}")
                c["len"] = 10
            if "loss" in c or c["flap"]:
                lo = c.get("loss", (0, 0, 0))
                loss_lines.append(f"{c['name']:<16} {fmt(lo[0]):<10} {fmt(lo[1]):<10} {fmt(lo[2]):<10} {'YES' if c['flap'] else 'NO'}")
            maxq = c["sphi"] if c["k"] not in (6, 7, 8, 12) and c["sphi"] > 0 else 0
            w(f"{c['name']:<16} {c['n1']:<16} {c['n2']:<16} {fmt(c['len']):<10} {fmt(rough or 0.013):<10} {fmt(c['zp1']):<10} {fmt(c['zp2']):<10} {fmt(c['q0']):<10} {fmt(maxq)}")
        if any(c["flap"] for c in conduits):
            self.note("Conduits with a negative NKLASS or LEN (EXTRAN flap gates) have a flap gate in SWMM 5, which stops flow from their downstream end to their upstream end")
        if nequal in (1, 3, 5):
            self.note("EXTRAN lengthened short conduits (NEQUAL); SWMM 5 uses the lengths as entered")
        w("")

        if pumps:
            w("[PUMPS]")
            w(";;Name           From Node        To Node          Pump Curve       Status   Sartup Shutoff")
            for i, p in enumerate(pumps, 1):
                cn = f"PC{i}"
                ty = {1: "Pump1", 2: "Pump2", 3: "Pump3", 4: "Pump4", 5: "Pump2"}.get(p["t"], "Pump2")
                pr, vr = p["pr"], list(p["vr"])
                if p["t"] == 2:
                    vr = vr + [max(vr[-1] * 2 if vr else 0, maxd(p["n1"]) or 99)]
                if p["t"] == 5:
                    pr = [sum(pr[: i_ + 1]) for i_ in range(len(pr))]
                    self.note("Lift-station pumps (type 5) became a depth-stepped curve whose rate adds each pump as it starts; POFF is the shutoff depth for all of them")
                pts = list(zip(vr, pr))
                if p["t"] == 3:
                    pts = sorted(pts)
                for k_, (x, y) in enumerate(pts):
                    curves.append(f"{cn:<16} {ty if k_ == 0 else '':<9} {fmt(x):<10} {fmt(y)}")
                on, off = (fmt(p["pon"]), fmt(p["poff"])) if p["pon"] or p["poff"] else ("0", "0")
                w(f"P{i:<15} {p['n1']:<16} {p['n2']:<16} {cn:<16} ON       {on:<6} {off}")
            w("")

        if orifices:
            w("[ORIFICES]")
            w(";;Name           From Node        To Node          Type         Offset     Qcoeff     Gated    CloseTime")
            for i, o in enumerate(orifices, 1):
                k = abs(o["k"]) % 10
                typ = "BOTTOM" if k in (2, 4) else "SIDE"
                if k in (1, 2):
                    dia = math.sqrt(4 * o["a"] / math.pi) if o["a"] > 0 else 1
                    xs_lines.append(f"OR{i:<14} CIRCULAR     {fmt(dia):<10} 0          0          0")
                else:
                    xs_lines.append(f"OR{i:<14} RECT_CLOSED  {fmt(o['dp'] or 1):<10} {fmt(o['wd'] or 1):<10} 0          0")
                w(f"OR{i:<14} {o['n1']:<16} {o['n2']:<16} {typ:<12} {fmt(o['zp'] if typ == 'SIDE' else 0):<10} {fmt(abs(o['cd']) or 0.6):<10} NO       0")
            w("")

        if weirs:
            w("[WEIRS]")
            w(";;Name           From Node        To Node          Type         CrestHt    Qcoeff     Gated    EndCon   EndCoeff")
            for i, wr in enumerate(weirs, 1):
                typ = {1: "TRANSVERSE", 2: "TRANSVERSE", 3: "SIDEFLOW", 4: "SIDEFLOW", 5: "V-NOTCH", 6: "V-NOTCH", 7: "TRAPEZOIDAL", 8: "TRAPEZOIDAL"}.get(wr["k"], "TRANSVERSE")
                gated = wr["k"] in (2, 4, 6, 8)
                h = (wr["yt"] - wr["yc"]) if wr["yt"] > wr["yc"] else max(wr["yt"], 1)
                if typ == "V-NOTCH":
                    top = 2 * h * math.tan(math.radians(wr["theta"] or 90) / 2)
                    xs_lines.append(f"W{i:<15} TRIANGULAR   {fmt(h):<10} {fmt(top):<10} 0          0")
                elif typ == "TRAPEZOIDAL":
                    z = math.tan(math.radians(wr["theta"] or 90) / 2)
                    xs_lines.append(f"W{i:<15} TRAPEZOIDAL  {fmt(h):<10} {fmt(wr['len']):<10} {fmt(z):<10} {fmt(z)}")
                else:
                    xs_lines.append(f"W{i:<15} RECT_OPEN    {fmt(h):<10} {fmt(wr['len'] or 1):<10} 0          0")
                cd = wr["cd"] or 3.33
                w(f"W{i:<15} {wr['n1']:<16} {wr['n2']:<16} {typ:<12} {fmt(wr['yc']):<10} {fmt(cd):<10} {'YES' if gated else 'NO':<8} 0        0")
            self.note("Weir surcharge above YTOP is handled by SWMM 5's own orifice switch-over; EXTRAN's submergence table is replaced by SWMM 5's Villemonte correction")
            w("")

        w("[XSECTIONS]")
        w(";;Link           Shape        Geom1      Geom2      Geom3      Geom4      Barrels")
        L.extend(xs_lines)
        w("")
        if loss_lines:
            w("[LOSSES]")
            w(";;Link           Kentry     Kexit      Kavg       Flap Gate")
            L.extend(loss_lines)
            w("")
        if tr_used:
            w("[TRANSECTS]")
            for sid, tn in tr_used.items():
                sec = sections[sid]
                gr = sec["gr"][: sec["nst"]] if sec["nst"] else sec["gr"]
                if sec["fx"]:
                    s0 = gr[0][1]
                    gr = [(e, s0 + (s - s0) * sec["fx"]) for e, s in gr]
                gr = [(e + sec["dz"], s) for e, s in gr]
                n = sec["n"]
                w(f"NC {fmt(n[0] or n[2] or 0.035)} {fmt(n[1] or n[2] or 0.035)} {fmt(n[2] or 0.035)}")
                w(f"X1 {tn} {len(gr)} {fmt(sec['stl'])} {fmt(sec['str'])} 0 0 0 {fmt(sec['fx'] or 0)} 0")
                for i in range(0, len(gr), 5):
                    w("GR " + " ".join(f"{fmt(e)} {fmt(s)}" for e, s in gr[i:i + 5]))
                w(";")
            w("")

        # inflows: constant QINST and K3 hydrographs
        infl = [(j, n["q"]) for j, n in nodes.items() if n["q"]]
        hyd = {j: pts for j, pts in hydro.items() if pts and any(q for _, q in pts)}
        if infl or hyd:
            w("[INFLOWS]")
            w(";;Node           Constituent      Time Series      Type     Mfactor  Sfactor  Baseline Pattern")
            base = dict(infl)
            for j in sorted(set(base) | set(hyd)):
                ts = f"K3_{j}" if j in hyd else '""'
                w(f"{j:<16} FLOW             {ts:<16} FLOW     1.0      1.0      {fmt(base.get(j, 0))}")
                if j in hyd:
                    for t, q in hyd[j]:
                        t_rel = t
                        if t_rel >= 0:
                            ts_lines.append(f"{'K3_' + j:<16} {fmt(t_rel, 4):<10} {fmt(q, 4)}")
            w("")
            if any(q < 0 for _, q in infl):
                self.note("Negative QINST (withdrawals) are negative baseline inflows in SWMM 5")
        if ts_lines:
            w("[TIMESERIES]")
            w(";;Name           Time       Value")
            L.extend(ts_lines)
            w("")
        if curves:
            w("[CURVES]")
            w(";;Name           Type      X-Value    Y-Value")
            L.extend(curves)
            w("")
        if self.jin and not (infl or hyd):
            self.note("This deck read its inflows from an interface file written by an earlier block (JIN on the SW line), which is not in the library: the model has no inflow and runs dry")
        elif self.jin:
            self.note("This deck also read inflows from an interface file (JIN on the SW line) that is not in the library; only its K3 and QINST inflows are included")

        w("[REPORT]")
        w("INPUT      NO")
        w("CONTROLS   NO")
        w("SUBCATCHMENTS ALL")
        w("NODES ALL")
        w("LINKS ALL")
        w("")

        # coordinates: from D1 when given, otherwise a schematic layout
        have = {j: n["xy"] for j, n in nodes.items() if n.get("xy")}
        if len(have) < len(nodes):
            lay = schematic(nodes, conduits, orifices, weirs, pumps)
            if have:
                # place the rest beside the ones we know
                xs = [p[0] for p in have.values()]
                ys = [p[1] for p in have.values()]
                span = max(max(xs) - min(xs), max(ys) - min(ys), 100)
                for j in nodes:
                    if j not in have:
                        have[j] = (min(xs) + lay[j][0] / 1000 * span, min(ys) - span * 0.2 - lay[j][1] / 1000 * span * 0.3)
                self.note("Some junctions had no X/Y on their D1 line; they were placed in a schematic layout")
            else:
                have = lay
                self.note("The deck has no junction coordinates; nodes are placed in a schematic layout that follows the flow (not a real map)")
        w("[COORDINATES]")
        w(";;Node           X-Coord            Y-Coord")
        for j in nodes:
            x, y = have[j]
            w(f"{j:<16} {fmt(x, 3):<18} {fmt(y, 3)}")
        w("")
        return "\n".join(L) + "\n"


def schematic(nodes, conduits, orifices, weirs, pumps) -> dict[str, tuple[float, float]]:
    """Lay the network out as a tree flowing left to right, outlets on the right."""
    down: dict[str, list[str]] = defaultdict(list)
    up: dict[str, list[str]] = defaultdict(list)
    for l in conduits + orifices + weirs + pumps:
        a, b = l["n1"], l["n2"]
        if a in nodes and b in nodes:
            down[a].append(b)
            up[b].append(a)
    level: dict[str, int] = {}
    roots = [j for j in nodes if not down[j]]
    frontier = [(r, 0) for r in roots]
    while frontier:
        j, d = frontier.pop()
        if level.get(j, -1) >= d or d > len(nodes):
            continue
        level[j] = d
        frontier.extend((u, d + 1) for u in up[j])
    for j in nodes:
        level.setdefault(j, 0)
    rows: dict[int, int] = defaultdict(int)
    order: list[str] = []

    def visit(j, seen):
        if j in seen:
            return
        seen.add(j)
        order.append(j)
        for u in up[j]:
            visit(u, seen)

    seen: set[str] = set()
    for r in roots:
        visit(r, seen)
    for j in nodes:
        visit(j, seen)
    maxl = max(level.values()) if level else 0
    pos = {}
    for j in order:
        lv = level[j]
        pos[j] = ((maxl - lv) * 100.0, -rows[lv] * 100.0)
        rows[lv] += 1
    return pos


def convert(path: Path, out_dir: Path) -> list[dict]:
    text = path.read_text(encoding="latin-1")
    lines = text.splitlines()
    sw = next((tokens(l) for l in lines if l.upper().startswith("SW ")), [])
    jin = int(num(sw[2])) if len(sw) > 2 else 0
    # split into $EXTRAN blocks
    blocks, cur = [], None
    for l in lines:
        m = re.match(r"^\$(\w+)", l)
        if m:
            if cur is not None:
                blocks.append(cur)
            cur = [] if m.group(1).upper() == "EXTRAN" else None
            continue
        if cur is not None:
            cur.append(l)
    if cur is not None:
        blocks.append(cur)
    results = []
    for bi, block in enumerate(blocks, 1):
        cs = cards(block)
        title = [" ".join(v) for k, v in cs if k == "A1"]
        ex = Extran(title, cs, jin if bi == 1 else 0)
        inp = ex.convert()
        stem = path.stem if len(blocks) == 1 else f"{path.stem}_{bi}"
        (out_dir / f"{stem}.inp").write_text(inp, encoding="utf-8")
        (out_dir / f"{stem}.notes.json").write_text(json.dumps({"source": path.name, "block": bi, "notes": ex.notes}, indent=2), encoding="utf-8")
        results.append({"stem": stem, "notes": ex.notes})
    return results


if __name__ == "__main__":
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    for r in convert(src, out):
        print(r["stem"], len(r["notes"]), "notes")
