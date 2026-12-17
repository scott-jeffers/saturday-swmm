/**
 * Pump schedule optimisation: when to run each pump over a day so energy
 * costs least under a time-of-use tariff, while tanks stay in range and come
 * back to where they started and every junction keeps its pressure.
 *
 * A schedule is on/off per pump per clock hour, written as clock-time
 * controls (which repeat each day). Cost is worked out from the results:
 * power = specific weight × flow × pump head / efficiency, priced by the
 * tariff hour, so the model's own [ENERGY] settings don't matter.
 *
 * Search: start with every pump on all day, then repeatedly turn off the
 * pump-hour that saves the most while staying feasible (a batch of the most
 * promising pump-hours is run in parallel each round).
 */
import { setOption } from './edit'
import { tokens, type EpModel } from './inp'
import type { EpanetOut } from './out'
import { cfsToModel } from './demands'

export type Schedule = Map<string, boolean[]>
export type Tariff = number[]

/** A typical commercial time-of-use day, $/kWh: off-peak nights, peak afternoons. */
export const DEFAULT_TARIFF: Tariff = Array.from({ length: 24 }, (_, h) => (h >= 13 && h < 19 ? 0.22 : h >= 7 && h < 22 ? 0.12 : 0.07))

/** cfs·ft of water lifted per second, in kW (62.4 lb/ft³ × 1 ft³/s × 1 ft = 62.4 ft·lbf/s). */
const KW_PER_CFS_FT = 62.4 / 737.562

/** minP applies where today's operation already meets it; elsewhere a junction may not fall below its own lowest today (floor). */
export type Limits = { minP: number; tankMargin: number; endBack: number; floor?: Map<string, number> }

/** IDs of pumps that controls or rules switch (their lines are replaced by the schedule). */
export function controlledPumps(text: string, m: EpModel): Set<string> {
  const pumps = new Set([...m.links.values()].filter((l) => l.kind === 'pump').map((l) => l.id))
  const out = new Set<string>()
  let sec = ''
  for (const line of text.split(/\r?\n/)) {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(line)
    if (h) {
      sec = h[1].toUpperCase()
      continue
    }
    if (sec !== 'CONTROLS' && sec !== 'RULES') continue
    const t = tokens(line)
    t.forEach((x, i) => i > 0 && /^(LINK|PUMP)$/i.test(t[i - 1]) && pumps.has(x) && out.add(x))
  }
  return out
}

/** The model running `sched` each day: other controls on those pumps dropped, clock-time controls added. */
export function scheduleText(text: string, m: EpModel, sched: Schedule): string {
  const ids = new Set(sched.keys())
  const names = (t: string[]) => t.some((x, i) => i > 0 && /^(LINK|PUMP)$/i.test(t[i - 1]) && ids.has(x))
  const lines = text.split(/\r?\n/)
  const out: string[] = []
  let sec = ''
  let rule: string[] | null = null
  const flushRule = () => {
    if (rule && !rule.some((l) => names(tokens(l)))) out.push(...rule)
    rule = null
  }
  for (const line of lines) {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(line)
    if (h) {
      flushRule()
      sec = h[1].toUpperCase()
      out.push(line)
      if (sec === 'CONTROLS') out.push(...controlLines(sched))
      continue
    }
    const t = tokens(line)
    if (sec === 'CONTROLS' && names(t)) continue
    if (sec === 'STATUS' && ids.has(t[0])) continue
    if (sec === 'RULES') {
      if (/^RULE$/i.test(t[0] ?? '')) {
        flushRule()
        rule = [line]
        continue
      }
      if (rule) {
        rule.push(line)
        continue
      }
    }
    out.push(line)
  }
  flushRule()
  let s = out.join(text.includes('\r\n') ? '\r\n' : '\n')
  if (!/^\s*\[CONTROLS\]/im.test(s)) s = s.replace(/^\s*\[END\]/im, (e) => `[CONTROLS]\n${controlLines(sched).join('\n')}\n\n${e}`)
  // Hour 0's state from the start.
  const status = [...sched].map(([id, on]) => ` ${id}\t${on[0] ? 'OPEN' : 'CLOSED'}`)
  if (/^\s*\[STATUS\]/im.test(s)) s = s.replace(/^\s*\[STATUS\][^\n]*\n/im, (e) => `${e}${status.join('\n')}\n`)
  else s = s.replace(/^\s*\[END\]/im, (e) => `[STATUS]\n${status.join('\n')}\n\n${e}`)
  void m
  return s
}

