/**
 * What the run says about one element, for the top of the inspector: a
 * one-line verdict and a few numbers over the whole run, like SWMM's
 * results-first inspector.
 */
import { dayClock } from './out'

/** Three significant figures, thousands kept whole: 30, 4.25, 1,250. */
function fmt(v: number): string {
  if (!Number.isFinite(v)) return '—'
  if (Math.abs(v) < 1e-4) return '0'
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('en-US')
  return String(Number(v.toPrecision(3)))
}

export type Tone = 'ok' | 'warn' | 'bad'
export type Stat = { label: string; value: string; unit: string; note?: string }
export type ElementVerdict = { text: string; tone: Tone; stats: Stat[] }

export type VerdictInput = {
  /** The element's type: junction, tank, reservoir, pipe, pump or a valve kind. */
  elKind: string
  /** Seconds since the start for each report period. */
  times: number[]
  /** One variable's values over the run. */
  series: (v: string) => number[]
  unit: (v: string) => string
  /** Node elevation (tanks: level = head - elevation). */
  elevation?: number
  limits: { low: number; high: number; fast: number }
  /** ft or m, for tank levels and the head across pumps and valves. */
  len: string
}

function extreme(xs: number[], pick: 'min' | 'max', abs = false) {
  let at = -1
  let best = pick === 'min' ? Infinity : -Infinity
  xs.forEach((x0, i) => {
    const x = abs ? Math.abs(x0) : x0
    if (!Number.isFinite(x)) return
    if (pick === 'min' ? x < best : x > best) {
      best = x
      at = i
    }
  })
  return { v: best, at }
}

export function elementVerdict(i: VerdictInput): ElementVerdict | null {
  if (!i.times.length) return null
  const when = (at: number) => (at >= 0 ? dayClock(i.times[at]) : '')
  const valve = !['junction', 'tank', 'reservoir', 'pipe', 'pump'].includes(i.elKind)

  if (i.elKind === 'junction') {
    const p = i.series('pressure')
    const u = i.unit('pressure')
    const lo = extreme(p, 'min')
    const hi = extreme(p, 'max')
    const d = extreme(i.series('demand'), 'max')
    const stats: Stat[] = [
      { label: 'Lowest pressure', value: fmt(lo.v), unit: u, note: when(lo.at) },
      { label: 'Highest pressure', value: fmt(hi.v), unit: u, note: when(hi.at) },
      { label: 'Swing', value: fmt(hi.v - lo.v), unit: u },
    ]
    if (d.v > 1e-6) stats.push({ label: 'Peak demand', value: fmt(d.v), unit: i.unit('demand'), note: when(d.at) })
    if (lo.v < 0) return { text: `Negative pressure (${fmt(lo.v)} ${u}) at ${when(lo.at)}`, tone: 'bad', stats }
    if (lo.v < i.limits.low) return { text: `Drops to ${fmt(lo.v)} ${u} at ${when(lo.at)}, under ${i.limits.low}`, tone: 'warn', stats }
    if (hi.v > i.limits.high) return { text: `Reaches ${fmt(hi.v)} ${u} at ${when(hi.at)}, over ${i.limits.high}`, tone: 'warn', stats }
    return { text: `Pressure stays between ${fmt(lo.v)} and ${fmt(hi.v)} ${u}`, tone: 'ok', stats }
  }

  if (i.elKind === 'tank') {
    const level = i.series('head').map((h) => h - (i.elevation ?? 0))
    const lo = extreme(level, 'min')
    const hi = extreme(level, 'max')
    const stats: Stat[] = [
      { label: 'Lowest level', value: fmt(lo.v), unit: i.len, note: when(lo.at) },
      { label: 'Highest level', value: fmt(hi.v), unit: i.len, note: when(hi.at) },
      { label: 'Start to end', value: fmt(level[level.length - 1] - level[0]), unit: i.len },
    ]
    if (lo.v < 0.5) return { text: `Runs nearly empty at ${when(lo.at)}`, tone: 'bad', stats }
    const drift = level[level.length - 1] - level[0]
    if (Math.abs(drift) > 0.25 * Math.max(hi.v - lo.v, 1e-9) && Math.abs(drift) > 1) return { text: `Ends ${fmt(Math.abs(drift))} ${i.len} ${drift < 0 ? 'lower' : 'higher'} than it starts`, tone: 'warn', stats }
    return { text: `Level moves ${fmt(hi.v - lo.v)} ${i.len} and refills`, tone: 'ok', stats }
  }

  if (i.elKind === 'reservoir') {
    const supply = i.series('demand').map((x) => -x)
    const hi = extreme(supply, 'max')
    const stats: Stat[] = [{ label: 'Peak supply', value: fmt(hi.v), unit: i.unit('demand'), note: when(hi.at) }]
    return { text: hi.v > 0 ? `Supplies up to ${fmt(hi.v)} ${i.unit('demand')}` : 'Supplies no water', tone: 'ok', stats }
  }

  const q = i.series('flow')
  const fu = i.unit('flow')
  const peak = extreme(q, 'max', true)
  const status = i.series('status')
  const closed = status.filter((s) => Math.round(s) <= 2).length

  if (i.elKind === 'pump') {
    const step = i.times.length > 1 ? (i.times[1] - i.times[0]) / 3600 : 0
    const on = q.filter((x) => Math.abs(x) > 1e-6).length
    const head = extreme(i.series('headloss').map((x) => -x), 'max')
    const stats: Stat[] = [
      { label: 'Peak flow', value: fmt(peak.v), unit: fu, note: when(peak.at) },
      { label: 'Runs', value: fmt(on * step), unit: 'h', note: `of ${fmt(i.times.length * step)} h` },
      { label: 'Most head added', value: fmt(head.v), unit: i.len },
    ]
    if (!on) return { text: 'Never runs', tone: 'warn', stats }
    return { text: on === q.length ? 'Runs the whole time' : `Runs ${fmt(on * step)} of ${fmt(q.length * step)} h`, tone: 'ok', stats }
  }

  const vel = i.series('velocity')
  const fast = extreme(vel, 'max', true)
  const stats: Stat[] = [
    { label: 'Peak flow', value: fmt(peak.v), unit: fu, note: when(peak.at) },
    { label: 'Fastest water', value: fmt(fast.v), unit: i.unit('velocity'), note: when(fast.at) },
  ]
  if (valve) {
    const dh = extreme(i.series('headloss'), 'max', true)
    stats.push({ label: 'Most head taken', value: fmt(dh.v), unit: i.len })
  }
  if (closed === q.length) return { text: 'Closed the whole run', tone: 'warn', stats }
  if (fast.v > i.limits.fast) return { text: `Water reaches ${fmt(fast.v)} ${i.unit('velocity')} at ${when(fast.at)}, over ${i.limits.fast}`, tone: 'warn', stats }
  if (peak.v < 1e-6) return { text: 'Carries no flow', tone: 'warn', stats }
  return { text: `Peak flow ${fmt(peak.v)} ${fu} at ${when(peak.at)}`, tone: 'ok', stats }
}
