/**
 * What the map shows over a whole run (Now / Worst / Range), contour bands of
 * node values, and the map's selection helpers (area select, connected elements).
 */
import { isobands } from '@turf/turf'
import type { EpModel } from './inp'
import type { EpanetOut, LinkVar, NodeVar } from './out'
import { runStats } from './stats'
import { RAMP } from './colors'

export type ShowMode = 'now' | 'worst' | 'range'

/** Worst is the low end for pressure, head and chlorine; the high end for everything else. */
export function worstIsLow(out: EpanetOut, kind: 'node' | 'link', v: NodeVar | LinkVar): boolean {
  if (v === 'quality') return out.qualityKind === 'chemical'
  return kind === 'node' && (v === 'pressure' || v === 'head')
}

/** Per-element values for a Show mode (null for 'now': the caller uses the time slider). */
export function showValues(out: EpanetOut, kind: 'node' | 'link', v: NodeVar | LinkVar, mode: ShowMode): Float32Array | null {
  if (mode === 'now') return null
  // Flow and head loss: size either way for Worst; the signed swing for Range (a reversal is a big swing).
  const abs = kind === 'link' && (v === 'flow' || v === 'headloss') && mode === 'worst'
  const s = runStats(out, kind, v, abs)
  if (mode === 'worst') return worstIsLow(out, kind, v) ? s.min : s.max
  const r = new Float32Array(s.max.length)
  for (let i = 0; i < r.length; i++) r[i] = s.max[i] - s.min[i]
  return r
}

/** The words for a Show mode's colouring, e.g. "Lowest pressure over the run". */
export function showLabel(out: EpanetOut, kind: 'node' | 'link', v: NodeVar | LinkVar, mode: ShowMode, label: string): string {
  const l = label.toLowerCase()
  if (mode === 'range') return `${label} swing over the run (highest minus lowest)`
  if (mode === 'worst') return `${worstIsLow(out, kind, v) ? 'Lowest' : 'Highest'} ${l} over the run${kind === 'link' && (v === 'flow' || v === 'headloss') ? ', either way' : ''}`
  return label
}

/** Smallest and largest finite values. */
export function extent(xs: ArrayLike<number>): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i]
    if (!Number.isFinite(x)) continue
    if (x < lo) lo = x
    if (x > hi) hi = x
  }
  return lo <= hi ? [lo, hi] : [0, 0]
}

export type ContourPoint = { x: number; y: number; v: number }

/**
 * Filled contour bands of point values (lon/lat), one band per colour of RAMP over
 * [lo, hi]. Values are spread by inverse-distance weighting on a grid; cells farther
 * than about three node spacings from any node stay empty, so bands hug the network.
 */
export function contourBands(pts: ContourPoint[], lo: number, hi: number, cells = 110): GeoJSON.FeatureCollection {
  const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
  const ps = pts.filter((p) => Number.isFinite(p.v) && Number.isFinite(p.x) && Number.isFinite(p.y))
  if (ps.length < 3 || !(hi > lo)) return empty
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of ps) {
    x0 = Math.min(x0, p.x)
    y0 = Math.min(y0, p.y)
    x1 = Math.max(x1, p.x)
    y1 = Math.max(y1, p.y)
  }
  // Longitude degrees are shorter away from the equator: square cells on the ground.
  const k = Math.cos((((y0 + y1) / 2) * Math.PI) / 180) || 1
  const w = (x1 - x0) * k
  const h = y1 - y0
  const step = Math.max(w, h) / cells || 1e-6
  const reach = Math.max(spacing(ps, k) * 3, step * 2.5)
  const pad = reach / 2
  x0 -= pad / k
  x1 += pad / k
  y0 -= pad
  y1 += pad
  const nx = Math.max(2, Math.ceil(((x1 - x0) * k) / step) + 1)
  const ny = Math.max(2, Math.ceil((y1 - y0) / step) + 1)
  // Bucket the points for neighbour search.
  const bucket = new Map<string, ContourPoint[]>()
  const key = (bx: number, by: number) => `${bx},${by}`
  for (const p of ps) {
    const kk = key(Math.floor(((p.x - x0) * k) / reach), Math.floor((p.y - y0) / reach))
    const list = bucket.get(kk)
    if (list) list.push(p)
    else bucket.set(kk, [p])
  }
  const NONE = lo - (hi - lo) * 10 - 1
  const features: GeoJSON.Feature<GeoJSON.Point, { v: number }>[] = []
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * step
    for (let i = 0; i < nx; i++) {
      const x = x0 + (i * step) / k
      const bx = Math.floor(((x - x0) * k) / reach)
      const by = Math.floor((y - y0) / reach)
      let sw = 0
      let sv = 0
      let exact: number | null = null
      for (let dy = -1; dy <= 1 && exact == null; dy++)
        for (let dx = -1; dx <= 1 && exact == null; dx++)
          for (const p of bucket.get(key(bx + dx, by + dy)) ?? []) {
            const ddx = (p.x - x) * k
            const ddy = p.y - y
            const d2 = ddx * ddx + ddy * ddy
            if (d2 > reach * reach) continue
            if (d2 < 1e-18) {
              exact = p.v
              break
            }
            const wgt = 1 / d2
            sw += wgt
            sv += wgt * p.v
          }
      const v = exact ?? (sw > 0 ? Math.min(hi, Math.max(lo, sv / sw)) : NONE)
      features.push({ type: 'Feature', properties: { v }, geometry: { type: 'Point', coordinates: [x, y] } })
    }
  }
  const n = RAMP.length
  const breaks = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n)
  breaks[0] = lo - (hi - lo) * 1e-6
  breaks[n] = hi + (hi - lo) * 1e-6
  const bands = isobands({ type: 'FeatureCollection', features }, breaks, { zProperty: 'v' })
  bands.features.forEach((f, i) => {
    f.properties = { band: i, color: RAMP[Math.min(n - 1, i)], from: breaks[i], to: breaks[i + 1] }
  })
  bands.features = bands.features.filter((f) => f.geometry && (f.geometry as GeoJSON.MultiPolygon).coordinates.length > 0)
  return bands as GeoJSON.FeatureCollection
}

