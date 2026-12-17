/**
 * The Report's numbers: summary cards, what happened when (from the engine's
 * status log), per-element tables, and the tables as an Excel workbook.
 */
import type { EpModel } from './inp'
import { clock, type EpanetOut } from './out'
import { systemFlows } from './graphData'

export type ReportEvent = { t: number; text: string }

/** "5:36:44" → hours. */
const hoursOf = (s: string) => {
  const [h, m, sec] = s.split(':').map(Number)
  return h + (m || 0) / 60 + (sec || 0) / 3600
}

/**
 * Readable events from the report's Hydraulic Status block: tanks filling and
 * emptying, pumps and valves changing (and the control that did it), and
 * warnings. "Balanced after n trials" lines are left out.
 */
export function statusEvents(rpt: string, max = 300): ReportEvent[] {
  const byTime = new Map<string, { t: number; parts: string[]; control: string | null }>()
  const order: string[] = []
  for (const raw of rpt.split(/\r?\n/)) {
    const m = /^\s*(\d+:\d{2}:\d{2}):\s+(.*)$/.exec(raw)
    if (!m) continue
    const [, at, msg] = m
    if (/^Balanced after/i.test(msg)) continue
    let e = byTime.get(at)
    if (!e) {
      e = { t: hoursOf(at), parts: [], control: null }
      byTime.set(at, e)
      order.push(at)
    }
    let r: RegExpExecArray | null
    if (/^(Pump|Pipe|Valve|Link)\s+(\S+)\s+changed by timer control/i.test(msg)) e.control = 'a timer'
    else if ((r = /^(Pump|Pipe|Valve|Link)\s+(\S+)\s+changed by rule\s+(\S+)/i.exec(msg))) e.control = `rule ${r[3]}`
    else if ((r = /^(Pump|Pipe|Valve|Link)\s+(\S+)\s+changed by\s+(Tank|Junction|Node)?\s*(\S+)?\s*(\w+)?\s*control/i.exec(msg))) e.control = r[4] ? `${r[3] ?? ''} ${r[4]}`.trim() : 'a control'
    else if ((r = /^(Pump)\s+(\S+)\s+changed from\s+(\w+)\s+to\s+(\w+)/i.exec(msg))) e.parts.push(`${r[2]} ${/open|active/i.test(r[4]) ? 'on' : 'off'}`)
    else if ((r = /^(Pipe|Valve|Link)\s+(\S+)\s+changed from\s+(\w+)\s+to\s+(\w+)/i.exec(msg))) e.parts.push(`${r[1]} ${r[2]} ${r[3].toLowerCase()} → ${r[4].toLowerCase()}`)
    else if ((r = /^Tank\s+(\S+)\s+is\s+(filling|emptying|closed)(?:\s+at\s+([\d.]+))?/i.exec(msg))) e.parts.push(`Tank ${r[1]} ${r[2].toLowerCase()}${r[3] ? ` at ${Number(r[3]).toFixed(1)}` : ''}`)
    else if (/WARNING/i.test(msg)) e.parts.push(msg.replace(/^WARNING:\s*/i, 'Warning: '))
  }
  const out: ReportEvent[] = []
  for (const at of order) {
    const e = byTime.get(at)!
    if (!e.parts.length) continue
    out.push({ t: e.t, text: `${e.parts.join('; ')}${e.control ? ` (${e.control} control)` : ''}` })
    if (out.length >= max) break
  }
  return out
}

/** Times a pump goes from off to on over the run. */
export function pumpStarts(flows: number[]): number {
  let n = 0
  for (let i = 1; i < flows.length; i++) if (Math.abs(flows[i]) > 1e-6 && Math.abs(flows[i - 1]) <= 1e-6) n++
  return n
}

type Extreme = { value: number; id: string; period: number }

