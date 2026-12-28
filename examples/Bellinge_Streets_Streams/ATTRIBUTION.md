# Bellinge streets and streams example: data sources

A demonstration 1D-2D model of Bellinge, a suburb of Odense, Denmark, with its streets and
streams meshed as rows of quadrilaterals and the whole sewer network below. It is **not** VCS
Denmark's model, it is **not calibrated**, and it is not for design.

## Sources

- **Sewers, subcatchments and pumps**: *The Bellinge data set: open data and models for
  community-wide urban drainage systems research*, Agnethe Nedergaard Pedersen et al. (2021).
  Article: https://doi.org/10.5194/essd-13-4779-2021. Data: https://doi.org/10.11583/DTU.c.5029124.
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Physical infrastructure data belong to
  VCS Denmark.
- **Street edges, stream edges and buildings**: contains data from Styrelsen for Dataforsyning og
  Effektivisering, "GeoDanmark", January 2020, as packaged in the Bellinge data set.
  © GeoDanmark, CC BY 4.0
  ([terms](https://www.geodanmark.dk/home/vejledninger/vilkaar-for-data-anvendelse/)).
- **Terrain**: contains data from Styrelsen for Dataforsyning og Effektivisering, "DHM/Nedbør"
  (0.4 m lidar terrain adjusted for water flow), January 2020, as packaged in the Bellinge data set.
  Free to reuse with this credit
  ([terms, in Danish](https://cdn1.gopublic.dk/klimadatastyrelsen/Media/638052180760639799/Vilk%C3%A5r%20for%20brug%20af%20frie%20geografiske%20data,%20opdateret%20november%202022.pdf)).
- **Storm depths**: 10-minute design intensities for the Aarhus region from Danish design practice
  (Spildevandskomiteen, Skrift 30). The Copenhagen storm uses the peaks in the Danish Emergency
  Management Agency's *National Risk Profile* (2013): 135.4 mm in total at the Botanical Garden, and
  31 mm in 10 minutes and 63 mm in 30 minutes near Ishøj Heating Plant.

None of these organizations made, checked or endorse this model. The data set's rain gauge
records have a non-commercial license and are not used here.

## How it was made

- **Streets**: 20 miles, read from the surveyed pavement edges, two cells across with the crown
  between them, made with the app's Roads option. Where streets meet, the bigger street's quads run
  straight through and the side street's quads run into them.
- **Streams**: the Odense River, four cells across, and the Lettebæk, two cells across, as river
  channels. The stream's quads run into the river's where they meet. The high spots that bridges
  and culvert fills leave in the terrain were cut out of both beds, so water runs under the roads.
- **Mesh**: 46,179 cells over 1.3 square miles: 29,724 triangles and 16,455 quads. Buildings are
  rough ground (Manning's n 0.3), not holes.
- **Sewers**: the whole published network. 600 manholes and basins trade water with the surface,
  and their rims were set to the ground they are tied to (typically 4 in or less of change). 30 in the
  area stay in 1D only, because the published rim is more than 3 ft off the terrain or no mesh corner is near.
  Three outfalls end in the stream beds.

## The three scenarios

The first two are design storms: the SCS Type II shape from hour 9 to hour 15, scaled so the heaviest 10
minutes match a storm of that return period near Aarhus. The whole-storm depth is not a 10- or
100-year depth.

- **10-year storm**: 0.50 in in the heaviest 10 minutes, 1.8 in in six hours.
- **100-year cloudburst**: 0.82 in in the heaviest 10 minutes, 2.9 in in six hours.
- **Copenhagen cloudburst of 2011** (the online example opens on this one): what if the storm of
  2 July 2011 had hit Bellinge. 5.3 in in two hours, 1.2 in of it in the heaviest 10 minutes. Its
  shape is made up to match the recorded peaks, which come from two different gauges, so it is
  not a record of the rain at any one place.

## Assumed, not real

- Curbs 0.4 ft high and a 2% crown everywhere.
- The river flows at 177 cfs and the Lettebæk at 1.8 cfs, steady through the storm. The lidar does
  not see under water, so the river bed is set 3.3 ft and the stream bed 0.7 ft below the lidar surface.
  The Lettebæk is 26 ft wide everywhere.
- Manning's n: pavement 0.016, river 0.035, stream 0.04, other ground 0.05.
- Rain goes to the subcatchments and from there to the sewers. None falls on the 2D surface, so
  streets get only the water that the sewers can't hold.
- Unpaved ground in the subcatchments soaks up all its rain, in every storm. In a storm like
  Copenhagen's, lawns and fields would shed water too, so the real flooding would be worse.
- Culverts and bridges are open cuts, with no limit on what they pass.

## What the runs show

In the 10-year storm the streets stay close to dry: 2.5% of the pavement gets more than 1 in of
water. In the 100-year cloudburst 10% does, and the deepest spot is 1.4 ft, at the west side of town. In the
Copenhagen storm 19% does, the deepest street is under 2.4 ft, and 5.8 acres outside the streams get
more than 6 in. The river mostly stays in its banks, because its flow from upstream is held steady.

Water balance errors are 1.2% (10-year), 0.8% (100-year) and 0.3% (Copenhagen) in the sewers and 0.000% on the
surface. One small basin of the published network, G72R84B, loses nearly all the water it takes
in, about 6,000 to 7,000 cubic feet in each run, so don't use its results. Outside the meshed area, and at
the 30 manholes left in 1D, water that rises out of the sewers is lost from the model:
about 76,000 cubic feet in the 10-year storm, 202,000 in the 100-year cloudburst and 667,000 in the
Copenhagen storm.

Run and package again with `python scripts/build_bellinge_streets_example.py`.
