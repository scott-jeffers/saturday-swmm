import { describe, expect, it } from 'vitest'
import { deflateSync } from 'node:zlib'
import { decodePng } from './terrariumPixels'
import { decodeTerrarium } from './demSampler'

/** A minimal PNG writer (CRCs left zero: the decoder doesn't check them). */
function png(width: number, height: number, type: number, channels: number, pixels: number[][], filters: number[]): Uint8Array {
  const stride = width * channels
  const raw: number[] = []
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length]
    raw.push(f)
    const row = pixels[y]
    const prev = y > 0 ? pixels[y - 1] : new Array(stride).fill(0)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0
      const u = prev[x]
      const c = x >= channels ? prev[x - channels] : 0
      const p = a + u - c
      const pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c)
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? u : f === 3 ? (a + u) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? u : c
      raw.push((row[x] - pred + 256) & 255)
    }
  }
  const chunk = (kind: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length)
    const dv = new DataView(out.buffer)
    dv.setUint32(0, body.length)
    for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i)
    out.set(body, 8)
    return out
  }
  const ihdr = new Uint8Array(13)
  const dv = new DataView(ihdr.buffer)
  dv.setUint32(0, width)
  dv.setUint32(4, height)
  ihdr[8] = 8
  ihdr[9] = type
  const z = new Uint8Array(deflateSync(Uint8Array.from(raw)))
  // Split the data over two IDAT chunks, as real tiles are.
  const half = z.length >> 1
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z.subarray(0, half)), chunk('IDAT', z.subarray(half)), chunk('IEND', new Uint8Array())]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) out.set(p, o), (o += p.length)
  return out
}

function randomRows(width: number, height: number, channels: number, seed = 7): number[][] {
  let s = seed
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) % 256)
  return Array.from({ length: height }, () => Array.from({ length: width * channels }, rnd))
}

describe('decodePng', () => {
  it('reads RGB with every row filter exactly', async () => {
    const rows = randomRows(9, 10, 3)
    const { data, width, height } = await decodePng(png(9, 10, 2, 3, rows, [0, 1, 2, 3, 4]))
    expect([width, height]).toEqual([9, 10])
    for (let y = 0; y < 10; y++)
      for (let x = 0; x < 9; x++) {
        const k = (y * 9 + x) * 4
        expect([data[k], data[k + 1], data[k + 2], data[k + 3]]).toEqual([...rows[y].slice(x * 3, x * 3 + 3), 255])
      }
  })

  it('reads RGBA and greyscale', async () => {
    const rgba = randomRows(5, 4, 4, 3)
    const a = await decodePng(png(5, 4, 6, 4, rgba, [4, 3, 1, 2]))
    expect(Array.from(a.data)).toEqual(rgba.flat())
    const grey = randomRows(6, 3, 1, 11)
    const g = await decodePng(png(6, 3, 0, 1, grey, [1, 4, 2]))
    expect(Array.from(g.data)).toEqual(grey.flat().flatMap((v) => [v, v, v, 255]))
  })

  it('gives exact Terrarium heights', async () => {
    // 1234.5 m and -2 m, encoded as Terrarium.
    const enc = (h: number) => {
      const v = h + 32768
      return [Math.floor(v / 256), Math.floor(v) % 256, Math.round((v % 1) * 256)]
    }
    const { data } = await decodePng(png(2, 1, 2, 3, [[...enc(1234.5), ...enc(-2)]], [1]))
    expect(Array.from(decodeTerrarium(data))).toEqual([1234.5, -2])
  })

  it('refuses what it cannot read, so the caller falls back', async () => {
    await expect(decodePng(new Uint8Array([1, 2, 3]))).rejects.toThrow()
    const pal = png(2, 2, 3, 1, [[0, 1], [1, 0]], [0])
    await expect(decodePng(pal)).rejects.toThrow()
  })
})