/** Median distance from a point to its nearest neighbour (a sample, for big networks). */
function spacing(ps: ContourPoint[], k: number): number {
  const sample = ps.length > 400 ? ps.filter((_, i) => i % Math.ceil(ps.length / 400) === 0) : ps
  const ds: number[] = []
  for (const a of sample) {
    let best = Infinity
    for (const b of ps) {
      if (a === b) continue
      const dx = (a.x - b.x) * k
      const dy = a.y - b.y
      const d = dx * dx + dy * dy
      if (d > 0 && d < best) best = d
    }
    if (Number.isFinite(best)) ds.push(Math.sqrt(best))
  }
  ds.sort((a, b) => a - b)
  return ds[Math.floor(ds.length / 2)] ?? 0
}

/** Is a point inside a polygon (screen pixels, any winding)? */
export function inPolygon([x, y]: [number, number], poly: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Selection keys, as the table uses them: "node:J1", "link:P5". */
export const selKey = (kind: 'node' | 'link', id: string) => `${kind}:${id}`
export function splitKey(k: string): { kind: 'node' | 'link'; id: string } {
  const i = k.indexOf(':')
  return { kind: k.slice(0, i) as 'node' | 'link', id: k.slice(i + 1) }
}

/**
 * Everything up- or downstream of a node at one report time, following the flow
 * (closed and near-zero-flow links stop it).
 */
export function traceFlow(m: EpModel, out: EpanetOut, period: number, start: string, dir: 'down' | 'up'): { nodes: Set<string>; links: Set<string> } {
  const flows = out.values('link', 'flow', period)
  const linkIdx = new Map(out.linkIds.map((id, i) => [id, i]))
  const next = new Map<string, { link: string; to: string }[]>()
  for (const l of m.links.values()) {
    const q = flows[linkIdx.get(l.id) ?? -1] ?? 0
    if (Math.abs(q) < 1e-6) continue
    let [a, b] = q > 0 ? [l.from, l.to] : [l.to, l.from]
    if (dir === 'up') [a, b] = [b, a]
    const list = next.get(a)
    if (list) list.push({ link: l.id, to: b })
    else next.set(a, [{ link: l.id, to: b }])
  }
  const nodes = new Set<string>([start])
  const links = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const n = stack.pop()!
    for (const e of next.get(n) ?? []) {
      links.add(e.link)
      if (!nodes.has(e.to)) {
        nodes.add(e.to)
        stack.push(e.to)
      }
    }
  }
  return { nodes, links }
}

/** Pipes with the same diameter as this one. */
export function sameSizePipes(m: EpModel, pipe: string): string[] {
  const d = m.links.get(pipe)?.attrs.Diameter
  if (d == null) return []
  return [...m.links.values()].filter((l) => l.kind === 'pipe' && l.attrs.Diameter === d).map((l) => l.id)
}

/** "12 pipes, 2 junctions": a selection counted by kind. */
export function describeSelection(m: EpModel, keys: Iterable<string>): string {
  const n = new Map<string, number>()
  for (const k of keys) {
    const { kind, id } = splitKey(k)
    const t = kind === 'node' ? m.nodes.get(id)?.kind : m.links.get(id)?.kind
    if (t) n.set(t, (n.get(t) ?? 0) + 1)
  }
  const order = ['pipe', 'junction', 'tank', 'reservoir', 'pump', 'valve']
  const plural: Record<string, string> = { pipe: 'pipes', junction: 'junctions', tank: 'tanks', reservoir: 'reservoirs', pump: 'pumps', valve: 'valves' }
  return order
    .filter((t) => n.get(t))
    .map((t) => `${n.get(t)} ${n.get(t) === 1 ? t : plural[t]}`)
    .join(', ')
}
