/**
 * Spatial layout of a big 2D mesh for drawing (Mesh2DCustomLayer):
 *
 * - Triangles are put in Morton (Z-curve) order of their centres and cut into
 *   chunks of CHUNK triangles, each with its Mercator box, so a frame only draws
 *   the chunks in view (zoomed into one neighbourhood of Philadelphia, a few
 *   percent of 461,669 cells).
 * - Coarser copies for zoomed-out views merge vertices closer than about a pixel
 *   (vertex clustering). Triangles that collapse are dropped; the rest keep their
 *   original cell, so they show that cell's depth.
 * - Each vertex's triangles (CSR lists), so the graphics chip can average the
 *   depths around a corner for the water look.
 */

export const CHUNK = 2048

export type Chunks = {
  /** Mercator box per chunk: minX, minY, maxX, maxY. */
  box: Float64Array
  /** First triangle (or edge) of each chunk, and one past the last at the end. */
  start: Uint32Array
}

/** Interleave the low 16 bits of x and y. */
function morton(x: number, y: number) {
  let a = x & 0xffff
  let b = y & 0xffff
  a = (a | (a << 8)) & 0x00ff00ff
  a = (a | (a << 4)) & 0x0f0f0f0f
  a = (a | (a << 2)) & 0x33333333
  a = (a | (a << 1)) & 0x55555555
  b = (b | (b << 8)) & 0x00ff00ff
  b = (b | (b << 4)) & 0x0f0f0f0f
  b = (b | (b << 2)) & 0x33333333
  b = (b | (b << 1)) & 0x55555555
  return (a | (b << 1)) >>> 0
}

/** Order of items by Morton code of (cx, cy) within their box. */
export function mortonOrder(cx: Float64Array, cy: Float64Array): Uint32Array {
  const n = cx.length
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i < n; i++) {
    if (cx[i] < x0) x0 = cx[i]
    if (cx[i] > x1) x1 = cx[i]
    if (cy[i] < y0) y0 = cy[i]
    if (cy[i] > y1) y1 = cy[i]
  }
  const sx = 65535 / Math.max(x1 - x0, 1e-12)
  const sy = 65535 / Math.max(y1 - y0, 1e-12)
  // Sort (code, index) pairs packed in one float64 each: code * 2^21 + index would
  // overflow 2^53 for big meshes, so sort indices by a code array instead.
  const code = new Uint32Array(n)
  for (let i = 0; i < n; i++) code[i] = morton(Math.round((cx[i] - x0) * sx), Math.round((cy[i] - y0) * sy))
  const order = new Uint32Array(n)
  for (let i = 0; i < n; i++) order[i] = i
  order.sort((a, b) => code[a] - code[b] || a - b)
  return order
}

/**
 * Boxes of consecutive runs of `size` items whose points (x, y pairs, `per` points
 * per item) are in `xy`.
 */
export function chunkBoxes(xy: Float32Array | Float64Array, per: number, size = CHUNK): Chunks {
  const items = xy.length / (2 * per)
  const nc = Math.ceil(items / size)
  const box = new Float64Array(nc * 4)
  const start = new Uint32Array(nc + 1)
  for (let c = 0; c < nc; c++) {
    const a = c * size
    const b = Math.min(items, a + size)
    start[c] = a
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = a * per * 2; i < b * per * 2; i += 2) {
      const x = xy[i]
      const y = xy[i + 1]
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    box.set([x0, y0, x1, y1], c * 4)
  }
  start[nc] = items
  return { box, start }
}

/**
 * The runs of chunks that touch the box [x0, y0, x1, y1] (Mercator), merged where
 * they follow each other: [first item, count] pairs.
 */
export function visibleRuns(ch: Chunks, x0: number, y0: number, x1: number, y1: number): number[] {
  const runs: number[] = []
  const nc = ch.start.length - 1
  let open = -1
  for (let c = 0; c < nc; c++) {
    const o = c * 4
    const hit = !(ch.box[o] > x1 || ch.box[o + 2] < x0 || ch.box[o + 1] > y1 || ch.box[o + 3] < y0)
    if (hit && open < 0) open = c
    if (!hit && open >= 0) {
      runs.push(ch.start[open], ch.start[c] - ch.start[open])
      open = -1
    }
  }
  if (open >= 0) runs.push(ch.start[open], ch.start[nc] - ch.start[open])
  return runs
}

