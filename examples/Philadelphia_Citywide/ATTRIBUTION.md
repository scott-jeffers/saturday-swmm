# All of Philadelphia example: attribution

A demonstration model of the whole City of Philadelphia, built by
`scripts/build_philly_citywide_example.py` from public data. It shows every kind of SWMM element
working together (combined and separate sewers, regulators, interceptors, pumps, force mains,
treatment plants, control rules, storage-node and subcatchment LIDs, creeks with irregular
sections, dry weather flow, RDII, pollutants) coupled to a 2D surface of the city and its two tidal
rivers. It is not the Philadelphia Water Department's model: PWD's pipes are not public, so the
sewers are laid under the city's streets within each PWD sewershed, draining to PWD's real
outfalls, and their sizes are designed, not surveyed.

## Sources

- **Sewersheds, combined sewer service area, outfalls, city limits, watersheds, hydrographic lines,
  green stormwater infrastructure**: City of Philadelphia / Philadelphia Water Department open data
  (ArcGIS REST services at services.arcgis.com/fLeGjb7u4uXqeF9q), via OpenDataPhilly.
  https://opendataphilly.org/
- **Streets and buildings**: City of Philadelphia Street Centerline (every segment, the sewers'
  routes and the city blocks) and L&I building footprints (546,000 roofs), via OpenDataPhilly.
- **Treatment plant capacities**: PWD Long Term Control Plan Update, Section 8 (Northeast 435 MGD,
  Southeast 240 MGD, Southwest 400 MGD peak).
- **Land terrain**: USGS 3D Elevation Program 1/3 arc-second DEM, averaged to 50 ft. Public domain.
  https://www.usgs.gov/3d-elevation-program
- **Terrain and river bed for the 2D surface**: USGS Coastal National Elevation Database (CoNED)
  topobathymetric model of New Jersey and Delaware (2015). NAVD88, 50 ft citywide and 25 ft lidar
  along the five creek valleys, the city's smaller streams and both river banks. Public domain.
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
- Which streets carry sewers, how they branch, interceptor routes, regulator and pump sizes, and
  the Central Schuylkill pumping station's location are assumed. Sewers draining less than 12
  acres are left out (their blocks drain to the first modelled manhole). Pipes are sized by the
  rational method for the NOAA Atlas 14 5-year storm. Each block's impervious share is its roofs
  and half of its streets' cartway, or NLCD 2021 where that sees more.
- Subcatchments are city blocks grouped around the sewer nearest each block's middle, snapped
  into one coverage of the city with no gaps or overlaps. Parks, cemeteries and rail yards are
  cut into tiles; tiles more than 900 ft from any sewer drain over the ground to the nearest creek.
- The 2D mesh is finest down the creek channels (about 25 ft cells), across the creek valleys
  (about 60 ft), down 66 miles of smaller open streams (PWD hydrographic lines, culverted reaches
  left out; about 40 ft) and along both river banks (about 60 ft).
- Each creek's bankfull channel (Piedmont regional curves) is cut into the lidar, so road
  embankments over culverts don't dam it on the 2D surface.
- Built green stormwater sites are grouped by sewershed; the 30 largest groups are storage-node
  LIDs, the rest are subcatchment LIDs.
- CoNED has no soundings in the Schuylkill below the Fairmount Dam, so its bed is assumed: 1 ft
  deeper per 3 ft from the bank, down to 16 ft. Both ends of the Delaware follow the tide gauge.
