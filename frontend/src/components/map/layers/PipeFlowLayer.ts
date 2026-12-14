/**
 * Flow lines along the pipes, drawn on the GPU.
 *
 * Each pipe carries small tapered droplets that slide downstream, faster in
 * pipes running fuller. Nothing moves on the CPU per frame: the droplets'
 * positions come from a clock in the vertex shader, so a frame is one
 * instanced draw call however many pipes the model has.
 *
 * Droplet slots are laid out once per half zoom level, for the area around the
 * view only, and capped, so a citywide model costs the same as a small one.
 * Zoomed out, only the busiest pipes carry droplets.
 */

import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl'
import { MercatorCoordinate } from 'maplibre-gl'
import type { FeatureCollection, Position } from 'geojson'
import { groundGrid, hasTerrain, onGroundChange } from './terrain'
import { noteMapActivity, requestAnimationRepaint } from './animationPacer'
import { isWebGL2, localMatrix, mercPerPx, prefersReducedMotion, program, smoothstep, STREAK_FS, STREAK_QUAD, uniforms } from './flowGl'

export const PIPE_FLOW_LAYER_ID = 'flow-pipes'

/** Gap between droplets on screen (CSS px), at the start of each half zoom level. */
export const SPACING_PX = 28
/** Droplet speed on screen (CSS px/s): this at the lowest flow, plus EXTRA_SPEED at the run's peak. */
const MIN_SPEED = 16
const EXTRA_SPEED = 64
/** Most droplet slots laid out at once (the GPU draws them all in one call). */
export const MAX_SLOTS = 60_000
const FLOATS_PER_SLOT = 8

/** Pipes below this flow ratio carry no droplets at this zoom: the citywide view shows the trunk sewers. */
export function minRatioAt(zoom: number): number {
  return Math.min(0.3, Math.max(0, (12.5 - zoom) * 0.15))
}

/** Pipes cut into straight segments, in Mercator units relative to an origin. */
export type PipeSegments = {
  count: number
  /** ax, ay, bx, by per segment. */
  ends: Float32Array
  /** Distance from the pipe's start to the segment's start, and the segment's length. */
  s0: Float32Array
  len: Float32Array
  /** The feature each segment belongs to. */
  pipe: Uint32Array
  kind: Uint8Array
  /** lng, lat of each segment's two ends (for ground heights under 3D terrain). */
  lngLat: Float64Array
  kinds: string[]
  /** Local box of all segments. */
  box: [number, number, number, number]
}

export function buildSegments(fc: FeatureCollection, ox: number, oy: number): PipeSegments {
  const kinds: string[] = []
  const kindIdx = new Map<string, number>()
  let n = 0
  for (const f of fc.features) if (f.geometry?.type === 'LineString') n += Math.max(0, f.geometry.coordinates.length - 1)
  const ends = new Float32Array(n * 4)
  const s0 = new Float32Array(n)
  const len = new Float32Array(n)
  const pipe = new Uint32Array(n)
  const kind = new Uint8Array(n)
  const lngLat = new Float64Array(n * 4)
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  let i = 0
  for (let fi = 0; fi < fc.features.length; fi++) {
    const f = fc.features[fi]!
    if (f.geometry?.type !== 'LineString') continue
    const p = f.properties ?? {}
    const k = String(p.link_kind ?? 'conduit')
    let ki = kindIdx.get(k)
    if (ki == null) {
      ki = kinds.length
      kinds.push(k)
      kindIdx.set(k, ki)
    }
    const cs = f.geometry.coordinates as Position[]
    let dist = 0
    let prev = MercatorCoordinate.fromLngLat([cs[0]![0]!, cs[0]![1]!])
    for (let j = 1; j < cs.length; j++) {
      const cur = MercatorCoordinate.fromLngLat([cs[j]![0]!, cs[j]![1]!])
      const ax = prev.x - ox, ay = prev.y - oy, bx = cur.x - ox, by = cur.y - oy
      const l = Math.hypot(bx - ax, by - ay)
      ends.set([ax, ay, bx, by], i * 4)
      lngLat.set([cs[j - 1]![0]!, cs[j - 1]![1]!, cs[j]![0]!, cs[j]![1]!], i * 4)
      s0[i] = dist
      len[i] = l
      pipe[i] = fi
      kind[i] = ki
      dist += l
      minx = Math.min(minx, ax, bx)
      maxx = Math.max(maxx, ax, bx)
      miny = Math.min(miny, ay, by)
      maxy = Math.max(maxy, ay, by)
      prev = cur
      i++
    }
  }
  return { count: i, ends, s0, len, pipe, kind, lngLat, kinds, box: [minx, miny, maxx, maxy] }
}

