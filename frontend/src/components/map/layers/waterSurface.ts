/**
 * "Water look" for 2D flood depths: instead of a heat map, the wet mesh is drawn as
 * calm, map-like water. A muted slate that is lighter and greener in the shallows
 * and darker in deep water, with a fine, low-contrast ripple and a soft waterline,
 * so the flood sits in the map instead of on top of it. Fast water gets a faint
 * streaky sheen rather than white foam.
 *
 * Everything is procedural (no textures) and runs in one draw call. The ripple is
 * sized in screen pixels (u_scale), so it neither aliases when zoomed out nor turns
 * into blobs when zoomed in.
 */

/** Depth (m) is stored per vertex as sqrt(depth / DEPTH_RANGE) in a byte: fine steps near the waterline. */
export const DEPTH_RANGE = 6
/** Speed (m/s) per vertex, linear in a byte up to SPEED_RANGE. */
export const SPEED_RANGE = 3
/** Water thinner than this (m) is drawn dry. */
export const WATER_DRY = 0.012

const VS_BODY = `
uniform mat4 u_matrix;
uniform float u_mix;
ATTR vec2 a_pos;
ATTR float a_z;
ATTR vec2 a_local;
ATTR vec2 a_w;
ATTR vec2 a_wprev;
VARY vec2 v_local;
VARY float v_depth;
VARY float v_speed;
void main() {
  gl_Position = u_matrix * vec4(a_pos, a_z, 1.0);
  v_local = a_local;
  float e = mix(a_wprev.x, a_w.x, u_mix);
  v_depth = e * e * ${DEPTH_RANGE.toFixed(1)};
  v_speed = mix(a_wprev.y, a_w.y, u_mix) * ${SPEED_RANGE.toFixed(1)};
}
`

const FS_BODY = `
uniform float u_time;
uniform float u_opacity;
uniform float u_scale;
uniform float u_light;
// 0 = the default, see-through look; 1 = nearly opaque water that reads over busy imagery.
uniform float u_strength;
VARY vec2 v_local;
VARY float v_depth;
VARY float v_speed;

float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Slow, broad swell: two octaves drifting apart.
float swell(vec2 p, float t) {
  return noise(p * 0.35 + vec2(t * 0.05, t * 0.03)) * 0.6 + noise(p * 0.8 - vec2(t * 0.07, -t * 0.05)) * 0.4;
}

void main() {
  float d = v_depth;
  if (d < ${WATER_DRY.toFixed(3)}) discard;
  vec2 p = v_local / u_scale;
  float t = u_time;

  // Muted slate water: pale sage-teal in the shallows, slate blue in deep water.
  vec3 shallow = vec3(0.55, 0.68, 0.68);
  vec3 mid = vec3(0.38, 0.53, 0.60);
  vec3 deep = vec3(0.24, 0.36, 0.49);
  vec3 col = mix(shallow, mid, smoothstep(0.03, 0.6, d));
  col = mix(col, deep, smoothstep(0.6, 3.5, d));
  // On a dark basemap the same water would look muddy: lift it a touch.
  col *= mix(1.12, 1.0, u_light);

  // Broad, gentle light and dark patches so large water isn't a flat fill.
  float s = swell(p, t);
  col *= 0.95 + 0.08 * s;

  // Fine ripple: thin, wandering lines where a warped noise field crosses a level,
  // a shade lighter than the water. Strongest in open, deeper water.
  vec2 q = p * 0.55 + vec2(noise(p * 0.3 + t * 0.05), noise(p * 0.3 - t * 0.04)) * 1.2;
  float r = noise(q + vec2(t * 0.12, -t * 0.08));
  float band = abs(fract(r * 2.0) - 0.5);
  float line = 1.0 - smoothstep(0.02, 0.07, band);
  float open = smoothstep(0.08, 0.8, d);
  col = mix(col, col * 1.2 + 0.05, line * mix(0.2, 0.5, open));

  // Fast water: a faint lighter sheen, not white foam.
  float fast = smoothstep(1.0, 3.0, v_speed);
  col = mix(col, col * 1.15 + 0.04, fast * 0.5 * smoothstep(0.4, 0.75, noise(p * 2.2 + t * 0.4)));

  // Shallow water is see-through, deep water nearly opaque, and the waterline
  // fades out over a few centimetres instead of a hard edge.
  float alpha = mix(0.55, 0.9, smoothstep(0.0, 1.5, d));
  // Stronger water: shallows stop being see-through first, then deep water fills in.
  alpha = mix(alpha, mix(0.9, 0.98, smoothstep(0.0, 0.4, d)), u_strength);
  // and the soft waterline tightens, so thin sheets of water show too.
  float feather = mix(0.08, 0.015, u_strength);
  alpha *= smoothstep(${WATER_DRY.toFixed(3)}, ${WATER_DRY.toFixed(3)} + feather, d);
  // A touch deeper in colour, so it holds against bright imagery.
  col = mix(col, col * 0.88, u_strength * 0.6);
  FRAG = vec4(min(col, vec3(1.0)), alpha * u_opacity);
}
`

