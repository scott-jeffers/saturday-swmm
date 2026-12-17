/**
 * Pump schedules: the cheapest on/off hours for each pump under a tariff,
 * keeping tanks in range and pressures up, shown as a day grid.
 */
import { useEffect, useRef, useState } from 'react'
import { Loader2, Zap } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { runMany } from './engine/run'
import type { EpModel } from './inp'
import { EpanetOut } from './out'
import { controlledPumps, DEFAULT_TARIFF, optimisePumps, scheduleText, type PumpPlan, type Tariff } from './pumps'

const hourLabel = (h: number) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`)

export function PumpPanel(props: { model: EpModel; text: string; us: boolean; onApply: (text: string, note: string) => void; onClose: () => void }) {
  const { model, us } = props
  const pumps = [...model.links.values()].filter((l) => l.kind === 'pump').map((l) => l.id)
  const tanks = [...model.nodes.values()].filter((n) => n.kind === 'tank').length
  const ctrl = controlledPumps(props.text, model)
  const [use, setUse] = useState<Set<string>>(() => new Set(pumps))
  const [tariff, setTariff] = useState<Tariff>(() => {
    try {
      const t = JSON.parse(localStorage.getItem('epanet-tariff') ?? '')
      if (Array.isArray(t) && t.length === 24) return t
    } catch {
      /* default */
    }
    return DEFAULT_TARIFF
  })
  const [minP, setMinP] = useState(us ? 35 : 25)
  const [maxStarts, setMaxStarts] = useState(3)
  const [busy, setBusy] = useState<string | null>(null)
  const [plan, setPlan] = useState<PumpPlan | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const pu = us ? 'psi' : 'm'

  const run = async () => {
    setError(null)
    setPlan(null)
    localStorage.setItem('epanet-tariff', JSON.stringify(tariff))
    const ac = new AbortController()
    abort.current = ac
    setBusy('Starting…')
    try {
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
      const r = await optimisePumps({
        text: props.text,
        model,
        pumps: pumps.filter((p) => use.has(p)),
        tariff,
        limits: { minP, tankMargin: 0.05, endBack: 0.02 },
        maxStarts,
        solve,
        progress: setBusy,
        signal: ac.signal,
      })
      if (!ac.signal.aborted) setPlan(r)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const inp = 'h-7 w-16 rounded-md border border-border-strong bg-elevated px-1'
  const maxPrice = Math.max(...tariff, 0.01)
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="pump-panel">
      <div className="flex items-start gap-2">
        <Zap className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Pump schedules</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">The cheapest hours to run each pump under your tariff, with tanks kept in range and back to their starting level by the end of the day.</p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>
      {!pumps.length ? (
        <p className="m-0 text-[12.5px] text-muted">This model has no pumps.</p>
      ) : (
        <>
          {!tanks && <p className="m-0 text-[12.5px] text-[#b45309]">No tanks: without storage, pumps can only run when water is used, so there’s little to shift.</p>}
          <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
            <h3 className={h3}>Pumps</h3>
            {pumps.map((id) => (
              <label key={id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={use.has(id)}
                  onChange={(e) => {
                    const s = new Set(use)
                    if (e.target.checked) s.add(id)
                    else s.delete(id)
                    setUse(s)
                  }}
                  aria-label={`Schedule ${id}`}
                />
                {id}
                {ctrl.has(id) && <span className="text-muted">(its controls are replaced by the schedule)</span>}
              </label>
            ))}
          </section>

          <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
            <h3 className={h3}>Tariff, $ per kWh by hour</h3>
            <div className="flex h-16 items-end gap-px" aria-label="Tariff chart">
              {tariff.map((p, h) => (
                <div key={h} className="flex-1 rounded-t-sm bg-[#f59e0b]/70" style={{ height: `${(p / maxPrice) * 100}%` }} title={`${hourLabel(h)}: $${p}`} />
              ))}
            </div>
            <div className="grid grid-cols-4 gap-x-2 gap-y-1">
              {tariff.map((p, h) => (
                <label key={h} className="flex items-center gap-1 text-[11px] text-muted">
                  <span className="w-6 text-right">{hourLabel(h)}</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    className="h-6 w-full min-w-0 rounded border border-border-strong bg-elevated px-1 text-[11px] text-fg"
                    value={p}
                    onChange={(e) => setTariff(tariff.map((x, k) => (k === h ? Math.max(0, Number(e.target.value) || 0) : x)))}
                    aria-label={`Price at ${hourLabel(h)}`}
                  />
                </label>
              ))}
            </div>
            <button type="button" className="self-start text-[12px] text-muted underline" onClick={() => setTariff(DEFAULT_TARIFF)}>
              Typical time-of-use day
            </button>
          </section>

          <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
            <h3 className={h3}>Keep</h3>
            <label className="flex items-center gap-2">
              At least <input type="number" className={inp} value={minP} onChange={(e) => setMinP(Number(e.target.value) || 0)} aria-label="Minimum pressure" /> {pu} where water is used
            </label>
            <label className="flex items-center gap-2">
              At most <input type="number" min={0} className={inp} value={maxStarts} onChange={(e) => setMaxStarts(Math.max(0, Math.round(Number(e.target.value) || 0)))} aria-label="Most starts" />{' '}
              starts per pump a day <span className="text-muted">(0 = any)</span>
            </label>
          </section>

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
              <Button size="sm" disabled={!use.size} onClick={() => void run()}>
                Find the cheapest schedule
              </Button>
            )}
          </div>
        </>
      )}
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}

      {plan && (
        <section className="flex flex-col gap-2 text-[12.5px]" data-testid="pump-result">
          <p className="m-0">
            <b>
              ${plan.before.cost.toFixed(2)} → ${plan.after.cost.toFixed(2)}
            </b>{' '}
            a day
            {plan.before.cost > 0 && plan.after.cost < plan.before.cost
              ? ` (${Math.round((1 - plan.after.cost / plan.before.cost) * 100)}% less, about $${Math.round((plan.before.cost - plan.after.cost) * 365).toLocaleString()} a year)`
              : ''}
            . {Math.round(plan.before.kwh)} → {Math.round(plan.after.kwh)} kWh. {plan.runs} runs.
          </p>
          {!plan.before.ok && <p className="m-0 text-[#b45309]">The current operation already misses the limits ({plan.before.why}), so its cost isn’t a fair comparison.</p>}
          <table className="w-full table-fixed" data-testid="pump-grid">
            <thead>
              <tr>
                <th className="w-16" />
                {Array.from({ length: 24 }, (_, h) => (
                  <th key={h} className="p-0 text-center text-[9px] font-normal text-muted">
                    {h % 3 === 0 ? hourLabel(h) : ''}
                  </th>
                ))}
                <th className="w-12 text-right text-[11px] font-normal text-muted">starts</th>
              </tr>
            </thead>
            <tbody>
              {[...plan.schedule].map(([id, on]) => (
                <tr key={id}>
                  <td className="truncate py-0.5 pr-1">{id}</td>
                  {on.map((x, h) => (
                    <td key={h} className="p-px">
                      <div className={cn('h-4 rounded-sm', x ? 'bg-[#16a34a]' : 'bg-fg/10')} title={`${hourLabel(h)}: ${x ? 'on' : 'off'}`} />
                    </td>
                  ))}
                  <td className="text-right tabular-nums">
                    {plan.startsBefore.get(id) ?? '–'} → {plan.startsAfter.get(id)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {[...plan.after.tankEnd].map(([id, t]) => (
            <span key={id} className="text-fg-soft">
              {id}: lowest {t.low.toFixed(1)} {us ? 'ft' : 'm'}, starts the day at {t.start.toFixed(1)} and ends at {t.end.toFixed(1)}.
            </span>
          ))}
          <div>
            <Button
              size="sm"
              onClick={() => {
                const sched = plan.schedule
                props.onApply(scheduleText(props.text, model, sched), `Pumps now run on a daily schedule (${[...sched.keys()].join(', ')}). Undo puts the old controls back.`)
              }}
            >
              Apply the schedule
            </Button>
          </div>
          <span className="text-muted">Written as clock-time controls in [CONTROLS], so EPANET and its GUI run it too. Cost is worked out from flow, pump head and efficiency each hour.</span>
        </section>
      )}
    </div>
  )
}
