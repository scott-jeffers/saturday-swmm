/**
 * MapLibre custom layer: render 2D mesh as flat-shaded triangles colored by depth.
 * Geometry uploads once; colors update per period from a Float32Array.
 * When the period changes, the previous colours fade into the new ones over
 * BLEND_MS (mixed in the shader), so playback flows instead of jumping.
 *
 * Big meshes (Philadelphia citywide: 461,669 cells) are kept light to draw:
 * - Triangles are stored in spatial order and cut into chunks (meshSpatial.ts):
 *   a frame draws only the chunks in view.
 * - Zoomed out, a coarser copy of the mesh is drawn, with vertices closer than a
 *   pixel merged (WebGL2).
 * - With WebGL2, each period's cell values go to the graphics chip as float
 *   textures and are coloured there (the colour ramp, and the water look's
 *   per-corner averages): no per-step colour or water arrays on the CPU.
 *   WebGL1 keeps the CPU path (colours and water bytes per corner).
 *
 * MapLibre 4+ prefers WebGL2 — shaders must use GLSL ES 3.00 when the context is WebGL2.
 */

import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl'
import { MercatorCoordinate } from 'maplibre-gl'
import { MESH_WIREFRAME_MIN_ZOOM } from '../../../lib/meshConstants'
import { fillTriangleColorsRgba8, rampStops } from '../../../lib/meshDepthColors'
import { buildMeshEdges } from '../../../lib/meshWireframe'
import { fillWaterBytes, MAX_VALENCE, TEX_W, waterBakeShaders, waterShaders, waterShadersGpu } from './waterSurface'
import { noteMapActivity, requestAnimationRepaint, WATER_FPS } from './animationPacer'
import { cameraGround } from './terrain'
import { buildLod, chunkBoxes, mortonOrder, vertexTriangles, visibleRuns, type Chunks, type LodLevel } from './meshSpatial'

export const MESH2D_CUSTOM_LAYER_ID = 'mesh-2d-custom'

const VS_WEBGL1 = `
precision mediump float;
attribute vec2 a_pos;
attribute float a_z;
attribute vec4 a_color;
attribute vec4 a_color_prev;
uniform mat4 u_matrix;
uniform float u_mix;
varying vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, a_z, 1.0);
  // Mix premultiplied so a cell that wets or dries fades without going dark.
  vec4 a = vec4(a_color_prev.rgb * a_color_prev.a, a_color_prev.a);
  vec4 b = vec4(a_color.rgb * a_color.a, a_color.a);
  vec4 m = mix(a, b, u_mix);
  v_color = vec4(m.a > 0.0 ? m.rgb / m.a : m.rgb, m.a);
}
`

const FS_WEBGL1 = `
precision mediump float;
varying vec4 v_color;
uniform float u_opacity;
void main() {
  if (v_color.a < 0.01) discard;
  gl_FragColor = vec4(v_color.rgb, v_color.a * u_opacity);
}
`

/** Most colour stops a palette can have on the graphics chip. */
const MAX_STOPS = 16

/**
 * WebGL2: colours from the cell's value (a float texture) through the colour ramp,
 * rounded to bytes as the CPU ramp is, or a solid colour (mesh only, wireframe).
 */
const VS_WEBGL2 = `#version 300 es
precision highp float;
precision highp int;
in vec2 a_pos;
in float a_z;
in float a_tri;
uniform mat4 u_matrix;
uniform float u_mix;
uniform highp sampler2D u_d;
uniform highp sampler2D u_dprev;
uniform float u_max;
uniform int u_n;
uniform float u_t[${MAX_STOPS}];
uniform vec4 u_c[${MAX_STOPS}];
uniform float u_solid;
uniform vec4 u_solidColor;
out vec4 v_color;
float fetch(highp sampler2D s, int i) { return texelFetch(s, ivec2(i & ${TEX_W - 1}, i >> ${Math.log2(TEX_W)}), 0).r; }
vec4 ramp(float d) {
  if (!(d == d)) d = 0.0;
  float t = clamp(d / u_max, 0.0, 1.0);
  for (int i = 0; i < ${MAX_STOPS - 1}; i++) {
    if (i >= u_n - 1) break;
    if (t <= u_t[i + 1]) {
      float span = u_t[i + 1] - u_t[i];
      if (span == 0.0) span = 1e-9;
      return floor(mix(u_c[i], u_c[i + 1], (t - u_t[i]) / span) * 255.0 + 0.5) / 255.0;
    }
  }
  return floor(u_c[u_n - 1] * 255.0 + 0.5) / 255.0;
}
void main() {
  gl_Position = u_matrix * vec4(a_pos, a_z, 1.0);
  vec4 a;
  vec4 b;
  if (u_solid > 0.5) {
    a = u_solidColor;
    b = u_solidColor;
  } else {
    int tri = int(a_tri + 0.5);
    b = ramp(fetch(u_d, tri));
    a = u_mix < 1.0 ? ramp(fetch(u_dprev, tri)) : b;
  }
  vec4 pa = vec4(a.rgb * a.a, a.a);
  vec4 pb = vec4(b.rgb * b.a, b.a);
  vec4 m = mix(pa, pb, u_mix);
  v_color = vec4(m.a > 0.0 ? m.rgb / m.a : m.rgb, m.a);
}
`

const FS_WEBGL2 = `#version 300 es
precision mediump float;
in vec4 v_color;
uniform float u_opacity;
out highp vec4 fragColor;
void main() {
  if (v_color.a < 0.01) discard;
  fragColor = vec4(v_color.rgb, v_color.a * u_opacity);
}
`

/** Longest fade between periods: a little under the 1× playback step (450 ms). */
export const BLEND_MS = 400

/** Coarser copies of the mesh are made for these map zooms and below (merged within a pixel). */
const LOD_ZOOMS = [13, 12, 11, 10]
/** Meshes smaller than this draw whole: chunks and coarse copies wouldn't pay. */
const SPATIAL_MIN_TRIANGLES = 50_000

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

function isWebGL2(gl: WebGLRenderingContext | WebGL2RenderingContext): gl is WebGL2RenderingContext {
  return typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
}

function compile(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  type: number,
  src: string,
): WebGLShader {
  const sh = gl.createShader(type)!
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh)
    gl.deleteShader(sh)
    throw new Error(`Shader compile failed: ${log}`)
  }
  return sh
}

