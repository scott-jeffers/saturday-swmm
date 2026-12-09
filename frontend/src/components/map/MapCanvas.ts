/**
 * MapLibre map bootstrap helpers (style + camera shell).
 * NetworkMap owns the instance; this module keeps init style definitions shared.
 */

import type { StyleSpecification } from 'maplibre-gl'

/** `custom`: an XYZ or WMS tile URL the user gives (see NetworkMap customTilesUrl). */
export type BasemapMode = 'projected' | 'osm' | 'topo' | 'light' | 'dark' | 'satellite' | 'hybrid' | 'custom'
/** What the map draws: "None" (projected) follows the app theme. */
export type MapBackground = BasemapMode | 'projected-light'
/** "None" in light mode. */
export const BLANK_LIGHT = '#eef1f5'
export const BLANK_DARK = '#0b1220'

export function effectiveBasemap(basemap: BasemapMode, theme: 'light' | 'dark'): MapBackground {
  return basemap === 'projected' && theme === 'light' ? 'projected-light' : basemap
}

/** Esri's free light and dark grey canvas basemaps (no key; tiles to z16, overzoomed beyond). */
export const CARTO_TILES: Record<'light' | 'dark', string[]> = {
  light: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
  dark: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
}
export const CARTO_ATTRIBUTION = 'Esri, HERE, Garmin, © OpenStreetMap contributors'
export const CANVAS_MAXZOOM = 16

/** Paper colour of the Topo basemap (its layers are added by layers/topo.ts). */
export const TOPO_PAPER = '#efebe1'

/**
 * Esri World Imagery: sub-metre aerial imagery in most US cities, free with attribution.
 * Tiles go to z19 in cities; past that MapLibre overzooms instead of showing Esri's
 * "Map data not yet available" placeholder.
 */
export const ESRI_IMAGERY = {
  type: 'raster' as const,
  tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
  tileSize: 256,
  maxzoom: 19,
  attribution: '© Esri, Maxar, Earthstar Geographics',
}
/** Hybrid: roads and street names over the imagery. */
export const ESRI_ROADS = {
  type: 'raster' as const,
  tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'],
  tileSize: 256,
  maxzoom: 19,
  attribution: '© Esri',
}
/** Hybrid: place names and boundaries over the imagery. */
export const ESRI_LABELS = {
  type: 'raster' as const,
  tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
  tileSize: 256,
  maxzoom: 19,
  attribution: '© Esri',
}

export function emptyStyle(basemap: MapBackground): StyleSpecification {
  if (basemap === 'topo') {
    return { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': TOPO_PAPER } }] }
  }
  if (basemap === 'light' || basemap === 'dark') {
    const id = `canvas-${basemap}`
    return {
      version: 8,
      sources: { [id]: { type: 'raster', tiles: CARTO_TILES[basemap], tileSize: 256, maxzoom: CANVAS_MAXZOOM, attribution: CARTO_ATTRIBUTION } },
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': basemap === 'light' ? '#f2f3f0' : '#0e0e10' } },
        { id, type: 'raster', source: id },
      ],
    }
  }
  if (basemap === 'osm') {
    return {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: [
            'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
            'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
            'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png',
          ],
          tileSize: 256,
          attribution: '© OpenStreetMap',
        },
      },
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': '#dbe4ee' } },
        { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-opacity': 0.9 } },
      ],
    }
  }
  if (basemap === 'satellite' || basemap === 'hybrid') {
    const refs = basemap === 'hybrid'
    return {
      version: 8,
      sources: {
        'esri-imagery': ESRI_IMAGERY,
        ...(refs ? { 'esri-roads': ESRI_ROADS, 'esri-labels': ESRI_LABELS } : {}),
      },
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': '#0b1220' } },
        { id: 'esri-imagery', type: 'raster', source: 'esri-imagery', paint: { 'raster-opacity': 1 } },
        ...(refs
          ? ([
              { id: 'esri-roads', type: 'raster', source: 'esri-roads', paint: { 'raster-opacity': 0.9 } },
              { id: 'esri-labels', type: 'raster', source: 'esri-labels', paint: { 'raster-opacity': 0.95 } },
            ] as StyleSpecification['layers'])
          : []),
      ],
    }
  }
  return {
    version: 8,
    sources: {},
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': basemap === 'projected-light' ? BLANK_LIGHT : BLANK_DARK } },
    ],
  }
}

export function isLightBasemap(basemap: MapBackground): boolean {
  return basemap === 'osm' || basemap === 'topo' || basemap === 'light' || basemap === 'satellite' || basemap === 'hybrid' || basemap === 'custom' || basemap === 'projected-light'
}
