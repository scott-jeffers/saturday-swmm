"""Convert the SWMM 4 EXTRAN decks in Bob Dickinson's library to SWMM 5 demos.

    python tools/swmm4-convert/build.py [--swmm4 <swmm44h.exe>]

Downloads every .DAT deck under SWMM4_january/ and SWMM4_Made_Up_Test_Decks/ in
SWMMBobSWMM6/1729-SWMM5-Models-2030 that has an $EXTRAN block, converts each block
with extran2inp.py, runs it with EPA SWMM 5 (swmm-toolkit) and writes, under
frontend/public/library/rescued/SWMM4/: the .inp, .rpt, the .out when the model
has inflow, and a download package (.zip with the original deck, the .inp, the
SWMM 5 report and NOTES.md listing every approximation). It also writes
frontend/src/viewer/librarySwmm4.ts, which adds these models to the library.

With --swmm4, each deck is also run with SWMM 4.4H (build it from
SWMMEnablement/WCH_2004_SWMM44H with its build_swmm44h.sh and gfortran). Its text
output goes in the package and peak heads and flows are compared (compare.py).
"""
from __future__ import annotations

import argparse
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
FOLDERS = ("SWMM4_january", "SWMM4_Made_Up_Test_Decks")
OUT = ROOT / "frontend/public/library/rescued/SWMM4"
TS = ROOT / "frontend/src/viewer/librarySwmm4.ts"

sys.path.insert(0, str(HERE))
import compare as cmp  # noqa: E402
import extran2inp  # noqa: E402


def raw(path: str) -> bytes:
    url = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}/" + "/".join(urllib.parse.quote(s) for s in path.split("/"))
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


def deck_paths() -> list[str]:
    """List the decks with a blobless shallow clone (no API rate limit, no token)."""
    with tempfile.TemporaryDirectory() as g:
        subprocess.run(["git", "clone", "-q", "--bare", "--depth", "1", "--filter=blob:none", "--branch", BRANCH, f"https://github.com/{REPO}.git", g], check=True)
        names = subprocess.run(["git", "-C", g, "ls-tree", "-r", "--name-only", BRANCH, "--", *FOLDERS], check=True, capture_output=True, text=True).stdout.split("\n")
    return sorted(p for p in names if p.lower().endswith(".dat"))


def swmm4_ready(text: str) -> str:
    """Make a SWMM 4.99 deck readable by SWMM 4.4H: local file names, no # options,
    and C1 lines padded or cut to the loss fields NEQUAL asks for."""
    out, nequal = [], 0
    for l in text.splitlines():
        if l.startswith("#"):
            continue
        l = re.sub(r"'[A-Za-z]:\\[^']*\\([^'\\]*)'", r"'\1'", l)
        t = l.split()
        if t and t[0].upper() == "$EXTRAN":
            nequal = 0
        if t and t[0] == "B2" and len(t) > 2:
            try:
                nequal = int(float(t[2]))
            except ValueError:
                pass
        if t and t[0] == "C1" and nequal >= 2 and "'" not in l:
            l = l + " 0.0" * (18 - len(t)) if len(t) < 18 else " ".join(t[:18])
        out.append(l)
    return "\n".join(out) + "\n"


def run_swmm4(exe: Path, deck: Path, work: Path) -> Path | None:
    d = work / ("s4_" + deck.stem)
    d.mkdir()
    (d / deck.name).write_text(swmm4_ready(deck.read_text(encoding="latin-1")), encoding="latin-1")
    try:
        subprocess.run([str(exe), deck.name, "out.txt"], cwd=d, capture_output=True, timeout=300)
    except subprocess.TimeoutExpired:
        return None
    o = d / "out.txt"
    if not o.exists():
        return None
    o.write_bytes(o.read_bytes().replace(b"\x00", b"").replace(b"\x0c", b""))
    return o


