/**
 * The Graphs tab: ready-made graphs (system demand and supply, tanks and pumps,
 * pump curves, pressure), graphs saved with the model, pinned elements, two axes,
 * a scenario overlay, field readings, linked zoom, window statistics and exports.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Download, Gauge, Image as ImageIcon, LineChart as LineIcon, Pin, Plus, Save, Target, Trash2, Cylinder, Spline, X, ZoomOut } from 'lucide-react'
import { CartesianGrid, ComposedChart, Legend as ChartLegend, Line, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, dayClock, type EpanetOut, type LinkVar, type NodeVar } from './out'
import { fmt } from './colors'
import { download, toCsv } from './analysis'
import { varLabel, TO_CFS } from './labels'
import type { Selection } from './EpanetMap'
import { curvePoints, pumpCurve, pumpPoints, seriesOf, systemFlows, unitOf, windowStats, type Graph, type Series, type SeriesVar } from './graphData'
import { parseReadings, type Reading } from './calibration'
import { loadKv, saveKv } from './store'
import { runStats } from './stats'

const COLORS = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#dc2626', '#0891b2', '#ca8a04', '#db2777']
const tick = { fontSize: 11, fill: 'var(--color-muted)' }
const yFmt = (v: number) => (Math.abs(v) < 1e-4 ? '0' : String(Number(v.toPrecision(4))))

type Ready = 'system' | 'tanks' | 'pumps' | 'pressure'
type Show = { type: 'ready'; key: Ready } | { type: 'saved'; id: string } | { type: 'pinned' }
const READY: { key: Ready; label: string; icon: React.ReactNode }[] = [
  { key: 'system', label: 'System demand and supply', icon: <Activity className="h-4 w-4" /> },
  { key: 'tanks', label: 'Tanks and pumps', icon: <Cylinder className="h-4 w-4" /> },
  { key: 'pumps', label: 'Pump curves', icon: <Spline className="h-4 w-4" /> },
  { key: 'pressure', label: 'Pressure at selected', icon: <Gauge className="h-4 w-4" /> },
]

/** One line on a time chart. */
type Line_ = { key: string; label: string; unit: string; color: string; axis: 'left' | 'right'; ys: number[]; other?: number[] | null; series?: Series; flow?: boolean }
type TimeChart = { type: 'time'; title: string; lines: Line_[] }
type PumpChart = { type: 'pump'; title: string; pump: string; curve: [number, number][]; design: [number, number] | null; pts: { t: number; q: number; h: number }[] }
type Chart = TimeChart | PumpChart

const defaultVar = (m: EpModel, s: NonNullable<Selection>): SeriesVar => (s.kind === 'link' ? 'flow' : m.nodes.get(s.id)?.kind === 'tank' ? 'level' : 'pressure')
const varName = (v: SeriesVar, out: EpanetOut) => (v === 'level' ? 'Level' : varLabel(v as NodeVar, out))