function controlLines(sched: Schedule): string[] {
  const res: string[] = []
  for (const [id, on] of sched) for (let h = 0; h < 24; h++) if (on[h] !== on[(h + 23) % 24] || h === 0) res.push(` LINK ${id} ${on[h] ? 'OPEN' : 'CLOSED'} AT CLOCKTIME ${h}:00`)
  return res
}

/** The model cut to one day (results for the first 24 h are all the search needs). */
export function oneDay(text: string): string {
  let t = text
  for (const [k, v] of [
    ['Duration', '24:00'],
    ['Report Start', '0:00'],
  ] as const) {
    const r = setOption(t, 'TIMES', k, v)
    if ('text' in r) t = r.text
  }
  const r = setOption(t, 'OPTIONS', 'Quality', 'NONE')
  return 'text' in r ? r.text : t
}

/** The model's Start ClockTime in seconds after midnight ("12 am", "6:30 PM", "13:00"). */
export function startClock(m: EpModel): number {
  const s = (m.times['START CLOCKTIME'] ?? '12 am').trim().toUpperCase()
  const x = /^(\d+(?:\.\d+)?)(?::(\d+))?(?::(\d+))?\s*(AM|PM)?$/.exec(s)
  if (!x) return 0
  let h = Number(x[1]) % (x[4] ? 12 : 24)
  if (x[4] === 'PM') h += 12
  return Math.round((h + Number(x[2] ?? 0) / 60 + Number(x[3] ?? 0) / 3600) * 3600) % 86400
}

export type DayCheck = { cost: number; kwh: number; ok: boolean; why: string; perPumpHour: Map<string, number[]>; tankEnd: Map<string, { start: number; end: number; low: number }>; lowP: number }

/** Cost and feasibility of a one-day run. */
export function judge(m: EpModel, out: EpanetOut, tariff: Tariff, lim: Limits): DayCheck {
  const units = (m.options.UNITS ?? 'GPM').toUpperCase()
  const us = out.pressureUnit === 'psi' || ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD'].includes(units)
  const step = out.reportStep / 3600
  const eff = new Map(out.pumps.map((p) => [p.id, p.efficiency > 1 ? p.efficiency / 100 : 0.75]))
  const perPumpHour = new Map<string, number[]>()
  let cost = 0
  let kwh = 0
  out.linkIds.forEach((id, i) => {
    if (m.links.get(id)?.kind !== 'pump') return
    const hours = new Array(24).fill(0)
    for (let p = 0; p < out.periods; p++) {
      const t = out.time(p)
      if (t >= 86400) break
      const q = Math.abs(out.values('link', 'flow', p)[i])
      const hd = Math.abs(out.values('link', 'headloss', p)[i])
      const qc = us ? q : q / cfsToModel(1, units)
      const hf = us ? hd : hd * 3.28084
      const kw = (KW_PER_CFS_FT * qc * hf) / (eff.get(id) ?? 0.75)
      const clock = Math.floor(((t + startClock(m)) % 86400) / 3600)
      hours[clock] += kw * step
      kwh += kw * step
      cost += kw * step * tariff[clock]
    }
    perPumpHour.set(id, hours)
  })
  // Tanks: in range with a margin, and back where they started.
  const tankEnd = new Map<string, { start: number; end: number; low: number }>()
  let why = ''
  out.nodeIds.forEach((id, i) => {
    const n = m.nodes.get(id)
    if (n?.kind !== 'tank') return
    const elev = Number(n.attrs.Elevation)
    const lo = Number(n.attrs['Minimum level'])
    const hi = Number(n.attrs['Maximum level'])
    const range = Math.max(hi - lo, 1e-9)
    const lv = out.series('node', 'head', i).map((h) => h - elev)
    const day = lv.filter((_, p) => out.time(p) <= 86400)
    const low = Math.min(...day)
    const start = day[0]
    const end = day[day.length - 1]
    tankEnd.set(id, { start, end, low })
    if (!why && low < lo + lim.tankMargin * range) why = `${id} drops to ${low.toFixed(1)} (bottom ${lo})`
    if (!why && end < start - lim.endBack * range) why = `${id} ends the day ${(start - end).toFixed(1)} lower`
  })
  let lowP = Infinity
  const lows = lowest(m, out)
  for (const [id, p] of lows) {
    lowP = Math.min(lowP, p)
    const need = Math.min(lim.minP, lim.floor?.get(id) ?? Infinity)
    if (!why && p < need - 1e-6) why = `pressure at ${id} falls to ${p.toFixed(1)}`
  }
  return { cost, kwh, ok: !why, why, perPumpHour, tankEnd, lowP }
}

