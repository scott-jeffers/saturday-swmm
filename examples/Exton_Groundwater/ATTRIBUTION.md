# Valley Creek groundwater example: data sources

A demonstration of OpenSWMM 6's groundwater under the 2D mesh (`[2D_AQUIFER]`, the two-zone
aquifer of the hydrology reference, chapter 9) on the valley floor of Valley Creek through
downtown Exton, Pennsylvania. It is **not** a calibrated groundwater model, and not West
Whiteland Township's model.

The 1D network, the remaining subcatchments and the storm are the Downtown Exton stormwater
example (`examples/Exton_Stormwater`); the terrain, mesh area and roughness are the Downtown
Exton 2D example (`examples/Exton_2D`). See their `ATTRIBUTION.md` files for those sources.
This example adds:

- **Storm**: NOAA Atlas 14, Volume 2, 2-year 24-hour depth (3.25 in) at Exton, NRCS Type II,
  run for two days so the water table's rise and the creeks' gain after the rain both show.
- **Rain on the mesh**: rain falls on the 2D cells. The 172 subcatchments whose centre lies on
  the mesh are left out so the valley floor isn't rained on twice.
- **Pavement**: cells whose NLCD 2021 impervious share is over half take the `_PAVED` tags.

## Assumed, not real

Everything assumed in the two examples above, and also: a 100 ft mesh, a single sandy loam
alluvium 20 ft thick under the whole valley floor (Ks 2 in/hr, porosity 0.40, residual 0.05,
Russo-Gardner alpha 1.2/ft, deep loss 0.005 in/hr), pavement passing 0.05 in/hr, the starting
water table 1.5 ft down where the ground is within 3 ft of the nearest creek, 4 ft down within
8 ft, and 8 ft down above that, and a 1 ft creek bed passing 2 in/hr at every creek node on the
mesh. The aquifer's outer edges are no-flow. None of these come from wells or borings.

The "Classic infiltration" scenario switches the aquifer off (`[2D_OPTIONS] GROUNDWATER NO`):
the same cells then infiltrate by Green-Ampt with the same conductivities and the water is lost.

Rebuild with `python scripts/build_exton_groundwater_example.py` after
`python scripts/build_exton_2d_example.py` has cached the lidar.
