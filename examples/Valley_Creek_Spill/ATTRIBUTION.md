# Valley Creek tanker spill example: what it is and where it comes from

A **made-up** accident on the Valley Creek 1D-2D demonstration model, to show spill tracking. It
is not a real incident, an emergency plan or a regulatory study.

At 11:45 on the model's storm day, a quarter of an hour into a 100-year 1-hour cloudburst and
just as the flood reaches downtown Exton, a tanker overturns on Lincoln Highway (US 30) where it crosses Valley Creek in downtown Exton, and its load
pours into the creek just below the road. Saturday-SWMM's spill tracker follows 1,000 particles of
it across the 2D surface and through the 1D road culverts and storm structures until 17:00.

## The model

The model is the Valley Creek example (`examples/Valley_Creek`, see its ATTRIBUTION.md for every
data source: USGS 3DEP lidar, Chester County storm sewers and road centrelines, USGS NHD streams,
NLCD 2021 imperviousness, NRCS SSURGO soils, NOAA Atlas 14 rainfall, and the MeshKit mesh of about
130,000 cells). Only three things differ:

- The run goes on to 17:00 instead of 14:30, so the spill has time to travel.
- `REPORT_2D_VARIABLES DEFAULT COUPLING`: the run saves the flow between each mesh cell and the
  pipes, which spill tracking needs to follow particles between the surface and the 1D network.
- The run writes `.Valley_Creek_Spill.2d-coupling.json` (which node each mesh vertex is tied to),
  as a run in the app does.

Pipe sizes and depths are **estimated**, and the culvert sizes are assumed (see the Valley Creek
example). Where the spill goes depends on them.

## The spill

- **Release**: 1,000 particles at the deepest creek cell just below the Lincoln Highway culvert
  (2,563,011.7 ft E, 260,197.5 ft N, EPSG:2272) at 11:45, all at once, with Elder dispersion.
- **Tracking**: Caleb Buahin's particle method from the OpenSWMM GUI (RT0 velocities from the
  saved cell-edge flows, with a random walk for dispersion) on the surface, and Saturday-SWMM's own
  pipe walker in the 1D network.
- **Culverts**: OpenSWMM's saved coupling flows leave out the exchange at nodes tied to a single
  mesh vertex, which on this model is every culvert's inlet and outlet. The tracker takes those
  flows from the 1D results instead: a culvert inlet drains the cells around its vertex at the
  node's inflow from outside the pipes, and a culvert outlet (an outfall onto the mesh) puts its
  whole inflow back onto the cells around its vertex.

## Why particles and not a dye

OpenSWMM 6.0.0a4 can carry a pollutant on the 2D mesh (the Piney Point example does), and a
pollutant in the pipes does reach the mesh at an outfall. Water that drains from the mesh into a
culvert inlet takes none of it with it, though, so a dye released on the creek stops at the first
culvert. Particles pass through.

## Rebuild

`python scripts/build_valley_creek_spill_example.py` writes this folder from `examples/Valley_Creek`,
runs it (about 30 minutes on 4 cores), tracks the spill and packages both for the web viewer.
