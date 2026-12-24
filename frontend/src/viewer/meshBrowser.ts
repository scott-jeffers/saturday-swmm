/**
 * The 2D mesh made in the page, for Saturday-SWMM Online: HydroCouple MeshKit's WebAssembly
 * build (vendored in ./meshkit) meshes the area drawn on the map, with the same inputs the
 * desktop's generator uses (backend/app/services/mesh_generate_service.py): the DEM, the
 * open-channel links as break lines, a vertex at each junction and river channels filled
 * with bank-following quads. The mesh is then written into the model by the desktop's own
 * Python code running in the page (POST /api/model/2d-mesh), which gives river channels
 * their n, cut-in bed and starting water exactly as the desktop does. Roads are laid out as
 * strips of quads by that same Python (POST /api/model/road-strips), meshed here as fixed
 * patches, and given their crown, curbs and n when the mesh is written. So are the joins where
 * one river channel runs into another (POST /api/model/channel-joins).
 */
import type { FeatureCollection } from 'geojson'
import type { MeshGenerateRequest, MeshPreviewResponse } from '../api/client'
import { banksOf, CLEARANCE, distToLine, fitChannel, pointInRing, pts, resample, ring, ringIsSimple, ringsOverlap, type RiverChannelSpec, type XY } from '../lib/riverChannels'
import type { RoadSpec } from '../lib/roads'
import { callBackend } from './py/backend'
import { getProject } from './store'
import type { MeshRequest, MeshResult, QuadPatch } from './meshkit/meshkit.d.mts'
import wasmUrl from './meshkit/meshkit.wasm?url'

/** As the desktop's MAX_CELLS. */
export const MAX_CELLS = 250_000
/** Largest terrain grid handed to MeshKit in the page. */
const MAX_GRID_CELLS = 4_000_000
const OPEN_CHANNEL_SHAPES = new Set(['IRREGULAR', 'TRAPEZOIDAL', 'RECT_OPEN', 'TRIANGULAR', 'PARABOLIC', 'POWER', 'STREET'])
const MESHKIT_VERSION = '0.3.3'

export class MeshError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type MeshKit = Awaited<ReturnType<typeof import('./meshkit/meshkit.mjs').default>>
let kit: Promise<MeshKit> | null = null
export function loadMeshKit(): Promise<MeshKit> {
  kit ??= import('./meshkit/meshkit.mjs').then((m) => m.default({ locateFile: (name: string) => (name.endsWith('.wasm') ? wasmUrl : name) }))
  kit.catch(() => (kit = null))
  return kit
}

// ------------------------------------------------------------------ terrain
/** A terrain grid in the model's CRS, nodes west to east then south to north (MeshKit's layout). */
export type Grid = { columns: number; rows: number; x: number; y: number; dx: number; dy: number; heights: Float64Array }

/** The DEM layer `id` over `bounds` (x0, y0, x1, y1), averaged down when finer than a quarter
 *  of the smallest cell or too big, its gaps filled from the ground around them. */
export async function readDemGrid(id: string, bounds: [number, number, number, number], minSize: number, keepGaps = false): Promise<{ grid: Grid; filled: number }> {
  const p = getProject()
  const layer = p?.gisLayers?.find((l) => l.id === id && l.type === 'dem')
  if (!p || !layer) throw new MeshError(400, 'Pick a DEM for the mesh (Map → Background GIS → Add a DEM).')
  const rel = (layer as { source_rel?: string }).source_rel
  const bytes = rel ? p.projectFiles?.[`gis/${rel}`] : undefined
  if (!bytes) throw new MeshError(400, `The DEM “${layer.name}” isn't stored with this project in the browser. Add it again.`)
  if (p.crs && layer.crs && layer.crs !== p.crs)
    throw new MeshError(400, `The DEM “${layer.name}” is in ${layer.crs}, the model in ${p.crs}. Use a DEM in the model's coordinate system (Site data downloads one).`)
  const { fromArrayBuffer } = await import('geotiff')
  const img = await (await fromArrayBuffer(bytes.slice().buffer)).getImage()
  const W = img.getWidth(), H = img.getHeight()
  const [bx0, by0, bx1, by1] = img.getBoundingBox() as [number, number, number, number]
  const rx = (bx1 - bx0) / W, ry = (by1 - by0) / H
  const [x0, y0, x1, y1] = bounds
  const pad = 2 * Math.max(rx, ry)
  const c0 = Math.max(0, Math.floor((x0 - pad - bx0) / rx)), c1 = Math.min(W, Math.ceil((x1 + pad - bx0) / rx))
  const r0 = Math.max(0, Math.floor((by1 - (y1 + pad)) / ry)), r1 = Math.min(H, Math.ceil((by1 - (y0 - pad)) / ry))
  if (c1 - c0 < 2 || r1 - r0 < 2) throw new MeshError(400, `The DEM “${layer.name}” doesn't cover the mesh area. Draw the area inside the DEM.`)
  const w = c1 - c0, h = r1 - r0
  let factor = 1
  if (minSize > 0 && Math.max(rx, ry) < 0.25 * minSize) factor = (0.25 * minSize) / Math.max(rx, ry)
  if ((w * h) / factor ** 2 > MAX_GRID_CELLS) factor = Math.sqrt((w * h) / MAX_GRID_CELLS)
  const ow = Math.max(2, Math.round(w / factor)), oh = Math.max(2, Math.round(h / factor))
  const nd = img.getGDALNoData()
  const data = (await img.readRasters({ window: [c0, r0, c1, r1], width: ow, height: oh, samples: [0], interleave: true, resampleMethod: factor > 1 ? 'bilinear' : 'nearest' })) as unknown as ArrayLike<number>
  const heights = new Float64Array(ow * oh)
  // GeoTIFF rows run north to south; MeshKit's south to north.
  for (let r = 0; r < oh; r++)
    for (let c = 0; c < ow; c++) {
      const v = Number(data[r * ow + c])
      heights[(oh - 1 - r) * ow + c] = v === nd || !Number.isFinite(v) || v < -1e30 ? NaN : v
    }
  const sx = (w * rx) / ow, sy = (h * ry) / oh
  const grid: Grid = { columns: ow, rows: oh, x: bx0 + c0 * rx + sx / 2, y: by1 - r1 * ry + sy / 2, dx: sx, dy: sy, heights }
  return { grid, filled: keepGaps ? 0 : fillGaps(grid) }
}

