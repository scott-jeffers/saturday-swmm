/**
 * Pressure and leakage: the run's flow balance (who got the water, how much
 * leaked, how much demand went unmet), the PDA switch, a leakage fit to a
 * target share, and a "lower pressure" what-if that runs on a copy.
 */
import { useMemo, useState } from 'react'
import { Droplets, Loader2 } from 'lucide-react'
import { Button } from '../components/ui'
import { runEpanet } from './engine/run'
import type { EpModel } from './inp'
import { balanceCfs, fitLeakArea, leakShare, lowerPressure, readBalance, readDemandModel, readLeakArea, setDemandModel, setLeakage, type Balance } from './pressure'

const solve = async (t: string): Promise<Balance | null> => {
  const r = await runEpanet(t)
  return r.ok ? readBalance(r.run.rptText) : null
}

export function PressurePanel(props: { model: EpModel; text: string; rpt: string; us: boolean; flowUnit: string; onApply: (text: string, note: string) => void; onClose: () => void }) {
  const { model, us } = props
  const units = (model.options.UNITS ?? 'GPM').toUpperCase()
  const show = (b: Balance | null) => (b && us ? balanceCfs(b, units) : b)
  const bal = useMemo(() => show(readBalance(props.rpt)), [props.rpt, units, us]) // eslint-disable-line react-hooks/exhaustive-deps
  const dm = useMemo(() => readDemandModel(model), [model])
  const area = useMemo(() => readLeakArea(props.text), [props.text])
  const pu = us ? 'psi' : 'm'
  const [pda, setPda] = useState(dm.pda)
  const [minP, setMinP] = useState(dm.pda ? dm.min : 0)
  const [reqP, setReqP] = useState(dm.pda ? dm.req : us ? 20 : 14)
  const [target, setTarget] = useState(15)
  const [dp, setDp] = useState(us ? 10 : 7)
  const [busy, setBusy] = useState<string | null>(null)
  const [fit, setFit] = useState<{ area: number; share: number } | null>(null)
  const [what, setWhat] = useState<{
    before: Balance
    after: Balance
    changed: string
    text: string
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const f = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3))

  const doFit = async () => {
    setBusy('Fitting leak area… 0/14')
    setError(null)
    try {
      const r = await fitLeakArea(
        props.text,
        model,
        target / 100,
        async (t) => show(await solve(t)),
        14,
        (i) => setBusy(`Fitting leak area… ${i}/14`),
      )
      if (!r.area) throw new Error('The model wouldn’t run with leakage.')
      setFit(r)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const doWhatIf = async () => {
    setBusy('Running both…')
    setError(null)
    try {
      const low = lowerPressure(props.text, model, dp, us)
      const [a, b] = await Promise.all([solve(props.text), solve(low.text)])
      if (!a || !b) throw new Error('One of the runs failed.')
      setWhat({
        before: show(a)!,
        after: show(b)!,
        changed: low.changed,
        text: low.text,
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const inp = 'h-7 w-16 rounded-md border border-border-strong bg-elevated px-1'
  const row = (label: string, v: number, extra?: string) => (
    <tr className="border-t border-border">
      <td className="py-1">{label}</td>
      <td className="py-1 text-right tabular-nums">
        {f(v)} {props.flowUnit}
      </td>
      <td className="py-1 pl-2 text-right text-muted tabular-nums">{extra ?? ''}</td>
    </tr>
  )
  const pct = (v: number, of: number) => (of > 0 ? `${((v / of) * 100).toFixed(1)}%` : '')
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="pressure-panel">
      <div className="flex items-start gap-2">
        <Droplets className="mt-0.5 h-4 w-4 shrink-0 text-[#0ea5e9]" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Pressure and leakage</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">Where the water went over the whole run (average flows), with EPANET 2.3’s pressure-driven demand and pipe leakage.</p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>

      <section>
        <h3 className={h3}>Flow balance</h3>
        {bal ? (
          <table className="w-full text-[12.5px]" data-testid="balance">
            <tbody>
              {row('Supplied', bal.inflow)}
              {row('To customers', bal.consumer, pct(bal.consumer, bal.inflow))}
              {row('Leaked', bal.leakage, pct(bal.leakage, bal.inflow))}
              {bal.emitter > 0 && row('Emitters', bal.emitter, pct(bal.emitter, bal.inflow))}
              {bal.deficit > 0 && row('Asked for but not met', bal.deficit)}
            </tbody>
          </table>
        ) : (
          <p className="m-0 text-[12.5px] text-muted">Run the model to see it.</p>
        )}
        {bal && bal.deficit > 0 && <p className="m-0 mt-1 text-[12.5px] text-[#b45309]">Some customers got less than they asked for because pressure was too low.</p>}
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
        <h3 className={h3}>Demand model</h3>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={pda} onChange={(e) => setPda(e.target.checked)} aria-label="Pressure-driven demand" />
          Pressure-driven (customers get less when pressure is low)
        </label>
        {pda && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              None below
              <input type="number" min={0} className={inp} value={minP} onChange={(e) => setMinP(Number(e.target.value) || 0)} aria-label="Minimum pressure" />
              {pu}
            </label>
            <label className="flex items-center gap-1">
              full at
              <input type="number" min={0} className={inp} value={reqP} onChange={(e) => setReqP(Number(e.target.value) || 0)} aria-label="Required pressure" />
              {pu}
            </label>
          </div>
        )}
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={pda === dm.pda && (!pda || (minP === dm.min && reqP === dm.req))}
            onClick={() => {
              if (pda && reqP <= minP) return setError('Full pressure must be above the minimum.')
              setError(null)
              props.onApply(
                setDemandModel(props.text, {
                  pda,
                  min: minP,
                  req: reqP,
                  exp: dm.exp,
                }),
                pda ? `Demands now depend on pressure (none below ${minP} ${pu}, full at ${reqP} ${pu}).` : 'Demands no longer depend on pressure.',
              )
            }}
          >
            Apply
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
        <h3 className={h3}>Leakage</h3>
        <span className="text-fg-soft">
          {area > 0 ? `Every pipe leaks through ${Number(area.toPrecision(3))} mm² per 100 ${us ? 'ft' : 'm'}.` : 'No leakage in the model yet.'} Leaks grow with pressure, so lower pressure means less
          lost water.
        </span>
        <label className="flex items-center gap-2">
          Lose
          <input type="number" min={1} max={60} className={inp} value={target} onChange={(e) => setTarget(Math.min(60, Math.max(1, Number(e.target.value) || target)))} aria-label="Leakage target" />%
          of the water to leaks
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void doFit()}>
            Find the leak size
          </Button>
          {fit && (
            <Button
              size="sm"
              onClick={() => {
                setFit(null)
                props.onApply(
                  setLeakage(props.text, model, fit.area),
                  `Added leakage on every pipe: ${Number(fit.area.toPrecision(3))} mm² per 100 ${us ? 'ft' : 'm'} (${(fit.share * 100).toFixed(1)}% lost).`,
                )
              }}
            >
              Add {Number(fit.area.toPrecision(3))} mm² leaks ({(fit.share * 100).toFixed(1)}%)
            </Button>
          )}
          {area > 0 && (
            <Button size="sm" variant="ghost" onClick={() => props.onApply(setLeakage(props.text, model, 0), 'Removed leakage.')}>
              Remove leakage
            </Button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
        <h3 className={h3}>What if pressure were lower?</h3>
        <label className="flex items-center gap-2">
          Lower by
          <input type="number" min={1} className={inp} value={dp} onChange={(e) => setDp(Math.max(1, Number(e.target.value) || dp))} aria-label="Pressure drop" />
          {pu}
        </label>
        <div>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void doWhatIf()}>
            Compare
          </Button>
        </div>
        {what && (
          <>
            <span className="text-muted">{what.changed}. Runs on a copy; the model isn’t changed.</span>
            <table className="w-full text-[12.5px]" data-testid="whatif">
              <thead>
                <tr className="text-muted">
                  <th />
                  <th className="text-right font-normal">Now</th>
                  <th className="text-right font-normal">Lower</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ['Leaked', what.before.leakage, what.after.leakage],
                    ['Unmet demand', what.before.deficit, what.after.deficit],
                    ['Supplied', what.before.inflow, what.after.inflow],
                  ] as const
                ).map(([k, a, b]) => (
                  <tr key={k} className="border-t border-border">
                    <td className="py-1">{k}</td>
                    <td className="py-1 text-right tabular-nums">{f(a)}</td>
                    <td className="py-1 text-right tabular-nums">{f(b)}</td>
                  </tr>
                ))}
                <tr className="border-t border-border">
                  <td className="py-1">Leak share</td>
                  <td className="py-1 text-right tabular-nums">{(leakShare(what.before) * 100).toFixed(1)}%</td>
                  <td className="py-1 text-right tabular-nums">{(leakShare(what.after) * 100).toFixed(1)}%</td>
                </tr>
              </tbody>
            </table>
            <span className="text-muted">Flows in {props.flowUnit}.</span>
            <div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setWhat(null)
                  props.onApply(what.text, `${what.changed}.`)
                }}
              >
                Keep the lower pressure
              </Button>
            </div>
          </>
        )}
      </section>
      {busy && (
        <p className="m-0 flex items-center gap-2 text-[12.5px] text-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
        </p>
      )}
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}
    </div>
  )
}
