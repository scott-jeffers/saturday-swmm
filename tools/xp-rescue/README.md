# XP rescue

70 XPSWMM models in Bob Dickinson's library have an empty `.inp`. `triage.csv` sorts them:

| Verdict | Count | What happens in the library |
|---|---|---|
| rescuable | 10 | Converted again and shipped under `frontend/public/library/rescued/XPSWMM/` |
| partial | 3 | XP-RAFTS hydrology: the layout is converted, pipe sizes and inflows are placeholders |
| no network | 49 | Greyed out: XP settings or global database files, with no nodes or links |
| not a model | 8 | Greyed out: empty files, a Word document, program code, a project list, an email address |

Run `python tools/xp-rescue/build.py` (needs Node and `pip install swmm-toolkit`) to rebuild the rescued files, their
download packages and `frontend/src/viewer/libraryRescue.ts`.

- `unwrap.py` undoes zip, BinHex 4.0 (also inside a saved email) and a file whose bytes lost their 0x20 bit.
- `lib/xp-parser.ts` and `lib/swmm5-builder.ts` are from Bob Dickinson's
  [xp-to-swmm-bridge](https://github.com/SWMMEnablement/xp-to-swmm-bridge) (MIT, commit a780e9c), with fixes:
  reads the newer xpswmm files that start with a long FONT LIST block, their node names and (-y, x) node boxes,
  numeric link names, lower-case card tags, and EXTRAN K3 user inflow hydrographs.
- `lib/inp-repair.ts` makes the converted `.inp` pass SWMM 5's input checks and logs every change in the package's `NOTES.md`.