/** Fill no-data nodes from their neighbours, ring by ring. Returns how many were filled. */
function fillGaps(g: Grid): number {
  const h = g.heights
  let missing = 0
  for (const v of h) if (Number.isNaN(v)) missing++
  if (!missing) return 0
  if (missing === h.length) throw new MeshError(400, 'The DEM has no data under the mesh area.')
  let todo = missing
  while (todo > 0) {
    const next = new Float64Array(h)
    let changed = 0
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.columns; c++) {
        const i = r * g.columns + c
        if (!Number.isNaN(h[i]!)) continue
        let s = 0, n = 0
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const rr = r + dr, cc = c + dc
          if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.columns) continue
          const v = h[rr * g.columns + cc]!
          if (!Number.isNaN(v)) {
            s += v
            n++
          }
        }
        if (n) {
          next[i] = s / n
          changed++
        }
      }
    h.set(next)
    todo -= changed
    if (!changed) break
  }
  return missing
}

/** Bilinear height at (x, y), the edge value held beyond the outer nodes. */
export function sampleGrid(g: Grid, x: number, y: number): number {
  const fx = Math.min(g.columns - 1, Math.max(0, (x - g.x) / g.dx)), fy = Math.min(g.rows - 1, Math.max(0, (y - g.y) / g.dy))
  const c = Math.min(g.columns - 2, Math.floor(fx)), r = Math.min(g.rows - 2, Math.floor(fy))
  const tx = fx - c, ty = fy - r
  const at = (rr: number, cc: number) => g.heights[rr * g.columns + cc]!
  return (at(r, c) * (1 - tx) + at(r, c + 1) * tx) * (1 - ty) + (at(r + 1, c) * (1 - tx) + at(r + 1, c + 1) * tx) * ty
}

/**
 * The DEM MeshKit checks the mesh against, with each channel (and a DEM cell and a half past
 * its banks) replaced by the surface its stations span (planes through the DEM at each
 * piece's four bank points, two triangles),
 * as the desktop's level_channels: the channel's bed is cut in after meshing anyway, and its
 * banks sit on the step from the flattened water to the bank, which would fail its quads on
 * the terrain tolerance. Vertex heights still come from the real DEM.
 */
export function levelChannels(g: Grid, channels: { left: XY[]; right: XY[] }[], side = 0.75): Grid {
  const h = new Float64Array(g.heights)
  const plane = (t: [XY, XY, XY], z: [number, number, number]) => {
    const [[ax, ay], [bx, by], [cx, cy]] = t
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (Math.abs(det) < 1e-12 || !z.every(Number.isFinite)) return
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - g.x) / g.dx)), c1 = Math.min(g.columns - 1, Math.ceil((Math.max(ax, bx, cx) - g.x) / g.dx))
    const r0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - g.y) / g.dy)), r1 = Math.min(g.rows - 1, Math.ceil((Math.max(ay, by, cy) - g.y) / g.dy))
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const X = g.x + c * g.dx, Y = g.y + r * g.dy
        const l1 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / det
        const l2 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / det
        const l3 = 1 - l1 - l2
        if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) h[r * g.columns + c] = l1 * z[0] + l2 * z[1] + l3 * z[2]
      }
  }
  // `side` DEM cells past each bank (a sample just inside a bank reads nodes outside it) and a
  // cell and a half past each end (where a channel runs out through the area's edge).
  const m = side * Math.max(g.dx, g.dy), e = 1.5 * Math.max(g.dx, g.dy)
  const beyond = (a: XY, b: XY): XY => {
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1
    return [a[0] + ((a[0] - b[0]) / d) * e, a[1] + ((a[1] - b[1]) / d) * e]
  }
  for (const { left: L0, right: R0 } of channels) {
    const n = Math.min(L0.length, R0.length)
    if (n < 2) continue
    const L: XY[] = [], R: XY[] = []
    for (let j = 0; j < n; j++) {
      const [lx, ly] = L0[j]!, [rx, ry] = R0[j]!
      const d = Math.hypot(lx - rx, ly - ry) || 1
      const ux = (lx - rx) / d, uy = (ly - ry) / d
      L.push([lx + ux * m, ly + uy * m])
      R.push([rx - ux * m, ry - uy * m])
    }
    L.unshift(beyond(L[0]!, L[1]!))
    L.push(beyond(L[L.length - 1]!, L[L.length - 2]!))
    R.unshift(beyond(R[0]!, R[1]!))
    R.push(beyond(R[R.length - 1]!, R[R.length - 2]!))
    const zl0 = L0.slice(0, n).map(([x, y]) => sampleGrid(g, x, y)), zr0 = R0.slice(0, n).map(([x, y]) => sampleGrid(g, x, y))
    const zl = [zl0[0]!, ...zl0, zl0[n - 1]!], zr = [zr0[0]!, ...zr0, zr0[n - 1]!]
    for (let j = 0; j < L.length - 1; j++) {
      plane([L[j]!, L[j + 1]!, R[j + 1]!], [zl[j]!, zl[j + 1]!, zr[j + 1]!])
      plane([L[j]!, R[j + 1]!, R[j]!], [zl[j]!, zr[j + 1]!, zr[j]!])
    }
  }
  return { ...g, heights: h }
}

