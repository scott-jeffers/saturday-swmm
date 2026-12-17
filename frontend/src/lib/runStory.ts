/**
 * Where and when, from the report's summary tables: the worst element behind
 * each Results summary number, and a short "What happened when" list in time
 * order (flooding, outfall and storage peaks, the biggest flow).
 */
import type { RptSummary, RptTable } from '../api/client'
import { sig3, showUnit } from './units'

type Row = (string | number | null)[]
export type StoryEvent = { minutes: number; when: string; text: string; objectType: 'node' | 'link'; id: string; tone: 'bad' | 'warn' | 'info' }
export type Worst = { id: string; objectType: 'node' | 'link'; note: string }

function table(s: RptSummary, title: string) {
  const t: RptTable | undefined = (s.tables ?? []).find((x) => x.title === title)
  const i = (c: string) => (t ? t.columns.indexOf(c) : -1)
  const n = (r: Row, c: string) => {
    const v = i(c) >= 0 ? r[i(c)] : null
    return typeof v === 'number' && Number.isFinite(v) ? v : NaN
  }
  const str = (r: Row, c: string) => (i(c) >= 0 ? String(r[i(c)] ?? '') : '')
  const unit = (c: string) => showUnit(i(c) >= 0 ? t!.units?.[i(c)] : '')
  return { rows: (t?.rows ?? []) as Row[], n, str, unit }
}

/** Minutes since the start from the report's Days + "hh:mm", or NaN. */
export function minutesOf(days: number, hhmm: string): number {
  const m = /^(\d+):(\d\d)$/.exec(hhmm.trim())
  if (!m) return NaN
  return (Number.isFinite(days) ? days : 0) * 1440 + Number(m[1]) * 60 + Number(m[2])
}

/** "Day 1, 12:05" (the first day is Day 1). */
export function dayText(minutes: number): string {
  const d = Math.floor(minutes / 1440)
  const r = minutes - d * 1440
  return `Day ${d + 1}, ${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`
}

const hrs = (h: number) => `${h < 1 ? h.toFixed(2) : h.toFixed(1)} h`

/** The element behind each summary number. */
export function summaryWorst(s: RptSummary): { flooding?: Worst; floodWindow?: string; surchargedNode?: Worst; surchargedConduit?: Worst } {
  const out: ReturnType<typeof summaryWorst> = {}
  const fl = table(s, 'Node Flooding Summary')
  if (fl.rows.length) {
    const worst = [...fl.rows].sort((a, b) => (fl.n(b, 'Total Flood Volume') || 0) - (fl.n(a, 'Total Flood Volume') || 0))[0]
    const t = minutesOf(fl.n(worst, 'Days'), fl.str(worst, 'Time of Max'))
    out.flooding = { id: String(worst[0]), objectType: 'node', note: `most at ${worst[0]}${Number.isFinite(t) ? `, peak ${dayText(t)}` : ''}` }
    const ts = fl.rows.map((r) => minutesOf(fl.n(r, 'Days'), fl.str(r, 'Time of Max'))).filter(Number.isFinite)
    if (ts.length) {
      const a = Math.min(...ts)
      const b = Math.max(...ts)
      const sameDay = Math.floor(a / 1440) === Math.floor(b / 1440)
      out.floodWindow = a === b ? `peaks at ${dayText(a)}` : `peaks between ${dayText(a)} and ${sameDay ? dayText(b).split(', ')[1] : dayText(b)}`
    }
  }
  const ns = table(s, 'Node Surcharge Summary')
  if (ns.rows.length) {
    const w = [...ns.rows].sort((a, b) => (ns.n(b, 'Hours Surcharged') || 0) - (ns.n(a, 'Hours Surcharged') || 0))[0]
    out.surchargedNode = { id: String(w[0]), objectType: 'node', note: `longest ${w[0]}, ${hrs(ns.n(w, 'Hours Surcharged') || 0)}` }
  }
  const cs = table(s, 'Conduit Surcharge Summary')
  if (cs.rows.length) {
    const key = (r: Row) => Math.max(cs.n(r, 'Hours Full Both Ends') || 0, cs.n(r, 'Hours Capacity Limited') || 0)
    const w = [...cs.rows].sort((a, b) => key(b) - key(a))[0]
    if (key(w) > 0) out.surchargedConduit = { id: String(w[0]), objectType: 'link', note: `longest ${w[0]}, ${hrs(key(w))} full` }
  }
  return out
}

