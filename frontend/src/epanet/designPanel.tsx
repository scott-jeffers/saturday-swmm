/**
 * Design optimisation: least-cost pipe upsizes to meet a pressure and velocity
 * goal at the peak hour (with growth and an optional fire), then a year-by-year
 * capital plan.
 */
import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, TrendingUp } from 'lucide-react'
import { Button } from '../components/ui'
import { runMany } from './engine/run'
import { setOption } from './edit'
import type { EpModel } from './inp'
import { EpanetOut } from './out'
import { freezeAt, withFire } from './fireflow'
import { cfsToModel } from './demands'
import type { Overlay } from './critPanel'
import { formatCosts, optimise, parseCosts, peakPeriod, phase, planCsv, setDiameters, SI_COSTS, US_COSTS, type DesignResult } from './design'

const money = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${Math.round(v / 1000)}k`)

export function DesignPanel(props: {
  model: EpModel
  text: string
  out: EpanetOut
  us: boolean
  modelName: string
  selectedNode: string | null
  setOverlay: (o: Overlay) => void
  onApply: (text: string, note: string) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
}) {
  const { model, us } = props
  const pu = us ? 'psi' : 'm'
  const vu = us ? 'ft/s' : 'm/s'
  const du = us ? 'in' : 'mm'
  const lu = us ? 'ft' : 'm'
  const [minP, setMinP] = useState(us ? 40 : 28)
  const [maxV, setMaxV] = useState(us ? 5 : 1.5)
  const [growth, setGrowth] = useState(0)
  const [fireNode, setFireNode] = useState('')
  const [fireQ, setFireQ] = useState(us ? 2.23 : 0.063)
  const [costText, setCostText] = useState(() => localStorage.getItem(`epanet-costs-${us ? 'us' : 'si'}`) ?? formatCosts(us ? US_COSTS : SI_COSTS))
  const [budget, setBudget] = useState(2_000_000)
  const [start, setStart] = useState(new Date().getFullYear() + 1)
  const [busy, setBusy] = useState<string | null>(null)
  const [res, setRes] = useState<DesignResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!res?.changes.length) return props.setOverlay(null)
    const values = new Map<string, number>()
    for (const l of model.links.values()) if (l.kind === 'pipe') values.set(l.id, 0)
    for (const c of res.changes) values.set(c.pipe, 1)
    props.setOverlay({
      links: {
        values,
        coloring: { range: [0, 1], abs: false, unit: '', label: 'design', scale: { mode: 'classes', edges: [-0.5, 0.5, 1.5], colors: ['#bdbdbd', '#7c3aed'] }, names: ['Kept', 'Upsized'] },
      },
      outline: { nodes: new Set(), links: new Set(res.changes.map((c) => c.pipe)) },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res])

  const run = async () => {
    setError(null)
    setRes(null)
    const costs = parseCosts(costText)
    if (costs.length < 2) return setError(`List at least two sizes, one per line: size in ${du}, cost per ${lu}.`)
    localStorage.setItem(`epanet-costs-${us ? 'us' : 'si'}`, costText)
    const ac = new AbortController()
    abort.current = ac
    try {
      setBusy('Freezing the busiest hour…')
      const units = (model.options.UNITS ?? 'GPM').toUpperCase()
      const mult = (Number(model.options['DEMAND MULTIPLIER'] ?? 1) || 1) * (1 + growth / 100)
      let frozen = freezeAt(props.text, model, props.out, peakPeriod(model, props.out))
      const r = setOption(frozen, 'OPTIONS', 'Demand Multiplier', String(Number(mult.toPrecision(6))))
      if ('error' in r) throw new Error(r.error)
      frozen = r.text
      const fire = fireNode.trim()
      if (fire) {
        if (model.nodes.get(fire)?.kind !== 'junction') throw new Error(`No junction called ${fire}.`)
        frozen = withFire(frozen, { ...model, options: { ...model.options, 'DEMAND MULTIPLIER': String(mult) } }, fire, cfsToModel(fireQ, units))
      }
      const solve = async (texts: string[]) => {
        const outs: (EpanetOut | null)[] = new Array(texts.length).fill(null)
        await runMany(
          texts.length,
          (i) => texts[i],
          (i, x) => (outs[i] = x.ok && x.run.outBuf ? new EpanetOut(x.run.outBuf) : null),
          ac.signal,
        )
        return outs
      }
      const out = await optimise({ frozen, model, goal: { minP, maxV }, costs, solve, signal: ac.signal, progress: setBusy })
      if (!ac.signal.aborted) setRes(out)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const plan = res ? phase(res.changes, budget, start) : []
  const csv = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([planCsv(plan, us)], { type: 'text/csv' }))
    a.download = `${props.modelName.replace(/\.inp$/i, '')}-capital-plan.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const inp = 'h-7 w-16 rounded-md border border-border-strong bg-elevated px-1'
  const num = (v: number, set: (n: number) => void, label: string, w = 'w-16') => (
    <input type="number" className={`${inp} ${w}`} value={v} onChange={(e) => set(Number(e.target.value) || 0)} aria-label={label} />
  )
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="design-panel">
      <div className="flex items-start gap-2">
        <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-[#7c3aed]" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Pipe sizing at least cost</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">Finds the cheapest pipes to upsize so every junction meets the goal at the busiest hour, then spreads them over years by budget.</p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
        <h3 className={h3}>Goal</h3>
        <label className="flex items-center gap-2">
          At least {num(minP, setMinP, 'Minimum pressure')} {pu} at every junction
        </label>
        <label className="flex items-center gap-2">
          No pipe faster than {num(maxV, setMaxV, 'Maximum velocity')} {vu} <span className="text-muted">(0 = any)</span>
        </label>
        <label className="flex items-center gap-2">With {num(growth, setGrowth, 'Demand growth')} % more demand</label>
        <div className="flex flex-wrap items-center gap-2">
          Plus a fire of {num(fireQ, setFireQ, 'Fire flow')} cfs at
          <input className={`${inp} w-20`} value={fireNode} placeholder="junction" onChange={(e) => setFireNode(e.target.value)} aria-label="Fire junction" />
          {props.selectedNode && props.selectedNode !== fireNode && (
            <button type="button" className="text-[12px] text-accent underline" onClick={() => setFireNode(props.selectedNode!)}>
              use {props.selectedNode}
            </button>
          )}
        </div>
      </section>

      <details className="rounded-lg border border-border p-3 text-[12.5px]">
        <summary className="cursor-pointer text-[11.5px] font-semibold uppercase tracking-wide text-muted">Pipe costs</summary>
        <p className="m-0 my-1.5 text-fg-soft">
          One size per line: {du}, then installed $ per {lu}. Rough ductile iron prices to start; put your own in.
        </p>
        <textarea
          className="h-36 w-full rounded-md border border-border-strong bg-elevated p-1.5 font-mono text-[12px]"
          value={costText}
          onChange={(e) => setCostText(e.target.value)}
          aria-label="Pipe costs"
        />
        <button type="button" className="text-[12px] text-muted underline" onClick={() => setCostText(formatCosts(us ? US_COSTS : SI_COSTS))}>
          Reset to the starting prices
        </button>
      </details>

      <div className="flex items-center gap-2">
        {busy ? (
          <>
            <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}>
              Stop
            </Button>
            <span className="flex items-center gap-1.5 text-[12.5px] text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
            </span>
          </>
        ) : (
          <Button size="sm" onClick={() => void run()}>
            Find the cheapest upsizes
          </Button>
        )}
      </div>
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}

      {res && (
        <section className="flex flex-col gap-2 text-[12.5px]" data-testid="design-result">
          {res.tooHigh.length > 0 && (
            <p className="m-0 text-[#b45309]">
              {res.tooHigh.length} junction{res.tooHigh.length === 1 ? ' misses' : 's miss'} {minP} {pu} even with near-lossless pipes, so no pipe can fix {res.tooHigh.length === 1 ? 'it' : 'them'} (a
              booster or a pressure zone change can). They’re left out of the goal:{' '}
              {res.tooHigh.slice(0, 8).map((id, i) => (
                <span key={id}>
                  {i ? ', ' : ''}
                  <button type="button" className="underline" onClick={() => props.onPick({ kind: 'node', id })}>
                    {id}
                  </button>
                </span>
              ))}
              {res.tooHigh.length > 8 ? ` and ${res.tooHigh.length - 8} more` : ''}.
            </p>
          )}
          {res.before.penalty === 0 ? (
            <p className="m-0 text-fg-soft">
              The network already meets the goal: lowest pressure {res.before.worstP.toFixed(1)} {pu}, fastest pipe {res.before.maxV.toFixed(1)} {vu}.
            </p>
          ) : (
            <>
              <p className="m-0">
                {res.met ? (
                  <>
                    <b>{res.changes.length} pipes</b> to upsize for <b>{money(res.cost)}</b>.
                  </>
                ) : (
                  <span className="text-[#b45309]">Upsizing alone couldn’t meet the goal (the largest listed size, or the source, limits it). Best found: {money(res.cost)}.</span>
                )}{' '}
                {res.runs} runs.
              </p>
              <table className="w-full">
                <thead>
                  <tr className="text-muted">
                    <th />
                    <th className="text-right font-normal">Now</th>
                    <th className="text-right font-normal">Designed</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-border">
                    <td className="py-1">Lowest pressure ({pu})</td>
                    <td className="py-1 text-right tabular-nums">{res.before.worstP.toFixed(1)}</td>
                    <td className="py-1 text-right tabular-nums">{res.after.worstP.toFixed(1)}</td>
                  </tr>
                  <tr className="border-t border-border">
                    <td className="py-1">Junctions below goal</td>
                    <td className="py-1 text-right tabular-nums">{res.before.low}</td>
                    <td className="py-1 text-right tabular-nums">{res.after.low}</td>
                  </tr>
                  <tr className="border-t border-border">
                    <td className="py-1">Pipes too fast</td>
                    <td className="py-1 text-right tabular-nums">{res.before.fast}</td>
                    <td className="py-1 text-right tabular-nums">{res.after.fast}</td>
                  </tr>
                </tbody>
              </table>
            </>
          )}
          {res.changes.length > 0 && (
            <>
              <h3 className={`${h3} mt-2`}>Capital plan</h3>
              <div className="flex flex-wrap items-center gap-2">
                {num(budget, setBudget, 'Budget per year', 'w-28')} $ a year from {num(start, setStart, 'First year', 'w-20')}
              </div>
              <table className="w-full" data-testid="plan">
                <thead>
                  <tr className="text-muted">
                    <th className="text-left font-normal">Year</th>
                    <th className="text-left font-normal">Pipe</th>
                    <th className="text-right font-normal">Size ({du})</th>
                    <th className="text-right font-normal">{lu}</th>
                    <th className="text-right font-normal">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.map((c) => (
                    <tr key={c.pipe} className="cursor-pointer border-t border-border hover:bg-fg/[0.04]" onClick={() => props.onPick({ kind: 'link', id: c.pipe })}>
                      <td className="py-1">{c.year}</td>
                      <td className="py-1">{c.pipe}</td>
                      <td className="py-1 text-right tabular-nums">
                        {c.from} → {c.to}
                      </td>
                      <td className="py-1 text-right tabular-nums">{Math.round(c.length).toLocaleString()}</td>
                      <td className="py-1 text-right tabular-nums">{money(c.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => props.onApply(setDiameters(props.text, res.sizes), `Upsized ${res.changes.length} pipes (${money(res.cost)}). Undo puts them back.`)}>
                  Apply to the model
                </Button>
                <Button size="sm" variant="outline" onClick={csv}>
                  <Download className="h-3.5 w-3.5" /> Plan as CSV
                </Button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
