# Piney Point release in Tampa Bay example — attribution

A demonstration model of Tampa Bay and the Gulf shelf off it, built by
`scripts/build_tampa_bay_piney_point_example.py` from public data. It follows the wastewater
released from the Piney Point phosphate stacks at Port Manatee from 30 March to 9 April 2021 on the
real tides. It is a demo at the scale of the whole bay, not a water-quality study: see the
simplifications below.

## Sources

- **Topobathy**: NOAA National Centers for Environmental Information (NCEI), Continuously Updated
  Digital Elevation Model (CUDEM), 1/9 arc-second and 1/3 arc-second topobathy tiles for Florida,
  NAVD88, from NOAA's open data on AWS (`noaa-nos-coastal-lidar-pds`). Public domain (U.S. Government
  work). https://www.ncei.noaa.gov/products/coastal-elevation-models
- **Tides**: NOAA CO-OPS verified 6-minute water levels, NAVD88: station 8726724 Clearwater Beach
  (the model's Gulf boundary), and 8726384 Port Manatee, 8726520 St. Petersburg, 8726607 Old Port
  Tampa and 8726674 East Bay (kept to check the model against). Public domain.
  https://tidesandcurrents.noaa.gov/
- **The release**: the total, about 814 million litres (28.7 million ft³), and the first pumping rate,
  about 11,000 gallons a minute (25 cfs), as reported by the Florida Department of Environmental
  Protection and in the press in April 2021.
- **The look**: the University of South Florida College of Marine Science's Tampa Bay Coastal Ocean
  Model (TBCOM) tracer animations of the release, April 2021, which inspired the log-scale map. None
  of USF's data or images are used here.

## Assumptions and simplifications

- The release rate over time is assumed: 25 cfs from noon on 30 March, 41 cfs from 2 April to the end
  of 8 April, about 30.3 million ft³ in all (about 5 % more than the reported 28.7 million ft³). It enters through the shore of the Port Manatee basin.
- The pollutant enters at 1 mg/L, so its concentration is the share of the water that came from
  Piney Point. It doesn't decay or settle; nutrients, algae and the 2021 red tide are not modelled.
- No wind, rivers, rain, density or temperature. One tide record (Clearwater Beach) drives the whole
  Gulf edge, about 30 km offshore.
- Cells are about 500 ft at Port Manatee, 1,200 ft in the bay and up to 5,000 ft offshore; channels
  narrower than about 600 ft and islands smaller than 0.5 km² are left out.
