/**
 * The 2D cross-section for Saturday-SWMM Online: which cell each point of a
 * drawn line falls in, the ground the mesh holds there and the deepest water
 * of the run. A port of the desktop's twod_section_service.section, so the
 * cross-section card reads the same answer from either.
 */

import { wgs84ToProject } from '../lib/projection'
import type { TwoDPackage } from './twod'

const MAX_SAMPLES = 1500

/** The mesh's ground heights (a meshz file), checked against the package. */
export function readMeshZ(buf: ArrayBuffer, pkg: TwoDPackage): Float32Array | null {
  if (buf.byteLength < 24) return null
  const dv = new DataView(buf)
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3))
  if (magic !== 'SSZ1') return null
  const n = dv.getUint32(4, true)
  if (n !== pkg.header.vertex_count || buf.byteLength < 24 + n * 4) return null
  const x0 = dv.getFloat64(8, true)
  const y0 = dv.getFloat64(16, true)
  if (Math.abs(x0 - pkg.vertices[0]!) > 1e-6 || Math.abs(y0 - pkg.vertices[1]!) > 1e-6) return null
  return new Float32Array(buf.slice(24, 24 + n * 4))
}

/** Uniform bucket grid of triangle bounding boxes, for point location. */
export class TriangleGrid {
  private readonly buckets = new Map<number, number[]>()
  private readonly n: number
  private readonly x0: number
  private readonly y0: number
  private readonly dx: number
  private readonly dy: number
  private readonly v: Float64Array
  private readonly tri: Uint32Array

  constructor(v: Float64Array, tri: Uint32Array) {
    this.v = v
    this.tri = tri
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < v.length; i += 2) {
      x0 = Math.min(x0, v[i]!)
      x1 = Math.max(x1, v[i]!)
      y0 = Math.min(y0, v[i + 1]!)
      y1 = Math.max(y1, v[i + 1]!)
    }
    const nt = tri.length / 3
    const n = Math.max(1, Math.floor(Math.sqrt(nt / 4)))
    this.n = n
    this.x0 = x0
    this.y0 = y0
    this.dx = Math.max((x1 - x0) / n, 1e-9)
    this.dy = Math.max((y1 - y0) / n, 1e-9)
    const cell = (x: number, d: number, o: number) => Math.min(n - 1, Math.max(0, Math.floor((x - o) / d)))
    for (let t = 0; t < nt; t++) {
      const a = tri[3 * t]!, b = tri[3 * t + 1]!, c = tri[3 * t + 2]!
      const xs = [v[2 * a]!, v[2 * b]!, v[2 * c]!]
      const ys = [v[2 * a + 1]!, v[2 * b + 1]!, v[2 * c + 1]!]
      const i0 = cell(Math.min(...xs), this.dx, x0), i1 = cell(Math.max(...xs), this.dx, x0)
      const j0 = cell(Math.min(...ys), this.dy, y0), j1 = cell(Math.max(...ys), this.dy, y0)
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const k = i * n + j
          const list = this.buckets.get(k)
          if (list) list.push(t)
          else this.buckets.set(k, [t])
        }
    }
  }

  /** Triangle containing (x, y) and its barycentric weights, or null. */
  locate(x: number, y: number): [number, number, number, number] | null {
    const i = Math.floor((x - this.x0) / this.dx)
    const j = Math.floor((y - this.y0) / this.dy)
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return null
    const v = this.v
    for (const t of this.buckets.get(i * this.n + j) ?? []) {
      const a = this.tri[3 * t]!, b = this.tri[3 * t + 1]!, c = this.tri[3 * t + 2]!
      const ax = v[2 * a]!, ay = v[2 * a + 1]!, bx = v[2 * b]!, by = v[2 * b + 1]!, cx = v[2 * c]!, cy = v[2 * c + 1]!
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
      if (Math.abs(det) < 1e-18) continue
      const w1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det
      const w2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det
      const w3 = 1 - w1 - w2
      if (w1 >= -1e-9 && w2 >= -1e-9 && w3 >= -1e-9) return [t, w1, w2, w3]
    }
    return null
  }
}

const r = (x: number, d: number) => Number(x.toFixed(d))

/**
 * Sample a drawn line (WGS84) across the mesh. ``z`` is the mesh's ground per
 * vertex (model unit), or null when it isn't known: then only the cells and the
 * deepest water come back, with no ground.
 */
export function sectionAlong(
  pkg: TwoDPackage,
  grid: TriangleGrid,
  z: Float32Array | null,
  coords: [number, number][],
  us: boolean,
) {
  const crs = pkg.header.crs
  const pts = coords.map(([lng, lat]) => wgs84ToProject(lng, lat, crs))
  const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]))
  const total = seg.reduce((a, b) => a + b, 0)
  if (!(total > 0)) throw new Error('The line has no length.')
  const v = pkg.vertices
  const tri = pkg.triangles
  const edges: number[] = []
  for (let t = 0; t < tri.length / 3; t += Math.max(1, Math.floor(tri.length / 3 / 2000))) {
    const a = tri[3 * t]!, b = tri[3 * t + 1]!
    edges.push(Math.hypot(v[2 * a]! - v[2 * b]!, v[2 * a + 1]! - v[2 * b + 1]!))
  }
  edges.sort((a, b) => a - b)
  const edge = edges.length ? edges[Math.floor(edges.length / 2)]! : total
  const n = Math.floor(Math.min(MAX_SAMPLES, Math.max(150, total / Math.max(edge / 6, 1e-6))))
  const cum = [0]
  for (const s of seg) cum.push(cum[cum.length - 1]! + s)
  const distance: number[] = []
  const face: number[] = []
  const ground: (number | null)[] = []
  let k = 0
  for (let i = 0; i <= n; i++) {
    const d = (total * i) / n
    while (k < seg.length - 1 && d >= cum[k + 1]!) k++
    const f = seg[k]! > 0 ? (d - cum[k]!) / seg[k]! : 0
    const x = pts[k]![0] + f * (pts[k + 1]![0] - pts[k]![0])
    const y = pts[k]![1] + f * (pts[k + 1]![1] - pts[k]![1])
    distance.push(r(d, 3))
    const hit = grid.locate(x, y)
    if (!hit) {
      face.push(-1)
      ground.push(null)
      continue
    }
    const [t, w1, w2, w3] = hit
    face.push(t)
    ground.push(z ? r(w1 * z[tri[3 * t]!]! + w2 * z[tri[3 * t + 1]!]! + w3 * z[tri[3 * t + 2]!]!, 4) : null)
  }
  const mpu = us ? 0.3048 : 1
  const faceBed: Record<string, number> = {}
  const maxDepth: Record<string, number> = {}
  for (const t of new Set(face.filter((f) => f >= 0))) {
    if (z) faceBed[String(t)] = r((z[tri[3 * t]!]! + z[tri[3 * t + 1]!]! + z[tri[3 * t + 2]!]!) / 3, 4)
    const e = pkg.envelope[t]
    if (e != null && Number.isFinite(e)) maxDepth[String(t)] = r(e / mpu, 4)
  }
  return {
    length: r(total, 3),
    unit: us ? 'ft' : 'm',
    metres_per_unit: mpu,
    distance,
    face,
    ground,
    face_bed: faceBed,
    max_depth: maxDepth,
    points: pts.map((p) => [r(p[0], 3), r(p[1], 3)]),
  }
}
