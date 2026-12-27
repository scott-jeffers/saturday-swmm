/**
 * The examples of Saturday-SWMM Online: their files under public/examples, and how
 * each one opens (runs named and ready to compare, scenarios, storms, GIS layers).
 * Used by the start page and by share links.
 */
import type { QueryClient } from '@tanstack/react-query'
import type { GisLayerStyle, GisWebSource } from '../api/client'
import { setCompareTarget } from '../lib/compare'
import { fingerprint } from '../lib/fingerprint'
import { setModelSource, setPendingMapShare, type ShareMapState } from '../lib/shareLink'
import { loadExampleScenarios } from './exampleScenarios'
import { addGisVectorLayer, addGisWebLayer, baseInpText, getProject, setLidReports, setProjectFiles, setResultTwoD, updateResult } from './store'

export const EXAMPLES = {
  // The No LID run first: each result set goes in front, and With LID (this .inp) should end up current.
  lid: ['lid-sample/lid-sample.inp', 'lid-sample/lid-sample-nolid.rpt', 'lid-sample/lid-sample-nolid.out', 'lid-sample/lid-sample.rpt', 'lid-sample/lid-sample.out'],
  '1d': ['bellinge.inp', 'bellinge.rpt', 'bellinge.out'],
  '2d': ['bellinge-2d/bellinge-2d.inp', 'bellinge-2d/bellinge-2d.rpt', 'bellinge-2d/bellinge-2d.out', 'bellinge-2d/bellinge-2d.ss2d.gz'],
  drexel: ['drexel/drexel.inp', 'drexel/drexel-nolid.rpt', 'drexel/drexel-nolid.out', 'drexel/drexel.rpt', 'drexel/drexel.out'],
  phl: ['philly-sanitary/philly-sanitary.inp', 'philly-sanitary/philly-sanitary-rehab.rpt', 'philly-sanitary/philly-sanitary-rehab.out', 'philly-sanitary/philly-sanitary.rpt', 'philly-sanitary/philly-sanitary.out'],
  ext: ['exton/exton.inp', 'exton/exton-culverts.rpt', 'exton/exton-culverts.out', 'exton/exton.rpt', 'exton/exton.out'],
  ext2d: ['exton-2d/exton-2d.inp', 'exton-2d/exton-2d-wider.rpt', 'exton-2d/exton-2d-wider.out', 'exton-2d/exton-2d.rpt', 'exton-2d/exton-2d.out', 'exton-2d/exton-2d.ss2d.gz'],
  // Three runs, each on its own 2D mesh; rain to the sewers (the .inp itself) last, so it opens current.
  exr: [
    'exton-roads/exton-roads.inp',
    'exton-roads/exton-roads-street-rain.rpt',
    'exton-roads/exton-roads-street-rain.out',
    'exton-roads/exton-roads-curbed-corners.rpt',
    'exton-roads/exton-roads-curbed-corners.out',
    'exton-roads/exton-roads-quad-corners.rpt',
    'exton-roads/exton-roads-quad-corners.out',
    'exton-roads/exton-roads.rpt',
    'exton-roads/exton-roads.out',
    'exton-roads/exton-roads.ss2d.gz',
  ],
  // Three storms, each with its own 2D surface; the 10-year storm (the .inp itself) last, so it opens current.
  bss: [
    'bellinge-streets/bellinge-streets.inp',
    'bellinge-streets/bellinge-streets-cloudburst.rpt',
    'bellinge-streets/bellinge-streets-cloudburst.out',
    'bellinge-streets/bellinge-streets-copenhagen-2011.rpt',
    'bellinge-streets/bellinge-streets-copenhagen-2011.out',
    'bellinge-streets/bellinge-streets.rpt',
    'bellinge-streets/bellinge-streets.out',
    'bellinge-streets/bellinge-streets.ss2d.gz',
  ],
  gr: ['green-roof/green-roof.inp', 'green-roof/green-roof-richards.rpt', 'green-roof/green-roof-richards.out', 'green-roof/green-roof.rpt', 'green-roof/green-roof.out'],
  gw: ['exton-groundwater/exton-groundwater.inp', 'exton-groundwater/exton-groundwater.rpt', 'exton-groundwater/exton-groundwater.out', 'exton-groundwater/exton-groundwater.ss2d.gz'],
  // Six runs, each with its own 2D surface; the king tide (the .inp itself) last, so it opens current.
  nfk: [
    'norfolk-coastal/norfolk-coastal.inp',
    'norfolk-coastal/norfolk-coastal-gate.rpt',
    'norfolk-coastal/norfolk-coastal-gate.out',
    'norfolk-coastal/norfolk-coastal-ophelia.rpt',
    'norfolk-coastal/norfolk-coastal-ophelia.out',
    'norfolk-coastal/norfolk-coastal-2100.rpt',
    'norfolk-coastal/norfolk-coastal-2100.out',
    'norfolk-coastal/norfolk-coastal-2050.rpt',
    'norfolk-coastal/norfolk-coastal-2050.out',
    'norfolk-coastal/norfolk-coastal-valves.rpt',
    'norfolk-coastal/norfolk-coastal-valves.out',
    'norfolk-coastal/norfolk-coastal.rpt',
    'norfolk-coastal/norfolk-coastal.out',
    'norfolk-coastal/norfolk-coastal.ss2d.gz',
  ],
  // Five runs, each with its own 2D surface; the 100-year storm (the .inp itself) last, so it opens current.
  grt: [
    'graettinger-2d/graettinger-2d.inp',
    'graettinger-2d/graettinger-2d-2-year.rpt',
    'graettinger-2d/graettinger-2d-2-year.out',
    'graettinger-2d/graettinger-2d-10-year.rpt',
    'graettinger-2d/graettinger-2d-10-year.out',
    'graettinger-2d/graettinger-2d-500-year.rpt',
    'graettinger-2d/graettinger-2d-500-year.out',
    'graettinger-2d/graettinger-2d-bigger-pipes.rpt',
    'graettinger-2d/graettinger-2d-bigger-pipes.out',
    'graettinger-2d/graettinger-2d.rpt',
    'graettinger-2d/graettinger-2d.out',
    'graettinger-2d/graettinger-2d.ss2d.gz',
  ],
  // Nine runs, three kinds of roof under three storms; the existing roofs' 10-year storm (the .inp itself) last, so it opens current.
  nlr: [
    'northern-liberties-roofs/northern-liberties-roofs.inp',
    'northern-liberties-roofs/northern-liberties-roofs-100yr.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-100yr.out',
    'northern-liberties-roofs/northern-liberties-roofs-2yr.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-2yr.out',
    'northern-liberties-roofs/northern-liberties-roofs-green-100yr.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-green-100yr.out',
    'northern-liberties-roofs/northern-liberties-roofs-green-2yr.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-green-2yr.out',
    'northern-liberties-roofs/northern-liberties-roofs-green.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-green.out',
    'northern-liberties-roofs/northern-liberties-roofs-blue-green-100yr.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-blue-green-100yr.out',
    'northern-liberties-roofs/northern-liberties-roofs-blue-green-2yr.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-blue-green-2yr.out',
    'northern-liberties-roofs/northern-liberties-roofs-blue-green.rpt',
    'northern-liberties-roofs/northern-liberties-roofs-blue-green.out',
    'northern-liberties-roofs/northern-liberties-roofs.rpt',
    'northern-liberties-roofs/northern-liberties-roofs.out',
    'northern-liberties-roofs/northern-liberties-roofs.ss2d.gz',
  ],
  // One run, no sewers: the two tidal rivers' 2D surface only.
  phr: ['philly-rivers/philly-rivers.inp', 'philly-rivers/philly-rivers.rpt', 'philly-rivers/philly-rivers.out', 'philly-rivers/philly-rivers.ss2d.gz'],
  // One run: Hurricane Helene's flood through Asheville, rain on the 2D surface and SWMM hillsides around it.
  ahv: ['asheville-helene/asheville-helene.inp', 'asheville-helene/asheville-helene.rpt', 'asheville-helene/asheville-helene.out', 'asheville-helene/asheville-helene.ss2d.gz'],
  // One run, 2D only: Ida's flood down the East Branch Brandywine, the creek meshed as a river channel of quads.
  bwi: ['brandywine-ida/brandywine-ida.inp', 'brandywine-ida/brandywine-ida.rpt', 'brandywine-ida/brandywine-ida.out', 'brandywine-ida/brandywine-ida.ss2d.gz'],
  // The whole city: every sewer, pump and LID, coupled to a 2D surface of the city and both rivers.
  phc: ['philly-citywide/philly-citywide.inp', 'philly-citywide/philly-citywide.rpt', 'philly-citywide/philly-citywide.out', 'philly-citywide/philly-citywide.ss2d.gz'],
  // The whole of Tampa Bay on the tides of April 2021, the Piney Point release carried on the mesh.
  tpa: ['tampa-bay-piney-point/tampa-bay-piney-point.inp', 'tampa-bay-piney-point/tampa-bay-piney-point.rpt', 'tampa-bay-piney-point/tampa-bay-piney-point.out', 'tampa-bay-piney-point/tampa-bay-piney-point.ss2d.gz'],
  // The whole Valley Creek watershed: every county storm sewer, creek and culvert on a 2D surface.
  vc: ['valley-creek/valley-creek.inp', 'valley-creek/valley-creek.rpt', 'valley-creek/valley-creek.out', 'valley-creek/valley-creek.ss2d.gz'],
  // The same watershed and storm, run longer: a tanker spill at US 202 tracked down the creek to Downingtown.
  vcs: ['valley-creek-spill/valley-creek-spill.inp', 'valley-creek-spill/valley-creek-spill.rpt', 'valley-creek-spill/valley-creek-spill.out', 'valley-creek-spill/valley-creek-spill.ss2d.gz'],
  slid: ['storage-lid/storage-lid.inp', 'storage-lid/storage-lid-pond.rpt', 'storage-lid/storage-lid-pond.out', 'storage-lid/storage-lid-passive.rpt', 'storage-lid/storage-lid-passive.out', 'storage-lid/storage-lid.rpt', 'storage-lid/storage-lid.out'],
  // The 10-year run last, so it opens as the current run (Design checks read it).
  tour: ['tools-tour/tools-tour.inp', 'tools-tour/tools-tour-year.rpt', 'tools-tour/tools-tour-year.out', 'tools-tour/tools-tour-100yr.rpt', 'tools-tour/tools-tour-100yr.out', 'tools-tour/tools-tour-2yr.rpt', 'tools-tour/tools-tour-2yr.out', 'tools-tour/tools-tour.rpt', 'tools-tour/tools-tour.out'],
  bgr: ['blue-green-roof/blue-green-roof.inp', 'blue-green-roof/blue-green-roof.rpt', 'blue-green-roof/blue-green-roof.out', 'blue-green-roof/blue-green-roof.ss2d.gz', 'blue-green-roof/blue-green-roof.lidnodes.json'],
} as const