def title_of(inp: str) -> str:
    m = re.search(r"\[TITLE\]\n(.*?)\n\n", inp, re.S)
    lines = [l.strip() for l in (m.group(1).splitlines() if m else []) if l.strip() and not l.startswith(";")]
    return " ".join(lines)[:160]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--swmm4", type=Path, help="SWMM 4.4H executable for the comparison runs")
    ap.add_argument("--src", type=Path, help="local copy of the library repository (skips downloads)")
    a = ap.parse_args()
    from swmm.toolkit import solver

    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    entries = []
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        paths = deck_paths() if not a.src else sorted(str(p.relative_to(a.src)) for f in FOLDERS for p in (a.src / f).glob("*") if p.suffix.lower() == ".dat")
        for path in paths:
            data = (a.src / path).read_bytes() if a.src else raw(path)
            if not re.search(rb"^\$EXTRAN", data, re.M | re.I):
                continue
            folder, name = path.split("/")
            deck = work / name
            deck.write_bytes(data)
            conv = work / "conv" / deck.stem
            conv.mkdir(parents=True)
            results = extran2inp.convert(deck, conv)
            ref = run_swmm4(a.swmm4, deck, work) if a.swmm4 else None
            dest = OUT / folder
            dest.mkdir(exist_ok=True)
            for bi, r in enumerate(results, 1):
                stem = r["stem"]
                inp, rpt, out = conv / f"{stem}.inp", conv / f"{stem}.rpt", conv / f"{stem}.out"
                solver.swmm_run(str(inp), str(rpt), str(out))
                rtxt = rpt.read_text(errors="replace")
                errs = re.findall(r"ERROR \d+:.*", rtxt)
                ext = re.search(r"External Inflow \.+\s+([\d.]+)", rtxt)
                wet = bool(ext and float(ext.group(1)) > 0) and not errs
                c = cmp.compare(str(ref), str(rpt), bi) if ref and not errs else None
                if c and not c["junctions"]:
                    c = None
                inp_text = inp.read_text()
                n = sum(len(s.split("\n")) - 1 for s in re.findall(r"\[(?:JUNCTIONS|OUTFALLS|STORAGE)\]\n(?:;;.*\n)?((?:[^\[\n].*\n)*)", inp_text))
                l = sum(len(s.split("\n")) - 1 for s in re.findall(r"\[(?:CONDUITS|PUMPS|ORIFICES|WEIRS|OUTLETS)\]\n(?:;;.*\n)?((?:[^\[\n].*\n)*)", inp_text))
                units = "CMS" if re.search(r"FLOW_UNITS\s+CMS", inp_text) else "CFS"
                hu = "m" if units == "CMS" else "ft"
                shutil.copy(inp, dest / inp.name)
                shutil.copy(rpt, dest / rpt.name)
                if wet:
                    shutil.copy(out, dest / out.name)
                notes = [f"# {stem}: SWMM 4 EXTRAN to SWMM 5", "",
                         f"Source: `{path}` in https://github.com/{REPO} ({BRANCH})" + (f", $EXTRAN block {bi} of {len(results)}." if len(results) > 1 else "."),
                         f"Title: {title_of(inp_text) or '(none)'}", "",
                         "Converted card by card by Saturday-SWMM's tools/swmm4-convert/extran2inp.py, then run with EPA SWMM 5.", ""]
                if errs:
                    notes += ["SWMM 5 stopped with:", *[f"- {e}" for e in errs], ""]
                elif not wet:
                    notes += ["The deck has no inflow SWMM 5 can read (often it is a zero-flow test or its inflow came from an interface file), so the run is dry.", ""]
                if c:
                    notes += ["## Compared with SWMM 4.4H", "",
                              f"The deck was also run with SWMM 4.4H (gfortran build of WCH_2004_SWMM44H); its output is `{deck.stem}.swmm4.txt`.",
                              f"Peak water surface at {c['junctions']} junctions: median difference {c['dh_med']} {hu}, 90th percentile {c['dh_p90']} {hu}.",
                              *( [f"Peak flow in {c['conduits']} conduits: median difference {c['dq_med']:.1f}%, 90th percentile {c['dq_p90']:.1f}%."] if c["conduits"] else [] ),
                              "Large differences usually mean one engine went unstable (SWMM 4 flows swinging far above the inflow) or the deck relies on SWMM 4.99 options that 4.4H ignores.", ""]
                notes += ["## Approximations", ""] + ([f"- {x}" for x in r["notes"]] or ["- None: every card has a direct SWMM 5 equivalent."]) + [""]
                (conv / "NOTES.md").write_text("\n".join(notes), encoding="utf-8")
                with zipfile.ZipFile(dest / f"{stem}.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
                    z.write(deck, f"{stem}/original/{name}")
                    z.write(inp, f"{stem}/{stem}.inp")
                    z.write(rpt, f"{stem}/{stem}.rpt")
                    if ref:
                        z.write(ref, f"{stem}/original/{deck.stem}.swmm4.txt")
                    z.write(conv / "NOTES.md", f"{stem}/NOTES.md")
                e = {"p": f"{folder}/{stem}.inp", "sp": path, "rz": f"SWMM4/{folder}/{stem}", "t": title_of(inp_text), "u": units, "n": n, "l": l, "wet": wet}
                if errs:
                    e["err"] = errs[0][:120]
                if c:
                    e["dh"] = c["dh_p90"]
                    if c["conduits"]:
                        e["dq"] = round(c["dq_med"], 1)
                entries.append(e)
                print(f"{stem:<44} n={n:<4} l={l:<4} {'wet' if wet else 'DRY'}" + (f" dh90={c['dh_p90']}" if c else "") + (" ERR" if errs else ""))
    TS.write_text(
        "// Generated by tools/swmm4-convert/build.py. Do not edit.\n"
        "// SWMM 4 EXTRAN decks from the built-in library, converted to SWMM 5 and shipped\n"
        "// under public/library/rescued/SWMM4/. p: library path of the converted model,\n"
        "// sp: the original deck, rz: served stem, dh: 90th percentile difference in peak\n"
        "// water surface from a SWMM 4.4H run (ft or m), dq: median peak flow difference (%).\n"
        "export type Swmm4Model = { p: string; sp: string; rz: string; t: string; u: string; n: number; l: number; wet: boolean; err?: string; dh?: number; dq?: number }\n\n"
        "export const SWMM4_MODELS: Swmm4Model[] = [\n" + "".join(f"  {json.dumps(e, ensure_ascii=False)},\n" for e in entries) + "]\n",
        encoding="utf-8",
    )
    print(len(entries), "models;", sum(e["wet"] for e in entries), "with inflow;", sum("err" in e for e in entries), "with errors")
    return 0


if __name__ == "__main__":
    sys.exit(main())