/** Each demand junction's lowest pressure over the first day. */
export function lowest(m: EpModel, out: EpanetOut): Map<string, number> {
  const res = new Map<string, number>()
  for (let p = 0; p < out.periods; p++) {
    if (out.time(p) > 86400) break
    const pr = out.values('node', 'pressure', p)
    const d = out.values('node', 'demand', p)
    out.nodeIds.forEach((id, i) => {
      if (m.nodes.get(id)?.kind === 'junction' && d[i] > 0) res.set(id, Math.min(res.get(id) ?? Infinity, pr[i]))
    })
  }
  return res
}

export type PumpPlan = { schedule: Schedule; before: DayCheck; after: DayCheck; runs: number; startsBefore: Map<string, number>; startsAfter: Map<string, number> }

export function starts(on: boolean[]): number {
  let n = 0
  for (let h = 0; h < 24; h++) if (on[h] && !on[(h + 23) % 24]) n++
  return n === 0 && on.every(Boolean) ? 0 : n
}

/** Starts per pump in a one-day result (from link status). */
export function startsFromRun(m: EpModel, out: EpanetOut): Map<string, number> {
  const res = new Map<string, number>()
  out.linkIds.forEach((id, i) => {
    if (m.links.get(id)?.kind !== 'pump') return
    const on: boolean[] = []
    for (let p = 0; p < out.periods && out.time(p) < 86400; p++) on.push(Math.round(out.values('link', 'status', p)[i]) >= 3)
    let n = 0
    on.forEach((v, k) => v && k > 0 && !on[k - 1] && n++)
    res.set(id, n)
  })
  return res
}