/**
 * Spills tracked on the desktop and saved with an example, by the run they were tracked on
 * (its .rpt name): <prefix>.spill.json (summary and release) and <prefix>.spill.bin.gz (frames),
 * written by scripts/build_viewer_spill.py. The web viewer plays them; it doesn't track spills itself.
 */
export const SAVED_SPILLS: Record<string, string> = {
  'norfolk-coastal.rpt': 'norfolk-coastal/norfolk-coastal',
  'valley-creek-spill.rpt': 'valley-creek-spill/valley-creek-spill',
  'brandywine-ida.rpt': 'brandywine-ida/brandywine-ida',
}

/** Each example's coordinate system: Bellinge is ETRS89 / UTM 32N, the Pennsylvania ones Pennsylvania South (ft). */
export const EXAMPLE_CRS: Record<keyof typeof EXAMPLES, string> = {
  lid: 'EPSG:2272',
  '1d': 'EPSG:25832',
  '2d': 'EPSG:25832',
  bss: 'EPSG:25832',
  drexel: 'EPSG:2272',
  phl: 'EPSG:2272',
  ext: 'EPSG:2272',
  ext2d: 'EPSG:2272',
  slid: 'EPSG:2272',
  gw: 'EPSG:2272',
  gr: 'EPSG:2272',
  bgr: 'EPSG:2272',
  tour: 'EPSG:2272',
  nfk: 'EPSG:2284',
  grt: 'EPSG:3417',
  exr: 'EPSG:2272',
  nlr: 'EPSG:2272',
  phr: 'EPSG:2272',
  phc: 'EPSG:2272',
  vc: 'EPSG:2272',
  vcs: 'EPSG:2272',
  ahv: 'EPSG:2264',
  bwi: 'EPSG:2272',
  tpa: 'EPSG:2237',
}

