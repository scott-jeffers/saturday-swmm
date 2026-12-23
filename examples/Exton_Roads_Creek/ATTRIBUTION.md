# Exton streets and creeks example: data sources

A demonstration 1D-2D model of downtown Exton, Pennsylvania, with the streets and both creeks
meshed as rows of quadrilaterals. It is **not** West Whiteland Township's model, and it is not
for design.

It starts from the Downtown Exton 2D flood example (`examples/Exton_2D`), which starts from the
Downtown Exton stormwater example (`examples/Exton_Stormwater`). See their `ATTRIBUTION.md`
files for the storm sewers, subcatchments, soils, land cover and lidar. This example adds:

- **Streets**: 4.4 miles, each a strip of quads from curb to curb (four cells across where the
  pavement is wider than 46 ft, otherwise two; two everywhere in the quad corners scenario), made with the app's Roads option. The pavement
  edges are read from West Whiteland Township's impervious surface mapping, and the street
  lines from Chester County's road centerlines (PASDA). The township's files are not included
  here.
- **Creeks**: Valley Creek and Lionville Run as river channels, four cells across, along the low
  line of the lidar (the 1D model's creek lines are up to 30 ft off it).
- **Storm**: NOAA Atlas 14, Volume 2, 10-year 24-hour depth (4.76 in), in the shape of the
  100-year 24-hour storm of the other Exton examples. The runs stop at 18:00.

## The four scenarios

- **Rain to the sewers**: rain falls on the subcatchments and goes straight to the storm sewers.
  The streets only get water that comes up out of the sewers or over the creek banks. Where
  streets meet there is a gap of ordinary mesh with no curb.
- **Rain on the streets, open corners**: the same mesh. The pavement is 331 small subcatchments,
  each about 75 ft of street, whose runoff lands on the crown and runs along the gutters. Their
  area is taken out of the subcatchments they lie in, so it isn't counted twice. About 4 acres
  of street lie outside every subcatchment; rain there is new to this scenario and the ones below.
- **Rain on the streets, curbed corners**: the same rain on a new street mesh. The streets run
  on to where they meet, the curbs curve around 18 corners, and the pavement inside is meshed
  with triangles of about 10 ft.
- **Rain on the streets, quad corners** (the online example opens on this one): the same rain on
  the newest street mesh. The bigger street's quads run straight through a corner and the side
  street's quads run into them; a few corners still use triangles. Cells along a street are
  longer on hills and the triangles beside it grow faster, so the mesh has 27,563 cells against
  42,883 with curbed corners.

## Assumed, not real

Everything assumed in the two examples this starts from, and also: 6 in curbs, a 2% crown and a
25 ft corner radius (less where there is no room, and none where quads meet) everywhere; creek channels 32 ft wide with a
bed 1 ft below the lidar water surface and Manning's n 0.035; and storm sewers that take street
water at the model's own junctions, not at mapped inlets. The short pipes named `ST_..._LK` and
`..._RUNOFF_LK` are not real: they carry a subcatchment's runoff to the surface. Lincoln Highway
and Pottstown Pike cross Valley Creek on bridges, so the creek runs open under them; Valley Road
and Lincoln Highway over Lionville Run are culverts. Very wide intersections with turn lanes,
such as Lincoln Highway and Pottstown Pike, are still ordinary mesh.

Run and package again with `python scripts/build_exton_roads_example.py`.

## What the runs show

Peak flow leaving the area is about 1,775 cfs in the first three. Water on the pavement peaks at 0.2 in
for the typical cell and about 1 in for the wettest tenth. Within 60 ft of the 18 corners, the
ground off the pavement that gets more than 0.25 in deep drops from 51,000 to 41,000 sq ft with
the curbed corners.

The quad corners run gives nearly the same flood as the curbed corners with 36% fewer cells: 50.3
against 49.7 acres get more than 6 in deep, creeks included, and the water that leaves over the edge of the area
differs by 0.1%. In made-up test corners its coarser cells send somewhat more water down the side
street than a very fine mesh does, most where the main street is steep.
