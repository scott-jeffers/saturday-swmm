/**
 * 2D results for the browser viewer, from a compact "SS2D" package:
 * mesh, per-period depths and the peak-depth envelope, as built by
 * scripts/build_viewer_2d_example.py (usually gzipped as .ss2d.gz).
 *
 * Layout (little-endian):
 *   "SS2D" | u32 version | u32 headerBytes | header JSON | pad to 8
 *   f64[2·V] vertices (x,y in the header's CRS)
 *   u32[3·T] triangles
 *   f32[T]   envelope (peak depth, m)
 *   u16[T] × P  depth per period, in header.depth_scale units (0.001 = mm)
 *   i16[2·T] × P  (version 2+) vx then vy per period, in header.velocity_scale units
 *   (version 3) pad to 4, then for each of header.extra: f32[T] envelope, f32[T] × P values
 *   (other surface variables, such as OpenSWMM 6's groundwater under the mesh)
 */

/** Depth (m) a surface cell must exceed to count as flooded when finding the flood peak. */
const FLOOD_PEAK_DEPTH_M = 0.15

/** A surface variable besides depth and velocity, as /api/2d/metadata lists it. */
export type TwoDExtraVariable = { id: string; label: string; unit: string }

/** Below this depth (m) a cell is dry for speed, depth × velocity and hazard. */
const HAZARD_DRY_M = 0.01
/** AIDR (2017) Guideline 7-3 hazard curves: class upper limits (depth m, speed m/s, depth × speed m²/s); past H5 is H6. */
const HAZARD_LIMITS: [number, number, number][] = [[0.3, 2, 0.3], [0.5, 2, 0.6], [1.2, 2, 0.6], [2, 2, 1], [4, 4, 4]]

/** AIDR flood hazard class: 1 (H1) … 6 (H6). Matches the desktop app's. */
export function hazardClass(d: number, v: number): number {
  for (let k = 0; k < HAZARD_LIMITS.length; k++) {
    const [dm, vm, dvm] = HAZARD_LIMITS[k]!
    if (d <= dm && v <= vm && d * v <= dvm) return k + 1
  }
  return 6
}

const DERIVED = {
  speed: { label: 'Water speed', si: 'm/s', us: 'ft/s', usFactor: 1 / 0.3048 },
  dv: { label: 'Depth × velocity', si: 'm²/s', us: 'ft²/s', usFactor: 1 / 0.3048 ** 2 },
  hazard: { label: 'Flood hazard', si: '', us: '', usFactor: 1 },
} as const
export type DerivedId = keyof typeof DERIVED

export type TwoDHeader = {
  crs: string
  vertex_count: number
  triangle_count: number
  period_count: number
  times: string[]
  times_sec: number[]
  report_step_sec: number
  dry_depth: number
  depth_scale: number
  velocity_scale?: number
  unit: string
  period_max: number[]
  peak_depth_max: number
  source?: string
  extra?: TwoDExtraVariable[]
  /** River channel (quad) cells, drawn as two triangles each after the triangle cells. */
  quad_count?: number
}

export class TwoDPackageError extends Error {}

export class TwoDPackage {
  readonly header: TwoDHeader
  readonly vertices: Float64Array
  readonly triangles: Uint32Array
  readonly envelope: Float32Array
  private readonly depths: Uint16Array
  private readonly vel: Int16Array | null
  private readonly extras = new Map<string, { info: TwoDExtraVariable; envelope: Float32Array; values: Float32Array }>()
  private bounds: { minx: number; miny: number; maxx: number; maxy: number } | null = null

