# Valley Creek 1D-2D example: data sources and checks

A demonstration 1D-2D model of the whole Valley Creek watershed (20.6 square miles), from its
headwaters around Lionville, Exton and East Whiteland down to its mouth on the East Branch Brandywine at
Downingtown, Pennsylvania. Every storm sewer the county publishes, every creek and swale, every
road culvert and detention basin runs in 1D, coupled to a MeshKit 2D surface of the whole
watershed, in a 100-year 1-hour cloudburst. It is built from public GIS data for demonstration,
and it is **not** any township's model or a regulatory floodplain study. **Pipe sizes and depths
are estimated**: they are not public (see "Assumed, not real" below).

## Data

- **Watershed outline**: USGS StreamStats (SS-Delineate, hydro-enforced) at Valley Creek just
  above its mouth (39.9690 N 75.6665 W): 20.6 sq mi.
- **Storm sewers**: the MS4 inventory published by Chester County (`countyStormInfrastructure`:
  inlets, manholes, gravity mains, discharge points and detention basins): 2,406 inlets,
  132 manholes, 441 outfalls, 2,471 pipes and 97 basins in the watershed, of which 463 systems
  (2,460 pipes) drain to Valley Creek and are kept. Structure locations, pipe routes, IDs,
  outfall pipe diameters and materials, and the basin footprints are real. The county inventory
  holds West Whiteland's sewers; the other municipalities in the watershed (Lionville and East
  Whiteland among them) have no published pipes, so they drain through their creeks, lidar-traced swales
  and road culverts only.
- **Terrain**: USGS 3D Elevation Program (3DEP) lidar from the 3DEP ImageServer, 5 ft for ground
  and mesh heights and 10 ft for flow directions (priority flood and D8, with the NHD streams
  burned in). An active quarry near Downingtown shows in the bare-earth lidar about 60 ft below
  sea level; that pit (about 0.6 sq mi of cells) is filled to its spill level so the creek
  profile does not drop into it.
- **Streams**: USGS National Hydrography Dataset (high resolution): Valley Creek and its
  tributaries, plus 93 unmapped swales (29 mi) traced on the lidar wherever 35 acres or more
  drain. Creek cross-sections (1,083) are cut from the lidar.
- **Road crossings and street breaklines**: Chester County road centrelines (the county's
  `Road_Centerlines` feature service): a culvert and a road-overtopping weir at each of the 232
  creek and swale crossings, and highway, primary and secondary roads as mesh breaklines.
- **Imperviousness**: NLCD 2021 fractional impervious surface (MRLC), applied with the app's Site
  data tools; it also sets the 2D surface's Manning's n (0.016 on pavement to 0.06 on open
  ground).
- **Soils**: USDA NRCS SSURGO hydrologic soil groups (Soil Data Access), applied as Green-Ampt
  parameters. Urban land and Udorthents (no group) are taken as group C.
- **Rainfall**: NOAA Atlas 14, Volume 2, 100-year 1-hour depth (2.83 in) at Exton as an
  alternating-block cloudburst from 11:30 to 12:30. The run is clipped to the hours around the
  flood, 11:00 to 16:30: the flooded area peaks around 13:45 to 14:00. The slower creek wave is still
  arriving at Downingtown when the run ends.
- **Mesh**: HydroCouple MeshKit (Saturday-SWMM's mesher): about 106,000 triangles over the whole
  watershed, 60 ft along the creeks, swales and main roads with a vertex at every storm-sewer
  structure on the mesh, up to 200 ft on open ground, and finer where the lidar bends.

## Assumed, not real

- **Pipe sizes and depths (estimated)**: pipe sizes other than outfall pipes come from the
  rational method with the Atlas 14 10-year intensity, never larger than the recorded outfall
  pipe; all inverts come from 2 ft of cover and 0.5–10 % slope on the lidar ground, with drop
  manholes on steep ground. Pipe connectivity where the inventory leaves gaps is assumed too.
- Culvert sizes, the basins' outlet orifices and spillways, the outlet channels from outfalls to
  the creek, and creek baseflow.
- Two lidar-traced tributaries (T72 and T113) end in hollows that do not reach the creek; each
  ends in a short open channel to a free outfall.
- The coupling of every junction on the mesh to its own (or the nearest) vertex and its exchange
  area, and normal-depth outflow on every outer edge of the mesh. Rain falls on the
  subcatchments, not on the mesh. Buildings are not cut out of the mesh. The lidar is bare
  earth, so bridges and culverts appear as solid road embankments on the surface; water passes
  under them only in the 1D network.

Rebuild with `python scripts/build_valley_creek_example.py --no-run` (the 1D network) and then
`python scripts/build_valley_creek_2d.py` (the mesh and the 1D-2D run).
