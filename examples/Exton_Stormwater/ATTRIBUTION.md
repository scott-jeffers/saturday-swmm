# Downtown Exton stormwater example: data sources and checks

A demonstration model of the Valley Creek watershed above downtown Exton (8.4 square miles), with
its storm sewers, creeks, culverts and detention basins, built from public GIS data the way the
app's own GIS tools would build it. It is **not** West Whiteland Township's design model: pipe sizes
and depths are not public, so everything marked assumed below was derived for the demo.

## Data

- **Watershed outline**: USGS StreamStats (SS-Delineate, hydro-enforced) at the model outlet on
  Valley Creek, below the Lionville Run confluence.
- **Storm sewers**: West Whiteland Township MS4 inventory, published by Chester County
  (`countyStormInfrastructure`: inlets, manholes, gravity mains, discharge points and detention
  basins). Structure locations, pipe routes, IDs, outfall pipe diameters and materials, and the
  detention basin footprints are real.
- **Terrain**: USGS 3D Elevation Program (3DEP) lidar, 5 ft for ground heights and 10 ft for flow
  directions (priority flood and D8, with the NHD streams burned in). Every inlet, basin and creek
  reach gets the land that drains to it; inlets take sheet flow up to 10 acres, and bigger
  concentrated flows pass by in swales.
- **Streams**: USGS National Hydrography Dataset (high resolution): Valley Creek, Lionville Run
  and tributaries, plus unmapped swales traced on the lidar wherever 35 acres or more drain.
  Creek cross-sections are cut from the lidar, up to 15 ft above the bed.
- **Road crossings**: Chester County road centrelines (via PASDA); a culvert and a road-overtopping
  weir at every crossing.
- **Imperviousness**: NLCD 2021 fractional impervious surface (MRLC), applied with the app's Site
  data tools (area-weighted mean 21.7 %).
- **Soils**: USDA NRCS SSURGO hydrologic soil groups (Soil Data Access), applied with the app's
  Site data tools as Green-Ampt parameters. Urban land and Udorthents (no group) are taken as
  group C.
- **Rainfall**: NOAA Atlas 14, Volume 2, at 40.0282 N 75.6282 W: 2-, 10- and 100-year 24-hour
  depths (3.25, 4.76 and 7.46 in) on an NRCS Type II distribution, and the 100-year 1-hour depth
  (2.83 in) as a cloudburst.
- **GIS layers shipped with the example**: the watershed, NHD streams, the county's detention
  basins, storm pipes, inlets and MS4 outfalls as published, and SSURGO soils.
- **Live map layers** (drawn from the public servers): USGS 3DEP lidar hillshade, NLCD 2021
  imperviousness (MRLC), FEMA flood hazard zones (NFHL), and Chester County parcels and buildings
  (PASDA).

## Check against USGS

Peak flow at the outlet, model vs the USGS regression for Pennsylvania (Peak Flow Region 4,
SIR 2019-5094, from StreamStats basin characteristics: 8.42 sq mi, 48 % carbonate):

| Storm | 24-hour rain | Model | USGS regression | Difference |
|---|---|---|---|---|
| 2-year | 3.25 in | 897 cfs | 715 cfs | +25% |
| 10-year | 4.76 in | 1,697 cfs | 1,620 cfs | +5% |
| 100-year | 7.46 in | 3,830 cfs | 3,260 cfs | +17% |

The model is a little above the regression, as design storms on an NRCS Type II distribution
usually are, and within the usual uncertainty of a regional regression estimate.

## Assumed, not real

Pipe sizes other than outfall pipes (rational method with the Atlas 14 10-year intensity, never
larger than the recorded outfall pipe), all inverts (2 ft cover and 0.5–10 % slope from the lidar
ground, with drop manholes on steep ground), pipe connectivity where the inventory leaves gaps,
culvert sizes, the detention basins' outlet orifices and spillways, the outlet channels from
outfalls to the creek, creek baseflow, and the upsized-culvert scenario.

Rebuild with `python scripts/build_exton_example.py` (`--fetch` downloads the source data again);
review it with `python scripts/audit_exton.py`.
