/**
 * Event statistics for a result series, as in EPA SWMM 5's Statistics report: split the series
 * into events (above a threshold, separated by a dry spell of at least the inter-event time),
 * rank them by a statistic, and give each its exceedance frequency and return period. Also the
 * duration curve (how often each value is exceeded) and a least-squares fit for scatter plots.
 */

export type EventStatistic = 'peak' | 'mean' | 'total' | 'duration' | 'interevent'

export const EVENT_STATISTICS: { id: EventStatistic; label: string }[] = [
  { id: 'peak', label: 'Peak' },
  { id: 'total', label: 'Total (volume or depth)' },
  { id: 'mean', label: 'Mean' },
  { id: 'duration', label: 'Duration' },
  { id: 'interevent', label: 'Time since the last event' },
]

export type StatEvent = {
  /** Start, as seconds from the start of the run. */
  start: number
  /** Hours from the first to the last period above the threshold, plus one step. */
  duration: number
  peak: number
  mean: number
  /** Volume (flow), depth (rain intensity) or value × hours, see totalUnit. */
  total: number
  /** Hours since the previous event ended; null for the first. */
  interevent: number | null
}

export type RankedEvent = StatEvent & { rank: number; value: number; exceedancePct: number; returnPeriodYears: number | null }

/** Events in a series. A period is "wet" when its value is above the threshold; wet periods less
 *  than `minGapHours` apart are one event. */
export function findEvents(timesSec: number[], values: number[], opts: { threshold: number; minGapHours: number; stepSec: number }): StatEvent[] {
  const { threshold, minGapHours } = opts
  const step = opts.stepSec > 0 ? opts.stepSec : timesSec.length > 1 ? timesSec[1] - timesSec[0] : 1
  const out: StatEvent[] = []
  let cur: { start: number; last: number; peak: number; sum: number; n: number } | null = null
  let prevEnd: number | null = null
  const close = () => {
    if (!cur) return
    const duration = (cur.last - cur.start + step) / 3600
    out.push({ start: cur.start, duration, peak: cur.peak, mean: cur.sum / cur.n, total: cur.sum * step, interevent: prevEnd == null ? null : (cur.start - prevEnd) / 3600 })
    prevEnd = cur.last + step
    cur = null
  }
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    const t = timesSec[i]
    if (!(Number.isFinite(v) && v > threshold)) continue
    if (cur && (t - (cur.last + step)) / 3600 >= minGapHours) close()
    if (!cur) cur = { start: t, last: t, peak: v, sum: 0, n: 0 }
    cur.last = t
    cur.peak = Math.max(cur.peak, v)
    cur.sum += v
    cur.n++
  }
  close()
  return out
}

/** Rank events by a statistic, largest first. Exceedance frequency is Weibull's m/(n+1); the
 *  return period, (years + 1)/m, only when the record is at least a year long. */
export function rankEvents(events: StatEvent[], stat: EventStatistic, recordYears: number): RankedEvent[] {
  const value = (e: StatEvent) => (stat === 'interevent' ? e.interevent ?? NaN : e[stat])
  const sorted = events.filter((e) => Number.isFinite(value(e))).sort((a, b) => value(b) - value(a))
  const n = sorted.length
  return sorted.map((e, i) => ({
    ...e,
    rank: i + 1,
    value: value(e),
    exceedancePct: ((i + 1) / (n + 1)) * 100,
    returnPeriodYears: recordYears >= 1 ? (recordYears + 1) / (i + 1) : null,
  }))
}

/** How often each value is exceeded: [% of time, value], largest first, at most `points` points. */
export function durationCurve(values: number[], points = 200): { pct: number; value: number }[] {
  const v = values.filter(Number.isFinite).sort((a, b) => b - a)
  if (!v.length) return []
  const n = v.length
  const out: { pct: number; value: number }[] = []
  const k = Math.max(1, Math.floor(n / points))
  for (let i = 0; i < n; i += k) out.push({ pct: ((i + 1) / n) * 100, value: v[i] })
  if (out[out.length - 1].pct < 100) out.push({ pct: 100, value: v[n - 1] })
  return out
}

/** Least-squares line y = a + b·x and its R². */
export function linearFit(xs: number[], ys: number[]): { slope: number; intercept: number; r2: number; n: number } | null {
  const pts = xs.map((x, i) => [x, ys[i]] as const).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  const n = pts.length
  if (n < 2) return null
  const mx = pts.reduce((s, [x]) => s + x, 0) / n
  const my = pts.reduce((s, [, y]) => s + y, 0) / n
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (const [x, y] of pts) {
    sxx += (x - mx) ** 2
    sxy += (x - mx) * (y - my)
    syy += (y - my) ** 2
  }
  if (sxx === 0) return null
  const slope = sxy / sxx
  return { slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy), n }
}

/** What an event's total means for a series' unit: a rate × seconds made readable. */
export function totalUnit(unit: string): { unit: string; factor: number } {
  const u = unit.trim().toUpperCase()
  if (/^IN\s*\/\s*HR?$/.test(u)) return { unit: 'in', factor: 1 / 3600 }
  if (/^MM\s*\/\s*HR?$/.test(u)) return { unit: 'mm', factor: 1 / 3600 }
  if (u === 'CFS') return { unit: 'ft³', factor: 1 }
  if (u === 'CMS') return { unit: 'm³', factor: 1 }
  if (u === 'LPS') return { unit: 'm³', factor: 1 / 1000 }
  if (u === 'MLD') return { unit: 'ML', factor: 1 / 86400 }
  if (u === 'GPM') return { unit: 'gal', factor: 1 / 60 }
  if (u === 'MGD') return { unit: 'Mgal', factor: 1 / 86400 }
  return { unit: unit ? `${unit}·h` : 'h', factor: 1 / 3600 }
}
