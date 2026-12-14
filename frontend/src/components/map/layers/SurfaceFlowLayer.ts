/**
 * Flow lines on the 2D surface, drawn and moved on the GPU.
 *
 * The current period's cell velocities are painted once into a small velocity
 * texture covering the view (again only when the period or the view changes).
 * Tracers live in a GPU buffer: each frame a transform-feedback pass moves
 * every tracer by the velocity it samples, and one instanced draw paints each
 * as a short tapered streak pointing downstream. The CPU does no per-tracer
 * work at all, so 155,000 cells cost the same per frame as 1,000.
 *
 * Tracers are spread evenly over the area around the view, and only those on
 * wet, moving water show, so a few ponds get a few streaks and a flooded river
 * gets many, at the same calm density.
 */

import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl'
import { MercatorCoordinate } from 'maplibre-gl'
import type { CompactMeshWgs } from '../../../lib/meshGeoJson'
import { requestAnimationRepaint } from './animationPacer'
import { isWebGL2, localMatrix, mercPerPx, prefersReducedMotion, program, smoothstep, STREAK_FS, STREAK_QUAD, uniforms } from './flowGl'

export const SURFACE_FLOW_LAYER_ID = 'flow-surface'

export type SurfaceField = { vx: Float32Array; vy: Float32Array; depth: Float32Array }

const MIN_DEPTH = 0.02 // m: thinner sheets get no tracers
const MIN_SPEED = 0.005 // m/s
/** Screen speed (CSS px/s) for a water speed: a time-lapse, compressed so slow ponds still drift. */
export const screenSpeed = (mps: number) => Math.min(MAX_PX_S, 12 + 70 * Math.sqrt(mps))
const MAX_PX_S = 100
/** CSS px² of the tracers' area per tracer (wet or dry). */
const AREA_PER_TRACER = 260
export const MAX_TRACERS = 16_384
/** Largest velocity texture side. */
const MAX_FIELD = 2048

/**
 * Per triangle corner: east and north direction (0–255 for -1–1), screen speed
 * (0–255 for 0–MAX_PX_S) and 255 where the cell is wet and moving, else all 0.
 */
export function encodeField(f: SurfaceField, out?: Uint8Array): Uint8Array {
  const n = f.depth.length
  const b = out && out.length === n * 12 ? out : new Uint8Array(n * 12)
  for (let t = 0; t < n; t++) {
    const u = f.vx[t]!, v = f.vy[t]!
    const s = Math.hypot(u, v)
    const o = t * 12
    if (!(f.depth[t]! >= MIN_DEPTH) || !(s >= MIN_SPEED)) {
      b.fill(0, o, o + 12)
      continue
    }
    const r = Math.round(((u / s) * 0.5 + 0.5) * 255)
    const g = Math.round(((v / s) * 0.5 + 0.5) * 255)
    const sp = Math.round((screenSpeed(s) / MAX_PX_S) * 255)
    for (let c = 0; c < 3; c++) {
      b[o + c * 4] = r
      b[o + c * 4 + 1] = g
      b[o + c * 4 + 2] = sp
      b[o + c * 4 + 3] = 255
    }
  }
  return b
}

// --- velocity texture: the mesh, flat, coloured by its encoded velocity
const FIELD_VS = `#version 300 es
precision highp float;
in vec2 a_pos;
in vec4 a_vel;
uniform vec4 u_box;
out vec4 v_vel;
void main() {
  gl_Position = vec4((a_pos - u_box.xy) / (u_box.zw - u_box.xy) * 2.0 - 1.0, 0.0, 1.0);
  v_vel = a_vel;
}
`
const FIELD_FS = `#version 300 es
precision mediump float;
in vec4 v_vel;
out vec4 fragColor;
void main() { fragColor = v_vel; }
`

