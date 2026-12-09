/**
 * "Topo" basemap: a quiet, printed-map look for presenting results. Cream paper,
 * sage woods and parks, pale slate water, thin white roads, a warm low-sun
 * hillshade and contour lines, with small, soft labels.
 *
 * Everything streams as tiles for the area on screen:
 * - roads, water, land cover and names: OpenFreeMap vector tiles (OpenStreetMap
 *   data, free, no key), styled here, so colours are ours rather than baked in;
 * - shading: MapLibre's hillshade over the same Terrarium elevation tiles as
 *   "Terrain shading", tinted warm;
 * - contours: traced in a web worker from those elevation tiles
 *   (maplibre-contour), so no contour data is downloaded.
 *
 * Nothing here runs per frame and there are no real-time shadows or 3D
 * buildings, so it costs about what a normal vector basemap does.
 */

import type { ExpressionSpecification, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl'
import maplibregl from 'maplibre-gl'
import mlcontour from 'maplibre-contour'
import { TERRAIN_TILES } from './terrain'

export const TOPO_TILES = 'https://tiles.openfreemap.org/planet'
export const TOPO_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
const TOPO_SOURCE = 'topo-omt'
const CONTOUR_SOURCE = 'topo-contour-src'

/** The palette, in one place so the Layers panel swatch and the map agree. */
export const TOPO = {
  paper: '#efebe1',
  sage: '#d6dfc6',
  sageLight: '#e2e7d4',
  water: '#b4c6cd',
  waterLine: '#9fb4bd',
  road: '#ffffff',
  roadCasing: '#ddd6c7',
  building: '#e4ded2',
  buildingLine: '#d4cbbb',
  contour: '#a7825c',
  label: '#6b655a',
  streetLabel: '#8f887b',
  waterLabel: '#6f8794',
  halo: '#f4f1ea',
} as const

/** Warm, low-sun hillshade tuned to sit on the cream paper. */
export const TOPO_HILLSHADE_PAINT = {
  'hillshade-shadow-color': '#5b4b36',
  'hillshade-highlight-color': '#fffcf2',
  'hillshade-accent-color': '#6e5e48',
  'hillshade-exaggeration': 0.55,
  'hillshade-illumination-direction': 300,
} as const

const FONT = ['Noto Sans Regular']

/** Width that grows with zoom: thin hairlines zoomed out, a few px up close. */
const zw = (stops: [number, number][]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.5], ['zoom'], ...stops.flat()] as ExpressionSpecification

const MAJOR = ['motorway', 'trunk', 'primary']
const MID = ['secondary', 'tertiary']
const MINOR = ['minor', 'service']

/** Base layers: drawn under the shading, the contours and everything else. */
function baseLayers(): LayerSpecification[] {
  const src = { source: TOPO_SOURCE }
  return [
    {
      id: 'topo-base-landcover',
      type: 'fill',
      ...src,
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'wetland']]],
      paint: { 'fill-color': TOPO.sage, 'fill-opacity': 0.85 },
    },
    {
      id: 'topo-base-grass',
      type: 'fill',
      ...src,
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland', 'scrub']]],
      paint: { 'fill-color': TOPO.sageLight, 'fill-opacity': 0.7 },
    },
    {
      id: 'topo-base-park',
      type: 'fill',
      ...src,
      'source-layer': 'park',
      paint: { 'fill-color': TOPO.sage, 'fill-opacity': 0.6 },
    },
    {
      id: 'topo-base-water',
      type: 'fill',
      ...src,
      'source-layer': 'water',
      paint: { 'fill-color': TOPO.water, 'fill-outline-color': TOPO.waterLine },
    },
    {
      id: 'topo-base-waterway',
      type: 'line',
      ...src,
      'source-layer': 'waterway',
      paint: { 'line-color': TOPO.water, 'line-width': zw([[10, 0.4], [16, 2.5]]) },
    },
    {
      id: 'topo-base-building',
      type: 'fill',
      ...src,
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-color': TOPO.building,
        'fill-outline-color': TOPO.buildingLine,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 0.9],
      },
    },
    {
      id: 'topo-base-road-casing',
      type: 'line',
      ...src,
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['in', ['get', 'class'], ['literal', [...MAJOR, ...MID]]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': TOPO.roadCasing, 'line-width': zw([[12, 1.6], [18, 16]]) },
    },
    {
      id: 'topo-base-road-minor',
      type: 'line',
      ...src,
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['in', ['get', 'class'], ['literal', MINOR]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': TOPO.road, 'line-width': zw([[12, 0.4], [18, 9]]), 'line-opacity': 0.95 },
    },
    {
      id: 'topo-base-road',
      type: 'line',
      ...src,
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', [...MAJOR, ...MID]]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': TOPO.road,
        'line-width': [
          'interpolate', ['exponential', 1.5], ['zoom'],
          8, ['match', ['get', 'class'], MAJOR, 0.6, 0.2],
          12, ['match', ['get', 'class'], MAJOR, 1.6, 1],
          18, ['match', ['get', 'class'], MAJOR, 14, 11],
        ] as ExpressionSpecification,
      },
    },
    {
      id: 'topo-base-rail',
      type: 'line',
      ...src,
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['==', ['get', 'class'], 'rail'],
      paint: { 'line-color': '#b9b2a4', 'line-width': 0.8, 'line-dasharray': [3, 2] },
    },
  ]
}

