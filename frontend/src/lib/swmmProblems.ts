/**
 * The Results Problems tab: checks on the run report with limits you can set
 * (presets kept like EPANET's Problems tab), each with a hint on what to look at.
 * Only the report's summary tables are used, so it works for every engine.
 */
import type { RptSummary, RptTable } from '../api/client'
import { formatVolume, sig3, showUnit } from './units'

export type SwmmCheckId = 'flooding' | 'freeboard' | 'capacity' | 'fast' | 'slow' | 'continuity' | 'warnings'

export type SwmmLimits = {
  /** Flag nodes whose water came within this of the rim (ft or m). */
  freeboard: number
  /** Flag pipes over capacity for longer than this (hours). */
  fullHours: number
  /** Peak velocity above this scours (ft/s or m/s). */
  highVelocity: number
  /** Peak velocity below this doesn't clean the pipe (ft/s or m/s). */
  lowVelocity: number
  /** Continuity error above this (%) makes the run suspect. */
  continuity: number
}

export type SwmmPresetId = 'typical' | 'design' | 'existing' | 'custom'

export const SWMM_PRESETS: { id: Exclude<SwmmPresetId, 'custom'>; name: string; us: SwmmLimits; si: SwmmLimits }[] = [
  {
    id: 'typical',
    name: 'Typical',
    us: { freeboard: 1, fullHours: 0.05, highVelocity: 10, lowVelocity: 2, continuity: 1 },
    si: { freeboard: 0.3, fullHours: 0.05, highVelocity: 3, lowVelocity: 0.6, continuity: 1 },
  },
  {
    id: 'design',
    name: 'New design (strict)',
    us: { freeboard: 2, fullHours: 0, highVelocity: 8, lowVelocity: 2.5, continuity: 0.5 },
    si: { freeboard: 0.6, fullHours: 0, highVelocity: 2.5, lowVelocity: 0.75, continuity: 0.5 },
  },
  {
    id: 'existing',
    name: 'Existing system (lenient)',
    us: { freeboard: 0.5, fullHours: 0.25, highVelocity: 15, lowVelocity: 1.5, continuity: 2 },
    si: { freeboard: 0.15, fullHours: 0.25, highVelocity: 4.5, lowVelocity: 0.45, continuity: 2 },
  },
]

export const swmmPresetLimits = (id: SwmmPresetId, us: boolean): SwmmLimits => {
  const p = SWMM_PRESETS.find((x) => x.id === id) ?? SWMM_PRESETS[0]
  return { ...(us ? p.us : p.si) }
}

export type SwmmFinding = {
  check: SwmmCheckId
  kind: 'node' | 'link' | 'none'
  id: string
  /** Sort key, worst first. */
  worst: number
  /** The finding in words: "Floods 12,500 ft³", "14.2 ft/s". */
  value: string
  /** When the worst happened, from the report ("Day 0, 01:12"), or ''. */
  when: string
  detail: string
}

export type SwmmCheck = { id: SwmmCheckId; title: string; hint: string; findings: SwmmFinding[] }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
const hrs = (h: number) => `${h < 1 ? h.toFixed(2) : h.toFixed(1)} h`

function reader(t: RptTable | undefined) {
  const i = (c: string) => (t ? t.columns.indexOf(c) : -1)
  return {
    rows: t?.rows ?? [],
    get: (r: (string | number | null)[], c: string) => (i(c) >= 0 ? num(r[i(c)]) : NaN),
    text: (r: (string | number | null)[], c: string) => (i(c) >= 0 ? String(r[i(c)] ?? '') : ''),
    unit: (c: string) => (i(c) >= 0 ? (t!.units?.[i(c)] ?? '') : ''),
  }
}

/** "Day 1, 01:12" (first day is Day 1) from the report's Days and Time of Max columns. */
function whenOf(days: number, time: string): string {
  if (!time) return ''
  return Number.isFinite(days) ? `Day ${days + 1}, ${time}` : time
}

/** True when the report is in US units (ft, cfs). */
export function reportIsUs(s: RptSummary): boolean {
  const t = (s.tables ?? []).find((x) => x.title === 'Link Flow Summary' || x.title === 'Node Depth Summary')
  if (!t) return true
  return !t.units?.some((u) => u === 'm' || u === 'm/sec' || u === 'CMS' || u === 'LPS' || u === 'MLD')
}

