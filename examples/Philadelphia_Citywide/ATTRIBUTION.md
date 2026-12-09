# All of Philadelphia example: attribution

A demonstration model of the whole City of Philadelphia, built by
`scripts/build_philly_citywide_example.py` from public data. It shows every kind of SWMM element
working together (combined and separate sewers, regulators, interceptors, pumps, force mains,
treatment plants, control rules, storage-node and subcatchment LIDs, creeks with irregular
sections, dry weather flow, RDII, pollutants) coupled to a 2D surface of the city and its two tidal
rivers. It is not the Philadelphia Water Department's model: the pipe network is synthesised from
the sewershed boundaries and the terrain, and pipe sizes are designed, not surveyed.

## Sources

- **Sewersheds, combined sewer service area, outfalls, city limits, watersheds, hydrographic lines,
  green stormwater infrastructure**: City of Philadelphia / Philadelphia Water Department open data
  (ArcGIS REST services at services.arcgis.com/fLeGjb7u4uXqeF9q), via OpenDataPhilly.
  https://opendataphilly.org/
- **Treatment plant capacities**: PWD Long Term Control Plan Update, Section 8 (Northeast 435 MGD,
  Southeast 240 MGD, Southwest 400 MGD peak).
- **Land terrain**: USGS 3D Elevation Program 1/3 arc-second DEM, averaged to 50 ft. Public domain.
  https://www.usgs.gov/3d-elevation-program
- **Terrain and river bed for the 2D surface**: USGS Coastal National Elevation Database (CoNED)
  topobathymetric model of New Jersey and Delaware (2015). NAVD88, 50 ft. Public domain.
  https://www.usgs.gov/special-topics/coastal-national-elevation-database-%28coned%29-applications-project
- **Imperviousness**: NLCD 2021 Fractional Impervious Surface, MRLC. Public domain.
  https://www.mrlc.gov/
- **Upstream creek watersheds**: USGS Watershed Boundary Dataset (HUC12). Public domain.
  https://www.usgs.gov/national-hydrography/watershed-boundary-dataset
- **Tide**: NOAA CO-OPS station 8545240, Philadelphia, PA, verified 6-minute water levels, NAVD88,
  24 April 2024. Public domain. https://tidesandcurrents.noaa.gov/stationhome.html?id=8545240
- **Mesh**: generated with HydroCouple MeshKit 0.3.0 (Apache-2.0), https://github.com/HydroCouple/Meshkit

## Assumptions made here

- The storm is synthetic: 2.4 in over 2 hours (roughly a 10-year, 2-hour storm), moving from the
  south-west at 30 ft/s across the city, on the 24 April 2024 tide.
- Sewer trees, interceptor routes, regulator and pump sizes, and the Central Schuylkill pumping
  station's location are assumed. Pipes are sized for 1.5 in/hr.
- Built green stormwater sites are grouped by sewershed; the 30 largest groups are storage-node
  LIDs, the rest are subcatchment LIDs.
- CoNED has no soundings in the Schuylkill below the Fairmount Dam, so its bed is assumed: 1 ft
  deeper per 3 ft from the bank, down to 16 ft. Both ends of the Delaware follow the tide gauge.