// ------------------------------------------------------------------ geometry prep
function units() {
  const p = getProject()!
  const def = p.proj4 ?? ''
  const toM = /\+to_meter=([\d.eE+-]+)/.exec(def)?.[1]
  const u = /\+units=([\w-]+)/.exec(def)?.[1]
  const hM = toM ? Number(toM) : u === 'us-ft' ? 1200 / 3937 : u === 'ft' ? 0.3048 : 1
  const us = ['CFS', 'GPM', 'MGD'].includes(String(p.model.options().FLOW_UNITS ?? 'CFS').toUpperCase())
  return { hM, vM: us ? 0.3048 : 1 }
}

function distToRing(x: number, y: number, r: XY[]) {
  return distToLine(x, y, [...r, r[0]!])
}

/** The 2D area's ring: open, counter-clockwise, at least three corners. */
function outerRing(poly: number[][]): XY[] {
  const r = poly.map((p) => [Number(p[0]), Number(p[1])] as XY).filter((p) => p.every(Number.isFinite))
  if (r.length > 1 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1]) r.pop()
  if (r.length < 3) throw new MeshError(400, 'Draw a polygon AOI on the Map first (grid tool)')
  let a = 0
  for (let i = 0; i < r.length; i++) a += r[i]![0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * r[i]![1]
  if (a < 0) r.reverse()
  if (!ringIsSimple(r)) throw new MeshError(400, 'The 2D area crosses itself. Draw it again.')
  return r
}

/**
 * Break lines as the desktop's _clean_breaklines leaves them, approximately: walked in steps,
 * kept inside the area (half a smallest cell in), longest first, each later line dropping
 * what comes within `gap` of a kept line, of a fixed point or of a channel, and pieces
 * shorter than the smallest cell dropped.
 */
function cleanLines(lines: XY[][], outer: XY[], keepOut: (x: number, y: number) => boolean, pins: XY[], minSize: number): XY[][] {
  const gap = CLEARANCE * minSize
  const step = 0.3 * minSize
  const sorted = lines.filter((l) => l.length >= 2).sort((a, b) => lineLength(b) - lineLength(a))
  const kept: XY[][] = []
  for (const line of sorted) {
    const dense: XY[] = []
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i]!, b = line[i + 1]!
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
      for (let k = 0; k < n; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
    }
    dense.push(line[line.length - 1]!)
    let run: XY[] = []
    const flush = () => {
      if (run.length >= 2 && lineLength(run) >= minSize) kept.push(run)
      run = []
    }
    for (const p of dense) {
      const ok =
        pointInRing(p[0], p[1], outer) &&
        distToRing(p[0], p[1], outer) >= 0.5 * minSize &&
        !keepOut(p[0], p[1]) &&
        pins.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) >= gap) &&
        kept.every((k) => distToLine(p[0], p[1], k) >= gap)
      if (ok) run.push(p)
      else flush()
    }
    flush()
  }
  return kept
}

const lineLength = (l: XY[]) => l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1]![0], p[1] - l[i - 1]![1]) : 0), 0)

/** Strips 2 smallest cells either side of each break line, in short pieces (MeshKit bounds a
 *  size region by its box when sizing), as the desktop's breakline_corridors. */
function corridors(lines: XY[][], half: number): XY[][] {
  const out: XY[][] = []
  for (const l of lines) {
    for (let i = 0; i < l.length - 1; i += Math.max(1, Math.round((3 * half) / (0.3 * half)))) {
      const j = Math.min(l.length - 1, i + Math.max(1, Math.round((3 * half) / (0.3 * half))))
      const a = l[i]!, b = l[j]!
      const dx = b[0] - a[0], dy = b[1] - a[1]
      const L = Math.hypot(dx, dy) || 1
      const nx = (-dy / L) * half, ny = (dx / L) * half, ex = (dx / L) * half, ey = (dy / L) * half
      out.push([[a[0] - ex + nx, a[1] - ey + ny], [a[0] - ex - nx, a[1] - ey - ny], [b[0] + ex - nx, b[1] + ey - ny], [b[0] + ex + nx, b[1] + ey + ny]])
    }
  }
  return out
}