// --- moving the tracers (transform feedback; no pixels drawn)
const STEP_VS = `#version 300 es
precision highp float;
in vec4 a_state; // x, y (local Mercator), age, life (s)
uniform sampler2D u_field;
uniform vec4 u_box;
uniform float u_dt;
uniform float u_step; // Mercator units per CSS px
uniform float u_seed;
out vec4 v_state;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void main() {
  vec2 p = a_state.xy;
  float age = a_state.z + u_dt;
  float life = a_state.w;
  vec2 uv = (p - u_box.xy) / (u_box.zw - u_box.xy);
  bool inside = all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
  if (!inside || age > life || life <= 0.0) {
    float id = float(gl_VertexID);
    vec2 r = vec2(hash(vec2(id, u_seed)), hash(vec2(u_seed, id + 17.0)));
    p = mix(u_box.xy, u_box.zw, r);
    age = 0.0;
    life = 1.6 + 2.6 * hash(vec2(id + 3.0, u_seed + 5.0));
  } else {
    vec4 f = texture(u_field, uv);
    if (f.a > 0.5) {
      vec2 dir = f.rg * 2.0 - 1.0;
      // Mercator y runs south.
      p += vec2(dir.x, -dir.y) * f.b * ${MAX_PX_S.toFixed(1)} * u_step * u_dt;
    }
  }
  v_state = vec4(p, age, life);
}
`
const STEP_FS = `#version 300 es
precision mediump float;
out vec4 fragColor;
void main() { fragColor = vec4(0.0); }
`

// --- drawing the tracers as streaks
const DRAW_VS = `#version 300 es
precision highp float;
in vec2 a_corner;
in vec4 a_state;
uniform mat4 u_matrix;
uniform sampler2D u_field;
uniform vec4 u_box;
uniform highp sampler2D u_ground;
uniform vec4 u_groundBox;
uniform float u_hasGround;
uniform vec2 u_viewport;
uniform float u_dpr;
uniform float u_size;
uniform float u_step;
uniform float u_alpha;
out vec2 v_px;
out vec3 v_dim;
out float v_a;
${STREAK_QUAD}
float ground(vec2 p) {
  if (u_hasGround < 0.5) return 0.0;
  ivec2 sz = textureSize(u_ground, 0);
  vec2 g = clamp((p - u_groundBox.xy) / (u_groundBox.zw - u_groundBox.xy), 0.0, 1.0) * vec2(sz - 1);
  ivec2 i = ivec2(floor(g));
  ivec2 j = min(i + 1, sz - 1);
  vec2 t = g - vec2(i);
  float a = texelFetch(u_ground, i, 0).r, b = texelFetch(u_ground, ivec2(j.x, i.y), 0).r;
  float c = texelFetch(u_ground, ivec2(i.x, j.y), 0).r, d = texelFetch(u_ground, j, 0).r;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
void main() {
  vec2 p = a_state.xy;
  vec2 uv = (p - u_box.xy) / (u_box.zw - u_box.xy);
  vec4 f = texture(u_field, uv);
  float life = min(1.0, min(a_state.z / 0.5, (a_state.w - a_state.z) / 0.7));
  bool inside = all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
  if (!inside || f.a < 0.5 || life <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 dm = vec2(f.r * 2.0 - 1.0, -(f.g * 2.0 - 1.0));
  float z = ground(p);
  vec4 c = u_matrix * vec4(p, z, 1.0);
  vec4 c2 = u_matrix * vec4(p + dm * u_step * 8.0, z, 1.0);
  if (c.w <= 0.0 || c2.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 dir = (c2.xy / c2.w - c.xy / c.w) * u_viewport;
  float dl = length(dir);
  dir = dl > 1e-6 ? dir / dl : vec2(1.0, 0.0);
  float s = f.b;
  streakQuad(c, dir, a_corner, (9.0 + 18.0 * s) * u_size, (0.65 + 0.35 * s) * u_size, 0.0, u_alpha * life * (0.4 + 0.6 * s));
}
`
export class SurfaceFlowLayer implements CustomLayerInterface {
  id = SURFACE_FLOW_LAYER_ID
  type = 'custom' as const
  renderingMode = '2d' as const

  private map: MapLibreMap | null = null
  private gl: WebGL2RenderingContext | null = null
  broken = false

  private fieldProg: WebGLProgram | null = null
  private stepProg: WebGLProgram | null = null
  private drawProg: WebGLProgram | null = null
  private uField = {} as Record<'box', WebGLUniformLocation | null>
  private uStep = {} as Record<'field' | 'box' | 'dt' | 'step' | 'seed', WebGLUniformLocation | null>
  private uDraw = {} as Record<
    'matrix' | 'field' | 'box' | 'ground' | 'groundBox' | 'hasGround' | 'viewport' | 'dpr' | 'size' | 'step' | 'tail' | 'alpha' | 'rimA',
    WebGLUniformLocation | null
  >

