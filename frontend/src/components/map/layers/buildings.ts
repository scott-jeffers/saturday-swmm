/**
 * Look of the 3D buildings reference layer (OpenFreeMap's OpenMapTiles
 * "building" layer, extruded). All options are paint and zoom-range settings on
 * the one fill-extrusion layer, so none of them costs extra draw calls.
 */

import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl'

export type BuildingDistance = 'near' | 'medium' | 'far'
export type BuildingColour = 'plain' | 'height' | 'glass'

export type BuildingStyle = {
  /** 0.1 to 1. */
  opacity: number
  /** How far out buildings load: zoomed out further means more tiles. */
  distance: BuildingDistance
  /** Plain massing, shaded by height, or pale glass. */
  colour: BuildingColour
  /** Height multiplier, for flat towns. */
  height: number
}

export const DEFAULT_BUILDING_STYLE: BuildingStyle = { opacity: 0.65, distance: 'medium', colour: 'plain', height: 1 }

export const BUILDING_DISTANCES: { id: BuildingDistance; label: string; hint: string }[] = [
  { id: 'near', label: 'Near', hint: 'Only close up: lightest' },
  { id: 'medium', label: 'Medium', hint: 'From neighbourhood zoom' },
  { id: 'far', label: 'Far', hint: 'Out to district zoom: more tiles' },
]
export const BUILDING_COLOURS: { id: BuildingColour; label: string }[] = [
  { id: 'plain', label: 'Plain' },
  { id: 'height', label: 'By height' },
  { id: 'glass', label: 'Glass' },
]
export const BUILDING_HEIGHTS = [1, 1.5, 2] as const

/** Zoom at which buildings start to fade in, and are fully shown. */
export const DISTANCE_ZOOM: Record<BuildingDistance, [number, number]> = {
  near: [14.5, 15.5],
  medium: [13, 14.5],
  far: [12, 13],
}

/** Parse a saved style, falling back to the defaults for anything missing or odd. */
export function parseBuildingStyle(raw: string | null | undefined): BuildingStyle {
  try {
    const v = JSON.parse(raw ?? '{}') as Partial<BuildingStyle>
    const d = DEFAULT_BUILDING_STYLE
    return {
      opacity: typeof v.opacity === 'number' && v.opacity >= 0.1 && v.opacity <= 1 ? v.opacity : d.opacity,
      distance: BUILDING_DISTANCES.some((x) => x.id === v.distance) ? (v.distance as BuildingDistance) : d.distance,
      colour: BUILDING_COLOURS.some((x) => x.id === v.colour) ? (v.colour as BuildingColour) : d.colour,
      height: (BUILDING_HEIGHTS as readonly number[]).includes(v.height as number) ? (v.height as number) : d.height,
    }
  } catch {
    return DEFAULT_BUILDING_STYLE
  }
}

function colourExpr(style: BuildingStyle, light: boolean): string | ExpressionSpecification {
  const h = ['coalesce', ['get', 'render_height'], 6] as ExpressionSpecification
  if (style.colour === 'height') {
    return light
      ? (['interpolate', ['linear'], h, 0, '#e7e2d8', 20, '#cfc6b6', 60, '#a99c87', 150, '#7d705e'] as ExpressionSpecification)
      : (['interpolate', ['linear'], h, 0, '#334155', 20, '#3f4f66', 60, '#53698a', 150, '#7391bb'] as ExpressionSpecification)
  }
  if (style.colour === 'glass') return light ? '#dbe7ef' : '#3b5570'
  return light ? '#d6d3d1' : '#334155'
}

/** Paint for the buildings layer. `faint` is for 3D pipes, where the network must show through. */
export function buildingPaint(style: BuildingStyle, light: boolean, faint: boolean) {
  const [z0, z1] = DISTANCE_ZOOM[style.distance]
  const opacity = faint ? Math.min(style.opacity, 0.16) : style.colour === 'glass' ? Math.min(style.opacity, 0.45) : style.opacity
  const k = style.height
  return {
    'fill-extrusion-height': ['*', k, ['coalesce', ['get', 'render_height'], 6]] as ExpressionSpecification,
    'fill-extrusion-base': ['*', k, ['coalesce', ['get', 'render_min_height'], 0]] as ExpressionSpecification,
    'fill-extrusion-color': colourExpr(style, light),
    'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], z0, 0, z1, opacity] as ExpressionSpecification,
    // Glass reads as flat panes; solid massing keeps the soft darkening toward the ground.
    'fill-extrusion-vertical-gradient': style.colour !== 'glass',
  }
}

/** The zoom the buildings layer starts loading tiles at. */
export function buildingMinZoom(style: BuildingStyle): number {
  return DISTANCE_ZOOM[style.distance][0]
}

/** Apply a style to an existing buildings layer. */
export function applyBuildingStyle(map: MapLibreMap, id: string, style: BuildingStyle, light: boolean, faint: boolean) {
  if (!map.getLayer(id)) return
  for (const [k, v] of Object.entries(buildingPaint(style, light, faint))) map.setPaintProperty(id, k, v)
  map.setLayerZoomRange(id, buildingMinZoom(style), 24)
}
