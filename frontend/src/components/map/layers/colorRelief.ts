/**
 * Colour for terrain shading: the ground tinted by its height with a colour
 * ramp (low green to high brown and white, and others), under the grey shading,
 * like a hypsometric relief map.
 *
 * MapLibre 4 has no colour-relief layer, so the same free Terrarium elevation
 * tiles the shading uses are read through a small `relief://` protocol that
 * colours each tile as it streams in. The ramp is stretched over the heights in
 * view (2nd to 98th percentile) when it is turned on, so a flat town and a
 * mountain valley both use the whole ramp; it is stretched again after a large
 * zoom or a move to somewhere else.
 */

import { addProtocol, type Map as MapLibreMap, type RasterTileSource } from 'maplibre-gl'

export type ReliefRampId = 'grey' | 'terrain' | 'earth' | 'viridis' | 'spectral'

/** Ramps offered for terrain shading; grey is the plain shading with no colour. */
export const RELIEF_RAMPS: { id: ReliefRampId; name: string; stops: string[] }[] = [
  { id: 'grey', name: 'Grey', stops: [] },
  { id: 'terrain', name: 'Terrain', stops: ['#3d8b4f', '#8fbf68', '#e6dc90', '#c89a5e', '#946c4e', '#f4f1ec'] },
  { id: 'earth', name: 'Earth', stops: ['#2f5446', '#6f8f5b', '#c4b07c', '#efe3c6'] },
  { id: 'viridis', name: 'Viridis', stops: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'] },
  { id: 'spectral', name: 'Blue to red', stops: ['#2c7bb6', '#abd9e9', '#ffffbf', '#fdae61', '#d7191c'] },
]
export const DEFAULT_RELIEF_RAMP: ReliefRampId = 'grey'

export function isReliefRamp(v: string | null | undefined): v is ReliefRampId {
  return RELIEF_RAMPS.some((r) => r.id === v)
}

export const RELIEF_SOURCE = 'terrain-relief-src'
export const RELIEF_LAYER = 'terrain-relief'
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
const MAXZOOM = 15

// --------------------------------------------------------------- colouring

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** 256 RGB colours along a ramp. */
export function rampTable(stops: string[]): Uint8Array {
  const out = new Uint8Array(256 * 3)
  const rgb = stops.map(hexRgb)
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (rgb.length - 1)
    const k = Math.min(rgb.length - 2, Math.floor(t))
    const f = t - k
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(rgb[k]![c]! * (1 - f) + rgb[k + 1]![c]! * f)
  }
  return out
}

/** Terrarium heights (m) of RGBA pixels. */
export function terrariumHeights(px: Uint8ClampedArray): Float32Array {
  const h = new Float32Array(px.length / 4)
  for (let i = 0; i < h.length; i++) h[i] = px[i * 4]! * 256 + px[i * 4 + 1]! + px[i * 4 + 2]! / 256 - 32768
  return h
}

/** Colour RGBA pixels in place by height, `lo`..`hi` stretched over the ramp. */
export function colourByHeight(px: Uint8ClampedArray, table: Uint8Array, lo: number, hi: number) {
  const h = terrariumHeights(px)
  const span = hi - lo || 1
  for (let i = 0; i < h.length; i++) {
    const k = Math.max(0, Math.min(255, Math.round(((h[i]! - lo) / span) * 255))) * 3
    px[i * 4] = table[k]!
    px[i * 4 + 1] = table[k + 1]!
    px[i * 4 + 2] = table[k + 2]!
    px[i * 4 + 3] = 255
  }
}

/** The 2nd and 98th percentile of heights, widened to at least 10 m. */
export function heightRange(heights: ArrayLike<number>): [number, number] | null {
  const v = Array.from(heights).filter((x) => Number.isFinite(x) && x > -1000 && x < 9000)
  if (!v.length) return null
  v.sort((a, b) => a - b)
  let lo = v[Math.floor(v.length * 0.02)]!
  let hi = v[Math.min(v.length - 1, Math.floor(v.length * 0.98))]!
  if (hi - lo < 10) {
    const mid = (hi + lo) / 2
    lo = mid - 5
    hi = mid + 5
  }
  return [Math.round(lo), Math.round(hi)]
}

async function tilePixels(url: string, signal?: AbortSignal): Promise<{ img: ImageData; px: Uint8ClampedArray; w: number; h: number }> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error(`Elevation tile ${r.status}`)
  const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const canvas = new OffscreenCanvas(bmp.width, bmp.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { img, px: img.data, w: canvas.width, h: canvas.height }
}

// ---------------------------------------------------------------- protocol

const tables = new Map<string, Uint8Array>()
let registered = false

function registerProtocol() {
  if (registered) return
  registered = true
  // relief://{z}/{x}/{y}?ramp=terrain&lo=600&hi=1300
  addProtocol('relief', async (params, abort) => {
    const m = /^relief:\/\/(\d+)\/(\d+)\/(\d+)\?(.*)$/.exec(params.url)
    if (!m) throw new Error(`Bad relief tile ${params.url}`)
    const q = new URLSearchParams(m[4])
    const ramp = RELIEF_RAMPS.find((r) => r.id === q.get('ramp'))
    if (!ramp || !ramp.stops.length) throw new Error('Unknown colour ramp')
    let table = tables.get(ramp.id)
    if (!table) tables.set(ramp.id, (table = rampTable(ramp.stops)))
    const url = TERRARIUM.replace('{z}', m[1]!).replace('{x}', m[2]!).replace('{y}', m[3]!)
    const { img, px, w, h } = await tilePixels(url, abort.signal)
    colourByHeight(px, table, Number(q.get('lo')), Number(q.get('hi')))
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d')!.putImageData(img, 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return { data: await blob.arrayBuffer() }
  })
}