export function GraphsView(props: {
  model: EpModel
  text: string
  out: EpanetOut | null
  period: number
  pinned: NonNullable<Selection>[]
  onUnpin: (s: NonNullable<Selection>) => void
  onClear: () => void
  selected: Selection
  onPin: (s: NonNullable<Selection>) => void
  name: string
  /** Another scenario's run, to draw dashed beside this one. */
  other: { name: string; out: EpanetOut } | null
}) {
  const { model, out, pinned } = props
  const [show, setShow] = useState<Show>(() => (pinned.length ? { type: 'pinned' } : { type: 'ready', key: 'system' }))
  const [saved, setSaved] = useState<Graph[]>([])
  const [nodeVar, setNodeVar] = useState<NodeVar>('pressure')
  const [linkVar, setLinkVar] = useState<LinkVar>('flow')
  const [win, setWin] = useState<[number, number] | null>(null)
  const [drag, setDrag] = useState<[number, number] | null>(null)
  const [overlay, setOverlay] = useState(true)
  const [readings, setReadings] = useState<{ name: string; list: Reading[] } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    void loadKv<Graph[]>(`graphs:${props.name}`).then((x) => live && setSaved(x ?? []))
    return () => {
      live = false
    }
  }, [props.name])
  const keep = (list: Graph[]) => {
    setSaved(list)
    void saveKv(`graphs:${props.name}`, list.length ? list : null)
  }

  const t = useMemo(() => (out ? Array.from({ length: out.periods }, (_, p) => out.time(p) / 3600) : []), [out])
  const flowFactor = TO_CFS[(model.options.UNITS ?? 'GPM').toUpperCase()] ?? 1
  const us = out ? out.flowUnit === 'cfs' : true
  const current = show.type === 'saved' ? saved.find((g) => g.id === show.id) : undefined

  const charts = useMemo<Chart[]>(() => {
    if (!out) return []
    const other = overlay ? props.other?.out : null
    const lineFor = (s: Series, i: number, axis: 'left' | 'right'): Line_ | null => {
      const ys = seriesOf(out, model, s)
      if (!ys) return null
      const unit = unitOf(out, s)
      return {
        key: `${s.kind}:${s.id}:${s.v}`,
        label: `${s.id} ${varName(s.v, out).toLowerCase()}`,
        unit,
        color: COLORS[i % COLORS.length],
        axis,
        ys,
        other: other ? seriesOf(other, model, s) : null,
        series: s,
        flow: s.v === 'flow' || s.v === 'demand',
      }
    }
    const byUnit = (ss: Series[]): Line_[] => {
      const units: string[] = []
      return ss
        .map((s, i) => {
          const u = unitOf(out, s)
          if (!units.includes(u)) units.push(u)
          return lineFor(s, i, s.axis ?? (units.indexOf(u) === 0 ? 'left' : 'right'))
        })
        .filter((x): x is Line_ => Boolean(x))
    }
    const pumpsChart = (): PumpChart[] =>
      [...model.links.values()]
        .filter((l) => l.kind === 'pump')
        .map((l) => {
          const curveId = String(l.attrs.Head ?? '')
          const raw = curveId ? curvePoints(props.text, curveId).map(([q, h]) => [q * (us ? flowFactor : 1), h] as [number, number]) : []
          return {
            type: 'pump',
            title: `Pump ${l.id} on its curve${curveId ? ` (${curveId})` : ''}`,
            pump: l.id,
            curve: pumpCurve(raw),
            design: raw.length === 1 ? raw[0] : null,
            pts: pumpPoints(out, model, l.id),
          }
        })
    if (show.type === 'pinned') {
      const ss: Series[] = pinned.map((p) => ({ kind: p.kind, id: p.id, v: p.kind === 'node' ? nodeVar : linkVar, axis: p.kind === 'node' ? 'left' : 'right' }))
      return ss.length ? [{ type: 'time', title: 'Pinned', lines: ss.map((s, i) => lineFor(s, i, s.axis!)).filter((x): x is Line_ => Boolean(x)) }] : []
    }
    if (show.type === 'saved') return current ? [{ type: 'time', title: current.name, lines: byUnit(current.series) }] : []
    if (show.key === 'system') {
      const rows = systemFlows(out, model)
      const otherRows = other ? systemFlows(other, model) : null
      const fu = out.flowUnit
      const mk = (key: 'demand' | 'reservoirs' | 'tanks', label: string, i: number): Line_ => ({
        key,
        label,
        unit: fu,
        color: COLORS[i],
        axis: 'left',
        ys: rows.map((r) => r[key]),
        other: otherRows?.map((r) => r[key]) ?? null,
        flow: true,
      })
      return [{ type: 'time', title: 'System demand and supply', lines: [mk('demand', 'Total demand', 0), mk('reservoirs', 'From reservoirs', 1), mk('tanks', 'From tanks (minus is filling)', 2)] }]
    }
    if (show.key === 'tanks') {
      const tanks = [...model.nodes.values()].filter((n) => n.kind === 'tank').map((n) => ({ kind: 'node' as const, id: n.id, v: 'level' as const, axis: 'left' as const }))
      const pumps = [...model.links.values()].filter((l) => l.kind === 'pump').map((l) => ({ kind: 'link' as const, id: l.id, v: 'flow' as const, axis: 'right' as const }))
      const ss: Series[] = [...tanks, ...pumps]
      return [
        ...(ss.length ? [{ type: 'time' as const, title: 'Tank levels and pump flows', lines: ss.map((s, i) => lineFor(s, i, s.axis!)).filter((x): x is Line_ => Boolean(x)) }] : []),
        ...pumpsChart(),
      ]
    }
    if (show.key === 'pumps') return pumpsChart()
    // Pressure at the pinned nodes, else the five junctions that get lowest.
    let ids = pinned.filter((p) => p.kind === 'node').map((p) => p.id)
    if (!ids.length) {
      const s = runStats(out, 'node', 'pressure')
      ids = out.nodeIds
        .map((id, i) => ({ id, v: s.min[i] }))
        .filter((x) => model.nodes.get(x.id)?.kind === 'junction')
        .sort((a, b) => a.v - b.v)
        .slice(0, 5)
        .map((x) => x.id)
    }
    return [
      {
        type: 'time',
        title: pinned.some((p) => p.kind === 'node') ? 'Pressure at the pinned nodes' : 'Pressure at the five junctions that get lowest',
        lines: ids.map((id, i) => lineFor({ kind: 'node', id, v: 'pressure' }, i, 'left')).filter((x): x is Line_ => Boolean(x)),
      },
    ]
  }, [out, model, show, pinned, nodeVar, linkVar, current, overlay, props.other, props.text, us, flowFactor])

  if (!out) return <div className="flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted">Graphs need results. Run the model first.</div>

  const [t0, t1] = win ?? [t[0] ?? 0, t[t.length - 1] ?? 0]
  const timeCharts = charts.filter((c): c is TimeChart => c.type === 'time')
  const fileBase = `${props.name.replace(/\.inp$/i, '')}-graphs`
  const csv = () => {
    const lines = timeCharts.flatMap((c) => c.lines)
    const head = ['Hours', ...lines.map((l) => `${l.label} (${l.unit})`)]
    const rows: (string | number)[][] = [head]
    t.forEach((h, k) => h >= t0 - 1e-9 && h <= t1 + 1e-9 && rows.push([h, ...lines.map((l) => l.ys[k])]))
    download(`${fileBase}.csv`, toCsv(rows))
  }
  const saveCurrent = () => {
    const c = timeCharts[0]
    if (!c) return
    const name = window.prompt('Name this graph', c.title === 'Pinned' ? pinned.map((p) => p.id).join(', ') : c.title)?.trim()
    if (!name) return
    const g: Graph = { id: `g${Date.now()}`, name, series: c.lines.flatMap((l) => (l.series ? [l.series] : [])) }
    if (!g.series.length) return window.alert('This ready-made graph is worked out from the whole system, so it can’t be saved as a list of elements.')
    keep([...saved, g])
    setShow({ type: 'saved', id: g.id })
  }
  const newGraph = () => {
    const base: NonNullable<Selection>[] = pinned.length ? pinned : props.selected ? [props.selected] : []
    const name = window.prompt('Name the new graph', base.length ? base.map((p) => p.id).join(', ') : 'New graph')?.trim()
    if (!name) return
    const g: Graph = { id: `g${Date.now()}`, name, series: base.map((s) => ({ kind: s.kind, id: s.id, v: defaultVar(model, s) })) }
    keep([...saved, g])
    setShow({ type: 'saved', id: g.id })
  }
  const editCurrent = (series: Series[]) => current && keep(saved.map((g) => (g.id === current.id ? { ...g, series } : g)))
  const onFile = async (f: File | undefined) => {
    if (!f) return
    const r = parseReadings(await f.text(), model)
    setReadings({ name: f.name, list: r.readings })
  }
  const picture = async (kind: 'png' | 'svg') => {
    const svg = stackSvg(box.current)
    if (!svg) return
    if (kind === 'svg') return download(`${fileBase}.svg`, svg.text, 'image/svg+xml')
    const img = new Image()
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.text)}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = svg.w * 2
    c.height = svg.h * 2
    const g = c.getContext('2d')!
    g.scale(2, 2)
    g.drawImage(img, 0, 0)
    c.toBlob((b) => {
      if (!b) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(b)
      a.download = `${fileBase}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    })
  }
  const side = (on: boolean) => cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]', on ? 'bg-accent/10 font-medium text-accent' : 'hover:bg-fg/5')
  const bar = 'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] hover:bg-fg/5 disabled:opacity-45'
  const title = show.type === 'pinned' ? 'Pinned' : show.type === 'saved' ? (current?.name ?? '') : READY.find((r) => r.key === show.key)!.label
  const sel = props.selected

  return (
    <div className="absolute inset-0 flex bg-surface" data-testid="epanet-graphs">
      <nav className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-2" aria-label="Graphs">
        <button type="button" onClick={newGraph} className="mb-2 inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border-strong text-[13px] hover:bg-fg/5">
          <Plus className="h-4 w-4" /> New graph
        </button>
        <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Ready made</div>
        {READY.map((r) => (
          <button key={r.key} type="button" className={side(show.type === 'ready' && show.key === r.key)} onClick={() => setShow({ type: 'ready', key: r.key })}>
            {r.icon} {r.label}
          </button>
        ))}
        <div className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Saved with this model</div>
        {saved.map((g) => (
          <div key={g.id} className="group flex items-center">
            <button type="button" className={cn(side(show.type === 'saved' && show.id === g.id), 'flex-1')} onClick={() => setShow({ type: 'saved', id: g.id })}>
              <LineIcon className="h-4 w-4" /> <span className="truncate">{g.name}</span>
            </button>
            <button
              type="button"
              aria-label={`Delete ${g.name}`}
              onClick={() => keep(saved.filter((x) => x !== g))}
              className="rounded p-1 text-fg-muted opacity-0 hover:bg-fg/5 group-hover:opacity-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {!saved.length && <p className="px-2 text-[12px] text-fg-muted">None yet. Save graph keeps one here.</p>}
        <div className="flex items-center px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
          Pinned ({pinned.length})
          {pinned.length > 0 && (
            <button type="button" onClick={props.onClear} className="ml-auto font-normal normal-case tracking-normal text-fg-soft hover:underline">
              Clear
            </button>
          )}
        </div>
        {pinned.length > 0 && (
          <button type="button" className={side(show.type === 'pinned')} onClick={() => setShow({ type: 'pinned' })}>
            <Pin className="h-4 w-4" /> All pinned together
          </button>
        )}
        {pinned.map((p) => (
          <div key={`${p.kind}:${p.id}`} className="flex items-center pl-8 text-[12.5px] text-fg-soft">
            <span className="flex-1 truncate">
              {model.nodes.get(p.id)?.kind ?? model.links.get(p.id)?.kind ?? p.kind} {p.id}
            </span>
            <button type="button" onClick={() => props.onUnpin(p)} aria-label={`Unpin ${p.id}`} className="rounded p-1 text-fg-muted hover:bg-fg/5">
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {sel && !pinned.some((p) => p.kind === sel.kind && p.id === sel.id) && (
          <button type="button" onClick={() => props.onPin(sel)} className="mt-1 rounded-md px-2 py-1 text-left text-[12.5px] text-accent hover:bg-accent/10">
            + Pin {sel.id}
          </button>
        )}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
          <span className="mr-2 text-[14px] font-semibold">{title}</span>
          {props.other && (
            <label className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[12.5px]">
              <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> Dashed: {props.other.name}
            </label>
          )}
          {show.type === 'pinned' && (
            <>
              <select
                value={nodeVar}
                onChange={(e) => setNodeVar(e.target.value as NodeVar)}
                aria-label="Node variable"
                className="h-7 rounded-md border border-border-strong bg-elevated px-1.5 text-[12px]"
              >
                {(['pressure', 'head', 'demand', 'quality'] as NodeVar[])
                  .filter((v) => v !== 'quality' || out.qualityKind !== 'none')
                  .map((v) => (
                    <option key={v} value={v}>
                      Nodes: {varLabel(v, out)}
                    </option>
                  ))}
              </select>
              <select
                value={linkVar}
                onChange={(e) => setLinkVar(e.target.value as LinkVar)}
                aria-label="Link variable"
                className="h-7 rounded-md border border-border-strong bg-elevated px-1.5 text-[12px]"
              >
                {(['flow', 'velocity', 'headloss', 'setting', 'quality'] as LinkVar[])
                  .filter((v) => v !== 'quality' || out.qualityKind !== 'none')
                  .map((v) => (
                    <option key={v} value={v}>
                      Links: {varLabel(v, out)}
                    </option>
                  ))}
              </select>
            </>
          )}
          <button type="button" className={bar} onClick={() => file.current?.click()} title="CSV or EPANET .dat: ID, hour, value">
            <Target className="h-3.5 w-3.5" /> {readings ? `Readings: ${readings.list.length}` : 'Field readings'}
          </button>
          {readings && (
            <button type="button" className={bar} onClick={() => setReadings(null)} aria-label="Remove the readings">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <input ref={file} type="file" accept=".csv,.dat,.txt" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
          <button type="button" className={bar} disabled={!win} onClick={() => setWin(null)} title="Drag across any chart to zoom all of them">
            <ZoomOut className="h-3.5 w-3.5" /> {win ? `Zoom ${clock(t0 * 3600)} to ${clock(t1 * 3600)} h` : 'Whole run'}
          </button>
          <button type="button" className={bar} onClick={() => void picture('png')}>
            <ImageIcon className="h-3.5 w-3.5" /> PNG
          </button>
          <button type="button" className={bar} onClick={() => void picture('svg')}>
            SVG
          </button>
          <button type="button" className={bar} onClick={csv} disabled={!timeCharts.length}>
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          {show.type !== 'saved' && (
            <button type="button" className={bar} onClick={saveCurrent} disabled={!timeCharts.some((c) => c.lines.some((l) => l.series))}>
              <Save className="h-3.5 w-3.5" /> Save graph
            </button>
          )}
        </div>
        {current && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5 text-[12px]">
            {current.series.map((s, i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded-full border border-border-strong py-0.5 pl-2 pr-1">
                <span className="h-2 w-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                {s.id}
                <select
                  value={s.v}
                  aria-label={`What to graph for ${s.id}`}
                  onChange={(e) => editCurrent(current.series.map((x, j) => (j === i ? { ...x, v: e.target.value as SeriesVar } : x)))}
                  className="bg-transparent text-[12px]"
                >
                  {(s.kind === 'node'
                    ? ['pressure', 'head', 'demand', 'quality', ...(model.nodes.get(s.id)?.kind === 'tank' ? ['level'] : [])]
                    : ['flow', 'velocity', 'headloss', 'setting', 'quality']
                  ).map((v) => (
                    <option key={v} value={v}>
                      {varName(v as SeriesVar, out)}
                    </option>
                  ))}
                </select>
                <select
                  value={s.axis ?? 'auto'}
                  aria-label={`Axis for ${s.id}`}
                  onChange={(e) => editCurrent(current.series.map((x, j) => (j === i ? { ...x, axis: e.target.value === 'auto' ? undefined : (e.target.value as 'left') } : x)))}
                  className="bg-transparent text-[12px]"
                >
                  <option value="auto">auto axis</option>
                  <option value="left">left axis</option>
                  <option value="right">right axis</option>
                </select>
                <button type="button" aria-label={`Remove ${s.id}`} onClick={() => editCurrent(current.series.filter((_, j) => j !== i))} className="rounded-full p-0.5 text-fg-muted hover:bg-fg/5">
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {sel && (
              <button
                type="button"
                onClick={() => editCurrent([...current.series, { kind: sel.kind, id: sel.id, v: defaultVar(model, sel) }])}
                className="rounded-full px-2 py-0.5 text-accent hover:bg-accent/10"
              >
                + Add {sel.id}
              </button>
            )}
            {!sel && <span className="text-fg-muted">Click an element on the map, then come back to add it.</span>}
          </div>
        )}
        <div
          ref={box}
          className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 [&_.recharts-wrapper]:outline-none [&_svg:focus]:outline-none"
          // Charts stacked full width (like SWMM's Graphs) share the height; the numbers table takes what it needs.
          style={{ gridTemplateRows: `repeat(${Math.max(1, charts.length)}, minmax(240px, 1fr))${timeCharts.length ? ' auto' : ''}` }}
        >
          {charts.length === 0 && (
            <div className="col-span-full flex items-center justify-center text-[13px] text-muted">
              {show.type === 'saved'
                ? 'This graph has nothing in it yet: click an element on the map, then + Add.'
                : show.type === 'ready' && show.key === 'pumps'
                  ? 'This model has no pumps.'
                  : 'Nothing to graph.'}
            </div>
          )}
          {charts.map((c, ci) =>
            c.type === 'time' ? (
              <TimeChartCard
                key={ci}
                c={c}
                t={t}
                win={[t0, t1]}
                drag={drag}
                setDrag={setDrag}
                setWin={setWin}
                now={out.time(props.period) / 3600}
                readings={readings?.list ?? null}
                otherName={props.other?.name ?? null}
              />
            ) : (
              <PumpCard key={ci} c={c} flowUnit={out.flowUnit} us={us} win={[t0, t1]} />
            ),
          )}
          {timeCharts.length > 0 && (
            <section className="rounded-xl border border-border bg-elevated p-3 text-[12.5px]" data-testid="epanet-graph-stats">
              <h3 className="mb-2 text-[13px] font-semibold">{win ? `From ${dayClock(t0 * 3600)} to ${dayClock(t1 * 3600)}` : 'Over the whole run'}</h3>
              <table className="w-full tabular-nums">
                <thead className="text-left text-fg-muted">
                  <tr>
                    <th className="py-1 font-medium" />
                    <th className="py-1 text-right font-medium">Lowest</th>
                    <th className="py-1 pl-3 text-right font-medium">At</th>
                    <th className="py-1 text-right font-medium">Average</th>
                    <th className="py-1 text-right font-medium">Highest</th>
                    <th className="py-1 pl-3 text-right font-medium">At</th>
                    <th className="py-1 text-right font-medium">Volume</th>
                  </tr>
                </thead>
                <tbody>
                  {timeCharts
                    .flatMap((c) => c.lines)
                    .map((l) => {
                      const s = windowStats(t, l.ys, t0, t1, Boolean(l.flow) && l.unit === 'cfs')
                      return (
                        <tr key={l.key} className="border-t border-border/60">
                          <td className="py-1">
                            <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />
                            {l.label} <span className="text-fg-muted">{l.unit}</span>
                          </td>
                          <td className="py-1 text-right">{fmt(s?.min)}</td>
                          <td className="py-1 pl-3 text-right text-fg-muted">{s && Number.isFinite(s.minAt) ? dayClock(s.minAt * 3600) : ''}</td>
                          <td className="py-1 text-right">{fmt(s?.mean)}</td>
                          <td className="py-1 text-right">{fmt(s?.max)}</td>
                          <td className="py-1 pl-3 text-right text-fg-muted">{s && Number.isFinite(s.maxAt) ? dayClock(s.maxAt * 3600) : ''}</td>
                          <td className="py-1 text-right">{s?.volume != null ? `${Math.round(s.volume).toLocaleString()} ft³` : ''}</td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
              <p className="mt-2 text-[11.5px] text-fg-muted">Drag across any chart to zoom them all. Volumes add up flow over time (cfs × seconds).</p>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

function TimeChartCard(p: {
  c: TimeChart
  t: number[]
  win: [number, number]
  drag: [number, number] | null
  setDrag: (d: [number, number] | null) => void
  setWin: (w: [number, number] | null) => void
  now: number
  readings: Reading[] | null
  otherName: string | null
}) {
  const { c, t } = p
  const data = useMemo(() => t.map((h, k) => Object.fromEntries([['t', h], ...c.lines.flatMap((l) => [[l.key, l.ys[k]], ...(l.other ? [[`${l.key}~`, l.other[k]]] : [])])])), [t, c])
  const units = (axis: 'left' | 'right') => [...new Set(c.lines.filter((l) => l.axis === axis).map((l) => l.unit))].join(', ')
  const hasRight = c.lines.some((l) => l.axis === 'right')
  // Field readings that match a line: same element and the same kind of value.
  const matches = (l: Line_) => {
    if (!p.readings || !l.series) return []
    const want = l.series.v === 'level' ? 'level' : l.series.v
    return p.readings.filter((r) => r.id === l.series!.id && r.variable === want).map((r) => ({ t: r.hours, v: r.value }))
  }
  const onDown = (e: { activeLabel?: string | number } | null) => e?.activeLabel != null && p.setDrag([Number(e.activeLabel), Number(e.activeLabel)])
  const onMove = (e: { activeLabel?: string | number } | null) => p.drag && e?.activeLabel != null && p.setDrag([p.drag[0], Number(e.activeLabel)])
  const onUp = () => {
    if (p.drag && Math.abs(p.drag[1] - p.drag[0]) > 0) p.setWin([Math.min(...p.drag), Math.max(...p.drag)])
    p.setDrag(null)
  }
  return (
    <section className="flex min-h-[280px] flex-col rounded-xl border border-border bg-elevated p-3" data-graph={c.title}>
      <h3 className="mb-1 flex items-center gap-2 text-[13px] font-semibold">
        {c.title}
        {hasRight && <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">Two axes</span>}
      </h3>
      <div className="min-h-0 flex-1 select-none">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: hasRight ? 4 : 14, bottom: 4, left: 0 }} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp}>
            <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="t"
              type="number"
              domain={p.win}
              allowDataOverflow
              tick={tick}
              tickFormatter={(h) => String(Math.round(Number(h) * 10) / 10)}
              label={{ value: 'Hours', position: 'insideBottom', offset: -2, fontSize: 11, fill: 'var(--color-muted)' }}
              height={34}
            />
            <YAxis yAxisId="left" tick={tick} tickFormatter={yFmt} width={56} label={{ value: units('left'), angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)' }} />
            {hasRight && (
              <YAxis
                yAxisId="right"
                orientation="right"
                tick={tick}
                tickFormatter={yFmt}
                width={56}
                label={{ value: `${units('right')} (right)`, angle: 90, position: 'insideRight', fontSize: 11, fill: 'var(--color-muted)' }}
              />
            )}
            <Tooltip formatter={(v, name) => [fmt(Number(v)), name]} labelFormatter={(h) => `${clock(Number(h) * 3600)} h`} contentStyle={{ fontSize: 12 }} />
            <ChartLegend wrapperStyle={{ fontSize: 12 }} verticalAlign="top" height={24} />
            <ReferenceLine yAxisId="left" x={p.now} stroke="var(--color-accent)" />
            {c.lines.map((l) => (
              <Line
                key={l.key}
                yAxisId={l.axis}
                dataKey={l.key}
                name={`${l.label}${l.axis === 'right' ? ' (right)' : ''}`}
                type="linear"
                dot={false}
                strokeWidth={2}
                stroke={l.color}
                isAnimationActive={false}
              />
            ))}
            {c.lines
              .filter((l) => l.other)
              .map((l) => (
                <Line
                  key={`${l.key}~`}
                  yAxisId={l.axis}
                  dataKey={`${l.key}~`}
                  name={`${l.label}, ${p.otherName}`}
                  type="linear"
                  dot={false}
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                  stroke={l.color}
                  isAnimationActive={false}
                />
              ))}
            {c.lines.map((l) => {
              const pts = matches(l)
              return pts.length ? <Scatter key={`${l.key}-r`} yAxisId={l.axis} data={pts} dataKey="v" name={`${l.label}, field`} fill={l.color} shape="diamond" isAnimationActive={false} /> : null
            })}
            {p.drag && <ReferenceArea yAxisId="left" x1={Math.min(...p.drag)} x2={Math.max(...p.drag)} fill="var(--color-accent)" fillOpacity={0.12} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}

function PumpCard({ c, flowUnit, us, win }: { c: PumpChart; flowUnit: string; us: boolean; win: [number, number] }) {
  const pts = c.pts.filter((x) => x.t >= win[0] - 1e-9 && x.t <= win[1] + 1e-9)
  const curve = c.curve.map(([q, h]) => ({ q, h }))
  const len = us ? 'ft' : 'm'
  return (
    <section className="flex min-h-[280px] flex-col rounded-xl border border-border bg-elevated p-3" data-graph={c.title}>
      <h3 className="mb-1 text-[13px] font-semibold">{c.title}</h3>
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart margin={{ top: 6, right: 14, bottom: 4, left: 0 }}>
            <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="q"
              type="number"
              domain={[0, 'auto']}
              tick={tick}
              tickFormatter={yFmt}
              label={{ value: `Flow (${flowUnit})`, position: 'insideBottom', offset: -2, fontSize: 11, fill: 'var(--color-muted)' }}
              height={34}
            />
            <YAxis
              dataKey="h"
              type="number"
              domain={[0, 'auto']}
              tick={tick}
              tickFormatter={yFmt}
              width={56}
              label={{ value: `Head (${len})`, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)' }}
            />
            <Tooltip formatter={(v, name) => [fmt(Number(v)), name]} contentStyle={{ fontSize: 12 }} />
            <ChartLegend wrapperStyle={{ fontSize: 12 }} verticalAlign="top" height={24} />
            {curve.length > 1 && <Line data={curve} dataKey="h" name="Pump curve" type="monotone" dot={false} stroke="#334155" strokeWidth={2} isAnimationActive={false} />}
            <Scatter data={pts} dataKey="h" name="Where it ran (each report time)" fill="#2563eb" isAnimationActive={false} />
            {c.design && (
              <ReferenceDot
                x={c.design[0]}
                y={c.design[1]}
                r={5}
                fill="#dc2626"
                stroke="#fff"
                label={{ value: `Design point ${fmt(c.design[0])} ${flowUnit}, ${fmt(c.design[1])} ${len}`, position: 'right', fontSize: 11, fill: '#b91c1c' }}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {!pts.length && <p className="text-[11.5px] text-fg-muted">The pump was off for the whole window.</p>}
    </section>
  )
}

/** Every chart in the box stacked as one SVG, theme colours filled in. */
function stackSvg(box: HTMLElement | null): { text: string; w: number; h: number } | null {
  if (!box) return null
  const css = getComputedStyle(document.documentElement)
  const resolve = (s: string) => s.replace(/var\((--[\w-]+)\)/g, (_, v: string) => css.getPropertyValue(v).trim() || '#64748b')
  const esc = (s: string) => s.replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[ch]!)
  let y = 0
  let w = 0
  const parts: string[] = []
  for (const sec of box.querySelectorAll<HTMLElement>('section[data-graph]')) {
    const svg = sec.querySelector('.recharts-wrapper > svg.recharts-surface') as SVGSVGElement | null
    if (!svg) continue
    const sw = svg.width.baseVal.value
    const sh = svg.height.baseVal.value
    const legend = [...sec.querySelectorAll('.recharts-legend-item-text')].map((e) => e.textContent).join('  ·  ')
    parts.push(
      `<text x="8" y="${y + 18}" font-size="13" font-weight="600" fill="#0f172a">${esc(sec.dataset.graph ?? '')}</text><text x="8" y="${y + 36}" font-size="11" fill="#475569">${esc(legend)}</text><g transform="translate(0,${y + 44})">${svg.innerHTML}</g>`,
    )
    y += sh + 56
    w = Math.max(w, sw)
  }
  if (!parts.length) return null
  return {
    text: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${y}" font-family="Inter, system-ui, sans-serif"><rect width="100%" height="100%" fill="#ffffff"/>${resolve(parts.join(''))}</svg>`,
    w,
    h: y,
  }
}
