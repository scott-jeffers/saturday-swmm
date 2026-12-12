"""Compare SWMM 5 results of converted decks with SWMM 4.4H EXTRAN output.

usage: python compare.py <swmm4 text output> <swmm5 .rpt> [block number, from 1]
Prints one JSON line: matched junctions and conduits, median and 90th percentile
differences in peak water surface elevation (ft or m) and peak flow (%).
"""
import json, re, sys

NUM = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[EeDd][-+]?\d+)?"


def swmm4_tables(path, block=1):
    txt = open(path, errors="replace").read()
    jparts = txt.split("J U N C T I O N   S U M M A R Y")
    cparts = txt.split("C O N D U I T   S U M M A R Y")
    junc, cond = {}, {}
    if len(jparts) > block:
        body = jparts[block].split("\n1")[0]
        for l in body.splitlines():
            m = re.match(rf"^\s+(\S+)\s+({NUM})\s+({NUM})\s+({NUM})\s+({NUM})\s+({NUM})\s+(\d+)\s+(\d+)\s", l)
            if m:
                junc[m.group(1)] = float(m.group(6))
    if len(cparts) > block:
        body = cparts[block].split("\n1")[0]
        for l in body.splitlines():
            m = re.match(rf"^\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+({NUM})\s+(\d+)\s+(\d+)", l)
            if m and m.group(2) != "UNDEF":
                cond[m.group(1)] = abs(float(m.group(5)))
    return junc, cond


def swmm5_tables(path):
    txt = open(path, errors="replace").read()
    junc, cond = {}, {}
    sec = None
    for l in txt.splitlines():
        if "Node Depth Summary" in l: sec = "n"; continue
        if "Link Flow Summary" in l: sec = "l"; continue
        if l.strip().startswith("*****") or ("Summary" in l and "Depth" not in l and "Flow" not in l): sec = None if sec and "Summary" in l else sec
        t = l.split()
        if sec == "n" and len(t) >= 5 and t[1] in ("JUNCTION", "OUTFALL", "STORAGE"):
            junc[t[0]] = float(t[4])
        if sec == "l" and len(t) >= 3 and t[1] in ("CONDUIT", "PUMP", "ORIFICE", "WEIR", "OUTLET"):
            try: cond[t[0]] = abs(float(t[2]))
            except ValueError: pass
    return junc, cond


def pct(a, q):
    a = sorted(a)
    return round(a[min(len(a) - 1, int(q * len(a)))], 3) if a else None


def compare(o4, rpt, block=1):
    j4, c4 = swmm4_tables(o4, block)
    j5, c5 = swmm5_tables(rpt)
    dh = [abs(j5[k] - v) for k, v in j4.items() if k in j5]
    dq = []
    for k, v in c4.items():
        if k in c5 and max(v, c5[k]) > 0.01:
            dq.append(100 * abs(c5[k] - v) / max(v, 1e-6))
    worst = sorted(((abs(j5[k] - v), k) for k, v in j4.items() if k in j5), reverse=True)[:3]
    return {"junctions": len(dh), "of4": len(j4), "conduits": len(dq), "ofc4": len(c4),
            "dh_med": pct(dh, .5), "dh_p90": pct(dh, .9), "dq_med": pct(dq, .5), "dq_p90": pct(dq, .9),
            "worst_h": [[k, round(d, 2)] for d, k in worst]}


if __name__ == "__main__":
    print(json.dumps(compare(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 1)))
