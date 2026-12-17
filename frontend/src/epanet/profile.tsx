/**
 * The Profile tab: ground and hydraulic grade along a path of pipes (through any
 * via nodes), what pumps and valves do to the grade, strips of pressure, pipe size,
 * velocity and head loss under it, saved profiles, a table and exports.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, ChevronDown, Crosshair, Download, Layers3, Plus, Repeat2, Table2, Trash2, Waves, X } from 'lucide-react'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { dayClock, type EpanetOut } from './out'
import { fmt } from './colors'
import { DEFAULT_LIMITS, download, profile, toCsv } from './analysis'
import { callouts, profileEnds, profileRows, routeVia, segments } from './profileData'
import { BAND_ROWS, type BandRow, ProfileChart, ProfileLegend } from './profileChart'
import { surgeAlong, vapourHead, type SurgeResult } from './surge'
import { loadKv, saveKv } from './store'

export type SavedProfile = { name: string; from: string; to: string; via: string[] }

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
  /** Route along the flow at the time shown (else the shortest open route). */
  follow: boolean
  setFollow: (v: boolean) => void
  /** The last surge run, drawn as an envelope along the path. */
  surge?: { res: SurgeResult; label: string } | null
}) {
  const { model, out, period, us, from, to, via } = props
  const stops = useMemo(() => [from, ...via, to].map((s) => s.trim()), [from, via, to])
  const route = useMemo(() => (from && to ? routeVia(model, stops, out ? { out, period } : null, props.follow) : null), [model, stops, from, to, out, period, props.follow])
  const path = route?.path ?? null
  const points = useMemo(() => (path ? profile(model, path, out, period) : []), [model, path, out, period])
  const segs = useMemo(() => (path ? segments(model, path, out, period) : []), [model, path, out, period])
  const notes = useMemo(() => callouts(model, segs, us, out?.flowUnit), [model, segs, us, out])
  const surge = useMemo(() => (path && props.surge ? { points: surgeAlong(model, path, props.surge.res), label: props.surge.label, vapour: vapourHead(us) } : null), [model, path, props.surge, us])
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
  const [rows, setRows] = useState<Set<BandRow>>(() => {
    const raw = JSON.parse(localStorage.getItem('epanet-profile-rows') ?? 'null') as BandRow[] | null
    return new Set(raw ?? ['pressure', 'grade', 'size', 'velocity', 'headloss'])
  })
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
  const toggleRow = (r: BandRow) => {
    const n = new Set(rows)
    if (n.has(r)) n.delete(r)
    else n.add(r)
    setRows(n)
    localStorage.setItem('epanet-profile-rows', JSON.stringify([...n]))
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
  const [size, setSize] = useState({ w: 800, h: 520 })
  useLayoutEffect(() => {
    const el = chartBox.current
    if (!el) return
    const measure = () => setSize({ w: Math.max(320, el.clientWidth), h: Math.max(300, el.clientHeight) })
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [path, asTable])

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
    const svg = composeSvg(chartBox.current, `${from} → ${to}${out ? ` · ${dayClock(out.time(period))}` : ''}`)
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
  const pu = out?.pressureUnit ?? (us ? 'psi' : 'm')
  // Junctions only, and not pump suction: its pressure comes from the supply level.
  const suction = new Set([...model.links.values()].filter((l) => l.kind === 'pump').map((l) => l.from))
  const served = points.filter((pt) => model.nodes.get(pt.node)?.kind === 'junction' && !suction.has(pt.node))
  const over = served.filter((pt) => (pressureOf(pt.node) ?? -Infinity) > limits.highPressure).length
  const under = served.filter((pt) => (pressureOf(pt.node) ?? Infinity) < limits.lowPressure).length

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
        <button
          type="button"
          aria-pressed={props.follow}
          disabled={!out}
          onClick={() => props.setFollow(!props.follow)}
          title={props.follow ? 'The route follows the water at the time shown, through open pipes only. Click for the shortest open route.' : 'Route along the flow at the time shown'}
          className={cn('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] disabled:opacity-45', props.follow && out ? 'border-accent/50 bg-accent/10 font-medium text-accent' : 'border-border-strong text-fg-soft hover:bg-fg/5')}
        >
          <Waves className="h-3.5 w-3.5" /> Follow the flow
        </button>
        <span className="text-[12px] text-muted">Ends:</span>
        <button type="button" className={quick} disabled={!ends.source || ends.source === from} onClick={() => ends.source && props.setFrom(ends.source)} title={ends.source ? `Start at ${ends.source}` : 'No reservoir or tank'}>
          Source
        </button>
        <button type="button" className={quick} disabled={!ends.tank || ends.tank === to} onClick={() => ends.tank && props.setTo(ends.tank)} title={ends.tank ? `End at tank ${ends.tank}` : 'No tank'}>
          Tank
        </button>
        <button
          type="button"
          className={quick}
          disabled={!ends.lowest || ends.lowest.id === to}
          onClick={() => ends.lowest && props.setTo(ends.lowest.id)}
          title={ends.lowest ? (Number.isFinite(ends.lowest.v) ? `End at ${ends.lowest.id}: ${fmt(ends.lowest.v)} ${out?.pressureUnit ?? ''} at its lowest` : `End at ${ends.lowest.id}, the highest junction`) : ''}
        >
          Lowest pressure
        </button>
        <Menu label="Saved" icon={<Bookmark className="h-3.5 w-3.5" />} testId="epanet-profile-saved">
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
        <Menu label="Rows" icon={<Layers3 className="h-3.5 w-3.5" />}>
          {() =>
            BAND_ROWS.map(([r, label]) => (
              <label key={r} className={cn(item, 'cursor-pointer')}>
                <input type="checkbox" checked={rows.has(r)} onChange={() => toggleRow(r)} /> {label}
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
        <div className="flex min-h-0 flex-1 flex-col p-3">
          {path && (
            <div className="mb-2 truncate px-1 text-[12.5px] text-muted" data-testid="epanet-profile-summary">
              <b className="font-semibold text-fg">{from} → {to}</b>{' · '}
              {path.length - 1} links, {fmt(path[path.length - 1].at)} {len}
              {route?.mode === 'flow' && out && ` · follows the flow at ${dayClock(out.time(period))}`}
              {route?.mode === 'open' && (props.follow ? ' · no route follows the flow now, so the shortest open route' : ' · shortest open route')}
              {route?.mode === 'any' && out && ' · runs through a closed link'}
              {lowest && ` · lowest ${fmt(lowest.v)} ${pu} at ${lowest.id}`}
              {over > 0 && ` · ${over} over ${limits.highPressure}`}
              {under > 0 && ` · ${under} under ${limits.lowPressure}`}
            </div>
          )}
          <div className="min-h-0 flex-1 rounded-lg border border-border bg-elevated" ref={chartBox}>
            <ProfileChart
              model={model}
              points={points}
              segs={segs}
              notes={notes}
              pressure={pressureOf}
              width={size.w}
              height={size.h}
              us={us}
              pressureUnit={pu}
              limits={limits}
              timeLabel={out ? dayClock(out.time(period)) : null}
              rows={BAND_ROWS.map((b) => b[0]).filter((r) => rows.has(r))}
              hasResults={!!out}
              surge={surge}
            />
          </div>
          <ProfileLegend hasResults={!!out} limits={limits} unit={pu} />
        </div>
      )}
    </div>
  )
}

/** The drawing as one SVG with a title, the theme's colours filled in. */
function composeSvg(box: HTMLElement | null, title: string): { text: string; w: number; h: number } | null {
  const chart = box?.querySelector('svg[data-testid="epanet-profile-chart"]') as SVGSVGElement | null
  if (!chart) return null
  const css = getComputedStyle(document.documentElement)
  const resolve = (s: string) => s.replace(/var\((--[\w-]+)(?:,\s*([^)]+))?\)/g, (_, v: string, d?: string) => css.getPropertyValue(v).trim() || d?.trim() || '#64748b')
  const w = chart.width.baseVal.value
  const h = chart.height.baseVal.value
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h + 30}" font-family="Inter, system-ui, sans-serif"><rect width="100%" height="100%" fill="#ffffff"/><text x="16" y="20" font-size="14" font-weight="600" fill="#16202a">${escapeXml(title)}</text><g transform="translate(0,30)">${resolve(chart.innerHTML)}</g></svg>`
  return { text, w, h: h + 30 }
}
const escapeXml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!)
