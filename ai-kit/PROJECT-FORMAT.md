# The project .zip Saturday-SWMM opens

```
my-model/
  my-model.inp                 the model (for the layers stage: options only, no elements)
  saturday-swmm-project.json   {"format": 1, "crs": "EPSG:2272"}
  ai-build.json                what was found, estimated or missing (below)
  storm-10yr-24hr.dat          rain files, next to the .inp
  gis/layers.json              the background layers
  gis/preview/pipes.geojson    each vector layer, in longitude/latitude (EPSG:4326)
  gis/source/terrain.tif       terrain as a GeoTIFF with its coordinate system inside
```

Zip the folder itself. Keep the .zip under about 200 MB: clip terrain to the study area.

## The empty model for the layers stage

```
[TITLE]
Mill Creek (layers for review)

[OPTIONS]
FLOW_UNITS           CFS
INFILTRATION         HORTON
FLOW_ROUTING         DYNWAVE
START_DATE           01/01/2024
START_TIME           00:00:00
END_DATE             01/02/2024
END_TIME             00:00:00
REPORT_STEP          00:05:00
WET_STEP             00:01:00
DRY_STEP             00:05:00
ROUTING_STEP         0:00:10
```

## gis/layers.json

```json
{"layers": [
  {"id": "terrain", "name": "Terrain (USGS 3DEP 1 m)", "type": "dem", "source_rel": "source/terrain.tif"},
  {"id": "pipes", "name": "Storm pipes (city GIS)", "type": "vector", "preview_rel": "preview/pipes.geojson",
   "style": {"color": "#3a86ff"}}
]}
```

- Paths are relative to `gis/`. `id` is unique: letters, numbers, `-` and `_`.
- Vector layers are GeoJSON FeatureCollections in longitude/latitude, whatever the model's coordinate system.
- Put useful fields on each feature, such as `diameter_in`, `invert_ft`, `source`, `estimated` (true or
  false). Clicking a feature shows them.
- Terrain is a single-band GeoTIFF. Elevations are in the model's length unit. Saturday-SWMM shades it.

## ai-build.json

```json
{
  "format": 1,
  "stage": "layers",
  "name": "Mill Creek",
  "layers": [
    {"id": "pipes", "label": "Pipes and inlets", "status": "found", "gis_layer": "pipes",
     "count": 412, "estimated": 38, "source": "City of Example open data, Storm Mains, downloaded 2026-12-22",
     "url": "https://example.gov/gis", "note": "38 pipes had no inverts: 4 ft of cover assumed."}
  ],
  "questions": [{"id": "q1", "text": "Is the 48 in pipe under Main St still in service?"}],
  "assumptions": ["Curbs are 6 in high everywhere."],
  "notes": ""
}
```

| Field | Meaning |
|---|---|
| `stage` | `layers` (nothing to run yet) or `model` |
| `status` | `found` (real data), `estimated` (mostly assumed), `missing` (couldn't get it), `skipped` (not asked for) |
| `count`, `estimated` | How many features there are, and how many have at least one estimated value |
| `gis_layer` | The `id` in `gis/layers.json`, if it is on the map |
| `source`, `url` | Where it came from. Required when the status is `found` |

Layer ids: `terrain`, `boundary`, `pipes`, `culverts`, `channels`, `roads`, `buildings`, `landcover`,
`soils`, `basins`, `levels`.

Saturday-SWMM shows this beside the map. The person marks each layer as right or needing a fix, answers
the questions, and copies the review back to you.