/** Cheap fingerprint of a link layer's geometry: changes when links are added, removed or moved. */
export function geometryKey(fc: FeatureCollection): string {
  let n = 0
  let h = 0
  for (const f of fc.features) {
    if (f.geometry?.type !== 'LineString') continue
    const c = f.geometry.coordinates
    n += c.length
    for (const p of c) h = (h * 31 + p[0]! * 1e6 + p[1]! * 1e5) % 1e12
  }
  return `${fc.features.length}:${n}:${h}`
}

export type SlotBuild = { data: Float32Array; z: Float32Array; count: number; spacing: number }

/**
 * Droplet slots for every segment inside `view` (local box, or null for all):
 * one per spacing step that the segment covers. Each slot is
 * ax, ay, bx, by, s0, len, k, flow; the shader puts droplet k at
 * (k + phase) × spacing along its pipe and drops it unless that lies on the segment.
 * `flows` is each pipe's signed flow ratio (negative runs backwards, 0 = still).
 * The spacing doubles until the slots fit under `max`.
 */
export function buildSlots(
  segs: PipeSegments,
  flows: Float32Array,
  spacing: number,
  minRatio: number,
  view: [number, number, number, number] | null,
  kindOn: (kind: number) => boolean,
  segZ: Float32Array | null,
  max = MAX_SLOTS,
): SlotBuild {
  const keep = (i: number) => {
    const r = Math.abs(flows[segs.pipe[i]!] ?? 0)
    if (!(r > 0) || r < minRatio || !kindOn(segs.kind[i]!) || !(segs.len[i]! > 0)) return false
    if (!view) return true
    const e = segs.ends
    const x0 = Math.min(e[i * 4]!, e[i * 4 + 2]!), x1 = Math.max(e[i * 4]!, e[i * 4 + 2]!)
    const y0 = Math.min(e[i * 4 + 1]!, e[i * 4 + 3]!), y1 = Math.max(e[i * 4 + 1]!, e[i * 4 + 3]!)
    return x1 >= view[0] && x0 <= view[2] && y1 >= view[1] && y0 <= view[3]
  }
  for (;;) {
    let count = 0
    for (let i = 0; i < segs.count; i++) {
      if (!keep(i)) continue
      count += Math.floor((segs.s0[i]! + segs.len[i]!) / spacing) - Math.floor(segs.s0[i]! / spacing) + 1
    }
    if (count > max) {
      spacing *= 2
      continue
    }
    const data = new Float32Array(count * FLOATS_PER_SLOT)
    const z = new Float32Array(count * 2)
    let o = 0
    for (let i = 0; i < segs.count; i++) {
      if (!keep(i)) continue
      const a = segs.s0[i]!, l = segs.len[i]!
      const k0 = Math.floor(a / spacing), k1 = Math.floor((a + l) / spacing)
      for (let k = k0; k <= k1; k++) {
        data.set([segs.ends[i * 4]!, segs.ends[i * 4 + 1]!, segs.ends[i * 4 + 2]!, segs.ends[i * 4 + 3]!, a, l, k, flows[segs.pipe[i]!]!], o * FLOATS_PER_SLOT)
        if (segZ) {
          z[o * 2] = segZ[i * 2]!
          z[o * 2 + 1] = segZ[i * 2 + 1]!
        }
        o++
      }
    }
    return { data, z, count, spacing }
  }
}

