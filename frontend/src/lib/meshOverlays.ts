/**
 * Line and arrow overlays for 2D results: depth contours traced through the
 * mesh (marching triangles on depths averaged to the corners) and velocity
 * arrows thinned to a grid. After the OpenSWMM GUI's (SWMMVis) 2D contour and
 * vector layers.
 */

import type { Feature, FeatureCollection, LineString, Point } from 'geojson'
import type { CompactMeshWgs } from './meshGeoJson'

/** Round contour steps for a depth range, in display units. */
export function contourLevels(max: number, us: boolean): number[] {
  if (!(max > 0)) return []
  const steps = us ? [0.25, 0.5, 1, 2, 5, 10, 20] : [0.1, 0.25, 0.5, 1, 2, 5, 10]
  const step = steps.find((s) => max / s <= 8) ?? steps[steps.length - 1]
  const out: number[] = []
  for (let v = step; v < max - 1e-9; v += step) out.push(Number(v.toFixed(4)))
  return out
}

/** Each corner's depth: the mean of the cells around it (dry cells count as 0). */
export function vertexValues(mesh: CompactMeshWgs, face: ArrayLike<number>): Float64Array {
  const n = mesh.vertices.length
  const sum = new Float64Array(n)
  const cnt = new Uint16Array(n)
  for (let t = 0; t < mesh.triangles.length; t++) {
    const tri = mesh.triangles[t]
    const v = Number(face[t]) || 0
    for (let k = 0; k < 3; k++) {
      const i = tri[k]
      if (i == null || i < 0 || i >= n) continue
      sum[i] += v
      cnt[i]++
    }
  }
  for (let i = 0; i < n; i++) sum[i] = cnt[i] ? sum[i] / cnt[i] : 0
  return sum
}

/**
 * Contour lines at each level. Segments that meet on a mesh edge are chained into
 * longer lines, so labels can follow them. `scale` turns face values into the
 * levels' units (e.g. 1/0.3048 for metres → feet).
 */
export function meshContours(
  mesh: CompactMeshWgs,
  face: ArrayLike<number>,
  levels: number[],
  scale = 1,
): FeatureCollection<LineString, { level: number }> {
  const features: Feature<LineString, { level: number }>[] = []
  if (!levels.length) return { type: 'FeatureCollection', features }
  const vv = vertexValues(mesh, face)
  if (scale !== 1) for (let i = 0; i < vv.length; i++) vv[i] *= scale
  const V = mesh.vertices
  for (const level of levels) {
    // edge key -> [segment index, end] pairs, segments as [edgeA, edgeB]
    const segs: [string, string][] = []
    const at = new Map<string, number[]>()
    const pt = new Map<string, [number, number]>()
    const cross = (a: number, b: number): string | null => {
      const za = vv[a], zb = vv[b]
      if ((za >= level) === (zb >= level)) return null
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      if (!pt.has(key)) {
        const u = (level - za) / (zb - za)
        const pa = V[a], pb = V[b]
        pt.set(key, [pa[0] + (pb[0] - pa[0]) * u, pa[1] + (pb[1] - pa[1]) * u])
      }
      return key
    }
    for (const tri of mesh.triangles) {
      const [i, j, k] = tri
      if (i == null || j == null || k == null) continue
      const hits = [cross(i, j), cross(j, k), cross(k, i)].filter((h): h is string => h != null)
      if (hits.length !== 2) continue
      const s = segs.length
      segs.push([hits[0], hits[1]])
      for (const h of hits) {
        const l = at.get(h)
        if (l) l.push(s)
        else at.set(h, [s])
      }
    }
    const used = new Uint8Array(segs.length)
    const walk = (start: string, from: number, line: string[]) => {
      let key = start
      let s = from
      for (;;) {
        const next = (at.get(key) ?? []).find((x) => x !== s && !used[x])
        if (next == null) return
        used[next] = 1
        const [a, b] = segs[next]
        key = a === key ? b : a
        line.push(key)
        s = next
      }
    }
    for (let s = 0; s < segs.length; s++) {
      if (used[s]) continue
      used[s] = 1
      const fwd: string[] = [segs[s][1]]
      walk(segs[s][1], s, fwd)
      const back: string[] = [segs[s][0]]
      walk(segs[s][0], s, back)
      const keys = [...back.reverse(), ...fwd]
      const coords = keys.map((k) => pt.get(k)!).filter((c) => Number.isFinite(c[0]))
      if (coords.length >= 2) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: { level } })
    }
  }
  return { type: 'FeatureCollection', features }
}

/**
 * One arrow per grid square (about `bins` across the wet area): the mean velocity
 * of the wet cells in it, at their mean centre. Bearing is degrees clockwise from
 * north; speed is in the units `scale` gives (from m/s).
 */
export function velocityArrows(
  mesh: CompactMeshWgs,
  vx: ArrayLike<number>,
  vy: ArrayLike<number>,
  depth: ArrayLike<number>,
  opts: { bins?: number; dry?: number; scale?: number } = {},
): FeatureCollection<Point, { speed: number; bearing: number }> {
  const bins = opts.bins ?? 70
  const dry = opts.dry ?? 0.01
  const scale = opts.scale ?? 1
  const V = mesh.vertices
  const n = mesh.triangles.length
  const cx = new Float64Array(n)
  const cy = new Float64Array(n)
  const wet = new Uint8Array(n)
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (let t = 0; t < n; t++) {
    if (!((Number(depth[t]) || 0) > dry)) continue
    const [i, j, k] = mesh.triangles[t]
    const a = V[i], b = V[j], c = V[k]
    if (!a || !b || !c) continue
    cx[t] = (a[0] + b[0] + c[0]) / 3
    cy[t] = (a[1] + b[1] + c[1]) / 3
    if (!Number.isFinite(cx[t])) continue
    wet[t] = 1
    if (cx[t] < minx) minx = cx[t]
    if (cx[t] > maxx) maxx = cx[t]
    if (cy[t] < miny) miny = cy[t]
    if (cy[t] > maxy) maxy = cy[t]
  }
  const features: Feature<Point, { speed: number; bearing: number }>[] = []
  if (!(maxx > minx || maxy > miny)) return { type: 'FeatureCollection', features }
  // Square-ish cells on the ground: degrees of longitude shrink with latitude.
  const k = Math.cos((((miny + maxy) / 2) * Math.PI) / 180)
  const size = (Math.max((maxx - minx) * k, maxy - miny) / bins) * 1.000001
  const acc = new Map<number, [number, number, number, number, number]>()
  const cols = Math.ceil(((maxx - minx) * k) / size) + 1
  for (let t = 0; t < n; t++) {
    if (!wet[t]) continue
    const key = Math.floor((cy[t] - miny) / size) * cols + Math.floor(((cx[t] - minx) * k) / size)
    const a = acc.get(key) ?? [0, 0, 0, 0, 0]
    a[0] += cx[t]
    a[1] += cy[t]
    a[2] += Number(vx[t]) || 0
    a[3] += Number(vy[t]) || 0
    a[4]++
    acc.set(key, a)
  }
  for (const [x, y, u, v, c] of acc.values()) {
    const ux = u / c, vy_ = v / c
    const speed = Math.hypot(ux, vy_) * scale
    if (!(speed > 0)) continue
    const bearing = ((Math.atan2(ux, vy_) * 180) / Math.PI + 360) % 360
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [x / c, y / c] }, properties: { speed: Number(speed.toFixed(3)), bearing: Number(bearing.toFixed(1)) } })
  }
  return { type: 'FeatureCollection', features }
}
