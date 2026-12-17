/**
 * Main break (one pipe) and criticality (every segment) panels. Both freeze
 * the run at an hour, close the segment(s) and solve; see criticality.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, ShieldAlert, Zap } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, EpanetOut } from './out'
import { fmt, type Coloring } from './colors'
import { runMany } from './engine/run'
import { freezeAt } from './fireflow'
import { closePipes, impact, segmentOf, segments, type BreakImpact } from './criticality'
import { download, toCsv } from './analysis'

/** What a panel paints on the map: values by ID and how to colour them, and links to outline. */
export type Overlay = {
  nodes?: { values: Map<string, number>; coloring: Coloring }
  links?: { values: Map<string, number>; coloring: Coloring }
  outline?: { nodes: Set<string>; links: Set<string> }
} | null

export type CritState = { mode: 'break'; pipe: string } | { mode: 'all' }

const STATE_SCALE = { mode: 'classes' as const, edges: [-0.5, 0.5, 1.5, 2.5], colors: ['#bdbdbd', '#f59e0b', '#b2182b'] }

function peakPeriod(model: EpModel, out: EpanetOut): number {
  let best = -1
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
}

export function CritPanel(props: {
  state: CritState
  model: EpModel
  text: string
  out: EpanetOut
  us: boolean
  flowUnit: string
  lowLimit: number
  setOverlay: (o: Overlay) => void
  onBreak: (pipe: string) => void
  onAll: () => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
}) {
  const { model, out, state } = props
  const segs = useMemo(() => segments(model), [model])
  const peak = useMemo(() => peakPeriod(model, out), [model, out])
  const [period, setPeriod] = useState(peak)
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [one, setOne] = useState<BreakImpact | null>(null)
  const [all, setAll] = useState<BreakImpact[] | null>(null)
  const abort = useRef<AbortController | null>(null)
  const p = props.us ? 'psi' : 'm'

  const solve = async (texts: string[], onEach: (i: number, o: EpanetOut | null) => void, ac?: AbortController) => {
    await runMany(texts.length, (i) => texts[i], (i, r) => onEach(i, r.ok ? new EpanetOut(r.run.outBuf!) : null), ac?.signal)
  }
  const frozenBase = async (): Promise<{ frozen: string; base: EpanetOut } | null> => {
    let frozen: string
    try {
      frozen = freezeAt(props.text, model, out, period)
    } catch (e) {
      setError((e as Error).message)
      return null
    }
    let base: EpanetOut | null = null
    await solve([frozen], (_i, o) => (base = o))
    if (!base) setError('EPANET couldn’t solve the network at that hour.')
    return base ? { frozen, base } : null
  }

  // One break: run as soon as the pipe or hour changes.
  const pipe = state.mode === 'break' ? state.pipe : null
  useEffect(() => {
    if (!pipe) return
    const seg = segmentOf(segs, pipe)
    if (!seg) return
    let live = true
    setOne(null)
    setError(null)
    setBusy({ done: 0, total: 2 })
    void (async () => {
      const fb = await frozenBase()
      if (!fb || !live) return setBusy(null)
      let test: EpanetOut | null = null
      await solve([closePipes(fb.frozen, new Set(seg.links))], (_i, o) => (test = o))
      if (!live) return
      const imp = impact(model, seg, fb.base, test, props.lowLimit)
      setOne(imp)
      setBusy(null)
      const values = new Map<string, number>()
      for (const id of model.nodes.keys()) if (model.nodes.get(id)!.kind === 'junction') values.set(id, 0)
      imp.low.forEach((id) => values.set(id, 1))
      imp.dry.forEach((id) => values.set(id, 2))
      props.setOverlay({
        nodes: { values, coloring: { range: [0, 2], abs: false, unit: '', label: 'main break', scale: STATE_SCALE, names: ['Still served', `Below ${props.lowLimit} ${p}`, 'No water'] } },
        outline: { nodes: new Set(seg.inner), links: new Set(seg.links) },
      })
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipe, period, segs])

  const runAll = async () => {
    setError(null)
    const ac = new AbortController()
    abort.current = ac
    setBusy({ done: 0, total: segs.length + 1 })
    const fb = await frozenBase()
    if (!fb) return setBusy(null)
    const res: BreakImpact[] = new Array(segs.length)
    let done = 1
    await runMany(
      segs.length,
      (i) => closePipes(fb.frozen, new Set(segs[i].links)),
      (i, r) => {
        res[i] = impact(model, segs[i], fb.base, r.ok ? new EpanetOut(r.run.outBuf!) : null, props.lowLimit)
        if (++done % 8 === 0) setBusy({ done, total: segs.length + 1 })
      },
      ac.signal,
    )
    setBusy(null)
    if (ac.signal.aborted) return
    setAll(res.filter(Boolean))
  }
  // Every segment: colour each pipe by the demand its segment's break affects.
  useEffect(() => {
    if (state.mode !== 'all' || !all) return
    const values = new Map<string, number>()
    let max = 0
    for (const r of all) {
      for (const l of r.segment.links) values.set(l, r.demand)
      max = Math.max(max, r.demand)
    }
    const m = Math.max(max, 1e-6)
    props.setOverlay({
      links: {
        values,
        coloring: {
          range: [0, m],
          abs: false,
          unit: props.flowUnit,
          label: 'demand cut or left at low pressure if this segment breaks',
          scale: { mode: 'classes', edges: [0, m * 0.01, m * 0.1, m * 0.3, m * 0.6, m * 1.0001], colors: ['#bdbdbd', '#fee08b', '#fdae61', '#f46d43', '#a50026'] },
        },
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.mode, all])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps

  const ranked = useMemo(() => (all ? [...all].sort((a, b) => b.demand - a.demand || b.dry.length - a.dry.length) : []), [all])
  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const timeSelect = (
    <label className="flex flex-col gap-0.5 text-[12.5px]">
      <span className="text-fg-soft">At</span>
      <select value={period} onChange={(e) => setPeriod(Number(e.target.value))} className="h-8 rounded-md border border-border-strong bg-elevated px-1.5" aria-label="Time of the break">
        {Array.from({ length: out.periods }, (_, i) => (
          <option key={i} value={i}>
            {clock(out.time(i))} h{i === peak ? ' (peak demand)' : ''}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="crit-panel">
      <div className="flex items-start gap-2">
        {state.mode === 'break' ? <Zap className="mt-0.5 h-4 w-4 text-danger" /> : <ShieldAlert className="mt-0.5 h-4 w-4 text-danger" />}
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">{state.mode === 'break' ? `Main break on pipe ${state.pipe}` : 'Criticality of every pipe'}</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">
            {state.mode === 'break'
              ? 'The pipe is isolated at the nearest tees (EPANET files have no isolation valves), so its whole segment is shut.'
              : `Each of the ${segs.length} segments between tees is shut in turn: how much demand loses water or drops below ${props.lowLimit} ${p}.`}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
            Close
          </button>
          {state.mode === 'break' && all && (
            <button type="button" className="text-[12px] text-accent hover:underline" onClick={props.onAll}>
              All segments
            </button>
          )}
        </div>
      </div>
      {timeSelect}
      {busy && (
        <div className="flex items-center gap-2 text-[12.5px] text-fg-soft">
          <Loader2 className="h-4 w-4 animate-spin" /> {state.mode === 'break' ? 'Solving…' : `Breaking segments: ${busy.done} of ${busy.total}`}
          {state.mode === 'all' && (
            <button type="button" className="ml-auto text-accent hover:underline" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          )}
        </div>
      )}
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}

      {state.mode === 'break' && one && !busy && (
        <>
          <section className="rounded-lg border border-border p-3 text-[12.5px]">
            <p className="m-0">
              Shutting <span className="font-medium">{one.segment.links.length === 1 ? 'this pipe' : `${one.segment.links.length} pipes`}</span> leaves{' '}
              <span className={cn('font-semibold', one.dry.length ? 'text-danger' : 'text-success')}>{one.dry.length} junctions without water</span> and{' '}
              <span className={cn('font-semibold', one.low.length ? 'text-[#b45309]' : 'text-success')}>
                {one.low.length} below {props.lowLimit} {p}
              </span>
              , {fmt(one.demand)} {props.flowUnit} of demand at {clock(out.time(period))} h.
            </p>
            {one.failed && <p className="m-0 mt-1 text-danger">EPANET couldn’t solve the rest of the network with this segment shut.</p>}
          </section>
          <section>
            <h3 className={h3}>Pipes shut</h3>
            <p className="m-0 flex flex-wrap gap-1 text-[12.5px]">
              {one.segment.links.map((l) => (
                <button key={l} type="button" className="rounded bg-fg/[0.06] px-1.5 py-0.5 hover:bg-fg/10" onClick={() => props.onPick({ kind: 'link', id: l })}>
                  {l}
                </button>
              ))}
            </p>
          </section>
          {(one.dry.length > 0 || one.low.length > 0) && (
            <section>
              <h3 className={h3}>Junctions affected</h3>
              <p className="m-0 flex flex-wrap gap-1 text-[12.5px]">
                {[...one.dry.map((id) => [id, 'dry'] as const), ...one.low.map((id) => [id, 'low'] as const)].slice(0, 80).map(([id, k]) => (
                  <button key={id} type="button" className={cn('rounded px-1.5 py-0.5', k === 'dry' ? 'bg-danger/15 text-danger' : 'bg-[#f59e0b]/20 text-[#b45309]')} onClick={() => props.onPick({ kind: 'node', id })}>
                    {id}
                  </button>
                ))}
              </p>
            </section>
          )}
        </>
      )}

      {state.mode === 'all' && !busy && (
        <Button onClick={() => void runAll()}>
          <ShieldAlert className="h-4 w-4" /> {all ? 'Run again' : `Break all ${segs.length} segments`}
        </Button>
      )}
      {state.mode === 'all' && all && !busy && (
        <section>
          <div className="mb-1.5 flex items-center">
            <h3 className={h3}>Most critical first</h3>
            <button
              type="button"
              className="ml-auto text-[12px] text-accent hover:underline"
              onClick={() =>
                download(
                  'criticality.csv',
                  toCsv([
                    ['Segment (first pipe)', 'Pipes', `Demand affected (${props.flowUnit})`, 'Junctions without water', `Junctions below ${props.lowLimit} ${p}`],
                    ...ranked.map((r) => [r.segment.id, r.segment.links.join(' '), r.demand, r.dry.length, r.low.length]),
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
                <th className="py-1 font-normal">Pipe</th>
                <th className="py-1 text-right font-normal">Demand</th>
                <th className="py-1 text-right font-normal">Dry</th>
                <th className="py-1 text-right font-normal">Low</th>
              </tr>
            </thead>
            <tbody>
              {ranked.slice(0, 60).map((r) => (
                <tr key={r.segment.id} className="cursor-pointer border-t border-border hover:bg-fg/[0.04]" onClick={() => props.onBreak(r.segment.id)} title="See this break">
                  <td className="py-1">
                    {r.segment.id}
                    {r.segment.links.length > 1 && <span className="text-muted"> +{r.segment.links.length - 1}</span>}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {fmt(r.demand)} {props.flowUnit}
                  </td>
                  <td className="py-1 text-right tabular-nums">{r.dry.length}</td>
                  <td className="py-1 text-right tabular-nums">{r.low.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}