/** Width of the float textures that hold per-cell and per-vertex values (a power of two). */
export const TEX_W = 2048
/** Most cells around one vertex the shader reads; meshes with more fall back to the CPU. */
export const MAX_VALENCE = 48

/**
 * The same water look with its per-vertex values worked out on the graphics chip
 * (WebGL2), in two parts:
 *
 * - Once per period, BAKE: one point per mesh vertex into an RGBA8 texture. Each
 *   vertex averages the depths (and speeds) of the cells around it, read from float
 *   textures, exactly as fillWaterBytes does on the CPU, rounded to bytes. Cell
 *   values are per original cell (u_d, u_s); u_vstart / u_vlist list each vertex's
 *   cells.
 * - Every frame, the draw shader reads its vertex's bytes (u_vw, and u_vwprev for
 *   the previous period while fading) and lifts wet cells' corners to the floor.
 */
const BAKE_VS = `#version 300 es
precision highp float;
precision highp int;
uniform float u_hasSpeed;
uniform highp sampler2D u_d;
uniform highp sampler2D u_s;
uniform highp sampler2D u_vstart;
uniform highp sampler2D u_vlist;
uniform vec2 u_size;
flat out vec4 v_out;
float fetch(highp sampler2D s, int i) { return texelFetch(s, ivec2(i & ${TEX_W - 1}, i >> ${Math.log2(TEX_W)}), 0).r; }
void main() {
  int v = gl_VertexID;
  int a = int(fetch(u_vstart, v));
  int b = int(fetch(u_vstart, v + 1));
  float sd = 0.0;
  float ss = 0.0;
  for (int i = 0; i < ${MAX_VALENCE}; i++) {
    if (a + i >= b) break;
    int t = int(fetch(u_vlist, a + i));
    float dd = fetch(u_d, t);
    dd = dd > 0.0 ? dd : 0.0;
    sd += dd;
    if (u_hasSpeed > 0.5 && dd > ${WATER_DRY.toFixed(3)}) ss += abs(fetch(u_s, t));
  }
  float c = max(float(b - a), 1.0);
  float bD = floor(sqrt(min(1.0, sd / c / ${DEPTH_RANGE.toFixed(1)})) * 255.0 + 0.5);
  float bS = floor(min(1.0, ss / c / ${SPEED_RANGE.toFixed(1)}) * 255.0 + 0.5);
  v_out = vec4(bD, bS, 0.0, 255.0) / 255.0;
  vec2 px = vec2(float(v & ${TEX_W - 1}), float(v >> ${Math.log2(TEX_W)})) + 0.5;
  gl_Position = vec4(px / u_size * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}
`

const BAKE_FS = `#version 300 es
precision highp float;
flat in vec4 v_out;
out highp vec4 fragColor;
void main() { fragColor = v_out; }
`

const GPU_VS_BODY = `
uniform mat4 u_matrix;
uniform float u_mix;
uniform highp sampler2D u_d;
uniform highp sampler2D u_dprev;
uniform highp sampler2D u_vw;
uniform highp sampler2D u_vwprev;
in vec2 a_pos;
in float a_z;
in vec2 a_local;
in float a_tri;
in float a_vert;
out vec2 v_local;
out float v_depth;
out float v_speed;
ivec2 at(int i) { return ivec2(i & ${TEX_W - 1}, i >> ${Math.log2(TEX_W)}); }
vec2 corner(highp sampler2D vw, highp sampler2D d, int v, int tri) {
  vec2 b = floor(texelFetch(vw, at(v), 0).rg * 255.0 + 0.5);
  float floorB = ${Math.round(Math.sqrt(Math.min(1, (WATER_DRY * 1.6) / DEPTH_RANGE)) * 255).toFixed(1)};
  if (texelFetch(d, at(tri), 0).r > ${WATER_DRY.toFixed(3)} && b.x < floorB) b.x = floorB;
  return b / 255.0;
}
void main() {
  gl_Position = u_matrix * vec4(a_pos, a_z, 1.0);
  v_local = a_local;
  int v = int(a_vert + 0.5);
  int tri = int(a_tri + 0.5);
  vec2 w = corner(u_vw, u_d, v, tri);
  vec2 wp = u_mix < 1.0 ? corner(u_vwprev, u_dprev, v, tri) : w;
  float e = mix(wp.x, w.x, u_mix);
  v_depth = e * e * ${DEPTH_RANGE.toFixed(1)};
  v_speed = mix(wp.y, w.y, u_mix) * ${SPEED_RANGE.toFixed(1)};
}
`

