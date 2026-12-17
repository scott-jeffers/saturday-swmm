/**
 * Tanks, pumps and water age: how each tank cycles, what each pump runs and
 * uses, and a water age or source trace run painted on the map.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Gauge, Loader2 } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, EpanetOut } from './out'
import { fmt } from './colors'
import { runEpanet } from './engine/run'
import { lastDayMean, pumpStats, qualityText, tankStats, type QualityRun } from './ops'
import { download, toCsv } from './analysis'
import type { Overlay } from './critPanel'

export type OpsTab = 'tanks' | 'pumps' | 'age'

const AGE_COLORS = ['#2166ac', '#67a9cf', '#d1e5f0', '#fddbc7', '#ef8a62', '#b2182b']
const TRACE_COLORS = ['#f7f7f7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac', '#053061']

export function OpsPanel(props: {
  tab: OpsTab
  setTab: (t: OpsTab) => void
  model: EpModel
  text: string
  out: EpanetOut
  us: boolean
  setOverlay: (o: Overlay) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
}) {
  const { model, out, tab } = props
  const tanks = useMemo(() => tankStats(model, out), [model, out])
  const pumps = useMemo(() => pumpStats(out), [out])
  const ft = props.us ? 'ft' : 'm'
  const vol = props.us ? 'ft³' : 'm³'
  const perVol = props.us ? 'kWh/1,000 ft³' : 'kWh/m³'
  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'

  // Water age / trace
  const sources = useMemo(() => [...model.nodes.values()].filter((n) => n.kind !== 'junction').map((n) => n.id), [model])
  const [q, setQ] = useState<QualityRun>({ kind: 'age' })
  const [days, setDays] = useState(() => Math.max(7, Math.ceil(out.duration / 86400)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ q: QualityRun; days: number; values: Map<string, number> } | null>(null)
  const seq = useRef(0)
  const runQuality = async () => {
    const my = ++seq.current
    setBusy(true)
    setError(null)
    let t: string
    try {
      t = qualityText(props.text, q, days)
    } catch (e) {
      setBusy(false)
      return setError((e as Error).message)
    }
    const r = await runEpanet(t)
    if (my !== seq.current) return
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setResult({ q, days, values: lastDayMean(new EpanetOut(r.run.outBuf!)) })
  }
  useEffect(() => {
    if (tab !== 'age' || !result) return props.setOverlay(null)
    const age = result.q.kind === 'age'
    let max = 0
    for (const v of result.values.values()) if (Number.isFinite(v)) max = Math.max(max, v)
    const top = age ? Math.max(max, 1) * 1.0001 : 100.0001
    props.setOverlay({
      nodes: {
        values: result.values,
        coloring: {
          range: [0, top],
          abs: false,
          unit: age ? 'h' : '%',
          label: age ? 'water age, last-day average' : `share of water from ${result.q.kind === 'trace' ? result.q.source : ''}, last-day average`,
          scale: age ? { mode: 'classes', edges: [0, 12, 24, 48, 72, 120, Math.max(top, 120.0001)], colors: AGE_COLORS } : { mode: 'classes', edges: [0, 1, 10, 25, 50, 90, top], colors: TRACE_COLORS },
        },
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, result])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps

  // Junctions whose age keeps climbing with the run have no water moving through them.
  const { oldest, stagnant } = useMemo(() => {
    if (!result) return { oldest: [] as [string, number][], stagnant: [] as string[] }
    const limit = result.days * 24 - 36
    const all = [...result.values.entries()].filter(([id]) => model.nodes.get(id)?.kind === 'junction')
    const stuck = result.q.kind === 'age' ? all.filter(([, v]) => v > limit).map(([id]) => id) : []
    const set = new Set(stuck)
    return { oldest: all.filter(([id]) => !set.has(id)).sort((a, b) => (result.q.kind === 'age' ? b[1] - a[1] : a[1] - b[1])), stagnant: stuck }
  }, [result, model])

  const tabBtn = (t: OpsTab, label: string) => (
    <button
      type="button"
      onClick={() => props.setTab(t)}
      className={cn('flex-1 rounded-md px-2 py-1 text-[12.5px]', tab === t ? 'bg-elevated font-medium text-fg shadow-sm' : 'text-fg-soft hover:text-fg')}
      aria-pressed={tab === t}
    >
      {label}
    </button>
  )
  const totalKwh = pumps.reduce((s, p) => s + p.kwhPerDay, 0)
  const totalCost = pumps.reduce((s, p) => s + p.costPerDay, 0)

  return (
    <div className="flex flex-col gap-4 p-4" data-testid="ops-panel">
      <div className="flex items-start gap-2">
        <Gauge className="mt-0.5 h-4 w-4 text-accent" />
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Tanks, pumps and water age</h2>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>
      <div className="flex gap-1 rounded-lg bg-fg/[0.06] p-0.5">
        {tabBtn('tanks', `Tanks (${tanks.length})`)}
        {tabBtn('pumps', `Pumps (${pumps.length})`)}
        {tabBtn('age', 'Water age')}
      </div>

      {tab === 'tanks' && (tanks.length === 0 ? <p className="m-0 text-[12.5px] text-muted">This model has no tanks.</p> : tanks.map((t) => (
        <section key={t.id} className="rounded-lg border border-border p-3">
          <div className="mb-1 flex flex-col items-start">
            <button type="button" className="text-[13.5px] font-semibold hover:underline" onClick={() => props.onPick({ kind: 'node', id: t.id })}>
              Tank {t.id}
            </button>
            <span className="text-[12px] text-muted">
              {fmt(t.minLevel)} to {fmt(t.maxLevel)} {ft}
              {t.volume != null && `, ${fmt(t.volume)} ${vol} usable`}
            </span>
          </div>
          <div className="h-[120px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={t.levels.map((v, i) => ({ t: out.time(i) / 3600, v }))} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} />
                <YAxis domain={[Math.min(t.minLevel, t.low), Math.max(t.maxLevel, t.high)]} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} width={44} tickFormatter={(v: number) => String(Number(v.toPrecision(3)))} />
                <Tooltip formatter={(v) => `${fmt(Number(v))} ${ft}`} labelFormatter={(h) => `${clock(Number(h) * 3600)} h`} contentStyle={{ fontSize: 12 }} />
                <ReferenceLine y={t.minLevel} stroke="#b2182b" strokeDasharray="4 3" />
                <ReferenceLine y={t.maxLevel} stroke="#2166ac" strokeDasharray="4 3" />
                <Line type="linear" dataKey="v" dot={false} stroke="var(--color-accent)" strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <ul className="m-0 mt-2 flex list-none flex-col gap-0.5 p-0 text-[12.5px]">
            <li>
              Cycles <span className="font-medium">{Math.round(t.turnover * 100)}%</span> of its range ({fmt(t.low)} to {fmt(t.high)} {ft})
              {t.turnover < 0.2 && <span className="text-[#b45309]">: little turnover, water may age</span>}
            </li>
            {t.emptyAt >= 0 && <li className="text-danger">Empties at {clock(out.time(t.emptyAt))} h</li>}
            {t.fullAt >= 0 && <li className="text-fg-soft">Full at {clock(out.time(t.fullAt))} h</li>}
            {t.drains && <li className="text-[#b45309]">Ends lower than it starts: it doesn’t refill over the run</li>}
          </ul>
        </section>
      )))}

      {tab === 'pumps' && (pumps.length === 0 ? <p className="m-0 text-[12.5px] text-muted">This model has no pumps.</p> : (
        <>
          <section className="rounded-lg border border-border p-3 text-[12.5px]">
            All pumps use <span className="font-semibold">{fmt(totalKwh)} kWh a day</span>
            {totalCost > 0 && <>, costing <span className="font-semibold">{fmt(totalCost)}</span> a day</>}
            {out.demandCharge > 0 && <> plus a demand charge of {fmt(out.demandCharge)}</>}.
            {totalCost === 0 && <span className="text-muted"> Set an energy price in the model’s [ENERGY] section to see cost.</span>}
          </section>
          <section>
            <div className="mb-1.5 flex items-center">
              <h3 className={h3}>Pumps</h3>
              <button
                type="button"
                className="ml-auto text-[12px] text-accent hover:underline"
                onClick={() =>
                  download(
                    'pumps.csv',
                    toCsv([
                      ['Pump', 'Hours on', 'Starts', 'Running %', 'Efficiency %', 'Average kW', 'Peak kW', 'kWh per day', perVol, 'Cost per day'],
                      ...pumps.map((p) => [p.id, p.hoursOn, p.starts, p.utilization, p.efficiency, p.avgKw, p.peakKw, p.kwhPerDay, p.kwhPerVolume, p.costPerDay]),
                    ]),
                  )
                }
              >
                CSV
              </button>
            </div>
            {pumps.map((p) => (
              <div key={p.id} className="mb-2 rounded-lg border border-border p-3 text-[12.5px]">
                <button type="button" className="text-[13.5px] font-semibold hover:underline" onClick={() => props.onPick({ kind: 'link', id: p.id })}>
                  Pump {p.id}
                </button>
                <table className="mt-1 w-full">
                  <tbody>
                    {(
                      [
                        ['Running', `${fmt(p.utilization)}% of the time, ${fmt(p.hoursOn)} h, ${p.starts} start${p.starts === 1 ? '' : 's'}`],
                        ['Efficiency', `${fmt(p.efficiency)}%`],
                        ['Power', `${fmt(p.avgKw)} kW average, ${fmt(p.peakKw)} kW peak`],
                        ['Energy', `${fmt(p.kwhPerDay)} kWh a day, ${fmt(p.kwhPerVolume)} ${perVol}`],
                        ...(p.costPerDay > 0 ? [['Cost', `${fmt(p.costPerDay)} a day`]] : []),
                      ] as [string, string][]
                    ).map(([k, v]) => (
                      <tr key={k}>
                        <td className="py-0.5 pr-2 align-top text-muted">{k}</td>
                        <td className="py-0.5">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </section>
        </>
      ))}

      {tab === 'age' && (
        <>
          <p className="m-0 text-[12.5px] text-muted">
            Runs a copy of the model long enough for the water to settle and colours each junction by its average over the last day. Your model isn’t changed.
          </p>
          <div className="flex flex-col gap-2 text-[12.5px]">
            <label className="flex items-center gap-2">
              <input type="radio" checked={q.kind === 'age'} onChange={() => setQ({ kind: 'age' })} /> Water age
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" checked={q.kind === 'trace'} onChange={() => setQ({ kind: 'trace', source: sources[0] ?? '' })} disabled={!sources.length} /> Share of water from
              <select
                value={q.kind === 'trace' ? q.source : sources[0]}
                onChange={(e) => setQ({ kind: 'trace', source: e.target.value })}
                className="h-7 rounded-md border border-border-strong bg-elevated px-1"
                aria-label="Source to trace"
              >
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {model.nodes.get(s)?.kind === 'tank' ? 'Tank' : 'Reservoir'} {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              Run for
              <input type="number" min={1} max={30} value={days} onChange={(e) => setDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} className="h-7 w-16 rounded-md border border-border-strong bg-elevated px-1.5" aria-label="Days" />
              days
            </label>
          </div>
          <Button onClick={() => void runQuality()} disabled={busy || (q.kind === 'trace' && !q.source)}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />} {busy ? 'Running…' : q.kind === 'age' ? 'Run water age' : `Trace water from ${q.source}`}
          </Button>
          {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
          {result && !busy && stagnant.length > 0 && (
            <section className="rounded-lg border border-border p-3 text-[12.5px]">
              <p className="m-0">
                <span className="font-semibold text-danger">{stagnant.length} junctions</span> have no water moving through them: their age keeps growing with the run (dead ends with no demand). They’re left out of the list below.
              </p>
              <p className="m-0 mt-1.5 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                {stagnant.map((id) => (
                  <button key={id} type="button" className="rounded bg-danger/15 px-1.5 py-0.5 text-danger" onClick={() => props.onPick({ kind: 'node', id })}>
                    {id}
                  </button>
                ))}
              </p>
            </section>
          )}
          {result && !busy && (
            <section>
              <div className="mb-1.5 flex items-center">
                <h3 className={h3}>{result.q.kind === 'age' ? 'Oldest water' : `Least water from ${result.q.kind === 'trace' ? result.q.source : ''}`}</h3>
                <button
                  type="button"
                  className="ml-auto text-[12px] text-accent hover:underline"
                  onClick={() => download(result.q.kind === 'age' ? 'water-age.csv' : 'source-trace.csv', toCsv([['Node', result.q.kind === 'age' ? 'Water age, last-day average (h)' : 'Share from source, last-day average (%)'], ...oldest.map(([id, v]) => [id, v])]))}
                >
                  CSV
                </button>
              </div>
              <table className="w-full text-[12.5px]">
                <tbody>
                  {oldest.slice(0, 30).map(([id, v]) => (
                    <tr key={id} className="cursor-pointer border-t border-border hover:bg-fg/[0.04]" onClick={() => props.onPick({ kind: 'node', id })}>
                      <td className="py-1">{id}</td>
                      <td className="py-1 text-right tabular-nums">
                        {fmt(v)} {result.q.kind === 'age' ? 'h' : '%'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </div>
  )
}
