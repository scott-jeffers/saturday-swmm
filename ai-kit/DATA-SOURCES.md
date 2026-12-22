# Public data for each layer (United States)

Look for the city's or county's own open data first: search for "<city> storm sewer GIS open data" and
"<county> GIS REST services". ArcGIS servers list their layers at `/arcgis/rest/services?f=json`. Record the
address and the date you downloaded it. Check the licence before the person publishes anything built on it.

| Layer | Where | Good to know |
|---|---|---|
| Terrain | USGS 3DEP: `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage` | Metres, NAVD88. Bare earth: lidar shows the water surface, not the creek bed. 1 m isn't everywhere. |
| Study area | The box in the request, or a watershed from USGS StreamStats | A box is not a watershed. Say what drains in from outside it. |
| Pipes and inlets | City or county storm sewer GIS | No national source. Sizes and inverts are often missing. State agency and MS4 maps may only show outfalls. |
| Culverts and bridges | State DOT open data, county GIS, OpenStreetMap `tunnel=culvert` | Sizes are rarely given. USGS lidar can show an embankment that blocks a creek where a culvert really is. |
| Creek channels | Trace the low line in the terrain. USGS NHD (`https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer`) and OpenStreetMap for names | Mapped lines can be tens of feet off the real creek. Channel depth below water needs a survey or an estimate. |
| Roads and curbs | OpenStreetMap, state or county centrelines, county pavement edges | Curb height and crown are almost never mapped: 6 in and 2% are common assumptions. |
| Buildings | OpenStreetMap, county footprints, Microsoft US Building Footprints | OpenStreetMap is patchy outside cities. |
| Land cover | MRLC NLCD 2021 impervious and land cover (`https://www.mrlc.gov/geoserver/ows`, WCS) | 30 m cells. Fine for a neighborhood average, not for a single lot. Lower 48 states. |
| Soils | USDA SSURGO through Soil Data Access (`https://sdmdataaccess.sc.egov.usda.gov`) | Urban land often has no hydrologic group. Dual groups such as B/D depend on drainage. |
| Detention basins | County or MS4 stormwater facility GIS | Outlet structures usually need plans. |
| Rainfall | NOAA Atlas 14 (`https://hdsc.nws.noaa.gov/pfds/`) | Depths only: the time pattern is chosen in the request. |
| Water levels and flows | USGS gauges (`https://api.waterdata.usgs.gov`), NOAA tides (`https://api.tidesandcurrents.noaa.gov`) | Check the vertical datum before using a level. |
| Flood maps, to compare | FEMA NFHL (`https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer`) | A check, not an input. |

Outside the United States, use the national mapping agency's terrain and rainfall, and OpenStreetMap.
OpenStreetMap data needs the credit "© OpenStreetMap contributors".
