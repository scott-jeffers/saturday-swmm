# Philadelphia rivers example: attribution

A showcase of the Delaware and Schuylkill rivers around Center City, Philadelphia, on one spring
tide, built by `scripts/build_philly_rivers_example.py` from public data. It is a demonstration of
2D rendering, not a hydrodynamic study of either river: the Schuylkill's bed and the way the
flows enter and leave the mesh are assumed.

## Sources

- **Terrain and river bed**: USGS Coastal National Elevation Database (CoNED) topobathymetric model
  of New Jersey and Delaware (2015), which merges USGS 3DEP lidar with USACE and NOAA soundings of
  the Delaware. NAVD88, averaged to 10 ft. Public domain (U.S. Government work).
  https://www.usgs.gov/special-topics/coastal-national-elevation-database-%28coned%29-applications-project
- **Tide**: NOAA CO-OPS station 8545240, Philadelphia, PA, verified 6-minute water levels, NAVD88,
  24 April 2024. Public domain. https://tidesandcurrents.noaa.gov/stationhome.html?id=8545240
- **Delaware flow**: USGS 01467200, Delaware River at Penn's Landing, Philadelphia, PA: 5-minute
  tidal discharge (provisional), 24 April 2024. Public domain.
  https://waterdata.usgs.gov/monitoring-location/01467200/
- **Schuylkill flow**: USGS 01474500, Schuylkill River at Philadelphia, PA: daily mean discharge,
  24 April 2024 (2,610 cfs). Public domain. https://waterdata.usgs.gov/monitoring-location/01474500/
- **Mesh**: generated with HydroCouple MeshKit 0.3.0 (Apache-2.0), https://github.com/HydroCouple/Meshkit

## Assumptions made here

- CoNED has no soundings in the Schuylkill below the Fairmount Dam (its water surface is flattened
  at 0 ft NAVD88), so its bed is assumed: 1 ft deeper per 3 ft from the bank, down to 16 ft.
- Each river enters with its gauged flow, shared across the opening by depth^(5/3), and leaves with
  that flow less what the water between takes to follow the Philadelphia tide. Both ends are flow
  boundaries; the levels follow the tide through continuity.
- The Penn's Landing discharge is used at the mesh's north edge, about a mile upstream of the gauge.
