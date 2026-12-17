/**
 * The Fire flow panel: pick the flow needed, the residual pressure and the
 * time of day, run every hydrant, and see which fall short (map and list).
 */
import { useMemo, useRef, useState } from 'react'
import { Flame, Loader2 } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, EpanetOut } from './out'
import { fmt } from './colors'
import { TO_CFS } from './labels'
import { runMany } from './engine/run'
import { useEta } from './eta'
import { availableFlow, freezeAt, withFire, type FireResult } from './fireflow'
import { download, toCsv } from './analysis'

export type FireRun = { results: Map<string, FireResult>; required: number; residual: number; period: number; cap: number }

/** Classes for the map: short of the flow needed in reds, enough in greens. */
export function fireScale(required: number, cap: number) {
  return { mode: 'classes' as const, edges: [0, required * 0.5, required, required * 1.5, Math.max(cap, required * 1.5 + 1e-6)], colors: ['#b2182b', '#ef8a62', '#a6d96a', '#1a9641'] }
}

export function FirePanel(props: {
  model: EpModel
  text: string
  out: EpanetOut
  us: boolean
  flowUnit: string
  modelFlow: string
  run: FireRun | null
  setRun: (r: FireRun | null) => void
  onPick: (id: string) => void
  onClose: () => void
}) {
  const { model, out, us } = props
  const pUnit = us ? 'psi' : 'm'
  // The hour of peak total demand is the usual test time.
  const peak = useMemo(() => {
    let best = 0
    let at = 0
    for (let p = 0; p < out.periods; p++) {
      const d = out.values('node', 'demand', p)
      let s = 0
      out.nodeIds.forEach((id, i) => model.nodes.get(id)?.kind === 'junction' && (s += Math.max(0, d[i])))
      if (s > best) {
        best = s
        at = p
      }
    }
    return at
  }, [out, model])
  const [required, setRequired] = useState(us ? '2.5' : '60')
  const [residual, setResidual] = useState(us ? '20' : '14')
  const [period, setPeriod] = useState(peak)
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null)
  const eta = useEta(busy)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const junctions = useMemo(() => [...model.nodes.values()].filter((n) => n.kind === 'junction').map((n) => n.id), [model])

  const start = async () => {
    const q = Number(required)
    const pr = Number(residual)
    if (!(q > 0) || !(pr >= 0)) return setError('Give a flow above zero and a residual pressure.')
    setError(null)
    // Flow in the model's own units for the .inp (the panel works in cfs for US models).
    const qModel = us ? q / (TO_CFS[props.modelFlow] ?? 1) : q
    let frozen: string
    try {
      frozen = freezeAt(props.text, model, out, period)
    } catch (e) {
      return setError((e as Error).message)
    }
    const ac = new AbortController()
    abort.current = ac
    setBusy({ done: 0, total: junctions.length + 1 })
    let base: EpanetOut | null = null
    await runMany(1, () => frozen, (_i, r) => {
      if (r.ok) base = new EpanetOut(r.run.outBuf!)
      else setError(`EPANET couldn’t solve the network at that time: ${r.error}`)
    })
    if (!base) return setBusy(null)
    const b: EpanetOut = base
    const ps = b.values('node', 'pressure', 0)
    const isJ = b.nodeIds.map((id) => model.nodes.get(id)?.kind === 'junction')
    const index = new Map(b.nodeIds.map((id, i) => [id, i]))
    const cap = q * 4
    const results = new Map<string, FireResult>()
    let done = 1
    await runMany(
      junctions.length,
      (i) => withFire(frozen, model, junctions[i], qModel),
      (i, r) => {
        const id = junctions[i]
        if (r.ok) {
          const t = new EpanetOut(r.run.outBuf!)
          results.set(id, availableFlow(id, index.get(id)!, b.nodeIds, isJ, ps, t.values('node', 'pressure', 0), q, pr, cap))
        } else results.set(id, { node: id, available: 0, capped: false, limiting: null, residualAtTest: NaN, staticPressure: ps[index.get(id)!] })
        done++
        if (done % 8 === 0 || done === junctions.length + 1) setBusy({ done, total: junctions.length + 1 })
      },
      ac.signal,
    )
    setBusy(null)
    if (!ac.signal.aborted) props.setRun({ results, required: q, residual: pr, period, cap })
  }

  const list = useMemo(() => (props.run ? [...props.run.results.values()].sort((a, b) => a.available - b.available) : []), [props.run])
  const short = list.filter((r) => r.available < (props.run?.required ?? 0))
  const label = 'm-0 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="fire-panel">
      <div className="flex items-start gap-2">
        <Flame className="mt-0.5 h-4 w-4 text-[#e8590c]" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Fire flow</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">
            The flow each hydrant (junction) can give while every junction stays at or above the residual pressure, at one time of day.
          </p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[12.5px]">
        <label className="flex flex-col gap-0.5">
          <span className="text-fg-soft">Flow needed ({props.flowUnit})</span>
          <input value={required} onChange={(e) => setRequired(e.target.value)} className="h-8 rounded-md border border-border-strong bg-elevated px-2 text-right tabular-nums" aria-label="Fire flow needed" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-fg-soft">Residual pressure ({pUnit})</span>
          <input value={residual} onChange={(e) => setResidual(e.target.value)} className="h-8 rounded-md border border-border-strong bg-elevated px-2 text-right tabular-nums" aria-label="Residual pressure" />
        </label>
        <label className="col-span-2 flex flex-col gap-0.5">
          <span className="text-fg-soft">At</span>
          <select value={period} onChange={(e) => setPeriod(Number(e.target.value))} className="h-8 rounded-md border border-border-strong bg-elevated px-1.5" aria-label="Time of the fire">
            {Array.from({ length: out.periods }, (_, p) => (
              <option key={p} value={p}>
                {clock(out.time(p))} h{p === peak ? ' (peak demand)' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {busy ? (
        <div className="flex items-center gap-2 text-[12.5px] text-fg-soft">
          <Loader2 className="h-4 w-4 animate-spin" /> Testing hydrants: {busy.done} of {busy.total}{eta}
          <button type="button" className="ml-auto text-accent hover:underline" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        </div>
      ) : (
        <Button onClick={() => void start()}>
          <Flame className="h-4 w-4" /> Test all {junctions.length} junctions
        </Button>
      )}
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
      {props.run && !busy && (
        <>
          <section className="rounded-lg border border-border p-3 text-[12.5px]">
            <p className="m-0">
              <span className={cn('font-semibold', short.length ? 'text-danger' : 'text-success')}>
                {short.length ? `${short.length} of ${list.length} junctions can’t give ${fmt(props.run.required)} ${props.flowUnit}` : `All ${list.length} junctions can give ${fmt(props.run.required)} ${props.flowUnit}`}
              </span>{' '}
              at {fmt(props.run.residual)} {pUnit} residual, {clock(out.time(props.run.period))} h.
            </p>
            <p className="m-0 mt-1 text-muted">Tank levels and demands as at that time in the run. The map shows each junction’s available flow.</p>
          </section>
          <section>
            <div className="mb-1.5 flex items-center">
              <h3 className={label}>Lowest first</h3>
              <button
                type="button"
                className="ml-auto text-[12px] text-accent hover:underline"
                onClick={() =>
                  download(
                    'fire-flow.csv',
                    toCsv([
                      [`Junction`, `Available (${props.flowUnit})`, 'Capped', 'Limiting junction', `Static pressure (${pUnit})`, `Pressure with test flow (${pUnit})`],
                      ...list.map((r) => [r.node, r.available, r.capped ? 'yes' : '', r.limiting ?? '', r.staticPressure, r.residualAtTest]),
                    ]),
                  )
                }
              >
                CSV
              </button>
            </div>
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="text-left text-[11.5px] text-muted">
                  <th className="py-1 font-normal">Junction</th>
                  <th className="py-1 text-right font-normal">Available</th>
                  <th className="py-1 pl-3 font-normal">Limited by</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 60).map((r) => (
                  <tr key={r.node} className="cursor-pointer border-t border-border hover:bg-fg/[0.04]" onClick={() => props.onPick(r.node)}>
                    <td className="py-1">{r.node}</td>
                    <td className={cn('py-1 text-right tabular-nums', r.available < props.run!.required && 'font-medium text-danger')}>
                      {r.capped ? `over ${fmt(r.available)}` : fmt(r.available)} {props.flowUnit}
                    </td>
                    <td className="py-1 pl-3 text-fg-soft">{r.limiting ? (r.limiting === r.node ? 'itself' : r.limiting) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length > 60 && <p className="m-0 mt-1 text-[11.5px] text-muted">The 60 lowest of {list.length}. The CSV has them all.</p>}
          </section>
        </>
      )}
    </div>
  )
}
