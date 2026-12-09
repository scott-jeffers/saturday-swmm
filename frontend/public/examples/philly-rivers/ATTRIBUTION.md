# Philadelphia rivers example: attribution

A showcase of the Delaware and Schuylkill rivers through all of Philadelphia on one spring tide,
built by `scripts/build_philly_rivers_example.py` from public data. It is a demonstration of 2D
rendering, not a hydrodynamic study of either river: the Schuylkill's bed, the Fairmount Dam's
pool level and the way the flows enter and leave the mesh are assumed.

The mesh runs up the Delaware from Tinicum, past the airport, to Torresdale, beyond the city line
at Poquessing Creek, and up the Schuylkill from its mouth to Manayunk. The Fairmount Dam splits
the Schuylkill into the tidal river below and the dam's pool above.

## Sources

- **Terrain and river bed**: USGS Coastal National Elevation Database (CoNED) topobathymetric model
  of New Jersey and Delaware (2015), which merges USGS 3DEP lidar with USACE and NOAA soundings of
  the Delaware. NAVD88, averaged to 20 ft and kept within 1,500 ft of the rivers. Public domain
  (U.S. Government work).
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

- CoNED has no soundings in the Schuylkill (its water surface is flattened at 0 ft NAVD88 from the
  mouth to Manayunk), so its bed is assumed: 1 ft deeper per 3 ft from the bank, down to 16 ft
  below the Fairmount Dam and 6 ft above it.
- The Fairmount Dam's pool starts at 12 ft NAVD88, an assumed normal pool from the 01474500
  gauge's datum (5.74 ft) and its usual stage, and settles near 11 ft. The dam is a gap in the mesh: the Schuylkill's flow
  leaves the pool on one side of it and enters the tidal river on the other.
- The Delaware's flows at both ends come from the Penn's Landing discharge by continuity: at
  Torresdale, that discharge plus the river area north of the gauge times the tide's rise; at
  Tinicum, that discharge and the Schuylkill's, less the river area to the south (and in the tidal
  Schuylkill) times the tide's rise. One tide record serves the whole reach, so the tide's lag
  up the river is not modelled.
- Each flow is shared across its opening by depth^(5/3). All open boundaries are flow boundaries;
  the levels follow the tide through continuity.
- Channels narrower than about 120 ft (pier slips, small creeks, the Manayunk Canal) are left out.
