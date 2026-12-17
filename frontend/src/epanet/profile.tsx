/**
 * The Profile tab: ground and hydraulic grade along a path of pipes (through any
 * via nodes), what pumps and valves do to the grade, strips of pressure, pipe size,
 * velocity and head loss under it, saved profiles, a table and exports.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, ChevronDown, Crosshair, Download, Layers3, Plus, Repeat2, Table2, Trash2, X } from 'lucide-react'
import { CartesianGrid, ComposedChart, Legend as ChartLegend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, type EpanetOut } from './out'
import { fmt } from './colors'
import { DEFAULT_LIMITS, download, profile, toCsv } from './analysis'
import { callouts, pathVia, profileEnds, profileRows, type Segment, segments } from './profileData'
import { loadKv, saveKv } from './store'

const tick = { fontSize: 11, fill: 'var(--color-muted)' }
const yFmt = (v: number) => (Math.abs(v) < 1e-4 ? '0' : String(Number(v.toPrecision(4))))
/** The chart's plot area starts this far in (margin + Y axis) and stops this far from the right; strips line up with it. */
const PLOT_LEFT = 68
const PLOT_RIGHT = 16

export type SavedProfile = { name: string; from: string; to: string; via: string[] }
type Strip = 'pressure' | 'size' | 'velocity' | 'headloss'
const STRIPS: [Strip, string][] = [
  ['pressure', 'Pressure'],
  ['size', 'Pipe size'],
  ['velocity', 'Velocity'],
  ['headloss', 'Head loss'],
]

