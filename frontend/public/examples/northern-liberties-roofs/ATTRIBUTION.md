# Northern Liberties blue/green roofs example: data sources and assumptions

A demonstration 1D-2D OpenSWMM model of 173 acres of Northern Liberties and Old Kensington, Philadelphia:
the bowl of the buried Cohocksink Creek around N American and Wildey streets. It compares street flooding
with today's roofs, with green roofs and with blue/green roofs on the 117 buildings over 2,500 ft², in the
2-, 10- and 100-year 24-hour storms. Built by `scripts/build_northern_liberties_roofs_example.py`.
It is **not** the City of Philadelphia's or the Philadelphia Water Department's model, and it is not a design.

## Real, public data

- **Buildings and streets**: City of Philadelphia building footprints (`LI_BUILDING_FOOTPRINTS`) and street
  centerlines (`Street_Centerline`), [OpenDataPhilly](https://opendataphilly.org/).
- **Ground**: USGS 3D Elevation Program 1 m lidar, resampled to 5 ft, NAVD88. Public domain. Construction pits and
  sunken lots in the lidar hold water in the model as they would in a storm.
- **Imperviousness**: NLCD 2021 (USGS / MRLC).
- **Rain**: NOAA Atlas 14 24-hour depths at 39.965, -75.142 (3.27, 4.86 and 7.82 in), NRCS Type II, 5-minute steps.
- **Tailwater**: 3.5 ft NAVD88, about mean higher high water at the NOAA Philadelphia gauge (8545240).
- **Why here**: the Philadelphia Water Department names this intersection in its
  [post on Northern Liberties flooding](https://water.phila.gov/blog/improvements-address-northern-liberties-flooding).

## Assumed, not real

- **Every sewer.** One under each street, sized by the rational method for the 5-year storm, draining to one 8 ft trunk
  and a Delaware River outfall. The city's pipes are not public.
- The roughly 1,000 acres of the sewershed upstream, and sanitary flow, are left out. Real flooding here can be worse.
- **Green roofs**: 6 in of growing layers on 80% of each roof. **Blue/green roofs**: the same 6 in over a 2 in storage
  layer (2.2 in of water) with a restricted drain. Both start the storm half wet (halfway between wilting point and field
  capacity). Illustrative values. Structure, access and cost are not considered.
- Rain on the small roofs, yards and streets goes to the sewer first; the 2D surface carries what the sewer can't take.

## Results

Largest depth in each of the 27,429 cells of the 2D surface over the storm, and the most water standing in the streets at once.

| Storm | Roofs | Over 3 in deep (ac) | Over 6 in deep (ac) | Most water on the surface (ft³) |
|---|---|---|---|---|
| 2-year, 3.27 in | Existing | 1.8 | 0.7 | 43,300 |
| | Green | 1.5 | 0.5 | 36,000 |
| | Blue/green | 0.1 | 0.0 | 3,100 |
| 10-year, 4.86 in | Existing | 7.0 | 4.1 | 223,200 |
| | Green | 6.9 | 4.1 | 220,800 |
| | Blue/green | 4.4 | 2.3 | 124,800 |
| 100-year, 7.82 in | Existing | 16.2 | 10.5 | 638,300 |
| | Green | 16.4 | 10.5 | 632,000 |
| | Blue/green | 15.1 | 9.6 | 564,600 |

The storage layer nearly ends street flooding in the 2-year storm and cuts the water on the streets by 44% in the 10-year.
In the 100-year storm it fills just before the peak, so it takes off about 12%. The growing layers alone are close to
full when the peak arrives, so green roofs change little in the two larger storms. In the 100-year storm SWMM's green roof
gives a short burst of runoff above the rainfall rate as its soil saturates; it barely moves the flooding.
Continuity errors are 0.23% or less in every run.
