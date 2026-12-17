/**
 * Water quality: fit chlorine decay to field readings, and plan flushing.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Beaker, Loader2, Upload } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { runMany } from './engine/run'
import type { EpModel } from './inp'
import { EpanetOut } from './out'
import { parseReadings } from './calibration'
import { freezeAt, withFire } from './fireflow'
import { cfsToModel } from './demands'
import type { Overlay } from './critPanel'
import { download } from './analysis'
import { MsxTab } from './msxPanel'
import { fitDecay, hydrantOrder, isChemical, planFlushing, readReactions, setReactions, type DecayFit, type FlushPlan } from './quality'

type Tab = 'decay' | 'flush' | 'msx'

export function QualityPanel(props: {
  model: EpModel
  text: string
  out: EpanetOut | null
  us: boolean
  modelName: string
  setOverlay: (o: Overlay) => void
  onApply: (text: string, note: string) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
}) {
  const { model, us } = props
  const [tab, setTab] = useState<Tab>('decay')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps
  const solveWith = (ac: AbortController) => async (texts: string[]) => {
    const outs: (EpanetOut | null)[] = new Array(texts.length).fill(null)
    await runMany(
      texts.length,
      (i) => texts[i],
      (i, x) => (outs[i] = x.ok && x.run.outBuf ? new EpanetOut(x.run.outBuf) : null),
      ac.signal,
    )
    return outs
  }

  // --- Decay
  const chem = isChemical(model)
  const now = readReactions(props.text)
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const readings = useMemo(() => (file ? parseReadings(file.text, model, 'quality').readings.filter((r) => r.variable === 'quality') : []), [file, model])
  const [fitWall, setFitWall] = useState(false)
  const [fit, setFit] = useState<DecayFit | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => setFit(null), [props.text, file])
  const runFit = async () => {
    setError(null)
    const ac = new AbortController()
    abort.current = ac
    setBusy('Starting…')
    try {
      setFit(await fitDecay({ text: props.text, model, readings, fitWall, us, solve: solveWith(ac), progress: setBusy }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const sample = () => {
    // Made-up readings: the model's own chlorine at a few junctions, as if decay were 1.5x faster.
    const ids = [...model.nodes.values()].filter((n) => n.kind === 'junction').map((n) => n.id)
    const pick = ids.filter((_, i) => i % Math.max(1, Math.floor(ids.length / 8)) === 0).slice(0, 8)
    void (async () => {
      setBusy('Making readings…')
      const ac = new AbortController()
      const [o] = await solveWith(ac)([setReactions(props.text, now.kb * 1.5 || -0.75, now.kw)])
      setBusy(null)
      if (!o) return setError('The model didn’t run.')
      const rows = ['id,hours,chlorine']
      for (const id of pick) {
        const i = o.nodeIds.indexOf(id)
        for (let h = 6; h <= Math.min(72, o.periods - 1); h += 6) {
          const p = Math.min(o.periods - 1, Math.round((h * 3600) / o.reportStep))
          rows.push(`${id},${h},${o.values('node', 'quality', p)[i].toFixed(3)}`)
        }
      }
      setFile({ name: 'made-up chlorine readings.csv', text: rows.join('\n') })
    })()
  }

  // --- Flushing
  const [q, setQ] = useState(us ? 2.23 : 63)
  const [v, setV] = useState(us ? 2.5 : 0.75)
  const [minP, setMinP] = useState(us ? 20 : 14)
  const [maxDia, setMaxDia] = useState(us ? 12 : 300)
  const [plan, setPlan] = useState<FlushPlan | null>(null)
  useEffect(() => setPlan(null), [props.text])
  const runFlush = async () => {
    if (!props.out) return setError('Run the model first.')
    setError(null)
    const ac = new AbortController()
    abort.current = ac
    try {
      setBusy('Freezing a quiet hour…')
      // Flushing happens at night: the hour with the least demand.
      let quiet = 0
      let least = Infinity
      for (let p = 0; p < props.out.periods; p++) {
        const d = props.out.values('node', 'demand', p)
        let s = 0
        props.out.nodeIds.forEach((id, i) => model.nodes.get(id)?.kind === 'junction' && (s += Math.max(0, d[i])))
        if (s < least) [least, quiet] = [s, p]
      }
      const frozen = freezeAt(props.text, model, props.out, quiet)
      const units = (model.options.UNITS ?? 'GPM').toUpperCase()
      const flow = us ? cfsToModel(q, units) : q
      const [base] = await solveWith(ac)([frozen])
      const hyd = hydrantOrder(model)
      const outs: (EpanetOut | null)[] = new Array(hyd.length).fill(null)
      let done = 0
      await runMany(
        hyd.length,
        (i) => withFire(frozen, model, hyd[i], flow),
        (i, x) => {
          outs[i] = x.ok && x.run.outBuf ? new EpanetOut(x.run.outBuf) : null
          if (++done % 8 === 0) setBusy(`Test flushes: ${done} of ${hyd.length}`)
        },
        ac.signal,
      )
      if (ac.signal.aborted) return
      setPlan(
        planFlushing(
          model,
          base,
          hyd.map((h, i) => ({ hydrant: h, out: outs[i] })),
          v,
          minP,
          maxDia,
        ),
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  useEffect(() => {
    if (tab !== 'flush' || !plan?.flushes.length) return props.setOverlay(null)
    const values = new Map<string, number>()
    for (const l of model.links.values()) if (l.kind === 'pipe') values.set(l.id, NaN)
    plan.flushes.forEach((f, k) => f.cleans.forEach((id) => values.set(id, k + 1)))
    const n = plan.flushes.length
    props.setOverlay({
      links: { values, coloring: { range: [1, n], abs: false, unit: '', label: 'flush that scours it', missing: '#bdbdbd' } },
      outline: { nodes: new Set(plan.flushes.map((f) => f.hydrant)), links: new Set() },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, tab])

  const inp = 'h-7 w-16 rounded-md border border-border-strong bg-elevated px-1'
  const vu = us ? 'ft/s' : 'm/s'
  const lu = us ? 'ft' : 'm'
  const flowU = us ? 'cfs' : (model.options.UNITS ?? 'LPS').toUpperCase()
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="quality-panel">
      <div className="flex items-start gap-2">
        <Beaker className="mt-0.5 h-4 w-4 shrink-0 text-[#0ea5e9]" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Water quality</h2>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>
      <div className="flex gap-1 text-[12.5px]" role="tablist">
        {(
          [
            ['decay', 'Fit chlorine decay'],
            ['flush', 'Flushing plan'],
            ['msx', 'Many species'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={cn('rounded-md px-2 py-1', tab === k ? 'bg-fg/10 font-semibold' : 'text-muted hover:bg-fg/[0.04]')}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'decay' && (
        <section className="flex flex-col gap-2 text-[12.5px]" data-testid="decay">
          {!chem ? (
            <p className="m-0 text-[#b45309]">The model doesn’t trace a chemical. Set Quality to Chlorine (Model setup) to fit decay.</p>
          ) : (
            <>
              <p className="m-0 text-fg-soft">
                Now: bulk {now.kb} /day, wall {now.kw} {lu}/day. Load chlorine readings (CSV or EPANET .dat: id, hours, mg/L) and it finds the decay rates that match them best.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" /> Readings…
                </Button>
                <button type="button" className="text-[12px] text-muted underline" onClick={sample}>
                  Try with made-up readings
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.txt,.dat"
                  className="hidden"
                  aria-label="Chlorine readings"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    if (f) setFile({ name: f.name, text: await f.text() })
                    e.target.value = ''
                  }}
                />
              </div>
              {file && (
                <span className="text-fg-soft">
                  {file.name}: {readings.length} readings at {new Set(readings.map((r) => r.id)).size} places.
                </span>
              )}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={fitWall} onChange={(e) => setFitWall(e.target.checked)} aria-label="Fit wall decay too" />
                Fit wall decay too (otherwise kept at {now.kw})
              </label>
              <div>
                <Button size="sm" disabled={!readings.length || !!busy} onClick={() => void runFit()}>
                  Fit decay
                </Button>
              </div>
              {fit && (
                <div className="flex flex-col gap-2 rounded-lg border border-border p-3" data-testid="decay-result">
                  <span>
                    Best: bulk <b>{Number(fit.kb.toPrecision(3))}</b> /day, wall <b>{Number(fit.kw.toPrecision(3))}</b> {lu}/day. Off by {fit.rmse.toFixed(3)} mg/L on average (root mean square), from{' '}
                    {fit.tried.length} runs.
                  </span>
                  <DecayCurve fit={fit} />
                  <div>
                    <Button
                      size="sm"
                      onClick={() =>
                        props.onApply(setReactions(props.text, fit.kb, fit.kw), `Decay set to bulk ${Number(fit.kb.toPrecision(3))} /day, wall ${Number(fit.kw.toPrecision(3))} ${lu}/day.`)
                      }
                    >
                      Use these rates
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'flush' && (
        <section className="flex flex-col gap-2 text-[12.5px]" data-testid="flush">
          <p className="m-0 text-fg-soft">Which hydrants to open, in what order, to scour the most main with the fewest flushes, at the quietest hour of the day, keeping pressure up everywhere.</p>
          <label className="flex items-center gap-2">
            Flush at <input type="number" className={inp} value={q} onChange={(e) => setQ(Number(e.target.value) || 0)} aria-label="Flush flow" /> {flowU}
          </label>
          <label className="flex items-center gap-2">
            Scours at <input type="number" step="0.1" className={inp} value={v} onChange={(e) => setV(Number(e.target.value) || 0)} aria-label="Scour velocity" /> {vu} or faster
          </label>
          <label className="flex items-center gap-2">
            Keep <input type="number" className={inp} value={minP} onChange={(e) => setMinP(Number(e.target.value) || 0)} aria-label="Residual pressure" /> {us ? 'psi' : 'm'} everywhere
          </label>
          <label className="flex items-center gap-2">
            Mains up to <input type="number" className={inp} value={maxDia} onChange={(e) => setMaxDia(Number(e.target.value) || 0)} aria-label="Largest main" /> {us ? 'in' : 'mm'}
          </label>
          <div>
            {busy ? (
              <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}>
                Stop
              </Button>
            ) : (
              <Button size="sm" disabled={!props.out} onClick={() => void runFlush()}>
                Plan flushing
              </Button>
            )}
          </div>
          {plan && (
            <div className="flex flex-col gap-2" data-testid="flush-result">
              <span>
                <b>{plan.flushes.length} flushes</b> scour {Math.round(plan.covered).toLocaleString()} of {Math.round(plan.total).toLocaleString()} {lu} of main (
                {plan.total ? Math.round((plan.covered / plan.total) * 100) : 0}%).
                {plan.covered < plan.total * 0.6 ? ' The rest is too big for this flow, or flushing it would drop pressure: try more flow, or valving to direct it.' : ''}
              </span>
              <table className="w-full">
                <thead>
                  <tr className="text-muted">
                    <th className="text-left font-normal">#</th>
                    <th className="text-left font-normal">Hydrant</th>
                    <th className="text-right font-normal">Main scoured</th>
                    <th className="text-right font-normal">Hydrant pressure</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.flushes.map((f, k) => (
                    <tr key={f.hydrant} className="cursor-pointer border-t border-border hover:bg-fg/[0.04]" onClick={() => props.onPick({ kind: 'node', id: f.hydrant })}>
                      <td className="py-1">{k + 1}</td>
                      <td className="py-1">{f.hydrant}</td>
                      <td className="py-1 text-right tabular-nums">
                        {Math.round(f.length).toLocaleString()} {lu}
                      </td>
                      <td className="py-1 text-right tabular-nums">{f.residual.toFixed(0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    download(
                      `${props.modelName.replace(/\.inp$/i, '')}-flushing.csv`,
                      [
                        'order,hydrant,pipes_scoured,length,hydrant_pressure',
                        ...plan.flushes.map((f, k) => `${k + 1},${f.hydrant},"${f.cleans.join(' ')}",${Math.round(f.length)},${f.residual.toFixed(1)}`),
                      ].join('\n'),
                    )
                  }
                >
                  Plan as CSV
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
      {tab === 'msx' && (
        <MsxTab
          model={model}
          text={props.text}
          out={props.out}
          modelName={props.modelName}
          setOverlay={props.setOverlay}
          onPick={props.onPick}
          setBusy={setBusy}
          setError={setError}
          busy={!!busy}
        />
      )}
      {busy && (
        <p className="m-0 flex items-center gap-2 text-[12.5px] text-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
        </p>
      )}
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
    </div>
  )
}

/** Error against bulk rate, from every run tried. */
function DecayCurve({ fit }: { fit: DecayFit }) {
  const pts = fit.tried.filter((t) => t.kw === fit.kw && Number.isFinite(t.rmse)).sort((a, b) => a.kb - b.kb)
  if (pts.length < 3) return null
  const W = 280
  const H = 90
  const xs = pts.map((p) => Math.log(-p.kb))
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
  const y1 = Math.max(...pts.map((p) => p.rmse))
  const X = (x: number) => 8 + ((x - x0) / (x1 - x0 || 1)) * (W - 16)
  const Y = (y: number) => H - 14 - (y / (y1 || 1)) * (H - 24)
  return (
    <svg width={W} height={H} className="text-muted" aria-label="Error against bulk rate">
      <polyline fill="none" stroke="currentColor" strokeWidth={1.5} points={pts.map((p) => `${X(Math.log(-p.kb))},${Y(p.rmse)}`).join(' ')} />
      <circle cx={X(Math.log(-fit.kb))} cy={Y(fit.rmse)} r={4} fill="#0ea5e9" />
      <text x={8} y={H - 2} fontSize={10} fill="currentColor">
        bulk {Number(pts[pts.length - 1].kb.toPrecision(2))}
      </text>
      <text x={W - 8} y={H - 2} fontSize={10} fill="currentColor" textAnchor="end">
        {Number(pts[0].kb.toPrecision(2))} /day
      </text>
    </svg>
  )
}
