/**
 * Every rain gage's rain on one time axis, for the "all gages on one chart" view.
 * After the OpenSWMM GUI's (SWMMVis) rain gage overlay.
 */

import type { RainPoint } from '../components/storm/RainParts'

export type GageRain = { name: string; pts: RainPoint[]; startMs: number }

/** Merge gages into rows keyed by hours since the earliest start; a gage is missing (undefined) where it has no step. */
export function mergeGageRain(gages: GageRain[]): { rows: Record<string, number>[]; names: string[] } {
  const ok = gages.filter((g) => g.pts.length)
  if (!ok.length) return { rows: [], names: [] }
  const t0 = Math.min(...ok.map((g) => g.startMs))
  const byT = new Map<number, Record<string, number>>()
  for (const g of ok) {
    const shift = (g.startMs - t0) / 3_600_000
    for (const p of g.pts) {
      const t = Number((p.timeHr + shift).toFixed(4))
      const row = byT.get(t) ?? { timeHr: t }
      row[g.name] = p.value
      byT.set(t, row)
    }
  }
  const rows = [...byT.values()].sort((a, b) => a.timeHr - b.timeHr)
  return { rows, names: ok.map((g) => g.name) }
}

/** Total depth and peak rate of one gage's rain. */
export function gageTotals(pts: RainPoint[]): { total: number; peak: number } {
  if (!pts.length) return { total: 0, peak: 0 }
  let dt = 0
  for (let i = 1; i < Math.min(pts.length, 50); i++) {
    const d = pts[i].timeHr - pts[i - 1].timeHr
    if (d > 0 && (!dt || d < dt)) dt = d
  }
  const last = pts[pts.length - 1]
  return { total: (last.cumulative ?? 0) + last.value * dt, peak: Math.max(...pts.map((p) => p.value)) }
}