const VS = `#version 300 es
precision highp float;
in vec2 a_corner;
in vec4 a_seg;
in vec4 a_slot;
in vec2 a_z;
uniform mat4 u_matrix;
uniform vec2 u_clock;
uniform float u_spacing;
uniform vec2 u_viewport;
uniform float u_dpr;
uniform float u_size;
uniform float u_alpha;
uniform float u_rimPx;
out vec2 v_px;
out vec3 v_dim;
out float v_a;
${STREAK_QUAD}
void main() {
  float r = abs(a_slot.w);
  float back = a_slot.w < 0.0 ? 1.0 : 0.0;
  float phase = fract(u_clock.x + u_clock.y * r);
  // Backwards flow: droplets run from the pipe's end toward its start.
  float d = (a_slot.z + mix(phase, 1.0 - phase, back)) * u_spacing;
  float f = (d - a_slot.x) / a_slot.y;
  vec4 ca = u_matrix * vec4(a_seg.xy, a_z.x, 1.0);
  vec4 cb = u_matrix * vec4(a_seg.zw, a_z.y, 1.0);
  if (f < 0.0 || f >= 1.0 || ca.w <= 0.0 || cb.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 dir = (cb.xy / cb.w - ca.xy / ca.w) * u_viewport;
  float dl = length(dir);
  dir = dl > 1e-6 ? dir / dl : vec2(1.0, 0.0);
  dir *= 1.0 - 2.0 * back;
  streakQuad(mix(ca, cb, f), dir, a_corner, (10.0 + 9.0 * r) * u_size, (1.6 + 0.9 * r) * u_size, u_rimPx, u_alpha * (0.8 + 0.2 * r));
}
`

const UNI = ['matrix', 'clock', 'spacing', 'viewport', 'dpr', 'size', 'tail', 'alpha', 'rim', 'rimA', 'rimPx'] as const

export class PipeFlowLayer implements CustomLayerInterface {
  id = PIPE_FLOW_LAYER_ID
  type = 'custom' as const
  renderingMode = '2d' as const

  private map: MapLibreMap | null = null
  private gl: WebGL2RenderingContext | null = null
  private prog: WebGLProgram | null = null
  private u = {} as Record<(typeof UNI)[number], WebGLUniformLocation | null>
  private vao: WebGLVertexArrayObject | null = null
  private cornerBuf: WebGLBuffer | null = null
  private slotBuf: WebGLBuffer | null = null
  private zBuf: WebGLBuffer | null = null

  private fc: FeatureCollection = { type: 'FeatureCollection', features: [] }
  private geomKey = ''
  private flows: Float32Array = new Float32Array(0)
  private segs: PipeSegments | null = null
  private ox = 0
  private oy = 0
  private mercPerMetre = 0
  private segZ: Float32Array | null = null
  private kinds: Set<string> | null = null
  private light = true
  private still = prefersReducedMotion()

  private slots: SlotBuild | null = null
  private builtBucket = NaN
  private builtBox: [number, number, number, number] | null = null
  private dirty = true
  private uploaded = false

  private clock = [0, 0]
  private last = 0
  private mat = new Float32Array(16)
  private detachGround: (() => void) | null = null
  /** Failed to set up (no WebGL2): draw nothing. */
  broken = false

  /**
   * The links as GeoJSON lines with `link_kind`. Laid out again only when the
   * geometry changes, not when a new period brings new flows.
   */
  setPipes(fc: FeatureCollection) {
    const key = geometryKey(fc)
    this.fc = fc
    if (key === this.geomKey) return
    this.geomKey = key
    this.segs = null
    this.dirty = true
    this.map?.triggerRepaint()
  }

  /** Each link's signed flow ratio, in link order (see buildSlots); null = none. */
  setFlows(flows: Float32Array | null) {
    if (flows && flows !== this.flows) noteMapActivity(this.map)
    this.flows = flows ?? new Float32Array(0)
    this.dirty = true
    this.map?.triggerRepaint()
  }

  /** null = every kind. */
  setKinds(kinds: string[] | null) {
    const next = kinds ? new Set(kinds) : null
    const same = next === this.kinds || (next && this.kinds && next.size === this.kinds.size && [...next].every((k) => this.kinds!.has(k)))
    if (same) return
    this.kinds = next
    this.dirty = true
    this.map?.triggerRepaint()
  }

