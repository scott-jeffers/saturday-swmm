# Northern Liberties blue/green roofs example: data sources and assumptions

A demonstration 1D-2D OpenSWMM model of 173 acres of Northern Liberties and Old Kensington, Philadelphia:
the bowl of the buried Cohocksink Creek around N American and Wildey streets. It compares street flooding
with today's roofs, with green roofs and with blue/green roofs on the 117 buildings over 2,500 ft², in the
2-, 10- and 100-year 24-hour storms. Built by `scripts/build_northern_liberties_roofs_example.py`.
It is **not** the City of Philadelphia's or the Philadelphia Water Department's model, and it is not a design.

## Real, public data

- **Buildings and streets**: City of Philadelphia building footprints (`LI_BUILDING_FOOTPRINTS`) and street
  centerlines (`Street_Centerline`), [OpenDataPhilly](https://opendataphilly.org/).
- **Curbs and inlets**: the city's curb lines (`Curbs_No_Cartways`) and street inlet locations (`INLETS`), OpenDataPhilly.
  Streets are strips of quads from curb to curb, 6.8 miles of them. The 306 inlets sit on the nearest gutter.
- **Ground**: USGS 3D Elevation Program 1 m lidar, resampled to 5 ft, NAVD88. Public domain. Construction pits and
  sunken lots in the lidar hold water in the model as they would in a storm.
- **Imperviousness**: NLCD 2021 (USGS / MRLC).
- **Rain**: NOAA Atlas 14 24-hour depths at 39.965, -75.142 (3.27, 4.86 and 7.82 in), NRCS Type II, 5-minute steps.
- **Tailwater**: 3.5 ft NAVD88, about mean higher high water at the NOAA Philadelphia gauge (8545240).
- **Why here**: the Philadelphia Water Department names this intersection in its
  [post on Northern Liberties flooding](https://water.phila.gov/blog/improvements-address-northern-liberties-flooding).

## Assumed, not real

- **Every sewer.** One under each street, sized by the rational method for the 5-year storm, draining to one 9 ft trunk
  and a Delaware River outfall. The city's pipes are not public.
- **The pipe from each inlet** to the nearest manhole, sized for its block's 10-minute runoff, 15 in or larger. The crown (2%) and
  curb height (6 in) of the streets are assumed too. Covers of manholes that inlets drain to are taken as closed.
- The roughly 1,000 acres of the sewershed upstream, and sanitary flow, are left out. Real flooding here can be worse.
- **Green roofs**: 6 in of growing layers on 80% of each roof. **Blue/green roofs**: the same 6 in over a 2 in storage
  layer (2.2 in of water) with a restricted drain. Both start the storm with the soil halfway
  between wilting point and field capacity and the storage empty. A daily water balance with 30 years of Philadelphia airport
  weather puts the soil somewhat wetter than that before a typical 1 in storm. The starting moisture is entered as the soil's
  wilting point (0.205 and 0.315; the soils' own is 0.05), because SWMM's initial saturation would part-fill the storage too. Illustrative values. Structure, access and cost are not considered.
- Rain on the small roofs, yards and streets goes to the inlets first; the 2D surface carries what the sewers can't take.
- The runs stop at 14:00, two hours after the peak of the storm.

## Results

Largest depth in each of the 25,788 cells of the 2D surface over the storm, and the most water on the surface at one time
(streets, sidewalks, lots and yards together), read every 5 minutes.

| Storm | Roofs | Over 3 in deep (ac) | Over 6 in deep (ac) | Most water on the surface (ft³) |
|---|---|---|---|---|
| 2-year, 3.27 in | Existing | 0.2 | 0.1 | 4,600 |
| | Green | 0.1 | 0.0 | 2,700 |
| | Blue/green | 0.0 | 0.0 | 0 |
| 10-year, 4.86 in | Existing | 4.1 | 2.3 | 128,900 |
| | Green | 4.0 | 2.3 | 126,400 |
| | Blue/green | 1.6 | 1.0 | 51,800 |
| 100-year, 7.82 in | Existing | 14.2 | 8.2 | 507,700 |
| | Green | 14.1 | 8.2 | 501,100 |
| | Blue/green | 12.5 | 7.3 | 425,700 |

The 2-year storm barely floods the streets even with existing roofs, because the assumed sewers are sized for the 5-year
storm. In the 10-year storm the storage layer cuts the most water on the surface by 60%. In the 100-year storm it fills during
the peak, so it takes off 16%. The growing layers alone are full before the peak arrives, so green roofs change little in the two
larger storms (2% and 1%). Continuity errors are 0.37% or less in every run.
