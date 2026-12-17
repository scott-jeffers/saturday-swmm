/**
 * The Report: Summary (cards, supply and demand, what happened when, pressure,
 * pipes, tanks, pumps and valves, problems, scenario compare, model inputs),
 * Tables over the run, and the Engine log. Print or PDF, the .rpt, and the
 * tables as an Excel workbook.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, Printer, Sheet, X } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import type { EpanetOut } from './out'
import { fmt } from './colors'
import { download, toCsv } from './analysis'
import { systemFlows } from './graphData'
import { loadKv } from './store'
import { CHECK_TITLE, CHECKS, countBy, findAll, hint, hintContext, limitsKey, presetLimits, reportItemsKey, type CheckId, type SavedLimits } from './problems'
import { at, excelXml, extremes, reportTables, statusEvents, summarizeRun } from './report'
import type { CompareRow } from './scenarioTree'
import type { Selection } from './EpanetMap'

import type { SurgeReport } from './surge'

const SECTIONS = [
  ['summary', 'Summary'],
  ['supply', 'Supply and demand'],
  ['pressure', 'Pressure'],
  ['pipes', 'Pipes'],
  ['tanks', 'Tanks'],
  ['pumps', 'Pumps and valves'],
  ['problems', 'Problems'],
  ['events', 'What happened when'],
  ['scenarios', 'Scenario compare'],
  ['surge', 'Surge'],
  ['inputs', 'Model inputs'],
] as const

function Card({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border bg-elevated p-3">
      <div className="text-[11.5px] text-muted">{label}</div>
      <div className="mt-0.5 text-[19px] font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-[11.5px] leading-snug text-fg-soft">{sub}</div>}
    </div>
  )
}

function SimpleTable({ head, rows, onRow }: { head: string[]; rows: (string | number)[][]; onRow?: (i: number) => void }) {
  return (
    <table className="w-full border-collapse text-[12.5px]">
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={i} className={cn('border-b border-border px-2 py-1 font-medium text-fg-soft', i ? 'text-right' : 'text-left')}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} onClick={onRow ? () => onRow(i) : undefined} className={cn('border-b border-border', onRow && 'cursor-pointer hover:bg-fg/[0.04]')}>
            {r.map((c, j) => (
              <td key={j} className={cn('px-2 py-1 tabular-nums', j ? 'text-right' : 'text-left')}>
                {typeof c === 'number' ? fmt(c) : c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function ReportView(props: {
  model: EpModel
  text: string
  out: EpanetOut
  rpt: string
  name: string
  seconds: number | null
  scenarios: { names: string[]; rows: CompareRow[] } | null
  /** The last surge run, if any. */
  surge?: SurgeReport | null
  onPick: (s: NonNullable<Selection>, period: number) => void
  onClose: () => void
}) {
  const { model: m, out } = props
  const us = out.us
  const pu = out.pressureUnit
  const L = us ? 'ft' : 'm'
  const q = out.flowUnit
  const vu = out.unit('link', 'velocity')
  const hu = out.unit('link', 'headloss')
  const [tab, setTab] = useState<'summary' | 'tables' | 'log'>('summary')
  const [table, setTable] = useState(0)
  const [filter, setFilter] = useState('')
  const [saved, setSaved] = useState<{ limits: SavedLimits | null; picks: CheckId[] }>({ limits: null, picks: [] })
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    void Promise.all([loadKv<SavedLimits>(limitsKey(props.name)), loadKv<CheckId[]>(reportItemsKey(props.name))]).then(([l, p]) => live && setSaved({ limits: l, picks: p ?? [] }))
    return () => {
      live = false
    }
  }, [props.name])
  const s = useMemo(() => summarizeRun(m, out), [m, out])
  const events = useMemo(() => statusEvents(props.rpt), [props.rpt])
  const flows = useMemo(() => systemFlows(out, m).map((f) => ({ t: Number(f.t.toFixed(3)), demand: f.demand, reservoirs: f.reservoirs, tanks: f.tanks })), [out, m])
  const limits = saved.limits?.limits ?? presetLimits('typical', us)
  const found = useMemo(() => findAll(m, out, limits, { rpt: props.rpt }), [m, out, limits, props.rpt])
  const counts = countBy(found)
  const ctx = useMemo(() => hintContext(m, us), [m, us])
  const tables = useMemo(() => reportTables(m, out), [m, out])
  const warnings = (props.rpt.match(/WARNING/gi) ?? []).length
  const suction = new Set([...m.links.values()].filter((l) => l.kind === 'pump').map((l) => l.from))
  const kindName = (id: string) => (m.nodes.get(id)?.kind ?? m.links.get(id)?.kind ?? '').replace(/^./, (c) => c.toUpperCase())
  const dur = out.periods > 1 ? `${Math.round((out.time(out.periods - 1) - out.time(0)) / 3600)} h extended period` : 'one moment'
  const count = (k: string) => [...m.nodes.values(), ...m.links.values()].filter((e) => e.kind === k).length
  const go = (id: string) => body.current?.querySelector(`#rep-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const pick = (kind: 'node' | 'link', id: string, p: number) => {
    props.onPick({ kind, id }, p)
    props.onClose()
  }
  const balanced = Math.abs(s.balance.supplied - s.balance.used - s.balance.stored) <= 0.05 * Math.max(1, s.balance.used)
  const vol = (x: number) => `${fmt(x)} ${us ? 'ft³' : 'm³'}`
  const h2 = 'm-0 mb-2 mt-6 scroll-mt-3 text-[14px] font-semibold'
  const lowPicks = extremes(m, out, 'node', 'pressure', 'low', 10, 'junction')
  const highPicks = extremes(m, out, 'node', 'pressure', 'high', 10, 'junction')
  const fast = extremes(m, out, 'link', 'velocity', 'high', 10, 'pipe')
  const steep = extremes(m, out, 'link', 'headloss', 'high', 10, 'pipe')
  const base = props.name.replace(/\.inp$/i, '')
  const excel = () => download(`${base}-tables.xls`, excelXml(tables), 'application/vnd.ms-excel')
  const tabBtn = (id: typeof tab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={cn('rounded px-2.5 py-1 text-[12.5px]', tab === id ? 'bg-accent-fill text-white' : 'text-fg-soft hover:text-fg')}
    >
      {label}
    </button>
  )
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 print:static print:block print:bg-transparent print:p-0" onClick={props.onClose}>
      <style>{`@media print { body * { visibility: hidden !important } [data-report-print], [data-report-print] * { visibility: visible !important } [data-report-print] { position: absolute; left: 0; top: 0; width: 100%; height: auto !important; max-height: none !important; overflow: visible !important; box-shadow: none !important; border: 0 !important } [data-report-print] .overflow-auto, [data-report-print] .overflow-y-auto { overflow: visible !important; height: auto !important } [data-no-print] { display: none !important } }`}</style>
      <div
        data-report-print
        data-testid="report"
        className="flex h-full max-h-[900px] w-full max-w-[1180px] flex-col rounded-xl border border-border bg-elevated shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-2" data-no-print>
          <span className="text-[14px] font-semibold">Report</span>
          <span className="inline-flex rounded-md border border-border-strong p-0.5" role="tablist">
            {tabBtn('summary', 'Summary')}
            {tabBtn('tables', 'Tables')}
            {tabBtn('log', 'Engine log')}
          </span>
          <span className="ml-auto flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" /> Print or PDF
            </Button>
            {props.rpt && (
              <Button variant="ghost" size="sm" onClick={() => download(`${base}.rpt`, props.rpt, 'text/plain')}>
                <Download className="h-3.5 w-3.5" /> .rpt
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={excel}>
              <Sheet className="h-3.5 w-3.5" /> Tables as Excel
            </Button>
            <button type="button" className="ml-1 rounded p-1 text-muted hover:text-fg" onClick={props.onClose} aria-label="Close report">
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>
        {tab === 'summary' && (
          <div className="flex min-h-0 flex-1">
            <nav className="w-[180px] shrink-0 border-r border-border p-2" data-no-print aria-label="Report sections">
              {SECTIONS.filter(([id]) => (id !== 'scenarios' || props.scenarios) && (id !== 'surge' || props.surge)).map(([id, label]) => (
                <button key={id} type="button" onClick={() => go(id)} className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] text-fg-soft hover:bg-fg/[0.04] hover:text-fg">
                  {label}
                </button>
              ))}
            </nav>
            <div ref={body} className="min-w-0 flex-1 overflow-y-auto px-6 pb-8 pt-4">
              <h1 id="rep-summary" className="m-0 scroll-mt-3 text-[18px] font-semibold">
                {m.title.split('\n')[0] || props.name}
              </h1>
              <p className="m-0 mt-1 text-[12.5px] text-muted">
                EPANET 2.3 · {dur} · {count('junction')} junctions, {count('pipe')} pipes ·{' '}
                {props.seconds != null ? `ran in ${props.seconds < 1 ? `${Math.round(props.seconds * 1000)} ms` : `${props.seconds.toFixed(1)} s`} · ` : ''}
                {warnings ? `${warnings} engine warning${warnings === 1 ? '' : 's'}` : 'no engine warnings'}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                {s.lowest && (
                  <Card
                    label="Lowest pressure"
                    value={`${fmt(s.lowest.value)} ${pu}`}
                    sub={`${kindName(s.lowest.id)} ${s.lowest.id}${suction.has(s.lowest.id) ? ' (pump suction)' : ''} at ${at(out, s.lowest.period)}`}
                  />
                )}
                {s.highest && <Card label="Highest pressure" value={`${fmt(s.highest.value)} ${pu}`} sub={`${kindName(s.highest.id)} ${s.highest.id} at ${at(out, s.highest.period)}`} />}
                {s.fastest && <Card label="Fastest water" value={`${fmt(s.fastest.value)} ${vu}`} sub={`Pipe ${s.fastest.id} at ${at(out, s.fastest.period)}`} />}
                <Card label="Peak demand" value={`${fmt(s.peakDemand.value)} ${q}`} sub={`at ${at(out, s.peakDemand.period)}, ${fmt(s.peakDemand.night)} ${q} at the lowest`} />
                {s.tanks.slice(0, 2).map((t) => (
                  <Card
                    key={t.id}
                    label={`Tank ${t.id}`}
                    value={`${t.lo.toFixed(1)} to ${t.hi.toFixed(1)} ${L}`}
                    sub={`of ${fmt(t.min)} to ${fmt(t.max)} ${L}. ${t.empty ? 'Empties' : 'Never empty'}, ${t.full ? 'fills to the top' : 'never overflows'}.`}
                  />
                ))}
                {s.pumps.slice(0, 2).map((p) => (
                  <Card
                    key={p.id}
                    label={`Pump ${p.id}`}
                    value={`On ${Math.round(p.on * 100)}% of the time`}
                    sub={`${p.starts} start${p.starts === 1 ? '' : 's'}${p.on ? `, ${fmt(p.meanFlow)} ${q} when on` : ''}`}
                  />
                ))}
                <Card
                  label="Out of range"
                  value={`${counts.low + counts.negative} low · ${counts.high} high`}
                  sub={`junctions, ${saved.limits ? 'your' : 'typical'} ${fmt(limits.lowPressure)} to ${fmt(limits.highPressure)} ${pu} limits`}
                />
                <Card
                  label="Supply and demand"
                  value={balanced ? 'Balanced' : 'Check it'}
                  sub={`${vol(s.balance.supplied)} supplied = ${vol(s.balance.used)} used ${s.balance.stored >= 0 ? '+' : '−'} ${vol(Math.abs(s.balance.stored))} ${s.balance.stored >= 0 ? 'into' : 'out of'} storage`}
                />
              </div>

              <div className="mt-2 grid gap-6 lg:grid-cols-[3fr_2fr]">
                <section>
                  <h2 id="rep-supply" className={h2}>
                    Supply and demand
                  </h2>
                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={flows} margin={{ top: 4, right: 12, bottom: 8, left: 4 }}>
                        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                        <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tick={{ fontSize: 11 }} label={{ value: 'Hours', position: 'insideBottom', offset: -8, fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} width={44} label={{ value: q, angle: -90, position: 'insideLeft', fontSize: 11 }} />
                        <Tooltip formatter={(v) => fmt(Number(v))} labelFormatter={(t) => `${fmt(Number(t))} h`} />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 18 }} />
                        <Line dataKey="demand" name="Total demand" stroke="var(--color-accent)" dot={false} strokeWidth={2} isAnimationActive={false} />
                        <Line dataKey="reservoirs" name="From reservoirs" stroke="#e8590c" strokeDasharray="5 3" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                        <Line dataKey="tanks" name="From tanks (− filling)" stroke="#2f9e44" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </section>
                <section>
                  <h2 id="rep-events" className={h2}>
                    What happened when
                  </h2>
                  {events.length === 0 ? (
                    <p className="m-0 text-[12.5px] text-muted">The engine report has no status changes.</p>
                  ) : (
                    <div className="max-h-[240px] overflow-y-auto">
                      <table className="w-full border-collapse text-[12.5px]">
                        <tbody>
                          {events.map((e, i) => (
                            <tr key={i} className="border-b border-border align-top">
                              <td className="whitespace-nowrap py-1 pr-3 text-muted tabular-nums">{`${Math.floor(e.t)}:${String(Math.round((e.t % 1) * 60)).padStart(2, '0')} h`}</td>
                              <td className="py-1">{e.text}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>

              <h2 id="rep-pressure" className={h2}>
                Pressure
              </h2>
              <div className="grid gap-6 lg:grid-cols-2">
                <SimpleTable
                  head={['Lowest junctions', `Lowest (${pu})`, 'When']}
                  rows={lowPicks.map((r) => [r.id + (suction.has(r.id) ? ' (pump suction)' : ''), r.value, at(out, r.period)])}
                  onRow={(i) => pick('node', lowPicks[i].id, lowPicks[i].period)}
                />
                <SimpleTable
                  head={['Highest junctions', `Highest (${pu})`, 'When']}
                  rows={highPicks.map((r) => [r.id, r.value, at(out, r.period)])}
                  onRow={(i) => pick('node', highPicks[i].id, highPicks[i].period)}
                />
              </div>

              <h2 id="rep-pipes" className={h2}>
                Pipes
              </h2>
              <div className="grid gap-6 lg:grid-cols-2">
                <SimpleTable head={['Fastest pipes', `Velocity (${vu})`, 'When']} rows={fast.map((r) => [r.id, r.value, at(out, r.period)])} onRow={(i) => pick('link', fast[i].id, fast[i].period)} />
                <SimpleTable
                  head={['Steepest head loss', `Head loss (${hu})`, 'When']}
                  rows={steep.map((r) => [r.id, r.value, at(out, r.period)])}
                  onRow={(i) => pick('link', steep[i].id, steep[i].period)}
                />
              </div>

              <h2 id="rep-tanks" className={h2}>
                Tanks
              </h2>
              {s.tanks.length ? (
                <SimpleTable
                  head={['Tank', `Start (${L})`, `End (${L})`, `Lowest (${L})`, `Highest (${L})`, `Allowed (${L})`, `Volume change (${us ? 'ft³' : 'm³'})`]}
                  rows={s.tanks.map((t) => [t.id, t.start, t.end, t.lo, t.hi, `${fmt(t.min)} to ${fmt(t.max)}`, t.volumeChange == null ? '—' : t.volumeChange])}
                />
              ) : (
                <p className="m-0 text-[12.5px] text-muted">No tanks.</p>
              )}

              <h2 id="rep-pumps" className={h2}>
                Pumps and valves
              </h2>
              {s.pumps.length > 0 && (
                <SimpleTable
                  head={['Pump', 'Time on', 'Starts', `Flow when on (${q})`, us ? 'kWh per 1,000 ft³' : 'kWh/m³', 'Cost per day']}
                  rows={s.pumps.map((p) => [p.id, `${Math.round(p.on * 100)}%`, p.starts, p.meanFlow, p.kwhPerVolume ?? '—', p.costPerDay ?? '—'])}
                />
              )}
              {s.valves.length > 0 && (
                <div className="mt-3">
                  <SimpleTable
                    head={['Valve', 'Type', 'Controlling', 'Wide open', 'Closed']}
                    rows={s.valves.map((v) => [v.id, v.type, `${Math.round(v.active * 100)}%`, `${Math.round(v.open * 100)}%`, `${Math.round(v.closed * 100)}%`])}
                  />
                </div>
              )}

              <h2 id="rep-problems" className={h2}>
                Problems
              </h2>
              <p className="m-0 mb-2 text-[12.5px] text-fg-soft">
                {CHECKS.filter((c) => counts[c.id] > 0)
                  .map((c) => `${CHECK_TITLE[c.id]} ${counts[c.id]}`)
                  .join(' · ') || 'Nothing out of range.'}{' '}
                <span className="text-muted">Limits: {saved.limits ? 'as set in Problems' : 'typical service'}. Pick checks for this report with Add to report in the Problems tab.</span>
              </p>
              {saved.picks.map((c) => {
                const rows = found.filter((f) => f.check === c).slice(0, 10)
                return (
                  <div key={c} className="mb-3">
                    <h3 className="m-0 mb-1 text-[13px] font-medium">
                      {CHECK_TITLE[c]} <span className="font-normal text-muted">{counts[c]} found</span>
                    </h3>
                    {rows.length ? (
                      <SimpleTable
                        head={['Element', 'Worst', 'When', 'What to look at']}
                        rows={rows.map((f) => [
                          `${kindName(f.id)} ${f.id}`.trim() || 'Whole run',
                          Number.isFinite(f.worst) ? `${fmt(f.worst)} ${f.unit}` : '',
                          f.check === 'warnings' || f.check === 'fire' ? '' : at(out, f.period),
                          hint(f, m, out, ctx),
                        ])}
                      />
                    ) : (
                      <p className="m-0 text-[12.5px] text-muted">Nothing found.</p>
                    )}
                  </div>
                )
              })}

              {props.scenarios && (
                <>
                  <h2 id="rep-scenarios" className={h2}>
                    Scenario compare
                  </h2>
                  <SimpleTable head={['', ...props.scenarios.names]} rows={props.scenarios.rows.map((r) => [r.label, ...r.values.map((v) => (v == null ? 'not run' : v))])} />
                </>
              )}

              {props.surge && (
                <>
                  <h2 id="rep-surge" className={h2}>
                    Surge
                  </h2>
                  <SimpleTable head={['', '']} rows={props.surge.rows} />
                  {props.surge.fixes && (
                    <div className="mt-2">
                      <SimpleTable head={props.surge.fixes.head} rows={props.surge.fixes.rows} />
                    </div>
                  )}
                </>
              )}

              <h2 id="rep-inputs" className={h2}>
                Model inputs
              </h2>
              <SimpleTable
                head={['', '']}
                rows={[
                  ['Elements', `${count('junction')} junctions, ${count('tank')} tanks, ${count('reservoir')} reservoirs, ${count('pipe')} pipes, ${count('pump')} pumps, ${count('valve')} valves`],
                  ['Flow units', `${(m.options.UNITS ?? 'GPM').toUpperCase()}${us ? ' (shown in cfs)' : ''}`],
                  ['Head loss formula', m.options.HEADLOSS ?? 'H-W'],
                  ['Demand multiplier', m.options['DEMAND MULTIPLIER'] ?? '1.0'],
                  ['Demand model', m.options['DEMAND MODEL'] ?? 'DDA'],
                  ['Water quality', m.options.QUALITY ?? 'NONE'],
                  ['Duration', m.times.DURATION ?? '0'],
                  ['Hydraulic / report step', `${m.times['HYDRAULIC TIMESTEP'] ?? '1:00'} / ${m.times['REPORT TIMESTEP'] ?? '1:00'}`],
                  ['Total pipe length', `${fmt([...m.links.values()].reduce((a, l) => a + (l.kind === 'pipe' ? Number(l.attrs.Length) || 0 : 0), 0))} ${L}`],
                ]}
              />
            </div>
          </div>
        )}
        {tab === 'tables' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-border px-4 py-2" data-no-print>
              {tables.map((t, i) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setTable(i)}
                  className={cn('rounded-md px-2.5 py-1 text-[12.5px]', i === table ? 'bg-accent/10 font-medium' : 'text-fg-soft hover:bg-fg/[0.04]')}
                >
                  {t.name} <span className="text-muted">{t.rows.length}</span>
                </button>
              ))}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={() => tables[table] && download(`${base}-${tables[table].name.toLowerCase()}.csv`, toCsv([tables[table].columns, ...tables[table].rows]))}
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
              {tables[table] && <SimpleTable head={tables[table].columns} rows={tables[table].rows.slice(0, 2000)} />}
              <p className="m-0 mt-2 text-[11.5px] text-muted">Smallest, average and largest over every report time. Tables as Excel saves every table, one sheet each.</p>
            </div>
          </div>
        )}
        {tab === 'log' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-b border-border px-4 py-2" data-no-print>
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Show only lines with…"
                className="h-8 w-72 rounded-md border border-border-strong bg-elevated px-2 text-[12.5px]"
                aria-label="Filter the engine log"
              />
            </div>
            <pre className="m-0 min-h-0 flex-1 overflow-auto p-4 font-mono text-[11.5px] leading-snug text-fg-soft">
              {filter
                ? props.rpt
                    .split(/\r?\n/)
                    .filter((l) => l.toLowerCase().includes(filter.toLowerCase()))
                    .join('\n')
                : props.rpt}
            </pre>
          </div>
        )}
      </div>
    </div>
  )
}
