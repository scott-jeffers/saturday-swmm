# Downtown Exton stormwater example: data sources

A demonstration model of the whole Valley Creek watershed above downtown Exton (about 9.5 square
miles), with its storm sewers, creeks, culverts and detention basins, built from public GIS data the
way the app's own GIS tools would build it. It is **not** West Whiteland Township's
design model: pipe sizes and depths are not public, so everything marked assumed below was
derived for the demo.

- **Storm sewers**: West Whiteland Township MS4 inventory, published by Chester County
  (`countyStormInfrastructure`: inlets, manholes, gravity mains, discharge points and detention
  basins). Structure locations, pipe routes, IDs, outfall pipe diameters and materials, and the
  detention basin footprints are real.
- **Terrain**: USGS 3D Elevation Program (3DEP) lidar DEM. Ground at every structure, creek
  inverts and cross-sections, basin stage-storage curves, and each inlet's drainage area (priority
  flood and D8 flow directions with the NHD streams burned in).
- **Streams**: USGS National Hydrography Dataset (high resolution): Valley Creek, Lionville Run
  and tributaries.
- **Road crossings**: Chester County road centrelines (via PASDA).
- **Imperviousness**: NLCD 2021 fractional impervious surface (MRLC), applied with the app's Site
  data tools.
- **Soils**: USDA NRCS SSURGO hydrologic soil groups (Soil Data Access), applied with the app's
  Site data tools as Green-Ampt parameters. Urban land and Udorthents (no group) are taken as
  group C.
- **Rainfall**: NOAA Atlas 14, Volume 2, at 40.0282 N 75.6282 W: 2-, 10- and 100-year 24-hour
  depths (3.25, 4.76 and 7.46 in) on an NRCS Type II distribution, and the 100-year 1-hour depth
  (2.83 in) as a cloudburst.
- **GIS layers shipped with the example**: the traced watershed, NHD streams, the county's
  detention basins, storm pipes, inlets and MS4 outfalls as published, and SSURGO soils.
- **Live map layers** (drawn from the public servers): USGS 3DEP lidar hillshade, NLCD 2021
  imperviousness (MRLC), FEMA flood hazard zones (NFHL), and Chester County parcels and buildings
  (PASDA).

**Assumed, not real:** pipe sizes other than outfall pipes (rational method with the Atlas 14
10-year intensity, never larger than the recorded outfall pipe), all inverts (minimum cover and
slope from the lidar ground), pipe connectivity where the inventory leaves gaps, culvert sizes,
the detention basins' outlet orifices and spillways, the outlet channels from outfalls to the
creek, creek baseflow, and the wider-culvert scenario.

Rebuild with `python scripts/build_exton_example.py` (`--fetch` downloads the source data again).
