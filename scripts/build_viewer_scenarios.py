"""Copy each example's scenarios into the online viewer's examples, small.

For every example with a scenarios.json, writes to frontend/public/examples/<dir>/:
  scenarios.json        the index, with the viewer's file names
  scenarios.patch.json  each scenario's model as edits to its parent: [start, end, [lines]]
The viewer rebuilds the scenario models from the base .inp when an example opens.
"""
from __future__ import annotations

import difflib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAIRS = {  # desktop example -> viewer folder and stem
    "LID_Sample": "lid-sample",
    "Drexel_Campus": "drexel",
    "Philadelphia_Sanitary": "philly-sanitary",
    "Exton_Stormwater": "exton",
    "Exton_2D": "exton-2d",
    "Exton_Roads_Creek": "exton-roads",
    "Bellinge_Streets_Streams": "bellinge-streets",
    "Storage_LID": "storage-lid",
    "Green_Roof_Richards": "green-roof",
    "Tools_Tour": "tools-tour",
    "Norfolk_Coastal": "norfolk-coastal",
    "Northern_Liberties_Roofs": "northern-liberties-roofs",
}


def edits(a: str, b: str) -> list[list]:
    al, bl = a.splitlines(keepends=True), b.splitlines(keepends=True)
    sm = difflib.SequenceMatcher(None, al, bl, autojunk=False)
    return [[i1, i2, bl[j1:j2]] for op, i1, i2, j1, j2 in sm.get_opcodes() if op != "equal"]


def main() -> int:
    for ex, stem in PAIRS.items():
        src = ROOT / "examples" / ex
        if not (src / "scenarios.json").is_file():
            print(f"{stem}: skipped, {ex} isn't built here")
            continue
        idx = json.loads((src / "scenarios.json").read_text(encoding="utf-8"))
        texts = {s["id"]: (src / s["inp"]).read_text(encoding="utf-8") for s in idx["scenarios"]}
        patches = {}
        for s in idx["scenarios"]:
            s["inp"] = s["inp"].replace(f"{ex}.inp", f"{stem}.inp")
            if s["parent"]:
                patches[s["id"]] = edits(texts[s["parent"]], texts[s["id"]])
        out = ROOT / "frontend" / "public" / "examples" / stem
        (out / "scenarios.json").write_text(json.dumps(idx, indent=2) + "\n", encoding="utf-8")
        (out / "scenarios.patch.json").write_text(json.dumps(patches, separators=(",", ":")) + "\n", encoding="utf-8")
        print(stem, {k: len(v) for k, v in patches.items()})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
