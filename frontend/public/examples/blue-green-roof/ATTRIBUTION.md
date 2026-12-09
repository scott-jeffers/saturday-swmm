# Blue-green roof example: what it is

A demonstration of green roofs and blue-green roofs on OpenSWMM 6 storage-node LIDs, with the
street flooding they prevent (or don't) on a 2D surface. It is not a model of a real site.

- **Site**: a synthetic city block. Three parallel streets, 300 ft apart, each lined with eight
  four-storey buildings (120 × 150 ft, 18,000 ft² of roof each, 3.3 acres of roof per street).
  The map position (open ground in South Philadelphia, EPSG:2272) is only for display.
- **The three streets are identical except for their roofs**:
  - **Conventional**: roofs drain straight to the leaders.
  - **Green**: an extensive green roof on every building. A storage node carrying the `GreenRoof`
    NODE design: 2 in of ponding, 4 in of engineered media and a 1 in drainage mat on a sealed
    deck. The roof drain leaves the bottom of the mat, free flowing; a scupper takes water that
    ponds above the media.
  - **Blue-green**: the same ponding and media over a 4 in "blue" crate layer (95 % voids). The
    roof drain is a 2.5 in flow restrictor anchored to the bottom of the crates in
    `[LID_NODE_OUTLETS]`. Control rules keep it shut while it has rained in the last 24 hours,
    open it a day after the rain stops, and open it early if the crates are nearly full (7.5 in).
- **Sewers and streets**: each street has an undersized storm sewer (12 to 18 in, as old city
  sewers often are) whose manholes exchange water with a 2D street surface (6 ft triangles,
  7,200 cells, curbs and sidewalks, a sag 150 ft from the south end, normal-flow outflow at the
  south edge). When the sewer surcharges, water comes up the manholes and ponds in the sag.
- **Storms**: NOAA Atlas 14 Philadelphia depths, as in the Exton 2D example, each followed by 48
  dry hours so the blue-green roofs can drain: 2-year 24-hour, 100-year 1-hour cloudburst and
  100-year 24-hour (the model storm).

**Assumed, not real:** every parameter above: the buildings, the roofs' layers and soils, the
sewer sizes, the street grades and the control rules. The values are illustrative, not
calibrated or a design.

## Scenarios

Contributing area is the roof that drains onto each LID, as a ratio to the LID's own area; 1:1
means the whole roof is planted.

| Scenario | What changes |
|---|---|
| **Layered, whole roof planted (1:1)** (base) | OpenSWMM 6's default layered LID flow, smart blue-green outlets. |
| **Passive blue-green outlet** | No control rules: the restrictor is always open. |
| **Contributing area 2:1, 4:1, 8:1** | Half, a quarter or an eighth of each roof is planted; the rest of the roof drains onto it. |
| **Richards 1D** | Both roofs with Richards 1D flow and van Genuchten retention (3 cells a layer). |
| **SWMM 5 style LIDs** | The roofs as classic subcatchment LIDs: a GREEN_ROOF unit, and a sealed bioretention cell with the restrictor as its underdrain as the usual stand-in for a blue-green roof. Classic drains can't be run by control rules, so it is passive. |

## Results

100-year 24-hour storm (about 7.5 in), per street of eight buildings. Street depth is the
deepest water on the 2D surface; wet area is the street wetter than 1 in.

| Scenario | Roof | Roof peak flow | Most water held on roofs | Street max depth | Street wet area |
|---|---|---|---|---|---|
| Base (1:1) | Conventional | 29.0 cfs | none | 1.66 ft | 24,000 ft² |
| | Green | 29.9 cfs | 227,000 gal | 1.46 ft | 23,500 ft² |
| | Blue-green | **10.7 cfs** | **505,000 gal** | **0.38 ft** | **5,200 ft²** |
| Passive outlet | Blue-green | 11.4 cfs | 472,000 gal | 0.46 ft | 6,300 ft² |
| 2:1 | Green / Blue-green | 29.0 / 29.0 cfs | 113,000 / 267,000 gal | 1.64 / 1.64 ft | 24,000 ft² each |
| Richards 1D | Green / Blue-green | 29.0 / 7.3 cfs | 228,000 / 508,000 gal | 1.62 / 0.09 ft | 24,000 / 200 ft² |
| SWMM 5 style | Green / Blue-green | 11.3 / 1.3 cfs | not reported | 0.57 / 0.00 ft | 7,300 / 0 ft² |

- The blue-green roofs cut their street's roof peak by 63 % and moved the centre of mass of roof
  runoff from hour 12 to hour 39, after the storm. The green roofs fill before the peak of a
  storm this size and then pass it on.
- In the 100-year 1-hour cloudburst the conventional street floods 0.98 ft deep over 18,500 ft²;
  neither of the other two floods. In the 2-year 24-hour storm only the conventional street
  ponds (0.19 ft).
- **Contributing area matters most.** At 2:1 the blue-green advantage in the 100-year 24-hour
  storm is gone: all three streets flood about as deep. In the cloudburst a 2:1 blue-green roof
  still cuts the flood from 0.98 to 0.35 ft, a 4:1 roof to 0.77 ft, and 8:1 barely helps.
- **The smart outlet** helps a little in one storm (0.38 vs 0.46 ft); its real value is for back
  to back storms, when a passive roof is still draining.
- **The SWMM 5 stand-in disagrees with the layered node LIDs.** As classic LIDs, all the roof
  water leaves through the drains with no surface overflow, and the green roof's drainage mat
  throttles its outflow (peak 11.3 vs 29.9 cfs). Which is closer to a real roof depends on the
  mat and the scupper, so treat the two as bounds, not as the same model.
- **Richards 1D**: OpenSWMM 6.0.0a4 lets a link anchored in a porous layer drain only about one
  cell of water per routing step, so the roof drains (and the blue-green restrictor) run far below
  their size in this scenario; the blue-green street's better result there (0.09 ft) comes partly from that throttled restrictor. Its layer record still shows the wetting front and the capillary
  barrier over the mat and crates. Re-run once the engine is fixed. With very sharp crate
  retention (alpha 30, n 3) the run fails with "Richards adaptive-step limit exceeded", so the
  crates use alpha 15, n 2.2.

## Showing it

**Science demo.** Open the base run, colour the 2D surface by depth and play the 100-year 24-hour
storm: the conventional and green streets fill their sags, the blue-green street stays almost
dry. Click a blue-green roof node (for example `BLUE_W1_LID`) and open its LID tab: **Through the
run** plays the layers filling and draining. Then compare Base with the contributing-area,
passive, Richards and SWMM 5 scenarios.

**Sales demo.** Start from the viewer card on the start page. Play the flood animation side by
side, then show one roof's cutaway at its fullest (about 5.6 in of water held) and the roof
hydrograph pushed past the storm. Headline: the same buildings, the same sewer, and the street
in front of the blue-green roofs stays open.

**Profile.** For a long section of a blue-green roof, its leader and the sewer, draw a profile
from `BLUE_W4_LID` to `BLUE_OF`.

Rebuild and re-run with `python scripts/build_blue_green_roof_example.py` (add `--viewer` to
re-package the base run for the browser viewer).
