/**
 * What the last run says about one element, for the top of the inspector:
 * a one-line verdict and a handful of numbers, from the report's summary tables.
 */
import type { RptTable } from '../api/client'
import { formatFt3, formatVolume, sig3, showUnit } from './units'

export type Tone = 'ok' | 'warn' | 'bad'
export type Metric = { label: string; value: string; note?: string }
export type Verdict = { text: string; tone: Tone; metrics: Metric[] }

type Table = Pick<RptTable, 'title' | 'columns' | 'units' | 'rows'>

function cell(tables: Table[], title: string, id: string, column: string): { v: number; unit: string } | null {
  const t = tables.find((x) => x.title === title)
  if (!t) return null
  const i = t.columns.indexOf(column)
  const row = t.rows.find((r) => String(r[0]) === id)
  if (i < 0 || !row) return null
  const v = row[i]
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return { v, unit: t.units?.[i] ?? '' }
}

const hrs = (h: number) => `${h < 1 ? h.toFixed(2) : h.toFixed(1)} h`
const num = (c: { v: number; unit: string }) => `${sig3(c.v)} ${showUnit(c.unit)}`.trim()

/**
 * `fullDepth`: the node's max depth from its properties (rim minus invert), to
 * say how full it got. Unknown or 0: left out.
 */
export function elementVerdict(tables: Table[], objectType: 'node' | 'link' | 'subcatchment', id: string, fullDepth?: number): Verdict | null {
  const metrics: Metric[] = []
  const add = (label: string, c: { v: number; unit: string } | null, note?: string) => c && metrics.push({ label, value: num(c), note })

  if (objectType === 'node') {
    const depth = cell(tables, 'Node Depth Summary', id, 'Maximum Depth')
    const hgl = cell(tables, 'Node Depth Summary', id, 'Maximum HGL')
    const inflow = cell(tables, 'Node Inflow Summary', id, 'Max Total Inflow')
    const vol = cell(tables, 'Node Inflow Summary', id, 'Total Inflow Volume')
    const fh = cell(tables, 'Node Flooding Summary', id, 'Hours Flooded')
    const fv = cell(tables, 'Node Flooding Summary', id, 'Total Flood Volume')
    const fr = cell(tables, 'Node Flooding Summary', id, 'Max Rate')
    const sh = cell(tables, 'Node Surcharge Summary', id, 'Hours Surcharged')
    const pct = cell(tables, 'Storage Volume Summary', id, 'Max Pcnt Full')
    const stored = cell(tables, 'Storage Volume Summary', id, 'Maximum Volume')
    const out = cell(tables, 'Storage Volume Summary', id, 'Maximum Outflow')
    if (!depth && !inflow) return null
    const full = depth && fullDepth && fullDepth > 0 ? depth.v / fullDepth : null
    add('Max depth', depth, full != null ? `of ${sig3(fullDepth!)} ${showUnit(depth!.unit)} (${Math.round(full * 100)}%)` : undefined)
    add('Max water level', hgl)
    add('Peak inflow', inflow)
    if (out) add('Peak outflow', out)
    if (stored) metrics.push({ label: 'Max stored', value: volumeText(stored), note: pct ? `${Math.round(pct.v)}% full` : undefined })
    if (vol) metrics.push({ label: 'Inflow volume', value: volumeText(vol) })
    if (fh && fh.v > 0) {
      const parts = [`Floods ${fv ? formatVolume(fv.v, fv.unit, { nonZero: true }) : ''}`.trim(), `for ${hrs(fh.v)}`]
      if (fr && fr.v > 0) parts.push(`peak ${num(fr)}`)
      return { text: parts.join(', '), tone: 'bad', metrics }
    }
    if (sh && sh.v > 0) return { text: `Surcharged for ${hrs(sh.v)}, but stays below the rim`, tone: 'warn', metrics }
    if (pct) return { text: pct.v >= 90 ? `Nearly full: ${Math.round(pct.v)}% at most` : `Stays under ${Math.max(1, Math.ceil(pct.v))}% full`, tone: pct.v >= 90 ? 'warn' : 'ok', metrics }
    if (full != null) return { text: full >= 0.8 ? `Fills to ${Math.round(full * 100)}% of its depth` : `Stays below the rim (${Math.round(full * 100)}% of its depth at most)`, tone: full >= 0.8 ? 'warn' : 'ok', metrics }
    return { text: 'No flooding or surcharge', tone: 'ok', metrics }
  }

  if (objectType === 'link') {
    const q = cell(tables, 'Link Flow Summary', id, 'Maximum Flow')
    const vel = cell(tables, 'Link Flow Summary', id, 'Maximum Velocity')
    const qf = cell(tables, 'Link Flow Summary', id, 'Max/Full Flow')
    const df = cell(tables, 'Link Flow Summary', id, 'Max/Full Depth')
    const both = cell(tables, 'Conduit Surcharge Summary', id, 'Hours Full Both Ends')
    const limited = cell(tables, 'Conduit Surcharge Summary', id, 'Hours Capacity Limited')
    if (!q) return null
    add('Peak flow', q)
    add('Max velocity', vel)
    if (qf) metrics.push({ label: 'Peak / full flow', value: `${Math.round(qf.v * 100)}%` })
    if (df) metrics.push({ label: 'Max depth / full', value: `${Math.round(df.v * 100)}%` })
    const fullHrs = Math.max(both?.v ?? 0, limited?.v ?? 0)
    if (fullHrs > 0) return { text: `Full for ${hrs(fullHrs)}${limited && limited.v > 0 ? ', over capacity' : ''}`, tone: limited && limited.v > 0 ? 'bad' : 'warn', metrics }
    if (qf && qf.v > 1) return { text: `Peak flow is ${Math.round(qf.v * 100)}% of its full flow`, tone: 'warn', metrics }
    if (df) return { text: `Flows at most ${Math.round(df.v * 100)}% full`, tone: df.v >= 0.9 ? 'warn' : 'ok', metrics }
    return { text: 'Carries its peak without running full', tone: 'ok', metrics }
  }

  const runoff = cell(tables, 'Subcatchment Runoff Summary', id, 'Peak Runoff')
  const total = cell(tables, 'Subcatchment Runoff Summary', id, 'Total Runoff')
  const coeff = cell(tables, 'Subcatchment Runoff Summary', id, 'Runoff Coeff')
  if (!runoff) return null
  add('Peak runoff', runoff)
  add('Total runoff', total)
  if (coeff) metrics.push({ label: 'Runoff coefficient', value: coeff.v.toFixed(2) })
  return { text: coeff ? `${Math.round(coeff.v * 100)}% of the rain runs off` : `Peak runoff ${num(runoff)}`, tone: 'ok', metrics }
}

function volumeText(c: { v: number; unit: string }): string {
  return c.unit === '10^6 gal' || c.unit === '10^6 ltr' ? formatVolume(c.v, c.unit) : c.unit === '1000 ft3' ? formatFt3(c.v * 1000) : num(c)
}
