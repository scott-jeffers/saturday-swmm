# Graettinger, Iowa 1D-2D example: data sources

A demonstration 1D-2D OpenSWMM model of Graettinger, Palo Alto County, Iowa, built live on
16 December 2026 for a stormwater master plan demo (see https://scott-jeffers.github.io/stormwater-demo/).
Built by `scripts/build_graettinger_2d_example.py`. It is **not** the City of Graettinger's model.

- **Terrain**: USGS 3D Elevation Program (3DEP), The National Map 3DEPElevation image service,
  10 ft in EPSG:3417 (NAD83 / Iowa North, US ft), NAVD88 (`site-data/dem_raw.tif`, metres). Public domain.
- **Streets, buildings, rail, streams**: OpenStreetMap (`site-data/osm.json`), (c) OpenStreetMap contributors, ODbL.
- **Rain**: NOAA Atlas 14, Volume 8, Version 2, 100-year 6-hour depth, 6.05 in at 43.2372 N 94.7508 W,
  as a centre-peaked 5-minute hyetograph, falling on the 2D mesh (rain on grid).
- **Mesh**: regular 50 ft triangle grid, about 86,500 triangles over a 2-mile square around town.
  Manning's n 0.016 on streets, 0.035 elsewhere, 0.30 inside building footprints.

## Assumed, not real

The whole storm sewer network: a pipe under every town street, draining along the streets
(shortest path) to one outfall at the nearest OpenStreetMap stream to the lowest street corner,
sized from 15 in to 60 in by how much of town drains through it, 6 ft deep where the ground
allows and at least 0.2% slope. Every junction exchanges water with the mesh vertex above it.
No infiltration on the mesh (frozen or saturated spring ground, the worst case), normal-depth
outflow on every mesh edge, free outfall. Screening only: not calibrated, not engineering work.
