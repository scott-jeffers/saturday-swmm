/**
 * Ground elevation on the map, like Google Maps' Terrain view: a shaded-relief
 * layer under the model, and 3D terrain that rises when the map is tilted.
 *
 * Both read free Terrarium elevation tiles (AWS Open Data, no key) that stream
 * in only for the area on screen, so nothing is preloaded and the model file
 * does not change. Both are off until the user turns them on.
 */

import { LngLat, MercatorCoordinate, type Map as MapLibreMap } from 'maplibre-gl'
import { RELIEF_LAYER, syncColorRelief, type ReliefRampId } from './colorRelief'

export const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
export const TERRAIN_ATTRIBUTION =
  '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain: Mapzen, USGS, others</a>'
/** Terrarium tiles stop at z15 (about 5 m per pixel at mid latitudes); MapLibre overzooms past it. */
const TERRAIN_MAXZOOM = 15

/** Separate sources for the shading and the 3D surface, as MapLibre recommends. */
export const HILLSHADE_SOURCE = 'terrain-hillshade-dem'
export const TERRAIN_SOURCE = 'terrain-dem'
export const HILLSHADE_LAYER = 'terrain-hillshade'

/** Heights offered for 3D terrain: towns are flat, so a little lift helps. */
export const TERRAIN_EXAGGERATIONS = [1, 1.5, 2, 3] as const
export const DEFAULT_TERRAIN_EXAGGERATION = 1.5

function ensureDem(map: MapLibreMap, id: string) {
  if (map.getSource(id)) return
  map.addSource(id, {
    type: 'raster-dem',
    tiles: [TERRAIN_TILES],
    tileSize: 256,
    maxzoom: TERRAIN_MAXZOOM,
    encoding: 'terrarium',
    attribution: TERRAIN_ATTRIBUTION,
  })
}

/** Basemap and raster backgrounds sit under the shading; everything else sits above it. */
const UNDER_SHADING = /^(background|osm|esri-imagery|canvas-.*|custom-tiles|bg-dem-.*|bg-tile-.*|topo-base-.*|terrain-relief)$/
/** The basemap's own picture: the height colour sits right above it, under the raster backgrounds. */
const BASEMAP_PICTURE = /^(background|osm|esri-imagery|canvas-.*|custom-tiles|topo-base-.*)$/

/** Keep the height colour right above the basemap picture (under its road and place labels, and under aerial photos). */
export function placeRelief(map: MapLibreMap) {
  if (!map.getLayer(RELIEF_LAYER)) return
  const ids = map.getLayersOrder().filter((id) => id !== RELIEF_LAYER)
  const before = ids.find((id) => !BASEMAP_PICTURE.test(id))
  const order = map.getLayersOrder()
  const next = order[order.indexOf(RELIEF_LAYER) + 1]
  if (next !== before) map.moveLayer(RELIEF_LAYER, before)
}

/** Keep the shading right above the basemap and the raster backgrounds, under the model. */
export function placeHillshade(map: MapLibreMap) {
  if (!map.getLayer(HILLSHADE_LAYER)) return
  const ids = map.getLayersOrder()
  const at = ids.indexOf(HILLSHADE_LAYER)
  // The first layer, other than the shading itself, that belongs above it.
  let before: string | undefined
  let lastUnder = -1
  ids.forEach((id, i) => {
    if (id === HILLSHADE_LAYER) return
    if (UNDER_SHADING.test(id)) lastUnder = i
  })
  for (let i = lastUnder + 1; i < ids.length; i++) {
    if (ids[i] !== HILLSHADE_LAYER) {
      before = ids[i]
      break
    }
  }
  const wantAt = before ? ids.indexOf(before) - (at < ids.indexOf(before) ? 1 : 0) : ids.length - 1
  if (at !== wantAt) map.moveLayer(HILLSHADE_LAYER, before)
}

/**
 * Shaded relief under the model, tuned for light or dark basemaps (or the Topo
 * basemap's warm paint), with the ground coloured by height under it when a
 * colour ramp other than grey is picked.
 */
