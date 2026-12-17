/**
 * Many species (EPANET-MSX): load a .msx chemistry, or start from chlorine,
 * organic carbon and THMs, run it, and colour the map by any species.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { runMsx } from './engine/run'
import type { EpModel } from './inp'
import { clock, type EpanetOut } from './out'
import type { Overlay } from './critPanel'
import { download, toCsv } from './analysis'
import { fmt } from './colors'
import { concUnits, msxSpecies, noFlow, nodeSeries, readMsxOut, starterMsx, type MsxResults } from './msx'

type Show = 'time' | 'max' | 'min'
type Result = { res: MsxResults; nodeIds: string[]; linkIds: string[]; start: number; seconds: number; still: { nodes: Set<string>; links: Set<string> } }

const key = (name: string) => `ep-msx:${name}`

export function MsxTab(props: {
  model: EpModel
  text: string
  out: EpanetOut | null
  modelName: string
  setOverlay: (o: Overlay) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  setBusy: (s: string | null) => void
  setError: (s: string | null) => void
  busy: boolean
}) {
  const { model } = props
  const [msx, setMsx] = useState<string>(() => {
    try {
      return localStorage.getItem(key(props.modelName)) ?? ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    try {
      if (msx) localStorage.setItem(key(props.modelName), msx)
    } catch {
      /* private mode */
    }
  }, [msx, props.modelName])
  const species = useMemo(() => msxSpecies(msx), [msx])
  const areaUnits = /AREA_UNITS\s+(\w+)/i.exec(msx)?.[1] ?? 'FT2'
  const [showText, setShowText] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [sp, setSp] = useState(0)
  const [period, setPeriod] = useState(0)
  const [show, setShow] = useState<Show>('time')
  const [node, setNode] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => setResult(null), [props.text, msx])

  const run = async () => {
    props.setError(null)
    if (!props.out) return props.setError('Run the model first.')
    props.setBusy('Running EPANET-MSX…')
    try {
      const r = await runMsx(props.text, msx)
      if (!r.ok) return props.setError(r.error)
      const res = readMsxOut(r.run.outBuf!)
      if (res.nNodes !== props.out.nodeIds.length) return props.setError('Run the model again first: its results are for an older version.')
      setResult({ res, nodeIds: props.out.nodeIds, linkIds: props.out.linkIds, start: props.out.reportStart, seconds: r.run.seconds, still: noFlow(model, props.out) })
      setSp((s) => Math.min(s, res.species.length - 1))
      setPeriod(res.nPeriods - 1)
    } catch (e) {
      props.setError((e as Error).message)
    } finally {
      props.setBusy(null)
    }
  }

  // Values shown: one species at a time, or its highest / lowest over the run.
  const view = useMemo(() => {
    if (!result) return null
    const { res } = result
    const s = Math.min(sp, res.species.length - 1)
    const at = (get: (i: number, p: number) => number, i: number) => {
      if (show === 'time') return get(i, Math.min(period, res.nPeriods - 1))
      let v = show === 'max' ? -Infinity : Infinity
      for (let p = 0; p < res.nPeriods; p++) v = show === 'max' ? Math.max(v, get(i, p)) : Math.min(v, get(i, p))
      return v
    }
    const nodes = new Map<string, number>()
    const links = new Map<string, number>()
    const { still } = result
    result.nodeIds.forEach((id, i) => nodes.set(id, still.nodes.has(id) ? NaN : at((j, p) => res.node(s, j, p), i)))
    result.linkIds.forEach((id, i) => links.set(id, still.links.has(id) ? NaN : at((j, p) => res.link(s, j, p), i)))
    // One colour range for the whole run, so the map doesn't rescale as time moves.
    let lo = Infinity
    let hi = -Infinity
    for (let p = 0; p < res.nPeriods; p++)
      for (let i = 0; i < res.nNodes; i++) {
        const v = res.node(s, i, p)
        if (Number.isFinite(v) && !still.nodes.has(result.nodeIds[i])) {
          lo = Math.min(lo, v)
          hi = Math.max(hi, v)
        }
      }
    const def = species.find((x) => x.id === res.species[s].id)
    const units = concUnits(res.species[s].units, def?.kind ?? 'bulk', areaUnits)
    const ranked = [...nodes].filter(([id, v]) => model.nodes.get(id)?.kind === 'junction' && Number.isFinite(v)).sort((a, b) => a[1] - b[1])
    return { s, nodes, links, lo: Number.isFinite(lo) ? lo : 0, hi: Number.isFinite(hi) ? hi : 1, units, id: res.species[s].id, ranked, wall: def?.kind === 'wall' }
  }, [result, sp, period, show, species, areaUnits, model])

  useEffect(() => {
    if (!view) return props.setOverlay(null)
    const coloring = {
      range: [view.lo, view.hi] as [number, number],
      abs: false,
      missing: '#bdbdbd',
      unit: view.units,
      label: view.id + (show === 'max' ? ' (highest)' : show === 'min' ? ' (lowest)' : ''),
    }
    props.setOverlay(view.wall ? { links: { values: view.links, coloring } } : { nodes: { values: view.nodes, coloring }, links: { values: view.links, coloring } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  const picked = result && view ? (result.nodeIds.includes(node) ? node : (view.ranked[0]?.[0] ?? '')) : ''
  const series = useMemo(() => {
    if (!result || !view || !picked) return []
    const i = result.nodeIds.indexOf(picked)
    return Array.from({ length: result.res.nPeriods }, (_, p) => result.res.node(view.s, i, p))
  }, [result, view, picked])

  const inp = 'h-7 rounded-md border border-border-strong bg-elevated px-1'
  return (
    <section className="flex flex-col gap-2 text-[12.5px]" data-testid="msx">
      <p className="m-0 text-muted">Track chemicals that react with each other (EPANET-MSX). Load a .msx file, or start from a ready chemistry and edit it.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
          <Upload className="h-3.5 w-3.5" /> Load .msx
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setMsx(starterMsx(model, props.text))
            setShowText(false)
          }}
        >
          Chlorine, carbon and THMs
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".msx,.txt"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            if (f) setMsx(await f.text())
            e.target.value = ''
          }}
        />
      </div>
      {msx && (
        <>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-muted">Species:</span>
            {species.length ? (
              species.map((s) => (
                <span key={s.id} className="rounded bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[11.5px]" title={concUnits(s.units, s.kind, areaUnits)}>
                  {s.id}
                </span>
              ))
            ) : (
              <span className="text-[#b45309]">none found in [SPECIES]</span>
            )}
            <button type="button" className="ml-auto text-[12px] text-accent hover:underline" onClick={() => setShowText((v) => !v)}>
              {showText ? 'Hide chemistry' : 'Edit chemistry'}
            </button>
          </div>
          {showText && (
            <textarea
              aria-label="MSX chemistry"
              className="h-56 w-full rounded-md border border-border-strong bg-elevated p-2 font-mono text-[11.5px]"
              spellCheck={false}
              value={msx}
              onChange={(e) => setMsx(e.target.value)}
            />
          )}
          <div className="flex gap-2">
            <Button size="sm" variant="primary" onClick={run} disabled={props.busy || !species.length}>
              Run species
            </Button>
            <Button size="sm" variant="ghost" onClick={() => download(`${props.modelName.replace(/\.inp$/i, '')}.msx`, msx, 'text/plain')}>
              Save .msx
            </Button>
          </div>
        </>
      )}
      {result && view && (
        <div className="flex flex-col gap-2" data-testid="msx-result">
          <p className="m-0 text-muted">
            Ran {result.res.nPeriods} reporting times in {result.seconds.toFixed(1)} s.
            {result.still.nodes.size > 0 && ` ${result.still.nodes.size} dead-end junctions with no water moving are grey and left out of the lists.`}
          </p>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Species">
            {result.res.species.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={i === view.s}
                className={cn('rounded-md px-2 py-1 font-mono', i === view.s ? 'bg-fg/10 font-semibold' : 'text-muted hover:bg-fg/[0.04]')}
                onClick={() => setSp(i)}
              >
                {s.id}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <select aria-label="Value shown" className={inp} value={show} onChange={(e) => setShow(e.target.value as Show)}>
              <option value="time">At a time</option>
              <option value="max">Highest over the run</option>
              <option value="min">Lowest over the run</option>
            </select>
            {show === 'time' && (
              <>
                <input
                  aria-label="Time"
                  type="range"
                  min={0}
                  max={result.res.nPeriods - 1}
                  value={Math.min(period, result.res.nPeriods - 1)}
                  onChange={(e) => setPeriod(Number(e.target.value))}
                  className="flex-1"
                />
                <span className="w-12 text-right tabular-nums">{clock(result.start + period * result.res.step)}</span>
              </>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['Lowest', view.ranked.slice(0, 5)],
                ['Highest', view.ranked.slice(-5).reverse()],
              ] as const
            ).map(([title, rows]) => (
              <table key={title} className="w-full">
                <caption className="text-left text-muted">{title}</caption>
                <tbody>
                  {rows.map(([id, v]) => (
                    <tr key={id} className="cursor-pointer border-t border-border hover:bg-fg/[0.04]" onClick={() => setNode(id)} onDoubleClick={() => props.onPick({ kind: 'node', id })}>
                      <td className="py-0.5">{id}</td>
                      <td className="text-right tabular-nums">
                        {fmt(v)} {view.units}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted">Over time at</span>
            <input aria-label="Node" list="msx-nodes" className={cn(inp, 'w-28')} value={node || picked} onChange={(e) => setNode(e.target.value)} />
            <datalist id="msx-nodes">
              {result.nodeIds.slice(0, 5000).map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
          </div>
          <Series values={series} start={result.start} step={result.res.step} units={view.units} now={show === 'time' ? period : -1} />
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const head = ['node', ...Array.from({ length: result.res.nPeriods }, (_, p) => clock(result.start + p * result.res.step))]
                download(`${props.modelName.replace(/\.inp$/i, '')}-${view.id}.csv`, toCsv([head, ...nodeSeries(result.res, view.s, result.nodeIds)]))
              }}
            >
              {view.id} at every node (CSV)
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}

function Series({ values, start, step, units, now }: { values: number[]; start: number; step: number; units: string; now: number }) {
  if (values.length < 2) return null
  const W = 300
  const H = 100
  const fin = values.filter(Number.isFinite)
  const lo = Math.min(0, ...fin)
  const hi = Math.max(...fin) || 1
  const X = (p: number) => 30 + (p / (values.length - 1)) * (W - 38)
  const Y = (v: number) => H - 16 - ((v - lo) / (hi - lo || 1)) * (H - 26)
  return (
    <svg width={W} height={H} className="text-muted" aria-label="Species over time">
      <line x1={30} x2={W - 8} y1={Y(lo)} y2={Y(lo)} stroke="currentColor" strokeOpacity={0.3} />
      <polyline fill="none" stroke="#0ea5e9" strokeWidth={1.5} points={values.map((v, p) => `${X(p)},${Y(Number.isFinite(v) ? v : lo)}`).join(' ')} />
      {now >= 0 && <line x1={X(now)} x2={X(now)} y1={6} y2={H - 16} stroke="currentColor" strokeDasharray="3 3" />}
      <text x={26} y={12} fontSize={10} fill="currentColor" textAnchor="end">
        {fmt(hi)}
      </text>
      <text x={26} y={H - 14} fontSize={10} fill="currentColor" textAnchor="end">
        {fmt(lo)}
      </text>
      <text x={30} y={H - 2} fontSize={10} fill="currentColor">
        {clock(start)}
      </text>
      <text x={W - 8} y={H - 2} fontSize={10} fill="currentColor" textAnchor="end">
        {clock(start + (values.length - 1) * step)} · {units}
      </text>
    </svg>
  )
}
