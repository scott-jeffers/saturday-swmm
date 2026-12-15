# Piney Point release in Tampa Bay, model 2 (wind) — attribution

Model 2 of the Piney Point release, built by `scripts/build_tampa_bay_piney_point_wind_example.py`
on top of model 1 (`examples/Tampa_Bay_Piney_Point`, see its ATTRIBUTION.md for the topobathy, tide
and release sources). It is a demo at the scale of the whole bay, not a water-quality study.

**It needs an OpenSWMM build with the 2D wind-stress patch** (`[2D_OPTIONS] WIND_STRESS`), which is
not in the released engine yet; set `OPENSWMM_CLI` to that build's command-line program.

## Added sources

- **Wind**: NOAA CO-OPS hourly wind at 8726520 St. Petersburg, 8726607 Old Port Tampa and 8726724
  Clearwater Beach (public domain, https://tidesandcurrents.noaa.gov/), and ASOS reports at PIE, TPA
  and SRQ from the Iowa Environmental Mesonet (https://mesonet.agron.iastate.edu/). The model uses
  one hourly wind for the whole area, the vector mean of the six stations.
- **Rivers**: USGS daily mean discharge (public domain, https://waterservices.usgs.gov/) at 02301500
  Alafia River at Lithia, 02300500 Little Manatee River near Wimauma, 02299950 Manatee River near
  Myakka Head and 02304500 Hillsborough River near Tampa (0 cfs in April 2021, dam closed).

## Changes from model 1, and their assumptions

- The area runs north to about Tarpon Springs; the bay mouth (Egmont Key to the Skyway) is meshed at
  600 ft.
- Mixing (DISPERSION) is 20 m²/s (about 200 ft²/s), picked from published values for an estuary this
  size, not tuned.
- The release is 25 cfs from noon on 30 March, then 38.5 cfs from 2 April to the end of 8 April,
  about 28.7 million ft³ (the reported total).
- Each river enters through up to four shore edges near its mouth. The Little Manatee's channel is
  not in the mesh, so it enters about 2 miles from its real mouth.
- Wind stress uses Wu (1982) drag, capped at 2.5e-3, faded out in water shallower than 0.1 m.
- Still 2D and depth-averaged: no layering, no Gulf currents beyond the tide, no Coriolis.
