/**
 * Small floating cards on the map for a quick look: a graph of what is
 * selected, or the profile along a picked path. Styled like the map's
 * right-click menu; drag one by its title bar, and send it to its tab
 * ("Open in Graphs", "Open in Profile") for the full tools.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { ChartLine, ExternalLink, Mountain, X } from 'lucide-react'
import { api, type TimeSeriesResponse } from '../../api/client'
import {
  DEFAULT_VARIABLE,
  fmtClock,
  fmtDay,
  fmtElapsed,
  groupPanes,
  isMapKind,
  keyOf,
  parseKey,
  parseStamp,
  sameSeries,
  styleFor,
  unitText,
  variableInfo,
  type MapKind,
  type PaneSeries,
  type SeriesKey,
  type SeriesRef,
} from '../../lib/graphs'
import { GraphChart, type ChartPane, type TimeMode, type XRange } from '../results/graphs/GraphChart'
import { ProfileViewer } from '../profile/ProfileViewer'

/** Elements a quick graph draws; the rest are left to the Graphs tab. */
export const QUICK_GRAPH_MAX = 8

const CARD_W = 440

/** A card that floats over the map, kept on screen, moved by its title bar. */
export function MapPopup({
  x,
  y,
  title,
  icon,
  subtitle,
  footer,
  onClose,
  children,
  width = CARD_W,
}: {
  x: number
  y: number
  title: string
  icon?: ReactNode
  subtitle?: string
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
  width?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const drag = useRef<{ dx: number; dy: number } | null>(null)

  // Open beside the pointer, inside the window.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      x: Math.max(6, Math.min(x + 12, window.innerWidth - r.width - 6)),
      y: Math.max(6, Math.min(y - 20, window.innerHeight - r.height - 6)),
    })
  }, [x, y])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ref.current?.contains(document.activeElement)) onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      className="fixed z-[55] flex flex-col rounded-xl border border-border bg-elevated text-xs shadow-[var(--shadow-panel)] outline-none"
      style={{ left: pos.x, top: pos.y, width }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div
        className="flex cursor-grab select-none items-center gap-2 rounded-t-xl px-2.5 pb-1 pt-2 active:cursor-grabbing"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('button')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const w = ref.current?.offsetWidth ?? width
          setPos({
            x: Math.max(-w + 60, Math.min(e.clientX - d.dx, window.innerWidth - 60)),
            y: Math.max(0, Math.min(e.clientY - d.dy, window.innerHeight - 32)),
          })
        }}
        onPointerUp={() => (drag.current = null)}
      >
        <span className="flex w-4 shrink-0 justify-center text-muted">{icon}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-fg">{title}</span>
        {subtitle && <span className="shrink-0 text-[11px] text-muted">{subtitle}</span>}
        <button type="button" aria-label="Close" onClick={onClose} className="-mr-1 rounded-md p-1 text-muted hover:bg-fg/10 hover:text-fg">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="px-2.5 pb-2">{children}</div>
      {footer && <div className="flex items-center gap-2 border-t border-border px-2.5 py-1.5">{footer}</div>}
    </div>
  )
}

function OpenButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium text-accent hover:bg-fg/10"
    >
      <ExternalLink className="h-3.5 w-3.5" /> {label}
    </button>
  )
}

/** The series a quick graph draws for map elements: each kind's usual variable. */
export function quickGraphKeys(items: { object_type: string; id: string }[]): SeriesKey[] {
  const out: SeriesKey[] = []
  for (const it of items) {
    if (!isMapKind(it.object_type)) continue
    const k = keyOf({ kind: it.object_type as MapKind, id: it.id, variable: DEFAULT_VARIABLE[it.object_type as MapKind] })
    if (!out.some((o) => sameSeries(o, k))) out.push(k)
  }
  return out
}

