/**
 * Bare-earth ground heights (m) anywhere, read straight from the Terrarium
 * elevation tiles the terrain layers stream, so they work with 3D terrain off.
 * Tiles are fetched once and kept.
 */

import { TERRAIN_TILES } from './terrain'

const Z = 14
const SIZE = 256
const cache = new Map<string, Promise<Float32Array | null>>()

function tileXY(lng: number, lat: number): [number, number] {
  const n = 2 ** Z
  const x = ((lng + 180) / 360) * n
  const r = (lat * Math.PI) / 180
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n
  return [x, y]
}

/** Terrarium: height = R * 256 + G + B / 256 - 32768. */
export function decodeTerrarium(rgba: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(rgba.length / 4)
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768
  return out
}

async function loadTile(x: number, y: number): Promise<Float32Array | null> {
  try {
    const url = TERRAIN_TILES.replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y))
    const r = await fetch(url)
    if (!r.ok) return null
    const bmp = await createImageBitmap(await r.blob())
    const canvas: OffscreenCanvas | HTMLCanvasElement =
      typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(SIZE, SIZE) : Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE })
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!ctx) return null
    ctx.drawImage(bmp, 0, 0)
    return decodeTerrarium(ctx.getImageData(0, 0, SIZE, SIZE).data)
  } catch {
    return null
  }
}

function tile(x: number, y: number) {
  const k = `${x}/${y}`
  let p = cache.get(k)
  if (!p) {
    p = loadTile(x, y)
    cache.set(k, p)
  }
  return p
}

/**
 * Fetch the tiles under these points, then give back a sampler (bilinear).
 * Points on a tile that failed to load read as NaN.
 */
export async function groundSampler(points: [number, number][]): Promise<(lng: number, lat: number) => number> {
  const need = new Set<string>()
  for (const [lng, lat] of points) {
    const [x, y] = tileXY(lng, lat)
    need.add(`${Math.floor(x)}/${Math.floor(y)}`)
  }
  const tiles = new Map<string, Float32Array | null>()
  await Promise.all(
    [...need].map(async (k) => {
      const [x, y] = k.split('/').map(Number)
      tiles.set(k, await tile(x, y))
    }),
  )
  const px = (tx: number, ty: number, ix: number, iy: number): number => {
    // Neighbours past the tile edge: clamp to the edge rather than load more.
    const t = tiles.get(`${tx}/${ty}`)
    if (!t) return NaN
    return t[Math.min(SIZE - 1, Math.max(0, iy)) * SIZE + Math.min(SIZE - 1, Math.max(0, ix))]
  }
  return (lng, lat) => {
    const [x, y] = tileXY(lng, lat)
    const tx = Math.floor(x)
    const ty = Math.floor(y)
    const fx = (x - tx) * SIZE - 0.5
    const fy = (y - ty) * SIZE - 0.5
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const ax = fx - ix
    const ay = fy - iy
    const a = px(tx, ty, ix, iy)
    const b = px(tx, ty, ix + 1, iy)
    const c = px(tx, ty, ix, iy + 1)
    const d = px(tx, ty, ix + 1, iy + 1)
    return (a * (1 - ax) + b * ax) * (1 - ay) + (c * (1 - ax) + d * ax) * ay
  }
}
