/**
 * The small readout in the map's bottom-right corner: ground elevation under
 * the pointer and, where the 2D surface has results, the water depth and
 * water-surface elevation of the cell under it at the time shown.
 *
 * Kept light on purpose: ground comes from the same free Terrarium elevation
 * tiles as terrain shading (fetched one tile at a time for where the pointer
 * is, then cached), and the cell is found through a coarse grid index built
 * once per mesh, so a 185k-cell mesh costs a few cells' tests per move.
 */

import type { FeatureCollection } from 'geojson'
import type { CompactMeshWgs } from '../../lib/meshGeoJson'
import { pointInTriangle } from '../../lib/pickTriangle'
import { fetchTilePixels } from './layers/terrariumPixels'

// ---------------------------------------------------------------------------
// Ground from Terrarium tiles

const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
/** Terrarium tiles stop at z15 (about 5 m a pixel). */
const MAX_TILE_ZOOM = 15
const MIN_TILE_ZOOM = 8
const TILE_CACHE = 96

type Tile = { data: Uint8ClampedArray; size: number } | 'failed'
const tiles = new Map<string, Tile>()
const pending = new Map<string, Promise<void>>()

function remember(key: string, t: Tile) {
  tiles.set(key, t)
  if (tiles.size > TILE_CACHE) tiles.delete(tiles.keys().next().value as string)
}

async function loadTile(z: number, x: number, y: number, key: string) {
  try {
    const url = TERRARIUM.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
    // Not via a canvas: Safari's fingerprinting noise on canvas readback throws heights off by hundreds of metres.
    const { data, width } = await fetchTilePixels(url, { mode: 'cors' })
    remember(key, { data, size: width })
  } catch {
    remember(key, 'failed')
  } finally {
    pending.delete(key)
  }
}

/**
 * Ground height in metres at a point, from the elevation tile for the map's
 * zoom. Returns undefined while that tile loads (`onLoad` fires when it lands)
 * and null where there is no elevation to be had.
 */
export function groundMetres(lng: number, lat: number, mapZoom: number, onLoad: () => void): number | null | undefined {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 85) return null
  const z = Math.max(MIN_TILE_ZOOM, Math.min(MAX_TILE_ZOOM, Math.floor(mapZoom) + 1))
  const n = 2 ** z
  const fx = ((lng + 180) / 360) * n
  const r = (lat * Math.PI) / 180
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n
  const x = Math.floor(fx)
  const y = Math.floor(fy)
  if (y < 0 || y >= n) return null
  const key = `${z}/${x}/${y}`
  const t = tiles.get(key)
  if (t === 'failed') return null
  if (!t) {
    if (!pending.has(key)) pending.set(key, loadTile(z, ((x % n) + n) % n, y, key))
    void pending.get(key)!.then(onLoad)
    return undefined
  }
  const px = Math.min(t.size - 1, Math.floor((fx - x) * t.size))
  const py = Math.min(t.size - 1, Math.floor((fy - y) * t.size))
  const i = (py * t.size + px) * 4
  return t.data[i]! * 256 + t.data[i + 1]! + t.data[i + 2]! / 256 - 32768
}

// ---------------------------------------------------------------------------
// Which 2D cell is under the pointer

type MeshIndex = {
  /** Triangle corners, 6 numbers each (lng, lat × 3); NaN for a missing triangle. */
  xy: Float64Array
  minX: number
  minY: number
  cellW: number
  cellH: number
  nx: number
  ny: number
  /** Triangle ids per grid cell (CSR layout). */
  start: Uint32Array
  ids: Uint32Array
}

const indexes = new WeakMap<object, MeshIndex | null>()

function buildIndex(xy: Float64Array): MeshIndex | null {
  const T = xy.length / 6
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < xy.length; i += 2) {
    const x = xy[i]!, y = xy[i + 1]!
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  if (!(maxX > minX && maxY > minY)) return null
  // About two triangles per grid cell on average.
  const side = Math.max(1, Math.ceil(Math.sqrt(T / 2)))
  const aspect = (maxX - minX) / (maxY - minY)
  const nx = Math.max(1, Math.min(4096, Math.round(side * Math.sqrt(aspect))))
  const ny = Math.max(1, Math.min(4096, Math.round(side / Math.sqrt(aspect))))
  const cellW = (maxX - minX) / nx
  const cellH = (maxY - minY) / ny
  const span = (t: number) => {
    const o = t * 6
    const ax = xy[o]!, ay = xy[o + 1]!, bx = xy[o + 2]!, by = xy[o + 3]!, cx = xy[o + 4]!, cy = xy[o + 5]!
    if (!Number.isFinite(ax + ay + bx + by + cx + cy)) return null
    return [
      Math.max(0, Math.min(nx - 1, Math.floor((Math.min(ax, bx, cx) - minX) / cellW))),
      Math.max(0, Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - minX) / cellW))),
      Math.max(0, Math.min(ny - 1, Math.floor((Math.min(ay, by, cy) - minY) / cellH))),
      Math.max(0, Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - minY) / cellH))),
    ] as const
  }
  const count = new Uint32Array(nx * ny + 1)
  for (let t = 0; t < T; t++) {
    const s = span(t)
    if (!s) continue
    for (let j = s[2]; j <= s[3]; j++) for (let i = s[0]; i <= s[1]; i++) count[j * nx + i + 1]!++
  }
  for (let k = 1; k < count.length; k++) count[k]! += count[k - 1]!
  const start = count.slice()
  const fill = count.slice()
  const ids = new Uint32Array(start[start.length - 1]!)
  for (let t = 0; t < T; t++) {
    const s = span(t)
    if (!s) continue
    for (let j = s[2]; j <= s[3]; j++) for (let i = s[0]; i <= s[1]; i++) ids[fill[j * nx + i]!++] = t
  }
  return { xy, minX, minY, cellW, cellH, nx, ny, start, ids }
}