export function swmmChecks(s: RptSummary, lim: SwmmLimits, pressurized: Set<string> = new Set()): SwmmCheck[] {
  const tables = s.tables ?? []
  const by = (title: string) => reader(tables.find((t) => t.title === title))
  const flood = by('Node Flooding Summary')
  const sur = by('Node Surcharge Summary')
  const csur = by('Conduit Surcharge Summary')
  const flow = by('Link Flow Summary')
  const lenU = showUnit(sur.unit('Min Depth Below Rim')) || 'ft'
  const velU = showUnit(flow.unit('Maximum Velocity')) || 'ft/s'

  const flooded = new Set<string>()
  const floodF: SwmmFinding[] = flood.rows.map((r) => {
    const id = String(r[0])
    flooded.add(id)
    const vol = flood.get(r, 'Total Flood Volume')
    const rate = flood.get(r, 'Max Rate')
    return {
      check: 'flooding',
      kind: 'node',
      id,
      worst: (Number.isFinite(vol) ? vol : 0) * 1e6 + (flood.get(r, 'Hours Flooded') || 0),
      value: `Floods ${formatVolume(vol, flood.unit('Total Flood Volume'), { nonZero: true })}`,
      when: whenOf(flood.get(r, 'Days'), flood.text(r, 'Time of Max')),
      detail: [`for ${hrs(flood.get(r, 'Hours Flooded') || 0)}`, rate > 0 ? `peak ${sig3(rate)} ${showUnit(flood.unit('Max Rate'))}` : ''].filter(Boolean).join(' · '),
    }
  })

  const freeF: SwmmFinding[] = []
  for (const r of sur.rows) {
    const id = String(r[0])
    const below = sur.get(r, 'Min Depth Below Rim')
    if (flooded.has(id) || !Number.isFinite(below) || below >= lim.freeboard) continue
    freeF.push({ check: 'freeboard', kind: 'node', id, worst: -below, value: `${sig3(below)} ${lenU} below the rim`, when: '', detail: `surcharged ${hrs(sur.get(r, 'Hours Surcharged') || 0)}` })
  }

  const capF: SwmmFinding[] = []
  for (const r of csur.rows) {
    const id = String(r[0])
    if (pressurized.has(id)) continue
    const limited = csur.get(r, 'Hours Capacity Limited') || 0
    if (limited <= lim.fullHours || limited <= 0) continue
    const both = csur.get(r, 'Hours Full Both Ends') || 0
    capF.push({ check: 'capacity', kind: 'link', id, worst: limited, value: `Over capacity ${hrs(limited)}`, when: '', detail: both > 0 ? `both ends full ${hrs(both)}` : '' })
  }

  const fastF: SwmmFinding[] = []
  const slowF: SwmmFinding[] = []
  for (const r of flow.rows) {
    if (flow.text(r, 'Type').toUpperCase() !== 'CONDUIT') continue
    const id = String(r[0])
    const v = flow.get(r, 'Maximum Velocity')
    const q = flow.get(r, 'Maximum Flow')
    if (!Number.isFinite(v)) continue
    const when = whenOf(flow.get(r, 'Days'), flow.text(r, 'Time of Max'))
    if (v > lim.highVelocity) fastF.push({ check: 'fast', kind: 'link', id, worst: v, value: `${sig3(v)} ${velU}`, when, detail: '' })
    else if (v < lim.lowVelocity && q > 0) slowF.push({ check: 'slow', kind: 'link', id, worst: -v, value: `${sig3(v)} ${velU} at most`, when, detail: '' })
  }

  const contF: SwmmFinding[] = []
  for (const [label, v] of [
    ['Runoff', s.runoff_continuity_pct],
    ['Flow routing', s.routing_continuity_pct],
  ] as const) {
    if (v != null && Number.isFinite(v) && Math.abs(v) > lim.continuity)
      contF.push({ check: 'continuity', kind: 'none', id: label, worst: Math.abs(v), value: `${v.toFixed(2)} %`, when: '', detail: '' })
  }

  const warnF: SwmmFinding[] = [...(s.errors ?? []), ...(s.warnings ?? [])].map((w, i) => ({ check: 'warnings', kind: 'none', id: String(i + 1), worst: 0, value: w, when: '', detail: '' }))

  const sort = (f: SwmmFinding[]) => f.sort((a, b) => b.worst - a.worst)
  return [
    { id: 'flooding', title: 'Flooding', hint: 'Water leaves the network here. Look at the pipe just downstream, or add storage upstream.', findings: sort(floodF) },
    { id: 'freeboard', title: `Within ${lim.freeboard} ${lenU} of the rim`, hint: 'These manholes nearly flooded: little margin if the storm is bigger.', findings: sort(freeF) },
    {
      id: 'capacity',
      title: `Pipes over capacity for more than ${hrs(lim.fullHours)}`,
      hint: 'The pipe runs full and its slope can’t pass the flow. Upsize it or cut the inflow upstream.',
      findings: sort(capF),
    },
    { id: 'fast', title: `Faster than ${lim.highVelocity} ${velU}`, hint: 'Fast water scours pipes and outlets. Check the slope and any drop or energy dissipation.', findings: sort(fastF) },
    { id: 'slow', title: `Never faster than ${lim.lowVelocity} ${velU}`, hint: 'Too slow to clean itself: sediment can settle. Often fine in storm pipes that rarely run.', findings: sort(slowF) },
    {
      id: 'continuity',
      title: `Continuity error over ${lim.continuity} %`,
      hint: 'Water is lost or made up by the solver. Try a shorter routing step or check the elements the status report names.',
      findings: contF,
    },
    { id: 'warnings', title: 'Engine warnings and errors', hint: 'What the engine wrote in its status report.', findings: warnF },
  ]
}