export function QuickGraphCard({
  x,
  y,
  keys,
  flowUnits,
  runStamp,
  onOpenInGraphs,
  onClose,
}: {
  x: number
  y: number
  keys: SeriesKey[]
  flowUnits: string
  /** The same stamp the Graphs tab uses, so the two share fetched series. */
  runStamp: string
  onOpenInGraphs: () => void
  onClose: () => void
}) {
  const shown = keys.slice(0, QUICK_GRAPH_MAX)
  const refs = shown.map(parseKey).filter((r): r is SeriesRef => Boolean(r) && isMapKind(r!.kind))
  const fetched = useQueries({
    queries: refs.map((r) => ({
      queryKey: ['graph-series', `current:${runStamp}`, r.kind, r.id, r.variable],
      queryFn: (): Promise<TimeSeriesResponse> =>
        r.kind === 'node' ? api.getNodeSeries(r.id, r.variable) : r.kind === 'link' ? api.getLinkSeries(r.id, r.variable) : api.getSubcatchmentSeries(r.id, r.variable),
      retry: false,
      staleTime: 60_000,
    })),
  })

  const describe = (r: SeriesRef) => {
    const info = variableInfo(r.kind, r.variable)
    return { variable: info?.label ?? r.variable, unit: info ? unitText(info.unit, flowUnits) : '' }
  }
  const panesBase = groupPanes(refs.map((r): PaneSeries => ({ key: keyOf(r), ref: r, ...(({ variable, unit }) => ({ label: variable, unit }))(describe(r)) })))
  const panes: ChartPane[] = panesBase.map((p) => ({
    title: p.title,
    unit: p.unit,
    rain: false,
    refs: [],
    lines: p.series.flatMap((s) => {
      const i = refs.findIndex((r) => sameSeries(keyOf(r), s.key))
      const d = fetched[i]?.data
      if (!d?.values.length) return []
      const st = styleFor(i, 0, 'element')
      return [{ id: s.key, label: `${s.ref.id} ${describe(s.ref).variable.toLowerCase()}`, color: st.color, dash: st.dash, xs: d.times_sec.map((t) => (t + d.report_step_sec) / 3600), ys: d.values, step: 'line' as const }]
    }),
  }))
  const drawn = panes.filter((p) => p.lines.length)

  let lo = Infinity
  let hi = -Infinity
  for (const p of drawn)
    for (const l of p.lines) {
      lo = Math.min(lo, l.xs[0]!)
      hi = Math.max(hi, l.xs[l.xs.length - 1]!)
    }
  const full: XRange | null = Number.isFinite(lo) && hi > lo ? [lo, hi] : null
  const [zoom, setZoom] = useState<XRange | null>(null)
  const first = fetched.find((q) => q.data?.times?.length)?.data
  const t0 = first ? parseStamp(first.times![0]) - first.report_step_sec * 1000 : NaN
  const time: TimeMode = Number.isFinite(t0) ? { kind: 'clock', t0 } : { kind: 'elapsed' }
  const timeTitle = (h: number) =>
    time.kind === 'clock' ? `${fmtDay(time.t0 + h * 3_600_000)} ${fmtClock(time.t0 + h * 3_600_000)} · ${fmtElapsed(h)} elapsed` : `${fmtElapsed(h)} since the start`

  const loading = fetched.some((q) => q.isLoading)
  const failed = fetched.filter((q) => q.isError).length
  const names = refs.map((r) => r.id)
  const title = names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
  const height = Math.min(360, 150 + 90 * Math.max(1, drawn.length))

  return (
    <MapPopup
      x={x}
      y={y}
      title={title}
      icon={<ChartLine className="h-3.5 w-3.5" />}
      onClose={onClose}
      footer={
        <>
          <span className="truncate text-[11px] text-muted">
            {keys.length > QUICK_GRAPH_MAX ? `First ${QUICK_GRAPH_MAX} of ${keys.length}` : 'Drag to zoom · double-click for the whole run'}
          </span>
          <OpenButton label="Open in Graphs" onClick={onOpenInGraphs} />
        </>
      }
    >
      {full ? (
        <GraphChart panes={drawn} full={full} view={zoom ?? full} onView={setZoom} time={time} height={height} timeTitle={timeTitle} />
      ) : (
        <p className="m-0 px-1 py-6 text-center text-[12px] text-muted">
          {loading ? 'Loading…' : failed ? 'No results for these elements in this run.' : 'Nothing to draw.'}
        </p>
      )}
    </MapPopup>
  )
}

/** "2024-06-01T01:15:00" → "Jun 1, 01:15", the way the time bar shows it. */
function prettyTime(t: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(t)
  if (!m) return t
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]
  return `${month} ${Number(m[3])}, ${m[4]}:${m[5]}`
}

export function QuickProfileCard({
  x,
  y,
  start,
  end,
  via = [],
  period,
  timeLabel,
  onOpenInProfile,
  onClose,
}: {
  x: number
  y: number
  start: string
  end: string
  via?: string[]
  /** The time step shown on the map, so the water level matches it. */
  period?: number
  timeLabel?: string | null
  onOpenInProfile: () => void
  onClose: () => void
}) {
  const q = useQuery({
    queryKey: ['profile', start, end, via.join(','), period, 'quick'],
    queryFn: () => api.getProfile(start, end, period, via),
    retry: false,
    placeholderData: (prev, prevQuery) => (prevQuery && prevQuery.queryKey[1] === start && prevQuery.queryKey[2] === end ? prev : undefined),
  })
  const p = q.data
  const unit = p?.length_unit ?? 'm'
  const subtitle = p ? `${p.total_length.toFixed(unit === 'ft' ? 0 : 1)} ${unit} · ${p.links.length} link${p.links.length === 1 ? '' : 's'}` : undefined
  const noop = () => {}
  return (
    <MapPopup
      x={x}
      y={y}
      width={520}
      title={`Profile ${start} → ${end}`}
      subtitle={subtitle}
      icon={<Mountain className="h-3.5 w-3.5" />}
      onClose={onClose}
      footer={
        <>
          <span className="truncate text-[11px] text-muted">{timeLabel ? `Water level at ${prettyTime(timeLabel)}` : 'Drag to zoom'}</span>
          <OpenButton label="Open in Profile" onClick={onOpenInProfile} />
        </>
      }
    >
      <ProfileViewer
        profile={p}
        start={start}
        end={end}
        via={via}
        onStartChange={noop}
        onEndChange={noop}
        onPickMode={noop}
        pickMode={null}
        loading={q.isLoading}
        error={q.isError ? (q.error instanceof Error ? q.error.message : 'No route between these nodes.') : null}
        compactHeight={240}
      />
    </MapPopup>
  )
}