export async function optimisePumps(o: {
  text: string
  model: EpModel
  pumps: string[]
  tariff: Tariff
  limits: Limits
  /** Most starts a pump may make in a day (0 = any). */
  maxStarts: number
  solve: (texts: string[]) => Promise<(EpanetOut | null)[]>
  perRound?: number
  progress?: (msg: string) => void
  signal?: AbortSignal
}): Promise<PumpPlan> {
  const { model, tariff } = o
  let limits = o.limits
  const day = oneDay(o.text)
  let runs = 0
  const solve = async (t: string[]) => ((runs += t.length), o.solve(t))
  const [base] = await solve([day])
  if (!base) throw new Error('The model didn’t run.')
  // Junctions already under the goal today may not get worse (0.5 below their own low).
  const floor = new Map([...lowest(model, base)].map(([id, p]) => [id, p - 0.5]))
  limits = { ...limits, floor }
  const before = judge(model, base, tariff, limits)
  const startsBefore = startsFromRun(model, base)
  const sched: Schedule = new Map(o.pumps.map((id) => [id, new Array(24).fill(true)]))
  const [all] = await solve([scheduleText(day, model, sched)])
  if (!all) throw new Error('The model didn’t run with every pump on.')
  let cur = judge(model, all, tariff, limits)
  if (!cur.ok) throw new Error(`Even with every pump on all day it doesn’t hold: ${cur.why}.`)
  const perRound = o.perRound ?? 12
  for (let round = 0; round < 24 * o.pumps.length; round++) {
    if (o.signal?.aborted) break
    o.progress?.(`Round ${round + 1}: $${cur.cost.toFixed(2)} a day`)
    // Most expensive pump-hours first.
    const cands: { id: string; h: number; est: number }[] = []
    for (const [id, on] of sched)
      for (let h = 0; h < 24; h++) {
        if (!on[h]) continue
        const next = [...on]
        next[h] = false
        if (o.maxStarts > 0 && starts(next) > o.maxStarts) continue
        cands.push({ id, h, est: (cur.perPumpHour.get(id)?.[h] ?? 0) * tariff[h] })
      }
    cands.sort((a, b) => b.est - a.est)
    const batch = cands.filter((c) => c.est > 0).slice(0, perRound)
    if (!batch.length) break
    const trials = batch.map((c) => {
      const s: Schedule = new Map([...sched].map(([k, v]) => [k, [...v]]))
      s.get(c.id)![c.h] = false
      return s
    })
    const res = await solve(trials.map((s) => scheduleText(day, model, s)))
    let best = -1
    let bestCheck: DayCheck | null = null
    res.forEach((r, i) => {
      if (!r) return
      const c = judge(model, r, tariff, limits)
      if (c.ok && c.cost < cur.cost - 1e-6 && (!bestCheck || c.cost < bestCheck.cost)) [best, bestCheck] = [i, c]
    })
    if (best < 0) break
    sched.clear()
    trials[best].forEach((v, k) => sched.set(k, v))
    cur = bestCheck!
  }
  // Then shift: run an expensive hour at a cheaper one instead.
  for (let round = 0; round < 48; round++) {
    if (o.signal?.aborted) break
    o.progress?.(`Shifting hours: $${cur.cost.toFixed(2)} a day`)
    const pairs: { id: string; off: number; on: number; est: number }[] = []
    for (const [id, on] of sched) {
      const hrs = cur.perPumpHour.get(id) ?? []
      const kw = Math.max(...hrs, 0)
      for (let a = 0; a < 24; a++)
        for (let b = 0; b < 24; b++) {
          if (!on[a] || on[b] || tariff[b] >= tariff[a]) continue
          const next = [...on]
          next[a] = false
          next[b] = true
          if (o.maxStarts > 0 && starts(next) > o.maxStarts) continue
          pairs.push({ id, off: a, on: b, est: kw * (tariff[a] - tariff[b]) - Math.abs(a - b) * 1e-6 })
        }
    }
    pairs.sort((x, y) => y.est - x.est)
    const batch = pairs.slice(0, perRound)
    if (!batch.length) break
    const trials = batch.map((c) => {
      const s: Schedule = new Map([...sched].map(([k, v]) => [k, [...v]]))
      s.get(c.id)![c.off] = false
      s.get(c.id)![c.on] = true
      return s
    })
    const res = await solve(trials.map((s) => scheduleText(day, model, s)))
    let best = -1
    let bestCheck: DayCheck | null = null
    res.forEach((r, i) => {
      if (!r) return
      const c = judge(model, r, tariff, limits)
      if (c.ok && c.cost < cur.cost - 1e-6 && (!bestCheck || c.cost < bestCheck.cost)) [best, bestCheck] = [i, c]
    })
    if (best < 0) break
    sched.clear()
    trials[best].forEach((v, k) => sched.set(k, v))
    cur = bestCheck!
  }
  const startsAfter = new Map([...sched].map(([id, on]) => [id, starts(on)]))
  return { schedule: sched, before, after: cur, runs, startsBefore, startsAfter }
}
