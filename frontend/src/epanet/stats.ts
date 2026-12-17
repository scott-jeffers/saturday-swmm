/**
 * Statistics of a result over the whole run (lowest, highest, average), per
 * element. Computed once per results file and variable, then kept.
 */
import type { EpanetOut, LinkVar, NodeVar } from './out'

export type RunStat = { min: Float32Array; max: Float32Array; mean: Float32Array }
export type StatMode = 'now' | 'min' | 'max' | 'mean'

const cache = new WeakMap<EpanetOut, Map<string, RunStat>>()

/** Lowest, highest and average of `v` for every node (or link) over every report time. */
export function runStats(out: EpanetOut, kind: 'node' | 'link', v: NodeVar | LinkVar, abs = false): RunStat {
  let m = cache.get(out)
  if (!m) cache.set(out, (m = new Map()))
  const key = `${kind}:${v}:${abs ? 'abs' : ''}`
  const hit = m.get(key)
  if (hit) return hit
  const n = kind === 'node' ? out.nNodes : out.nLinks
  const min = new Float32Array(n).fill(Infinity)
  const max = new Float32Array(n).fill(-Infinity)
  const sum = new Float64Array(n)
  for (let p = 0; p < out.periods; p++) {
    const x = out.values(kind, v, p)
    for (let k = 0; k < n; k++) {
      const y = abs ? Math.abs(x[k]) : x[k]
      if (y < min[k]) min[k] = y
      if (y > max[k]) max[k] = y
      sum[k] += y
    }
  }
  const mean = new Float32Array(n)
  for (let k = 0; k < n; k++) mean[k] = out.periods ? sum[k] / out.periods : NaN
  if (!out.periods) {
    min.fill(NaN)
    max.fill(NaN)
  }
  const r = { min, max, mean }
  m.set(key, r)
  return r
}

/** Values of `v` for every element: at period `p`, or a statistic over the run (of flow's size, either way). */
export function valuesFor(out: EpanetOut, kind: 'node' | 'link', v: NodeVar | LinkVar, mode: StatMode, p: number): Float32Array {
  if (mode === 'now') return out.values(kind, v, p)
  return runStats(out, kind, v, kind === 'link' && v === 'flow')[mode]
}

/** Min, mean and max of a column of numbers, ignoring gaps. */
export function columnSummary(xs: (number | null | undefined)[]): { min: number; mean: number; max: number; n: number } | null {
  let lo = Infinity
  let hi = -Infinity
  let s = 0
  let n = 0
  for (const x of xs) {
    if (typeof x !== 'number' || !Number.isFinite(x)) continue
    if (x < lo) lo = x
    if (x > hi) hi = x
    s += x
    n++
  }
  return n ? { min: lo, mean: s / n, max: hi, n } : null
}
