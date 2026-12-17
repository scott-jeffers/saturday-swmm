/**
 * The Problems tab's checks: pressure, pipes, tanks, pumps, valves, the
 * engine's own warnings and fire flow, each with a short hint on what to look
 * at. Limits come in presets and are kept per model (store key problem-limits:<name>).
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'
import { clock } from './out'
import { fmt } from './colors'

export type CheckId = 'negative' | 'low' | 'high' | 'swing' | 'fast' | 'headloss' | 'tank' | 'pump' | 'valve' | 'warnings' | 'fire'

export type ProblemLimits = { lowPressure: number; highPressure: number; swing: number; highVelocity: number; headloss: number }

export type PresetId = 'typical' | 'design' | 'existing' | 'custom'

export const PRESETS: { id: Exclude<PresetId, 'custom'>; name: string; us: ProblemLimits; si: ProblemLimits }[] = [
  {
    id: 'typical',
    name: 'Typical service',
    us: { lowPressure: 35, highPressure: 100, swing: 20, highVelocity: 5, headloss: 10 },
    si: { lowPressure: 25, highPressure: 70, swing: 14, highVelocity: 1.5, headloss: 10 },
  },
  {
    id: 'design',
    name: 'New design (strict)',
    us: { lowPressure: 40, highPressure: 80, swing: 15, highVelocity: 5, headloss: 5 },
    si: { lowPressure: 28, highPressure: 56, swing: 10, highVelocity: 1.5, headloss: 5 },
  },
  {
    id: 'existing',
    name: 'Existing system (lenient)',
    us: { lowPressure: 20, highPressure: 125, swing: 30, highVelocity: 8, headloss: 15 },
    si: { lowPressure: 14, highPressure: 88, swing: 21, highVelocity: 2.4, headloss: 15 },
  },
]

export const presetLimits = (id: PresetId, us: boolean): ProblemLimits => {
  const p = PRESETS.find((x) => x.id === id) ?? PRESETS[0]
  return { ...(us ? p.us : p.si) }
}

/** Store keys shared with the Report tab and the scenario compare table. */
export const limitsKey = (name: string) => `problem-limits:${name}`
export const reportItemsKey = (name: string) => `report-problems:${name}`

/** What is kept per model. */
export type SavedLimits = { preset: PresetId; limits: ProblemLimits }

export type Finding = {
  check: CheckId
  kind: 'node' | 'link' | 'none'
  id: string
  /** Worst value over the run (NaN for a warning). */
  worst: number
  unit: string
  /** Report period of the worst value. */
  period: number
  /** Report times out of range. */
  count: number
  /** Extra words: "empties", "overflows", a warning's text, … */
  note?: string
}

export type CheckInfo = {
  id: CheckId
  group: 'Pressure' | 'Pipes' | 'Tanks, pumps and valves' | 'From the engine'
  label: (l: ProblemLimits, pu: string, vu: string, hu: string) => string
  limit?: keyof ProblemLimits
}

/** A limit as typed: 35, 1.5, 0.25. */
const lim = (x: number) => String(Number(x.toPrecision(4)))

export const CHECKS: CheckInfo[] = [
  { id: 'negative', group: 'Pressure', label: () => 'Negative pressure' },
  { id: 'low', group: 'Pressure', label: (l, pu) => `Low pressure, under ${lim(l.lowPressure)} ${pu}`, limit: 'lowPressure' },
  { id: 'high', group: 'Pressure', label: (l, pu) => `High pressure, over ${lim(l.highPressure)} ${pu}`, limit: 'highPressure' },
  { id: 'swing', group: 'Pressure', label: (l, pu) => `Swings more than ${lim(l.swing)} ${pu}`, limit: 'swing' },
  { id: 'fast', group: 'Pipes', label: (l, _p, vu) => `Fast water, over ${lim(l.highVelocity)} ${vu}`, limit: 'highVelocity' },
  { id: 'headloss', group: 'Pipes', label: (l, _p, _v, hu) => `Steep head loss, over ${lim(l.headloss)} ${hu}`, limit: 'headloss' },
  { id: 'tank', group: 'Tanks, pumps and valves', label: () => 'Tank empties or overflows' },
  { id: 'pump', group: 'Tanks, pumps and valves', label: () => 'Pump outside its curve' },
  { id: 'valve', group: 'Tanks, pumps and valves', label: () => 'Valve can’t hold its setting' },
  { id: 'warnings', group: 'From the engine', label: () => 'EPANET warnings' },
  { id: 'fire', group: 'From the engine', label: () => 'Fire flow short (after a fire flow run)' },
]

