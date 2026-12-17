/**
 * Surge (water hammer): pick what happens, run the transient solver from an
 * EPANET time, and see the worst pressures on the map, the wave played back
 * and a graph at any node.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Download, Pause, Play } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { download, toCsv } from './analysis'
import { fmt, type Coloring } from './colors'
import type { Overlay } from './critPanel'
import { runEpanet } from './engine/run'
import { freezeAt, withFire } from './fireflow'
import { curvePoints } from './graphData'
import { modelFlowUnits, type EpModel } from './inp'
import { TO_CFS } from './labels'
import { clock, EpanetOut } from './out'
import {
  flowFromModel,
  fmtDt,
  framePressures,
  joukowsky,
  pressureSeries,
  pumpInertia,
  pumpKw,
  pumpShutoffs,
  steadyFrom,
  summarizeSurge,
  surgeReport,
  surgeRows,
  toPressure,
  VALVE_TYPES,
  WAVE_SPEEDS,
  type SurgeEvent,
  type SurgeReport,
  type SurgeResult,
  type SurgeSummary,
  type ValveType,
} from './surge'
import { runSurge } from './surgeRun'
import type { SurgeWorkerRequest } from './surge.worker'

type What = 'trip' | 'close' | 'hydrant-shut' | 'hydrant-open'
type Show = 'lowest' | 'highest' | 'wave'
type Sel = { kind: 'node' | 'link'; id: string } | null

const WHATS: { id: What; label: string }[] = [
  { id: 'trip', label: 'A pump loses power' },
  { id: 'close', label: 'A valve or pipe closes' },
  { id: 'hydrant-shut', label: 'A flowing hydrant is shut' },
  { id: 'hydrant-open', label: 'A hydrant is opened' },
]

/** Pressure classes for the map: below zero, low, fine, high, over the pipe rating. */
export function surgeScale(us: boolean, rating: number): { coloring: Omit<Coloring, 'label'>; names: string[] } {
  const e = us ? [-15, 0, 20, 35, 80, rating, rating * 4] : [-10.5, 0, 14, 25, 56, rating, rating * 4]
  const u = us ? 'psi' : 'm'
  const names = ['Below 0: vapour risk', `0–${e[2]} ${u}`, `${e[2]}–${e[3]} ${u}`, `${e[3]}–${e[4]} ${u}`, `${e[4]}–${rating} ${u}`, `Over ${rating} ${u} (pipe rating)`]
  return {
    coloring: { range: [e[0], e[e.length - 1]], abs: false, unit: u, scale: { mode: 'classes', edges: e, colors: ['#67001f', '#d6302b', '#f39b2e', '#8fcf8c', '#3b8fd0', '#6a1b9a'] }, names },
    names,
  }
}