/** Each vertex's triangles: offsets (nVerts + 1) into a flat list. */
export function vertexTriangles(tris: Uint32Array, nVerts: number): { start: Uint32Array; list: Uint32Array; maxCount: number } {
  const count = new Uint32Array(nVerts + 1)
  for (let i = 0; i < tris.length; i++) count[tris[i] + 1]++
  let maxCount = 0
  for (let v = 0; v < nVerts; v++) {
    if (count[v + 1] > maxCount) maxCount = count[v + 1]
    count[v + 1] += count[v]
  }
  const start = count
  const fill = start.slice(0, nVerts)
  const list = new Uint32Array(tris.length)
  for (let i = 0; i < tris.length; i++) list[fill[tris[i]]++] = (i / 3) | 0
  return { start, list, maxCount }
}

export type LodLevel = {
  /** The coarsest map zoom this level is drawn at (finer views use a finer level). */
  maxZoom: number
  /** Per corner: Mercator x, y. */
  pos: Float32Array
  /** Per corner: the original triangle (cell) and the original vertex it stands for. */
  tri: Float32Array
  vert: Float32Array
  /** Per corner: position in metres from the mesh origin (water look). */
  local: Float32Array
  chunks: Chunks
  triangles: number
}

/**
 * A coarser copy of the mesh for map zooms up to `maxZoom`: vertices within one
 * cell of `cellPx` screen pixels at that zoom merge into the first of them.
 * `corners` are the mesh's corners in drawing order (3 per triangle); `cornerTri`
 * and `cornerVert` say which original triangle and vertex each one is.
 * Returns null when it would save less than a third of the triangles.
 */
export function buildLod(
  maxZoom: number,
  corners: Float32Array,
  cornerTri: Uint32Array,
  cornerVert: Uint32Array,
  local: Float32Array,
  tileSize = 512,
  cellPx = 1,
): LodLevel | null {
  const g = cellPx / (tileSize * Math.pow(2, maxZoom))
  const nT = corners.length / 6
  const rep = new Map<number, number>() // cell -> corner index of its first vertex
  const repOf = new Int32Array(nT * 3)
  for (let c = 0; c < nT * 3; c++) {
    const gx = Math.floor(corners[c * 2] / g)
    const gy = Math.floor(corners[c * 2 + 1] / g)
    // Cells are at most 2^31 per axis at these zooms; combine into one safe integer.
    const key = gx * 4294967296 + gy
    let r = rep.get(key)
    if (r === undefined) {
      r = c
      rep.set(key, r)
    }
    repOf[c] = r
  }
  const keep: number[] = []
  for (let t = 0; t < nT; t++) {
    const a = repOf[t * 3], b = repOf[t * 3 + 1], c = repOf[t * 3 + 2]
    if (a !== b && b !== c && a !== c) keep.push(t)
  }
  if (keep.length > nT * (2 / 3)) return null
  const k = keep.length
  const pos = new Float32Array(k * 6)
  const tri = new Float32Array(k * 3)
  const vert = new Float32Array(k * 3)
  const loc = new Float32Array(k * 6)
  for (let i = 0; i < k; i++) {
    const t = keep[i]
    for (let j = 0; j < 3; j++) {
      const r = repOf[t * 3 + j]
      pos[(i * 3 + j) * 2] = corners[r * 2]
      pos[(i * 3 + j) * 2 + 1] = corners[r * 2 + 1]
      loc[(i * 3 + j) * 2] = local[r * 2]
      loc[(i * 3 + j) * 2 + 1] = local[r * 2 + 1]
      tri[i * 3 + j] = cornerTri[t * 3 + j]
      vert[i * 3 + j] = cornerVert[r]
    }
  }
  return { maxZoom, pos, tri, vert, local: loc, chunks: chunkBoxes(pos, 3), triangles: k }
}