/** Short names for a check's table heading. */
export const CHECK_TITLE: Record<CheckId, string> = {
  negative: 'Negative pressure',
  low: 'Low pressure',
  high: 'High pressure',
  swing: 'Pressure swings',
  fast: 'Fast water',
  headloss: 'Steep head loss',
  tank: 'Tanks',
  pump: 'Pumps',
  valve: 'Valves',
  warnings: 'EPANET warnings',
  fire: 'Fire flow short',
}

// EPANET's link status codes in the results.
const XHEAD = 0
const OPEN = 3
const XFLOW = 5
const XFCV = 6

/** The WARNING lines of an EPANET report, with the element they name when there is one. */
export function engineWarnings(rpt: string, m?: EpModel): { text: string; kind: 'node' | 'link' | 'none'; id: string; at: string }[] {
  const found: { text: string; kind: 'node' | 'link' | 'none'; id: string; at: string }[] = []
  const seen = new Set<string>()
  for (const raw of rpt.split(/\r?\n/)) {
    const line = raw.trim()
    const w = /^(?:(\d+:\d{2}(?::\d{2})?):\s*)?WARNING:\s*(.*)$/i.exec(line)
    if (!w) continue
    const text = w[2].trim()
    const at = w[1] ?? ''
    const e = /\b(Node|Junction|Tank|Reservoir|Link|Pipe|Pump|Valve)\s+(\S+)/i.exec(text)
    let kind: 'node' | 'link' | 'none' = 'none'
    let id = ''
    if (e) {
      id = e[2].replace(/[.,:;]+$/, '')
      kind = /node|junction|tank|reservoir/i.test(e[1]) ? 'node' : 'link'
      if (m && !(kind === 'node' ? m.nodes.has(id) : m.links.has(id))) [kind, id] = ['none', '']
    }
    const key = `${kind}:${id}:${text.replace(/\d+:\d{2}(:\d{2})?/g, '')}`
    if (seen.has(key)) continue
    seen.add(key)
    found.push({ text, kind, id, at })
  }
  return found
}

type FireLike = { results: Map<string, { available: number; capped: boolean }>; required: number }