function NodeInput({
  label,
  value,
  onChange,
  onPick,
  picking,
  onRemove,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  onPick?: () => void
  picking?: boolean
  onRemove?: () => void
}) {
  return (
    <span className="flex items-center gap-1.5 text-[12.5px] text-fg-soft">
      <label className="flex items-center gap-1.5">
        {label}
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          list="ep-node-ids"
          placeholder="Node ID"
          className="h-7 w-28 rounded-md border border-border-strong bg-elevated px-2 text-[12.5px] text-fg"
          aria-label={`${label} node`}
        />
      </label>
      {onPick && (
        <button
          type="button"
          onClick={onPick}
          title="Pick on the map"
          aria-label={`Pick the ${label.toLowerCase()} node on the map`}
          className={cn('inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-strong text-fg-soft hover:text-fg', picking && 'border-accent bg-accent/10 text-accent')}
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()} ${value}`} className="rounded p-0.5 text-fg-muted hover:bg-fg/5">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  )
}

/** A small dropdown menu button. */
function Menu({ label, icon, children, testId }: { label: string; icon: React.ReactNode; children: (close: () => void) => React.ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-strong px-2 text-[12.5px] hover:bg-fg/5"
      >
        {icon} {label} <ChevronDown className="h-3 w-3 text-fg-muted" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-60 rounded-xl border border-border bg-elevated p-1 shadow-lg" role="menu" data-testid={testId}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}
const item = 'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-fg/5 disabled:opacity-45'

export function ProfileView(props: {
  model: EpModel
  out: EpanetOut | null
  period: number
  us: boolean
  name: string
  from: string
  to: string
  setFrom: (v: string) => void
  setTo: (v: string) => void
  via: string[]
  setVia: (v: string[]) => void
  picking: 'from' | 'to' | null
  onPick: (which: 'from' | 'to') => void
}) {
  const { model, out, period, us, from, to, via } = props
  const stops = useMemo(() => [from, ...via, to].map((s) => s.trim()), [from, via, to])
  const path = useMemo(() => (from && to ? pathVia(model, stops) : null), [model, stops, from, to])
  const points = useMemo(() => (path ? profile(model, path, out, period) : []), [model, path, out, period])
  const segs = useMemo(() => (path ? segments(model, path, out, period) : []), [model, path, out, period])
  const notes = useMemo(() => callouts(model, segs, us), [model, segs, us])
  // Open on something useful: the source to the lowest pressure over the run.
  const ends = useMemo(() => profileEnds(model, out), [model, out])
  const autoFor = useRef<EpModel | null>(null)
  useEffect(() => {
    if (from || to || autoFor.current === model || !out) return
    autoFor.current = model
    if (ends.source && ends.lowest && ends.source !== ends.lowest.id) {
      props.setFrom(ends.source)
      props.setTo(ends.lowest.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, out, ends])
  const quick = 'inline-flex h-7 items-center rounded-md px-2 text-[12.5px] text-accent-soft hover:bg-accent/10 disabled:opacity-40'
  const len = us ? 'ft' : 'm'
  const [strips, setStrips] = useState<Set<Strip>>(() => new Set(JSON.parse(localStorage.getItem('epanet-profile-strips') ?? '["pressure","size"]') as Strip[]))
  const [asTable, setAsTable] = useState(false)
  const [saved, setSaved] = useState<SavedProfile[]>([])
  useEffect(() => {
    let live = true
    void loadKv<SavedProfile[]>(`profiles:${props.name}`).then((x) => live && setSaved(x ?? []))
    return () => {
      live = false
    }
  }, [props.name])
  const keep = (list: SavedProfile[]) => {
    setSaved(list)
    void saveKv(`profiles:${props.name}`, list.length ? list : null)
  }
  const toggleStrip = (s: Strip) => {
    const n = new Set(strips)
    if (n.has(s)) n.delete(s)
    else n.add(s)
    setStrips(n)
    localStorage.setItem('epanet-profile-strips', JSON.stringify([...n]))
  }

  const pressureOf = useMemo(() => {
    if (!out) return () => null
    const idx = new Map(out.nodeIds.map((id, i) => [id, i]))
    const v = out.values('node', 'pressure', period)
    return (id: string) => {
      const i = idx.get(id)
      return i == null ? null : v[i]
    }
  }, [out, period])
  const lowest = useMemo(() => {
    let lo = { id: '', v: Infinity }
    // Not pump suction: its pressure comes from the supply level.
    const suction = new Set([...model.links.values()].filter((l) => l.kind === 'pump').map((l) => l.from))
    for (const pt of points) {
      const v = pressureOf(pt.node)
      if (v != null && model.nodes.get(pt.node)?.kind === 'junction' && !suction.has(pt.node) && v < lo.v) lo = { id: pt.node, v }
    }
    return lo.id ? lo : null
  }, [points, pressureOf, model])

  const chartBox = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(800)
  useLayoutEffect(() => {
    const el = chartBox.current
    if (!el) return
    // The chart and the strips sit inside the box's 16 px padding.
    const ro = new ResizeObserver(() => setW(el.clientWidth - 32))
    ro.observe(el)
    setW(el.clientWidth - 32)
    return () => ro.disconnect()
  }, [path, asTable])
  const total = path ? path[path.length - 1].at || 1 : 1
  const X = (at: number) => PLOT_LEFT + (at / total) * Math.max(10, w - PLOT_LEFT - PLOT_RIGHT)

  const fileBase = `${props.name.replace(/\.inp$/i, '')}-profile-${from}-${to}`
  const csv = () => {
    const pu = out?.pressureUnit ?? (us ? 'psi' : 'm')
    const head = [
      'Node',
      `Distance (${len})`,
      `Ground (${len})`,
      `Grade now (${len})`,
      `Lowest grade (${len})`,
      `Highest grade (${len})`,
      `Pressure now (${pu})`,
      'Link to it',
      'Link type',
      `Diameter (${us ? 'in' : 'mm'})`,
      `Velocity (${us ? 'ft/s' : 'm/s'})`,
      `Head loss (${us ? 'ft/1000 ft' : 'm/km'})`,
    ]
    download(`${fileBase}.csv`, toCsv([head, ...profileRows(points, segs, pressureOf)]))
  }
  const picture = async (kind: 'svg' | 'png') => {
    const svg = composeSvg(chartBox.current)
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

  const limits = DEFAULT_LIMITS(us)
  const pColor = (v: number | null) => (v == null ? '#94a3b8' : v < 0 ? '#dc2626' : v < limits.lowPressure ? '#f97316' : v > limits.highPressure ? '#7c3aed' : '#16a34a')
  const kindColor = (s: Segment) => (s.kind === 'pump' ? '#ea580c' : s.kind === 'valve' ? '#16a34a' : '#94a3b8')

  return (
    <div className="absolute inset-0 flex flex-col bg-surface" data-testid="epanet-profile">
      <datalist id="ep-node-ids">
        {[...model.nodes.keys()].slice(0, 5000).map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
      <div className="flex flex-wrap items-center gap-2.5 border-b border-border px-3 py-2">
        <NodeInput label="From" value={from} onChange={props.setFrom} onPick={() => props.onPick('from')} picking={props.picking === 'from'} />
        <button
          type="button"
          onClick={() => {
            props.setFrom(to)
            props.setTo(from)
            props.setVia([...via].reverse())
          }}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-soft hover:bg-fg/[0.06] hover:text-fg"
          aria-label="Swap ends"
          title="Swap ends"
        >
          <Repeat2 className="h-4 w-4" />
        </button>
        {via.map((v, i) => (
          <NodeInput
            key={i}
            label={`Via ${via.length > 1 ? i + 1 : ''}`.trim()}
            value={v}
            onChange={(x) => props.setVia(via.map((y, j) => (j === i ? x : y)))}
            onRemove={() => props.setVia(via.filter((_, j) => j !== i))}
          />
        ))}
        <NodeInput label="To" value={to} onChange={props.setTo} onPick={() => props.onPick('to')} picking={props.picking === 'to'} />
        <button type="button" onClick={() => props.setVia([...via, ''])} className="inline-flex h-7 items-center gap-1 rounded-md border border-border-strong px-2 text-[12.5px] hover:bg-fg/5">
          <Plus className="h-3.5 w-3.5" /> Via a node
        </button>
        <span className="mx-0.5 h-5 w-px bg-border" />
        <button type="button" className={quick} disabled={!ends.source || ends.source === from} onClick={() => ends.source && props.setFrom(ends.source)} title={ends.source ? `Start at ${ends.source}` : 'No reservoir or tank'}>
          From the source
        </button>
        <button type="button" className={quick} disabled={!ends.tank || ends.tank === to} onClick={() => ends.tank && props.setTo(ends.tank)} title={ends.tank ? `End at tank ${ends.tank}` : 'No tank'}>
          To the tank
        </button>
        <button
          type="button"
          className={quick}
          disabled={!ends.lowest || ends.lowest.id === to}
          onClick={() => ends.lowest && props.setTo(ends.lowest.id)}
          title={ends.lowest ? (Number.isFinite(ends.lowest.v) ? `End at ${ends.lowest.id}: ${fmt(ends.lowest.v)} ${out?.pressureUnit ?? ''} at its lowest` : `End at ${ends.lowest.id}, the highest junction`) : ''}
        >
          To the lowest pressure
        </button>
        <Menu label="Saved profiles" icon={<Bookmark className="h-3.5 w-3.5" />} testId="epanet-profile-saved">
          {(close) => (
            <>
              <button
                type="button"
                className={item}
                disabled={!path}
                onClick={() => {
                  const name = window.prompt('Name this profile', `${from} to ${to}`)?.trim()
                  if (name) keep([...saved.filter((s) => s.name !== name), { name, from, to, via: via.filter(Boolean) }])
                  close()
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Save this profile…
              </button>
              {saved.length > 0 && <div className="my-1 border-t border-border" />}
              {saved.map((s) => (
                <div key={s.name} className="flex items-center">
                  <button
                    type="button"
                    className={cn(item, 'flex-1')}
                    onClick={() => {
                      props.setFrom(s.from)
                      props.setTo(s.to)
                      props.setVia(s.via)
                      close()
                    }}
                  >
                    {s.name}
                  </button>
                  <button type="button" aria-label={`Delete ${s.name}`} onClick={() => keep(saved.filter((x) => x !== s))} className="rounded p-1 text-fg-muted hover:bg-fg/5">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {!saved.length && <p className="px-2.5 py-1.5 text-[12px] text-fg-muted">Saved profiles stay with this model in this browser.</p>}
            </>
          )}
        </Menu>
        <Menu label="Strips" icon={<Layers3 className="h-3.5 w-3.5" />}>
          {() =>
            STRIPS.map(([s, label]) => (
              <label key={s} className={cn(item, 'cursor-pointer')}>
                <input type="checkbox" checked={strips.has(s)} onChange={() => toggleStrip(s)} /> {label}
              </label>
            ))
          }
        </Menu>
        <Menu label="Export" icon={<Download className="h-3.5 w-3.5" />}>
          {(close) => (
            <>
              {(['png', 'svg'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={item}
                  disabled={!path || asTable}
                  onClick={() => {
                    void picture(k)
                    close()
                  }}
                >
                  Picture ({k.toUpperCase()})
                </button>
              ))}
              <button
                type="button"
                className={item}
                disabled={!path}
                onClick={() => {
                  csv()
                  close()
                }}
              >
                Numbers (CSV)
              </button>
            </>
          )}
        </Menu>
        <button
          type="button"
          aria-pressed={asTable}
          onClick={() => setAsTable(!asTable)}
          className={cn('inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12.5px]', asTable ? 'border-accent bg-accent/10 text-accent' : 'border-border-strong hover:bg-fg/5')}
        >
          <Table2 className="h-3.5 w-3.5" /> Table
        </button>
        {path && (
          <span className="ml-auto text-[12px] text-muted">
            {path.length - 1} links, {fmt(path[path.length - 1].at)} {len}
            {lowest && ` · lowest pressure ${fmt(lowest.v)} ${out?.pressureUnit ?? ''} at ${lowest.id}`}
            {out && ` · at ${clock(out.time(period))} h`}
          </span>
        )}
      </div>
      {!from || !to ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted">
          Pick two nodes to see the hydraulic grade along the pipes between them. Use the crosshair buttons, From the source and To the lowest pressure, or right-click a node on the map: Profile from here.
        </div>
      ) : !path ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted">
          {stops.some((s) => s && !model.nodes.has(s)) ? `There is no node ${stops.find((s) => s && !model.nodes.has(s))}.` : `No pipe path joins ${stops.filter(Boolean).join(', ')}.`}
        </div>
      ) : asTable ? (
        <div className="min-h-0 flex-1 overflow-auto p-3" data-testid="epanet-profile-table">
          <table className="w-full border-collapse text-[12.5px] tabular-nums">
            <thead className="sticky top-0 bg-surface text-left text-fg-muted">
              <tr>
                {[
                  'Node',
                  `Distance ${len}`,
                  `Ground ${len}`,
                  `Grade now ${len}`,
                  `Lowest grade ${len}`,
                  `Highest grade ${len}`,
                  `Pressure ${out?.pressureUnit ?? ''}`,
                  'Link to it',
                  `Diameter ${us ? 'in' : 'mm'}`,
                  `Velocity ${us ? 'ft/s' : 'm/s'}`,
                  'Head loss',
                ].map((h) => (
                  <th key={h} className="border-b border-border px-2 py-1.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {profileRows(points, segs, pressureOf).map((r) => (
                <tr key={String(r[0])} className="border-b border-border/60">
                  {[r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7] ? `${r[7]}${r[8] && r[8] !== 'pipe' ? ` (${r[8]})` : ''}` : '', r[9], r[10], r[11]].map((c, i) => (
                    <td key={i} className="px-2 py-1">
                      {typeof c === 'number' ? fmt(c) : (c ?? '—')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col p-4" ref={chartBox}>
          <div className="min-h-0 flex-1" data-testid="epanet-profile-chart">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 8, right: PLOT_RIGHT, bottom: 18, left: 8 }}>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                <XAxis
                  dataKey="at"
                  type="number"
                  domain={[0, 'dataMax']}
                  tick={tick}
                  tickFormatter={yFmt}
                  label={{ value: `Distance along the path (${len})`, position: 'insideBottom', offset: -10, fontSize: 11, fill: 'var(--color-muted)' }}
                />
                <YAxis
                  tick={tick}
                  tickFormatter={yFmt}
                  width={60}
                  domain={['auto', 'auto']}
                  label={{ value: `Elevation (${len})`, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)' }}
                />
                <Tooltip
                  formatter={(v, name) => [`${fmt(Number(v))} ${len}`, name]}
                  labelFormatter={(_, pl) => {
                    const pt = pl?.[0]?.payload as { node: string; at: number } | undefined
                    if (!pt) return ''
                    const pr = pressureOf(pt.node)
                    return `Node ${pt.node} · ${fmt(pt.at)} ${len}${pr != null ? ` · ${fmt(pr)} ${out?.pressureUnit ?? ''}` : ''}`
                  }}
                  contentStyle={{ fontSize: 12 }}
                />
                <ChartLegend wrapperStyle={{ fontSize: 12 }} verticalAlign="top" height={26} />
                {notes.map((n, i) => (
                  <ReferenceLine
                    key={i}
                    x={n.at}
                    stroke={n.kind === 'pump' ? '#ea580c' : '#16a34a'}
                    strokeDasharray="3 3"
                    label={{
                      value: n.text,
                      position: `inside${i % 2 ? 'Bottom' : 'Top'}${n.at < total / 2 ? 'Left' : 'Right'}` as 'insideTopLeft',
                      fontSize: 11.5,
                      fill: n.kind === 'pump' ? '#c2410c' : '#15803d',
                    }}
                  />
                ))}
                <Line name="Ground" dataKey="ground" type="linear" stroke="#8b6b4a" strokeWidth={2} dot={false} isAnimationActive={false} />
                {out && <Line name="Highest grade over the run" dataKey="maxHead" type="linear" stroke="#94a3b8" strokeDasharray="5 4" strokeWidth={1.5} dot={false} isAnimationActive={false} />}
                {out && <Line name="Lowest grade over the run" dataKey="minHead" type="linear" stroke="#64748b" strokeDasharray="2 3" strokeWidth={1.5} dot={false} isAnimationActive={false} />}
                {out && <Line name="Hydraulic grade now" dataKey="head" type="linear" stroke="var(--color-accent)" strokeWidth={2.5} dot={{ r: 2.5 }} isAnimationActive={false} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {[...strips].length > 0 && (
            <div className="mt-1 border-t border-border" data-testid="epanet-profile-strips">
              {STRIPS.filter(([s]) => strips.has(s)).map(([s, label]) => (
                <StripRow key={s} id={s} label={s === 'pressure' && out ? `${label} at ${clock(out.time(period))} h` : label} w={w}>
                  {s === 'pressure' &&
                    points.map((pt) => {
                      const v = pressureOf(pt.node)
                      return <rect key={pt.node} x={X(pt.at) - 3} y={v == null ? 20 : 4} width={6} height={v == null ? 6 : 22} rx={1.5} fill={pColor(v)} />
                    })}
                  {s === 'size' &&
                    segs.map((sg) => {
                      const d = sg.diameter ?? 0
                      const max = Math.max(1, ...segs.map((x) => x.diameter ?? 0))
                      const h = sg.kind === 'pipe' ? Math.max(2, (d / max) * 20) : 20
                      return (
                        <g key={sg.link}>
                          <rect x={X(sg.x0)} y={15 - h / 2} width={Math.max(1, X(sg.x1) - X(sg.x0))} height={h} fill={kindColor(sg)} opacity={0.9} />
                          {X(sg.x1) - X(sg.x0) > 44 && sg.kind === 'pipe' && (
                            <text x={(X(sg.x0) + X(sg.x1)) / 2} y={36} fontSize={10.5} textAnchor="middle" fill="var(--color-muted)">
                              {Number(d.toPrecision(4))} {us ? 'in' : 'mm'}
                            </text>
                          )}
                        </g>
                      )
                    })}
                  {(s === 'velocity' || s === 'headloss') &&
                    (() => {
                      const vals = segs.map((sg) => (s === 'velocity' ? sg.velocity : sg.kind === 'pipe' ? sg.headloss : null) ?? 0)
                      const max = Math.max(1e-9, ...vals)
                      return segs.map((sg, i) => {
                        const h = (vals[i] / max) * 26
                        const hot = s === 'velocity' ? vals[i] > limits.highVelocity : vals[i] > (us ? 10 : 10)
                        return <rect key={sg.link} x={X(sg.x0)} y={30 - h} width={Math.max(1, X(sg.x1) - X(sg.x0))} height={h} fill={hot ? '#0369a1' : '#7dd3fc'} />
                      })
                    })()}
                </StripRow>
              ))}
              <div className="flex flex-wrap items-center gap-3 pl-[68px] pt-1 text-[11.5px] text-fg-muted">
                {strips.has('pressure') && (
                  <>
                    <Key c="#16a34a" t={`${limits.lowPressure} to ${limits.highPressure} ${us ? 'psi' : 'm'}`} />
                    <Key c="#f97316" t={`under ${limits.lowPressure}`} />
                    <Key c="#7c3aed" t={`over ${limits.highPressure}`} />
                  </>
                )}
                {strips.has('size') && segs.some((x) => x.kind === 'pump') && <Key c="#ea580c" t="pump" />}
                {strips.has('size') && segs.some((x) => x.kind === 'valve') && <Key c="#16a34a" t="valve" />}
                {strips.has('velocity') && <Key c="#0369a1" t={`velocity over ${limits.highVelocity} ${us ? 'ft/s' : 'm/s'}`} />}
                {strips.has('headloss') && <Key c="#0369a1" t={`head loss over 10 ${us ? 'ft/1000 ft' : 'm/km'}`} />}
                <span className="ml-auto">Right-click a node on the map: Profile from here.</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function StripRow({ id, label, w, children }: { id: string; label: string; w: number; children: React.ReactNode }) {
  return (
    <div className="relative h-11 border-b border-border/60">
      <span className="absolute left-0 top-1 w-[64px] text-[11px] leading-tight text-fg-soft">{label}</span>
      <svg width={w} height={42} className="block" data-strip={id} data-label={label}>
        {children}
      </svg>
    </div>
  )
}

function Key({ c, t }: { c: string; t: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c }} />
      {t}
    </span>
  )
}

/** The chart and its strips as one SVG, with the theme's colours filled in. */
function composeSvg(box: HTMLElement | null): { text: string; w: number; h: number } | null {
  const chart = box?.querySelector('[data-testid="epanet-profile-chart"] .recharts-wrapper > svg.recharts-surface') as SVGSVGElement | null
  if (!box || !chart) return null
  const css = getComputedStyle(document.documentElement)
  const resolve = (s: string) => s.replace(/var\((--[\w-]+)\)/g, (_, v: string) => css.getPropertyValue(v).trim() || '#64748b')
  const cw = chart.width.baseVal.value
  const ch = chart.height.baseVal.value
  const parts: string[] = [`<g transform="translate(0,24)">${chart.innerHTML}</g>`]
  let y = ch + 24
  for (const s of box.querySelectorAll<SVGSVGElement>('svg[data-strip]')) {
    parts.push(`<text x="4" y="${y + 14}" font-size="11" fill="#475569">${escapeXml((s.dataset.label ?? '').replace(/ at .*/, ''))}</text><g transform="translate(0,${y})">${s.innerHTML}</g>`)
    y += 44
  }
  const legend = [...box.querySelectorAll('.recharts-legend-item-text')].map((e) => e.textContent).join('  ·  ')
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${y + 8}" font-family="Inter, system-ui, sans-serif"><rect width="100%" height="100%" fill="#ffffff"/><text x="${cw / 2}" y="16" font-size="12" text-anchor="middle" fill="#334155">${escapeXml(legend)}</text>${resolve(parts.join(''))}</svg>`
  return { text, w: cw, h: y + 8 }
}
const escapeXml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!)