function indexFor(mesh: CompactMeshWgs | FeatureCollection): MeshIndex | null {
  if (indexes.has(mesh)) return indexes.get(mesh) ?? null
  let xy: Float64Array
  if ('triangles' in mesh) {
    const { vertices: v, triangles: tr } = mesh
    xy = new Float64Array(tr.length * 6).fill(NaN)
    for (let t = 0; t < tr.length; t++) {
      const trip = tr[t]
      if (!trip || trip.length < 3) continue
      for (let c = 0; c < 3; c++) {
        const p = v[trip[c]!]
        if (!p) continue
        xy[t * 6 + c * 2] = p[0]!
        xy[t * 6 + c * 2 + 1] = p[1]!
      }
    }
  } else {
    // Small meshes come as one Polygon feature per triangle, tagged with its index.
    let T = 0
    for (const f of mesh.features) T = Math.max(T, Number(f.properties?.triangle_index ?? -1) + 1)
    xy = new Float64Array(T * 6).fill(NaN)
    for (const f of mesh.features) {
      const t = Number(f.properties?.triangle_index)
      if (!Number.isInteger(t) || t < 0 || f.geometry?.type !== 'Polygon') continue
      const ring = f.geometry.coordinates[0]
      if (!ring || ring.length < 3) continue
      for (let c = 0; c < 3; c++) {
        xy[t * 6 + c * 2] = ring[c]![0]!
        xy[t * 6 + c * 2 + 1] = ring[c]![1]!
      }
    }
  }
  const idx = buildIndex(xy)
  indexes.set(mesh, idx)
  return idx
}

/** Index of the 2D triangle under (lng, lat), or null outside the mesh. */
export function triangleUnder(mesh: CompactMeshWgs | FeatureCollection, lng: number, lat: number): number | null {
  const ix = indexFor(mesh)
  if (!ix) return null
  const i = Math.floor((lng - ix.minX) / ix.cellW)
  const j = Math.floor((lat - ix.minY) / ix.cellH)
  if (i < 0 || j < 0 || i >= ix.nx || j >= ix.ny) return null
  const cell = j * ix.nx + i
  const xy = ix.xy
  for (let k = ix.start[cell]!; k < ix.start[cell + 1]!; k++) {
    const t = ix.ids[k]!
    const o = t * 6
    if (pointInTriangle(lng, lat, xy[o]!, xy[o + 1]!, xy[o + 2]!, xy[o + 3]!, xy[o + 4]!, xy[o + 5]!)) return t
  }
  return null
}

// ---------------------------------------------------------------------------
// The text

const FT_PER_M = 1 / 0.3048

function fmt(v: number, digits: number) {
  return v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

/**
 * One line like "Ground 2,041 ft · Depth 6.3 ft · WSE 2,047 ft", in the
 * model's length units. `depth` is in `depthUnit` ('m' or 'ft'); `groundM` is
 * metres from the elevation tiles (undefined while loading, null if none).
 */
export function readoutText(opts: {
  us: boolean
  groundM: number | null | undefined
  depth: number | null
  depthUnit: string
  peak: boolean
}): string {
  const { us, groundM, depth, depthUnit, peak } = opts
  const u = us ? 'ft' : 'm'
  const toModel = (m: number) => (us ? m * FT_PER_M : m)
  const parts: string[] = []
  const ground = groundM == null ? null : toModel(groundM)
  parts.push(groundM === undefined ? 'Ground …' : ground == null ? 'Ground –' : `Ground ${fmt(ground, us ? 0 : 1)} ${u}`)
  if (depth != null && Number.isFinite(depth)) {
    const unitM = /^m(et(er|re)s?)?$/i.test(depthUnit.trim())
    const depthM = unitM ? depth : depth * 0.3048
    const d = toModel(depthM)
    const label = peak ? 'Peak depth' : 'Depth'
    // Below about a centimetre the cell is dry for anyone reading a map.
    if (depthM < 0.01) parts.push(`${label} dry`)
    else {
      parts.push(`${label} ${fmt(d, d < 10 ? 2 : 1)} ${u}`)
      if (ground != null) parts.push(`${peak ? 'Peak WSE' : 'WSE'} ${fmt(ground + d, us ? 0 : 1)} ${u}`)
    }
  }
  return parts.join('  ·  ')
}

/** Ground height in metres at a point from the finest elevation tiles, waiting for the tile if needed. */
export function groundMetresAt(lng: number, lat: number, zoom = MAX_TILE_ZOOM - 1): Promise<number | null> {
  return new Promise((resolve) => {
    const tryOnce = () => {
      const v = groundMetres(lng, lat, zoom, tryOnce)
      if (v !== undefined) resolve(v)
    }
    tryOnce()
  })
}
