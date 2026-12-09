# Downtown Exton 2D flooding example: data sources

A demonstration 1D-2D model of Valley Creek through downtown Exton, Pennsylvania, around the
crossroads of Lincoln Highway (Business US 30) and Pottstown Pike (PA 100). It is **not** West
Whiteland Township's model.

The 1D network, subcatchments and storms are the Downtown Exton stormwater example
(`examples/Exton_Stormwater`); see its `ATTRIBUTION.md` for those sources and what is assumed
there. This example adds:

- **Terrain**: USGS 3D Elevation Program (3DEP) 1 m lidar DEM, project `PA_17County_D24`
  (2024), from the USGS staged-products bucket, averaged to 5 ft
  (`site-data/usgs_3dep_lidar_5ft.tif`). Each mesh vertex takes the ground height under it.
- **Surface roughness**: Manning's n from NLCD 2021 fractional impervious surface (MRLC), from
  0.016 on pavement to 0.06 on open ground.
- **Storm**: NOAA Atlas 14, Volume 2, 100-year 1-hour depth (2.83 in) at 40.0282 N 75.6282 W,
  as an alternating-block cloudburst from 11:30 to 12:30, run to 14:30 (the flooding peaks
  around 13:45).
- **Mesh**: made with HydroCouple MeshKit (Saturday-SWMM's mesher): about 11,000 triangles, about
  30 ft along the creeks and at each storm-sewer structure, up to 120 ft on open ground, and
  finer where the lidar bends.

## Assumed, not real

Everything assumed in the 1D example, and also: the mesh area (hand-drawn on the valley floor),
the mesh sizes, bank heights taken from where each lidar cross-section first
rises 2.5 ft above its bed, the coupling of every junction on the mesh to its own (or the nearest) vertex
and its exchange area, normal-depth outflow on every outer edge of the mesh, and no rain or
infiltration on the mesh itself (rain falls on the subcatchments). Buildings are not cut out of
the mesh. The lidar is bare earth, so bridges and culverts appear as solid road embankments on
the surface; water passes under them only in the 1D network.

The **Wider creek** scenario is assumed too: every creek channel on the mesh (Valley Creek,
Lionville Run and short tributary reaches) widened 2.5 times at bank-full, with the same depth,
slope and roughness. It shows what a benched channel or floodplain restoration could do; it is
not a design.

Rebuild with `python scripts/build_exton_2d_example.py` (`--fetch` downloads the lidar again).
