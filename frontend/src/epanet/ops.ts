/**
 * Operations: how tanks cycle, what pumps run and cost, and how old the water
 * is (or where it came from) at each junction.
 */
import { setOption } from './edit'
import type { EpModel } from './inp'
import type { EpanetOut } from './out'

export type TankStats = {
  id: string
  /** Water level above the tank floor (ft or m) at each report period. */
  levels: number[]
  minLevel: number
  maxLevel: number
  /** Lowest and highest level reached in the run. */
  low: number
  high: number
  /** Share of the usable range (min to max level) cycled in the run, 0 to 1. */
  turnover: number
  /** Report periods at or within 1% of the bottom / top. */
  emptyAt: number
  fullAt: number
  /** Ends more than 10% of its range lower than it started: it doesn't refill each day. */
  drains: boolean
  /** Usable volume in ft³ (or m³), cylinder from the diameter; null with a volume curve. */
  volume: number | null
}

export function tankStats(model: EpModel, out: EpanetOut): TankStats[] {
  const res: TankStats[] = []
  out.nodeIds.forEach((id, i) => {
    const n = model.nodes.get(id)
    if (n?.kind !== 'tank') return
    const elev = Number(n.attrs.Elevation)
    const lo = Number(n.attrs['Minimum level'])
    const hi = Number(n.attrs['Maximum level'])
    const d = Number(n.attrs.Diameter)
    const levels = out.series('node', 'head', i).map((h) => h - elev)
    const range = Math.max(hi - lo, 1e-9)
    const low = Math.min(...levels)
    const high = Math.max(...levels)
    res.push({
      id,
      levels,
      minLevel: lo,
      maxLevel: hi,
      low,
      high,
      turnover: Math.min(1, (high - low) / range),
      emptyAt: levels.findIndex((l) => l <= lo + 0.01 * range),
      fullAt: levels.findIndex((l) => l >= hi - 0.01 * range),
      drains: levels.length > 1 && levels[0] - levels[levels.length - 1] > 0.1 * range,
      volume: n.attrs['Volume curve'] ? null : (Math.PI / 4) * d * d * range,
    })
  })
  return res
}

export type PumpStats = {
  id: string
  /** Hours running in the run, from the link status at each report period. */
  hoursOn: number
  starts: number
  utilization: number
  efficiency: number
  avgKw: number
  peakKw: number
  /** kWh used per day while averaged over the run. */
  kwhPerDay: number
  kwhPerVolume: number
  costPerDay: number
}

export function pumpStats(out: EpanetOut): PumpStats[] {
  const step = out.reportStep / 3600
  return out.pumps.map((p) => {
    const i = out.linkIds.indexOf(p.id)
    const st = i >= 0 ? out.series('link', 'status', i) : []
    // Status codes 0–2 are closed, 3 and up open or active.
    const on = st.map((x) => Math.round(x) >= 3)
    let starts = 0
    on.forEach((v, k) => v && k > 0 && !on[k - 1] && starts++)
    return {
      id: p.id,
      hoursOn: on.filter(Boolean).length * step,
      starts,
      utilization: p.utilization,
      efficiency: p.efficiency,
      avgKw: p.avgKw,
      peakKw: p.peakKw,
      kwhPerDay: (p.avgKw * p.utilization * 24) / 100,
      kwhPerVolume: p.kwhPerVolume,
      costPerDay: p.costPerDay,
    }
  })
}

export type QualityRun = { kind: 'age' } | { kind: 'trace'; source: string }

/** The model set up for a water age or source trace run over `days`. */
export function qualityText(text: string, q: QualityRun, days: number): string {
  const ok = (r: { text: string } | { error: string }) => {
    if ('error' in r) throw new Error(r.error)
    return r.text
  }
  let t = ok(setOption(text, 'OPTIONS', 'Quality', q.kind === 'age' ? 'AGE' : `TRACE ${q.source}`))
  t = ok(setOption(t, 'TIMES', 'Duration', `${Math.round(days * 24)}:00`))
  return t
}

/** Each node's average over the last day of the run (age in hours, trace in %). */
export function lastDayMean(out: EpanetOut): Map<string, number> {
  const per = Math.max(1, Math.round(86400 / out.reportStep))
  const from = Math.max(0, out.periods - per)
  const sum = new Float64Array(out.nNodes)
  for (let p = from; p < out.periods; p++) out.values('node', 'quality', p).forEach((v, i) => (sum[i] += v))
  const n = out.periods - from
  return new Map(out.nodeIds.map((id, i) => [id, sum[i] / n]))
}