/** Every check over every report time. */
export function findAll(m: EpModel, out: EpanetOut, l: ProblemLimits, extra: { rpt?: string; fire?: FireLike | null } = {}): Finding[] {
  const found: Finding[] = []
  const pu = out.pressureUnit
  const vu = out.unit('link', 'velocity')
  const hu = out.unit('link', 'headloss')
  const lu = out.us ? 'ft' : 'm'
  out.nodeIds.forEach((id, i) => {
    const n = m.nodes.get(id)
    if (n?.kind === 'junction') {
      const s = out.series('node', 'pressure', i)
      let [min, minAt, max, maxAt, neg, low, high] = [Infinity, 0, -Infinity, 0, 0, 0, 0]
      s.forEach((v, p) => {
        if (v < min) [min, minAt] = [v, p]
        if (v > max) [max, maxAt] = [v, p]
        if (v < 0) neg++
        else if (v < l.lowPressure) low++
        if (v > l.highPressure) high++
      })
      if (neg) found.push({ check: 'negative', kind: 'node', id, worst: min, unit: pu, period: minAt, count: neg })
      else if (low) found.push({ check: 'low', kind: 'node', id, worst: min, unit: pu, period: minAt, count: low })
      if (high) found.push({ check: 'high', kind: 'node', id, worst: max, unit: pu, period: maxAt, count: high })
      if (s.length > 1 && max - min > l.swing) found.push({ check: 'swing', kind: 'node', id, worst: max - min, unit: pu, period: minAt, count: s.filter((v) => max - v > l.swing).length })
    } else if (n?.kind === 'tank') {
      const elev = Number(n.attrs.Elevation) || 0
      const lo = Number(n.attrs['Minimum level']) || 0
      const hi = Number(n.attrs['Maximum level'])
      const s = out.series('node', 'head', i).map((h) => h - elev)
      const tol = out.us ? 0.05 : 0.015
      let empty = 0
      let full = 0
      let firstEmpty = -1
      let firstFull = -1
      s.forEach((v, p) => {
        if (v <= lo + tol) {
          empty++
          if (firstEmpty < 0) firstEmpty = p
        }
        if (Number.isFinite(hi) && v >= hi - tol) {
          full++
          if (firstFull < 0) firstFull = p
        }
      })
      if (empty) found.push({ check: 'tank', kind: 'node', id, worst: Math.min(...s), unit: lu, period: firstEmpty, count: empty, note: 'empties' })
      if (full) found.push({ check: 'tank', kind: 'node', id, worst: Math.max(...s), unit: lu, period: firstFull, count: full, note: 'fills to the top' })
    }
  })
  out.linkIds.forEach((id, i) => {
    const k = m.links.get(id)
    if (!k) return
    if (k.kind === 'pipe') {
      const length = Number(k.attrs.Length) || 0
      const v = out.series('link', 'velocity', i)
      let [vmax, vat, vn] = [-Infinity, 0, 0]
      v.forEach((x, p) => {
        const a = Math.abs(x)
        if (a > vmax) [vmax, vat] = [a, p]
        if (a > l.highVelocity) vn++
      })
      if (vn) found.push({ check: 'fast', kind: 'link', id, worst: vmax, unit: vu, period: vat, count: vn })
      // Very short pipes give huge unit head losses from rounding; leave them out.
      if (length >= (out.us ? 10 : 3)) {
        const h = out.series('link', 'headloss', i)
        let [hmax, hat, hn] = [-Infinity, 0, 0]
        h.forEach((x, p) => {
          const a = Math.abs(x)
          if (a > hmax) [hmax, hat] = [a, p]
          if (a > l.headloss) hn++
        })
        if (hn) found.push({ check: 'headloss', kind: 'link', id, worst: hmax, unit: hu, period: hat, count: hn })
      }
      return
    }
    const st = out.series('link', 'status', i)
    if (k.kind === 'pump') {
      const head = st.filter((x) => Math.round(x) === XHEAD).length
      const flow = st.filter((x) => Math.round(x) === XFLOW).length
      const q = out.series('link', 'flow', i)
      if (head)
        found.push({ check: 'pump', kind: 'link', id, worst: NaN, unit: '', period: st.findIndex((x) => Math.round(x) === XHEAD), count: head, note: 'can’t make enough head, so it shuts off' })
      if (flow) {
        const p = st.findIndex((x) => Math.round(x) === XFLOW)
        found.push({ check: 'pump', kind: 'link', id, worst: Math.max(...q), unit: out.flowUnit, period: p, count: flow, note: 'runs past the end of its curve' })
      }
      return
    }
    const type = String(k.attrs.Type ?? '').toUpperCase()
    if (type === 'PRV' || type === 'PSV' || type === 'FCV') {
      const q = out.series('link', 'flow', i)
      const bad = st.map((x, p) => (Math.round(x) === XFCV || (Math.round(x) === OPEN && Math.abs(q[p]) > 1e-6) ? p : -1)).filter((p) => p >= 0)
      if (bad.length)
        found.push({
          check: 'valve',
          kind: 'link',
          id,
          worst: NaN,
          unit: '',
          period: bad[0],
          count: bad.length,
          note: type === 'FCV' ? 'can’t pass its set flow' : type === 'PRV' ? 'wide open: the pressure coming in is below its setting' : 'wide open: the pressure coming in is above its setting',
        })
    }
  })
  if (extra.rpt)
    for (const w of engineWarnings(extra.rpt, m)) found.push({ check: 'warnings', kind: w.kind, id: w.id, worst: NaN, unit: '', period: 0, count: 1, note: w.at ? `${w.at} h: ${w.text}` : w.text })
  if (extra.fire)
    for (const [id, r] of extra.fire.results)
      if (!r.capped && r.available < extra.fire.required) found.push({ check: 'fire', kind: 'node', id, worst: r.available, unit: out.flowUnit, period: 0, count: 1 })
  const asc = new Set<CheckId>(['negative', 'low', 'fire'])
  const order = CHECKS.map((c) => c.id)
  return found.sort((a, b) => order.indexOf(a.check) - order.indexOf(b.check) || (asc.has(a.check) ? a.worst - b.worst : b.worst - a.worst) || b.count - a.count)
}

export function countBy(found: Finding[]): Record<CheckId, number> {
  const c = Object.fromEntries(CHECKS.map((x) => [x.id, 0])) as Record<CheckId, number>
  for (const f of found) c[f.check]++
  return c
}

/** Facts about the network that the hints use, worked out once. */
export type HintContext = { pumpIn: Set<string>; pumpOut: Set<string>; nearPump: Set<string>; nearTank: Set<string>; elevHi: number; elevLo: number; lu: string }

