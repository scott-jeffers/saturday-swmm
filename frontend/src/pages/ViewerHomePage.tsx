/**
 * Start page of the browser viewer: drop a model and its results, or open an
 * example, to edit and run it here. Files stay in this browser, never uploaded.
 */

import { openNewModel } from '../lib/newModel'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, FileText, FolderOpen, LibraryBig, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertDialog, Button, useToast } from '../components/ui'
import { DOWNLOAD_URL } from '../lib/mode'
import { addGisVectorLayer, addGisWebLayer, baseInpText, closeProject, getProject, makeCurrent, patchGisLayer, setLidReports, setProjectFiles, setResultTwoD, subscribe, updateResult } from '../viewer/store'
import { fetchLibraryFiles } from '../viewer/library'
import { decodeShare, getModelSource, setModelSource, setPendingMapShare, type ShareState } from '../lib/shareLink'
import { fingerprint } from '../lib/fingerprint'
import { loadExampleScenarios } from '../viewer/exampleScenarios'
import { setCompareTarget } from '../lib/compare'
import { useViewerOpen } from '../hooks/useViewerOpen'
import type { GisLayerStyle, GisWebSource } from '../api/client'

const EXAMPLES = {
  // The No LID run first: each result set goes in front, and With LID (this .inp) should end up current.
  lid: ['lid-sample/lid-sample.inp', 'lid-sample/lid-sample-nolid.rpt', 'lid-sample/lid-sample-nolid.out', 'lid-sample/lid-sample.rpt', 'lid-sample/lid-sample.out'],
  '1d': ['bellinge.inp', 'bellinge.rpt', 'bellinge.out'],
  '2d': ['bellinge-2d/bellinge-2d.inp', 'bellinge-2d/bellinge-2d.rpt', 'bellinge-2d/bellinge-2d.out', 'bellinge-2d/bellinge-2d.ss2d.gz'],
  drexel: ['drexel/drexel.inp', 'drexel/drexel-nolid.rpt', 'drexel/drexel-nolid.out', 'drexel/drexel.rpt', 'drexel/drexel.out'],
  phl: ['philly-sanitary/philly-sanitary.inp', 'philly-sanitary/philly-sanitary-rehab.rpt', 'philly-sanitary/philly-sanitary-rehab.out', 'philly-sanitary/philly-sanitary.rpt', 'philly-sanitary/philly-sanitary.out'],
  ext: ['exton/exton.inp', 'exton/exton-culverts.rpt', 'exton/exton-culverts.out', 'exton/exton.rpt', 'exton/exton.out'],
  ext2d: ['exton-2d/exton-2d.inp', 'exton-2d/exton-2d-wider.rpt', 'exton-2d/exton-2d-wider.out', 'exton-2d/exton-2d.rpt', 'exton-2d/exton-2d.out', 'exton-2d/exton-2d.ss2d.gz'],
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
  // One run, no sewers: the two tidal rivers' 2D surface only.
  phr: ['philly-rivers/philly-rivers.inp', 'philly-rivers/philly-rivers.rpt', 'philly-rivers/philly-rivers.out', 'philly-rivers/philly-rivers.ss2d.gz'],
  // The whole city: every sewer, pump and LID, coupled to a 2D surface of the city and both rivers.
  phc: ['philly-citywide/philly-citywide.inp', 'philly-citywide/philly-citywide.rpt', 'philly-citywide/philly-citywide.out', 'philly-citywide/philly-citywide.ss2d.gz'],
  // The whole Valley Creek watershed: every county storm sewer, creek and culvert on a 2D surface.
  vc: ['valley-creek/valley-creek.inp', 'valley-creek/valley-creek.rpt', 'valley-creek/valley-creek.out', 'valley-creek/valley-creek.ss2d.gz'],
  slid: ['storage-lid/storage-lid.inp', 'storage-lid/storage-lid-pond.rpt', 'storage-lid/storage-lid-pond.out', 'storage-lid/storage-lid-passive.rpt', 'storage-lid/storage-lid-passive.out', 'storage-lid/storage-lid.rpt', 'storage-lid/storage-lid.out'],
  // The 10-year run last, so it opens as the current run (Design checks read it).
  tour: ['tools-tour/tools-tour.inp', 'tools-tour/tools-tour-year.rpt', 'tools-tour/tools-tour-year.out', 'tools-tour/tools-tour-100yr.rpt', 'tools-tour/tools-tour-100yr.out', 'tools-tour/tools-tour-2yr.rpt', 'tools-tour/tools-tour-2yr.out', 'tools-tour/tools-tour.rpt', 'tools-tour/tools-tour.out'],
  bgr: ['blue-green-roof/blue-green-roof.inp', 'blue-green-roof/blue-green-roof.rpt', 'blue-green-roof/blue-green-roof.out', 'blue-green-roof/blue-green-roof.ss2d.gz', 'blue-green-roof/blue-green-roof.lidnodes.json'],
} as const