// ------------------------------------------------------------------ roads
type Box = [number, number, number, number]
/** A strip of road as services/roads.py lays it out: `rows` go back with the mesh to be shaped. */
export type RoadStrip = {
  name: string
  rows: number[][][]
  mannings_n: number
  curb: number
  cross_slope: number
  /** Where the curb opens onto a side street: [side, first row, last row]. */
  mouths: number[][]
  /** The end of a side street, from the through street's gutter to its own strip. */
  joins: boolean
  patch: { xy: number[][]; quads: number[][]; boundary: number[][] }
  outline: XY[]
  box: Box
}
type Patch = RoadStrip['patch']
/** A side street's mouth, or an intersection no street runs through: the pavement inside `ring`, meshed with triangles through `seeds`, and the curbs round it. */
export type RoadCorner = {
  name: string
  ring: XY[]
  curbs: number[][][][]
  rises: number[]
  mannings_n: number
  patches: Patch[]
  /** The pavement and the strips behind the curbs. */
  outlines: XY[][]
  seeds: XY[]
  box: Box
}

const boxOf = (points: XY[]): Box => {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** The slope along a road that three quarters of it stays under, off the DEM (as the desktop's road_grade). */
export function roadGrade(road: RoadSpec, g: Grid, ft: number): number {
  const mid = road.left?.length && road.right?.length ? banksOf({ left: road.left, right: road.right }) : null
  const line = mid ? null : pts(road.centerline ?? [])
  const step = 10 * ft
  const n = Math.max(3, Math.ceil(lineLength(mid ? mid[0] : line!) / step) + 1)
  const a = resample(mid ? mid[0] : line!, n), b = mid ? resample(mid[1], n) : a
  if (a.length < 2 || b.length !== a.length) return 0
  const c = a.map((p, i) => [(p[0] + b[i]![0]) / 2, (p[1] + b[i]![1]) / 2] as XY)
  const z = c.map((p) => sampleGrid(g, p[0], p[1]))
  // Over five stations: from one to the next, lidar noise reads as slope.
  const k = Math.min(5, c.length - 1)
  const slopes: number[] = []
  for (let i = 0; i + k < c.length; i++) {
    const run = Math.hypot(c[i + k]![0] - c[i]![0], c[i + k]![1] - c[i]![1])
    if (run > 0.5 * step && Number.isFinite(z[i + k]! - z[i]!)) slopes.push(Math.abs(z[i + k]! - z[i]!) / run)
  }
  slopes.sort((x, y) => x - y)
  return slopes[Math.floor(0.75 * (slopes.length - 1))] ?? 0
}

type FittedChannel = { spec: RiverChannelSpec; left: XY[]; right: XY[]; across: number; hAlong: number; hAcross: number; ring: XY[]; label: string; patch?: Patch }

/** Where channels meet, the side one's quads end on the main one's, and bends too sharp for quads are eased: laid out by the desktop's Python. */
async function joinChannels(fitted: FittedChannel[], minSize: number, maxSize: number): Promise<{ fitted: FittedChannel[]; warnings: string[] }> {
  if (!fitted.length) return { fitted, warnings: [] }
  const r = await callBackend('POST', '/api/model/channel-joins', '', {
    channels: fitted.map((f) => ({ ...f.spec, name: f.label, width: null, across: f.across, h_along: f.hAlong })),
    min_size: minSize,
    max_size: maxSize,
    gap: CLEARANCE * minSize,
  })
  if (r.status >= 400) throw new MeshError(r.status, String((r.json as { detail?: unknown })?.detail ?? "The river channels couldn't be laid out."))
  const out = r.json as { channels: { source: number; left: XY[]; right: XY[]; mouths: { row: XY[]; ring: XY[] }[]; patch: Patch | null }[]; warnings: string[] }
  return {
    fitted: out.channels.map(({ source, left, right, mouths, patch }) => {
      const f = fitted[source]!
      return { ...f, left, right, ring: ring(left, right), spec: { ...f.spec, left, right, mouths }, patch: patch ?? undefined }
    }),
    warnings: out.warnings,
  }
}

async function layRoads(roads: RoadSpec[], area: XY[], avoid: XY[][], grid: Grid | null, maxSize: number, gap: number, hM: number, vM: number) {
  const ft = 0.3048 / hM
  const r = await callBackend('POST', '/api/model/road-strips', '', {
    roads: roads.map((q) => ({ ...q, grade: grid ? (roadGrade(q, grid, ft) * vM) / hM : 0 })),
    area,
    avoid,
    gap,
    max_size: 0.95 * maxSize, // MeshKit holds a patch's cells to the size field, with rounding
    unit_ft: ft,
    z_unit_ft: 0.3048 / vM,
  })
  if (r.status >= 400) throw new MeshError(r.status, String((r.json as { detail?: unknown })?.detail ?? "The roads couldn't be laid out."))
  const out = r.json as { strips: Omit<RoadStrip, 'box'>[]; corners: Omit<RoadCorner, 'box'>[]; warnings: string[] }
  const strips: RoadStrip[] = out.strips.map((s) => ({ ...s, box: boxOf(s.outline) }))
  const corners: RoadCorner[] = out.corners.map((c) => ({ ...c, box: boxOf(c.outlines.flat()) }))
  return { strips, corners, warnings: out.warnings }
}

/** The strip's pavement, without the strips behind its curbs. */
function pavementRing(s: RoadStrip): XY[] {
  const k = s.curb > 0 ? 1 : 0
  return ring(s.rows.map((w) => w[k] as XY), s.rows.map((w) => w[w.length - 1 - k] as XY))
}

type Shape = { box: Box; rings: XY[][] }
/** Is (x, y) in a strip of road or a corner, or within `reach` of one? */
const inRoad = (shapes: Shape[], x: number, y: number, reach: number) =>
  shapes.some(
    (s) =>
      x > s.box[0] - reach && x < s.box[2] + reach && y > s.box[1] - reach && y < s.box[3] + reach &&
      s.rings.some((r) => pointInRing(x, y, r) || distToRing(x, y, r) < reach),
  )

// ------------------------------------------------------------------ the mesh
export type BrowserMesh = {
  vertices: [number, number, number][]
  triangles: [number, number, number][]
  quads: [number, number, number, number][]
  nodeVertices: [number, string][]
  roadStrips: RoadStrip[]
  roadCorners: RoadCorner[]
  /** Junctions in a road, coupled to its gutters when the mesh is written. */
  roadNodes: Record<string, XY>
  channels: RiverChannelSpec[]
  channelRings: XY[][]
  maxSize: number
  minSize: number
  tolerance: number
  breaklines: number
  warnings: string[]
}

export async function buildMesh(req: MeshGenerateRequest, progress?: (s: string) => void): Promise<BrowserMesh> {
  const p = getProject()
  if (!p) throw new MeshError(404, 'No project is open')
  const maxSize = Number(req.cell_size)
  if (!(maxSize > 0)) throw new MeshError(400, 'The largest cell size must be positive')
  const minSize = req.min_cell_size && req.min_cell_size > 0 ? Number(req.min_cell_size) : maxSize / 2
  if (minSize > maxSize) throw new MeshError(400, "The smallest cell size can't be larger than the largest")
  const outer = outerRing(req.polygon ?? [])
  const warnings: string[] = []
  const { hM, vM } = units()

  // River channels: fitted into the area, joined where they meet, each one a bank-pair patch of quads.
  let fitted: FittedChannel[] = []
  ;(req.channels ?? []).forEach((ch, i) => {
    const label = ch.name || `Channel ${i + 1}`
    let f
    try {
      f = fitChannel(ch, outer, [], minSize, maxSize)
    } catch (e) {
      throw new MeshError(400, `${label}: ${(e as Error).message}`)
    }
    if (!f) {
      warnings.push(`${label} is outside the 2D area and was left out.`)
      return
    }
    if (f.cut) warnings.push(`${label} runs past the edge of the 2D area; it was cut back to the area.`)
    const r = ring(f.left, f.right)
    if (!ringIsSimple(r))
      throw new MeshError(400, `${label}'s banks cross each other (a bend tighter than the channel is wide?). Draw the banks further apart there or narrow the channel.`)
    fitted.push({ spec: { ...ch, left: f.left, right: f.right, centerline: [], width: null }, left: f.left, right: f.right, across: f.across, hAlong: f.hAlong, hAcross: f.hAcross, ring: r, label })
  })
  const joined = await joinChannels(fitted, minSize, maxSize)
  fitted = joined.fitted
  warnings.push(...joined.warnings)
  const reach = CLEARANCE * minSize
  const inChannel = (x: number, y: number) => fitted.some((f) => pointInRing(x, y, f.ring) || distToRing(x, y, f.ring) < reach)

  // Terrain.
  let grid: Grid | null = null
  const constZ = req.constant_z ?? null
  if (constZ === null) {
    progress?.('Reading the DEM')
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [x, y] of outer) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    const r = await readDemGrid(req.dem_layer_id ?? '', [x0, y0, x1, y1], minSize)
    grid = r.grid
    if (r.filled) warnings.push(`Filled ${r.filled.toLocaleString()} DEM cells with no data from the ground around them.`)
  } else warnings.push(`Used constant Z=${constZ}`)
  const tol = grid ? (req.terrain_tolerance ?? 0.1 / vM) : 0

  // Roads: strips of quads, clear of the area's edge, the channels and one another.
  const laid = req.roads?.length ? await layRoads(req.roads, outer, fitted.map((f) => f.ring), grid, maxSize, reach, hM, vM) : { strips: [], corners: [], warnings: [] }
  const roads = laid.strips, corners = laid.corners
  const paved: Shape[] = [...roads.map((s) => ({ box: s.box, rings: [s.outline] })), ...corners.map((c) => ({ box: c.box, rings: c.outlines }))]
  warnings.push(...laid.warnings)
  const roadNodes: Record<string, XY> = {}

  // Junctions: a vertex each, inside the area, apart from one another; in a channel, the nearest channel vertex.
  const pins: { id: string; xy: XY }[] = []
  const inside: { id: string; xy: XY }[] = []
  const tooClose: string[] = []
  const placed: XY[] = []
  if (req.pin_nodes !== false) {
    for (const id of p.model.junctions.keys()) {
      const c = p.model.coordinates.get(id)
      if (!c) continue
      const xy: XY = [c[0], c[1]]
      if (!pointInRing(xy[0], xy[1], outer) || distToRing(xy[0], xy[1], outer) < 0.5 * minSize) continue
      if (inChannel(xy[0], xy[1])) {
        inside.push({ id, xy })
        continue
      }
      if (placed.some((q) => Math.hypot(q[0] - xy[0], q[1] - xy[1]) < reach)) {
        tooClose.push(id)
        continue
      }
      placed.push(xy)
      if (inRoad(paved, xy[0], xy[1], reach)) roadNodes[id] = xy
      else pins.push({ id, xy })
    }
  }
  if (tooClose.length)
    warnings.push(`${tooClose.length} nodes sit closer than ${+reach.toPrecision(3)} to another node and aren't placed on the mesh: ${tooClose.slice(0, 8).join(', ')}${tooClose.length > 8 ? '…' : ''}`)
  if (inside.length) warnings.push(`${inside.length} junctions sit in a river channel; each is coupled to the channel vertex nearest it.`)
  const nRoad = Object.keys(roadNodes).length
  if (nRoad) warnings.push(`${nRoad} junctions sit in a road; each is coupled to the gutter vertex nearest it.`)

  // Break lines: open-channel links (and no layers online yet).
  const raw: XY[][] = []
  if (req.follow_channels !== false) {
    for (const [id, a] of p.model.conduits) {
      const xs = p.model.xsections.get(id)
      if (!xs || !OPEN_CHANNEL_SHAPES.has(String(xs.shape ?? '').toUpperCase())) continue
      const line: XY[] = []
      const s = p.model.coordinates.get(String(a.from_node)), e = p.model.coordinates.get(String(a.to_node))
      if (s) line.push([s[0], s[1]])
      for (const v of p.model.vertices.get(id) ?? []) line.push([v[0], v[1]])
      if (e) line.push([e[0], e[1]])
      if (line.length >= 2) raw.push(line)
    }
  }
  if (req.breakline_layer_ids?.length) warnings.push('Line layers guide the mesh in Saturday-SWMM Desktop only; Online follows the open-channel links.')
  const lines = cleanLines(raw, outer, (x, y) => inChannel(x, y) || inRoad(paved, x, y, reach), pins.map((q) => q.xy), minSize)

  // The request.
  progress?.('Meshing with MeshKit')
  const mk = await loadMeshKit()
  const points: number[] = []
  const paths: MeshRequest['paths'] = []
  const add = (line: XY[]) => {
    const start = points.length / 2
    for (const [x, y] of line) points.push(x, y)
    return line.map((_, i) => start + i)
  }
  const outerAt = paths.length
  paths.push({ kind: 0, vertices: [], marker: 1 })
  for (const l of lines) paths.push({ kind: 2, vertices: add(l), marker: 3 })
  const fixedStart = points.length / 2
  add([...pins.map((q) => q.xy), ...corners.flatMap((c) => c.seeds)])
  const patches: QuadPatch[] = []
  const lay = (q: Patch, tag: string) => patches.push({ xy: q.xy.flat(), quads: q.quads.flat(), boundary: q.boundary.flat(), tag })
  for (const f of fitted) {
    if (f.patch) {
      lay(f.patch, f.label)
      continue
    }
    const patch = mk.makeBankPairPatch({ bankA: Float64Array.from(f.left.flat()), bankB: Float64Array.from(f.right.flat()), across: f.across, along: 0, tag: f.label })
    if (!patch.ok) throw new MeshError(400, `${f.label}: MeshKit couldn't fill it with quads (${patch.message}).`)
    patches.push(patch)
  }
  for (const s of roads) lay(s.patch, s.name)
  for (const c of corners) for (const q of c.patches) lay(q, c.name)
  // A channel that runs out of the area ends on its edge: put those patch corners in the edge
  // itself, or MeshKit reads the edge as crossing the channel by a rounding error.
  const onEdge: [number, number, number][][] = outer.map(() => [])
  for (const pt of patches)
    for (let v = 0; v < pt.xy.length / 2; v++) {
      const x = pt.xy[2 * v]!, y = pt.xy[2 * v + 1]!
      outer.forEach(([ax, ay], k) => {
        const [bx, by] = outer[(k + 1) % outer.length]!
        const L2 = (bx - ax) ** 2 + (by - ay) ** 2
        if (!L2) return
        const t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L2
        const d = Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / Math.sqrt(L2)
        if (t > 0 && t < 1 && d < 1e-3 * minSize) onEdge[k]!.push([t, x, y])
      })
    }
  const edgeRing: XY[] = []
  outer.forEach((q, k) => { edgeRing.push(q); for (const [, x, y] of onEdge[k]!.sort((a, b) => a[0] - b[0])) edgeRing.push([x, y]) })
  paths[outerAt]!.vertices = add(edgeRing)
  // MeshKit refuses a channel quad bigger than the size field asks for where it sits, so the
  // size at a feature is never below the channels' quads (and line corridors stay out of them).
  let quadSize = 0
  for (const pt of patches)
    for (let i = 0; i < pt.quads.length; i += 4) {
      let a = 0, e = 0
      for (let k = 0; k < 4; k++) {
        const u = pt.quads[i + k]!, v = pt.quads[i + ((k + 1) % 4)]!
        const [ux, uy, vx, vy] = [pt.xy[2 * u]!, pt.xy[2 * u + 1]!, pt.xy[2 * v]!, pt.xy[2 * v + 1]!]
        a += ux * vy - vx * uy
        e = Math.max(e, Math.hypot(vx - ux, vy - uy))
      }
      quadSize = Math.max(quadSize, 1.05 * Math.sqrt(Math.abs(a) / 2), 1.05 * e)
    }
  // Neither a channel's cut-in bed nor a road's crown and curbs are in the DEM the mesh is checked against.
  const bands = [...fitted, ...roads.map((s) => ({ left: s.rows.map((w) => w[0] as XY), right: s.rows.map((w) => w[w.length - 1] as XY) })),
    ...corners.flatMap((c) => c.curbs.map((k) => ({ left: k.map((w) => w[0] as XY), right: k.map((w) => w[1] as XY) })))]
  const nearSize = Math.min(maxSize, Math.max(minSize, 0.5 * maxSize, quadSize))
  const request: MeshRequest = {
    points: Float64Array.from(points),
    paths,
    maximumSize: maxSize,
    metadata: { horizontalMetresPerUnit: hM, verticalMetresPerUnit: vM, crs: p.crs ?? '', description: 'Saturday-SWMM 2D surface' },
    options: {
      cells: patches.length ? 'automaticMixed' : 'triangles',
      minimumTarget: minSize,
      strictSizing: false,
      // The strips behind curbs are 4 ft wide: at 2 they ring every street with small triangles (as BESIDE_CURBS on the desktop).
      adjacentRatio: roads.length ? 4 : 2,
      minimumAngleDegrees: roads.length ? 20 : 28,
      smoothingPasses: 2,
      coarsenPasses: 2,
      flatElevation: Number(constZ ?? 0),
      ...(grid && tol > 0 ? { terrainTolerance: tol } : {}),
    },
    limits: { maxCells: MAX_CELLS, maxVertices: MAX_CELLS },
    ...(grid ? { raster: bands.length ? levelChannels(grid, bands) : grid } : {}),
    ...(patches.length ? { fixedPatches: patches } : {}),
  }
  if ((lines.length || pins.length || patches.length) && minSize < maxSize)
    request.sizeField = { nearSize, gradation: 0.25, maxSize, regions: corridors(lines, 2 * minSize)
        // A corridor's small cells grade up at 0.25 a unit, so keep them that far from the quads.
        .filter((r) => {
          const reach = quadSize + (quadSize - minSize) / 0.25
          if (r.some(([x, y]) => inRoad(paved, x, y, reach))) return false
          return !fitted.some((f) => ringsOverlap(r, f.ring) || r.some(([x, y]) => distToRing(x, y, f.ring) < reach) || f.ring.some(([x, y]) => distToRing(x, y, r) < reach))
        })
        .map((r) => ({ ring: Float64Array.from(r.flat()), h: minSize })) }
  ;(globalThis as { __meshRequests?: unknown[] }).__meshRequests?.push(request)
  let res: MeshResult
  try {
    res = mk.runJob(request)
    // MeshKit refuses a channel's quads (a fixed patch) that miss the terrain tolerance: level
    // a wider band past the banks, then, failing that, size without the terrain.
    const terrainMiss = (r: MeshResult) => !r.ok && r.code === 'fixed_patch' && /terrain/i.test(r.message)
    if (terrainMiss(res) && grid && bands.length) res = mk.runJob({ ...request, raster: levelChannels(grid, bands, 2) })
    if (terrainMiss(res)) {
      res = mk.runJob({ ...request, options: { ...request.options, terrainTolerance: 0 } })
      if (res.ok) warnings.push("Cells weren't sized to the terrain: the river channels' banks or the roads' edges are too sharp a step in the DEM for it. Lower the smallest cell size or raise the terrain tolerance to size them.")
    }
  } catch (e) {
    throw new MeshError(400, `Meshing failed: ${(e as Error).message}`)
  }
  if (!res.ok) {
    const msg = /resource|limit/i.test(res.status)
      ? `The mesh would need more than ${MAX_CELLS.toLocaleString()} cells. Raise the largest and smallest cell sizes or draw a smaller area.`
      : res.message || res.status
    throw new MeshError(400, `Meshing failed: ${msg}`)
  }
  const rep = res.report
  for (const [n, text] of [
    [rep.sizeConflicts, 'cells are larger than the sizing asks for'],
    [rep.terrainConflicts, 'cells depart from the DEM by more than the terrain tolerance (usually sharp breaks narrower than the smallest cell)'],
    [rep.terrainUnknown, 'cells have no DEM under part of them'],
  ] as [number, string][])
    if (n) warnings.push(`${n.toLocaleString()} ${text}.`)

  const nv = res.xyz.length / 3
  const vertices: [number, number, number][] = []
  for (let i = 0; i < nv; i++) {
    const x = res.xyz[3 * i]!, y = res.xyz[3 * i + 1]!
    vertices.push([x, y, grid ? sampleGrid(grid, x, y) : Number(constZ ?? 0)])
  }
  const triangles: [number, number, number][] = []
  for (let i = 0; i < res.triangles.length; i += 3) triangles.push([res.triangles[i]!, res.triangles[i + 1]!, res.triangles[i + 2]!])
  const quads: [number, number, number, number][] = []
  for (let i = 0; i < res.quads.length; i += 4) quads.push([res.quads[i]!, res.quads[i + 1]!, res.quads[i + 2]!, res.quads[i + 3]!])
  const nodeVertices: [number, string][] = pins.map((q, i) => [res.sourceVertex[fixedStart + i]!, q.id] as [number, string]).filter(([v]) => v < nv)
  for (const q of inside) {
    let best = 0, bd = Infinity
    for (let v = 0; v < nv; v++) {
      const d = (vertices[v]![0] - q.xy[0]) ** 2 + (vertices[v]![1] - q.xy[1]) ** 2
      if (d < bd) {
        bd = d
        best = v
      }
    }
    nodeVertices.push([best, q.id])
  }
  return {
    vertices, triangles, quads, nodeVertices,
    roadStrips: roads,
    roadCorners: corners,
    roadNodes,
    channels: fitted.map((f) => f.spec),
    channelRings: fitted.map((f) => f.ring),
    maxSize, minSize, tolerance: tol, breaklines: lines.length, warnings,
  }
}

/** The mesh as the Settings page's preview reads it (the desktop's preview_payload). */
export function previewPayload(m: BrowserMesh, req: MeshGenerateRequest): MeshPreviewResponse {
  const p = getProject()!
  const n = Number(req.mannings_n ?? 0.03)
  const chN = m.channels.map((c) => Number(c.mannings_n ?? 0.035))
  const features: FeatureCollection['features'] = []
  const sizes: number[] = []
  const coords = (ids: number[]) => [[...ids.map((i) => [m.vertices[i]![0], m.vertices[i]![1]]), [m.vertices[ids[0]!]![0], m.vertices[ids[0]!]![1]]]]
  const area = (ids: number[]) => {
    let a = 0
    for (let k = 0; k < ids.length; k++) {
      const u = m.vertices[ids[k]!]!, v = m.vertices[ids[(k + 1) % ids.length]!]!
      a += u[0] * v[1] - v[0] * u[1]
    }
    return Math.abs(a) / 2
  }
  let channelCells = 0, roadCells = 0
  const cellN = (ids: number[]) => {
    let x = 0, y = 0
    for (const i of ids) {
      x += m.vertices[i]![0] / ids.length
      y += m.vertices[i]![1] / ids.length
    }
    const s = ids.length === 4 ? m.roadStrips.find((q) => x > q.box[0] && x < q.box[2] && y > q.box[1] && y < q.box[3] && pointInRing(x, y, pavementRing(q))) : undefined
    if (s) {
      roadCells++
      return s.mannings_n
    }
    const corner = ids.length === 3 ? m.roadCorners.find((q) => x > q.box[0] && x < q.box[2] && y > q.box[1] && y < q.box[3] && pointInRing(x, y, q.ring)) : undefined
    if (corner) {
      roadCells++
      return corner.mannings_n
    }
    const k = m.channelRings.findIndex((r) => pointInRing(x, y, r))
    if (k >= 0) channelCells++
    return k >= 0 ? chN[k]! : n
  }
  m.triangles.forEach((t, i) => {
    sizes.push(Math.sqrt((4 * area(t)) / Math.sqrt(3)))
    features.push({ type: 'Feature', id: i, properties: { id: i, n: cellN(t) }, geometry: { type: 'Polygon', coordinates: coords(t) } })
  })
  m.quads.forEach((q, i) => {
    sizes.push(Math.sqrt(area(q)))
    features.push({ type: 'Feature', id: m.triangles.length + i, properties: { id: m.triangles.length + i, n: cellN(q), quad: true }, geometry: { type: 'Polygon', coordinates: coords(q) } })
  })
  sizes.sort((a, b) => a - b)
  const pct = (f: number) => sizes[Math.min(sizes.length - 1, Math.floor(f * (sizes.length - 1)))] ?? 0
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of m.vertices) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  return {
    crs: p.crs ?? '',
    bounds: { minx: x0, miny: y0, maxx: x1, maxy: y1 },
    geojson: { type: 'FeatureCollection', features },
    counts: {
      vertices: m.vertices.length,
      triangles: m.triangles.length,
      nodes_on_mesh: m.nodeVertices.length + Object.keys(m.roadNodes).length,
      breaklines: m.breaklines,
      quads: m.quads.length,
      channels: m.channels.length,
      channel_cells: channelCells,
      road_strips: m.roadStrips.filter((s) => !s.joins).length,
      road_corners: m.roadCorners.length + m.roadStrips.filter((s) => s.joins).length,
      road_cells: roadCells,
      road_length: Math.round(m.roadStrips.reduce((s, q) => s + lineLength(q.rows.map((w) => [(w[0]![0]! + w[w.length - 1]![0]!) / 2, (w[0]![1]! + w[w.length - 1]![1]!) / 2] as XY)), 0)),
    },
    sizes: { smallest: pct(0), p5: pct(0.05), median: pct(0.5), p95: pct(0.95), largest: pct(1) },
    warnings: m.warnings,
    cell_size: m.maxSize,
    min_cell_size: m.minSize,
    terrain_tolerance: m.tolerance,
    mannings_n: n,
    dem_layer_id: req.dem_layer_id ?? null,
    mesher: `HydroCouple MeshKit ${MESHKIT_VERSION} (in the browser)`,
  }
}

/** The body of POST /api/model/2d-mesh for this mesh. */
export function writeBody(m: BrowserMesh, req: MeshGenerateRequest) {
  return {
    vertices: m.vertices,
    triangles: m.triangles,
    quads: m.quads,
    mannings_n: Number(req.mannings_n ?? 0.03),
    channels: m.channels,
    node_vertices: m.nodeVertices,
    road_strips: m.roadStrips.map(({ name, rows, mannings_n, curb, cross_slope, mouths, joins }) => ({ name, rows, mannings_n, curb, cross_slope, mouths, joins })),
    road_corners: m.roadCorners.map(({ name, ring, curbs, rises, mannings_n }) => ({ name, ring, curbs, rises, mannings_n })),
    road_nodes: m.roadNodes,
  }
}

/** The channels as drawn, checked (banks or centerline + width) without meshing. */
export function checkChannels(channels: RiverChannelSpec[]): string[] {
  const out: string[] = []
  channels.forEach((c, i) => {
    try {
      banksOf(c)
    } catch (e) {
      out.push(`${c.name || `Channel ${i + 1}`}: ${(e as Error).message}`)
    }
  })
  return out
}