export function hintContext(m: EpModel, us: boolean): HintContext {
  const pumpIn = new Set<string>()
  const pumpOut = new Set<string>()
  const tanks = new Set([...m.nodes.values()].filter((n) => n.kind === 'tank').map((n) => n.id))
  for (const l of m.links.values())
    if (l.kind === 'pump') {
      pumpIn.add(l.from)
      pumpOut.add(l.to)
    }
  // Pipes within two links of a pump's outlet, and junctions next to a tank.
  const adj = new Map<string, { link: string; other: string }[]>()
  for (const l of m.links.values()) {
    if (!adj.has(l.from)) adj.set(l.from, [])
    if (!adj.has(l.to)) adj.set(l.to, [])
    adj.get(l.from)!.push({ link: l.id, other: l.to })
    adj.get(l.to)!.push({ link: l.id, other: l.from })
  }
  const nearPump = new Set<string>()
  let ring = [...pumpOut]
  for (let d = 0; d < 2; d++) {
    const next: string[] = []
    for (const n of ring)
      for (const e of adj.get(n) ?? [])
        if (m.links.get(e.link)?.kind === 'pipe' && !nearPump.has(e.link)) {
          nearPump.add(e.link)
          next.push(e.other)
        }
    ring = next
  }
  const nearTank = new Set<string>()
  for (const t of tanks) for (const e of adj.get(t) ?? []) nearTank.add(e.other)
  const el = [...m.nodes.values()]
    .filter((n) => n.kind === 'junction')
    .map((n) => Number(n.attrs.Elevation))
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  const q = (f: number) => (el.length ? el[Math.min(el.length - 1, Math.floor(f * el.length))] : NaN)
  return { pumpIn, pumpOut, nearPump, nearTank, elevHi: q(0.85), elevLo: q(0.15), lu: us ? 'ft' : 'm' }
}

/** One or two sentences on what to look at for a finding. */
export function hint(f: Finding, m: EpModel, out: EpanetOut, c: HintContext): string {
  const when = f.period >= 0 && f.period < out.periods ? clock(out.time(f.period)) : ''
  const node = f.kind === 'node' ? m.nodes.get(f.id) : undefined
  const elev = node ? Number(node.attrs.Elevation) : NaN
  const ground = Number.isFinite(elev) ? ` (elev ${fmt(elev)} ${c.lu})` : ''
  switch (f.check) {
    case 'negative':
      return c.pumpIn.has(f.id)
        ? 'Pump suction pulled below zero. Check the supply level and the suction pipe size.'
        : `Water can’t reach here at ${when} h${ground}. Check closed pipes, an empty tank or a pump that is off; Profile from the source shows where the head runs out.`
    case 'low':
      if (c.pumpIn.has(f.id)) return 'Pump suction. Pressure here comes from the supply level, so check that level and the suction pipe.'
      if (c.pumpOut.has(f.id)) return 'Pump outlet. Low here means the pump is short of head; see its curve in Graphs.'
      if (Number.isFinite(elev) && elev >= c.elevHi) return `High ground${ground}. Lowest at ${when} h; a booster or a higher tank level helps.`
      if (c.nearTank.has(f.id)) return `Next to a tank. Lowest at ${when} h, when the tank is drawn down.`
      return `Lowest at ${when} h. A Profile from the source shows which pipes lose the head.`
    case 'high':
      if (c.pumpOut.has(f.id)) return 'Pump outlet. High pressure here is usually expected; check that it stays below the pipe rating.'
      if (Number.isFinite(elev) && elev <= c.elevLo) return `Low ground${ground}. A pressure reducing valve zone would bring it down.`
      return `Highest at ${when} h, usually at night with little use. A pressure reducing valve zone would bring it down.`
    case 'swing':
      return c.nearTank.has(f.id)
        ? 'Next to a tank, so pressure follows the tank level. A smaller swing needs a tighter tank operating range.'
        : 'Pressure moves with the daily use and pumps switching. A big swing can wear pipes; look at it in Graphs.'
    case 'fast':
    case 'headloss':
      if (c.nearPump.has(f.id)) return 'Pump discharge main. A bigger pipe here saves pumping head; try it in a scenario.'
      return `Busiest at ${when} h. A bigger pipe, or a second path around it, eases it; try it in a scenario.`
    case 'tank':
      return f.note === 'empties'
        ? `Hits its bottom level first at ${when} h. More pumping or more storage keeps it in range.`
        : `Reaches its top level first at ${when} h. Pumps keep filling it; check the controls that stop them.`
    case 'pump':
      return f.note?.startsWith('runs past')
        ? 'The system asks for more flow than the curve covers. Check the curve’s last point or add a pump.'
        : 'The head across it is more than the curve can lift. Check downstream valves and the tank level it pumps to.'
    case 'valve':
      return f.note?.startsWith('can’t') ? 'The network can’t deliver the set flow through it.' : 'It isn’t controlling anything at these times. Check its setting against the pressure upstream.'
    case 'warnings':
      return 'From the EPANET report. Open the engine report for the full line.'
    case 'fire':
      return `Can’t supply the fire flow needed at the residual pressure. Bigger mains or a loop near here help.`
  }
}

/** True when two limit sets are the same. */
export const sameLimits = (a: ProblemLimits, b: ProblemLimits) => (Object.keys(a) as (keyof ProblemLimits)[]).every((k) => a[k] === b[k])
