# Norfolk coastal flooding example — attribution

A demonstration model of The Hague and the low ground around it in Norfolk, Virginia, built by
`scripts/build_norfolk_coastal_example.py` from public data. It is a demo, not an engineering model
of Norfolk's drainage: pipe slopes, the harbour bed and the rainfall are simplified or assumed.

## Sources

- **Terrain**: USGS 3D Elevation Program (3DEP) 1 m lidar DEM, project VA_HamptonRoads_B23, tiles
  x38y408 and x38y409, resampled to 5 ft. Public domain (U.S. Government work).
  https://www.usgs.gov/3d-elevation-program
- **Storm sewers**: City of Norfolk, Public Works stormwater pipes and structures (ArcGIS REST service
  `PublicWorks/StormwaterWetlands`), https://gisshare.norfolk.gov/. Used as published by the City;
  the City makes no warranty as to its accuracy.
- **Tides**: NOAA CO-OPS station 8638610, Sewells Point, VA, verified 6-minute water levels, NAVD88.
  Public domain. https://tidesandcurrents.noaa.gov/stationhome.html?id=8638610
- **Sea level rise**: the 2050 (+1.5 ft) and 2100 (+4.0 ft) offsets are round numbers in the range of
  the 2022 NOAA Interagency Sea Level Rise Technical Report scenarios for Sewells Point.

## Assumptions made here

- The water below the lidar's flattened water surface is given a sloping bed, 1 ft deeper per 20 ft
  from shore, down to 6 ft. There is no survey of The Hague's bed in this model.
- Pipes keep the City's sizes and routes; missing inverts are filled from the ground less a cover.
- The Ophelia rainfall (about 4 inches over 6 hours) is a smooth synthetic storm, not the gauged record.
- The tide gate across the mouth of The Hague is hypothetical.