// ------------------------------------------------------------- the range

function lngToX(lng: number, z: number) {
  return ((lng + 180) / 360) * 2 ** z
}
function latToY(lat: number, z: number) {
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z
}

/** Heights in a lon/lat box, read from a few coarse elevation tiles: the ramp's [low, high]. */
export async function viewHeightRange(box: [number, number, number, number]): Promise<[number, number] | null> {
  const [w, s, e, n] = box
  // The finest zoom at which the box spans at most 3×3 tiles.
  let z = 12
  while (z > 0 && (Math.floor(lngToX(e, z)) - Math.floor(lngToX(w, z)) + 1) * (Math.floor(latToY(s, z)) - Math.floor(latToY(n, z)) + 1) > 9) z--
  const x0 = lngToX(w, z)
  const x1 = lngToX(e, z)
  const y0 = latToY(n, z)
  const y1 = latToY(s, z)
  const jobs: Promise<number[]>[] = []
  for (let tx = Math.floor(x0); tx <= Math.floor(x1); tx++) {
    for (let ty = Math.floor(y0); ty <= Math.floor(y1); ty++) {
      const url = TERRARIUM.replace('{z}', String(z)).replace('{x}', String(tx)).replace('{y}', String(ty))
      jobs.push(
        tilePixels(url)
          .then(({ px, w: tw, h: th }) => {
            const hts = terrariumHeights(px)
            const out: number[] = []
            // Only the part of the tile inside the box, every other pixel.
            for (let j = 0; j < th; j += 2) {
              const fy = ty + j / th
              if (fy < y0 || fy > y1) continue
              for (let i = 0; i < tw; i += 2) {
                const fx = tx + i / tw
                if (fx >= x0 && fx <= x1) out.push(hts[j * tw + i]!)
              }
            }
            return out
          })
          .catch(() => []),
      )
    }
  }
  return heightRange((await Promise.all(jobs)).flat())
}

// ------------------------------------------------------------------- layer

type ReliefState = {
  ramp: ReliefRampId
  range?: [number, number]
  /** The view the range was read from: [w, s, e, n] and zoom. */
  fitBox?: [number, number, number, number]
  fitZoom?: number
  busy?: boolean
  detach?: () => void
  place?: () => void
}
const stateOf = (map: MapLibreMap): ReliefState => ((map as unknown as { __relief?: ReliefState }).__relief ??= { ramp: 'grey' })

function viewBox(map: MapLibreMap): [number, number, number, number] {
  const b = map.getBounds()
  return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
}

function tilesUrl(ramp: ReliefRampId, [lo, hi]: [number, number]) {
  return `relief://{z}/{x}/{y}?ramp=${ramp}&lo=${lo}&hi=${hi}`
}

function draw(map: MapLibreMap, st: ReliefState) {
  if (!st.range || st.ramp === 'grey') return
  const url = tilesUrl(st.ramp, st.range)
  const src = map.getSource(RELIEF_SOURCE) as RasterTileSource | undefined
  if (!src) {
    map.addSource(RELIEF_SOURCE, { type: 'raster', tiles: [url], tileSize: 256, maxzoom: MAXZOOM })
  } else if (src.tiles?.[0] !== url) {
    src.setTiles([url])
  }
  if (!map.getLayer(RELIEF_LAYER)) {
    map.addLayer({ id: RELIEF_LAYER, type: 'raster', source: RELIEF_SOURCE, paint: { 'raster-opacity': 0.75, 'raster-fade-duration': 0 } })
  }
  map.setLayoutProperty(RELIEF_LAYER, 'visibility', 'visible')
  st.place?.()
}

/** Read the heights in view and (re)draw the colour. */
async function fit(map: MapLibreMap, st: ReliefState) {
  if (st.busy) return
  st.busy = true
  const box = viewBox(map)
  const zoom = map.getZoom()
  try {
    const range = await viewHeightRange(box)
    if (range) {
      st.range = range
      st.fitBox = box
      st.fitZoom = zoom
    }
  } finally {
    st.busy = false
  }
  if (st.ramp !== 'grey' && map.getStyle()) draw(map, st)
}

/** Whether the view has moved far enough from the one the range came from to stretch again. */
function farFrom(map: MapLibreMap, st: ReliefState): boolean {
  if (!st.fitBox || st.fitZoom == null) return true
  if (Math.abs(map.getZoom() - st.fitZoom) > 1.5) return true
  const c = map.getCenter()
  const [w, s, e, n] = st.fitBox
  return c.lng < w || c.lng > e || c.lat < s || c.lat > n
}

/**
 * Colour the ground by height under the terrain shading, or take the colour
 * away (`ramp` grey). `place` puts the colour layer where it belongs in the stack.
 */
export function syncColorRelief(map: MapLibreMap, ramp: ReliefRampId, place: () => void) {
  const st = stateOf(map)
  st.place = place
  if (ramp === 'grey') {
    st.ramp = ramp
    st.detach?.()
    st.detach = undefined
    if (map.getLayer(RELIEF_LAYER)) map.setLayoutProperty(RELIEF_LAYER, 'visibility', 'none')
    return
  }
  registerProtocol()
  st.ramp = ramp
  if (!st.detach) {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onMoveEnd = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (st.ramp !== 'grey' && farFrom(map, st)) void fit(map, st)
      }, 600)
    }
    map.on('moveend', onMoveEnd)
    st.detach = () => {
      if (timer) clearTimeout(timer)
      map.off('moveend', onMoveEnd)
    }
  }
  if (st.range && !farFrom(map, st)) draw(map, st)
  else void fit(map, st)
}