export function waterShadersGpu(): { vs: string; fs: string } {
  return {
    vs: `#version 300 es\nprecision highp float;\nprecision highp int;\n${GPU_VS_BODY}`,
    fs: `#version 300 es\nprecision highp float;\n#define VARY in\n#define FRAG fragColor\nout highp vec4 fragColor;\n${FS_BODY}`,
  }
}

/** The once-per-period pass that works out each vertex's water bytes (WebGL2). */
export function waterBakeShaders(): { vs: string; fs: string } {
  return { vs: BAKE_VS, fs: BAKE_FS }
}

export function waterShaders(webgl2: boolean): { vs: string; fs: string } {
  if (webgl2) {
    return {
      vs: `#version 300 es\nprecision highp float;\n#define ATTR in\n#define VARY out\n${VS_BODY}`,
      fs: `#version 300 es\nprecision highp float;\n#define VARY in\n#define FRAG fragColor\nout highp vec4 fragColor;\n${FS_BODY}`,
    }
  }
  return {
    vs: `precision highp float;\n#define ATTR attribute\n#define VARY varying\n${VS_BODY}`,
    fs: `#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n#define VARY varying\n#define FRAG gl_FragColor\n${FS_BODY}`,
  }
}

/**
 * Per-vertex water values for the non-indexed triangle list (3 entries per triangle):
 * each mesh vertex takes the area-agnostic mean of the triangles around it, dry ones
 * counting as zero depth, so the wet edge tapers to the waterline.
 * Writes 2 bytes per corner (depth, speed) into `out`.
 */
export function fillWaterBytes(
  tris: Uint32Array,
  nVerts: number,
  depth: Float32Array,
  speed: Float32Array | null,
  out: Uint8Array,
  scratch: { sumD: Float32Array; sumS: Float32Array; cnt: Uint16Array; bD?: Uint8Array; bS?: Uint8Array },
) {
  const { sumD, sumS, cnt } = scratch
  sumD.fill(0, 0, nVerts)
  sumS.fill(0, 0, nVerts)
  cnt.fill(0, 0, nVerts)
  const nT = depth.length
  for (let t = 0; t < nT; t++) {
    let d = depth[t]
    if (!(d > 0)) d = 0
    const s = speed && d > WATER_DRY ? Math.abs(speed[t]) : 0
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k]
      sumD[v] += d
      sumS[v] += s
      cnt[v]++
    }
  }
  // Each vertex's bytes once (not once per corner): the slow part is the sqrt and rounding.
  if (!scratch.bD || scratch.bD.length < nVerts) scratch.bD = new Uint8Array(sumD.length)
  if (!scratch.bS || scratch.bS.length < nVerts) scratch.bS = new Uint8Array(sumD.length)
  const bD = scratch.bD
  const bS = scratch.bS
  for (let v = 0; v < nVerts; v++) {
    const c = cnt[v] || 1
    bD[v] = Math.round(Math.sqrt(Math.min(1, sumD[v] / c / DEPTH_RANGE)) * 255)
    bS[v] = Math.round(Math.min(1, sumS[v] / c / SPEED_RANGE) * 255)
  }
  // A wet cell's corners never read fully dry, so a lone wet cell still shows
  // (the byte of a floored depth is the floor's byte or more: both steps only go up).
  const wetFloor = Math.round(Math.sqrt(Math.min(1, (WATER_DRY * 1.6) / DEPTH_RANGE)) * 255)
  for (let t = 0; t < nT; t++) {
    const wet = depth[t] > WATER_DRY
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k]
      const o = (t * 3 + k) * 2
      const b = bD[v]
      out[o] = wet && b < wetFloor ? wetFloor : b
      out[o + 1] = bS[v]
    }
  }
}
