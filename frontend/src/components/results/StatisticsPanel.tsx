/**
 * Statistics for the current run, as EPA SWMM 5's Statistics report and PCSWMM's frequency
 * tools do it: split any element's series into events, rank them with exceedance frequency and
 * return period, and show the duration curve. Plus a scatter of any two series with a fit.
 */
import { useId, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CartesianGrid, Line, ComposedChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts'
import { Download } from 'lucide-react'
import { api, type ModelNetwork, type TimeSeriesResponse } from '../../api/client'
import { useRunStatus } from '../../hooks/useRunStatus'
import { durationCurve, EVENT_STATISTICS, findEvents, linearFit, rankEvents, totalUnit, type EventStatistic } from '../../lib/eventStats'
import { Button, Panel } from '../ui'
import { cn } from '../../lib/cn'
import { showUnit } from '../../lib/units'

type Kind = 'system' | 'node' | 'link' | 'subcatchment'
const KINDS: { id: Kind; label: string }[] = [
  { id: 'link', label: 'Link' },
  { id: 'node', label: 'Node' },
  { id: 'subcatchment', label: 'Subcatchment' },
  { id: 'system', label: 'System' },
]
const DEFAULT_VAR: Record<Kind, string> = { node: 'depth', link: 'flow', subcatchment: 'runoff', system: 'rainfall' }
const SHOW = 100

const fmt = (v: number | null | undefined, d = 3) => {
  if (v == null || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  return a >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : a >= 100 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : a === 0 ? '0' : v.toPrecision(d)
}

/** One series picker: element type, element and variable, for the current run. */
function useSeriesPick(network: ModelNetwork | undefined, initial: Kind) {
  const { data: runStatus } = useRunStatus()
  const [kind, setKind] = useState<Kind>(initial)
  const [id, setId] = useState('')
  const [variable, setVariable] = useState(DEFAULT_VAR[initial])
  // Only the elements the run reported: a long run often reports a few ([REPORT] NODES OF1 …).
  const reported = useQuery({
    queryKey: ['stat-ids', kind, runStatus?.status],
    queryFn: async () => (kind === 'node' ? api.getNodes() : kind === 'link' ? api.getLinks() : api.getSubcatchments()),
    enabled: kind !== 'system',
    retry: false,
    staleTime: 60_000,
  })
  const ids = useMemo(() => {
    if (kind === 'system') return []
    const inModel = (network?.geojson.features ?? []).filter((f) => f.properties?.object_type === kind).map((f) => String(f.properties?.id))
    const out = reported.data?.ids
    const has = new Set(out ?? [])
    const list = out?.length ? (inModel.length ? inModel.filter((x) => has.has(x)) : out) : inModel
    return [...(list.length ? list : out ?? [])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  }, [network, kind, reported.data])
  const elementId = kind === 'system' ? 'system' : ids.includes(id) ? id : ids[0] ?? ''
  const vars = useQuery({
    queryKey: ['stat-vars', kind, runStatus?.status],
    queryFn: async () => (kind === 'system' ? (await api.getSystemVariables()).variables : (await api.getOutVariables(kind)).variables),
    retry: false,
    staleTime: 60_000,
  })
  const variables = vars.data ?? []
  const v = variables.some((x) => x.id === variable) ? variable : variables.find((x) => x.id === DEFAULT_VAR[kind])?.id ?? variables[0]?.id ?? ''
  const series = useQuery({
    queryKey: ['stat-series', kind, elementId, v, runStatus?.status],
    queryFn: (): Promise<TimeSeriesResponse> =>
      kind === 'system' ? api.getSystemSeries(v) : kind === 'node' ? api.getNodeSeries(elementId, v) : kind === 'link' ? api.getLinkSeries(elementId, v) : api.getSubcatchmentSeries(elementId, v),
    enabled: Boolean(elementId && v),
    retry: false,
  })
  const info = variables.find((x) => x.id === v)
  const unit = series.data?.unit ?? info?.unit ?? ''
  const label = `${kind === 'system' ? 'System' : elementId} ${info?.label?.toLowerCase() ?? v}`
  const listId = `stat-ids${useId().replace(/:/g, '')}`
  const picker = (
    <div className="grid grid-cols-2 gap-2">
      <label className="block text-[12px] font-medium text-fg-soft">
        Element type
        <select className="field mt-1 h-8" value={kind} onChange={(e) => { const k = e.target.value as Kind; setKind(k); setVariable(DEFAULT_VAR[k]) }}>
          {KINDS.map((k) => (
            <option key={k.id} value={k.id}>{k.label}</option>
          ))}
        </select>
      </label>
      <label className="block text-[12px] font-medium text-fg-soft">
        Element
        <input className="field mt-1 h-8" list={listId} disabled={kind === 'system'} value={kind === 'system' ? 'Whole model' : id || elementId} onChange={(e) => setId(e.target.value)} />
        <datalist id={listId}>
          {ids.slice(0, 3000).map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      </label>
      <label className="col-span-2 block text-[12px] font-medium text-fg-soft">
        Variable
        <select className="field mt-1 h-8" value={v} onChange={(e) => setVariable(e.target.value)}>
          {variables.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
              {x.unit ? ` (${showUnit(x.unit)})` : ''}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
  return { picker, series, unit, label }
}

export function StatisticsPanel() {
  const network = useQuery<ModelNetwork>({ queryKey: ['network'], queryFn: () => api.getNetwork() })
  const [mode, setMode] = useState<'events' | 'scatter'>('events')
  return (
    <div className="space-y-4">
      <div className="inline-flex gap-0.5 rounded-md border border-border p-0.5" role="radiogroup" aria-label="Statistics">
        {(
          [
            ['events', 'Events and frequency'],
            ['scatter', 'Scatter plot'],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={mode === v}
            onClick={() => setMode(v)}
            className={cn('h-7 rounded px-2.5 text-[12px]', mode === v ? 'bg-fg/[0.08] font-medium text-fg' : 'text-muted hover:bg-fg/5 hover:text-fg')}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'events' ? <Events network={network.data} /> : <ScatterView network={network.data} />}
    </div>
  )
}

function Events({ network }: { network: ModelNetwork | undefined }) {
  const s = useSeriesPick(network, 'link')
  const [threshold, setThreshold] = useState('0')
  const [gap, setGap] = useState('6')
  const [stat, setStat] = useState<EventStatistic>('peak')
  const [all, setAll] = useState(false)
  const d = s.series.data
  const tot = totalUnit(s.unit)

  const result = useMemo(() => {
    if (!d?.values.length) return null
    const times = d.times_sec
    const step = d.report_step_sec || (times.length > 1 ? times[1] - times[0] : 1)
    const years = ((times[times.length - 1] ?? 0) - (times[0] ?? 0) + step) / (365.25 * 86400)
    const ev = findEvents(times, d.values, { threshold: Number(threshold) || 0, minGapHours: Math.max(0, Number(gap) || 0), stepSec: step }).map((e) => ({ ...e, total: e.total * tot.factor }))
    const ranked = rankEvents(ev, stat, years)
    return { years, ranked, count: ev.length, curve: durationCurve(d.values) }
  }, [d, threshold, gap, stat, tot.factor])

  const statUnit = stat === 'total' ? tot.unit : stat === 'duration' || stat === 'interevent' ? 'h' : s.unit
  const start0 = d?.times?.[0] ? Date.parse(d.times[0].replace(' ', 'T')) - (d.times_sec[0] ?? 0) * 1000 : null
  const when = (sec: number) =>
    start0 != null && Number.isFinite(start0)
      ? new Date(start0 + sec * 1000).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : `${(sec / 3600).toFixed(2)} h`
  const rows = result ? (all ? result.ranked : result.ranked.slice(0, SHOW)) : []
  const freqChart = (result?.ranked ?? []).map((e) => ({ x: e.exceedancePct, y: e.value })).sort((a, b) => a.x - b.x)

  const csv = () => {
    if (!result) return
    const head = ['Rank', 'Start', 'Duration (h)', `Peak (${showUnit(s.unit)})`, `Mean (${showUnit(s.unit)})`, `Total (${tot.unit})`, 'Hours since last', 'Exceedance %', 'Return period (yr)']
    const lines = result.ranked.map((e) => [e.rank, when(e.start), e.duration, e.peak, e.mean, e.total, e.interevent ?? '', e.exceedancePct.toFixed(2), e.returnPeriodYears?.toFixed(2) ?? ''].join(','))
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `events-${s.label}.csv`.replace(/[^\w.-]+/g, '-')
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <Panel title="Series and events">
        <div className="space-y-3">
          {s.picker}
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[12px] font-medium text-fg-soft">
              Event threshold{s.unit ? ` (${showUnit(s.unit)})` : ''}
              <input className="field mt-1 h-8" type="number" min="0" step="any" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
            </label>
            <label className="block text-[12px] font-medium text-fg-soft">
              Inter-event time (h)
              <input className="field mt-1 h-8" type="number" min="0" step="any" value={gap} onChange={(e) => setGap(e.target.value)} />
            </label>
          </div>
          <label className="block text-[12px] font-medium text-fg-soft">
            Rank events by
            <select className="field mt-1 h-8" value={stat} onChange={(e) => setStat(e.target.value as EventStatistic)}>
              {EVENT_STATISTICS.map((x) => (
                <option key={x.id} value={x.id}>{x.label}</option>
              ))}
            </select>
          </label>
          <p className="m-0 text-[11.5px] text-muted">
            An event is a run of values above the threshold. Dry spells shorter than the inter-event time don’t end it.
          </p>
          {result ? (
            <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-muted">Events</dt>
              <dd className="m-0 tabular-nums text-fg">{result.count}</dd>
              <dt className="text-muted">Record</dt>
              <dd className="m-0 tabular-nums text-fg">{result.years >= 1 ? `${result.years.toFixed(1)} years` : `${(result.years * 365.25).toFixed(1)} days`}</dd>
            </dl>
          ) : null}
        </div>
      </Panel>

      <div className="min-w-0 space-y-4">
        {s.series.isError ? (
          <p className="text-[13px] text-danger">{(s.series.error as Error).message}</p>
        ) : !d ? (
          <p className="text-[13px] text-muted">Loading…</p>
        ) : !result?.ranked.length ? (
          <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-8 text-center text-[13px] text-fg-soft">
            No events: {s.label} never goes above {threshold || 0}{s.unit ? ` ${showUnit(s.unit)}` : ''}.
          </div>
        ) : (
          <>
            <div className="grid gap-4 xl:grid-cols-2">
              <Panel title={`Frequency of event ${EVENT_STATISTICS.find((x) => x.id === stat)?.label.toLowerCase()}`}>
                <div className="h-56">
                  <ResponsiveContainer>
                    <ComposedChart data={freqChart} margin={{ top: 4, right: 8, bottom: 14, left: 0 }}>
                      <CartesianGrid stroke="var(--color-border)" strokeDasharray="2 3" />
                      <XAxis dataKey="x" type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} label={{ value: 'Exceedance frequency (%)', position: 'insideBottom', offset: -6, fontSize: 11, fill: 'var(--color-muted)' }} />
                      <YAxis tick={{ fontSize: 11, fill: 'var(--color-muted)' }} width={48} label={{ value: statUnit, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)' }} />
                      <Tooltip formatter={(v) => [`${fmt(Number(v))} ${statUnit}`, 'Value']} labelFormatter={(x) => `Exceeded ${fmt(Number(x))}% of events`} contentStyle={{ fontSize: 12, background: 'var(--color-elevated)', border: '1px solid var(--color-border)' }} />
                      <Line dataKey="y" stroke="var(--color-accent)" strokeWidth={1.5} dot={{ r: 2 }} isAnimationActive={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
              <Panel title="Duration curve (share of time exceeded)">
                <div className="h-56">
                  <ResponsiveContainer>
                    <ComposedChart data={result.curve} margin={{ top: 4, right: 8, bottom: 14, left: 0 }}>
                      <CartesianGrid stroke="var(--color-border)" strokeDasharray="2 3" />
                      <XAxis dataKey="pct" type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} label={{ value: 'Time exceeded (%)', position: 'insideBottom', offset: -6, fontSize: 11, fill: 'var(--color-muted)' }} />
                      <YAxis tick={{ fontSize: 11, fill: 'var(--color-muted)' }} width={48} label={{ value: s.unit, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)' }} />
                      <Tooltip formatter={(v) => [`${fmt(Number(v))} ${showUnit(s.unit)}`, 'Value']} labelFormatter={(x) => `Exceeded ${fmt(Number(x))}% of the time`} contentStyle={{ fontSize: 12, background: 'var(--color-elevated)', border: '1px solid var(--color-border)' }} />
                      <Line dataKey="value" stroke="var(--color-accent)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
            </div>
            <Panel
              className="p-0"
              title={<span className="block px-4 pt-3">Events, ranked by {EVENT_STATISTICS.find((x) => x.id === stat)?.label.toLowerCase()}</span>}
              actions={
                <span className="px-3 pt-3">
                  <Button size="sm" variant="ghost" onClick={csv} title="Save every event as CSV">
                    <Download className="h-3.5 w-3.5" /> CSV
                  </Button>
                </span>
              }
            >
              <div className="overflow-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="text-left text-[11.5px] text-muted">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">Rank</th>
                      <th className="px-3 py-1.5 font-medium">Start</th>
                      <th className="px-3 py-1.5 text-right font-medium">Duration (h)</th>
                      <th className="px-3 py-1.5 text-right font-medium">Peak{s.unit ? ` (${showUnit(s.unit)})` : ''}</th>
                      <th className="px-3 py-1.5 text-right font-medium">Mean</th>
                      <th className="px-3 py-1.5 text-right font-medium">Total ({tot.unit})</th>
                      <th className="px-3 py-1.5 text-right font-medium">Exceedance</th>
                      <th className="px-3 py-1.5 text-right font-medium">Return period</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((e) => (
                      <tr key={e.start} className="border-t border-border/60 hover:bg-fg/5">
                        <td className="px-3 py-1.5 tabular-nums text-muted">{e.rank}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-fg-soft">{when(e.start)}</td>
                        <td className={cn('px-3 py-1.5 text-right tabular-nums', stat === 'duration' ? 'font-medium text-fg' : 'text-fg-soft')}>{fmt(e.duration)}</td>
                        <td className={cn('px-3 py-1.5 text-right tabular-nums', stat === 'peak' ? 'font-medium text-fg' : 'text-fg-soft')}>{fmt(e.peak)}</td>
                        <td className={cn('px-3 py-1.5 text-right tabular-nums', stat === 'mean' ? 'font-medium text-fg' : 'text-fg-soft')}>{fmt(e.mean)}</td>
                        <td className={cn('px-3 py-1.5 text-right tabular-nums', stat === 'total' ? 'font-medium text-fg' : 'text-fg-soft')}>{fmt(e.total)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-fg-soft">{fmt(e.exceedancePct)}%</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-fg-soft">{e.returnPeriodYears == null ? '—' : `${fmt(e.returnPeriodYears)} yr`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {result.ranked.length > rows.length ? (
                  <div className="border-t border-border px-3 py-2 text-[12px] text-muted">
                    Showing {rows.length} of {result.ranked.length}.{' '}
                    <button type="button" className="text-accent-soft hover:underline" onClick={() => setAll(true)}>Show all</button>
                  </div>
                ) : null}
                {result.years < 1 ? <p className="m-0 border-t border-border px-3 py-2 text-[11.5px] text-muted">Return periods need a run of a year or more.</p> : null}
              </div>
            </Panel>
          </>
        )}
      </div>
    </div>
  )
}

function ScatterView({ network }: { network: ModelNetwork | undefined }) {
  const x = useSeriesPick(network, 'node')
  const y = useSeriesPick(network, 'link')
  const points = useMemo(() => {
    const a = x.series.data
    const b = y.series.data
    if (!a || !b) return []
    const bAt = new Map(b.times_sec.map((t, i) => [t, b.values[i]]))
    const out: { x: number; y: number }[] = []
    a.times_sec.forEach((t, i) => {
      const yv = bAt.get(t)
      if (yv != null && Number.isFinite(yv) && Number.isFinite(a.values[i])) out.push({ x: a.values[i], y: yv })
    })
    // Keep the chart quick on long runs.
    const k = Math.max(1, Math.ceil(out.length / 4000))
    return k > 1 ? out.filter((_, i) => i % k === 0) : out
  }, [x.series.data, y.series.data])
  const fit = useMemo(() => linearFit(points.map((p) => p.x), points.map((p) => p.y)), [points])
  const line = useMemo(() => {
    if (!fit || !points.length) return []
    const xs = points.map((p) => p.x)
    const lo = Math.min(...xs)
    const hi = Math.max(...xs)
    return [
      { x: lo, y: fit.intercept + fit.slope * lo },
      { x: hi, y: fit.intercept + fit.slope * hi },
    ]
  }, [fit, points])

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <Panel title="Series">
        <div className="space-y-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Across (x)</div>
          {x.picker}
          <div className="border-t border-border pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted">Up (y)</div>
          {y.picker}
          {fit ? (
            <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border pt-3 text-[12px]">
              <dt className="text-muted">Points</dt>
              <dd className="m-0 tabular-nums text-fg">{fit.n.toLocaleString()}</dd>
              <dt className="text-muted">Fit</dt>
              <dd className="m-0 tabular-nums text-fg">y = {fmt(fit.slope)}·x {fit.intercept < 0 ? '−' : '+'} {fmt(Math.abs(fit.intercept))}</dd>
              <dt className="text-muted">R²</dt>
              <dd className="m-0 tabular-nums text-fg">{fit.r2.toFixed(3)}</dd>
            </dl>
          ) : null}
        </div>
      </Panel>
      <Panel title={`${y.label} against ${x.label}`}>
        {x.series.isError || y.series.isError ? (
          <p className="text-[13px] text-danger">{((x.series.error ?? y.series.error) as Error).message}</p>
        ) : !points.length ? (
          <p className="text-[13px] text-muted">{x.series.isLoading || y.series.isLoading ? 'Loading…' : 'These series have no times in common.'}</p>
        ) : (
          <div className="h-[26rem]">
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 4, right: 12, bottom: 18, left: 4 }}>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="2 3" />
                <XAxis dataKey="x" type="number" name={x.label} domain={['auto', 'auto']} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} label={{ value: `${x.label}${x.unit ? ` (${showUnit(x.unit)})` : ''}`, position: 'insideBottom', offset: -8, fontSize: 11, fill: 'var(--color-muted)' }} />
                <YAxis dataKey="y" type="number" name={y.label} domain={['auto', 'auto']} width={56} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} label={{ value: `${y.label}${y.unit ? ` (${showUnit(y.unit)})` : ''}`, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)' }} />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} formatter={(v) => fmt(Number(v))} contentStyle={{ fontSize: 12, background: 'var(--color-elevated)', border: '1px solid var(--color-border)' }} />
                <Scatter data={points} fill="var(--color-accent)" fillOpacity={0.55} shape="circle" isAnimationActive={false} />
                {line.length ? <Scatter data={line} line={{ stroke: 'var(--color-warning)', strokeWidth: 1.5 }} shape={() => <g />} isAnimationActive={false} legendType="none" /> : null}
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>
    </div>
  )
}