export function SurgePanel(props: {
  model: EpModel
  text: string
  out: EpanetOut
  us: boolean
  period: number
  selected: Sel
  setOverlay: (o: Overlay) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
  modelName: string
  /** The run on show (for the Profile envelope and the Report), or null. */
  onResult?: (r: { res: SurgeResult; label: string; report: SurgeReport } | null) => void
}) {
  const { model, out, us } = props
  const pu = us ? 'psi' : 'm'
  const fu = out.flowUnit
  const pumps = useMemo(() => [...model.links.values()].filter((l) => l.kind === 'pump').map((l) => l.id), [model])
  const linkIds = useMemo(() => [...model.links.values()].filter((l) => l.kind !== 'pump').map((l) => l.id), [model])
  const junctions = useMemo(() => [...model.nodes.values()].filter((n) => n.kind === 'junction').map((n) => n.id), [model])

  const [what, setWhat] = useState<What>(pumps.length ? 'trip' : 'close')
  const [target, setTarget] = useState('')
  const [startP, setStartP] = useState(props.period)
  const [at, setAt] = useState(1)
  const [over, setOver] = useState(5)
  const [valve, setValve] = useState<ValveType>('gate')
  const [checkValve, setCheckValve] = useState(true)
  const [inertia, setInertia] = useState('')
  const [hydrantQ, setHydrantQ] = useState(us ? 2.23 : 63)
  const [material, setMaterial] = useState('di')
  const [speed, setSpeed] = useState(us ? 4000 : 1200)
  const [duration, setDuration] = useState(60)
  const [rating, setRating] = useState(us ? 150 : 105)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [run, setRun] = useState<{ res: SurgeResult; sum: SurgeSummary; label: string; input: SurgeWorkerRequest[number]; start: string } | null>(null)
  const [fixes, setFixes] = useState<{ label: string; res: SurgeResult }[]>([])
  const [pick, setPick] = useState(-1)
  const [vesselAt, setVesselAt] = useState('')
  const [vesselSize, setVesselSize] = useState(us ? 300 : 8)
  const [show, setShow] = useState<Show>('lowest')
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  // Clicking the map picks the element the event happens at.
  const sel = props.selected
  useEffect(() => {
    if (!sel) return
    const l = sel.kind === 'link' ? model.links.get(sel.id) : null
    const n = sel.kind === 'node' ? model.nodes.get(sel.id) : null
    if (l?.kind === 'pump') {
      setWhat('trip')
      setTarget(l.id)
    } else if (l && (what === 'close' || what === 'trip')) {
      setWhat('close')
      setTarget(l.id)
    } else if (n?.kind === 'junction' && what.startsWith('hydrant') && !run) setTarget(n.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.kind, sel?.id])
  // A sensible first target: a pump that runs at the start time.
  useEffect(() => {
    if (target) return
    if (what === 'trip') {
      const st = steadyFrom(out, startP)
      setTarget(pumps.find((p) => (st.flow.get(p) ?? 0) > 1e-6) ?? pumps[0] ?? '')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [what])

  const steady = useMemo(() => steadyFrom(out, startP), [out, startP])
  const tl = model.links.get(target)
  const tn = model.nodes.get(target)
  const valid = what === 'trip' ? tl?.kind === 'pump' : what === 'close' ? !!tl && tl.kind !== 'pump' : tn?.kind === 'junction'
  const pumpQ = what === 'trip' && tl ? (steady.flow.get(tl.id) ?? 0) : 0
  const pumpHead = what === 'trip' && tl ? (steady.head.get(tl.to) ?? 0) - (steady.head.get(tl.from) ?? 0) : 0
  const autoInertia = pumpQ > 0 ? pumpInertia(pumpKw(pumpQ, pumpHead, us), us) : 0
  // Joukowsky for the pipe or valve closing: a feel for the size of it before running.
  const hint = useMemo(() => {
    if (what !== 'close' || !tl) return null
    const q = steady.flow.get(tl.id) ?? 0
    const d = Number(tl.attrs.Diameter) / (us ? 12 : 1000)
    if (!(d > 0)) return null
    const v = Math.abs(q) / ((Math.PI * d * d) / 4)
    const L = Number(tl.attrs.Length)
    return { v, dp: toPressure(joukowsky(speed, v, us), us), twoLa: tl.kind === 'pipe' && L > 0 ? (2 * L) / speed : null }
  }, [what, tl, steady, speed, us])

  const go = async () => {
    setError(null)
    setPlaying(false)
    const ac = new AbortController()
    abort.current = ac
    setBusy(0)
    try {
      let st = steady
      const events: SurgeEvent[] = []
      const q = flowFromModel(hydrantQ, out)
      if (what === 'trip') events.push({ kind: 'trip', link: target, at, checkValve, inertia: Number(inertia) > 0 ? Number(inertia) : undefined })
      else if (what === 'close') events.push({ kind: 'close', link: target, at, over, valve })
      else if (what === 'hydrant-open') events.push({ kind: 'demand', node: target, at, over, from: 0, to: q })
      else {
        // The hydrant flows at the start: solve EPANET with it first.
        // withFire takes the model's own units (GPM etc.); the panel shows cfs for US models.
        const qModel = us ? hydrantQ / (TO_CFS[modelFlowUnits(model)] ?? 1) : hydrantQ
        const frozen = withFire(freezeAt(props.text, model, out, startP), model, target, qModel)
        const r = await runEpanet(frozen)
        if (!r.ok) throw new Error(`EPANET couldn’t solve the network with the hydrant open: ${r.error}`)
        st = steadyFrom(new EpanetOut(r.run.outBuf!), 0)
        events.push({ kind: 'demand', node: target, at, over, from: q, to: 0 })
      }
      const shutoff = pumpShutoffs(model, (id) => curvePoints(props.text, id))
      const input = { model, steady: st, us, events, waveSpeed: speed, duration, shutoff }
      const [res] = await runSurge([input], (s) => setBusy(s), ac.signal)
      const what0 = WHATS.find((w) => w.id === what)!.label.replace(/^An? /, '')
      const label = `${what0.charAt(0).toUpperCase()}${what0.slice(1)}: ${target}`
      const sum0 = summarizeSurge(res, model, rating)
      setRun({ res, sum: sum0, label, input, start: `EPANET at ${clock(out.time(startP))} h` })
      setFixes([])
      setPick(-1)
      const tlink = model.links.get(target)
      setVesselAt(what === 'trip' && tlink ? tlink.to : ((sum0.below.length ? sum0.lowest?.id : sum0.highest?.id) ?? ''))
      setFrame(0)
      setShow('lowest')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  // Re-check the rating without re-running.
  const sum = useMemo(() => (run ? summarizeSurge(run.res, model, rating) : null), [run, model, rating])
  // The run on the map: the base, or a fix picked from the table.
  const shown = run ? (pick >= 0 && fixes[pick] ? fixes[pick] : run) : null
  const sumS = useMemo(() => (shown ? summarizeSurge(shown.res, model, rating) : null), [shown, model, rating])
  const fixSums = useMemo(() => fixes.map((f) => ({ label: f.label, sum: summarizeSurge(f.res, model, rating) })), [fixes, model, rating])
  useEffect(() => {
    if (!run || !sum || !shown) return props.onResult?.(null)
    props.onResult?.({ res: shown.res, label: shown === run ? run.label : `${run.label}, ${shown.label}`, report: surgeReport(run.label, run.start, run.res, sum, rating, fixSums) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, shown, sum, fixSums, rating])

  /** Re-run the same event with changes, side by side. */
  const tryFixes = async (variants: { label: string; change: (i: SurgeWorkerRequest[number]) => SurgeWorkerRequest[number] }[]) => {
    if (!run) return
    setError(null)
    setPlaying(false)
    const ac = new AbortController()
    abort.current = ac
    setBusy(0)
    try {
      const res = await runSurge(
        variants.map((v) => v.change(run.input)),
        (s) => setBusy(s),
        ac.signal,
      )
      const added = variants.map((v, i) => ({ label: v.label, res: res[i] }))
      setFixes((f) => [...f.filter((x) => !added.some((a) => a.label === x.label)), ...added])
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const ev0 = run?.input.events[0]
  const slower = () => {
    if (!ev0 || ev0.kind === 'trip') return
    const base = ev0.over
    const overs = base > 0 ? [2, 4, 8].map((k) => base * k) : [2, 5, 10, 30]
    void tryFixes(overs.map((o) => ({ label: `Over ${o.toLocaleString()} s`, change: (i) => ({ ...i, duration: Math.max(i.duration, ev0.at + o + 20), events: [{ ...ev0, over: o }] }) })))
  }
  const flywheel = () => {
    if (!ev0 || ev0.kind !== 'trip') return
    const l = model.links.get(ev0.link)
    const q = l ? (run!.input.steady.flow.get(l.id) ?? 0) : 0
    const h = l ? (run!.input.steady.head.get(l.to) ?? 0) - (run!.input.steady.head.get(l.from) ?? 0) : 0
    const i0 = ev0.inertia ?? pumpInertia(pumpKw(q, h, us), us)
    void tryFixes([3, 10, 30].map((k) => ({ label: `Flywheel, ${k}× inertia`, change: (i) => ({ ...i, events: [{ ...ev0, inertia: i0 * k }] }) })))
  }
  const vessel = () => {
    if (!model.nodes.has(vesselAt)) return setError(`There’s no node ${vesselAt} for the air vessel.`)
    const v = vesselSize
    void tryFixes([{ label: `Air vessel ${v.toLocaleString()} ${us ? 'ft³' : 'm³'} at ${vesselAt}`, change: (i) => ({ ...i, vessels: [...(i.vessels ?? []), { node: vesselAt, volume: v }] }) }])
  }

  // Paint the map.
  const scale = useMemo(() => surgeScale(us, rating), [us, rating])
  useEffect(() => {
    if (!shown) return props.setOverlay(null)
    const r = shown.res
    const nodes = new Map<string, number>()
    const links = new Map<string, number>()
    if (show === 'wave') {
      const fp = framePressures(r, frame)
      fp.forEach((v, id) => model.nodes.get(id)?.kind === 'junction' && nodes.set(id, v))
      for (const l of model.links.values()) {
        const a = fp.get(l.from)
        const b = fp.get(l.to)
        const ka = model.nodes.get(l.from)?.kind === 'junction'
        const kb = model.nodes.get(l.to)?.kind === 'junction'
        const vals = [ka ? a : undefined, kb ? b : undefined].filter((x): x is number => x != null)
        if (vals.length) links.set(l.id, Math.min(...vals))
      }
    } else {
      r.nodeIds.forEach((id, i) => {
        if (model.nodes.get(id)?.kind !== 'junction') return
        nodes.set(id, toPressure((show === 'lowest' ? r.hMin[i] : r.hMax[i]) - r.elevation[i], us))
      })
      r.pipes.forEach((p, id) => links.set(id, toPressure(show === 'lowest' ? p.pMin : p.pMax, us)))
    }
    const label = show === 'wave' ? `pressure at ${r.frameTimes[frame]?.toFixed(2) ?? 0} s` : show === 'lowest' ? 'lowest pressure during the surge' : 'highest pressure during the surge'
    props.setOverlay({ nodes: { values: nodes, coloring: { ...scale.coloring, label } }, links: { values: links, coloring: { ...scale.coloring, label } } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, show, frame, scale])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps

  // Play the wave: about 15 s for the whole run.
  const nFrames = shown?.res.frameTimes.length ?? 0
  useEffect(() => {
    if (!playing || !nFrames) return
    const step = Math.max(1, Math.round(nFrames / 300))
    const id = setInterval(() => {
      setFrame((f) => {
        if (f + step >= nFrames) {
          setPlaying(false)
          return nFrames - 1
        }
        return f + step
      })
    }, 50)
    return () => clearInterval(id)
  }, [playing, nFrames])

  // Graph at the clicked node, else the lowest one.
  const graphNode = sel?.kind === 'node' && run?.res.nodeIds.includes(sel.id) ? sel.id : (sum?.lowest?.id ?? null)
  const series = useMemo(() => (shown && graphNode ? pressureSeries(shown.res, graphNode) : null), [shown, graphNode])
  const baseSeries = useMemo(() => (run && shown !== run && graphNode ? pressureSeries(run.res, graphNode) : null), [run, shown, graphNode])
  const speedSeries = shown && ev0?.kind === 'trip' ? shown.res.pumpSpeed.get(ev0.link) : undefined

  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const field = 'flex flex-col gap-0.5 text-[12.5px]'
  const input = 'h-8 rounded-md border border-border-strong bg-elevated px-1.5'
  const t = (s: number) => `${fmt(s)} s`
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="surge-panel">
      <div className="flex items-start gap-2">
        <Activity className="mt-0.5 h-4 w-4 shrink-0 text-[#ff4f00]" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Surge (water hammer)</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">
            What a sudden change does to pressures in the first seconds to minutes, which EPANET’s hourly results can’t show. Click the map to pick where it happens.
          </p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3">
        <h3 className={h3}>What happens</h3>
        <label className={field}>
          <span className="text-fg-soft">Event</span>
          <select
            className={input}
            value={what}
            onChange={(e) => {
              setWhat(e.target.value as What)
              setTarget('')
            }}
            aria-label="Event"
          >
            {WHATS.map((w) => (
              <option key={w.id} value={w.id} disabled={w.id === 'trip' && !pumps.length}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          <span className="text-fg-soft">{what === 'trip' ? 'Pump' : what === 'close' ? 'Valve or pipe' : 'Hydrant (junction)'}</span>
          {what === 'trip' ? (
            <select className={input} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Pump">
              {pumps.map((p) => (
                <option key={p} value={p}>
                  {p}
                  {(steady.flow.get(p) ?? 0) > 1e-6 ? '' : ' (off at this time)'}
                </option>
              ))}
            </select>
          ) : (
            <>
              <input className={input} list="surge-targets" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Click the map or type an ID" aria-label="Where" />
              <datalist id="surge-targets">
                {(what === 'close' ? linkIds : junctions).slice(0, 5000).map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
            </>
          )}
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className={field}>
            <span className="text-fg-soft">Starts at, s</span>
            <input className={input} type="number" min={0} step={0.5} value={at} onChange={(e) => setAt(Math.max(0, Number(e.target.value) || 0))} aria-label="Starts at" />
          </label>
          {what !== 'trip' && (
            <label className={field}>
              <span className="text-fg-soft">{what === 'close' ? 'Closes over, s' : what === 'hydrant-open' ? 'Opens over, s' : 'Shuts over, s'}</span>
              <input className={input} type="number" min={0} step={0.5} value={over} onChange={(e) => setOver(Math.max(0, Number(e.target.value) || 0))} aria-label="Over" />
            </label>
          )}
          {what === 'trip' && (
            <label className={field}>
              <span className="text-fg-soft">Inertia, {us ? 'lb·ft²' : 'kg·m²'}</span>
              <input className={input} type="number" min={0} value={inertia} placeholder={autoInertia ? fmt(autoInertia) : 'auto'} onChange={(e) => setInertia(e.target.value)} aria-label="Inertia" />
            </label>
          )}
        </div>
        {what === 'close' && (
          <label className={field}>
            <span className="text-fg-soft">Valve type</span>
            <select className={input} value={valve} onChange={(e) => setValve(e.target.value as ValveType)} aria-label="Valve type">
              {VALVE_TYPES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {what === 'trip' && (
          <label className="flex items-center gap-2 text-[12.5px]">
            <input type="checkbox" checked={checkValve} onChange={(e) => setCheckValve(e.target.checked)} />
            Check valve on the pump
          </label>
        )}
        {what === 'trip' && pumpQ > 0 && (
          <p className="m-0 text-[12px] text-muted">
            Running {fmt(pumpQ)} {fu === 'cfs' ? 'cfs' : us ? 'cfs' : 'm³/s'} at {fmt(pumpHead)} {us ? 'ft' : 'm'}, about {fmt(pumpKw(pumpQ, pumpHead, us))} kW. Blank inertia uses Thorley’s estimate
            for that power.
          </p>
        )}
        {what === 'trip' && tl && pumpQ <= 1e-6 && <p className="m-0 text-[12px] text-[#b45309]">This pump is off at the start time; pick a time when it runs.</p>}
        {what.startsWith('hydrant') && (
          <label className={field}>
            <span className="text-fg-soft">Hydrant flow, {fu}</span>
            <input className={input} type="number" min={0} step={0.1} value={hydrantQ} onChange={(e) => setHydrantQ(Math.max(0, Number(e.target.value) || 0))} aria-label="Hydrant flow" />
          </label>
        )}
        {hint && (
          <p className="m-0 text-[12px] text-muted">
            {fmt(hint.v)} {us ? 'ft/s' : 'm/s'} in {target}: stopping it at once would add about {fmt(hint.dp)} {pu} (Joukowsky).
            {hint.twoLa != null && ` A wave crosses and returns in ${fmt(hint.twoLa)} s.`} Gate valves cut most of the flow in the last tenth of their stroke.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3">
        <h3 className={h3}>Settings</h3>
        <label className={field}>
          <span className="text-fg-soft">Starting state (EPANET time)</span>
          <select className={input} value={startP} onChange={(e) => setStartP(Number(e.target.value))} aria-label="Starting state">
            {Array.from({ length: out.periods }, (_, i) => (
              <option key={i} value={i}>
                {clock(out.time(i))} h{i === props.period ? ' (on the map now)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          <span className="text-fg-soft">Pipe material (wave speed)</span>
          <div className="flex gap-2">
            <select
              className={cn(input, 'flex-1')}
              value={material}
              onChange={(e) => {
                setMaterial(e.target.value)
                const w = WAVE_SPEEDS.find((x) => x.id === e.target.value)
                if (w) setSpeed(us ? w.ft : w.m)
              }}
              aria-label="Pipe material"
            >
              {WAVE_SPEEDS.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
              <option value="custom">Other</option>
            </select>
            <input
              className={cn(input, 'w-20')}
              type="number"
              min={100}
              value={speed}
              onChange={(e) => {
                setSpeed(Math.max(100, Number(e.target.value) || 100))
                setMaterial('custom')
              }}
              aria-label={`Wave speed, ${us ? 'ft/s' : 'm/s'}`}
            />
          </div>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className={field}>
            <span className="text-fg-soft">Run for, s</span>
            <input className={input} type="number" min={1} max={600} value={duration} onChange={(e) => setDuration(Math.min(600, Math.max(1, Number(e.target.value) || 1)))} aria-label="Run for" />
          </label>
          <label className={field}>
            <span className="text-fg-soft">Pipe rating, {pu}</span>
            <input className={input} type="number" min={1} value={rating} onChange={(e) => setRating(Math.max(1, Number(e.target.value) || 1))} aria-label="Pipe rating" />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="primary" onClick={() => void go()} disabled={!valid || busy != null}>
            Run surge
          </Button>
          {busy != null && (
            <>
              <div className="h-1.5 flex-1 overflow-hidden rounded bg-fg/10" role="progressbar" aria-valuenow={Math.round(busy * 100)}>
                <div className="h-full bg-[#ff4f00]" style={{ width: `${Math.round(busy * 100)}%` }} />
              </div>
              <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={() => abort.current?.abort()}>
                Stop
              </button>
            </>
          )}
        </div>
        {!valid && target && (
          <p className="m-0 text-[12px] text-[#b45309]">
            There’s no {what === 'trip' ? 'pump' : what === 'close' ? 'valve or pipe' : 'junction'} called {target}.
          </p>
        )}
        {error && <p className="m-0 text-[12px] text-danger">{error}</p>}
      </section>

      {run && sum && shown && sumS && (
        <section className="flex flex-col gap-3" data-testid="surge-results">
          <h3 className={cn(h3, 'mb-0')}>
            {run.label}
            {shown !== run && <span className="normal-case text-[#ff4f00]"> · {shown.label}</span>}
          </h3>
          <div className="grid grid-cols-2 gap-2 text-[12.5px]">
            <Verdict
              title="Lowest"
              value={sumS.lowest ? (sumS.lowest.p <= toPressure(-30, us) ? `Vapour (${fmt(sumS.lowest.p)} ${pu})` : `${fmt(sumS.lowest.p)} ${pu}`) : '—'}
              bad={!!sumS.lowest && sumS.lowest.p < 0}
              detail={sumS.lowest ? `at ${sumS.lowest.id}, ${t(sumS.lowest.t)}` : ''}
              onClick={sumS.lowest ? () => props.onPick({ kind: 'node', id: sumS.lowest!.id }) : undefined}
            />
            <Verdict
              title="Highest"
              value={sumS.highest ? `${fmt(sumS.highest.p)} ${pu}` : '—'}
              bad={!!sumS.highest && sumS.highest.p > rating}
              detail={sumS.highest ? `at ${sumS.highest.id}, ${t(sumS.highest.t)}` : ''}
              onClick={sumS.highest ? () => props.onPick({ kind: 'node', id: sumS.highest!.id }) : undefined}
            />
          </div>
          <p className="m-0 text-[12.5px]">
            {sumS.below.length ? `${sumS.below.length} junction${sumS.below.length === 1 ? '' : 's'} fall below 0 ${pu}` : `No junction falls below 0 ${pu}`}
            {'; '}
            {sumS.over.length ? `${sumS.over.length} go over the ${rating} ${pu} rating` : `none go over the ${rating} ${pu} rating`}. Biggest rise {fmt(sumS.rise)} {pu}, biggest drop {fmt(sumS.drop)}{' '}
            {pu}.
          </p>
          {(shown.res.cavities.nodes.size > 0 || shown.res.cavities.pipes.size > 0) && (
            <p className="m-0 rounded-md bg-danger/10 px-2 py-1.5 text-[12.5px] text-danger">
              The water column splits (vapour) at {shown.res.cavities.nodes.size} junction{shown.res.cavities.nodes.size === 1 ? '' : 's'} and in {shown.res.cavities.pipes.size} pipe
              {shown.res.cavities.pipes.size === 1 ? '' : 's'}. When it rejoins, the spike can burst pipes: this needs protection.
            </p>
          )}

          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <div className="flex gap-1 text-[12px]" role="tablist" aria-label="Map shows">
              {(['lowest', 'highest', 'wave'] as Show[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={show === s}
                  onClick={() => {
                    setShow(s)
                    if (s !== 'wave') setPlaying(false)
                  }}
                  className={cn('rounded-md px-2 py-1', show === s ? 'bg-fg/[0.08] font-medium' : 'text-muted hover:text-fg')}
                >
                  {s === 'lowest' ? 'Lowest' : s === 'highest' ? 'Highest' : 'Play the wave'}
                </button>
              ))}
            </div>
            {show === 'wave' && (
              <div className="flex items-center gap-2 text-[12px]">
                <button
                  type="button"
                  aria-label={playing ? 'Pause' : 'Play'}
                  className="grid h-7 w-7 place-items-center rounded-full bg-[#ff4f00] text-white"
                  onClick={() => {
                    if (!playing && frame >= nFrames - 1) setFrame(0)
                    setPlaying((p) => !p)
                  }}
                >
                  {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <input
                  type="range"
                  className="flex-1 accent-[#ff4f00]"
                  min={0}
                  max={Math.max(0, nFrames - 1)}
                  value={frame}
                  onChange={(e) => setFrame(Number(e.target.value))}
                  aria-label="Surge time"
                />
                <span className="w-14 text-right tabular-nums">{(shown.res.frameTimes[frame] ?? 0).toFixed(2)} s</span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]" data-testid="surge-fixes">
            <h3 className={cn(h3, 'mb-0')}>Try a fix</h3>
            <div className="flex flex-wrap gap-1.5">
              {ev0 && ev0.kind !== 'trip' && (
                <Button size="sm" onClick={slower} disabled={busy != null}>
                  {ev0.kind === 'close' ? 'Close slower' : 'Slower'}
                </Button>
              )}
              {ev0?.kind === 'trip' && (
                <Button size="sm" onClick={flywheel} disabled={busy != null}>
                  Flywheel
                </Button>
              )}
            </div>
            <div className="flex items-end gap-1.5">
              <label className="flex flex-1 flex-col gap-0.5">
                <span className="text-fg-soft">Air vessel at</span>
                <input className={cn(input, 'h-7')} list="surge-nodes" value={vesselAt} onChange={(e) => setVesselAt(e.target.value)} aria-label="Air vessel node" />
                <datalist id="surge-nodes">
                  {junctions.slice(0, 5000).map((id) => (
                    <option key={id} value={id} />
                  ))}
                </datalist>
              </label>
              <label className="flex w-[74px] flex-col gap-0.5">
                <span className="text-fg-soft">{us ? 'ft³' : 'm³'}</span>
                <input className={cn(input, 'h-7')} type="number" min={1} value={vesselSize} onChange={(e) => setVesselSize(Math.max(1, Number(e.target.value) || 1))} aria-label="Air vessel size" />
              </label>
              <Button size="sm" onClick={vessel} disabled={busy != null || !vesselAt}>
                Try
              </Button>
            </div>
            {fixes.length > 0 && (
              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr className="text-left text-muted">
                    <th className="py-1 font-medium" />
                    <th className="py-1 pl-2 text-right font-medium">Lowest</th>
                    <th className="py-1 pl-2 text-right font-medium">Highest</th>
                    <th className="py-1 pl-2 text-right font-medium" title={`Junctions below 0 ${pu}`}>
                      &lt;0
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[{ label: 'As set up', sum }, ...fixSums].map((f, i) => {
                    const ok = f.sum.below.length === 0 && f.sum.over.length === 0
                    return (
                      <tr
                        key={f.label}
                        onClick={() => setPick(i - 1)}
                        className={cn('cursor-pointer border-t border-border hover:bg-fg/[0.04]', pick === i - 1 && 'bg-[#ff4f00]/10')}
                        aria-selected={pick === i - 1}
                      >
                        <td className="py-1 pr-1">
                          {f.label}
                          {ok && <span className="ml-1 text-[#1e8a55]">✓</span>}
                        </td>
                        <td className="py-1 pl-2 text-right tabular-nums">{f.sum.lowest ? fmt(f.sum.lowest.p) : '—'}</td>
                        <td className="py-1 pl-2 text-right tabular-nums">{f.sum.highest ? fmt(f.sum.highest.p) : '—'}</td>
                        <td className="py-1 pl-2 text-right tabular-nums">{f.sum.below.length}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            <p className="m-0 text-[11.5px] text-muted">
              {fixes.length ? `Click a row to show it on the map. ✓: nothing below 0 ${pu} or over ${rating} ${pu}.` : 'Each fix re-runs the same event and lines up with this one.'}
            </p>
          </div>

          {series && graphNode && (
            <div className="rounded-lg border border-border p-3">
              <h3 className={h3}>
                Pressure at {graphNode}, {pu}
              </h3>
              <MiniChart
                t={series.t}
                ys={baseSeries ? [baseSeries.p, series.p] : [series.p]}
                colors={baseSeries ? ['#9ca3af', '#ff4f00'] : ['#ff4f00']}
                lines={[0, rating]}
                cursor={show === 'wave' ? shown.res.frameTimes[frame] : null}
              />
              <p className="m-0 mt-1 text-[11.5px] text-muted">Click a junction on the map to graph it. Dashed: 0 and the pipe rating.{baseSeries && ' Grey: as set up.'}</p>
            </div>
          )}
          {speedSeries && (
            <div className="rounded-lg border border-border p-3">
              <h3 className={h3}>Pump {target} speed, share of full</h3>
              <MiniChart t={shown.res.frameTimes} ys={[speedSeries]} colors={['#3b8fd0']} lines={[]} cursor={show === 'wave' ? shown.res.frameTimes[frame] : null} min={0} max={1} />
            </div>
          )}

          <details className="text-[12px] text-muted">
            <summary className="cursor-pointer">How close is this?</summary>
            <ul className="m-0 mt-1 flex flex-col gap-1 pl-4">
              <li>
                {shown.res.points.toLocaleString()} pipe points, {shown.res.steps.toLocaleString()} steps of {fmtDt(shown.res.dt)}.
              </li>
              {shown.res.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
              <li>Friction is steady (fitted to EPANET’s headloss), so the real wave dies away a little faster than here.</li>
            </ul>
          </details>
          <Button variant="outline" onClick={() => download(`${props.modelName.replace(/\.inp$/i, '')}-surge.csv`, toCsv(surgeRows(run.res, model)))}>
            <Download className="mr-1 h-3.5 w-3.5" /> Download CSV
          </Button>
        </section>
      )}
    </div>
  )
}

function Verdict(props: { title: string; value: string; detail: string; bad: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={cn('flex flex-col items-start rounded-md border-l-4 px-2 py-1.5 text-left', props.bad ? 'border-danger bg-danger/10' : 'border-[#3b8fd0] bg-fg/[0.04]')}
    >
      <span className="text-[11.5px] text-muted">{props.title}</span>
      <span className="text-[15px] font-semibold leading-tight">{props.value}</span>
      <span className="text-[11.5px] text-muted">{props.detail}</span>
    </button>
  )
}

/** A small line chart over time: dashed reference lines, an optional time cursor. */
export function MiniChart(props: { t: number[]; ys: number[][]; colors: string[]; lines: number[]; cursor: number | null; min?: number; max?: number }) {
  const W = 300
  const H = 140
  const L = 34
  const B = 18
  const T = 6
  const R = 6
  const { t } = props
  if (t.length < 2) return null
  const every = Math.max(1, Math.floor(t.length / 600))
  const all = props.ys.flat().filter(Number.isFinite)
  let lo = props.min ?? Math.min(...all)
  let hi = props.max ?? Math.max(...all)
  for (const v of props.lines) if (v >= lo - (hi - lo) * 0.3 && v <= hi + (hi - lo) * 0.3) ((lo = Math.min(lo, v)), (hi = Math.max(hi, v)))
  if (hi - lo < 1e-9) hi = lo + 1
  const pad = (hi - lo) * 0.05
  lo -= props.min == null ? pad : 0
  hi += props.max == null ? pad : 0
  const t1 = t[t.length - 1]
  const X = (x: number) => L + (x / t1) * (W - L - R)
  const Y = (y: number) => T + ((hi - y) / (hi - lo)) * (H - T - B)
  const ticks = [lo, (lo + hi) / 2, hi]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Chart over time">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="currentColor" strokeOpacity={0.1} />
          <text x={L - 4} y={Y(v) + 3} fontSize={9.5} textAnchor="end" fill="currentColor" fillOpacity={0.6}>
            {fmt(v)}
          </text>
        </g>
      ))}
      {props.lines.map((v) => (v >= lo && v <= hi ? <line key={`l${v}`} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="currentColor" strokeOpacity={0.45} strokeDasharray="3 3" /> : null))}
      {[0, t1 / 2, t1].map((x, i) => (
        <text key={x} x={X(x)} y={H - 4} fontSize={9.5} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} fill="currentColor" fillOpacity={0.6}>
          {Math.round(x)} s
        </text>
      ))}
      {props.ys.map((ys, k) => (
        <path
          key={k}
          d={ys
            .map((y, i) => (i % every === 0 || i === ys.length - 1 ? `${i === 0 ? 'M' : 'L'}${X(t[i]).toFixed(1)} ${Y(y).toFixed(1)}` : ''))
            .filter(Boolean)
            .join('')}
          fill="none"
          stroke={props.colors[k]}
          strokeWidth={1.4}
        />
      ))}
      {props.cursor != null && <line x1={X(props.cursor)} x2={X(props.cursor)} y1={T} y2={H - B} stroke="#ff4f00" strokeOpacity={0.6} />}
    </svg>
  )
}
