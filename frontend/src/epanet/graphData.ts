/**
 * Graph data: series over the run (incl. tank level), system demand and supply,
 * pump curves and where each pump ran on them, and window statistics.
 */
import type { EpModel } from './inp'
import type { EpanetOut, LinkVar, NodeVar } from './out'
import { sectionBody } from './edit'

export type SeriesVar = NodeVar | LinkVar | 'level'
export type Series = { kind: 'node' | 'link'; id: string; v: SeriesVar; axis?: 'left' | 'right' }
export type Graph = { id: string; name: string; series: Series[] }

/** One element's values over the run; tank level is head minus elevation. */
export function seriesOf(out: EpanetOut, m: EpModel, s: Series): number[] | null {
  const i = (s.kind === 'node' ? out.nodeIds : out.linkIds).indexOf(s.id)
  if (i < 0) return null
  if (s.v === 'level') {
    const el = Number(m.nodes.get(s.id)?.attrs.Elevation) || 0
    return out.series('node', 'head', i).map((h) => h - el)
  }
  return out.series(s.kind, s.v as NodeVar & LinkVar, i)
}

export function unitOf(out: EpanetOut, s: Series): string {
  return s.v === 'level' ? out.unit('node', 'head') || 'ft' : out.unit(s.kind, s.v as NodeVar & LinkVar)
}

/**
 * Whole-system flows each report time: what junctions use, what reservoirs supply,
 * and what tanks give (positive) or take (negative). EPANET reports a source's
 * demand as negative.
 */
export function systemFlows(out: EpanetOut, m: EpModel): { t: number; demand: number; reservoirs: number; tanks: number }[] {
  const kinds = out.nodeIds.map((id) => m.nodes.get(id)?.kind)
  const rows = []
  for (let p = 0; p < out.periods; p++) {
    const d = out.values('node', 'demand', p)
    let demand = 0
    let res = 0
    let tank = 0
    for (let i = 0; i < d.length; i++) {
      if (kinds[i] === 'junction') demand += d[i]
      else if (kinds[i] === 'reservoir') res -= d[i]
      else if (kinds[i] === 'tank') tank -= d[i]
    }
    rows.push({ t: out.time(p) / 3600, demand, reservoirs: res, tanks: tank })
  }
  return rows
}

/** A curve's points from [CURVES] (x, y in model units). */
export function curvePoints(text: string, id: string): [number, number][] {
  const pts: [number, number][] = []
  for (const line of sectionBody(text, 'CURVES').split('\n')) {
    const t = line.split(';')[0].trim().split(/\s+/)
    if (t.length >= 3 && t[0] === id) pts.push([Number(t[1]), Number(t[2])])
  }
  return pts.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
}

/**
 * The head curve EPANET uses for a pump, as points to draw: one design point
 * becomes h = 4/3·h0 − (h0/3)(q/q0)²; three points from zero flow a power curve;
 * anything else straight lines between the points.
 */
export function pumpCurve(pts: [number, number][], n = 40): [number, number][] {
  if (pts.length === 1) {
    const [q0, h0] = pts[0]
    const qMax = 2 * q0
    return Array.from({ length: n + 1 }, (_, i) => {
      const q = (qMax * i) / n
      return [q, (4 / 3) * h0 - (h0 / 3) * (q / q0) ** 2]
    })
  }
  if (pts.length === 3 && pts[0][0] === 0) {
    const [[, a], [q1, h1], [q2, h2]] = pts
    const c = Math.log((a - h2) / (a - h1)) / Math.log(q2 / q1)
    const b = (a - h1) / q1 ** c
    if (Number.isFinite(c) && Number.isFinite(b) && c > 0) {
      const qMax = (a / b) ** (1 / c)
      return Array.from({ length: n + 1 }, (_, i) => {
        const q = (qMax * i) / n
        return [q, a - b * q ** c]
      })
    }
  }
  return pts
}

/** Where a pump ran: its flow and the head it added, each report time. */
export function pumpPoints(out: EpanetOut, m: EpModel, pump: string): { t: number; q: number; h: number }[] {
  const l = m.links.get(pump)
  const i = out.linkIds.indexOf(pump)
  const a = l ? out.nodeIds.indexOf(l.from) : -1
  const b = l ? out.nodeIds.indexOf(l.to) : -1
  if (i < 0 || a < 0 || b < 0) return []
  const q = out.series('link', 'flow', i)
  const ha = out.series('node', 'head', a)
  const hb = out.series('node', 'head', b)
  return q.map((x, p) => ({ t: out.time(p) / 3600, q: x, h: hb[p] - ha[p] })).filter((x) => x.q > 1e-9)
}

/** Lowest, average and highest of each series between two hours, and the volume of flows (ft³ for cfs). */
export function windowStats(
  t: number[],
  ys: number[],
  t0: number,
  t1: number,
  flow: boolean,
): { min: number; minAt: number; mean: number; max: number; maxAt: number; volume: number | null } | null {
  let lo = Infinity
  let hi = -Infinity
  let loAt = NaN
  let hiAt = NaN
  let sum = 0
  let n = 0
  let vol = 0
  for (let k = 0; k < t.length; k++) {
    if (t[k] < t0 - 1e-9 || t[k] > t1 + 1e-9 || !Number.isFinite(ys[k])) continue
    if (ys[k] < lo) {
      lo = ys[k]
      loAt = t[k]
    }
    if (ys[k] > hi) {
      hi = ys[k]
      hiAt = t[k]
    }
    sum += ys[k]
    n++
    // Trapezoids to the next time inside the window, in seconds.
    if (k + 1 < t.length && t[k + 1] <= t1 + 1e-9 && Number.isFinite(ys[k + 1])) vol += ((ys[k] + ys[k + 1]) / 2) * (t[k + 1] - t[k]) * 3600
  }
  return n ? { min: lo, minAt: loAt, mean: sum / n, max: hi, maxAt: hiAt, volume: flow ? vol : null } : null
}

/** Each pump's running state each report time: open or active, with water through it. */
export function pumpRuns(out: EpanetOut, m: EpModel): { id: string; on: boolean[] }[] {
  return [...m.links.values()]
    .filter((l) => l.kind === 'pump')
    .flatMap((l) => {
      const i = out.linkIds.indexOf(l.id)
      if (i < 0) return []
      const st = out.series('link', 'status', i)
      const q = out.series('link', 'flow', i)
      return [{ id: l.id, on: st.map((s, k) => s > 2 && Math.abs(q[k]) > 1e-6) }]
    })
}

/**
 * The point worth a label on a line inside the time window: the lowest for
 * pressure (where trouble is), the highest for anything else.
 */
export function peakOf(t: number[], ys: number[], t0: number, t1: number, low = false): { t: number; v: number } | null {
  let best: { t: number; v: number } | null = null
  for (let k = 0; k < t.length; k++) {
    if (t[k] < t0 - 1e-9 || t[k] > t1 + 1e-9 || !Number.isFinite(ys[k])) continue
    if (!best || (low ? ys[k] < best.v : ys[k] > best.v)) best = { t: t[k], v: ys[k] }
  }
  return best
}

/** Runs of true as [start, end] hours, for drawing on/off strips. */
export function onSpans(t: number[], on: boolean[]): [number, number][] {
  const spans: [number, number][] = []
  let start: number | null = null
  for (let k = 0; k < t.length; k++) {
    if (on[k] && start == null) start = t[k]
    if (!on[k] && start != null) {
      spans.push([start, t[k]])
      start = null
    }
  }
  if (start != null) spans.push([start, t[t.length - 1]])
  return spans
}
