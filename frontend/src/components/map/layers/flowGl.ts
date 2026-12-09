/**
 * Shared WebGL2 plumbing for the flow-line layers (PipeFlowLayer, SurfaceFlowLayer).
 *
 * Both draw in Mercator coordinates relative to a local origin, so float32
 * positions stay exact at street zoom on a citywide model: the origin's
 * translation is folded into the matrix in float64 on the CPU.
 */

import type { Map as MapLibreMap } from 'maplibre-gl'
import { cameraGround } from './terrain'

export function program(gl: WebGL2RenderingContext, vs: string, fs: string, feedback?: string[]): WebGLProgram {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s)
      gl.deleteShader(s)
      throw new Error(`Flow shader: ${log}`)
    }
    return s
  }
  const p = gl.createProgram()!
  const v = sh(gl.VERTEX_SHADER, vs)
  const f = sh(gl.FRAGMENT_SHADER, fs)
  gl.attachShader(p, v)
  gl.attachShader(p, f)
  if (feedback) gl.transformFeedbackVaryings(p, feedback, gl.INTERLEAVED_ATTRIBS)
  gl.linkProgram(p)
  gl.deleteShader(v)
  gl.deleteShader(f)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Flow program: ${gl.getProgramInfoLog(p)}`)
  return p
}

export function uniforms<K extends string>(gl: WebGL2RenderingContext, p: WebGLProgram, names: readonly K[]): Record<K, WebGLUniformLocation | null> {
  const out = {} as Record<K, WebGLUniformLocation | null>
  for (const n of names) out[n] = gl.getUniformLocation(p, `u_${n}`)
  return out
}

export function isWebGL2(gl: WebGLRenderingContext | WebGL2RenderingContext): gl is WebGL2RenderingContext {
  return typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
}

/**
 * The map's matrix with the local origin folded in, and with the camera's own
 * ground height taken off under 3D terrain (custom-layer matrices leave it in),
 * so heights given in Mercator z land on the drawn ground.
 */
export function localMatrix(
  map: MapLibreMap,
  matrix: ArrayLike<number>,
  ox: number,
  oy: number,
  mercPerMetre: number,
  out: Float32Array,
): Float32Array {
  const m = matrix
  const k = -cameraGround(map) * mercPerMetre
  for (let i = 0; i < 12; i++) out[i] = m[i]!
  for (let r = 0; r < 4; r++) out[12 + r] = m[r]! * ox + m[4 + r]! * oy + m[8 + r]! * k + m[12 + r]!
  return out
}

/** Mercator units per CSS pixel at this zoom (MapLibre's world is 512 px at zoom 0). */
export const mercPerPx = (zoom: number) => 1 / (512 * 2 ** zoom)

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

/** 0 below `a`, 1 above `b`, smooth between. */
export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * One streak: a soft line that tapers from a round head to a thin tail,
 * optionally with a faint dark rim so it reads on pale pipes and basemaps.
 * The vertex shader passes v_px (px along from the head, negative toward the
 * tail; px across) and v_dim (length, head half-width, rim width) and v_a.
 */
export const STREAK_FS = `#version 300 es
precision mediump float;
in vec2 v_px;
in vec3 v_dim;
in float v_a;
uniform vec3 u_tail;
uniform vec3 u_rim;
uniform float u_rimA;
out vec4 fragColor;
void main() {
  float t = clamp(1.0 + v_px.x / v_dim.x, 0.0, 1.0);
  float hw = v_dim.y * mix(0.45, 1.0, t);
  float d = v_px.x > 0.0 ? length(v_px) : abs(v_px.y);
  float core = 1.0 - smoothstep(hw - 0.5, hw + 0.5, d);
  float rim = (1.0 - smoothstep(hw, hw + v_dim.z, d)) * u_rimA;
  float fade = v_px.x > 0.0 ? 1.0 : pow(t, 1.5);
  float ac = core * fade;
  float ar = rim * fade * (1.0 - ac);
  float a = (ac + ar) * v_a;
  if (a < 0.004) discard;
  vec3 col = mix(u_tail, vec3(1.0), t * t);
  fragColor = vec4((col * ac + u_rim * ar) * v_a, a);
}
`

/** GLSL: grow a streak quad around clip position c along screen direction dir (unit, px). */
export const STREAK_QUAD = `
void streakQuad(vec4 c, vec2 dir, vec2 corner, float len, float hw, float rimPx, float a) {
  vec2 nrm = vec2(-dir.y, dir.x);
  float pad = hw + rimPx + 0.75;
  float along = mix(-len, pad, corner.x * 0.5 + 0.5);
  float across = corner.y * pad;
  vec2 off = (dir * along + nrm * across) * u_dpr;
  c.xy += off * 2.0 / u_viewport * c.w;
  gl_Position = c;
  v_px = vec2(along, across);
  v_dim = vec3(len, hw, rimPx);
  v_a = a;
}
`
