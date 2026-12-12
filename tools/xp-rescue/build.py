"""Rescue the XPSWMM models in Bob Dickinson's library whose .inp is empty.

    python tools/xp-rescue/build.py

triage.csv sorts the 70 XPSWMM entries that would not open into: rescuable (a real
network, sometimes zipped, BinHex-encoded, mailed or byte-damaged), partial
(XP-RAFTS hydrology: network but no hydraulics), no network and not a model.
For the first two this script downloads the .xp, unwraps it (unwrap.py),
converts it (convert.ts), runs it with SWMM 5 (swmm-toolkit) and writes, under
frontend/public/library/rescued/XPSWMM/: the .inp, .rpt, the .out when the model
has inflow, and a download package (.zip with the original .xp, the .inp and
NOTES.md). It also writes frontend/src/viewer/libraryRescue.ts, which the
library reads to open rescued models and grey out the rest with a reason.
"""
from __future__ import annotations

import csv
import json
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
REPO, BRANCH = "SWMMBobSWMM6/1729-SWMM5-Models-2030", "master"
OUT = ROOT / "frontend/public/library/rescued/XPSWMM"
TS = ROOT / "frontend/src/viewer/libraryRescue.ts"


def raw(path: str) -> bytes:
    url = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}/" + "/".join(urllib.parse.quote(s) for s in path.split("/"))
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


def main() -> int:
    rows = list(csv.DictReader(open(HERE / "triage.csv", encoding="utf-8")))
    keep = [r for r in rows if r["verdict"] in ("rescuable", "partial")]
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    with tempfile.TemporaryDirectory() as tmp:
        src, xin, xout = Path(tmp, "src"), Path(tmp, "in"), Path(tmp, "out")
        for d in (src, xin, xout):
            d.mkdir()
        for r in keep:
            (src / r["file"]).write_bytes(raw("XPSWMM/" + r["file"]))
            msg = subprocess.run([sys.executable, "-I", str(HERE / "unwrap.py"), str(src / r["file"]), str(xin / r["file"])], check=True, capture_output=True, text=True).stdout.strip()
            r["unwrap"] = msg.split(": ", 1)[1].split(",")[0]
        subprocess.run(["npx", "--yes", "tsx", str(HERE / "convert.ts"), str(xin), str(xout)], check=True)
        report = json.loads((xout / "report.json").read_text())
        from swmm.toolkit import solver

        entries = {}
        for r in keep:
            stem = r["file"].rsplit(".", 1)[0]
            inp, rpt, out = xout / f"{stem}.inp", xout / f"{stem}.rpt", xout / f"{stem}.out"
            solver.swmm_run(str(inp), str(rpt), str(out))
            info = report[stem]
            # Wet when the run actually received inflow (the report's External Inflow volume).
            ext = re.search(r"External Inflow \.+\s+([\d.]+)", rpt.read_text(errors="replace"))
            wet = bool(ext and float(ext.group(1)) > 0)
            shutil.copy(inp, OUT / inp.name)
            shutil.copy(rpt, OUT / rpt.name)
            if wet:
                shutil.copy(out, OUT / out.name)
            notes = [f"# {stem}: XPSWMM to SWMM 5", "",
                     f"Source: `XPSWMM/{r['file']}` in https://github.com/{REPO} ({BRANCH}).",
                     f"What it was: {r['detail']}.", "",
                     f"Converted by Saturday-SWMM's tools/xp-rescue (Bob Dickinson's xp-to-swmm-bridge parser with fixes), then run with EPA SWMM 5.",
                     f"{info['nodes']} nodes, {info['links']} links, {info['inflows']} inflow hydrograph(s).", ""]
            if r["verdict"] == "partial":
                notes += ["This is an XP-RAFTS hydrology model: the network layout comes over, but RAFTS routing has no SWMM equivalent, so pipe sizes and inflows are placeholders.", ""]
            if not wet:
                notes += ["The .xp file has no inflow SWMM can read (its water came from RUNOFF or an interface file), so the run is dry and no .out is included.", ""]
            if r["unwrap"].startswith("restored"):
                notes += ["The library file had lost bit 0x20 on many bytes (spaces became nulls); the repaired .xp is in this package.", ""]
            elif r["unwrap"] != "already plain text":
                notes += [f"The library file was wrapped ({r['unwrap']}). The unwrapped .xp is in this package.", ""]
            notes += ["## Repairs made so SWMM 5 accepts it", ""] + [f"- {n}" for n in info["repairs"] or ["None"]]
            with zipfile.ZipFile(OUT / f"{stem}.zip", "w", zipfile.ZIP_DEFLATED) as z:
                z.write(src / r["file"], f"{stem}/original/{r['file']}")
                if (xin / r["file"]).read_bytes() != (src / r["file"]).read_bytes():
                    z.write(xin / r["file"], f"{stem}/{stem}.xp")
                z.write(inp, f"{stem}/{stem}.inp")
                z.write(rpt, f"{stem}/{stem}.rpt")
                if wet:
                    z.write(out, f"{stem}/{stem}.out")
                z.writestr(f"{stem}/NOTES.md", "\n".join(notes) + "\n")
            entries[f"XPSWMM/{stem}.inp"] = {"rescued": stem, "n": info["nodes"], "l": info["links"], "wet": wet, "partial": r["verdict"] == "partial", "why": r["detail"]}
    for r in rows:
        if r["verdict"] in ("no network", "not a model"):
            entries[f"XPSWMM/{r['file'].rsplit('.', 1)[0]}.inp"] = {"skip": r["detail"], "kind": r["verdict"]}
    body = json.dumps(entries, indent=2, ensure_ascii=False)
    TS.write_text(
        "// Generated by tools/xp-rescue/build.py. Do not edit by hand.\n"
        "/** XPSWMM models in the built-in library whose .inp is empty: rescued ones (served from\n"
        " *  public/library/rescued/) and ones that are not models, with the reason. */\n"
        "export type XpRescue =\n"
        "  | { rescued: string; n: number; l: number; wet: boolean; partial: boolean; why: string }\n"
        "  | { skip: string; kind: 'no network' | 'not a model' }\n\n"
        f"export const XP_RESCUE: Record<string, XpRescue> = {body}\n",
        encoding="utf-8",
    )
    print(f"{len(keep)} rescued, {len(rows) - len(keep)} greyed out")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
