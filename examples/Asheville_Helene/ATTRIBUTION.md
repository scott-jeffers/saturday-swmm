# Hurricane Helene in Asheville: sources

Everything in this example is built by `scripts/build_asheville_helene_example.py` from public data.
The model is a demonstration, not a flood study.

- **Ground**: USGS 3D Elevation Program lidar (NC Phase 5, 2018), 1 m tiles averaged to 10 ft, with
  the river beds carved below the lidar's water surface. Hillsides: 3DEP 1/3 arc-second DEM. Public domain.
- **Rivers and creeks**: USGS National Hydrography Dataset (NHD) flowlines and areas. Public domain.
- **River flows and stages**: USGS National Water Information System, gauges 03447687 (French Broad
  near Fletcher), 03451000 (Swannanoa at Biltmore), 0344878100 (Hominy Creek near West Asheville) and
  03451500 (French Broad at Asheville). Provisional data, subject to revision. Public domain.
- **Rain**: NOAA/NCEP Stage IV radar and gauge analysis, hourly, through the Iowa Environmental Mesonet
  (IEMRE). Public domain.
- **Land cover and roughness**: USGS/MRLC National Land Cover Database 2021. Public domain.
- **Buildings, addresses and aerial photos**: Buncombe County GIS open data (building footprints,
  address points, 2024 and post-Helene 2024 imagery), used under the county's open data terms.
- **Flood zones** (map layer): FEMA National Flood Hazard Layer. Public domain.

There is no storm-sewer network in this model: Asheville's stormwater GIS was not publicly reachable
when it was built, and the example does not invent one.
