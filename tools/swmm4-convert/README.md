# SWMM 4 EXTRAN decks to SWMM 5

Converts the SWMM 4 (4.4H / 4.99) EXTRAN decks in Bob Dickinson's library
(`SWMM4_january/` and `SWMM4_Made_Up_Test_Decks/` in
SWMMBobSWMM6/1729-SWMM5-Models-2030) into SWMM 5 models the library can open.

- `extran2inp.py <deck.DAT> <out dir>`: one `.inp` per `$EXTRAN` block, plus
  `<stem>.notes.json` listing every approximation (cards with no exact SWMM 5
  equivalent, missing coordinates, external interface files, …).
- `compare.py <swmm4 output> <swmm5 .rpt> [block]`: peak water surface and peak
  flow differences against a SWMM 4.4H run.
- `build.py [--swmm4 swmm44h.exe]`: downloads every deck, converts, runs SWMM 5
  (swmm-toolkit), and writes `frontend/public/library/rescued/SWMM4/` (.inp, .rpt,
  .out when wet, and a .zip package per model) and
  `frontend/src/viewer/librarySwmm4.ts`.

## SWMM 4.4H for the comparison

    git clone https://github.com/SWMMEnablement/WCH_2004_SWMM44H
    sh WCH_2004_SWMM44H/build_swmm44h.sh WCH_2004_SWMM44H/WCH_2004 /tmp/s44   # needs gfortran
    python tools/swmm4-convert/build.py --swmm4 /tmp/s44/swmm44h.exe

The decks were written for SWMM 4.99, so build.py makes them readable by 4.4H
(local file names, `#` options dropped, C1 loss fields padded). Where the two
engines disagree a lot, it is usually SWMM 4 that went unstable (flows swinging
far above the inflow) or a 4.99-only option the deck relies on.

Cards handled: A1, B0–B9/BB, C1–C4 (all shapes; irregular sections as
transects), D1 (with coordinates), E1/E2 storage, F1 orifices, G1 weirs, H1
pumps (types 1–5), I1/I2 outfalls with J1–J4 boundary conditions (free, fixed,
tide coefficients, tide points, stage history), K1–K3 inflow hydrographs.
TRANSPORT and RUNOFF blocks are not converted.