/** Background GIS layers some examples open with (GeoJSON in lon/lat, under examples/). */
export type ExampleLayer =
  | { file: string; name: string; visible: boolean; style: GisLayerStyle }
  | { web: GisWebSource; name: string; visible: boolean; opacity?: number }

export const EXAMPLE_GIS: Partial<Record<keyof typeof EXAMPLES, ExampleLayer[]>> = {
  ahv: [
    { file: 'asheville-helene/gis/places.geojson', name: 'Places', visible: true, style: { color: '#111827', point_radius: 4, label_field: 'name' } },
    { file: 'asheville-helene/gis/usgs_gauges.geojson', name: 'USGS stream gauges (peaks on 27 September 2024)', visible: true, style: { color: '#e4572e', point_radius: 5, label_field: 'name' } },
    { web: { kind: 'arcgis', url: 'https://gis.buncombecounty.org/arcgis/rest/services/Images_2024_posthelene/ImageServer' }, name: 'Aerial photo after Helene, 2024 (Buncombe County)', visible: false, opacity: 1 },
    { web: { kind: 'arcgis', url: 'https://gis.buncombecounty.org/arcgis/rest/services/Images_2024/ImageServer' }, name: 'Aerial photo before Helene, 2024 (Buncombe County)', visible: false, opacity: 1 },
    { web: { kind: 'arcgis', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer?layers=show:28' }, name: 'FEMA flood hazard zones (NFHL)', visible: false, opacity: 0.55 },
    { web: { kind: 'arcgis', url: 'https://gis.buncombecounty.org/arcgis/rest/services/opendata_2/MapServer?layers=show:5' }, name: 'Buildings (Buncombe County)', visible: false, opacity: 0.8 },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: false, opacity: 0.5 },
  ],
  nlr: [
    { file: 'northern-liberties-roofs/gis/other_buildings.geojson', name: 'Other buildings', visible: false, style: { color: '#a8adb5', fill_opacity: 0.8, line_width: 0.4 } },
    { file: 'northern-liberties-roofs/gis/large_roofs.geojson', name: 'Roofs over 2,500 ft²', visible: true, style: { color: '#2c9fb8', fill_opacity: 0.9, line_width: 0.8 } },
    { file: 'northern-liberties-roofs/gis/street_names.geojson', name: 'Street names', visible: true, style: { color: '#1f2937', point_radius: 0, label_field: 'name' } },
  ],
  bgr: [
    { file: 'blue-green-roof/gis/roofs-conventional.geojson', name: 'Conventional roofs', visible: true, style: { color: '#9aa0a8', fill_opacity: 0.85, line_width: 0.8 } },
    { file: 'blue-green-roof/gis/roofs-green.geojson', name: 'Green roofs', visible: true, style: { color: '#4f9d4a', fill_opacity: 0.85, line_width: 0.8 } },
    { file: 'blue-green-roof/gis/roofs-blue-green.geojson', name: 'Blue-green roofs', visible: true, style: { color: '#2c9fb8', fill_opacity: 0.85, line_width: 0.8 } },
    { file: 'blue-green-roof/gis/street-names.geojson', name: 'Street names', visible: true, style: { color: '#1f2937', point_radius: 0, label_field: 'name' } },
  ],
  tour: [
    { file: 'tools-tour/gis/buildings.geojson', name: 'Building footprints', visible: true, style: { color: '#6b7280', fill_opacity: 0.35, line_width: 0.5 } },
    { file: 'tools-tour/gis/proposed-manholes.geojson', name: 'Proposed manholes (add to the model)', visible: true, style: { color: '#e4572e', point_radius: 4, label_field: 'name' } },
    { file: 'tools-tour/gis/proposed-pipes.geojson', name: 'Proposed pipes (add to the model)', visible: true, style: { color: '#e4572e', line_width: 2.5, label_field: 'name' } },
  ],
  drexel: [
    { file: 'drexel/gis/buildings.geojson', name: 'Building footprints', visible: true, style: { color: '#6b7280', fill_opacity: 0.35, line_width: 0.5 } },
    { file: 'drexel/gis/drexel-parcels.geojson', name: 'Drexel parcels', visible: false, style: { color: '#3a86ff', fill_opacity: 0, line_width: 2, label_field: 'address' } },
    { file: 'drexel/gis/inlets.geojson', name: 'PWD inlets', visible: false, style: { color: '#2a9d8f', point_radius: 3 } },
  ],
  phl: [
    { file: 'philly-sanitary/gis/pennypack_creek.geojson', name: 'Pennypack Creek', visible: true, style: { color: '#38bdf8', line_width: 2.5 } },
    { file: 'philly-sanitary/gis/historic_streams.geojson', name: 'Buried streams (1842 survey)', visible: false, style: { color: '#a78bfa', line_width: 1.5 } },
  ],
  ext: [
    { file: 'exton/gis/watershed.geojson', name: 'Valley Creek watershed (traced from USGS 3DEP)', visible: true, style: { color: '#0ea5e9', fill_opacity: 0, line_width: 2 } },
    { file: 'exton/gis/streams.geojson', name: 'Streams (USGS NHD)', visible: true, style: { color: '#38bdf8', line_width: 2.5, label_field: 'name' } },
    { file: 'exton/gis/detention_basins.geojson', name: 'Detention basins (county inventory)', visible: false, style: { color: '#16a34a', fill_opacity: 0.25, line_width: 1 } },
    { file: 'exton/gis/storm_pipes.geojson', name: 'Storm pipes, as published (Chester County)', visible: false, style: { color: '#8b5cf6', line_width: 1.5 } },
    { file: 'exton/gis/storm_inlets.geojson', name: 'Inlets, as published (Chester County)', visible: false, style: { color: '#2a9d8f', point_radius: 3 } },
    { file: 'exton/gis/storm_outfalls.geojson', name: 'MS4 outfalls, as published (Chester County)', visible: false, style: { color: '#e4572e', point_radius: 4, label_field: 'id' } },
    { file: 'exton/gis/soils.geojson', name: 'Soils, hydrologic group (NRCS SSURGO)', visible: false, style: { color: '#a16207', fill_opacity: 0.15, line_width: 1, label_field: 'hsg' } },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: false, opacity: 0.5 },
    { web: { kind: 'wms', url: 'https://www.mrlc.gov/geoserver/mrlc_display/wms', wms_layers: 'mrlc_display:NLCD_2021_Impervious_L48' }, name: 'Impervious surface (NLCD 2021)', visible: false, opacity: 0.6 },
    { web: { kind: 'arcgis', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer?layers=show:28' }, name: 'FEMA flood hazard zones (NFHL)', visible: false, opacity: 0.55 },
    { web: { kind: 'arcgis', url: 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer?layers=show:11' }, name: 'Parcels (Chester County, PASDA)', visible: false, opacity: 0.8 },
    { web: { kind: 'arcgis', url: 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer?layers=show:14' }, name: 'Buildings (Chester County, PASDA)', visible: false, opacity: 0.8 },
  ],
  vc: [
    { file: 'valley-creek/gis/watershed.geojson', name: 'Valley Creek watershed (USGS StreamStats)', visible: true, style: { color: '#0ea5e9', fill_opacity: 0, line_width: 2 } },
    { file: 'valley-creek/gis/streams.geojson', name: 'Streams (USGS NHD)', visible: false, style: { color: '#38bdf8', line_width: 2.5, label_field: 'name' } },
    { file: 'valley-creek/gis/detention_basins.geojson', name: 'Detention basins (county inventory)', visible: false, style: { color: '#16a34a', fill_opacity: 0.25, line_width: 1 } },
    { file: 'valley-creek/gis/storm_pipes.geojson', name: 'Storm pipes, as published (Chester County)', visible: false, style: { color: '#8b5cf6', line_width: 1.5 } },
    { file: 'valley-creek/gis/storm_outfalls.geojson', name: 'MS4 outfalls, as published (Chester County)', visible: false, style: { color: '#e4572e', point_radius: 4, label_field: 'id' } },
    { file: 'valley-creek/gis/culverts_found_on_lidar.geojson', name: 'Culverts found on the lidar (not in the GIS data)', visible: false, style: { color: '#f59e0b', line_width: 4, label_field: 'id' } },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: true, opacity: 0.5 },
    { web: { kind: 'arcgis', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer?layers=show:28' }, name: 'FEMA flood hazard zones (NFHL)', visible: false, opacity: 0.55 },
  ],
  ext2d: [
    { file: 'exton/gis/streams.geojson', name: 'Streams (USGS NHD)', visible: false, style: { color: '#38bdf8', line_width: 2.5, label_field: 'name' } },
    { file: 'exton/gis/detention_basins.geojson', name: 'Detention basins (county inventory)', visible: false, style: { color: '#16a34a', fill_opacity: 0.25, line_width: 1 } },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: true, opacity: 0.5 },
    { web: { kind: 'arcgis', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer?layers=show:28' }, name: 'FEMA flood hazard zones (NFHL)', visible: false, opacity: 0.55 },
    { web: { kind: 'arcgis', url: 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer?layers=show:14' }, name: 'Buildings (Chester County, PASDA)', visible: false, opacity: 0.8 },
  ],
  exr: [
    { file: 'exton/gis/streams.geojson', name: 'Streams (USGS NHD)', visible: false, style: { color: '#38bdf8', line_width: 2.5, label_field: 'name' } },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: true, opacity: 0.5 },
    { web: { kind: 'arcgis', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer?layers=show:28' }, name: 'FEMA flood hazard zones (NFHL)', visible: false, opacity: 0.55 },
    { web: { kind: 'arcgis', url: 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/ChesterCounty/MapServer?layers=show:14' }, name: 'Buildings (Chester County, PASDA)', visible: false, opacity: 0.8 },
  ],
  nfk: [
    { file: 'norfolk-coastal/gis/tide_gate.geojson', name: 'Tide gate across The Hague (proposed)', visible: false, style: { color: '#f97316', line_width: 4, label_field: 'name' } },
    { file: 'norfolk-coastal/gis/outfalls.geojson', name: 'Storm outfalls, as published (City of Norfolk)', visible: false, style: { color: '#e4572e', point_radius: 4, label_field: 'id' } },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: false, opacity: 0.5 },
    { web: { kind: 'arcgis', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer?layers=show:28' }, name: 'FEMA flood hazard zones (NFHL)', visible: false, opacity: 0.55 },
  ],
  vcs: [
    { file: 'valley-creek-spill/gis/places.geojson', name: 'The crash and the creek’s road crossings', visible: true, style: { color: '#111827', point_radius: 4, label_field: 'name' } },
    { file: 'valley-creek/gis/watershed.geojson', name: 'Valley Creek watershed (USGS StreamStats)', visible: true, style: { color: '#0ea5e9', fill_opacity: 0, line_width: 2 } },
    { file: 'valley-creek/gis/culverts_found_on_lidar.geojson', name: 'Culverts found on the lidar (not in the GIS data)', visible: false, style: { color: '#f59e0b', line_width: 4, label_field: 'id' } },
  ],
  tpa: [
    { file: 'tampa-bay-piney-point/gis/places.geojson', name: 'Port Manatee, Piney Point and the NOAA tide gauges', visible: true, style: { color: '#111827', point_radius: 4, label_field: 'name' } },
  ],
  gw: [
    { file: 'exton/gis/streams.geojson', name: 'Streams (USGS NHD)', visible: true, style: { color: '#38bdf8', line_width: 2.5, label_field: 'name' } },
    { file: 'exton/gis/soils.geojson', name: 'Soils, hydrologic group (NRCS SSURGO)', visible: false, style: { color: '#a16207', fill_opacity: 0.15, line_width: 1, label_field: 'hsg' } },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: true, opacity: 0.5 },
  ],
}

/**
 * How some examples open on the map, as a share link would set it: the Piney Point release
 * is coloured by its pollutant over the aerial photo, as the USF animations showed it, and the
 * Valley Creek spill opens over Exton at the moment of the crash.
 */
export const EXAMPLE_VIEW: Partial<Record<keyof typeof EXAMPLES, ShareMapState>> = {
  // It opens at the end of the release (9 April, 00:00): press play to watch it leave the bay.
  tpa: { sv: 'wq', p: { bm: 'satellite' }, f: { md: true }, t: 87 },
  // On the aerial photo at Ida's peak (23:45 at the gauge): scrub back to watch the creek leave its banks.
  bwi: { p: { bm: 'satellite' }, t: 47 },
  // Tilted over the low point with the buildings up, near the 10-year peak (noon): switch scenario and storm at the top.
  nlr: { c: [-75.1418, 39.9664, 15.9, -30, 50], p: { bm: 'topo', b3: '1' }, f: { md: true }, h: ['junction', 'outfall', 'subcatchment'], t: 145 },
  // Over the streets and both creeks just after the noon peak: switch scenario at the top, then zoom in to a corner.
  exr: { c: [-75.6262, 40.0289, 15.2, 0, 0], f: { md: true }, h: ['junction', 'outfall', 'subcatchment', 'storage', 'orifice', 'weir'], t: 73 },
  // Over the flooded streets on the west side just after the noon peak: zoom out for the whole suburb and the river.
  bss: { c: [10.3045, 55.3381, 15.4, 0, 0], f: { md: true }, h: ['junction', 'outfall', 'subcatchment', 'storage', 'orifice', 'weir'], t: 39 },
  // Over Exton on the aerial photo, at the crash (11:45): press play to follow the spill down the valley.
  vcs: { c: [-75.6355, 40.0213, 13.7, 0, 0], p: { bm: 'satellite' }, f: { md: true }, h: ['junction', 'outfall', 'subcatchment', 'orifice', 'weir'], t: 8 },
}

/**
 * Examples with two or more runs (a design and its alternatives), opened named and ready to compare.
 * `other` is the run compared against; `more` are further alternatives, in the order of their scenarios.
 * `opensOn`: the scenario it opens on from the start page. Share links open as they always have: on the base, or the run they name.
 * `twod`: each alternative has its own 2D results, <stem><other>.ss2d.gz.
 * A run with a `storm` is a scenario of the model (`scenario`, or the base) under that storm (from the example's storms/).
 */
type PairRun = { other: string; otherLabel: string; storm?: string; scenario?: string }
export const PAIRS: Partial<Record<keyof typeof EXAMPLES, { dir: string; stem: string; label: string; other: string; otherLabel: string; otherStorm?: string; otherScenario?: string; more?: PairRun[]; opensOn?: string; storms?: boolean; lid: boolean; twod?: boolean }>> = {
  lid: { dir: 'lid-sample', stem: 'lid-sample', label: 'With LID', other: '-nolid', otherLabel: 'No LID (fully impervious)', lid: true },
  drexel: { dir: 'drexel', stem: 'drexel', label: 'With LID', other: '-nolid', otherLabel: 'No LID (campus today)', lid: true },
  phl: { dir: 'philly-sanitary', stem: 'philly-sanitary', label: 'Existing system', other: '-rehab', otherLabel: 'Bustleton I/I reduction', lid: false },
  ext: { dir: 'exton', stem: 'exton', label: 'Existing system', other: '-culverts', otherLabel: 'Upsized culverts', lid: false },
  // The alternative has its own 2D results: <stem><other>.ss2d.gz.
  ext2d: { dir: 'exton-2d', stem: 'exton-2d', label: 'Existing creek', other: '-wider', otherLabel: 'Wider creek', storms: true, lid: false, twod: true },
  exr: {
    dir: 'exton-roads', stem: 'exton-roads', label: 'Rain to the sewers', other: '-curbed-corners', otherLabel: 'Rain on the streets, curbed corners', otherScenario: 's-curbed-corners',
    more: [{ other: '-street-rain', otherLabel: 'Rain on the streets, open corners', scenario: 's-street-rain' }, { other: '-quad-corners', otherLabel: 'Rain on the streets, quad corners', scenario: 's-quad-corners' }],
    opensOn: 's-quad-corners',
    storms: true,
    lid: false,
    twod: true,
  },
  bss: {
    dir: 'bellinge-streets', stem: 'bellinge-streets', label: '10-year storm', other: '-copenhagen-2011', otherLabel: 'Copenhagen cloudburst of 2011', otherScenario: 's-copenhagen-2011',
    more: [{ other: '-cloudburst', otherLabel: '100-year cloudburst', scenario: 's-cloudburst' }],
    opensOn: 's-copenhagen-2011',
    lid: false,
    twod: true,
  },
  // Storage-node LIDs have no per-unit LID reports, so lid is false.
  gr: { dir: 'green-roof', stem: 'green-roof', label: 'Layered (SWMM style)', other: '-richards', otherLabel: 'Richards 1D', lid: false },
  nfk: {
    dir: 'norfolk-coastal', stem: 'norfolk-coastal', label: 'King tide, no rain', other: '-valves', otherLabel: 'King tide with check valves',
    more: [
      { other: '-2050', otherLabel: 'King tide in 2050' },
      { other: '-2100', otherLabel: 'King tide in 2100' },
      { other: '-ophelia', otherLabel: 'Ophelia: surge plus rain' },
      { other: '-gate', otherLabel: 'Ophelia with a tide gate and check valves' },
    ],
    lid: false,
    twod: true,
  },
  grt: {
    dir: 'graettinger-2d', stem: 'graettinger-2d', label: '100-year, 6-hour (6.05 in)', other: '-2-year', otherLabel: '2-year, 6-hour (2.34 in)',
    more: [
      { other: '-10-year', otherLabel: '10-year, 6-hour (3.53 in)' },
      { other: '-500-year', otherLabel: '500-year, 6-hour (8.32 in)' },
      { other: '-bigger-pipes', otherLabel: 'Every pipe 1.5x larger (100-year)' },
    ],
    lid: false,
    twod: true,
  },
  nlr: {
    dir: 'northern-liberties-roofs', stem: 'northern-liberties-roofs', label: 'Existing roofs, 10-year', other: '-blue-green', otherLabel: 'Blue/green roofs, 10-year', otherScenario: 's-blue-green', storms: true,
    more: [
      { other: '-green', otherLabel: 'Green roofs, 10-year', scenario: 's-green' },
      { other: '-2yr', otherLabel: 'Existing roofs, 2-year', storm: '2-year-24-hour' },
      { other: '-green-2yr', otherLabel: 'Green roofs, 2-year', scenario: 's-green', storm: '2-year-24-hour' },
      { other: '-blue-green-2yr', otherLabel: 'Blue/green roofs, 2-year', scenario: 's-blue-green', storm: '2-year-24-hour' },
      { other: '-100yr', otherLabel: 'Existing roofs, 100-year', storm: '100-year-24-hour' },
      { other: '-green-100yr', otherLabel: 'Green roofs, 100-year', scenario: 's-green', storm: '100-year-24-hour' },
      { other: '-blue-green-100yr', otherLabel: 'Blue/green roofs, 100-year', scenario: 's-blue-green', storm: '100-year-24-hour' },
    ],
    lid: false,
    twod: true,
  },
  slid: { dir: 'storage-lid', stem: 'storage-lid', label: 'Smart valve', other: '-passive', otherLabel: 'Passive underdrain', more: [{ other: '-pond', otherLabel: 'Plain detention pond' }], lid: false },
  tour: {
    dir: 'tools-tour', stem: 'tools-tour', label: '10-year storm', other: '-2yr', otherLabel: '2-year storm', otherStorm: '2-year-24-hour', storms: true,
    more: [{ other: '-100yr', otherLabel: '100-year storm', storm: '100-year-24-hour' }, { other: '-year', otherLabel: 'Rain year (synthetic)' }], lid: false,
  },
}

export type ExampleKey = keyof typeof EXAMPLES

/** Gzip's first two bytes. */
const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b

/**
 * An example file's bytes. The website build keeps a gzipped copy of each .inp,
 * .rpt and .out (vite.config.ts), a fraction of the download: fetch that and
 * unpack it here, or the file itself where there's no copy (the dev server).
 */
export async function fetchExampleFile(url: string, name: string): Promise<Blob> {
  if (/\.(inp|rpt|out)$/i.test(url)) {
    const z = await fetch(`${url}.gz`).catch(() => null)
    if (z?.ok) {
      const bytes = new Uint8Array(await z.arrayBuffer())
      // A server that sends it with Content-Encoding: gzip has already unpacked it.
      if (!isGzip(bytes)) return new Blob([bytes])
      return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).blob()
    }
  }
  const r = await fetch(url)
  if (!r.ok) throw new Error(`Couldn’t load ${name}`)
  return r.blob()
}

export const isExample = (k: string): k is ExampleKey => Object.prototype.hasOwnProperty.call(EXAMPLES, k)

/**
 * Open an example: fetch its files, hand them to `take` (the viewer's file opener), then
 * name its runs, add its scenarios, storms and GIS layers. Throws when its files can't be fetched.
 */
export async function openExample(kind: ExampleKey, take: (files: File[], crs?: string) => Promise<boolean>, qc: QueryClient): Promise<boolean> {
  const files = await Promise.all(
    EXAMPLES[kind].map(async (path) => {
      const name = path.split('/').pop()!
      return new File([await fetchExampleFile(`${import.meta.env.BASE_URL}examples/${path}`, name)], name)
    }),
  )
  const pair = PAIRS[kind]
  const opened = await take(files, EXAMPLE_CRS[kind])
  // An example's results are runs of its model (the base, under its own rain), not imported files.
  if (opened && !pair) for (const r of getProject()?.results ?? []) if (r.imported) await updateResult(r.id, { scenarioId: 'base', scenarioName: 'Base' })
  // The two runs, named, and ready to compare.
  if (opened && pair) {
    const p = getProject()
    const nolid = p?.results.find((r) => r.rptName === `${pair.stem}${pair.other}.rpt`)
    const lid = p?.results.find((r) => r.rptName === `${pair.stem}.rpt`)
    if (lid) {
      await updateResult(lid.id, { label: pair.label })
    }
    if (lid && pair.lid) {
      // Each LID unit's own report (its time series), for Graphs → LID units.
      try {
        const base = `${import.meta.env.BASE_URL}examples/${pair.dir}/${pair.stem}.lid/`
        const names: string[] = await fetch(`${base}index.json`).then((r) => r.json())
        const reports = await Promise.all(names.map(async (name) => ({ name, text: await fetch(base + name).then((r) => r.text()) })))
        await setLidReports(lid.id, reports)
      } catch {
        /* the example still opens without them */
      }
    }
    if (pair.twod) {
      const runs = [{ other: pair.other, run: nolid }, ...(pair.more ?? []).map((m) => ({ other: m.other, run: p?.results.find((r) => r.rptName === `${pair.stem}${m.other}.rpt`) }))]
      // One at a time: each one saves the project.
      for (const { other, run } of runs) {
        if (!run) continue
        try {
          const name = `${pair.stem}${other}.ss2d.gz`
          const r = await fetch(`${import.meta.env.BASE_URL}examples/${pair.dir}/${name}`)
          if (r.ok) await setResultTwoD(run.id, new File([await r.blob()], name))
        } catch {
          /* the example still opens, with the base run's 2D results only */
        }
      }
    }
    if (nolid) {
      await updateResult(nolid.id, { label: pair.otherLabel })
      setCompareTarget(nolid.id, 'This browser')
    }
    const more = (pair.more ?? []).map((m) => ({ ...m, run: p?.results.find((r) => r.rptName === `${pair.stem}${m.other}.rpt`) }))
    for (const m of more) if (m.run) await updateResult(m.run.id, { label: m.otherLabel })
    // The alternative is a scenario of the model, as in the desktop example, with its run attached.
    try {
      const sc = p ? await loadExampleScenarios(pair.dir, p.inpText) : null
      if (sc) {
        // The example's storm library, so its storm runs sit in their own Runs columns.
        const storms = new Map<string, string>()
        const stormFiles: Record<string, Uint8Array> = {}
        if (pair.storms) {
          const at = `${import.meta.env.BASE_URL}examples/${pair.dir}/storms/`
          const idx: { storms: { id: string; name: string; file: string }[] } = await fetch(`${at}storms.json`).then((r) => r.json())
          stormFiles['storms/storms.json'] = new TextEncoder().encode(JSON.stringify(idx, null, 2) + '\n')
          for (const s of idx.storms) {
            const buf: ArrayBuffer = await (await fetch(at + s.file)).arrayBuffer()
            stormFiles[`storms/${s.file}`] = new Uint8Array(buf)
            storms.set(s.id, s.name)
          }
        }
        await setProjectFiles({ ...sc.files, ...stormFiles })
        ;(await import('../viewer/py/backend')).forgetSync()
        const children = sc.index.scenarios.filter((x) => x.parent)
        const baseName = sc.index.scenarios.find((x) => x.id === 'base')?.name
        if (lid) await updateResult(lid.id, { scenarioId: 'base', scenarioName: baseName })
        let next = 0
        for (const [run, storm, scenario] of [[nolid, pair.otherStorm, pair.otherScenario], ...more.map((m) => [m.run, m.storm, m.scenario] as const)] as const) {
          const named = children.find((x) => x.id === scenario)
          if (storm) {
            // Its own scenario's print, or every run but the starting model's would say "Out of date".
            const print = named ? { inpPrint: fingerprint(sc.texts.get(named.id)!) } : {}
            if (run) await updateResult(run.id, { scenarioId: named?.id ?? 'base', scenarioName: named?.name ?? baseName, stormId: storm, stormName: storms.get(storm) ?? storm, ...print })
            continue
          }
          const child = named ?? children[next++]
          if (run && child) await updateResult(run.id, { scenarioId: child.id, scenarioName: child.name, inpPrint: fingerprint(sc.texts.get(child.id)!) })
        }
      }
    } catch {
      /* the example still opens, as two runs */
    }
  }
  if (opened) {
    for (const g of EXAMPLE_GIS[kind] ?? []) {
      try {
        if ('web' in g) {
          await addGisWebLayer(g.name, g.web, { visible: g.visible, opacity: g.opacity })
          continue
        }
        const fc = await fetch(`${import.meta.env.BASE_URL}examples/${g.file}`).then((r) => r.json())
        await addGisVectorLayer(g.name, fc, { visible: g.visible, style: g.style })
      } catch {
        /* the example still opens without it */
      }
    }
    await qc.invalidateQueries()
    const view = EXAMPLE_VIEW[kind]
    if (view) setPendingMapShare(view)
    // An example is published: it can be shared as a link.
    const p = getProject()
    if (p) setModelSource({ m: { e: kind }, inp: p.inpName, fp: fingerprint(baseInpText() ?? '') }, baseInpText() ?? '')
  }
  return opened
}
