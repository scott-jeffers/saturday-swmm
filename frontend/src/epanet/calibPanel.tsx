/**
 * Calibration panel: load field readings, see how the run compares at each
 * place, and fit pipe roughness to them.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Loader2, Target, Upload } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { EpanetOut } from './out'
import { fmt } from './colors'
import { runEpanet, runMany } from './engine/run'
import { download, toCsv } from './analysis'
import type { Overlay } from './critPanel'
import { CAL_VARS, compare, factorMap, fitRoughness, parseReadings, pipeGroups, readingsCsv, scaleRoughness, simulated, type CalVar, type Reading } from './calibration'

const DIVERGE = ['#2166ac', '#67a9cf', '#d1e5f0', '#f7f7f7', '#fddbc7', '#ef8a62', '#b2182b']

export function CalibPanel(props: {
  model: EpModel
  text: string
  out: EpanetOut
  us: boolean
  flowUnit: string
  /** The readings file's text, kept by the page so it survives closing the panel. */
  source: { name: string; text: string; fallback: CalVar } | null
  setSource: (s: { name: string; text: string; fallback: CalVar } | null) => void
  setOverlay: (o: Overlay) => void
  onApply: (text: string, note: string) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
}) {
  const { model, out, source } = props
  const file = useRef<HTMLInputElement>(null)
  const unitOf = (v: CalVar) => (v === 'flow' ? props.flowUnit : v === 'pressure' ? out.pressureUnit : v === 'quality' ? out.unit('node', 'quality') : props.us ? 'ft' : 'm')
  const parsed = useMemo(() => (source ? parseReadings(source.text, model, source.fallback) : null), [source, model])
  const readings = parsed?.readings ?? []
  const fit = useMemo(() => (readings.length ? compare(model, out, readings) : null), [readings, model, out])
  const [pick, setPick] = useState<string | null>(null)
  const loc = fit?.locations.find((l) => `${l.variable}:${l.id}` === pick) ?? null
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ factors: Record<string, number>; before: number; after: number } | null>(null)
  const groups = useMemo(() => pipeGroups(model, props.us), [model, props.us])
  const abort = useRef<AbortController | null>(null)
  useEffect(() => setResult(null), [props.text, source])

  // Map: each place with readings, coloured by its mean error (run minus readings).
  useEffect(() => {
    if (!fit?.locations.length) return props.setOverlay(null)
    const nodes = new Map<string, number>()
    const links = new Map<string, number>()
    let m = 0
    for (const l of fit.locations) {
      ;(l.variable === 'flow' ? links : nodes).set(l.id, l.meanError)
      m = Math.max(m, Math.abs(l.meanError))
    }
    m = Math.max(m, 1e-6) * 1.0001
    const edges = [-m, -0.5 * m, -0.2 * m, -0.05 * m, 0.05 * m, 0.2 * m, 0.5 * m, m]
    const coloring = (unit: string) => ({ range: [-m, m] as [number, number], abs: false, unit, label: 'model minus readings, mean', scale: { mode: 'classes' as const, edges, colors: DIVERGE }, missing: '#c4c4c4' })
    props.setOverlay({
      nodes: nodes.size ? { values: nodes, coloring: coloring(fit.locations.find((l) => l.variable !== 'flow')?.variable === 'pressure' ? out.pressureUnit : '') } : undefined,
      links: links.size ? { values: links, coloring: coloring(props.flowUnit) } : undefined,
      outline: { nodes: new Set(nodes.keys()), links: new Set(links.keys()) },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps

  const readFile = async (f: File) => {
    props.setSource({ name: f.name, text: await f.text(), fallback: source?.fallback ?? 'pressure' })
    setPick(null)
  }

  // Made-up readings: the same model with smoother pipes (C x 1.25), pressures every 3 hours at a
  // spread of junctions and tank levels, rounded like gauges are. Fitting should land near 1.25.
  const sample = async () => {
    setBusy('Making sample readings…')
    setError(null)
    const r = await runEpanet(scaleRoughness(props.text, factorMap(groups, Object.fromEntries(groups.map((g) => [g.id, 1.25])))))
    setBusy(null)
    if (!r.ok) return setError(r.error)
    const o = new EpanetOut(r.run.outBuf!)
    const junctions = [...model.nodes.values()].filter((n) => n.kind === 'junction').map((n) => n.id)
    const step = Math.max(1, Math.floor(junctions.length / 10))
    const ids = junctions.filter((_, i) => i % step === 0).slice(0, 10)
    const tanks = [...model.nodes.values()].filter((n) => n.kind === 'tank').map((n) => n.id)
    const hours = Array.from({ length: Math.floor(out.duration / 3600 / 3) + 1 }, (_, i) => i * 3).filter((h) => h * 3600 <= Math.min(out.duration, 72 * 3600))
    const rs: Reading[] = []
    for (const id of ids) for (const h of hours) rs.push({ id, variable: 'pressure', hours: h, value: 0 })
    for (const id of tanks) for (const h of hours) rs.push({ id, variable: 'level', hours: h, value: 0 })
    for (const x of rs) x.value = Math.round(simulated(model, o, x) * 2) / 2
    props.setSource({ name: 'Sample readings (made up)', text: readingsCsv(rs.filter((x) => Number.isFinite(x.value))), fallback: 'pressure' })
  }

  const runFit = async () => {
    setError(null)
    setResult(null)
    const ac = new AbortController()
    abort.current = ac
    setBusy('Fitting…')
    const solve = async (texts: string[]) => {
      const res: (EpanetOut | null)[] = texts.map(() => null)
      await runMany(texts.length, (i) => texts[i], (i, r) => (res[i] = r.ok ? new EpanetOut(r.run.outBuf!) : null), ac.signal)
      return res
    }
    try {
      const r = await fitRoughness(props.text, model, readings, groups, solve, (d, t) => setBusy(`Fitting: ${d} of ${t} runs`), ac.signal)
      if (!ac.signal.aborted) setResult(r)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const apply = () => {
    if (!result) return
    const note = `Roughness fitted to ${source?.name ?? 'readings'}: ${groups.map((g) => `${g.label} ×${result.factors[g.id]}`).join(', ')}.`
    props.onApply(scaleRoughness(props.text, factorMap(groups, result.factors)), note)
  }

  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const changed = result && groups.some((g) => result.factors[g.id] !== 1)
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="calib-panel">
      <div className="flex items-start gap-2">
        <Target className="mt-0.5 h-4 w-4 text-accent" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Calibrate to field readings</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">
            A CSV of <code>ID, time (h), value</code> (and optionally the variable), or an EPANET calibration file. Values in {out.pressureUnit}, {props.flowUnit}, {props.us ? 'ft' : 'm'}.
          </p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
          <Upload className="h-3.5 w-3.5" /> Readings file…
        </Button>
        <button type="button" className="text-[12px] text-accent hover:underline" onClick={() => void sample()} disabled={!!busy}>
          Try with made-up readings
        </button>
        <input
          ref={file}
          type="file"
          accept=".csv,.txt,.dat,.tsv"
          className="hidden"
          aria-label="Readings file"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void readFile(f)
            e.target.value = ''
          }}
        />
      </div>
      {source && (
        <div className="flex flex-col gap-1 text-[12.5px]">
          <span>
            <span className="font-medium">{source.name}</span>: {readings.length} readings at {fit?.locations.length ?? 0} places
            {parsed?.unknown.length ? <span className="text-danger">; {parsed.unknown.length} IDs aren’t in the model ({parsed.unknown.slice(0, 5).join(', ')})</span> : null}
          </span>
          <label className="flex items-center gap-2 text-fg-soft">
            Lines that don’t say are
            <select className="h-7 rounded-md border border-border-strong bg-elevated px-1" value={source.fallback} onChange={(e) => props.setSource({ ...source, fallback: e.target.value as CalVar })} aria-label="Variable of unnamed readings">
              {CAL_VARS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {busy && (
        <div className="flex items-center gap-2 text-[12.5px] text-fg-soft">
          <Loader2 className="h-4 w-4 animate-spin" /> {busy}
          {busy.startsWith('Fitting') && (
            <button type="button" className="ml-auto text-accent hover:underline" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          )}
        </div>
      )}
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}

      {fit && fit.locations.length > 0 && (
        <>
          <section className="rounded-lg border border-border p-3 text-[12.5px]">
            {Object.entries(fit.rmse).map(([v, e]) => (
              <div key={v}>
                {CAL_VARS.find((x) => x.id === v)?.label}: typical error <span className="font-semibold">{fmt(e)} {unitOf(v as CalVar)}</span> (RMS)
              </div>
            ))}
            {Number.isFinite(fit.correlation) && <div className="text-fg-soft">Correlation between means: {fit.correlation.toFixed(3)}</div>}
          </section>

          <section className="rounded-lg border border-border p-3 text-[12.5px]">
            <h3 className={h3}>Fit pipe roughness</h3>
            <p className="m-0 mb-2 text-fg-soft">
              Scales the roughness of {groups.map((g) => `${g.pipes.length} pipes ${g.label.toLowerCase()}`).join(', ')} to bring the run closest to the readings.
            </p>
            {!result && (
              <Button size="sm" onClick={() => void runFit()} disabled={!!busy || !groups.length}>
                <Target className="h-3.5 w-3.5" /> Fit roughness
              </Button>
            )}
            {result && (
              <>
                <table className="mb-2 w-full">
                  <tbody>
                    {groups.map((g) => (
                      <tr key={g.id}>
                        <td className="py-0.5 text-muted">{g.label}</td>
                        <td className="py-0.5 text-right tabular-nums">×{result.factors[g.id]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="m-0 mb-2">
                  {changed ? (
                    <>
                      Misfit down <span className="font-semibold">{Math.round((1 - result.after / result.before) * 100)}%</span>.
                    </>
                  ) : (
                    'The roughness as it is already fits best.'
                  )}
                </p>
                {changed && (
                  <Button size="sm" onClick={apply}>
                    Apply to the model
                  </Button>
                )}
              </>
            )}
          </section>

          {loc && (
            <section>
              <h3 className={h3}>
                {CAL_VARS.find((v) => v.id === loc.variable)?.label} at {loc.id} ({unitOf(loc.variable)})
              </h3>
              <div className="h-[150px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                    <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                    <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} allowDuplicatedCategory={false} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} width={48} tickFormatter={(v: number) => String(Number(v.toPrecision(3)))} />
                    <Tooltip formatter={(v) => fmt(Number(v))} labelFormatter={(h) => `${Number(h).toFixed(2)} h`} contentStyle={{ fontSize: 12 }} />
                    <Line
                      name="Model"
                      data={Array.from({ length: out.periods }, (_, p) => ({ t: out.time(p) / 3600, v: simulated(model, out, { id: loc.id, variable: loc.variable, hours: out.time(p) / 3600, value: 0 }) }))}
                      dataKey="v"
                      dot={false}
                      stroke="var(--color-accent)"
                      strokeWidth={2}
                      isAnimationActive={false}
                    />
                    <Line name="Reading" data={loc.points.map((p) => ({ t: p.hours, v: p.obs }))} dataKey="v" stroke="none" dot={{ r: 3, fill: '#b2182b', stroke: '#b2182b' }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="m-0 text-center text-[11px] text-muted">Hours. Line: model. Dots: readings.</p>
            </section>
          )}

          <section>
            <div className="mb-1.5 flex items-center">
              <h3 className={h3}>Places, worst first</h3>
              <button
                type="button"
                className="ml-auto text-[12px] text-accent hover:underline"
                onClick={() =>
                  download(
                    'calibration.csv',
                    toCsv([
                      ['ID', 'Variable', 'Readings', 'Mean reading', 'Mean model', 'Mean error', 'RMS error', 'Unit'],
                      ...fit.locations.map((l) => [l.id, l.variable, l.n, l.meanObs, l.meanSim, l.meanError, l.rmse, unitOf(l.variable)]),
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
                  <th className="py-1 font-normal">Place</th>
                  <th className="py-1 text-right font-normal">Mean error</th>
                  <th className="py-1 text-right font-normal">RMS</th>
                </tr>
              </thead>
              <tbody>
                {[...fit.locations]
                  .sort((a, b) => b.rmse - a.rmse)
                  .map((l) => {
                    const k = `${l.variable}:${l.id}`
                    return (
                      <tr
                        key={k}
                        className={cn('cursor-pointer border-t border-border hover:bg-fg/[0.04]', pick === k && 'bg-accent/10')}
                        onClick={() => setPick(k)}
                        onDoubleClick={() => props.onPick({ kind: l.variable === 'flow' ? 'link' : 'node', id: l.id })}
                        title="Click for the chart, double-click to inspect"
                      >
                        <td className="py-1">
                          {l.id} <span className="text-muted">{l.variable === 'pressure' ? '' : l.variable}</span>
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {l.meanError > 0 ? '+' : ''}
                          {fmt(l.meanError)} {unitOf(l.variable)}
                        </td>
                        <td className="py-1 text-right tabular-nums">{fmt(l.rmse)}</td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  )
}