  setOptions(o: { light?: boolean; still?: boolean }) {
    if (o.light != null) this.light = o.light
    if (o.still != null) this.still = o.still
    this.map?.triggerRepaint()
  }

  /** Slots drawn in the last build (diagnostics). */
  get slotCount() {
    return this.slots?.count ?? 0
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map
    if (!isWebGL2(gl)) {
      this.broken = true
      return
    }
    this.gl = gl
    try {
      this.prog = program(gl, VS, STREAK_FS)
    } catch (err) {
      console.warn('Flow lines unavailable', err)
      this.broken = true
      return
    }
    this.u = uniforms(gl, this.prog, UNI)
    this.cornerBuf = gl.createBuffer()
    this.slotBuf = gl.createBuffer()
    this.zBuf = gl.createBuffer()
    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    const loc = (n: string) => gl.getAttribLocation(this.prog!, n)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(loc('a_corner'))
    gl.vertexAttribPointer(loc('a_corner'), 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.slotBuf)
    for (const [name, off] of [['a_seg', 0], ['a_slot', 16]] as const) {
      gl.enableVertexAttribArray(loc(name))
      gl.vertexAttribPointer(loc(name), 4, gl.FLOAT, false, FLOATS_PER_SLOT * 4, off)
      gl.vertexAttribDivisor(loc(name), 1)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.zBuf)
    gl.enableVertexAttribArray(loc('a_z'))
    gl.vertexAttribPointer(loc('a_z'), 2, gl.FLOAT, false, 0, 0)
    gl.vertexAttribDivisor(loc('a_z'), 1)
    gl.bindVertexArray(null)
    this.detachGround = onGroundChange(map, () => this.computeGround())
    map.on('terrain', this.onTerrain)
  }

  onRemove(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.detachGround?.()
    map.off('terrain', this.onTerrain)
    if (isWebGL2(gl)) {
      if (this.vao) gl.deleteVertexArray(this.vao)
      for (const b of [this.cornerBuf, this.slotBuf, this.zBuf]) if (b) gl.deleteBuffer(b)
      if (this.prog) gl.deleteProgram(this.prog)
    }
    this.map = null
    this.gl = null
  }

  private onTerrain = () => {
    if (!this.map || hasTerrain(this.map)) return
    this.segZ = null
    this.dirty = true
  }

  private computeGround() {
    const map = this.map
    const s = this.segs
    if (!map || !s || !s.count) return
    let w = Infinity, so = Infinity, e = -Infinity, n = -Infinity
    for (let i = 0; i < s.lngLat.length; i += 2) {
      w = Math.min(w, s.lngLat[i]!)
      e = Math.max(e, s.lngLat[i]!)
      so = Math.min(so, s.lngLat[i + 1]!)
      n = Math.max(n, s.lngLat[i + 1]!)
    }
    const g = groundGrid(map, [w, so, e, n])
    if (!g) return
    const z = new Float32Array(s.count * 2)
    for (let i = 0; i < s.count * 2; i++) z[i] = g(s.lngLat[i * 2]!, s.lngLat[i * 2 + 1]!) * this.mercPerMetre
    this.segZ = z
    this.dirty = true
    map.triggerRepaint()
  }

  private viewBox(): [number, number, number, number] {
    const b = this.map!.getBounds()
    const nw = MercatorCoordinate.fromLngLat([b.getWest(), b.getNorth()])
    const se = MercatorCoordinate.fromLngLat([b.getEast(), b.getSouth()])
    return [nw.x - this.ox, nw.y - this.oy, se.x - this.ox, se.y - this.oy]
  }