/** Contours and names: above the shading, still under the model. */
function overLayers(feet: boolean): LayerSpecification[] {
  const label = { 'text-font': FONT, 'text-allow-overlap': false } as const
  const halo = { 'text-halo-color': TOPO.halo, 'text-halo-width': 1.2, 'text-halo-blur': 0.5 } as const
  return [
    {
      id: 'topo-contour',
      type: 'line',
      source: CONTOUR_SOURCE,
      'source-layer': 'contours',
      minzoom: 11,
      paint: {
        'line-color': TOPO.contour,
        'line-width': ['match', ['get', 'level'], 1, 0.9, 0.5],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, ['match', ['get', 'level'], 1, 0.35, 0.15], 14, ['match', ['get', 'level'], 1, 0.6, 0.35]],
      },
    },
    {
      id: 'topo-contour-label',
      type: 'symbol',
      source: CONTOUR_SOURCE,
      'source-layer': 'contours',
      minzoom: 14,
      filter: ['>', ['get', 'level'], 0],
      layout: {
        ...label,
        'symbol-placement': 'line',
        'text-field': ['concat', ['number-format', ['get', 'ele'], {}], feet ? ' ft' : ' m'],
        'text-size': 9.5,
        'text-padding': 40,
      },
      paint: { 'text-color': TOPO.contour, ...halo },
    },
    {
      id: 'topo-label-water',
      type: 'symbol',
      source: TOPO_SOURCE,
      'source-layer': 'water_name',
      layout: { ...label, 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-size': 11.5, 'text-letter-spacing': 0.15 },
      paint: { 'text-color': TOPO.waterLabel, ...halo },
    },
    {
      id: 'topo-label-street',
      type: 'symbol',
      source: TOPO_SOURCE,
      'source-layer': 'transportation_name',
      minzoom: 14,
      layout: { ...label, 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-size': 10, 'text-padding': 8 },
      paint: { 'text-color': TOPO.streetLabel, ...halo },
    },
    {
      id: 'topo-label-place',
      type: 'symbol',
      source: TOPO_SOURCE,
      'source-layer': 'place',
      filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village', 'suburb', 'neighbourhood', 'quarter']]],
      layout: {
        ...label,
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-size': ['match', ['get', 'class'], ['city', 'town'], 14, 11],
        'text-letter-spacing': ['match', ['get', 'class'], ['city', 'town'], 0.06, 0.12],
        'text-transform': ['match', ['get', 'class'], ['city', 'town'], 'none', 'uppercase'],
        'text-max-width': 8,
      },
      paint: { 'text-color': TOPO.label, ...halo },
    },
  ]
}

/** The Topo layers in draw order (base, then contours and names). Exported for tests. */
export function topoLayers(feet: boolean): LayerSpecification[] {
  return [...baseLayers(), ...overLayers(feet)]
}

/** Every layer this module adds, for hiding and for keeping the shading in between. */
export const TOPO_BASE_LAYER = /^topo-base-/
const ALL_IDS = [...baseLayers(), ...overLayers(false)].map((l) => l.id)

let dem: InstanceType<typeof mlcontour.DemSource> | null = null
function contourTiles(feet: boolean): string {
  if (!dem) {
    dem = new mlcontour.DemSource({ url: TERRAIN_TILES, encoding: 'terrarium', maxzoom: 13, worker: true, cacheSize: 64 })
    dem.setupMaplibre(maplibregl)
  }
  return dem.contourProtocolUrl({
    multiplier: feet ? 3.28084 : 1,
    // zoom: [minor, major] interval, in feet or metres
    thresholds: feet
      ? { 11: [50, 250], 12: [20, 100], 14: [10, 50], 15: [5, 25] }
      : { 11: [20, 100], 12: [10, 50], 14: [5, 25], 15: [2, 10] },
    contourLayer: 'contours',
    elevationKey: 'ele',
    levelKey: 'level',
  })
}

/**
 * Show or hide the Topo basemap. Base layers go right under `before` (the first
 * model layer); contours and names go above the shading but still under it.
 */
export function syncTopo(map: MapLibreMap, on: boolean, before: string | undefined, feet: boolean) {
  if (!on) {
    for (const id of ALL_IDS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none')
    return
  }
  if (!map.getSource(TOPO_SOURCE)) map.addSource(TOPO_SOURCE, { type: 'vector', url: TOPO_TILES, attribution: TOPO_ATTRIBUTION })
  // Contour units follow the model: rebuild the source if they changed.
  const wantUrl = contourTiles(feet)
  const cur = map.getSource(CONTOUR_SOURCE) as { tiles?: string[] } | undefined
  if (cur && cur.tiles?.[0] !== wantUrl) {
    for (const id of ['topo-contour', 'topo-contour-label']) if (map.getLayer(id)) map.removeLayer(id)
    map.removeSource(CONTOUR_SOURCE)
  }
  if (!map.getSource(CONTOUR_SOURCE)) map.addSource(CONTOUR_SOURCE, { type: 'vector', tiles: [wantUrl], maxzoom: 15 })
  if (!map.getStyle()?.glyphs) map.setGlyphs('https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf')
  const anchor = before && map.getLayer(before) ? before : undefined
  for (const layer of [...baseLayers(), ...overLayers(feet)]) {
    if (!map.getLayer(layer.id)) map.addLayer(layer, anchor)
    else {
      map.setLayoutProperty(layer.id, 'visibility', 'visible')
      map.moveLayer(layer.id, anchor)
    }
  }
}