/** Each example's coordinate system: Bellinge is ETRS89 / UTM 32N, the Pennsylvania ones Pennsylvania South (ft). */
const EXAMPLE_CRS: Record<keyof typeof EXAMPLES, string> = {
  lid: 'EPSG:2272',
  '1d': 'EPSG:25832',
  '2d': 'EPSG:25832',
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
  phr: 'EPSG:2272',
  phc: 'EPSG:2272',
  vc: 'EPSG:2272',
}

/** Background GIS layers some examples open with (GeoJSON in lon/lat, under examples/). */
type ExampleLayer =
  | { file: string; name: string; visible: boolean; style: GisLayerStyle }
  | { web: GisWebSource; name: string; visible: boolean; opacity?: number }

const EXAMPLE_GIS: Partial<Record<keyof typeof EXAMPLES, ExampleLayer[]>> = {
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
    { file: 'exton/gis/detention_basins.geojson', name: 'Detention basins (county inventory)', visible: true, style: { color: '#16a34a', fill_opacity: 0.25, line_width: 1 } },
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
    { file: 'exton/gis/detention_basins.geojson', name: 'Detention basins (county inventory)', visible: true, style: { color: '#16a34a', fill_opacity: 0.25, line_width: 1 } },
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
  gw: [
    { file: 'exton/gis/streams.geojson', name: 'Streams (USGS NHD)', visible: true, style: { color: '#38bdf8', line_width: 2.5, label_field: 'name' } },
    { file: 'exton/gis/soils.geojson', name: 'Soils, hydrologic group (NRCS SSURGO)', visible: false, style: { color: '#a16207', fill_opacity: 0.15, line_width: 1, label_field: 'hsg' } },
    { web: { kind: 'xyz', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}' }, name: 'Lidar hillshade (USGS 3DEP)', visible: true, opacity: 0.5 },
  ],
}

/**
 * Examples with two or more runs (a design and its alternatives), opened named and ready to compare.
 * `other` is the run compared against; `more` are further alternatives, in the order of their scenarios.
 * `twod`: each alternative has its own 2D results, <stem><other>.ss2d.gz.
 * A run with a `storm` is the base model under that storm (from the example's storms/), not a scenario.
 */
type PairRun = { other: string; otherLabel: string; storm?: string }
const PAIRS: Partial<Record<keyof typeof EXAMPLES, { dir: string; stem: string; label: string; other: string; otherLabel: string; otherStorm?: string; more?: PairRun[]; storms?: boolean; lid: boolean; twod?: boolean }>> = {
  lid: { dir: 'lid-sample', stem: 'lid-sample', label: 'With LID', other: '-nolid', otherLabel: 'No LID (fully impervious)', lid: true },
  drexel: { dir: 'drexel', stem: 'drexel', label: 'With LID', other: '-nolid', otherLabel: 'No LID (campus today)', lid: true },
  phl: { dir: 'philly-sanitary', stem: 'philly-sanitary', label: 'Existing system', other: '-rehab', otherLabel: 'Bustleton I/I reduction', lid: false },
  ext: { dir: 'exton', stem: 'exton', label: 'Existing system', other: '-culverts', otherLabel: 'Upsized culverts', lid: false },
  // The alternative has its own 2D results: <stem><other>.ss2d.gz.
  ext2d: { dir: 'exton-2d', stem: 'exton-2d', label: 'Existing creek', other: '-wider', otherLabel: 'Wider creek', lid: false, twod: true },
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
  slid: { dir: 'storage-lid', stem: 'storage-lid', label: 'Smart valve', other: '-passive', otherLabel: 'Passive underdrain', more: [{ other: '-pond', otherLabel: 'Plain detention pond' }], lid: false },
  tour: {
    dir: 'tools-tour', stem: 'tools-tour', label: '10-year storm', other: '-2yr', otherLabel: '2-year storm', otherStorm: '2-year-24-hour', storms: true,
    more: [{ other: '-100yr', otherLabel: '100-year storm', storm: '100-year-24-hour' }, { other: '-year', otherLabel: 'Rain year (synthetic)' }], lid: false,
  },
}

/** The example cards: a picture of each network (examples/thumbs, drawn from its .inp) and what's in it. */
const EXAMPLE_CARDS: { key: keyof typeof EXAMPLES; thumb: string; title: string; place: string; size: string; about: string; tags: string[] }[] = [
  {
    key: 'lid', thumb: 'lid', title: 'LID sample', place: 'Philadelphia, United States', size: 'Under 1 MB',
    about: 'A small storm sewer with seven kinds of green infrastructure, run with and without them.',
    tags: ['7 pipes', 'LID controls', '2 runs to compare'],
  },
  {
    key: 'drexel', thumb: 'drexel', title: 'Drexel campus', place: 'Philadelphia, United States', size: 'About 6 MB',
    about: '97 Drexel University parcels with and without green roofs, permeable pavement and bioretention, on assumed pipes.',
    tags: ['114 links', 'LID controls', '2 runs to compare', 'GIS layers'],
  },
  {
    key: 'phl', thumb: 'philly-sanitary', title: 'Northeast Philadelphia sewers', place: 'Philadelphia, United States', size: 'About 20 MB',
    about: 'A separate sanitary system from Bustleton’s streets to the Northeast treatment plant: 144,000 people, dry-weather flow, RDII, pump stations, an equalization basin and control rules.',
    tags: ['780 links', 'Pumps, storage, rules', 'Dry-weather flow, RDII', '2 runs to compare'],
  },
  {
    key: 'ext', thumb: 'exton', title: 'Downtown Exton stormwater', place: 'Exton, Pennsylvania, United States', size: 'About 30 MB',
    about: 'The 8.4-square-mile Valley Creek watershed above downtown, built from public GIS: the township’s real storm sewers, lidar-traced catchments, creek sections and swales, culverts that overtop the roads, 47 detention basins, NLCD and SSURGO. Peaks checked against USGS StreamStats.',
    tags: ['1,800+ links', 'Built from public GIS', 'Checked against USGS', 'Live GIS layers', '2 runs to compare'],
  },
  {
    key: 'ext2d', thumb: 'exton-2d', title: 'Downtown Exton 2D flood', place: 'Exton, Pennsylvania, United States', size: 'About 18 MB',
    about: 'The Exton model with an 11,000-cell MeshKit street and floodplain surface on 2024 USGS lidar. In a 100-year cloudburst Valley Creek leaves its banks through downtown and Lionville Run ponds behind Lincoln Highway. A second run widens the creek channels, and the flooded area drops by more than half.',
    tags: ['2D surface mesh', 'Creek floodplain flooding', 'Lidar terrain', 'OpenSWMM 6', '2 runs to compare'],
  },
  {
    key: 'vc', thumb: 'valley-creek', title: 'Valley Creek 1D-2D flood', place: 'Exton to Downingtown, Pennsylvania, United States', size: 'About 31 MB',
    about: 'The whole 20.6-square-mile Valley Creek watershed in one model: all 2,460 of the county’s published storm pipes (sizes and depths estimated), road culverts and 97 detention basins in 1D, with every creek and swale running on a 130,000-cell MeshKit surface that is finest along Valley Creek. Watch a 100-year 1-hour cloudburst flood the streets, surcharge the pipes and run down the creek to Downingtown.',
    tags: ['Whole watershed', 'All county pipes', 'Creeks in 2D', '2D surface mesh', 'Lidar terrain', 'OpenSWMM 6'],
  },
  {
    key: 'phr', thumb: 'philly-rivers', title: 'Philadelphia’s two rivers', place: 'Philadelphia, United States', size: 'About 12 MB',
    about: 'The Delaware from the airport to Torresdale and the Schuylkill from its mouth to Manayunk on a spring tide, built for looks: real channel depths from USGS topobathy, the Philadelphia tide gauge and the Penn’s Landing tidal flow. Press play to watch the flood run up through the whole city, turn at high water and ebb back out, while the Schuylkill pours over the Fairmount Dam.',
    tags: ['2D surface mesh', 'Tidal rivers', 'Water look', 'MeshKit mesh', 'OpenSWMM 6'],
  },
  {
    key: 'phc', thumb: 'philly-citywide', title: 'All of Philadelphia', place: 'Philadelphia, United States', size: 'About 30 MB',
    about: 'The whole 135-square-mile city in one model. Sewers run under its streets in every PWD sewershed to the real outfalls, and the subcatchments are its city blocks, with roofs from 546,000 building footprints. Interceptors carry flow to the three plants, with pumps, control rules and 7,700 green stormwater sites. The five creeks run as channels on a 2D surface of every street and both tidal rivers.',
    tags: ['Whole city', 'Sewers under every street', 'Creeks in 2D', 'Pumps and control rules', 'Storage-node LIDs', 'OpenSWMM 6'],
  },
  {
    key: 'nfk', thumb: 'norfolk-coastal', title: 'Norfolk coastal flooding', place: 'Norfolk, Virginia, United States', size: 'About 16 MB',
    about: 'The Hague and Ghent on a 24,000-cell lidar surface, with the city’s real storm sewers and the Sewells Point tide. Watch the 2024 king tide push up through the drains, Ophelia’s surge meet 4 inches of rain, and what check valves, a tide gate and 2050 and 2100 sea levels change.',
    tags: ['2D surface mesh', 'Tidal boundary', 'Sea level rise', '6 runs to compare', 'OpenSWMM 6'],
  },
  {
    key: 'gw', thumb: 'exton-groundwater', title: 'Valley Creek groundwater', place: 'Exton, Pennsylvania, United States', size: 'About 21 MB',
    about: 'The Exton valley floor with OpenSWMM 6’s aquifer under the 2D surface. In a 2-year storm rain soaks in, the water table rises, comes back up where it reaches the ground and feeds the creeks for a day after. Colour the map by depth to water table or water table rise.',
    tags: ['2D surface mesh', 'Groundwater under the mesh', 'Lidar terrain', 'OpenSWMM 6'],
  },
  {
    key: '1d', thumb: 'bellinge', title: 'Bellinge', place: 'Odense, Denmark', size: 'About 22 MB',
    about: 'A real suburban network of about 1,000 pipes and 700 subcatchments, with results from a 24-hour EPA SWMM 5 run.',
    tags: ['1,044 links', 'Pumps, weirs, storage', 'Results'],
  },
  {
    key: '2d', thumb: 'bellinge-2d', title: 'Bellinge 2D flood', place: 'Odense, Denmark', size: 'About 14 MB',
    about: 'The same network with a 156,000-cell street surface mesh and flood depths from an OpenSWMM 6 run of the 29 June 2012 storm.',
    tags: ['2D surface mesh', 'Street flooding', 'OpenSWMM 6'],
  },
  {
    key: 'bgr', thumb: 'blue-green-roof', title: 'Blue-green roofs vs green roofs', place: 'Synthetic city block', size: 'About 4 MB',
    about: 'Three identical streets over an undersized sewer in the 100-year 24-hour storm: conventional roofs, green roofs and blue-green roofs with smart outlets. Play it to watch the first two streets flood. Click the square in the middle of a roof, then its LID tab, to watch the roof’s layers fill and drain.',
    tags: ['2D street flooding', 'Storage-node LIDs', 'Smart outlets', 'Roof layers over time', 'OpenSWMM 6'],
  },
  {
    key: 'tour', thumb: 'tools-tour', title: 'Tools tour', place: 'Philadelphia, United States', size: 'About 12 MB',
    about: 'The Drexel campus sewers set up to show the analysis tools: four undersized pipes for Design checks → Fix, a pipe that goes unstable for Runs → Problems, the 2-, 10- and 100-year storms for Runs → Worst case, a synthetic rain year for Results → Statistics (pick the Rain year run), and proposed manholes and pipes to add from Map → Layers.',
    tags: ['Design checks', 'Worst case', 'Statistics', 'Add a GIS layer', '4 runs'],
  },
  {
    key: 'slid', thumb: 'storage-lid', title: 'Bioretention cell on a storage node', place: 'Synthetic site', size: 'Under 1 MB',
    about: 'A parking lot and roof draining to one bioretention cell, modelled as a storage node with ponding, media, stone and a seeping bottom. A smart underdrain valve holds water for 30 hours; compare it with a passive underdrain and a plain detention pond.',
    tags: ['Storage-node LID', 'Control rules', '3 runs to compare', 'OpenSWMM 6'],
  },
  {
    key: 'gr', thumb: 'green-roof', title: 'Green roof: Richards 1D vs layered', place: 'Synthetic site', size: 'Under 1 MB',
    about: 'An extensive green roof on a storage node, next to a bare roof, run with OpenSWMM 6’s new Richards 1D soil physics and with the layered model SWMM 5 uses.',
    tags: ['Storage-node LID', 'Richards 1D', '2 runs to compare', 'OpenSWMM 6'],
  },
]

/** The share link being opened: React may run the effect twice for one link. */
let lastShareParam = ''

function fmtSize(n: number) {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`
}

export function ViewerHomePage({ onOpen }: { onOpen: (path: string | null) => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const openFiles = useViewerOpen(onOpen)
  const project = useSyncExternalStore(subscribe, getProject)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [opening, setOpening] = useState<keyof typeof EXAMPLES | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // A model kept from an earlier visit counts as open, so the map and every page work straight away.
  useEffect(() => {
    if (project) onOpen('browser')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(project)])

  const take = (incoming: File[], crs?: string) => openFiles(incoming, crs, setBusy)
  const [search, setSearch] = useSearchParams()

  const openExample = async (kind: keyof typeof EXAMPLES): Promise<boolean> => {
    setBusy(true)
    try {
      const files = await Promise.all(
        EXAMPLES[kind].map(async (path) => {
          const r = await fetch(`${import.meta.env.BASE_URL}examples/${path}`)
          const name = path.split('/').pop()!
          if (!r.ok) throw new Error(`Couldn’t load ${name}`)
          return new File([await r.blob()], name)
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
            for (const [run, storm] of [[nolid, pair.otherStorm], ...more.map((m) => [m.run, m.storm] as const)] as const) {
              if (storm) {
                if (run) await updateResult(run.id, { scenarioId: 'base', scenarioName: baseName, stormId: storm, stormName: storms.get(storm) ?? storm })
                continue
              }
              const child = children[next++]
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
        // An example is published: it can be shared as a link.
        const p = getProject()
        if (p) setModelSource({ m: { e: kind }, inp: p.inpName, fp: fingerprint(baseInpText() ?? '') })
      }
      return opened
    } catch (e) {
      toast({ title: 'Couldn’t open the example', description: (e as Error).message, tone: 'danger' })
      setBusy(false)
      return false
    }
  }

  // A share link: /#/?share=<state>. Opens the example or library model, then puts the view back.
  const openShared = async (s: ShareState) => {
    let ok = false
    if ('e' in s.m) {
      const kind = s.m.e
      if (!(kind in EXAMPLES)) {
        toast({ title: 'That example isn’t here any more', description: 'The link names an example this version doesn’t have. Pick one below.', tone: 'danger' })
        return
      }
      setOpening(kind as keyof typeof EXAMPLES)
      ok = await openExample(kind as keyof typeof EXAMPLES).finally(() => setOpening(null))
    } else {
      const l = s.m.l
      setBusy(true)
      try {
        const files = await fetchLibraryFiles(l.repo, l.branch, { p: l.path, rpt: l.rpt, out: l.out }, (mb) =>
          toast({ title: 'Results left on GitHub', description: `The .out is ${mb.toFixed(0)} MB, too big to load in a browser tab. Opened the model and its report.` }),
        )
        ok = await take(files)
        const p = getProject()
        if (ok && p) setModelSource({ m: s.m, inp: p.inpName, fp: fingerprint(baseInpText() ?? '') })
      } catch (e) {
        toast({ title: 'Couldn’t open the shared model', description: (e as Error).message, tone: 'danger' })
        setBusy(false)
      }
    }
    if (!ok) return
    const p = getProject()
    if (!p) return
    // The run shown and the run compared with, by their names.
    const shown = s.r ? p.results.find((r) => r.label === s.r) : undefined
    if (shown) await makeCurrent(shown.id)
    const compared = s.k ? p.results.find((r) => r.label === s.k && r.id !== shown?.id) : undefined
    setCompareTarget(compared?.id ?? null, 'This browser')
    // Background layers: the model's own by name, web layers the sender added by address.
    // Two layers can share a name: match them in order.
    const seen = new Map<string, number>()
    for (const g of s.g ?? []) {
      try {
        const nth = seen.get(g.n) ?? 0
        seen.set(g.n, nth + 1)
        const have = getProject()?.gisLayers?.filter((x) => x.name === g.n)[nth]
        if (have) await patchGisLayer(have.id, { visible: g.v, ...(g.o != null ? { opacity: g.o } : {}), ...(g.s ? { style: g.s } : {}) })
        else if (g.w) await addGisWebLayer(g.n, g.w, { visible: g.v, opacity: g.o })
      } catch {
        /* the view still opens without it */
      }
    }
    await qc.invalidateQueries()
    setPendingMapShare({ c: s.c, p: s.p, s: s.s, h: s.h, f: s.f, sv: s.sv, t: s.t })
    navigate('/map')
  }

  const [confirmShare, setConfirmShare] = useState<ShareState | null>(null)
  const shareParam = search.get('share')
  useEffect(() => {
    if (!shareParam || busy || shareParam === lastShareParam) return
    lastShareParam = shareParam
    setSearch({}, { replace: true })
    void decodeShare(shareParam).then((s) => {
      if (!s) {
        toast({ title: 'Couldn’t read that share link', description: 'It may have been cut short when it was copied. Ask for the link again.', tone: 'danger' })
        return
      }
      // Work of their own in this browser (not an untouched example): ask before replacing it.
      const p = getProject()
      const src = getModelSource(p?.inpName)
      if (p && !(src && src.fp === fingerprint(baseInpText() ?? ''))) setConfirmShare(s)
      else void openShared(s)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareParam])

  // Header → Model → Examples: /?example=<kind>
  const exampleParam = search.get('example')
  useEffect(() => {
    if (!exampleParam || !(exampleParam in EXAMPLES) || busy) return
    setSearch({}, { replace: true })
    void openExample(exampleParam as keyof typeof EXAMPLES)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exampleParam])

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void take([...e.dataTransfer.files])
  }

  const startExample = (k: keyof typeof EXAMPLES) => {
    setOpening(k)
    void openExample(k).finally(() => setOpening(null))
  }

  return (
    <div
      className="h-full overflow-y-auto"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setOver(false)
      }}
      onDrop={onDrop}
    >
      <AlertDialog
        open={confirmShare != null}
        onOpenChange={(o) => !o && setConfirmShare(null)}
        title="Open the shared model?"
        description={`It takes the place of ${project?.inpName ?? 'the model open'} in this browser. Save that first if you want to keep your changes.`}
        confirmLabel="Open shared model"
        cancelLabel="Keep mine"
        danger={false}
        onConfirm={() => {
          const s = confirmShare
          setConfirmShare(null)
          if (s) void openShared(s)
        }}
      />
      <div className="mx-auto max-w-4xl px-5 py-10 sm:px-6 sm:py-12">
        <h1 className="m-0 text-2xl font-semibold tracking-[-0.01em] text-fg">Edit and run a SWMM model in your browser</h1>
        <p className="mb-7 mt-2 max-w-2xl text-[13.5px] leading-relaxed text-fg-soft">
          Draw a model on a map or open your own, run it with EPA SWMM 5.2, and review the results. Your files stay in this
          browser and are never uploaded.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={busy}
            onClick={openNewModel}
            className="group flex flex-col items-start gap-3 rounded-2xl border border-accent/40 bg-accent/[0.07] p-5 text-left transition-colors hover:border-accent hover:bg-accent/[0.12] disabled:opacity-60"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
              <Plus className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <span className="block text-[15px] font-semibold text-fg">New model</span>
              <span className="mt-1 block text-[12.5px] leading-relaxed text-fg-soft">
                Start empty, choose units and where it is, then draw junctions, pipes and subcatchments on the map.
              </span>
            </span>
            <span className="mt-auto inline-flex h-8 items-center rounded-md bg-accent-fill px-3 text-[12.5px] font-medium text-white group-hover:bg-accent-fill-hover">
              Create a model
            </span>
          </button>
          <div
            className={`flex flex-col items-start gap-3 rounded-2xl border-2 border-dashed p-5 transition-colors ${
              over ? 'border-accent bg-accent/10' : 'border-border-strong bg-elevated/40'
            }`}
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[0.06] text-fg-soft">
              <Upload className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <span className="block text-[15px] font-semibold text-fg">{project ? 'Add files' : 'Open your files'}</span>
              <span className="mt-1 block text-[12.5px] leading-relaxed text-fg-soft">
                {project
                  ? 'Drop results (.rpt, .out), rain files (.dat) or a different model anywhere on this page.'
                  : <>Drop an <code>.inp</code> anywhere on this page, with the <code>.rpt</code> and <code>.out</code> from a run in EPA SWMM, PCSWMM or OpenSWMM, or a review package (.zip).</>}
              </span>
            </span>
            <Button className="mt-auto" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
              <FolderOpen className="h-4 w-4" /> Choose files
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              accept=".inp,.rpt,.out,.zip,.ss2d,.gz,.dat,.txt,.rain,.prn,.tsf"
              className="hidden"
              onChange={(e) => {
                void take([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
          </div>
        </div>

        {project && (
          <section className="mt-8 rounded-xl border border-border bg-elevated/60 p-4" aria-label="Open files">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="m-0 text-sm font-semibold text-fg">{project.inpName}</h2>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    // Files saved in the browser from an earlier visit: mark the model open, then show it.
                    onOpen('browser')
                    navigate('/map')
                  }}
                >
                  Show on the map
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void closeProject().then(() => {
                      onOpen(null)
                      qc.clear()
                    })
                  }}
                >
                  <X className="h-3.5 w-3.5" /> Close
                </Button>
              </div>
            </div>
            {project.results.length === 0 ? (
              <p className="m-0 text-xs text-muted">No results yet. Drop the .rpt and .out from a run to add them.</p>
            ) : (
              <ul className="m-0 list-none space-y-1 p-0 text-xs">
                {project.results.map((r, i) => (
                  <li key={r.id} className="flex items-center gap-2 text-fg-soft">
                    <FileText className="h-3.5 w-3.5 text-muted" aria-hidden />
                    <span>{[r.rptName, r.outName].filter(Boolean).join(' + ')}</span>
                    {r.outBuf && <span className="text-muted">{fmtSize(r.outBuf.byteLength)}</span>}
                    {i === 0 && <span className="rounded bg-accent/15 px-1.5 text-[10px] text-accent-soft">shown</span>}
                  </li>
                ))}
              </ul>
            )}
            {project.results.length > 1 && (
              <p className="mb-0 mt-2 text-[11px] text-muted">The newest results are shown. Compare any two under Results → Compare runs.</p>
            )}
          </section>
        )}

        <section className="mt-10" aria-labelledby="examples-h">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 id="examples-h" className="m-0 text-[15px] font-semibold text-fg">Examples</h2>
            {project && <span className="text-[11.5px] text-muted">Opening one replaces the model open now</span>}
          </div>
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
            {EXAMPLE_CARDS.map((x) => (
              <li key={x.key}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => startExample(x.key)}
                  className="group flex h-full w-full flex-col overflow-hidden rounded-xl border border-border bg-elevated text-left transition-[border-color,box-shadow] hover:border-accent/60 hover:shadow-[var(--shadow-panel)] disabled:opacity-60"
                >
                  <span className="relative block aspect-[2/1] w-full overflow-hidden border-b border-border bg-[#eef2f5]">
                    <img src={`${import.meta.env.BASE_URL}examples/thumbs/${x.thumb}.svg`} alt="" className="example-thumb h-full w-full object-cover" loading="lazy" />
                    {opening === x.key && (
                      <span className="absolute inset-0 flex items-center justify-center bg-elevated/70 text-[12.5px] font-medium text-fg">Opening…</span>
                    )}
                  </span>
                  <span className="flex flex-1 flex-col p-3.5">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-[14px] font-semibold text-fg group-hover:text-accent-soft">{x.title}</span>
                      <span className="shrink-0 text-[11.5px] text-muted">{x.size}</span>
                    </span>
                    <span className="text-[11.5px] text-muted">{x.place}</span>
                    <span className="mt-1.5 text-[12.5px] leading-relaxed text-fg-soft">{x.about}</span>
                    <span className="mt-2.5 flex flex-wrap gap-1.5">
                      {x.tags.map((t) => (
                        <span key={t} className="rounded-full bg-fg/[0.06] px-2 py-0.5 text-[11px] text-fg-soft">{t}</span>
                      ))}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="m-0 mt-2 text-[11px] text-muted">
            Bellinge data: <a className="underline hover:text-fg" href="https://doi.org/10.11583/DTU.c.5029124">Pedersen et al. (2021)</a>, CC BY 4.0.
          </p>
        </section>

        <section className="mt-6 flex flex-wrap items-center gap-4 rounded-xl border border-border bg-elevated p-4" aria-label="Model library">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fg/[0.06] text-fg-soft">
            <LibraryBig className="h-5 w-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-fg">Model library</span>
            <span className="block text-[12.5px] text-fg-soft">Search SWMM models kept on GitHub, including your own collections, and open one here.</span>
          </span>
          <Button variant="outline" onClick={() => navigate('/library')}>
            Browse the library
          </Button>
        </section>

        <section className="mt-10 grid gap-6 text-sm sm:grid-cols-2">
          <div>
            <h2 className="m-0 mb-1 text-sm font-semibold text-fg">In Saturday-SWMM Online</h2>
            <p className="m-0 text-fg-soft">
              Edit the model on the map, in tables or as text, with undo; scenarios that inherit, design storms and the
              scenario × storm run grid; run with EPA&nbsp;SWMM&nbsp;5.2; then peak results and playback, report tables,
              charts, profiles, run comparisons, saved versions, the Python console and project .zip files.
            </p>
          </div>
          <div>
            <h2 className="m-0 mb-1 text-sm font-semibold text-fg">In Saturday-SWMM Desktop</h2>
            <p className="m-0 text-fg-soft">
              2D flooding with OpenSWMM&nbsp;6, DEM and land-cover site data, Git, and models kept as files on your computer.
              Everything else works here too; what needs the desktop is shown greyed out. Free for Windows, or run it from source.{' '}
              <a href={DOWNLOAD_URL} className="text-accent-soft hover:underline">
                Get it
              </a>
            </p>
          </div>
        </section>
      </div>
    </div>
  )
}
