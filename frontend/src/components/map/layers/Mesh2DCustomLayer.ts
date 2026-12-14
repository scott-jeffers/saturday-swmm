/**
 * MapLibre custom layer: render 2D mesh as flat-shaded triangles colored by depth.
 * Geometry uploads once; colors update per period from a Float32Array.
 * When the period changes, the previous colours fade into the new ones over
 * BLEND_MS (mixed in the shader), so playback flows instead of jumping.
 *
 * MapLibre 4+ prefers WebGL2 — shaders must use GLSL ES 3.00 when the context is WebGL2.
 */

import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl'
import { MercatorCoordinate } from 'maplibre-gl'
import { MESH_WIREFRAME_MIN_ZOOM } from '../../../lib/meshConstants'
import { fillTriangleColorsRgba8 } from '../../../lib/meshDepthColors'
import { buildMeshEdgeLinePositions } from '../../../lib/meshWireframe'
import { fillWaterBytes, waterShaders } from './waterSurface'
import { noteMapActivity, requestAnimationRepaint } from './animationPacer'
import { cameraGround } from './terrain'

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

const VS_WEBGL2 = `#version 300 es
precision mediump float;
in vec2 a_pos;
in float a_z;
in vec4 a_color;
in vec4 a_color_prev;
uniform mat4 u_matrix;
uniform float u_mix;
out vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, a_z, 1.0);
  vec4 a = vec4(a_color_prev.rgb * a_color_prev.a, a_color_prev.a);
  vec4 b = vec4(a_color.rgb * a_color.a, a_color.a);
  vec4 m = mix(a, b, u_mix);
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

export type Mesh2DGeometry = {
  /** WGS84 [lng, lat] per unique vertex. */
  vertices: number[][]
  /** Triangle index triples [i, j, k]. */
  triangles: number[][]
}

/** Default mesh-only fill (no depth): slate, semi-transparent. */
const MESH_ONLY_RGBA: [number, number, number, number] = [100, 116, 139, 70]

/** Wireframe stroke (matches small-mesh GeoJSON outline). */
const WIREFRAME_RGBA_LIGHT: [number, number, number, number] = [100, 116, 139, 140]
const WIREFRAME_RGBA_DARK: [number, number, number, number] = [148, 163, 184, 140]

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
  private gl: WebGLRenderingContext | WebGL2RenderingContext | null = null
  private restoreHandler: (() => void) | null = null
  private renderCount = 0
  private lastError: string | null = null
  private posSample: number[] | null = null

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
  private wLoc = { pos: -1, z: -1, local: -1, w: -1, wprev: -1 }
  private wUni: Record<'matrix' | 'mix' | 'time' | 'opacity' | 'scale' | 'light' | 'strength', WebGLUniformLocation | null> = {
    matrix: null, mix: null, time: null, opacity: null, scale: null, light: null, strength: null,
  }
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

  /**
   * Draw flood depths as water (ripples, glints, foam, caustics) instead of a colour
   * ramp. Only for depth: another variable's palette always uses the ramp.
   */
  /** How opaque the water look is: 0 is the default, 1 is nearly solid water. */
  setWaterStrength(v: number) {
    const s = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))
    if (s === this.waterStrength) return
    this.waterStrength = s
    this.map?.triggerRepaint()
  }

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
      const s = this.speeds && this.speeds.length === vx.length ? this.speeds : new Float32Array(vx.length)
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
    return this.waterOn && !this.meshOnly && !this.palette && Boolean(this.shownDepths && this.wBytes && this.waterProgram)
  }

  /** Recompute the per-corner water values; `fade` keeps what is on screen as the start of a fade. */
  private refreshWater(fade: boolean, mixNow = 1) {
    const d = this.shownDepths
    if (!this.waterOn || !d || !this.triIdx || !this.wBytes || !this.wPrevBytes || !this.wScratch) return
    if (d.length * 3 !== this.vertexCount) return
    if (fade) {
      if (mixNow < 1) {
        const a = this.wPrevBytes
        const b = this.wBytes
        for (let i = 0; i < a.length; i++) a[i] = Math.round(a[i] + (b[i] - a[i]) * mixNow)
      } else this.wPrevBytes.set(this.wBytes)
    }
    const sp = this.speeds && this.speeds.length === d.length ? this.speeds : null
    fillWaterBytes(this.triIdx, this.meshVertCount, d, sp, this.wBytes, this.wScratch)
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
    const positions = new Float32Array(n * 6)
    const cornerLngLat = new Float64Array(n * 6)
    const triIdx = new Uint32Array(n * 3)
    for (let t = 0; t < n; t++) {
      const trip = tris[t]
      if (!trip || trip.length < 3) continue
      for (let k = 0; k < 3; k++) {
        const vi = trip[k]
        triIdx[t * 3 + k] = vi
        const v = verts[vi]
        const lng = v?.[0] ?? 0
        const lat = v?.[1] ?? 0
        const mc = MercatorCoordinate.fromLngLat({ lng, lat }, 0)
        const o = t * 6 + k * 2
        cornerLngLat[o] = lng
        cornerLngLat[o + 1] = lat
        positions[o] = mc.x
        positions[o + 1] = mc.y
      }
    }
    // Water look: corner positions in metres from the mesh's first corner (float32-safe),
    // so ripples and caustics stay fixed to the ground.
    const c0 = MercatorCoordinate.fromLngLat({ lng: verts[tris[0]?.[0] ?? 0]?.[0] ?? 0, lat: verts[tris[0]?.[0] ?? 0]?.[1] ?? 0 }, 0)
    this.meterScale = 1 / c0.meterInMercatorCoordinateUnits()
    const local = new Float32Array(n * 6)
    for (let i = 0; i < local.length; i += 2) {
      local[i] = (positions[i] - c0.x) * this.meterScale
      local[i + 1] = -(positions[i + 1] - c0.y) * this.meterScale
    }
    this.triIdx = triIdx
    this.meshVertCount = verts.length
    this.localPos = local
    this.wBytes = new Uint8Array(n * 3 * 2)
    this.wPrevBytes = new Uint8Array(n * 3 * 2)
    this.wScratch = { sumD: new Float32Array(verts.length), sumS: new Float32Array(verts.length), cnt: new Uint16Array(verts.length) }
    this.speeds = null
    this.vertexCount = n * 3
    this.colorBytes = new Uint8Array(this.vertexCount * 4)
    this.prevBytes = new Uint8Array(this.vertexCount * 4)
    this.blendStart = 0
    this.shownDepths = null
    this.pendingPos = positions
    this.posSample = Array.from(positions.slice(0, 6))

    const edgePos = buildMeshEdgeLinePositions(geom)
    this.edgeVertexCount = edgePos.length / 2
    this.pendingEdgePos = edgePos
    const edgeLngLat = new Float64Array(edgePos.length)
    for (let i = 0; i < edgePos.length; i += 2) {
      const ll = new MercatorCoordinate(edgePos[i], edgePos[i + 1], 0).toLngLat()
      edgeLngLat[i] = ll.lng
      edgeLngLat[i + 1] = ll.lat
    }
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
    if (gl && this.posBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW)
      if (this.colorBuffer && this.colorBytes) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, this.colorBytes, gl.DYNAMIC_DRAW)
      }
      if (this.prevColorBuffer && this.prevBytes) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.prevColorBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, this.prevBytes, gl.DYNAMIC_DRAW)
      }
      this.pendingPos = null
      this.uploadEdgePositions(gl)
      this.uploadLocal(gl)
    }

    if (this.meshOnly) {
      this.setSolidColor(MESH_ONLY_RGBA)
    } else if (this.pendingDepths) {
      this.setDepths(this.pendingDepths, true)
    }
    this.map?.triggerRepaint()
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

  private uploadGround(gl: WebGLRenderingContext | WebGL2RenderingContext) {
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
  private bindZ(gl: WebGLRenderingContext | WebGL2RenderingContext, loc: number, buf: WebGLBuffer | null) {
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

  /** `force` refills even when the period, scale and palette are what is already on screen. */
  setDepths(values: Float32Array | null, force = false) {
    const wasMeshOnly = this.meshOnly
    this.meshOnly = false
    this.pendingDepths = values
    if (!values || !this.colorBytes || values.length * 3 !== this.vertexCount) {
      this.filled = null
      this.map?.triggerRepaint()
      return
    }
    const f = this.filled
    if (!force && !wasMeshOnly && f && f.values === values && f.depthMax === this.depthMax && f.palette === this.palette) {
      // Same picture: only new speeds (if any) need the water redone.
      if (this.speedsDirty && this.waterOn) this.refreshWater(false)
      this.map?.triggerRepaint()
      return
    }
    // A new period fades in from what is on screen; a new colour scale or
    // palette for the same period redraws at once.
    const fade = Boolean(this.shownDepths && values !== this.shownDepths && this.prevBytes) && !prefersReducedMotion()
    let mixNow = 1
    if (fade && this.prevBytes) {
      const now = performance.now()
      if (this.blendStart > 0) {
        // Mid-fade: start the next fade from the mix now on screen.
        const t = Math.min(1, (now - this.blendStart) / this.blendMs)
        mixNow = t
        mixRgba8(this.prevBytes, this.colorBytes, t)
      } else {
        this.prevBytes.set(this.colorBytes)
      }
      this.blendStart = now
      this.blendMs = Math.max(60, Math.min(BLEND_MS, 0.9 * (now - this.lastPeriodAt)))
      this.lastPeriodAt = now
      this.uploadPrevColors()
    } else {
      this.blendStart = 0
    }
    const newPeriod = values !== this.shownDepths
    if (newPeriod) noteMapActivity(this.map)
    this.shownDepths = values
    if (this.waterOn && (newPeriod || !fade)) this.refreshWater(fade, mixNow)
    else if (this.speedsDirty && this.waterOn) this.refreshWater(false)
    fillTriangleColorsRgba8(values, this.depthMax, this.colorBytes, this.palette)
    this.filled = { values, depthMax: this.depthMax, palette: this.palette }
    this.uploadColors()
    this.map?.triggerRepaint()
  }

  private uploadLocal(gl: WebGLRenderingContext | WebGL2RenderingContext) {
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

  private buildWaterProgram(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    // The water look is an extra: if this GPU can't compile it, depths keep the colour ramp.
    try {
      const src = waterShaders(isWebGL2(gl))
      const vs = compile(gl, gl.VERTEX_SHADER, src.vs)
      const fs = compile(gl, gl.FRAGMENT_SHADER, src.fs)
      const prog = gl.createProgram()!
      gl.attachShader(prog, vs)
      gl.attachShader(prog, fs)
      gl.linkProgram(prog)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Water program link failed: ${gl.getProgramInfoLog(prog)}`)
      this.waterProgram = prog
      this.wLoc = {
        pos: gl.getAttribLocation(prog, 'a_pos'),
        z: gl.getAttribLocation(prog, 'a_z'),
        local: gl.getAttribLocation(prog, 'a_local'),
        w: gl.getAttribLocation(prog, 'a_w'),
        wprev: gl.getAttribLocation(prog, 'a_wprev'),
      }
      for (const k of Object.keys(this.wUni) as (keyof typeof this.wUni)[]) this.wUni[k] = gl.getUniformLocation(prog, `u_${k}`)
      this.localBuffer = gl.createBuffer()
      this.wBuffer = gl.createBuffer()
      this.wPrevBuffer = gl.createBuffer()
      this.uploadLocal(gl)
    } catch (err) {
      this.lastError = `water: ${String(err)}`
      console.warn('Water look unavailable', err)
      this.waterProgram = null
    }
  }

  private renderWater(gl: WebGLRenderingContext | WebGL2RenderingContext, m: Float32Array, mixT: number) {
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
    bind(L.pos, this.posBuffer, 2, gl.FLOAT, false)
    this.bindZ(gl, L.z, this.cornerZ ? this.zBuffer : null)
    bind(L.local, this.localBuffer, 2, gl.FLOAT, false)
    bind(L.w, this.wBuffer, 2, gl.UNSIGNED_BYTE, true)
    bind(L.wprev, mixT < 1 ? this.wPrevBuffer : this.wBuffer, 2, gl.UNSIGNED_BYTE, true)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount)
    for (const loc of [L.z, L.local, L.w, L.wprev]) if (loc >= 0) gl.disableVertexAttribArray(loc)
    // Ripples move: keep drawing while the water is on screen (paced, and held still when nobody is looking).
    if (!still) requestAnimationRepaint(map)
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

  private uploadEdgePositions(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    if (!this.edgePosBuffer || !this.pendingEdgePos) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgePosBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.pendingEdgePos, gl.STATIC_DRAW)
    this.pendingEdgePos = null
    this.uploadEdgeColors()
  }

  private uploadEdgeColors() {
    if (this.edgeVertexCount < 2) return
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

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map
    this.gl = gl
    const webgl2 = isWebGL2(gl)
    let prog: WebGLProgram
    try {
      const vs = compile(gl, gl.VERTEX_SHADER, webgl2 ? VS_WEBGL2 : VS_WEBGL1)
      const fs = compile(gl, gl.FRAGMENT_SHADER, webgl2 ? FS_WEBGL2 : FS_WEBGL1)
      prog = gl.createProgram()!
      gl.attachShader(prog, vs)
      gl.attachShader(prog, fs)
      gl.linkProgram(prog)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`)
      }
    } catch (err) {
      this.lastError = `${webgl2 ? 'webgl2' : 'webgl1'}: ${String(err)}`
      throw err
    }
    this.program = prog
    this.aPos = gl.getAttribLocation(prog, 'a_pos')
    this.aZ = gl.getAttribLocation(prog, 'a_z')
    this.aColor = gl.getAttribLocation(prog, 'a_color')
    this.aColorPrev = gl.getAttribLocation(prog, 'a_color_prev')
    this.uMix = gl.getUniformLocation(prog, 'u_mix')
    this.uMatrix = gl.getUniformLocation(prog, 'u_matrix')
    this.uOpacity = gl.getUniformLocation(prog, 'u_opacity')
    this.posBuffer = gl.createBuffer()
    this.colorBuffer = gl.createBuffer()
    this.prevColorBuffer = gl.createBuffer()
    this.edgePosBuffer = gl.createBuffer()
    this.edgeColorBuffer = gl.createBuffer()

    if (this.pendingPos && this.posBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.pendingPos, gl.STATIC_DRAW)
      this.pendingPos = null
    }
    if (this.colorBytes && this.colorBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.colorBytes, gl.DYNAMIC_DRAW)
    }
    if (this.prevBytes && this.prevColorBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.prevColorBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.prevBytes, gl.DYNAMIC_DRAW)
    }
    if (this.pendingEdgePos && this.edgePosBuffer) {
      this.uploadEdgePositions(gl)
    }
    this.buildWaterProgram(gl)
    if (this.meshOnly) {
      this.setSolidColor(MESH_ONLY_RGBA)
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

  onRemove(_map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    if (this.restoreHandler) {
      _map.getCanvas().removeEventListener('webglcontextrestored', this.restoreHandler)
      this.restoreHandler = null
    }
    if (this.posBuffer) gl.deleteBuffer(this.posBuffer)
    if (this.colorBuffer) gl.deleteBuffer(this.colorBuffer)
    if (this.prevColorBuffer) gl.deleteBuffer(this.prevColorBuffer)
    if (this.edgePosBuffer) gl.deleteBuffer(this.edgePosBuffer)
    if (this.edgeColorBuffer) gl.deleteBuffer(this.edgeColorBuffer)
    if (this.program) gl.deleteProgram(this.program)
    for (const b of [this.localBuffer, this.wBuffer, this.wPrevBuffer, this.zBuffer, this.edgeZBuffer]) if (b) gl.deleteBuffer(b)
    this.zBuffer = null
    this.edgeZBuffer = null
    this.zDirty = this.cornerZ != null
    if (this.waterProgram) gl.deleteProgram(this.waterProgram)
    this.waterProgram = null
    this.localBuffer = null
    this.wBuffer = null
    this.wPrevBuffer = null
    this.posBuffer = null
    this.colorBuffer = null
    this.prevColorBuffer = null
    this.edgePosBuffer = null
    this.edgeColorBuffer = null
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
    }
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, matrix: Parameters<CustomLayerInterface['render']>[1]) {
    if (!this.visible || !this.program || this.vertexCount < 3) return
    if (this.speedsDirty && this.waterOn && this.shownDepths) this.refreshWater(false)
    this.renderCount++
    gl.useProgram(this.program)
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
    gl.uniformMatrix4fv(this.uMatrix, false, m)
    gl.uniform1f(this.uOpacity, this.opacity)
    let mixT = 1
    if (this.blendStart > 0) {
      mixT = Math.min(1, (performance.now() - this.blendStart) / this.blendMs)
      if (mixT >= 1) this.blendStart = 0
      else this.map?.triggerRepaint()
    }
    gl.uniform1f(this.uMix, mixT)

    const water = this.waterActive()
    if (water) {
      this.renderWater(gl, m, mixT)
      gl.useProgram(this.program)
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer)
    gl.enableVertexAttribArray(this.aPos)
    gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0)
    this.bindZ(gl, this.aZ, ground ? this.zBuffer : null)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
    gl.enableVertexAttribArray(this.aColor)
    gl.vertexAttribPointer(this.aColor, 4, gl.UNSIGNED_BYTE, true, 0, 0)

    const hasPrev = this.aColorPrev >= 0
    if (hasPrev) {
      gl.bindBuffer(gl.ARRAY_BUFFER, mixT < 1 && this.prevColorBuffer ? this.prevColorBuffer : this.colorBuffer)
      gl.enableVertexAttribArray(this.aColorPrev)
      gl.vertexAttribPointer(this.aColorPrev, 4, gl.UNSIGNED_BYTE, true, 0, 0)
    }

    // MapLibre default expects premultiplied; use separate blend for straight alpha.
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    if (!water) gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount)

    const zoom = this.map?.getZoom() ?? 0
    if (
      this.wireframeEnabled &&
      zoom >= MESH_WIREFRAME_MIN_ZOOM &&
      this.edgeVertexCount >= 2 &&
      this.edgePosBuffer &&
      this.edgeColorBuffer
    ) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgePosBuffer)
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0)
      this.bindZ(gl, this.aZ, ground && this.edgeZ ? this.edgeZBuffer : null)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeColorBuffer)
      gl.vertexAttribPointer(this.aColor, 4, gl.UNSIGNED_BYTE, true, 0, 0)
      if (hasPrev) gl.vertexAttribPointer(this.aColorPrev, 4, gl.UNSIGNED_BYTE, true, 0, 0)
      gl.uniform1f(this.uMix, 1)
      gl.drawArrays(gl.LINES, 0, this.edgeVertexCount)
    }
    // Leave MapLibre's attribute state as we found it.
    if (hasPrev) gl.disableVertexAttribArray(this.aColorPrev)
    if (this.aZ >= 0) gl.disableVertexAttribArray(this.aZ)
  }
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