/** "What happened when": a handful of moments, in time order. */
export function runStory(s: RptSummary, max = 10): StoryEvent[] {
  const ev: StoryEvent[] = []
  const fl = table(s, 'Node Flooding Summary')
  const byRate = [...fl.rows].sort((a, b) => (fl.n(b, 'Max Rate') || 0) - (fl.n(a, 'Max Rate') || 0))
  const timed = fl.rows.map((r) => ({ r, t: minutesOf(fl.n(r, 'Days'), fl.str(r, 'Time of Max')) })).filter((x) => Number.isFinite(x.t))
  if (timed.length) {
    const first = timed.reduce((a, b) => (b.t < a.t ? b : a))
    ev.push({ minutes: first.t, when: dayText(first.t), text: `First flooding peak, at ${first.r[0]}`, objectType: 'node', id: String(first.r[0]), tone: 'warn' })
  }
  for (const r of byRate.slice(0, 3)) {
    const t = minutesOf(fl.n(r, 'Days'), fl.str(r, 'Time of Max'))
    if (!Number.isFinite(t)) continue
    ev.push({ minutes: t, when: dayText(t), text: `${r[0]} floods fastest: ${sig3(fl.n(r, 'Max Rate'))} ${fl.unit('Max Rate')}`, objectType: 'node', id: String(r[0]), tone: 'bad' })
  }
  const inflow = table(s, 'Node Inflow Summary')
  const outfalls = inflow.rows.filter((r) => inflow.str(r, 'Type').toUpperCase() === 'OUTFALL').sort((a, b) => (inflow.n(b, 'Max Total Inflow') || 0) - (inflow.n(a, 'Max Total Inflow') || 0))
  for (const r of outfalls.slice(0, 3)) {
    const t = minutesOf(inflow.n(r, 'Days'), inflow.str(r, 'Time of Max'))
    if (!Number.isFinite(t) || !(inflow.n(r, 'Max Total Inflow') > 0)) continue
    ev.push({
      minutes: t,
      when: dayText(t),
      text: `Outfall ${r[0]} peaks at ${sig3(inflow.n(r, 'Max Total Inflow'))} ${inflow.unit('Max Total Inflow')}`,
      objectType: 'node',
      id: String(r[0]),
      tone: 'info',
    })
  }
  const st = table(s, 'Storage Volume Summary')
  for (const r of [...st.rows].sort((a, b) => (st.n(b, 'Max Pcnt Full') || 0) - (st.n(a, 'Max Pcnt Full') || 0)).slice(0, 3)) {
    const t = minutesOf(st.n(r, 'Days'), st.str(r, 'Time of Max'))
    const pct = st.n(r, 'Max Pcnt Full')
    if (!Number.isFinite(t) || !(pct > 0)) continue
    ev.push({ minutes: t, when: dayText(t), text: `Storage ${r[0]} is fullest: ${Math.round(pct)}%`, objectType: 'node', id: String(r[0]), tone: pct >= 90 ? 'warn' : 'info' })
  }
  const lf = table(s, 'Link Flow Summary')
  const big = [...lf.rows].sort((a, b) => (lf.n(b, 'Maximum Flow') || 0) - (lf.n(a, 'Maximum Flow') || 0))[0]
  if (big) {
    const t = minutesOf(lf.n(big, 'Days'), lf.str(big, 'Time of Max'))
    if (Number.isFinite(t))
      ev.push({
        minutes: t,
        when: dayText(t),
        text: `Biggest flow in the network: ${big[0]}, ${sig3(lf.n(big, 'Maximum Flow'))} ${lf.unit('Maximum Flow')}`,
        objectType: 'link',
        id: String(big[0]),
        tone: 'info',
      })
  }
  if (timed.length > 1) {
    const last = timed.reduce((a, b) => (b.t > a.t ? b : a))
    ev.push({ minutes: last.t, when: dayText(last.t), text: `Last flooding peak, at ${last.r[0]}`, objectType: 'node', id: String(last.r[0]), tone: 'warn' })
  }
  // One line per element and moment.
  const seen = new Set<string>()
  return ev
    .filter((e) => {
      const k = `${e.id}@${e.minutes}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => a.minutes - b.minutes)
    .slice(0, max)
}