export function syncHillshade(
  map: MapLibreMap,
  on: boolean,
  light: boolean,
  warm?: Record<string, string | number>,
  ramp: ReliefRampId = 'grey',
  relief: Parameters<typeof syncColorRelief>[3] = {},
) {
  syncColorRelief(
    map,
    on ? ramp : 'grey',
    () => {
      placeRelief(map)
      placeHillshade(map)
    },
    relief,
  )
  if (!on) {
    if (map.getLayer(HILLSHADE_LAYER)) map.setLayoutProperty(HILLSHADE_LAYER, 'visibility', 'none')
    return
  }
  ensureDem(map, HILLSHADE_SOURCE)
  const neutral = light
    ? { 'hillshade-shadow-color': '#3f3a30', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#5a5446', 'hillshade-exaggeration': 0.45 }
    : { 'hillshade-shadow-color': '#000000', 'hillshade-highlight-color': '#cbd5e1', 'hillshade-accent-color': '#0f172a', 'hillshade-exaggeration': 0.5 }
  const paint: Record<string, string | number> = { 'hillshade-illumination-direction': 335, ...(warm ?? neutral) }
  if (!map.getLayer(HILLSHADE_LAYER)) {
    map.addLayer({ id: HILLSHADE_LAYER, type: 'hillshade', source: HILLSHADE_SOURCE, paint: paint as never })
  } else {
    map.setLayoutProperty(HILLSHADE_LAYER, 'visibility', 'visible')
    for (const [k, v] of Object.entries(paint)) map.setPaintProperty(HILLSHADE_LAYER, k, v)
  }
  placeHillshade(map)
}

/** 3D terrain: the ground rises when the map is tilted. */
export function syncTerrain(map: MapLibreMap, on: boolean, exaggeration: number) {
  const current = map.getTerrain()
  if (!on) {
    if (current) map.setTerrain(null)
    return
  }
  ensureDem(map, TERRAIN_SOURCE)
  if (!current || current.source !== TERRAIN_SOURCE || current.exaggeration !== exaggeration) {
    map.setTerrain({ source: TERRAIN_SOURCE, exaggeration })
  }
}

// ---------------------------------------------------------------------------
// Ground heights for things MapLibre doesn't drape itself (the 2D mesh custom
// layer and the canvas flow overlays). These read MapLibre's own terrain, so
// they sit exactly where the drawn ground is.

type TerrainLike = { getElevationForLngLatZoom(ll: LngLat, zoom: number): number }
type TransformLike = { tileZoom: number; elevation: number; worldSize: number; pixelMatrix3D: ArrayLike<number> }

function terrainOf(map: MapLibreMap): TerrainLike | null {
  return (map as unknown as { terrain?: TerrainLike | null }).terrain ?? null
}
function transformOf(map: MapLibreMap): TransformLike {
  return (map as unknown as { transform: TransformLike }).transform
}

/** Whether 3D terrain is on. */
export function hasTerrain(map: MapLibreMap): boolean {
  return terrainOf(map) != null
}

/** The camera's ground height (m, as drawn) that custom-layer matrices leave out. */
export function cameraGround(map: MapLibreMap): number {
  return terrainOf(map) ? transformOf(map).elevation : 0
}

/** Ground height (m, exaggerated as drawn) under a point; 0 without terrain or before its tile loads. */
export function groundAt(map: MapLibreMap, lng: number, lat: number): number {
  const t = terrainOf(map)
  if (!t) return 0
  return t.getElevationForLngLatZoom(new LngLat(lng, lat), transformOf(map).tileZoom)
}

/** Screen point of a place at a known ground height: map.project without the per-call terrain lookup. */
export function projectAt(map: MapLibreMap, lng: number, lat: number, ground: number): { x: number; y: number } {
  const tr = transformOf(map)
  const mc = MercatorCoordinate.fromLngLat({ lng, lat })
  const x = mc.x * tr.worldSize
  const y = mc.y * tr.worldSize
  const m = tr.pixelMatrix3D
  const w = m[3] * x + m[7] * y + m[11] * ground + m[15]
  return { x: (m[0] * x + m[4] * y + m[8] * ground + m[12]) / w, y: (m[1] * x + m[5] * y + m[9] * ground + m[13]) / w }
}

/**
 * Ground heights over a box, sampled once on a grid and read back bilinearly:
 * a citywide mesh has far more corners than the terrain has pixels, so this
 * keeps a full re-sample to a few tens of milliseconds.
 */
export function groundGrid(
  map: MapLibreMap,
  bbox: [number, number, number, number],
  maxCells = 256,
): ((lng: number, lat: number) => number) | null {
  const t = terrainOf(map)
  if (!t) return null
  const [w, s, e, n] = bbox
  const zoom = transformOf(map).tileZoom
  const midLat = (s + n) / 2
  // Terrain pixels at this tile zoom, in metres, and the box size in metres.
  const demRes = (40075016.686 * Math.cos((midLat * Math.PI) / 180)) / (256 * 2 ** Math.min(zoom, TERRAIN_MAXZOOM))
  const widthM = (e - w) * 111320 * Math.cos((midLat * Math.PI) / 180)
  const heightM = (n - s) * 110540
  const nx = Math.max(2, Math.min(maxCells, Math.ceil(widthM / demRes) + 1))
  const ny = Math.max(2, Math.min(maxCells, Math.ceil(heightM / demRes) + 1))
  const dx = (e - w) / (nx - 1 || 1)
  const dy = (n - s) / (ny - 1 || 1)
  const grid = new Float32Array(nx * ny)
  const ll = new LngLat(0, 0)
  for (let j = 0; j < ny; j++) {
    ll.lat = s + j * dy
    for (let i = 0; i < nx; i++) {
      ll.lng = w + i * dx
      grid[j * nx + i] = t.getElevationForLngLatZoom(ll, zoom)
    }
  }
  // A cell whose tile hasn't streamed in yet reads exactly 0: give it the loaded
  // cells' mean, so a half-loaded view doesn't pull the water down into curtains.
  let sum = 0
  let cnt = 0
  for (let i = 0; i < grid.length; i++) if (grid[i] !== 0) (sum += grid[i]), cnt++
  if (cnt > 0 && cnt < grid.length) {
    const mean = sum / cnt
    for (let i = 0; i < grid.length; i++) if (grid[i] === 0) grid[i] = mean
  }
  return (lng, lat) => {
    const fx = Math.min(nx - 1.0001, Math.max(0, (lng - w) / (dx || 1)))
    const fy = Math.min(ny - 1.0001, Math.max(0, (lat - s) / (dy || 1)))
    const i = Math.floor(fx)
    const j = Math.floor(fy)
    const tx = fx - i
    const ty = fy - j
    const a = grid[j * nx + i]
    const b = grid[j * nx + i + 1]
    const c = grid[(j + 1) * nx + i]
    const d = grid[(j + 1) * nx + i + 1]
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
  }
}

/**
 * Call `cb` (at most every `ms`, and once more after the last change) while
 * terrain is on and its tiles, height or zoom level change, so cached ground
 * heights can be refreshed as tiles stream in. Returns a detach.
 */
export function onGroundChange(map: MapLibreMap, cb: () => void, ms = 400): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let again = false
  let zoom = NaN
  const run = () => {
    timer = null
    again = false
    if (hasTerrain(map)) cb()
    // Changes while waiting (more tiles, or a tile that landed before it was drawn): once more.
    if (again) fire()
  }
  function fire() {
    if (timer) {
      again = true
      return
    }
    timer = setTimeout(run, ms)
  }
  const onData = (e: { sourceId?: string; tile?: unknown }) => {
    if (e.sourceId === TERRAIN_SOURCE && e.tile) fire()
  }
  const onMoveEnd = () => {
    const z = transformOf(map).tileZoom
    if (z !== zoom) {
      zoom = z
      fire()
    }
  }
  map.on('sourcedata', onData)
  map.on('moveend', onMoveEnd)
  map.on('terrain', fire)
  // Terrain may have just been turned on: its tiles arrive after this call.
  fire()
  return () => {
    if (timer) clearTimeout(timer)
    map.off('sourcedata', onData)
    map.off('moveend', onMoveEnd)
    map.off('terrain', fire)
  }
}