  // mesh, as triangle corners in local Mercator
  private ox = 0
  private oy = 0
  private mercPerMetre = 0
  private meshBox: [number, number, number, number] = [0, 0, 0, 0]
  private corners: Float32Array | null = null
  private cornerCount = 0
  private meshBuf: WebGLBuffer | null = null
  private velBuf: WebGLBuffer | null = null
  private fieldVao: WebGLVertexArrayObject | null = null
  private velBytes: Uint8Array | null = null
  private meshDirty = false
  private velDirty = false

  // velocity texture
  private fieldTex: WebGLTexture | null = null
  private fbo: WebGLFramebuffer | null = null
  private fieldSize: [number, number] = [0, 0]
  private fieldBox: [number, number, number, number] = [0, 0, 1, 1]
  private fieldDirty = true
  private hasField = false

  // tracers (ping-pong buffers)
  private state: [WebGLBuffer | null, WebGLBuffer | null] = [null, null]
  private stepVao: [WebGLVertexArrayObject | null, WebGLVertexArrayObject | null] = [null, null]
  private drawVao: [WebGLVertexArrayObject | null, WebGLVertexArrayObject | null] = [null, null]
  private tf: WebGLTransformFeedback | null = null
  private cornerBuf: WebGLBuffer | null = null
  private cur = 0
  private tracers = 0

  // ground under 3D terrain
  private groundTex: WebGLTexture | null = null
  private groundData: Float32Array | null = null
  private groundN = 0
  private groundDirty = false

  private still = prefersReducedMotion()
  private light = true
  private last = 0
  private mat = new Float32Array(16)
  private onMoveEnd = () => {
    this.fieldDirty = true
    this.map?.triggerRepaint()
  }

  setMesh(mesh: CompactMeshWgs) {
    const v = mesh.vertices
    if (!v.length || !mesh.triangles.length) return
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity
    for (const p of v) {
      minLng = Math.min(minLng, p[0]!)
      maxLng = Math.max(maxLng, p[0]!)
      minLat = Math.min(minLat, p[1]!)
      maxLat = Math.max(maxLat, p[1]!)
    }
    const o = MercatorCoordinate.fromLngLat([(minLng + maxLng) / 2, (minLat + maxLat) / 2])
    this.ox = o.x
    this.oy = o.y
    this.mercPerMetre = o.meterInMercatorCoordinateUnits()
    const mx = new Float64Array(v.length)
    const my = new Float64Array(v.length)
    for (let i = 0; i < v.length; i++) {
      const m = MercatorCoordinate.fromLngLat([v[i]![0]!, v[i]![1]!])
      mx[i] = m.x - this.ox
      my[i] = m.y - this.oy
    }
    const nw = MercatorCoordinate.fromLngLat([minLng, maxLat])
    const se = MercatorCoordinate.fromLngLat([maxLng, minLat])
    this.meshBox = [nw.x - this.ox, nw.y - this.oy, se.x - this.ox, se.y - this.oy]
    const nt = mesh.triangles.length
    const c = new Float32Array(nt * 6)
    for (let t = 0; t < nt; t++) {
      const tri = mesh.triangles[t]!
      for (let k = 0; k < 3; k++) {
        c[t * 6 + k * 2] = mx[tri[k]!]!
        c[t * 6 + k * 2 + 1] = my[tri[k]!]!
      }
    }
    this.corners = c
    this.cornerCount = nt * 3
    this.velBytes = null
    this.hasField = false
    this.meshDirty = true
    this.fieldDirty = true
    this.map?.triggerRepaint()
  }

  setField(f: SurfaceField | null) {
    if (!f || f.depth.length * 3 !== this.cornerCount) {
      this.hasField = false
      this.map?.triggerRepaint()
      return
    }
    this.velBytes = encodeField(f, this.velBytes ?? undefined)
    this.velDirty = true
    this.fieldDirty = true
    this.hasField = true
    this.map?.triggerRepaint()
  }