export type ReportSummary = {
  lowest: Extreme | null
  highest: Extreme | null
  fastest: Extreme | null
  peakDemand: { value: number; period: number; night: number }
  tanks: { id: string; lo: number; hi: number; min: number; max: number; empty: boolean; full: boolean; start: number; end: number; volumeChange: number | null }[]
  pumps: { id: string; on: number; starts: number; meanFlow: number; kwhPerVolume: number | null; costPerDay: number | null }[]
  valves: { id: string; type: string; active: number; open: number; closed: number }[]
  balance: { supplied: number; used: number; stored: number }
}

/** The headline numbers. Volumes are ft³ for US models (cfs × seconds). */
export function summarizeRun(m: EpModel, out: EpanetOut): ReportSummary {
  const kinds = out.nodeIds.map((id) => m.nodes.get(id)?.kind)
  // Pump suction pressure comes from the supply level, so it is left out of "lowest" (as in the scenario compare table).
  const suction = new Set([...m.links.values()].filter((l) => l.kind === 'pump').map((l) => l.from))
  let lowest: Extreme | null = null
  let highest: Extreme | null = null
  for (let p = 0; p < out.periods; p++) {
    const pr = out.values('node', 'pressure', p)
    for (let i = 0; i < pr.length; i++) {
      if (kinds[i] !== 'junction') continue
      if (!suction.has(out.nodeIds[i]) && (!lowest || pr[i] < lowest.value)) lowest = { value: pr[i], id: out.nodeIds[i], period: p }
      if (!highest || pr[i] > highest.value) highest = { value: pr[i], id: out.nodeIds[i], period: p }
    }
  }
  let fastest: Extreme | null = null
  out.linkIds.forEach((id, i) => {
    if (m.links.get(id)?.kind !== 'pipe') return
    out.series('link', 'velocity', i).forEach((v, p) => {
      if (!fastest || Math.abs(v) > fastest.value) fastest = { value: Math.abs(v), id, period: p }
    })
  })
  const flows = systemFlows(out, m)
  let peak = { value: 0, period: 0, night: Infinity }
  flows.forEach((f, p) => {
    if (f.demand > peak.value) peak = { ...peak, value: f.demand, period: p }
    peak.night = Math.min(peak.night, f.demand)
  })
  if (!Number.isFinite(peak.night)) peak.night = 0
  const dt = out.reportStep || 3600
  // Volumes over the run: each report value held for a report step (the last one counts for nothing).
  const vol = (k: 'demand' | 'reservoirs' | 'tanks') => flows.slice(0, -1).reduce((a, f) => a + f[k] * dt, 0)
  const tol = out.us ? 0.05 : 0.015
  const tanks = out.nodeIds
    .map((id, i) => ({ id, i, n: m.nodes.get(id) }))
    .filter((t) => t.n?.kind === 'tank')
    .map((t) => {
      const elev = Number(t.n!.attrs.Elevation) || 0
      const s = out.series('node', 'head', t.i).map((h) => h - elev)
      const min = Number(t.n!.attrs['Minimum level']) || 0
      const max = Number(t.n!.attrs['Maximum level'])
      const d = Number(t.n!.attrs.Diameter)
      const area = Number.isFinite(d) && d > 0 && !t.n!.attrs['Volume curve'] ? (Math.PI * d * d) / 4 : null
      return {
        id: t.id,
        lo: Math.min(...s),
        hi: Math.max(...s),
        min,
        max,
        empty: s.some((v) => v <= min + tol),
        full: Number.isFinite(max) && s.some((v) => v >= max - tol),
        start: s[0],
        end: s[s.length - 1],
        volumeChange: area != null ? area * (s[s.length - 1] - s[0]) : null,
      }
    })
  const pumps = out.linkIds
    .map((id, i) => ({ id, i }))
    .filter((x) => m.links.get(x.id)?.kind === 'pump')
    .map((x) => {
      const q = out.series('link', 'flow', x.i)
      const on = q.filter((v) => Math.abs(v) > 1e-6)
      const e = out.pumps.find((p) => p.id === x.id)
      return {
        id: x.id,
        on: on.length / Math.max(1, q.length),
        starts: pumpStarts(q),
        meanFlow: on.length ? on.reduce((a, b) => a + b, 0) / on.length : 0,
        kwhPerVolume: e ? e.kwhPerVolume : null,
        costPerDay: e ? e.costPerDay : null,
      }
    })
  const valves = out.linkIds
    .map((id, i) => ({ id, i, l: m.links.get(id) }))
    .filter((x) => x.l?.kind === 'valve')
    .map((x) => {
      const st = out.series('link', 'status', x.i).map(Math.round)
      const n = Math.max(1, st.length)
      return {
        id: x.id,
        type: String(x.l!.attrs.Type ?? ''),
        active: st.filter((s) => s === 4).length / n,
        open: st.filter((s) => s === 3 || s >= 5).length / n,
        closed: st.filter((s) => s <= 2).length / n,
      }
    })
  return { lowest, highest, fastest, peakDemand: peak, tanks, pumps, valves, balance: { supplied: vol('reservoirs'), used: vol('demand'), stored: -vol('tanks') } }
}

