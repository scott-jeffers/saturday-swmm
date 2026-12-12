/**
 * Raw pixels of a Terrarium elevation tile, read straight from the PNG bytes.
 *
 * Why not draw it on a canvas and call getImageData? Safari 26 (iOS 26, macOS
 * 26) turns on Advanced Fingerprinting Protection for all browsing, and it adds
 * random noise to 2D canvas readback. Terrarium packs height as R * 256 + G +
 * B / 256 - 32768, so a one-step nudge in red is a 256 m error: on iPhones the
 * 3D bridges stood on piers hundreds of metres tall. MapLibre dodges the same
 * noise for its own terrain, so the ground drawn looked right while ours did not.
 *
 * Decoding the PNG ourselves (DecompressionStream for the zlib data, then the
 * PNG row filters) never touches a canvas, so the noise can't reach it. Odd
 * PNGs (interlaced, 16-bit, palettes) fall back to the canvas.
 */

export type Pixels = { data: Uint8ClampedArray; width: number; height: number }

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/**
 * Decode an 8-bit, non-interlaced greyscale / RGB / RGBA PNG to RGBA pixels.
 * Throws on anything else (the caller falls back to the canvas).
 */
export async function decodePng(buf: ArrayBuffer | Uint8Array): Promise<Pixels> {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  for (let i = 0; i < 8; i++) if (b[i] !== SIGNATURE[i]) throw new Error('not a PNG')
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let width = 0, height = 0, depth = 0, type = -1, interlace = 0
  const idat: Uint8Array[] = []
  let o = 8
  while (o + 8 <= b.length) {
    const len = dv.getUint32(o)
    const kind = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7])
    const body = b.subarray(o + 8, o + 8 + len)
    if (kind === 'IHDR') {
      width = dv.getUint32(o + 8)
      height = dv.getUint32(o + 12)
      depth = body[8]
      type = body[9]
      interlace = body[12]
    } else if (kind === 'IDAT') idat.push(body)
    else if (kind === 'IEND') break
    o += 12 + len
  }
  const channels = type === 0 ? 1 : type === 2 ? 3 : type === 4 ? 2 : type === 6 ? 4 : 0
  if (!width || !height || depth !== 8 || !channels || interlace !== 0) throw new Error('unsupported PNG')
  let total = 0
  for (const c of idat) total += c.length
  const z = new Uint8Array(total)
  total = 0
  for (const c of idat) z.set(c, total), (total += c.length)
  const raw = await inflate(z)

  const stride = width * channels
  if (raw.length < height * (stride + 1)) throw new Error('short PNG data')
  const rows = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    const up = dst - stride
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x]
      const a = x >= channels ? rows[dst + x - channels] : 0
      const u = y > 0 ? rows[up + x] : 0
      const c = x >= channels && y > 0 ? rows[up + x - channels] : 0
      rows[dst + x] =
        f === 0 ? v : f === 1 ? v + a : f === 2 ? v + u : f === 3 ? v + ((a + u) >> 1) : f === 4 ? v + paeth(a, u, c) : NaN
    }
    if (f > 4) throw new Error('bad PNG filter')
  }

  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    const k = i * 4
    if (channels >= 3) {
      data[k] = rows[j]
      data[k + 1] = rows[j + 1]
      data[k + 2] = rows[j + 2]
      data[k + 3] = channels === 4 ? rows[j + 3] : 255
    } else {
      data[k] = data[k + 1] = data[k + 2] = rows[j]
      data[k + 3] = channels === 2 ? rows[j + 1] : 255
    }
  }
  return { data, width, height }
}

/** The old way, for PNGs decodePng doesn't take: fine everywhere but Safari's noise. */
async function viaCanvas(blob: Blob): Promise<Pixels> {
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const { width, height } = bmp
  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) throw new Error('no 2d context')
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return { data: ctx.getImageData(0, 0, width, height).data, width, height }
}

/** Fetch a Terrarium (or any PNG) tile's pixels without trusting canvas readback. Throws on HTTP errors. */
export async function fetchTilePixels(url: string, init?: RequestInit): Promise<Pixels> {
  const r = await fetch(url, init)
  if (!r.ok) throw new Error(`Elevation tile ${r.status}`)
  const blob = await r.blob()
  try {
    return await decodePng(new Uint8Array(await blob.arrayBuffer()))
  } catch {
    return viaCanvas(blob)
  }
}