  private rebuild(zoom: number) {
    if (!this.segs) {
      const first = this.fc.features.find((f) => f.geometry?.type === 'LineString')
      const c0 = first ? ((first.geometry as { coordinates: Position[] }).coordinates[0] as Position) : [0, 0]
      const o = MercatorCoordinate.fromLngLat([c0[0]!, c0[1]!])
      this.ox = o.x
      this.oy = o.y
      this.mercPerMetre = o.meterInMercatorCoordinateUnits()
      this.segs = buildSegments(this.fc, this.ox, this.oy)
      this.segZ = null
      if (this.map && hasTerrain(this.map)) this.computeGround()
    }
    const bucket = Math.floor(zoom * 2) / 2
    const v = this.viewBox()
    const pw = (v[2] - v[0]) * 0.5, ph = (v[3] - v[1]) * 0.5
    const box: [number, number, number, number] = [v[0] - pw, v[1] - ph, v[2] + pw, v[3] + ph]
    const names = this.segs.kinds
    const kinds = this.kinds
    this.slots = buildSlots(this.segs, this.flows, SPACING_PX * mercPerPx(bucket), minRatioAt(zoom), box, (k) => !kinds || kinds.has(names[k]!), this.segZ)
    this.builtBucket = bucket
    this.builtBox = box
    this.dirty = false
    this.uploaded = false
  }

  private needsRebuild(zoom: number): boolean {
    if (this.dirty || !this.builtBox) return true
    if (Math.floor(zoom * 2) / 2 !== this.builtBucket) return true
    const v = this.viewBox()
    const b = this.builtBox
    return v[0] < b[0] || v[1] < b[1] || v[2] > b[2] || v[3] > b[3]
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, matrix: ArrayLike<number> | { defaultProjectionData?: unknown }) {
    const map = this.map
    if (this.broken || !map || !this.gl || !this.prog || !this.fc.features.length || !this.flows.length) return
    const zoom = map.getZoom()
    const alpha = smoothstep(10.5, 12, zoom)
    if (alpha <= 0) return
    if (this.needsRebuild(zoom)) this.rebuild(zoom)
    const s = this.slots
    if (!s || !s.count) return
    const g = this.gl
    if (!this.uploaded) {
      g.bindBuffer(g.ARRAY_BUFFER, this.slotBuf)
      g.bufferData(g.ARRAY_BUFFER, s.data, g.DYNAMIC_DRAW)
      g.bindBuffer(g.ARRAY_BUFFER, this.zBuf)
      g.bufferData(g.ARRAY_BUFFER, s.z, g.DYNAMIC_DRAW)
      this.uploaded = true
    }

    // The clock runs in droplet spacings, so changing zoom never makes droplets jump.
    const now = performance.now()
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0
    this.last = now
    if (!this.still) {
      const spacingPx = s.spacing / mercPerPx(zoom)
      this.clock[0] = (this.clock[0]! + (dt * MIN_SPEED) / spacingPx) % 1
      this.clock[1] = (this.clock[1]! + (dt * EXTRA_SPEED) / spacingPx) % 4096
    }

    g.useProgram(this.prog)
    g.uniformMatrix4fv(this.u.matrix, false, localMatrix(map, matrix as ArrayLike<number>, this.ox, this.oy, this.mercPerMetre, this.mat))
    g.uniform2f(this.u.clock, this.clock[0]!, this.clock[1]!)
    g.uniform1f(this.u.spacing, s.spacing)
    g.uniform2f(this.u.viewport, g.drawingBufferWidth, g.drawingBufferHeight)
    g.uniform1f(this.u.dpr, g.drawingBufferWidth / Math.max(1, map.getCanvas().clientWidth))
    g.uniform1f(this.u.size, 0.85 + 0.35 * smoothstep(12, 17, zoom))
    // White heads with sky-blue tails, and a faint navy rim so they read on pale pipes.
    g.uniform3f(this.u.tail, 0.6, 0.82, 0.97)
    g.uniform3f(this.u.rim, 0.06, 0.16, 0.32)
    g.uniform1f(this.u.rimA, this.light ? 0.6 : 0.5)
    g.uniform1f(this.u.rimPx, 1.6)
    g.uniform1f(this.u.alpha, alpha * 0.95)
    g.enable(g.BLEND)
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA)
    g.bindVertexArray(this.vao)
    g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, s.count)
    g.bindVertexArray(null)
    if (!this.still) requestAnimationRepaint(map)
  }
}