  constructor(buf: ArrayBuffer) {
    const dv = new DataView(buf)
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3))
    if (magic !== 'SS2D') throw new TwoDPackageError('Not a Saturday-SWMM 2D results package')
    const version = dv.getUint32(4, true)
    if (version < 1 || version > 3) throw new TwoDPackageError(`Unsupported 2D package version ${version}`)
    const hlen = dv.getUint32(8, true)
    this.header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, hlen))) as TwoDHeader
    let off = 12 + hlen
    off = Math.ceil(off / 8) * 8
    const h = this.header
    this.vertices = new Float64Array(buf, off, h.vertex_count * 2)
    off += h.vertex_count * 16
    this.triangles = new Uint32Array(buf, off, h.triangle_count * 3)
    off += h.triangle_count * 12
    this.envelope = new Float32Array(buf, off, h.triangle_count)
    off += h.triangle_count * 4
    this.depths = new Uint16Array(buf, off, h.triangle_count * h.period_count)
    off += h.triangle_count * h.period_count * 2
    this.vel = version >= 2 ? new Int16Array(buf, off, h.triangle_count * h.period_count * 2) : null
    if (version < 3) return
    off += h.triangle_count * h.period_count * 4
    off = Math.ceil(off / 4) * 4
    for (const info of h.extra ?? []) {
      const envelope = new Float32Array(buf, off, h.triangle_count)
      off += h.triangle_count * 4
      const values = new Float32Array(buf, off, h.triangle_count * h.period_count)
      off += h.triangle_count * h.period_count * 4
      this.extras.set(info.id, { info, envelope, values })
    }
  }

  /** Another surface variable (e.g. gw_depth), when the package has it. */
  extra(id: string) {
    return this.extras.get(id)?.info ?? null
  }

  /** An extra variable in one period, or its envelope (period null). */
  extraValues(id: string, p: number | null): Float32Array {
    const x = this.extras.get(id)
    const h = this.header
    if (!x) return new Float32Array(h.triangle_count)
    if (p === null) return new Float32Array(x.envelope)
    const i = Math.max(0, Math.min(h.period_count - 1, Math.trunc(p)))
    return x.values.slice(i * h.triangle_count, (i + 1) * h.triangle_count)
  }

  /** Water speed, depth × velocity or flood hazard class, when the package has velocities. */
  derived(id: string, us: boolean): TwoDExtraVariable | null {
    if (!this.vel || !(id in DERIVED)) return null
    const d = DERIVED[id as DerivedId]
    return { id, label: d.label, unit: us ? d.us : d.si }
  }

  /** A derived variable in one period, or its worst over the run (period null), in display units. */
  derivedValues(id: DerivedId, p: number | null, us: boolean): Float32Array {
    const h = this.header
    if (p === null) {
      const acc = new Float32Array(h.triangle_count)
      for (let i = 0; i < h.period_count; i++) {
        const v = this.derivedValues(id, i, us)
        for (let k = 0; k < v.length; k++) if (v[k]! > acc[k]!) acc[k] = v[k]!
      }
      return acc
    }
    const dep = this.period(p)
    const vx = this.velocity(p, 'vx')
    const vy = this.velocity(p, 'vy')
    const f = us ? DERIVED[id].usFactor : 1
    const out = new Float32Array(h.triangle_count)
    for (let k = 0; k < out.length; k++) {
      const dk = dep[k]!
      if (!(dk > HAZARD_DRY_M)) continue
      const sp = Math.hypot(vx[k]!, vy[k]!)
      out[k] = id === 'speed' ? sp * f : id === 'dv' ? dk * sp * f : hazardClass(dk, sp)
    }
    return out
  }

  get hasVelocity() {
    return this.vel != null
  }

  /** vx ('vx') or vy ('vy') of every triangle in one period, m/s. */
  velocity(p: number, comp: 'vx' | 'vy'): Float32Array {
    const h = this.header
    const n = h.triangle_count
    const out = new Float32Array(n)
    if (!this.vel) return out
    const i = Math.max(0, Math.min(h.period_count - 1, Math.trunc(p)))
    const base = (i * 2 + (comp === 'vy' ? 1 : 0)) * n
    const sc = h.velocity_scale ?? 0.01
    for (let k = 0; k < n; k++) out[k] = this.vel[base + k]! * sc
    return out
  }

  /** Depth of every triangle in one period, in metres. */
  period(p: number): Float32Array {
    const h = this.header
    const i = Math.max(0, Math.min(h.period_count - 1, Math.trunc(p)))
    const src = this.depths.subarray(i * h.triangle_count, (i + 1) * h.triangle_count)
    const out = new Float32Array(h.triangle_count)
    for (let k = 0; k < src.length; k++) out[k] = src[k]! * h.depth_scale
    return out
  }

  faceSeries(t: number): number[] {
    const h = this.header
    const out: number[] = new Array(h.period_count)
    for (let p = 0; p < h.period_count; p++) out[p] = this.depths[p * h.triangle_count + t]! * h.depth_scale
    return out
  }

  meshBounds() {
    if (this.bounds) return this.bounds
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
    const v = this.vertices
    for (let i = 0; i < v.length; i += 2) {
      const x = v[i]!, y = v[i + 1]!
      if (x < minx) minx = x
      if (x > maxx) maxx = x
      if (y < miny) miny = y
      if (y > maxy) maxy = y
    }
    this.bounds = { minx, miny, maxx, maxy }
    return this.bounds
  }

  // ------------------------------------------------------------ API shapes
  info(name: string) {
    const h = this.header
    return {
      has_mesh: true,
      vertex_count: h.vertex_count,
      triangle_count: h.triangle_count,
      output_file: name,
      report_2d: true,
      dry_depth: h.dry_depth,
      twod_path: name,
      has_results: true,
      mesh_file: name,
      boundary_edge_count: 0,
    }
  }

  mesh() {
    const h = this.header
    const vertices: number[][] = new Array(h.vertex_count)
    for (let i = 0; i < h.vertex_count; i++) vertices[i] = [this.vertices[2 * i]!, this.vertices[2 * i + 1]!]
    const triangles: number[][] = new Array(h.triangle_count)
    for (let i = 0; i < h.triangle_count; i++) triangles[i] = [this.triangles[3 * i]!, this.triangles[3 * i + 1]!, this.triangles[3 * i + 2]!]
    return {
      crs: h.crs,
      bounds: this.meshBounds(),
      geojson: { type: 'FeatureCollection', features: [] },
      vertices,
      triangles,
      counts: { vertices: h.vertex_count, triangles: h.triangle_count, quads: h.quad_count ?? 0 },
      cell_of: this.cellOf(),
      options: {},
      mesh_file: h.source ?? null,
    }
  }

  periods() {
    const h = this.header
    this.floodPeakCache ??= this.floodPeak()
    const { period, area } = this.floodPeakCache
    return {
      period_count: h.period_count, times: h.times, times_sec: h.times_sec, peak_depth_max: h.peak_depth_max,
      peak_period: period, peak_time: period != null ? (h.times[period] ?? null) : null, peak_flooded_area: area,
    }
  }

  private floodPeakCache: { period: number | null; area: number | null } | null = null

  /**
   * The period with the largest flooded area (cells deeper than FLOOD_PEAK_DEPTH_M), or with the
   * most water on the surface when nothing gets that deep. Same rule as the desktop app's backend.
   */
  private floodPeak(): { period: number | null; area: number | null } {
    const h = this.header
    const n = h.triangle_count
    if (h.period_count < 1 || n < 1) return { period: null, area: null }
    const area = new Float64Array(n)
    const v = this.vertices
    const t = this.triangles
    for (let k = 0; k < n; k++) {
      const a = t[3 * k]!, b = t[3 * k + 1]!, c = t[3 * k + 2]!
      area[k] = Math.abs((v[2 * b]! - v[2 * a]!) * (v[2 * c + 1]! - v[2 * a + 1]!) - (v[2 * c]! - v[2 * a]!) * (v[2 * b + 1]! - v[2 * a + 1]!)) / 2
    }
    const wet = FLOOD_PEAK_DEPTH_M / h.depth_scale
    let bestFlood = 0, floodP = -1, bestVol = 0, volP = -1
    for (let p = 0; p < h.period_count; p++) {
      let flood = 0, vol = 0
      const base = p * n
      for (let k = 0; k < n; k++) {
        const d = this.depths[base + k]!
        if (d > wet) flood += area[k]!
        vol += d * area[k]!
      }
      if (flood > bestFlood) { bestFlood = flood; floodP = p }
      if (vol > bestVol) { bestVol = vol; volP = p }
    }
    if (floodP >= 0) return { period: floodP, area: bestFlood }
    if (volP >= 0) return { period: volP, area: 0 }
    return { period: null, area: null }
  }

  metadata(name: string, us = false) {
    const h = this.header
    return {
      path: name,
      period_count: h.period_count,
      triangle_count: h.triangle_count,
      variables: [
        { id: 'depth', label: 'Depth', unit: h.unit },
        ...(this.vel ? [{ id: 'vx', label: 'Velocity X', unit: 'm/s' }, { id: 'vy', label: 'Velocity Y', unit: 'm/s' }] : []),
        ...[...this.extras.values()].map((x) => x.info),
        ...(this.vel ? (Object.keys(DERIVED) as DerivedId[]).map((id) => this.derived(id, us)!) : []),
      ],
      report_step_sec: h.report_step_sec,
      out_period_count: null,
      periods_match_out: null,
    }
  }

  /** Cell of each drawn triangle when the mesh has quads (two triangles each, after the triangle cells). */
  cellOf(): number[] | null {
    const q = this.header.quad_count ?? 0
    if (!q) return null
    const nt = this.header.triangle_count - 2 * q
    const out: number[] = new Array(this.header.triangle_count)
    for (let i = 0; i < nt; i++) out[i] = i
    for (let j = 0; j < q; j++) out[nt + 2 * j] = out[nt + 2 * j + 1] = nt + j
    return out
  }

  faceInfo(t: number) {
    const tri = [this.triangles[3 * t]!, this.triangles[3 * t + 1]!, this.triangles[3 * t + 2]!]
    const q = this.header.quad_count ?? 0
    const nt = this.header.triangle_count - 2 * q
    if (q && t >= nt) {
      // Half of a quad: the whole cell, (a, b, c) + (a, c, d).
      const first = t - ((t - nt) % 2)
      tri.length = 0
      tri.push(this.triangles[3 * first]!, this.triangles[3 * first + 1]!, this.triangles[3 * first + 2]!, this.triangles[3 * (first + 1) + 2]!)
    }
    return {
      triangle_index: t,
      cell_index: q && t >= nt ? nt + Math.floor((t - nt) / 2) : t,
      cell_kind: q && t >= nt ? 'quad' : 'triangle',
      mannings_n: NaN,
      z_min: NaN,
      z_max: NaN,
      z_mean: NaN,
      area: null,
      coupled_node: null,
      cd: null,
      coupling_area: null,
      vertices: tri.map((i) => [this.vertices[2 * i]!, this.vertices[2 * i + 1]!]),
    }
  }

  faceSeriesResponse(t: number, variable = 'depth', us = false) {
    const h = this.header
    const dv = this.derived(variable, us)
    if (dv) {
      const values: number[] = new Array(h.period_count)
      for (let p = 0; p < h.period_count; p++) values[p] = this.derivedValues(variable as DerivedId, p, us)[t]!
      return { object_id: String(t), variable, variable_label: dv.label, unit: dv.unit, report_step_sec: h.report_step_sec, values, times_sec: h.times_sec, times: h.times }
    }
    const x = this.extras.get(variable)
    if (x) {
      const values: number[] = new Array(h.period_count)
      for (let p = 0; p < h.period_count; p++) values[p] = x.values[p * h.triangle_count + t]!
      return { object_id: String(t), variable, variable_label: x.info.label, unit: x.info.unit, report_step_sec: h.report_step_sec, values, times_sec: h.times_sec, times: h.times }
    }
    return {
      object_id: String(t),
      variable: 'depth',
      variable_label: 'Depth',
      unit: h.unit,
      report_step_sec: h.report_step_sec,
      values: this.faceSeries(t),
      times_sec: h.times_sec,
      times: h.times,
    }
  }
}

/** Read a .ss2d or gzipped .ss2d.gz file. */
export async function readTwoDPackage(buf: ArrayBuffer): Promise<{ pkg: TwoDPackage; raw: ArrayBuffer }> {
  const u8 = new Uint8Array(buf, 0, Math.min(4, buf.byteLength))
  let raw = buf
  if (u8[0] === 0x1f && u8[1] === 0x8b) {
    const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
    raw = await new Response(ds).arrayBuffer()
  }
  return { pkg: new TwoDPackage(raw), raw }
}