function link(gl: WebGLRenderingContext | WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()!
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`)
  return prog
}

export type Mesh2DGeometry = {
  /** WGS84 [lng, lat] per unique vertex. */
  vertices: number[][]
  /** Triangle index triples [i, j, k]. */
  triangles: number[][]
  /** Cell of each triangle when quads (river channels) are drawn as two triangles. */
  cellOf?: ArrayLike<number> | null
}

/** Default mesh-only fill (no depth): slate, semi-transparent. */
const MESH_ONLY_RGBA: [number, number, number, number] = [100, 116, 139, 70]

/** Wireframe stroke (matches small-mesh GeoJSON outline). */
const WIREFRAME_RGBA_LIGHT: [number, number, number, number] = [100, 116, 139, 140]
const WIREFRAME_RGBA_DARK: [number, number, number, number] = [148, 163, 184, 140]

type Gl = WebGLRenderingContext | WebGL2RenderingContext

/** A float texture holding one value per cell or vertex, TEX_W wide. */
type FloatTex = { tex: WebGLTexture; rows: number }
type VertexTex = { tex: WebGLTexture; fbo: WebGLFramebuffer; rows: number }

/** GPU buffers of one coarse copy of the mesh. */
type LodBuffers = { level: LodLevel; pos: WebGLBuffer; tri: WebGLBuffer; vert: WebGLBuffer; local: WebGLBuffer }

/**
 * Zoom level that matches the finest ground per device pixel on screen (the bottom
 * edge when tilted, the centre otherwise), from the size of one pixel there.
 */
function nearEdgeZoom(map: MapLibreMap): number {
  // On a high-DPI screen a CSS pixel is several device pixels.
  const dpr = Math.log2(Math.max(1, map.getPixelRatio()))
  const z = map.getZoom() + dpr
  if (map.getPitch() < 1) return z
  const c = map.getCanvas()
  const w = c.clientWidth
  const h = c.clientHeight
  if (!w || !h) return z + 3
  const merc = (x: number, y: number) => MercatorCoordinate.fromLngLat(map.unproject([x, y]))
  const y = h - 1
  const a = merc(w / 2, y)
  const bx = merc(w / 2 + 1, y)
  const by = merc(w / 2, y - 1)
  const px = Math.min(Math.hypot(bx.x - a.x, bx.y - a.y), Math.hypot(by.x - a.x, by.y - a.y))
  if (!(px > 0)) return z + 3
  return Math.max(z, Math.log2(1 / (512 * px)) + dpr)
}

export class Mesh2DCustomLayer {
  id = MESH2D_CUSTOM_LAYER_ID
  type = 'custom' as const
  renderingMode: '2d' = '2d'

  private map: MapLibreMap | null = null
  private program: WebGLProgram | null = null
  private posBuffer: WebGLBuffer | null = null
  private colorBuffer: WebGLBuffer | null = null
  private prevColorBuffer: WebGLBuffer | null = null
  private edgePosBuffer: WebGLBuffer | null = null
  private edgeColorBuffer: WebGLBuffer | null = null
  private edgeVertexCount = 0
  private pendingEdgePos: Float32Array | null = null
  private wireframeEnabled = false
  private wireframeRgba: [number, number, number, number] = WIREFRAME_RGBA_LIGHT
  private aPos = -1
  private aColor = -1
  private aColorPrev = -1
  private uMix: WebGLUniformLocation | null = null
  /** Colours being faded out, and when the fade started (0 = no fade). */
  private prevBytes: Uint8Array | null = null
  private blendStart = 0
  /** This fade's length: shorter when periods arrive faster (2× and 4× playback). */
  private blendMs = BLEND_MS
  private lastPeriodAt = 0
  private shownDepths: Float32Array | null = null
  private uMatrix: WebGLUniformLocation | null = null
  private uOpacity: WebGLUniformLocation | null = null
  private opacity = 1
  private vertexCount = 0
  private colorBytes: Uint8Array | null = null
  private pendingPos: Float32Array | null = null
  private depthMax = 0.01
  private palette: readonly { t: number; c: string }[] | undefined = undefined
  private visible = true
  private geometryKey = ''
  private pendingDepths: Float32Array | null = null
  private meshOnly = false
  private gl: Gl | null = null
  private restoreHandler: (() => void) | null = null
  private renderCount = 0
  private lastError: string | null = null
  private posSample: number[] | null = null

  // Spatial order: drawing order -> original triangle, and the chunks of each.
  private order: Uint32Array | null = null
  private chunks: Chunks | null = null
  private edgeChunks: Chunks | null = null
  /** Values in drawing order (CPU path). */
  private permD: Float32Array | null = null
  private permS: Float32Array | null = null
  /** Triangles / edges drawn by the last frame (diagnostics). */
  private lastDrawn = { tris: 0, edges: 0, lod: 0 }

  // WebGL2: values on the graphics chip.
  private gpu = false
  private aTri = -1
  private uni: Record<'d' | 'dprev' | 'max' | 'n' | 't' | 'c' | 'solid' | 'solidColor', WebGLUniformLocation | null> = {
    d: null, dprev: null, max: null, n: null, t: null, c: null, solid: null, solidColor: null,
  }
  private triBuffer: WebGLBuffer | null = null
  private vertBuffer: WebGLBuffer | null = null
  private cornerTri: Uint32Array | null = null
  private cornerVert: Uint32Array | null = null
  private texD: FloatTex | null = null
  private texDPrev: FloatTex | null = null
  private texS: FloatTex | null = null
  private texSPrev: FloatTex | null = null
  private texVStart: FloatTex | null = null
  private texVList: FloatTex | null = null
  private adjacency: { start: Uint32Array; list: Uint32Array; maxCount: number } | null = null
  /** What the cell textures hold: the shown period and the one fading out (values may be a blend). */
  private hostD: Float32Array | null = null
  private hostDPrev: Float32Array | null = null
  private hostS: Float32Array | null = null
  private hostSPrev: Float32Array | null = null
  private gpuDirty = false
  private lods: LodLevel[] = []
  private lodBuffers: LodBuffers[] = []
  private lodTimer: ReturnType<typeof setTimeout> | null = null

  // 3D terrain: each corner's ground height (Mercator z), so the mesh lies on the ground.
  private aZ = -1
  private zBuffer: WebGLBuffer | null = null
  private edgeZBuffer: WebGLBuffer | null = null
  private cornerZ: Float32Array | null = null
  private edgeZ: Float32Array | null = null
  private zDirty = false
  private groundSample: ((lng: number, lat: number) => number) | null = null
  /** Corner and wireframe-end lng/lat, kept to sample ground heights. */
  private cornerLngLat: Float64Array | null = null
  private edgeLngLat: Float64Array | null = null
  private meshBounds: [number, number, number, number] | null = null

  // Water look (waterSurface.ts): its own program and per-corner buffers.
  private waterOn = false
  private waterProgram: WebGLProgram | null = null
  private wLoc = { pos: -1, z: -1, local: -1, w: -1, wprev: -1, tri: -1, vert: -1 }
  private wUni: Record<
    'matrix' | 'mix' | 'time' | 'opacity' | 'scale' | 'light' | 'strength' | 'd' | 'dprev' | 'vw' | 'vwprev',
    WebGLUniformLocation | null
  > = {
    matrix: null, mix: null, time: null, opacity: null, scale: null, light: null, strength: null,
    d: null, dprev: null, vw: null, vwprev: null,
  }
  /** WebGL2 water: per-vertex bytes for this period and the last (see waterBakeShaders). */
  private vtxW: VertexTex | null = null
  private vtxWPrev: VertexTex | null = null
  private bakeProgram: WebGLProgram | null = null
  private bakeUni: Record<'hasSpeed' | 'd' | 's' | 'vstart' | 'vlist' | 'size', WebGLUniformLocation | null> = {
    hasSpeed: null, d: null, s: null, vstart: null, vlist: null, size: null,
  }
  /** The cell values changed since the vertex bytes were worked out. */
  private bakeDirty = true
  /** Water look strength, 0 (default, see-through) to 1 (nearly opaque). */
  private waterStrength = 0
  private localBuffer: WebGLBuffer | null = null
  private wBuffer: WebGLBuffer | null = null
  private wPrevBuffer: WebGLBuffer | null = null
  private triIdx: Uint32Array | null = null
  private meshVertCount = 0
  private localPos: Float32Array | null = null
  /** Metres per Mercator unit at the mesh (ripples are sized in metres per pixel). */
  private meterScale = 1
  private wBytes: Uint8Array | null = null
  private wPrevBytes: Uint8Array | null = null
  private wScratch: { sumD: Float32Array; sumS: Float32Array; cnt: Uint16Array } | null = null
  private speeds: Float32Array | null = null
  /** The velocity arrays the speeds came from, so the same period's velocities aren't redone. */
  private speedSrc: [Float32Array, Float32Array] | null = null
  /** Speeds changed since the water bytes were filled; filled with the next depths, or at the next draw. */
  private speedsDirty = false
  /** What the colours on screen were filled from, so an unchanged period isn't refilled. */
  private filled: { values: Float32Array; depthMax: number; palette: unknown } | null = null
  private lightBasemap = true
  private t0 = typeof performance !== 'undefined' ? performance.now() : 0

  /** How opaque the water look is: 0 is the default, 1 is nearly solid water. */
  setWaterStrength(v: number) {
    const s = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))
    if (s === this.waterStrength) return
    this.waterStrength = s
    this.map?.triggerRepaint()
  }

  /**
   * Draw flood depths as water (ripples, glints, foam, caustics) instead of a colour
   * ramp. Only for depth: another variable's palette always uses the ramp.
   */
  setWaterLook(on: boolean, lightBasemap = true) {
    this.lightBasemap = lightBasemap
    if (on === this.waterOn) {
      this.map?.triggerRepaint()
      return
    }
    this.waterOn = on
    if (on && this.shownDepths) this.refreshWater(false)
    this.map?.triggerRepaint()
  }

  /** Cell velocities (m/s) for the period shown: fast water foams. */
  setVelocity(vx: Float32Array | null, vy: Float32Array | null) {
    if (!vx || !vy || vx.length !== vy.length) {
      if (this.speeds === null) return
      this.speeds = null
      this.speedSrc = null
    } else {
      if (this.speedSrc && this.speedSrc[0] === vx && this.speedSrc[1] === vy) return
      // A new array each time: the GPU path keeps the previous period's speeds for its fade.
      const s = new Float32Array(vx.length)
      for (let i = 0; i < s.length; i++) s[i] = Math.hypot(vx[i], vy[i])
      this.speeds = s
      this.speedSrc = [vx, vy]
    }
    // A new period's velocities usually come just before its depths: fill the water
    // once with both (setDepths), or at the next draw if no new depths come.
    if (this.waterOn && this.shownDepths) {
      this.speedsDirty = true
      this.map?.triggerRepaint()
    }
  }

  private waterActive() {
    return this.waterOn && !this.meshOnly && !this.palette && Boolean(this.shownDepths && this.waterProgram && (this.gpu || this.wBytes))
  }

  /** `values` (original cell order) in drawing order, into `out`. */
  private permute(values: Float32Array, out: Float32Array | null): Float32Array {
    const o = this.order
    if (!o) return values
    const r = out && out.length === o.length ? out : new Float32Array(o.length)
    for (let i = 0; i < o.length; i++) r[i] = values[o[i]]
    return r
  }

  /** Recompute the per-corner water values; `fade` keeps what is on screen as the start of a fade. */
  private refreshWater(fade: boolean, mixNow = 1) {
    const d = this.shownDepths
    if (!this.waterOn || !d) return
    if (this.gpu) {
      // The graphics chip works the water out from the cell textures.
      this.speedsDirty = false
      this.gpuUploadSpeeds(fade, mixNow)
      this.map?.triggerRepaint()
      return
    }
    if (!this.triIdx || !this.wBytes || !this.wPrevBytes || !this.wScratch) return
    if (d.length * 3 !== this.vertexCount) return
    if (fade) {
      if (mixNow < 1) {
        const a = this.wPrevBytes
        const b = this.wBytes
        for (let i = 0; i < a.length; i++) a[i] = Math.round(a[i] + (b[i] - a[i]) * mixNow)
      } else this.wPrevBytes.set(this.wBytes)
    }
    const sp = this.speeds && this.speeds.length === d.length ? (this.permS = this.permute(this.speeds, this.permS)) : null
    this.permD = this.permute(d, this.permD)
    fillWaterBytes(this.triIdx, this.meshVertCount, this.permD, sp, this.wBytes, this.wScratch)
    this.speedsDirty = false
    if (!fade) this.wPrevBytes.set(this.wBytes)
    const gl = this.gl
    if (gl && this.wBuffer && this.wPrevBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.wBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.wBytes, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.wPrevBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.wPrevBytes, gl.DYNAMIC_DRAW)
    }
    this.map?.triggerRepaint()
  }

  /** Multiplies the layer's alpha (Layers panel). */
  setOpacity(o: number) {
    this.opacity = Math.max(0, Math.min(1, o))
    this.map?.triggerRepaint()
  }

  setVisible(v: boolean) {
    this.visible = v
    this.map?.triggerRepaint()
  }

  setDepthMax(max: number) {
    const m = Math.max(max, 0.001)
    if (m === this.depthMax) return
    this.depthMax = m
    if (this.pendingDepths && !this.meshOnly) this.setDepths(this.pendingDepths, true)
  }

  /** Colour stops of the variable shown (surfaceVariables.ts); undefined = flood depth. */
  setPalette(palette: readonly { t: number; c: string }[] | undefined) {
    if (palette === this.palette) return
    this.palette = palette
    if (this.pendingDepths && !this.meshOnly) this.setDepths(this.pendingDepths, true)
  }

  /** Triangle/cell outlines — drawn only when zoom ≥ MESH_WIREFRAME_MIN_ZOOM. */
  setWireframe(enabled: boolean, lightBasemap = true) {
    this.wireframeEnabled = enabled
    this.wireframeRgba = lightBasemap ? WIREFRAME_RGBA_LIGHT : WIREFRAME_RGBA_DARK
    this.uploadEdgeColors()
    this.map?.triggerRepaint()
  }

  setGeometry(geom: Mesh2DGeometry | null) {
    if (!geom?.vertices?.length || !geom?.triangles?.length) {
      this.vertexCount = 0
      this.geometryKey = ''
      this.colorBytes = null
      this.pendingPos = null
      this.edgeVertexCount = 0
      this.pendingEdgePos = null
      this.map?.triggerRepaint()
      return
    }
    const key = `${geom.vertices.length}:${geom.triangles.length}`
    if (key === this.geometryKey && (this.posBuffer || this.pendingPos)) {
      return
    }
    this.geometryKey = key

    const tris = geom.triangles
    const verts = geom.vertices
    const n = tris.length
    const nV = verts.length
    // Each vertex to Mercator once (not once per corner).
    const vx = new Float64Array(nV)
    const vy = new Float64Array(nV)
    for (let i = 0; i < nV; i++) {
      const v = verts[i]
      const mc = MercatorCoordinate.fromLngLat({ lng: v?.[0] ?? 0, lat: v?.[1] ?? 0 }, 0)
      vx[i] = mc.x
      vy[i] = mc.y
    }
    // Spatial (Morton) order of the triangles, so chunks of them are compact on the map.
    const spatial = n >= SPATIAL_MIN_TRIANGLES
    let order: Uint32Array | null = null
    if (spatial) {
      const cx = new Float64Array(n)
      const cy = new Float64Array(n)
      for (let t = 0; t < n; t++) {
        const trip = tris[t]
        if (!trip || trip.length < 3) continue
        cx[t] = (vx[trip[0]] + vx[trip[1]] + vx[trip[2]]) / 3
        cy[t] = (vy[trip[0]] + vy[trip[1]] + vy[trip[2]]) / 3
      }
      order = mortonOrder(cx, cy)
    }
    const positions = new Float32Array(n * 6)
    const cornerLngLat = new Float64Array(n * 6)
    const triIdx = new Uint32Array(n * 3)
    const cornerTri = new Uint32Array(n * 3)
    for (let j = 0; j < n; j++) {
      const t = order ? order[j] : j
      const trip = tris[t]
      if (!trip || trip.length < 3) continue
      for (let k = 0; k < 3; k++) {
        const vi = trip[k]
        triIdx[j * 3 + k] = vi
        cornerTri[j * 3 + k] = t
        const v = verts[vi]
        const o = j * 6 + k * 2
        cornerLngLat[o] = v?.[0] ?? 0
        cornerLngLat[o + 1] = v?.[1] ?? 0
        positions[o] = vx[vi]
        positions[o + 1] = vy[vi]
      }
    }
    this.order = order
    this.chunks = spatial ? chunkBoxes(positions, 3) : null
    // Water look: corner positions in metres from the mesh's first corner (float32-safe),
    // so ripples and caustics stay fixed to the ground.
    const t0 = tris[0]?.[0] ?? 0
    const c0 = MercatorCoordinate.fromLngLat({ lng: verts[t0]?.[0] ?? 0, lat: verts[t0]?.[1] ?? 0 }, 0)
    this.meterScale = 1 / c0.meterInMercatorCoordinateUnits()
    const local = new Float32Array(n * 6)
    for (let i = 0; i < local.length; i += 2) {
      local[i] = (positions[i] - c0.x) * this.meterScale
      local[i + 1] = -(positions[i + 1] - c0.y) * this.meterScale
    }
    this.triIdx = triIdx
    this.cornerTri = cornerTri
    this.cornerVert = triIdx
    this.meshVertCount = nV
    this.localPos = local
    this.adjacency = null
    this.wBytes = null
    this.wPrevBytes = null
    this.wScratch = null
    this.speeds = null
    this.speedSrc = null
    this.vertexCount = n * 3
    this.colorBytes = null
    this.prevBytes = null
    this.hostD = this.hostDPrev = this.hostS = this.hostSPrev = null
    this.blendStart = 0
    this.shownDepths = null
    this.filled = null
    this.pendingPos = positions
    this.posSample = Array.from(positions.slice(0, 6))
    this.dropLods()

    const { pos: edgePosRaw, lngLat: edgeLngLatRaw } = buildMeshEdges(geom)
    let edgePos = edgePosRaw
    let edgeLngLat = edgeLngLatRaw
    const nE = edgePos.length / 4
    if (spatial && nE) {
      const mx = new Float64Array(nE)
      const my = new Float64Array(nE)
      for (let e = 0; e < nE; e++) {
        mx[e] = (edgePosRaw[e * 4] + edgePosRaw[e * 4 + 2]) / 2
        my[e] = (edgePosRaw[e * 4 + 1] + edgePosRaw[e * 4 + 3]) / 2
      }
      const eo = mortonOrder(mx, my)
      edgePos = new Float32Array(edgePosRaw.length)
      edgeLngLat = new Float64Array(edgeLngLatRaw.length)
      for (let e = 0; e < nE; e++) {
        edgePos.set(edgePosRaw.subarray(eo[e] * 4, eo[e] * 4 + 4), e * 4)
        edgeLngLat.set(edgeLngLatRaw.subarray(eo[e] * 4, eo[e] * 4 + 4), e * 4)
      }
      this.edgeChunks = chunkBoxes(edgePos, 2, 4096)
    } else this.edgeChunks = null
    this.edgeVertexCount = edgePos.length / 2
    this.pendingEdgePos = edgePos
    let w = Infinity, s = Infinity, e = -Infinity, nn = -Infinity
    for (const v of verts) {
      const lng = v?.[0] ?? 0, lat = v?.[1] ?? 0
      if (lng < w) w = lng
      if (lng > e) e = lng
      if (lat < s) s = lat
      if (lat > nn) nn = lat
    }
    this.cornerLngLat = cornerLngLat
    this.edgeLngLat = edgeLngLat
    this.meshBounds = [w, s, e, nn]
    this.cornerZ = null
    this.edgeZ = null
    if (this.groundSample) this.computeGround()

    const gl = this.gl
    if (gl && this.posBuffer) this.uploadGeometry(gl)

    if (this.meshOnly) {
      this.setSolidColor(MESH_ONLY_RGBA)
    } else if (this.pendingDepths) {
      this.setDepths(this.pendingDepths, true)
    }
    this.map?.triggerRepaint()
  }

  /** Per-corner buffers the CPU path fills (colours, water bytes), made when first needed. */
  private ensureCpuArrays() {
    if (this.gpu || this.vertexCount < 3) return
    if (!this.colorBytes || this.colorBytes.length !== this.vertexCount * 4) {
      this.colorBytes = new Uint8Array(this.vertexCount * 4)
      this.prevBytes = new Uint8Array(this.vertexCount * 4)
      const gl = this.gl
      if (gl && this.colorBuffer && this.prevColorBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, this.colorBytes, gl.DYNAMIC_DRAW)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.prevColorBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, this.prevBytes, gl.DYNAMIC_DRAW)
      }
    }
    if (!this.wBytes || this.wBytes.length !== this.vertexCount * 2) {
      this.wBytes = new Uint8Array(this.vertexCount * 2)
      this.wPrevBytes = new Uint8Array(this.vertexCount * 2)
      const nV = this.meshVertCount
      this.wScratch = { sumD: new Float32Array(nV), sumS: new Float32Array(nV), cnt: new Uint16Array(nV) }
      const gl = this.gl
      if (gl && this.wBuffer && this.wPrevBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.wBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, this.wBytes, gl.DYNAMIC_DRAW)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.wPrevBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, this.wPrevBytes, gl.DYNAMIC_DRAW)
      }
    }
  }

  private uploadGeometry(gl: Gl) {
    if (!this.pendingPos || !this.posBuffer) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.pendingPos, gl.STATIC_DRAW)
    this.pendingPos = null
    if (this.gpu) this.gpuUploadGeometry(gl as WebGL2RenderingContext)
    else this.ensureCpuArrays()
    this.uploadEdgePositions(gl)
    this.uploadLocal(gl)
    this.scheduleLods()
  }

  /** The mesh's lng/lat box, for sampling ground heights. */
  get bounds(): [number, number, number, number] | null {
    return this.meshBounds
  }

  /**
   * 3D terrain: lay the mesh on the ground, given ground heights (m, as drawn)
   * by lng/lat. null puts it back on the flat map.
   */
  setGround(sample: ((lng: number, lat: number) => number) | null) {
    this.groundSample = sample
    if (sample) this.computeGround()
    else {
      this.cornerZ = null
      this.edgeZ = null
    }
    this.map?.triggerRepaint()
  }

  private computeGround() {
    const f = this.groundSample
    if (!f || !this.cornerLngLat) return
    // Mercator z per metre at the mesh (meterScale is metres per Mercator unit).
    const k = 1 / this.meterScale
    const fill = (ll: Float64Array) => {
      const z = new Float32Array(ll.length / 2)
      for (let i = 0; i < z.length; i++) z[i] = f(ll[i * 2], ll[i * 2 + 1]) * k
      return z
    }
    this.cornerZ = fill(this.cornerLngLat)
    this.edgeZ = this.edgeLngLat ? fill(this.edgeLngLat) : null
    this.zDirty = true
  }

  private uploadGround(gl: Gl) {
    if (!this.zDirty) return
    this.zDirty = false
    if (!this.zBuffer) this.zBuffer = gl.createBuffer()
    if (!this.edgeZBuffer) this.edgeZBuffer = gl.createBuffer()
    if (this.cornerZ && this.zBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.zBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.cornerZ, gl.DYNAMIC_DRAW)
    }
    if (this.edgeZ && this.edgeZBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeZBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.edgeZ, gl.DYNAMIC_DRAW)
    }
  }

  /** Feed a_z from `buf`, or a flat 0 when the ground is off. */
  private bindZ(gl: Gl, loc: number, buf: WebGLBuffer | null) {
    if (loc < 0) return
    if (buf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 1, gl.FLOAT, false, 0, 0)
    } else {
      gl.disableVertexAttribArray(loc)
      gl.vertexAttrib1f(loc, 0)
    }
  }

  /** Flat fill for mesh-on / depth-off (large meshes have no GeoJSON outline). */
  setSolidColor(rgba: [number, number, number, number] = MESH_ONLY_RGBA) {
    this.meshOnly = true
    this.pendingDepths = null
    this.shownDepths = null
    this.blendStart = 0
    this.solidRgba = rgba
    if (this.gpu) {
      this.map?.triggerRepaint()
      return
    }
    this.ensureCpuArrays()
    if (!this.colorBytes || this.vertexCount < 3) {
      this.map?.triggerRepaint()
      return
    }
    const [r, g, b, a] = rgba
    for (let i = 0; i < this.colorBytes.length; i += 4) {
      this.colorBytes[i] = r
      this.colorBytes[i + 1] = g
      this.colorBytes[i + 2] = b
      this.colorBytes[i + 3] = a
    }
    this.uploadColors()
    this.map?.triggerRepaint()
  }
  private solidRgba: [number, number, number, number] = MESH_ONLY_RGBA

  /** `force` refills even when the period, scale and palette are what is already on screen. */
  setDepths(values: Float32Array | null, force = false) {
    const wasMeshOnly = this.meshOnly
    this.meshOnly = false
    this.pendingDepths = values
    if (!values || this.vertexCount < 3 || values.length * 3 !== this.vertexCount || (!this.gpu && !this.gl && !this.colorBytes && !this.pendingPos)) {
      this.filled = null
      this.map?.triggerRepaint()
      return
    }
    this.ensureCpuArrays()
    const f = this.filled
    if (!force && !wasMeshOnly && f && f.values === values && f.depthMax === this.depthMax && f.palette === this.palette) {
      // Same picture: only new speeds (if any) need the water redone.
      if (this.speedsDirty && this.waterOn) this.refreshWater(false)
      this.map?.triggerRepaint()
      return
    }
    // A new period fades in from what is on screen; a new colour scale or
    // palette for the same period redraws at once.
    const canFade = this.gpu ? Boolean(this.hostD) : Boolean(this.prevBytes && this.colorBytes)
    const fade = Boolean(this.shownDepths && values !== this.shownDepths && canFade) && !prefersReducedMotion()
    let mixNow = 1
    if (fade) {
      const now = performance.now()
      if (this.blendStart > 0) {
        // Mid-fade: start the next fade from the mix now on screen.
        const t = Math.min(1, (now - this.blendStart) / this.blendMs)
        mixNow = t
        if (!this.gpu) mixRgba8(this.prevBytes!, this.colorBytes!, t)
      } else if (!this.gpu) {
        this.prevBytes!.set(this.colorBytes!)
      }
      this.blendStart = now
      this.blendMs = Math.max(60, Math.min(BLEND_MS, 0.9 * (now - this.lastPeriodAt)))
      this.lastPeriodAt = now
      if (!this.gpu) this.uploadPrevColors()
    } else {
      this.blendStart = 0
    }
    const newPeriod = values !== this.shownDepths
    if (newPeriod) noteMapActivity(this.map)
    this.shownDepths = values
    if (this.gpu) {
      this.gpuUploadDepths(values, fade, mixNow)
      if (this.waterOn) this.refreshWater(fade && newPeriod, mixNow)
    } else {
      if (this.waterOn && (newPeriod || !fade)) this.refreshWater(fade, mixNow)
      else if (this.speedsDirty && this.waterOn) this.refreshWater(false)
      // The colour ramp isn't drawn under the water look: fill it when it is.
      if (!this.waterActive()) {
        this.permD = this.permute(values, this.permD)
        fillTriangleColorsRgba8(this.permD, this.depthMax, this.colorBytes!, this.palette)
        this.uploadColors()
      } else this.colorStale = true
    }
    this.filled = { values, depthMax: this.depthMax, palette: this.palette }
    this.map?.triggerRepaint()
  }
  /** CPU path: the colour ramp wasn't filled for the period shown (the water look was on). */
  private colorStale = false

  // ------------------------------------------------------------------ WebGL2 path

  private makeTex(gl: WebGL2RenderingContext, items: number): FloatTex {
    const rows = Math.max(1, Math.ceil(items / TEX_W))
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, TEX_W, rows, 0, gl.RED, gl.FLOAT, null)
    return { tex, rows }
  }

  private fillTex(gl: WebGL2RenderingContext, t: FloatTex, values: Float32Array | Uint32Array | null) {
    gl.bindTexture(gl.TEXTURE_2D, t.tex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    const v = values instanceof Float32Array ? values : values ? Float32Array.from(values) : new Float32Array(0)
    const full = Math.floor(v.length / TEX_W)
    if (full > 0) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, full, gl.RED, gl.FLOAT, v, 0)
    const rest = v.length - full * TEX_W
    if (rest > 0) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, full, rest, 1, gl.RED, gl.FLOAT, v, full * TEX_W)
  }

  /** Cell textures and per-corner cell / vertex ids for the WebGL2 path. */
  private gpuUploadGeometry(gl: WebGL2RenderingContext) {
    if (!this.cornerTri || !this.cornerVert) return
    const nT = this.vertexCount / 3
    for (const t of [this.texD, this.texDPrev, this.texS, this.texSPrev, this.texVStart, this.texVList]) if (t) gl.deleteTexture(t.tex)
    this.adjacency = vertexTriangles(this.triIdx!, this.meshVertCount)
    // The lists hold drawing-order triangles; the cell textures are in original order.
    const order = this.order
    if (order) {
      const list = this.adjacency.list
      for (let i = 0; i < list.length; i++) list[i] = order[list[i]]
    }
    if (this.adjacency.maxCount > MAX_VALENCE) {
      // A vertex with more cells than the shader reads: colour on the CPU instead.
      this.lastError = `gpu: vertex with ${this.adjacency.maxCount} cells`
      this.disableGpu(gl)
      return
    }
    this.texD = this.makeTex(gl, nT)
    this.texDPrev = this.makeTex(gl, nT)
    this.texS = this.makeTex(gl, nT)
    this.texSPrev = this.makeTex(gl, nT)
    this.texVStart = this.makeTex(gl, this.meshVertCount + 1)
    this.texVList = this.makeTex(gl, this.adjacency.list.length)
    this.fillTex(gl, this.texVStart, this.adjacency.start)
    this.fillTex(gl, this.texVList, this.adjacency.list)
    this.dropVertexTex(gl)
    this.vtxW = this.makeVertexTex(gl, this.meshVertCount)
    this.vtxWPrev = this.vtxW ? this.makeVertexTex(gl, this.meshVertCount) : null
    if (!this.vtxW || !this.vtxWPrev) {
      this.lastError = 'gpu: cannot draw into a vertex texture'
      this.disableGpu(gl)
      return
    }
    this.bakeDirty = true
    gl.bindBuffer(gl.ARRAY_BUFFER, this.triBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(this.cornerTri), gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(this.cornerVert), gl.STATIC_DRAW)
    gl.bindTexture(gl.TEXTURE_2D, null)
    this.hostD = this.hostDPrev = this.hostS = this.hostSPrev = null
  }

  /** Fall back to colouring on the CPU (WebGL1 programs on a WebGL2 context). */
  private disableGpu(gl: Gl) {
    this.gpu = false
    this.dropVertexTex(gl)
    if (this.bakeProgram) gl.deleteProgram(this.bakeProgram)
    this.bakeProgram = null
    if (this.program) gl.deleteProgram(this.program)
    if (this.waterProgram) gl.deleteProgram(this.waterProgram)
    this.waterProgram = null
    this.buildPrograms(gl, false)
    this.buildWaterProgram(gl)
    this.ensureCpuArrays()
  }

  private gpuUploadDepths(values: Float32Array, fade: boolean, mixNow: number) {
    const gl = this.gl as WebGL2RenderingContext | null
    if (!gl || !this.texD || !this.texDPrev) {
      this.gpuDirty = true
      return
    }
    if (fade && this.hostD) {
      const prev = mixNow < 1 && this.hostDPrev ? lerpInto(this.hostDPrev, this.hostD, mixNow) : this.hostD
      this.hostDPrev = prev
      this.fillTex(gl, this.texDPrev, prev)
    } else {
      this.hostDPrev = values
      this.fillTex(gl, this.texDPrev, values)
    }
    this.hostD = values
    this.fillTex(gl, this.texD, values)
    gl.bindTexture(gl.TEXTURE_2D, null)
    this.gpuDirty = false
    this.bakeDirty = true
  }

  private gpuUploadSpeeds(fade: boolean, mixNow: number) {
    const gl = this.gl as WebGL2RenderingContext | null
    if (!gl || !this.texS || !this.texSPrev) return
    const sp = this.speeds && this.shownDepths && this.speeds.length === this.shownDepths.length ? this.speeds : null
    if (fade && this.hostS !== undefined) {
      const prev = this.hostS && sp && mixNow < 1 && this.hostSPrev ? lerpInto(this.hostSPrev, this.hostS, mixNow) : this.hostS
      if (prev !== this.hostSPrev) {
        this.hostSPrev = prev
        if (prev) this.fillTex(gl, this.texSPrev, prev)
      }
    } else if (sp !== this.hostSPrev) {
      this.hostSPrev = sp
      if (sp) this.fillTex(gl, this.texSPrev, sp)
    }
    if (sp !== this.hostS) {
      this.hostS = sp
      if (sp) this.fillTex(gl, this.texS, sp)
    }
    gl.bindTexture(gl.TEXTURE_2D, null)
    this.bakeDirty = true
  }

  private buildBakeProgram(gl: WebGL2RenderingContext) {
    if (this.bakeProgram) return
    const src = waterBakeShaders()
    const prog = link(gl, src.vs, src.fs)
    this.bakeProgram = prog
    for (const k of Object.keys(this.bakeUni) as (keyof typeof this.bakeUni)[]) {
      this.bakeUni[k] = gl.getUniformLocation(prog, k === 'hasSpeed' ? 'u_hasSpeed' : `u_${k}`)
    }
  }

  /** An RGBA8 texture (and framebuffer) with a texel per mesh vertex. */
  private makeVertexTex(gl: WebGL2RenderingContext, items: number): VertexTex | null {
    const rows = Math.max(1, Math.ceil(items / TEX_W))
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, TEX_W, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    const fbo = gl.createFramebuffer()!
    const was = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, was)
    gl.bindTexture(gl.TEXTURE_2D, null)
    if (!ok) {
      gl.deleteFramebuffer(fbo)
      gl.deleteTexture(tex)
      return null
    }
    return { tex, fbo, rows }
  }

  private dropVertexTex(gl: Gl) {
    for (const t of [this.vtxW, this.vtxWPrev]) {
      if (!t) continue
      gl.deleteFramebuffer(t.fbo)
      gl.deleteTexture(t.tex)
    }
    this.vtxW = this.vtxWPrev = null
  }

  /**
   * Work out every vertex's water bytes for this period and the last, into vtxW and
   * vtxWPrev. Leaves the framebuffer, viewport and switches as it found them.
   */
  private bake(gl: WebGL2RenderingContext) {
    this.bakeDirty = false
    const prog = this.bakeProgram
    if (!prog || !this.vtxW || !this.vtxWPrev || !this.texD || !this.texDPrev || !this.texVStart || !this.texVList) return
    const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    const vp = gl.getParameter(gl.VIEWPORT) as Int32Array
    const caps = [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE]
    const on = caps.map((c) => gl.isEnabled(c))
    const mask = gl.getParameter(gl.COLOR_WRITEMASK) as boolean[]
    for (const c of caps) gl.disable(c)
    gl.colorMask(true, true, true, true)
    gl.useProgram(prog)
    const n = this.meshVertCount
    const pass = (out: VertexTex, d: FloatTex, s: FloatTex | null, hasSpeed: boolean) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo)
      gl.viewport(0, 0, TEX_W, out.rows)
      gl.uniform1f(this.bakeUni.hasSpeed, hasSpeed ? 1 : 0)
      gl.uniform2f(this.bakeUni.size, TEX_W, out.rows)
      this.bindTextures(gl, [
        [this.bakeUni.d, d],
        [this.bakeUni.s, s ?? d],
        [this.bakeUni.vstart, this.texVStart],
        [this.bakeUni.vlist, this.texVList],
      ])
      gl.drawArrays(gl.POINTS, 0, n)
    }
    pass(this.vtxW, this.texD, this.texS, Boolean(this.hostS))
    pass(this.vtxWPrev, this.texDPrev, this.hostSPrev ? this.texSPrev : this.texS, Boolean(this.hostS))
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.viewport(vp[0], vp[1], vp[2], vp[3])
    caps.forEach((c, i) => (on[i] ? gl.enable(c) : gl.disable(c)))
    gl.colorMask(mask[0], mask[1], mask[2], mask[3])
  }

  /** MapLibre's offscreen pass: the place to draw into our own textures. */
  prerender(gl: Gl) {
    if (this.gpu && this.bakeDirty && this.visible && this.waterProgram && this.waterActive()) this.bake(gl as WebGL2RenderingContext)
  }

  /** Make the coarse copies a moment after the mesh loads, one per idle moment. */
  private scheduleLods() {
    if (this.lodTimer) clearTimeout(this.lodTimer)
    this.lodTimer = null
    if (!this.gpu || !this.chunks || !this.cornerTri || !this.localPos) return
    const corners = this.lodSourceCorners()
    if (!corners) return
    const todo = [...LOD_ZOOMS]
    const step = () => {
      this.lodTimer = null
      const z = todo.shift()
      const gl = this.gl as WebGL2RenderingContext | null
      if (z === undefined || !gl || !this.gpu || !this.cornerTri || !this.localPos) return
      // Each level merges the previous (finer) one: fewer corners to look at.
      const finer = this.lods[this.lods.length - 1]
      const lvl = finer
        ? buildLod(z, finer.pos, Uint32Array.from(finer.tri), Uint32Array.from(finer.vert), finer.local)
        : buildLod(z, corners, this.cornerTri, this.cornerVert!, this.localPos)
      if (lvl) {
        const mk = (data: Float32Array) => {
          const b = gl.createBuffer()!
          gl.bindBuffer(gl.ARRAY_BUFFER, b)
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
          return b
        }
        this.lods.push(lvl)
        this.lodBuffers.push({ level: lvl, pos: mk(lvl.pos), tri: mk(lvl.tri), vert: mk(lvl.vert), local: mk(lvl.local) })
      }
      if (todo.length) this.lodTimer = setTimeout(step, 50)
    }
    this.lodTimer = setTimeout(step, 1500)
  }

  /** Corner positions in drawing order (the uploaded positions are gone from the CPU). */
  private lodSourceCorners(): Float32Array | null {
    const ll = this.cornerLngLat
    if (!ll) return null
    const out = new Float32Array(ll.length)
    for (let i = 0; i < ll.length; i += 2) {
      const mc = MercatorCoordinate.fromLngLat({ lng: ll[i], lat: ll[i + 1] }, 0)
      out[i] = mc.x
      out[i + 1] = mc.y
    }
    return out
  }

  private dropLods() {
    if (this.lodTimer) clearTimeout(this.lodTimer)
    this.lodTimer = null
    const gl = this.gl
    if (gl) for (const b of this.lodBuffers) for (const x of [b.pos, b.tri, b.vert, b.local]) gl.deleteBuffer(x)
    this.lods = []
    this.lodBuffers = []
  }

  private uploadLocal(gl: Gl) {
    if (!this.localBuffer || !this.localPos) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.localBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.localPos, gl.STATIC_DRAW)
    if (this.wBuffer && this.wBytes && this.wPrevBuffer && this.wPrevBytes) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.wBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.wBytes, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.wPrevBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.wPrevBytes, gl.DYNAMIC_DRAW)
    }
  }

  private buildWaterProgram(gl: Gl) {
    // The water look is an extra: if this GPU can't compile it, depths keep the colour ramp.
    try {
      const src = this.gpu ? waterShadersGpu() : waterShaders(isWebGL2(gl))
      const prog = link(gl, src.vs, src.fs)
      this.waterProgram = prog
      this.wLoc = {
        pos: gl.getAttribLocation(prog, 'a_pos'),
        z: gl.getAttribLocation(prog, 'a_z'),
        local: gl.getAttribLocation(prog, 'a_local'),
        w: gl.getAttribLocation(prog, 'a_w'),
        wprev: gl.getAttribLocation(prog, 'a_wprev'),
        tri: gl.getAttribLocation(prog, 'a_tri'),
        vert: gl.getAttribLocation(prog, 'a_vert'),
      }
      for (const k of Object.keys(this.wUni) as (keyof typeof this.wUni)[]) {
        this.wUni[k] = gl.getUniformLocation(prog, `u_${k}`)
      }
      if (this.gpu) this.buildBakeProgram(gl as WebGL2RenderingContext)
      if (!this.localBuffer) this.localBuffer = gl.createBuffer()
      if (!this.gpu) {
        if (!this.wBuffer) this.wBuffer = gl.createBuffer()
        if (!this.wPrevBuffer) this.wPrevBuffer = gl.createBuffer()
      }
      this.uploadLocal(gl)
    } catch (err) {
      this.lastError = `water: ${String(err)}`
      console.warn('Water look unavailable', err)
      this.waterProgram = null
    }
  }

  /** Bind the cell textures to units 0-5 for a WebGL2 program. */
  private bindTextures(gl: WebGL2RenderingContext, set: [WebGLUniformLocation | null, { tex: WebGLTexture } | null][]) {
    set.forEach(([loc, t], i) => {
      if (!loc || !t) return
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, t.tex)
      gl.uniform1i(loc, i)
    })
    gl.activeTexture(gl.TEXTURE0)
  }

  private renderWater(gl: Gl, m: Float32Array, mixT: number, runs: number[] | null, lod: LodBuffers | null, ground: boolean) {
    const L = this.wLoc
    gl.useProgram(this.waterProgram)
    gl.uniformMatrix4fv(this.wUni.matrix, false, m)
    gl.uniform1f(this.wUni.mix, mixT)
    gl.uniform1f(this.wUni.opacity, Math.min(1, this.opacity * 1.05))
    gl.uniform1f(this.wUni.light, this.lightBasemap ? 1 : 0)
    gl.uniform1f(this.wUni.strength, this.waterStrength)
    const still = prefersReducedMotion()
    gl.uniform1f(this.wUni.time, still ? 0 : ((performance.now() - this.t0) / 1000) % 3600)
    // Ripples about 14 px across at any zoom, never smaller than about 1.5 m.
    const map = this.map
    let mpp = 1
    if (map) {
      const c = map.getCenter()
      mpp = (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / (512 * Math.pow(2, map.getZoom()))
    }
    gl.uniform1f(this.wUni.scale, Math.max(1.5, mpp * 7))
    const bind = (loc: number, buf: WebGLBuffer | null, size: number, type: number, norm: boolean) => {
      if (loc < 0 || !buf) return
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, size, type, norm, 0, 0)
    }
    if (this.gpu) {
      const g2 = gl as WebGL2RenderingContext
      this.bindTextures(g2, [
        [this.wUni.d, this.texD],
        [this.wUni.dprev, mixT < 1 ? this.texDPrev : this.texD],
        [this.wUni.vw, this.vtxW],
        [this.wUni.vwprev, mixT < 1 ? this.vtxWPrev : this.vtxW],
      ])
      bind(L.pos, lod ? lod.pos : this.posBuffer, 2, gl.FLOAT, false)
      this.bindZ(gl, L.z, ground ? this.zBuffer : null)
      bind(L.local, lod ? lod.local : this.localBuffer, 2, gl.FLOAT, false)
      bind(L.tri, lod ? lod.tri : this.triBuffer, 1, gl.FLOAT, false)
      bind(L.vert, lod ? lod.vert : this.vertBuffer, 1, gl.FLOAT, false)
    } else {
      bind(L.pos, this.posBuffer, 2, gl.FLOAT, false)
      this.bindZ(gl, L.z, this.cornerZ ? this.zBuffer : null)
      bind(L.local, this.localBuffer, 2, gl.FLOAT, false)
      bind(L.w, this.wBuffer, 2, gl.UNSIGNED_BYTE, true)
      bind(L.wprev, mixT < 1 ? this.wPrevBuffer : this.wBuffer, 2, gl.UNSIGNED_BYTE, true)
    }
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    this.drawRuns(gl, gl.TRIANGLES, 3, runs, lod ? lod.level.triangles : this.vertexCount / 3)
    for (const loc of [L.z, L.local, L.w, L.wprev, L.tri, L.vert]) if (loc >= 0) gl.disableVertexAttribArray(loc)
    // Ripples move: keep drawing while the water is on screen (slow ripples need only
    // WATER_FPS, and they hold still when nobody is looking).
    if (!still) requestAnimationRepaint(map, WATER_FPS)
  }

  /** Draw items [first, first + count) of each run, or all `total` items when runs is null. */
  private drawRuns(gl: Gl, mode: number, per: number, runs: number[] | null, total: number) {
    if (!runs) {
      gl.drawArrays(mode, 0, total * per)
      return total
    }
    let n = 0
    for (let i = 0; i < runs.length; i += 2) {
      gl.drawArrays(mode, runs[i] * per, runs[i + 1] * per)
      n += runs[i + 1]
    }
    return n
  }

  /** The Mercator box in view, padded; null when the whole mesh should be drawn. */
  private viewBox(ground: boolean): [number, number, number, number] | null {
    const map = this.map
    if (!map) return null
    try {
      const b = map.getBounds()
      const sw = MercatorCoordinate.fromLngLat(b.getSouthWest(), 0)
      const ne = MercatorCoordinate.fromLngLat(b.getNorthEast(), 0)
      let x0 = Math.min(sw.x, ne.x), x1 = Math.max(sw.x, ne.x)
      let y0 = Math.min(sw.y, ne.y), y1 = Math.max(sw.y, ne.y)
      if (!(x1 > x0) || !(y1 > y0)) return null
      // A margin for rounding and, with 3D terrain, for hills that rise into view.
      const pad = ground ? 0.5 : 0.1
      const dx = (x1 - x0) * pad, dy = (y1 - y0) * pad
      x0 -= dx
      x1 += dx
      y0 -= dy
      y1 += dy
      return [x0, y0, x1, y1]
    } catch {
      return null
    }
  }

  /** The coarsest copy of the mesh that still has every detail a pixel can show. */
  private pickLod(ground: boolean): LodBuffers | null {
    const map = this.map
    if (!this.gpu || ground || !map || !this.lodBuffers.length) return null
    // The finest ground per pixel in view: tilted, that is the near (bottom) edge.
    const z = nearEdgeZoom(map)
    let best: LodBuffers | null = null
    for (const b of this.lodBuffers) if (b.level.maxZoom >= z && (!best || b.level.maxZoom < best.level.maxZoom)) best = b
    return best
  }

  private uploadPrevColors() {
    const gl = this.gl
    if (!gl || !this.prevColorBuffer || !this.prevBytes) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.prevColorBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.prevBytes)
  }

  private uploadColors() {
    const gl = this.gl
    if (!gl || !this.colorBuffer || !this.colorBytes) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.colorBytes)
  }

  private uploadEdgePositions(gl: Gl) {
    if (!this.edgePosBuffer || !this.pendingEdgePos) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgePosBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.pendingEdgePos, gl.STATIC_DRAW)
    this.pendingEdgePos = null
    this.uploadEdgeColors()
  }

  private uploadEdgeColors() {
    if (this.edgeVertexCount < 2 || this.gpu) return
    const bytes = new Uint8Array(this.edgeVertexCount * 4)
    const [r, g, b, a] = this.wireframeRgba
    for (let i = 0; i < bytes.length; i += 4) {
      bytes[i] = r
      bytes[i + 1] = g
      bytes[i + 2] = b
      bytes[i + 3] = a
    }
    const gl = this.gl
    if (gl && this.edgeColorBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeColorBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW)
    }
  }

  private buildPrograms(gl: Gl, gpu: boolean) {
    const webgl2 = isWebGL2(gl)
    let prog: WebGLProgram
    try {
      prog = gpu ? link(gl, VS_WEBGL2, FS_WEBGL2) : link(gl, webgl2 ? toEs3(VS_WEBGL1, true) : VS_WEBGL1, webgl2 ? toEs3(FS_WEBGL1, false) : FS_WEBGL1)
    } catch (err) {
      this.lastError = `${gpu ? 'gpu' : webgl2 ? 'webgl2' : 'webgl1'}: ${String(err)}`
      throw err
    }
    this.program = prog
    this.aPos = gl.getAttribLocation(prog, 'a_pos')
    this.aZ = gl.getAttribLocation(prog, 'a_z')
    this.aColor = gl.getAttribLocation(prog, 'a_color')
    this.aColorPrev = gl.getAttribLocation(prog, 'a_color_prev')
    this.aTri = gl.getAttribLocation(prog, 'a_tri')
    this.uMix = gl.getUniformLocation(prog, 'u_mix')
    this.uMatrix = gl.getUniformLocation(prog, 'u_matrix')
    this.uOpacity = gl.getUniformLocation(prog, 'u_opacity')
    this.uni = {
      d: gl.getUniformLocation(prog, 'u_d'),
      dprev: gl.getUniformLocation(prog, 'u_dprev'),
      max: gl.getUniformLocation(prog, 'u_max'),
      n: gl.getUniformLocation(prog, 'u_n'),
      t: gl.getUniformLocation(prog, 'u_t'),
      c: gl.getUniformLocation(prog, 'u_c'),
      solid: gl.getUniformLocation(prog, 'u_solid'),
      solidColor: gl.getUniformLocation(prog, 'u_solidColor'),
    }
  }

  onAdd(map: MapLibreMap, gl: Gl) {
    this.map = map
    this.gl = gl
    // Colour on the graphics chip where float textures fit (WebGL2).
    this.gpu = isWebGL2(gl) && this.texRowsFit(gl)
    try {
      this.buildPrograms(gl, this.gpu)
    } catch (err) {
      if (!this.gpu) throw err
      console.warn('Mesh colouring on the graphics chip unavailable; using the CPU', err)
      this.gpu = false
      this.buildPrograms(gl, false)
    }
    this.posBuffer = gl.createBuffer()
    this.colorBuffer = gl.createBuffer()
    this.prevColorBuffer = gl.createBuffer()
    this.edgePosBuffer = gl.createBuffer()
    this.edgeColorBuffer = gl.createBuffer()
    this.triBuffer = gl.createBuffer()
    this.vertBuffer = gl.createBuffer()
    this.buildWaterProgram(gl)
    if (this.pendingPos) this.uploadGeometry(gl)
    if (this.meshOnly) {
      this.setSolidColor(this.solidRgba)
    } else if (this.pendingDepths) {
      this.setDepths(this.pendingDepths, true)
    }

    this.restoreHandler = () => {
      // Buffers are invalid after context restore; force a full geometry re-upload next sync.
      this.geometryKey = ''
      this.gl = null
      this.program = null
      this.posBuffer = null
      this.colorBuffer = null
      this.prevColorBuffer = null
      this.edgePosBuffer = null
      this.edgeColorBuffer = null
      this.triBuffer = null
      this.vertBuffer = null
      this.texD = this.texDPrev = this.texS = this.texSPrev = this.texVStart = this.texVList = null
      this.lods = []
      this.lodBuffers = []
      this.vtxW = this.vtxWPrev = null
      this.bakeProgram = null
      this.bakeDirty = true
      this.waterProgram = null
      this.localBuffer = null
      this.wBuffer = null
      this.wPrevBuffer = null
      this.zBuffer = null
      this.edgeZBuffer = null
      this.zDirty = true
    }
    map.getCanvas().addEventListener('webglcontextrestored', this.restoreHandler)
  }

  /** Whether the per-cell textures of the mesh fit this GPU (checked again once the mesh is known). */
  private texRowsFit(gl: Gl) {
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    const items = Math.max(this.vertexCount, this.meshVertCount + 1)
    return Math.ceil(items / TEX_W) <= max
  }

  onRemove(_map: MapLibreMap, gl: Gl) {
    if (this.restoreHandler) {
      _map.getCanvas().removeEventListener('webglcontextrestored', this.restoreHandler)
      this.restoreHandler = null
    }
    this.dropLods()
    for (const b of [this.posBuffer, this.colorBuffer, this.prevColorBuffer, this.edgePosBuffer, this.edgeColorBuffer, this.triBuffer, this.vertBuffer])
      if (b) gl.deleteBuffer(b)
    for (const t of [this.texD, this.texDPrev, this.texS, this.texSPrev, this.texVStart, this.texVList]) if (t) gl.deleteTexture(t.tex)
    if (this.program) gl.deleteProgram(this.program)
    for (const b of [this.localBuffer, this.wBuffer, this.wPrevBuffer, this.zBuffer, this.edgeZBuffer]) if (b) gl.deleteBuffer(b)
    this.zBuffer = null
    this.edgeZBuffer = null
    this.zDirty = this.cornerZ != null
    if (this.waterProgram) gl.deleteProgram(this.waterProgram)
    this.waterProgram = null
    this.dropVertexTex(gl)
    if (this.bakeProgram) gl.deleteProgram(this.bakeProgram)
    this.bakeProgram = null
    this.bakeDirty = true
    this.localBuffer = null
    this.wBuffer = null
    this.wPrevBuffer = null
    this.posBuffer = null
    this.colorBuffer = null
    this.prevColorBuffer = null
    this.edgePosBuffer = null
    this.edgeColorBuffer = null
    this.triBuffer = null
    this.vertBuffer = null
    this.texD = this.texDPrev = this.texS = this.texSPrev = this.texVStart = this.texVList = null
    this.program = null
    this.gl = null
    this.map = null
  }

  /** Diagnostics for dev tooling (window.__ssMap). */
  debugState() {
    return {
      hasProgram: Boolean(this.program),
      hasGl: Boolean(this.gl),
      vertexCount: this.vertexCount,
      visible: this.visible,
      meshOnly: this.meshOnly,
      depthMax: this.depthMax,
      geometryKey: this.geometryKey,
      aPos: this.aPos,
      aColor: this.aColor,
      renderCount: this.renderCount,
      lastError: this.lastError,
      wireframeEnabled: this.wireframeEnabled,
      edgeVertexCount: this.edgeVertexCount,
      wireframeMinZoom: MESH_WIREFRAME_MIN_ZOOM,
      colorSample: this.colorBytes ? Array.from(this.colorBytes.slice(0, 8)) : null,
      posSample: this.posSample,
      waterOn: this.waterOn,
      waterActive: this.waterActive(),
      onGround: Boolean(this.cornerZ),
      gpu: this.gpu,
      chunks: this.chunks ? this.chunks.start.length - 1 : 0,
      lods: this.lods.map((l) => ({ maxZoom: l.maxZoom, triangles: l.triangles })),
      lastDrawn: { ...this.lastDrawn },
    }
  }

  render(gl: Gl, matrix: Parameters<CustomLayerInterface['render']>[1]) {
    if (!this.visible || !this.program || this.vertexCount < 3) return
    if (this.gpu && this.gpuDirty && this.shownDepths) this.gpuUploadDepths(this.shownDepths, false, 1)
    if (this.speedsDirty && this.waterOn && this.shownDepths) this.refreshWater(false)
    this.renderCount++
    // MapLibre may hand back a Float64Array mat4; WebGL only accepts Float32Array/number[].
    let m =
      matrix instanceof Float32Array
        ? matrix
        : new Float32Array(matrix as unknown as ArrayLike<number>)
    const ground = Boolean(this.cornerZ && this.map)
    if (ground) {
      this.uploadGround(gl)
      // Custom-layer matrices leave out the camera's own ground height; take it off
      // so corner heights (absolute, in Mercator z) land on the drawn terrain.
      const k = (-cameraGround(this.map!) / this.meterScale)
      m = new Float32Array(m)
      m[12] += k * m[8]
      m[13] += k * m[9]
      m[14] += k * m[10]
      m[15] += k * m[11]
    }
    let mixT = 1
    if (this.blendStart > 0) {
      mixT = Math.min(1, (performance.now() - this.blendStart) / this.blendMs)
      if (mixT >= 1) this.blendStart = 0
      else this.map?.triggerRepaint()
    }
    const box = this.chunks ? this.viewBox(ground) : null
    const lod = this.pickLod(ground)
    const runs = box ? visibleRuns(lod ? lod.level.chunks : this.chunks!, box[0], box[1], box[2], box[3]) : null
    const totalTris = lod ? lod.level.triangles : this.vertexCount / 3

    const water = this.waterActive()
    // Normally done in prerender; this covers a frame where that did not run.
    if (water && this.gpu && this.bakeDirty) this.bake(gl as WebGL2RenderingContext)
    if (water) this.renderWater(gl, m, mixT, runs, lod, ground)

    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uMatrix, false, m)
    gl.uniform1f(this.uOpacity, this.opacity)
    gl.uniform1f(this.uMix, mixT)
    if (!this.gpu && !water && this.colorStale && this.shownDepths && this.colorBytes) {
      // The water look was on when this period came in: fill the colour ramp now.
      this.colorStale = false
      this.permD = this.permute(this.shownDepths, this.permD)
      fillTriangleColorsRgba8(this.permD, this.depthMax, this.colorBytes, this.palette)
      this.uploadColors()
    }

    // MapLibre default expects premultiplied; use separate blend for straight alpha.
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    let drawn = water ? (runs ? runs.reduce((a, v, i) => (i % 2 ? a + v : a), 0) : totalTris) : 0
    if (this.gpu) {
      const g2 = gl as WebGL2RenderingContext
      const stops = rampStops(this.palette)
      const n = Math.min(MAX_STOPS, stops.length)
      const ts = new Float32Array(MAX_STOPS)
      const cs = new Float32Array(MAX_STOPS * 4)
      for (let i = 0; i < n; i++) {
        ts[i] = stops[i].t
        cs.set(stops[i].c, i * 4)
      }
      gl.uniform1i(this.uni.n, n)
      gl.uniform1fv(this.uni.t, ts)
      gl.uniform4fv(this.uni.c, cs)
      gl.uniform1f(this.uni.max, Math.max(this.depthMax, 0.001))
      const solid = this.meshOnly || !this.shownDepths
      gl.uniform1f(this.uni.solid, solid ? 1 : 0)
      gl.uniform4fv(this.uni.solidColor, this.solidRgba.map((v) => v / 255))
      this.bindTextures(g2, [
        [this.uni.d, this.texD],
        [this.uni.dprev, mixT < 1 ? this.texDPrev : this.texD],
      ])
      if (!water && (solid ? this.meshOnly : true)) {
        gl.bindBuffer(gl.ARRAY_BUFFER, lod ? lod.pos : this.posBuffer)
        gl.enableVertexAttribArray(this.aPos)
        gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0)
        this.bindZ(gl, this.aZ, ground ? this.zBuffer : null)
        gl.bindBuffer(gl.ARRAY_BUFFER, lod ? lod.tri : this.triBuffer)
        gl.enableVertexAttribArray(this.aTri)
        gl.vertexAttribPointer(this.aTri, 1, gl.FLOAT, false, 0, 0)
        drawn = this.drawRuns(gl, gl.TRIANGLES, 3, runs, totalTris)
        gl.disableVertexAttribArray(this.aTri)
      }
    } else {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer)
      gl.enableVertexAttribArray(this.aPos)
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0)
      this.bindZ(gl, this.aZ, ground ? this.zBuffer : null)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
      gl.enableVertexAttribArray(this.aColor)
      gl.vertexAttribPointer(this.aColor, 4, gl.UNSIGNED_BYTE, true, 0, 0)
      if (this.aColorPrev >= 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mixT < 1 && this.prevColorBuffer ? this.prevColorBuffer : this.colorBuffer)
        gl.enableVertexAttribArray(this.aColorPrev)
        gl.vertexAttribPointer(this.aColorPrev, 4, gl.UNSIGNED_BYTE, true, 0, 0)
      }
      if (!water) drawn = this.drawRuns(gl, gl.TRIANGLES, 3, runs, totalTris)
    }

    const zoom = this.map?.getZoom() ?? 0
    let edges = 0
    if (this.wireframeEnabled && zoom >= MESH_WIREFRAME_MIN_ZOOM && this.edgeVertexCount >= 2 && this.edgePosBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgePosBuffer)
      gl.enableVertexAttribArray(this.aPos)
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0)
      this.bindZ(gl, this.aZ, ground && this.edgeZ ? this.edgeZBuffer : null)
      gl.uniform1f(this.uMix, 1)
      if (this.gpu) {
        gl.uniform1f(this.uni.solid, 1)
        gl.uniform4fv(this.uni.solidColor, this.wireframeRgba.map((v) => v / 255))
      } else if (this.edgeColorBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeColorBuffer)
        gl.vertexAttribPointer(this.aColor, 4, gl.UNSIGNED_BYTE, true, 0, 0)
        if (this.aColorPrev >= 0) gl.vertexAttribPointer(this.aColorPrev, 4, gl.UNSIGNED_BYTE, true, 0, 0)
      }
      const eruns = box && this.edgeChunks ? visibleRuns(this.edgeChunks, box[0], box[1], box[2], box[3]) : null
      edges = this.drawRuns(gl, gl.LINES, 2, eruns, this.edgeVertexCount / 2)
    }
    this.lastDrawn = { tris: drawn, edges, lod: lod ? lod.level.maxZoom : 0 }
    // Leave MapLibre's attribute state as we found it.
    if (this.aColor >= 0) gl.disableVertexAttribArray(this.aColor)
    if (this.aColorPrev >= 0) gl.disableVertexAttribArray(this.aColorPrev)
    if (this.aZ >= 0) gl.disableVertexAttribArray(this.aZ)
  }
}

/** WebGL1 shader source as GLSL ES 3.00 (the CPU path on a WebGL2 context). */
function toEs3(src: string, vertex: boolean) {
  let s = src.replace(/precision mediump float;/, '#version 300 es\nprecision mediump float;')
  if (vertex) s = s.replace(/attribute /g, 'in ').replace(/varying /g, 'out ')
  else s = s.replace(/varying /g, 'in ').replace('void main', 'out highp vec4 fragColor;\nvoid main').replace(/gl_FragColor/g, 'fragColor')
  return s
}

/** prev + (cur - prev) * t, as a new array (the fade's starting values when a period comes mid-fade). */
function lerpInto(prev: Float32Array, cur: Float32Array, t: number) {
  const out = new Float32Array(cur.length)
  for (let i = 0; i < out.length; i++) out[i] = prev[i] + (cur[i] - prev[i]) * t
  return out
}

/** prev := mix(prev, cur, t) in premultiplied space, as the shader does. Exported for tests. */
export function mixRgba8(prev: Uint8Array, cur: Uint8Array, t: number) {
  const s = 1 - t
  for (let i = 0; i < prev.length; i += 4) {
    const pa = prev[i + 3] / 255
    const ca = cur[i + 3] / 255
    const a = pa * s + ca * t
    if (a <= 0) {
      prev[i] = prev[i + 1] = prev[i + 2] = prev[i + 3] = 0
      continue
    }
    for (let k = 0; k < 3; k++) prev[i + k] = Math.round((prev[i + k] * pa * s + cur[i + k] * ca * t) / a)
    prev[i + 3] = Math.round(a * 255)
  }
}