/** Lowest or highest few elements of one variable over the run (by each element's own worst). */
export function extremes(
  m: EpModel,
  out: EpanetOut,
  kind: 'node' | 'link',
  v: 'pressure' | 'velocity' | 'headloss',
  want: 'low' | 'high',
  n = 10,
  only?: string,
): { id: string; value: number; period: number }[] {
  const ids = kind === 'node' ? out.nodeIds : out.linkIds
  const rows: { id: string; value: number; period: number }[] = []
  ids.forEach((id, i) => {
    const k = kind === 'node' ? m.nodes.get(id)?.kind : m.links.get(id)?.kind
    if (only && k !== only) return
    let best = want === 'low' ? Infinity : -Infinity
    let at = 0
    out.series(kind, v, i).forEach((x, p) => {
      const y = v === 'pressure' ? x : Math.abs(x)
      if (want === 'low' ? y < best : y > best) [best, at] = [y, p]
    })
    if (Number.isFinite(best)) rows.push({ id, value: best, period: at })
  })
  rows.sort((a, b) => (want === 'low' ? a.value - b.value : b.value - a.value))
  return rows.slice(0, n)
}

export type Table = { name: string; columns: string[]; rows: (string | number)[][] }

const r4 = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(4)) : '')

/** Per-element tables over the whole run, for the Tables tab and Excel. */
export function reportTables(m: EpModel, out: EpanetOut): Table[] {
  const stats = (s: number[]) => {
    let lo = Infinity
    let hi = -Infinity
    let sum = 0
    for (const x of s) {
      lo = Math.min(lo, x)
      hi = Math.max(hi, x)
      sum += x
    }
    return [r4(lo), r4(sum / Math.max(1, s.length)), r4(hi)]
  }
  const pu = out.pressureUnit
  const L = out.us ? 'ft' : 'm'
  const q = out.flowUnit
  const v = out.unit('link', 'velocity')
  const hl = out.unit('link', 'headloss')
  const nodes = (kind: string) => out.nodeIds.map((id, i) => ({ id, i, n: m.nodes.get(id) })).filter((x) => x.n?.kind === kind)
  const links = (kind: string) => out.linkIds.map((id, i) => ({ id, i, l: m.links.get(id) })).filter((x) => x.l?.kind === kind)
  const tables: Table[] = [
    {
      name: 'Junctions',
      columns: ['ID', `Elevation (${L})`, `Demand min (${q})`, `Demand mean (${q})`, `Demand max (${q})`, `Pressure min (${pu})`, `Pressure mean (${pu})`, `Pressure max (${pu})`],
      rows: nodes('junction').map((x) => [x.id, r4(Number(x.n!.attrs.Elevation)), ...stats(out.series('node', 'demand', x.i)), ...stats(out.series('node', 'pressure', x.i))]),
    },
    {
      name: 'Tanks',
      columns: ['ID', `Elevation (${L})`, `Level min (${L})`, `Level mean (${L})`, `Level max (${L})`, `Allowed min (${L})`, `Allowed max (${L})`],
      rows: nodes('tank').map((x) => {
        const e = Number(x.n!.attrs.Elevation) || 0
        return [x.id, r4(e), ...stats(out.series('node', 'head', x.i).map((h) => h - e)), r4(Number(x.n!.attrs['Minimum level'])), r4(Number(x.n!.attrs['Maximum level']))]
      }),
    },
    {
      name: 'Reservoirs',
      columns: ['ID', `Head (${L})`, `Supply min (${q})`, `Supply mean (${q})`, `Supply max (${q})`],
      rows: nodes('reservoir').map((x) => [x.id, r4(out.series('node', 'head', x.i)[0]), ...stats(out.series('node', 'demand', x.i).map((d) => -d))]),
    },
    {
      name: 'Pipes',
      columns: ['ID', 'From', 'To', `Length (${L})`, `Diameter (${out.us ? 'in' : 'mm'})`, 'Roughness', `Flow max either way (${q})`, `Velocity max (${v})`, `Head loss max (${hl})`],
      rows: links('pipe').map((x) => [
        x.id,
        x.l!.from,
        x.l!.to,
        r4(Number(x.l!.attrs.Length)),
        r4(Number(x.l!.attrs.Diameter)),
        r4(Number(x.l!.attrs.Roughness)),
        r4(Math.max(...out.series('link', 'flow', x.i).map(Math.abs))),
        r4(Math.max(...out.series('link', 'velocity', x.i).map(Math.abs))),
        r4(Math.max(...out.series('link', 'headloss', x.i).map(Math.abs))),
      ]),
    },
    {
      name: 'Pumps',
      columns: ['ID', 'From', 'To', 'Time on (%)', 'Starts', `Flow min (${q})`, `Flow mean (${q})`, `Flow max (${q})`],
      rows: links('pump').map((x) => {
        const f = out.series('link', 'flow', x.i)
        return [x.id, x.l!.from, x.l!.to, Math.round((f.filter((y) => Math.abs(y) > 1e-6).length / Math.max(1, f.length)) * 100), pumpStarts(f), ...stats(f)]
      }),
    },
    {
      name: 'Valves',
      columns: ['ID', 'Type', 'Setting', `Flow min (${q})`, `Flow mean (${q})`, `Flow max (${q})`],
      rows: links('valve').map((x) => [x.id, String(x.l!.attrs.Type ?? ''), String(x.l!.attrs.Setting ?? ''), ...stats(out.series('link', 'flow', x.i))]),
    },
  ]
  return tables.filter((t) => t.rows.length)
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** An Excel workbook (SpreadsheetML 2003, opens in Excel and LibreOffice) with one sheet per table. */
export function excelXml(tables: Table[]): string {
  const cell = (v: string | number) =>
    typeof v === 'number' && Number.isFinite(v) ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${xml(String(v))}</Data></Cell>`
  const sheets = tables
    .map(
      (t) =>
        `<Worksheet ss:Name="${xml(t.name.slice(0, 31))}"><Table>` +
        `<Row ss:StyleID="h">${t.columns.map((c) => cell(c)).join('')}</Row>` +
        t.rows.map((r) => `<Row>${r.map(cell).join('')}</Row>`).join('') +
        `</Table></Worksheet>`,
    )
    .join('')
  return (
    `<?xml version="1.0"?>\n<?mso-application progid="Excel.Sheet"?>\n` +
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
    `<Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style></Styles>${sheets}</Workbook>`
  )
}

/** "18:00 h" for a report period. */
export const at = (out: EpanetOut, p: number) => `${clock(out.time(Math.max(0, Math.min(out.periods - 1, p))))} h`