  setOptions(o: { light?: boolean; still?: boolean }) {
    if (o.light != null) this.light = o.light
    if (o.still != null) this.still = o.still
    this.map?.triggerRepaint()
  }

  /** Ground heights (m, as drawn) under 3D terrain, or null for the flat map. */
  setGround(sample: ((lng: number, lat: number) => number) | null) {
    if (!sample) {
      this.groundData = null
      this.map?.triggerRepaint()
      return
    }
    const N = 128
    const d = new Float32Array(N * N)
    const [x0, y0, x1, y1] = this.meshBox
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const m = new MercatorCoordinate(this.ox + x0 + ((x1 - x0) * i) / (N - 1), this.oy + y0 + ((y1 - y0) * j) / (N - 1), 0)
        const ll = m.toLngLat()
        d[j * N + i] = sample(ll.lng, ll.lat) * this.mercPerMetre
      }
    }
    this.groundData = d
    this.groundN = N
    this.groundDirty = true
    this.map?.triggerRepaint()
  }

  get bounds(): [number, number, number, number] | null {
    if (!this.cornerCount) return null
    const a = new MercatorCoordinate(this.ox + this.meshBox[0], this.oy + this.meshBox[1], 0).toLngLat()
    const b = new MercatorCoordinate(this.ox + this.meshBox[2], this.oy + this.meshBox[3], 0).toLngLat()
    return [a.lng, b.lat, b.lng, a.lat]
  }

  /** Tracers in play (diagnostics). */
  get tracerCount() {
    return this.tracers
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map
    if (!isWebGL2(gl)) {
      this.broken = true
      return
    }
    this.gl = gl
    try {
      this.fieldProg = program(gl, FIELD_VS, FIELD_FS)
      this.stepProg = program(gl, STEP_VS, STEP_FS, ['v_state'])
      this.drawProg = program(gl, DRAW_VS, STREAK_FS)
    } catch (err) {
      console.warn('Surface flow lines unavailable', err)
      this.broken = true
      return
    }
    this.uField = uniforms(gl, this.fieldProg, ['box'] as const)
    this.uStep = uniforms(gl, this.stepProg, ['field', 'box', 'dt', 'step', 'seed'] as const)
    this.uDraw = uniforms(gl, this.drawProg, ['matrix', 'field', 'box', 'ground', 'groundBox', 'hasGround', 'viewport', 'dpr', 'size', 'step', 'tail', 'alpha', 'rimA'] as const)

    // velocity texture pass
    this.meshBuf = gl.createBuffer()
    this.velBuf = gl.createBuffer()
    this.fieldVao = gl.createVertexArray()
    gl.bindVertexArray(this.fieldVao)
    const fp = this.fieldProg
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuf)
    gl.enableVertexAttribArray(gl.getAttribLocation(fp, 'a_pos'))
    gl.vertexAttribPointer(gl.getAttribLocation(fp, 'a_pos'), 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.velBuf)
    gl.enableVertexAttribArray(gl.getAttribLocation(fp, 'a_vel'))
    gl.vertexAttribPointer(gl.getAttribLocation(fp, 'a_vel'), 4, gl.UNSIGNED_BYTE, true, 0, 0)
    this.fieldTex = gl.createTexture()
    this.fbo = gl.createFramebuffer()
    this.groundTex = gl.createTexture()

    // tracer state: two buffers, each with a VAO to step from and a VAO to draw from
    this.cornerBuf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const zeros = new Float32Array(MAX_TRACERS * 4)
    const sp = this.stepProg
    const dp = this.drawProg
    for (let i = 0; i < 2; i++) {
      const b = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, zeros, gl.DYNAMIC_COPY)
      this.state[i] = b
      const sv = gl.createVertexArray()
      gl.bindVertexArray(sv)
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.enableVertexAttribArray(gl.getAttribLocation(sp, 'a_state'))
      gl.vertexAttribPointer(gl.getAttribLocation(sp, 'a_state'), 4, gl.FLOAT, false, 0, 0)
      this.stepVao[i] = sv
      const dv = gl.createVertexArray()
      gl.bindVertexArray(dv)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf)
      gl.enableVertexAttribArray(gl.getAttribLocation(dp, 'a_corner'))
      gl.vertexAttribPointer(gl.getAttribLocation(dp, 'a_corner'), 2, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.enableVertexAttribArray(gl.getAttribLocation(dp, 'a_state'))
      gl.vertexAttribPointer(gl.getAttribLocation(dp, 'a_state'), 4, gl.FLOAT, false, 0, 0)
      gl.vertexAttribDivisor(gl.getAttribLocation(dp, 'a_state'), 1)
      this.drawVao[i] = dv
    }
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.tf = gl.createTransformFeedback()
    map.on('moveend', this.onMoveEnd)
    map.on('resize', this.onMoveEnd)
  }

  onRemove(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    map.off('moveend', this.onMoveEnd)
    map.off('resize', this.onMoveEnd)
    if (isWebGL2(gl)) {
      for (const p of [this.fieldProg, this.stepProg, this.drawProg]) if (p) gl.deleteProgram(p)
      for (const b of [this.meshBuf, this.velBuf, this.cornerBuf, ...this.state]) if (b) gl.deleteBuffer(b)
      for (const v of [this.fieldVao, ...this.stepVao, ...this.drawVao]) if (v) gl.deleteVertexArray(v)
      for (const t of [this.fieldTex, this.groundTex]) if (t) gl.deleteTexture(t)
      if (this.fbo) gl.deleteFramebuffer(this.fbo)
      if (this.tf) gl.deleteTransformFeedback(this.tf)
    }
    this.map = null
    this.gl = null
  }

  /** The area tracers live in: the view and a margin, inside the mesh. */
  private targetBox(): [number, number, number, number] | null {
    const b = this.map!.getBounds()
    const nw = MercatorCoordinate.fromLngLat([b.getWest(), b.getNorth()])
    const se = MercatorCoordinate.fromLngLat([b.getEast(), b.getSouth()])
    const v = [nw.x - this.ox, nw.y - this.oy, se.x - this.ox, se.y - this.oy]
    const pw = (v[2]! - v[0]!) * 0.15, ph = (v[3]! - v[1]!) * 0.15
    const m = this.meshBox
    const box: [number, number, number, number] = [
      Math.max(m[0], v[0]! - pw), Math.max(m[1], v[1]! - ph), Math.min(m[2], v[2]! + pw), Math.min(m[3], v[3]! + ph),
    ]
    return box[2] > box[0] && box[3] > box[1] ? box : null
  }

  prerender(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    if (this.broken || !this.map || !isWebGL2(gl) || !this.fieldDirty || !this.hasField || this.map.getZoom() < 11.5) return
    const box = this.targetBox()
    if (!box) return
    if (this.meshDirty && this.corners) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this.corners, gl.STATIC_DRAW)
      this.meshDirty = false
    }
    if (this.velDirty && this.velBytes) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.velBuf)
      gl.bufferData(gl.ARRAY_BUFFER, this.velBytes, gl.DYNAMIC_DRAW)
      this.velDirty = false
    }
    // About one texel per screen pixel of the box.
    const zoom = this.map.getZoom()
    const max = Math.min(MAX_FIELD, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number)
    const pxW = (box[2] - box[0]) / mercPerPx(zoom)
    const pxH = (box[3] - box[1]) / mercPerPx(zoom)
    const k = Math.min(1, max / Math.max(pxW, pxH))
    const w = Math.max(16, Math.round(pxW * k))
    const h = Math.max(16, Math.round(pxH * k))
    const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    const prevVp = gl.getParameter(gl.VIEWPORT) as Int32Array
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex)
    if (w !== this.fieldSize[0] || h !== this.fieldSize[1]) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      this.fieldSize = [w, h]
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fieldTex, 0)
    gl.viewport(0, 0, w, h)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.STENCIL_TEST)
    gl.disable(gl.CULL_FACE)
    gl.colorMask(true, true, true, true)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(this.fieldProg)
    gl.uniform4f(this.uField.box, box[0], box[1], box[2], box[3])
    gl.bindVertexArray(this.fieldVao)
    gl.drawArrays(gl.TRIANGLES, 0, this.cornerCount)
    gl.bindVertexArray(null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb)
    gl.viewport(prevVp[0]!, prevVp[1]!, prevVp[2]!, prevVp[3]!)
    this.fieldBox = box
    this.fieldDirty = false
    // As many tracers as the box needs at an even density.
    this.tracers = Math.min(MAX_TRACERS, Math.max(256, Math.round((pxW * pxH) / AREA_PER_TRACER)))
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, matrix: ArrayLike<number> | { defaultProjectionData?: unknown }) {
    const map = this.map
    if (this.broken || !map || !this.gl || !this.hasField || this.fieldDirty || !this.tracers) {
      // A new field is pending: the next frame paints it.
      if (this.hasField && this.fieldDirty && map && !this.broken && map.getZoom() >= 11.5) map.triggerRepaint()
      return
    }
    const zoom = map.getZoom()
    const alpha = smoothstep(11.5, 12.75, zoom)
    if (alpha <= 0) return
    const g = this.gl
    const now = performance.now()
    const dt = this.still ? 0 : this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016
    this.last = now
    const box = this.fieldBox
    const step = mercPerPx(zoom)

    g.activeTexture(g.TEXTURE0)
    g.bindTexture(g.TEXTURE_2D, this.fieldTex)

    // 1. move the tracers (held still they still spawn, once)
    {
      const next = 1 - this.cur
      g.useProgram(this.stepProg)
      g.uniform1i(this.uStep.field, 0)
      g.uniform4f(this.uStep.box, box[0], box[1], box[2], box[3])
      g.uniform1f(this.uStep.dt, dt)
      g.uniform1f(this.uStep.step, step)
      g.uniform1f(this.uStep.seed, Math.random() * 1000)
      g.bindVertexArray(this.stepVao[this.cur]!)
      g.enable(g.RASTERIZER_DISCARD)
      g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, this.tf)
      g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, this.state[next]!)
      g.beginTransformFeedback(g.POINTS)
      g.drawArrays(g.POINTS, 0, this.tracers)
      g.endTransformFeedback()
      g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, null)
      g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null)
      g.disable(g.RASTERIZER_DISCARD)
      this.cur = next
    }

    // 2. draw them
    if (this.groundDirty && this.groundData) {
      g.activeTexture(g.TEXTURE1)
      g.bindTexture(g.TEXTURE_2D, this.groundTex)
      g.pixelStorei(g.UNPACK_ALIGNMENT, 4)
      g.texImage2D(g.TEXTURE_2D, 0, g.R32F, this.groundN, this.groundN, 0, g.RED, g.FLOAT, this.groundData)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST)
      this.groundDirty = false
    }
    const ground = Boolean(this.groundData)
    g.activeTexture(g.TEXTURE1)
    g.bindTexture(g.TEXTURE_2D, ground ? this.groundTex : null)
    g.activeTexture(g.TEXTURE0)
    g.useProgram(this.drawProg)
    const u = this.uDraw
    g.uniformMatrix4fv(u.matrix, false, localMatrix(map, matrix as ArrayLike<number>, this.ox, this.oy, this.mercPerMetre, this.mat))
    g.uniform1i(u.field, 0)
    g.uniform1i(u.ground, 1)
    g.uniform4f(u.box, box[0], box[1], box[2], box[3])
    const mb = this.meshBox
    g.uniform4f(u.groundBox, mb[0], mb[1], mb[2], mb[3])
    g.uniform1f(u.hasGround, ground ? 1 : 0)
    g.uniform2f(u.viewport, g.drawingBufferWidth, g.drawingBufferHeight)
    g.uniform1f(u.dpr, g.drawingBufferWidth / Math.max(1, map.getCanvas().clientWidth))
    g.uniform1f(u.size, 0.85 + 0.3 * smoothstep(13, 17, zoom))
    g.uniform1f(u.step, step)
    g.uniform3f(u.tail, 0.7, 0.86, 0.97)
    g.uniform1f(u.rimA, 0)
    g.uniform1f(u.alpha, alpha * (this.light ? 0.75 : 0.65))
    g.enable(g.BLEND)
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA)
    g.bindVertexArray(this.drawVao[this.cur]!)
    g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, this.tracers)
    g.bindVertexArray(null)
    g.activeTexture(g.TEXTURE1)
    g.bindTexture(g.TEXTURE_2D, null)
    g.activeTexture(g.TEXTURE0)
    if (!this.still) requestAnimationRepaint(map)
  }
}
