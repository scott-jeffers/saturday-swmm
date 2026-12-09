/**
 * "Water look" for 2D flood depths: instead of a heat map, the wet mesh is drawn as
 * water. Colour shifts from shallow turquoise to deep blue, small animated ripples
 * light it with soft shading and specular glints, white foam gathers where the
 * water runs fast and along the wet/dry edge, and light caustics shimmer in the
 * shallows. Depth and speed are smoothed onto the mesh vertices, so the waterline
 * is a soft contour instead of a ragged row of triangles.
 *
 * Everything is procedural (no textures) and runs in one draw call. Ripples and
 * caustics are sized in screen pixels (u_scale), so they neither alias when zoomed
 * out nor turn into blobs when zoomed in.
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
// Ripple height: three octaves drifting in different directions.
float waves(vec2 p, float t) {
  return noise(p * 0.55 + vec2(t * 0.21, t * 0.13)) * 0.55
       + noise(p * 1.25 - vec2(t * 0.33, -t * 0.27)) * 0.3
       + noise(p * 2.9 + vec2(-t * 0.5, t * 0.41)) * 0.15;
}
// Caustic network: a few folds of a warped sine field, bright where the folds meet.
float caustic(vec2 p, float t) {
  vec2 q = p;
  float c = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    q += vec2(sin(q.y * 1.3 + t * 0.9 + fi * 1.7), cos(q.x * 1.1 - t * 0.7 + fi * 2.3)) * 0.6;
    c += 0.02 / (abs(sin(q.x + fi) * cos(q.y - fi)) + 0.035);
  }
  return clamp(c * 0.33 - 0.18, 0.0, 1.0);
}

void main() {
  float d = v_depth;
  if (d < ${WATER_DRY.toFixed(3)}) discard;
  vec2 p = v_local / u_scale;
  float t = u_time;

  // Surface normal from the ripple height field; open, deeper water is choppier.
  float k = mix(0.35, 1.0, smoothstep(0.05, 1.2, d));
  float e = 0.35;
  float hx = waves(p + vec2(e, 0.0), t) - waves(p - vec2(e, 0.0), t);
  float hy = waves(p + vec2(0.0, e), t) - waves(p - vec2(0.0, e), t);
  vec3 n = normalize(vec3(-hx * k * 1.6, -hy * k * 1.6, 1.0));

  // Shallow turquoise to deep blue.
  vec3 shallow = vec3(0.36, 0.85, 0.82);
  vec3 mid = vec3(0.08, 0.58, 0.76);
  vec3 deep = vec3(0.02, 0.22, 0.48);
  vec3 col = mix(shallow, mid, smoothstep(0.02, 0.5, d));
  col = mix(col, deep, smoothstep(0.5, 3.0, d));
  // On a dark basemap the water reads better a touch brighter.
  col *= mix(1.12, 1.0, u_light);

  // Soft shading and sky reflection from the ripples.
  vec3 sun = normalize(vec3(-0.45, 0.55, 0.7));
  col *= 0.82 + 0.28 * max(dot(n, sun), 0.0);
  col = mix(col, vec3(0.78, 0.9, 0.98), clamp(length(n.xy) * 1.4, 0.0, 0.25));

  // Caustics in the shallows.
  float shallowness = 1.0 - smoothstep(0.08, 0.8, d);
  col += vec3(0.85, 1.0, 0.95) * caustic(p * 0.8, t) * 0.32 * shallowness;

  // Specular glints.
  vec3 h = normalize(sun + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, h), 0.0), 90.0) * 0.9;
  spec += smoothstep(0.93, 1.0, noise(p * 3.7 + vec2(t * 1.3, -t))) * pow(max(dot(n, h), 0.0), 12.0) * 0.6;

  // Foam: where the water runs fast, and in a thin band at the waterline.
  // Streaky, broken foam: two noise octaves thresholded, denser the faster or thinner the water.
  float edge = 1.0 - smoothstep(${WATER_DRY.toFixed(3)}, ${(WATER_DRY + 0.05).toFixed(3)}, d);
  float fast = smoothstep(1.2, 3.0, v_speed);
  float fn = noise(p * 1.9 + vec2(t * 0.7, t * 0.4)) * 0.6 + noise(p * 5.1 - t * 1.1) * 0.4;
  float amount = max(edge * 0.8, fast);
  float foam = smoothstep(0.78 - 0.3 * amount, 0.9 - 0.3 * amount, fn) * amount;
  col = mix(col, vec3(0.95, 0.98, 1.0), foam * 0.75);

  float alpha = mix(0.5, 0.9, smoothstep(0.0, 1.5, d));
  alpha = max(alpha, foam * 0.92);
  // Feather the waterline itself.
  alpha *= smoothstep(${WATER_DRY.toFixed(3)}, ${(WATER_DRY + 0.012).toFixed(3)}, d);
  FRAG = vec4(min(col + spec, vec3(1.0)), alpha * u_opacity);
}
`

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
  scratch: { sumD: Float32Array; sumS: Float32Array; cnt: Uint16Array },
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
  for (let t = 0; t < nT; t++) {
    const wet = depth[t] > WATER_DRY
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k]
      const c = cnt[v] || 1
      // A wet cell's corners never read fully dry, so a lone wet cell still shows.
      let d = sumD[v] / c
      if (wet) d = Math.max(d, WATER_DRY * 1.6)
      const o = (t * 3 + k) * 2
      out[o] = Math.round(Math.sqrt(Math.min(1, d / DEPTH_RANGE)) * 255)
      out[o + 1] = Math.round(Math.min(1, sumS[v] / c / SPEED_RANGE) * 255)
    }
  }
}
