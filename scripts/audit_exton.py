"""Engineering review of the Exton example: what a checker would flag.

    python scripts/audit_exton.py [path/to/model.inp]
"""

from __future__ import annotations

import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

INP = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "examples/Exton_Stormwater/Exton_Stormwater.inp"
RPT = INP.with_suffix(".rpt")
t = INP.read_text()
r = RPT.read_text() if RPT.exists() else ""


def sec(name):
    m = re.search(r"\[" + name + r"\]\n(.*?)(?=\n\[|\Z)", t, re.S)
    if not m:
        return []
    return [l.split() for l in m.group(1).splitlines() if l.strip() and not l.lstrip().startswith(";")]


J = {x[0]: {"inv": float(x[1]), "maxd": float(x[2])} for x in sec("JUNCTIONS")}
O = {x[0]: {"inv": float(x[1]), "maxd": 0.0} for x in sec("OUTFALLS")}
ST = {x[0]: {"inv": float(x[1]), "maxd": float(x[2])} for x in sec("STORAGE")}
N = {**J, **O, **ST}
C = {x[0]: {"from": x[1], "to": x[2], "len": float(x[3]), "n": float(x[4]), "z1": float(x[5]), "z2": float(x[6])} for x in sec("CONDUITS")}
X = {x[0]: x[1:] for x in sec("XSECTIONS")}
S = {x[0]: {"out": x[2], "area": float(x[3]), "imp": float(x[4]), "width": float(x[5]), "slope": float(x[6])} for x in sec("SUBCATCHMENTS")}
issues = defaultdict(list)


def full_depth(lid):
    x = X.get(lid)
    if not x:
        return 0.0
    if x[0] == "IRREGULAR":
        return 0.0
    return float(x[1])


# ---- pipes
pipes = {k: v for k, v in C.items() if X.get(k, ["?"])[0] == "CIRCULAR"}
for k, c in pipes.items():
    d = full_depth(k)
    g1 = N[c["from"]]["inv"] + N[c["from"]]["maxd"]
    g2 = N[c["to"]]["inv"] + N[c["to"]]["maxd"] if c["to"] in J else None
    cov1 = g1 - (c["z1"] + d)
    if cov1 < 0.5:
        issues["pipe cover < 0.5 ft (upstream)"].append((k, round(cov1, 2)))
    if g2 is not None and g2 - (c["z2"] + d) < 0.5:
        issues["pipe cover < 0.5 ft (downstream)"].append((k, round(g2 - c["z2"] - d, 2)))
    s = (c["z1"] - c["z2"]) / max(c["len"], 1)
    if s < -0.001:
        issues["adverse pipe"].append((k, round(s, 4)))
    elif s < 0.004:
        issues["pipe flatter than 0.4 %"].append((k, round(s * 100, 2)))
    if s > 0.20:
        issues["pipe steeper than 20 %"].append((k, round(s * 100, 1)))
    if c["z1"] < N[c["from"]]["inv"] - 0.01 or c["z2"] < N[c["to"]]["inv"] - 0.01:
        issues["pipe below its node invert"].append(k)
# sizes never shrink downstream
into = defaultdict(list)
out = defaultdict(list)
for k, c in pipes.items():
    into[c["to"]].append(k)
    out[c["from"]].append(k)
for n in N:
    if into[n] and out[n]:
        dmax_in = max(full_depth(k) for k in into[n])
        dout = max(full_depth(k) for k in out[n])
        if dout + 0.01 < dmax_in:
            issues["pipe gets smaller downstream"].append((n, round(dmax_in * 12), round(dout * 12)))
# ---- nodes
creek = {n for n in J if re.match(r"^(VC|LR|T\d+)-\d+$", n)}
for n, v in J.items():
    if v["maxd"] > (40 if n in creek else 25):
        issues["node deeper than 25 ft"].append((n, v["maxd"]))
# ---- subcatchments
for k, s in S.items():
    if s["area"] < 0.02:
        issues["subcatchment under 0.02 ac"].append(k)
    L = s["area"] * 43560 / max(s["width"], 1)
    if L < 30 or L > 4000:
        issues["overland flow length outside 30-4000 ft"].append((k, round(L)))
# ---- report
summary = {}
for key in ("Continuity Error",):
    summary[key] = re.findall(r"Continuity Error \(%\) \.+\s+(-?[\d.]+)", r)
summary["steps not converging"] = re.findall(r"% of Steps Not Converging\s+:\s+([\d.]+)", r)
summary["warnings"] = r.count("WARNING")
m = re.search(r"Total Precipitation \.+\s+([\d.]+)\s+([\d.]+)", r)
m2 = re.search(r"Surface Runoff \.+\s+([\d.]+)\s+([\d.]+)", r)
if m and m2:
    summary["runoff coefficient"] = round(float(m2.group(2)) / float(m.group(2)), 3)
fl = re.search(r"Node Flooding Summary.*?-{20,}\n.*?-{20,}\n(.*?)\n\s*\n", r, re.S)
if fl:
    rows = [l.split() for l in fl.group(1).splitlines() if len(l.split()) == 7]
    summary["flooded nodes"] = len(rows)
    summary["flooded > 1 hr"] = sum(float(x[1]) > 1 for x in rows)
    summary["flood volume MG"] = round(sum(float(x[5]) for x in rows), 2)
lf = re.search(r"Link Flow Summary.*?-{20,}\n.*?-{20,}\n(.*?)\n\s*\n", r, re.S)
if lf:
    for l in lf.group(1).splitlines():
        p = l.split()
        if len(p) >= 6 and p[1] == "CONDUIT" and p[0] in pipes:
            v = float(p[5])
            if v > 20:
                issues["pipe velocity > 20 ft/s"].append((p[0], v))
sur = re.search(r"Conduit Surcharge Summary.*?-{20,}\n.*?-{20,}\n(.*?)\n\s*\n", r, re.S)
if sur:
    rows = [l.split() for l in sur.group(1).splitlines() if len(l.split()) >= 6]
    summary["pipes surcharged (both ends)"] = sum(1 for x in rows if x[0] in pipes and float(x[1]) > 0.1)
outlet = re.search(r"^\s+VC_OUTLET\s+[\d.]+\s+[\d.]+\s+([\d.]+)", r, re.M)
if outlet:
    summary["outlet peak cfs"] = float(outlet.group(1))
print(f"{INP.name}: {len(J)} junctions, {len(C)} conduits, {len(pipes)} pipes, {len(S)} subcatchments, {sum(s['area'] for s in S.values()):,.0f} ac")
imp = sum(s["imp"] * s["area"] for s in S.values()) / sum(s["area"] for s in S.values())
summary["area-weighted imperviousness %"] = round(imp, 1)
for k, v in summary.items():
    print(f"  {k}: {v}")
for k, v in sorted(issues.items(), key=lambda kv: -len(kv[1])):
    print(f"  ! {k}: {len(v)}  e.g. {v[:4]}")
sizes = Counter(round(full_depth(k) * 12) for k in pipes)
print("  pipe sizes:", sorted(sizes.items()))
