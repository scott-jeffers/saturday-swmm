/** Building blocks of the Rainfall page: its section list, form sections,
 *  the one hyetograph chart every view uses, and the project's storm list. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, CloudRain, CloudSun, Droplets, Gauge, LayoutGrid, Library, MoreHorizontal, Pencil, Play, Thermometer, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { gageTotals, mergeGageRain, type GageRain } from '../../lib/gageRain'
import { PALETTE } from '../../lib/graphs'
import { api, type Storm } from '../../api/client'
import { cn } from '../../lib/cn'
import { sideItemClass } from '../AppLifecycle'
import { invalidateProjectQueries } from '../../lib/projectQueries'
import { parseSwmmDatFile, type SwmmDatRecord } from '../../lib/storm'
import { AlertDialog, Button, useToast } from '../ui'
import { intervalLabel } from './RainGageList'
import { RowMenu, type RowAction } from './RowMenu'
import { ManualLink } from '../ManualLink'
import { MANUAL } from '../../lib/manual'

export type RainView = 'gages' | 'storms' | 'design' | 'record' | 'climate'

type Group = 'rain' | 'climate'
/** Design storm and Rain record are ways to make a storm: reached from Storms' New storm menu, not the list. */
const VIEWS: { id: RainView; label: string; icon: typeof CloudRain; group: Group; nav?: false }[] = [
  { id: 'storms', label: 'Storms', icon: Library, group: 'rain' },
  { id: 'design', label: 'Design storm', icon: CloudRain, group: 'rain', nav: false },
  { id: 'record', label: 'Rain record', icon: CloudSun, group: 'rain', nav: false },
  { id: 'gages', label: 'Rain gage', icon: Gauge, group: 'rain' },
  { id: 'climate', label: 'Adjustments', icon: Thermometer, group: 'climate' },
]
const GROUPS: { id: Group; label: string }[] = [
  { id: 'rain', label: 'Rain' },
  { id: 'climate', label: 'Climate' },
]

/** The page opens on Storms: what the runs rain on. */
export const DEFAULT_RAIN_VIEW: RainView = 'storms'

export function rainViewOf(tab: string | null): RainView {
  if (tab === 'continuous') return 'record'
  return VIEWS.some((v) => v.id === tab) ? (tab as RainView) : DEFAULT_RAIN_VIEW
}

/** The page's section list, styled like Model setup's: a column on wide screens, a row of tabs on narrow ones.
 *  Making a storm counts as being in Storms. */
export function RainNav({ view, onChange, counts, labels = {} }: { view: RainView; onChange: (v: RainView) => void; counts: Partial<Record<RainView, number>>; labels?: Partial<Record<RainView, string>> }) {
  const shown = VIEWS.filter((v) => v.nav !== false)
  const at: RainView = view === 'design' || view === 'record' ? 'storms' : view
  const item = (v: (typeof VIEWS)[number], compact = false) => {
    const Icon = v.icon
    const on = v.id === at
    return (
      <button
        key={v.id}
        type="button"
        aria-current={on ? 'page' : undefined}
        onClick={() => onChange(v.id)}
        className={cn(sideItemClass(true, on), compact && 'w-auto shrink-0')}
      >
        {on && !compact && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
        <Icon className="h-4 w-4 shrink-0 text-ic-rain" strokeWidth={on ? 2.2 : 1.9} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">{labels[v.id] ?? v.label}</span>
        {counts[v.id] != null && <span className="text-[11.5px] tabular-nums text-muted">{counts[v.id]}</span>}
      </button>
    )
  }
  return (
    <>
      <nav aria-label="Rainfall" className="print-hidden hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-elevated px-2 py-3 md:flex">
        {GROUPS.map((g, i) => (
          <div key={g.id} className="flex flex-col gap-0.5">
            {g.label && <div className={cn('px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted', i && 'pt-4')}>{g.label}</div>}
            {shown.filter((v) => v.group === g.id).map((v) => item(v))}
          </div>
        ))}
      </nav>
      <nav aria-label="Rainfall" className="print-hidden flex gap-1 overflow-x-auto border-b border-border bg-elevated px-3 py-1.5 md:hidden">
        {shown.map((v) => item(v, true))}
      </nav>
    </>
  )
}

/** A view's header: title, one line on what it is for, and its actions. */
export function ViewHeader({ title, children, actions, back }: { title: string; children?: ReactNode; actions?: ReactNode; back?: { label: string; on: () => void } }) {
  return (
    <header className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
      <div className="min-w-0">
        {back && (
          <button type="button" onClick={back.on} className="mb-1 inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden /> {back.label}
          </button>
        )}
        <h1 className="m-0 text-[17px] font-semibold tracking-[-0.01em] text-fg">{title}</h1>
        {children && <p className="m-0 mt-0.5 max-w-[78ch] text-[12.5px] text-muted">{children}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** One titled group of fields in a view's form column. */
export function FormSection({ title, children, aside, className }: { title: string; children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <section className={cn('border-t border-border px-4 py-3.5 first:border-t-0', className)}>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="m-0 shrink-0 whitespace-nowrap text-[12px] font-semibold uppercase tracking-wide text-muted">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** The form column and the preview beside it; they stack on narrow screens. */
export function TwoPane({ form, children }: { form: ReactNode; children: ReactNode }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)]">
      <div className="rounded-[var(--radius-panel)] border border-border bg-elevated lg:sticky lg:top-0">{form}</div>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </div>
  )
}

export type RainPoint = { timeHr: number; value: number; cumulative?: number; label?: string }

/** A hyetograph: rain rate per step as bars, and the rain fallen so far as a dashed line. */
export function Hyetograph({ data, rateUnit, depthUnit, height = 300 }: { data: RainPoint[]; rateUnit: string; depthUnit?: string; height?: number }) {
  const withCum = depthUnit != null && data.some((d) => d.cumulative != null)
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 6, right: withCum ? 4 : 12, bottom: 14, left: 4 }}>
        <CartesianGrid strokeDasharray="2 4" stroke="var(--color-border)" vertical={false} />
        <XAxis
          dataKey="timeHr"
          type="number"
          domain={['dataMin', 'dataMax']}
          tickCount={8}
          tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
          stroke="var(--color-border)"
          tickFormatter={(v) => `${Number(Number(v).toFixed(1))}`}
          label={{ value: 'Time (hr)', position: 'insideBottom', offset: -10, fontSize: 11, fill: 'var(--color-muted)' }}
        />
        <YAxis
          yAxisId="i"
          width={48}
          tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
          stroke="var(--color-border)"
          label={{ value: `Intensity (${rateUnit})`, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)', style: { textAnchor: 'middle' } }}
        />
        {withCum && (
          <YAxis
            yAxisId="d"
            orientation="right"
            width={44}
            tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
            stroke="var(--color-border)"
            label={{ value: `Rain so far (${depthUnit})`, angle: 90, position: 'insideRight', fontSize: 11, fill: 'var(--color-muted)', style: { textAnchor: 'middle' } }}
          />
        )}
        <Tooltip
          contentStyle={{ background: 'var(--color-elevated)', border: '1px solid var(--color-border)', borderRadius: 8, fontSize: 11 }}
          labelFormatter={(h, p) => (p?.[0]?.payload as RainPoint | undefined)?.label ?? `${Number(h).toFixed(2)} h`}
          formatter={(v, n) => [Number(v).toFixed(3), n === 'cumulative' ? `Rain so far (${depthUnit})` : `Intensity (${rateUnit})`]}
        />
        <Area yAxisId="i" type="stepAfter" dataKey="value" name="intensity" stroke="var(--color-ic-rain)" strokeWidth={1.2} fill="var(--color-ic-rain)" fillOpacity={0.55} dot={false} isAnimationActive={false} />
        {withCum && <Line yAxisId="d" type="monotone" dataKey="cumulative" name="cumulative" stroke="var(--color-fg-soft)" strokeWidth={1.4} strokeDasharray="4 3" dot={false} isAnimationActive={false} />}
      </ComposedChart>
    </ResponsiveContainer>
  )
}

const minutesOf = (iv: string) => (iv.includes(':') ? iv.split(':').map(Number).reduce((a, b, k) => a + (b || 0) * 60 ** (1 - k), 0) : Number(iv) * 60)

/** The commonest gap between records, as a SWMM interval ("0:05"): for a rain file no gage reads yet. */
export function guessInterval(records: SwmmDatRecord[]): string {
  const counts = new Map<number, number>()
  for (let i = 1; i < Math.min(records.length, 500); i++) {
    const m = Math.round((records[i].time.getTime() - records[i - 1].time.getTime()) / 60_000)
    if (m > 0) counts.set(m, (counts.get(m) ?? 0) + 1)
  }
  const m = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 5
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}

/** Rain values as SWMM reads them (intensity, depth per step or cumulative depth) → rate and running total.
 *  SWMM rain files skip dry steps, so a gap longer than the interval is drawn as no rain. */
export function toRainPoints(records: SwmmDatRecord[], format: string, interval: string): RainPoint[] {
  if (!records.length) return []
  const dtHr = Math.max(minutesOf(interval) || 5, 1e-6) / 60
  const fmt = format.toUpperCase()
  const t0 = records[0].time.getTime()
  let total = 0
  const out: RainPoint[] = []
  const at = (h: number, rate: number, cum: number) => ({ timeHr: Number(h.toFixed(4)), value: Number(rate.toFixed(6)), cumulative: Number(cum.toFixed(4)), label: `${h.toFixed(2)} h` })
  records.forEach((r, i) => {
    let rate = r.value
    if (fmt === 'VOLUME') rate = r.value / dtHr
    // Cumulative depth restarts after a dry gap, so a drop means a new storm.
    if (fmt === 'CUMULATIVE') rate = i && r.value >= records[i - 1].value ? (r.value - records[i - 1].value) / dtHr : 0
    const h = (r.time.getTime() - t0) / 3_600_000
    const prev = out[out.length - 1]
    if (prev && prev.value > 0 && h - prev.timeHr > dtHr * 1.001) out.push(at(prev.timeHr + dtHr, 0, total))
    out.push(at(h, rate, total))
    total += Math.max(rate, 0) * dtHr
  })
  return out
}

/** "Peak 2.12 in/hr · 3.00 in in 24 hr" */
export function rainSummary(pts: RainPoint[], rateUnit: string, depthUnit: string) {
  if (!pts.length) return ''
  const peak = Math.max(...pts.map((p) => p.value))
  const last = pts[pts.length - 1]
  let dt = 0
  for (let i = 1; i < Math.min(pts.length, 50); i++) {
    const d = pts[i].timeHr - pts[i - 1].timeHr
    if (d > 0 && (!dt || d < dt)) dt = d
  }
  const total = (last.cumulative ?? 0) + last.value * dt
  const span = last.timeHr + dt
  return `Peak ${peak.toFixed(3)} ${rateUnit} · ${total.toFixed(2)} ${depthUnit} over ${Number(span.toFixed(1))} hr · ${pts.length.toLocaleString()} steps`
}

const kindLabel: Record<Storm['kind'], string> = { model: 'Model', design: 'Design', record: 'Record' }

/** The project's storms, the model's own rain first: what each run rains on, and which scenarios have run under each. */
export function StormsView({ onMake, select, gage, modelPreview }: { onMake: (v: RainView) => void; select?: string | null; gage?: ReactNode; modelPreview?: ReactNode }) {
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const storms = useQuery({ queryKey: ['storms'], queryFn: api.listStorms, retry: false })
  const matrix = useQuery({ queryKey: ['run-matrix'], queryFn: api.runMatrix, retry: false })
  const list = useMemo(() => {
    const all = storms.data?.storms ?? []
    return [...all.filter((s) => s.kind === 'model'), ...all.filter((s) => s.kind !== 'model')]
  }, [storms.data])
  const made = list.filter((s) => s.kind !== 'model')
  const [picked, setPicked] = useState<string | null>(select ?? null)
  useEffect(() => {
    if (select) setPicked(select)
  }, [select])
  const [deleting, setDeleting] = useState<Storm | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ s: Storm; x: number; y: number } | null>(null)
  useEffect(() => {
    if (!list.some((s) => s.id === picked)) setPicked(made[0]?.id ?? list[0]?.id ?? null)
  }, [list, made, picked])
  const current = list.find((s) => s.id === picked) ?? null
  const isModel = current?.kind === 'model'
  const text = useQuery({ queryKey: ['storm-text', picked], queryFn: () => api.stormText(picked!), enabled: Boolean(picked) && !isModel, retry: false })
  const pts = useMemo(() => {
    const t = text.data
    if (!t) return []
    return toRainPoints(parseSwmmDatFile(t.text).records, t.format ?? 'VOLUME', t.interval ?? '0:05')
  }, [text.data])
  const depthU = (current?.units ?? 'IN').toLowerCase()
  const scenarioName = useMemo(() => new Map((matrix.data?.scenarios ?? []).map((x) => [x.id, x.name])), [matrix.data])
  /** Scenarios with results under a storm, and whether those are out of date. */
  const runsUnder = (id: string) => (matrix.data?.cells ?? []).filter((c) => c.storm === id && c.has_results).map((c) => ({ name: scenarioName.get(c.scenario) ?? c.scenario, stale: c.stale }))
  const active = storms.data?.active ?? 'model'

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { name?: string; after_hours?: number } }) => api.updateStorm(id, body),
    onSuccess: () => invalidateProjectQueries(qc),
    onError: (e: Error) => toast({ title: 'Couldn’t change the storm', description: e.message, tone: 'danger' }),
  })
  const open = useMutation({
    mutationFn: (id: string) => api.setActiveStorm(id),
    onSuccess: (_r, id) => {
      invalidateProjectQueries(qc)
      toast({ title: `Running under ${list.find((s) => s.id === id)?.name ?? 'the storm'}`, description: 'Run the model to see results for it. The .inp is not changed.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t switch storms', description: e.message, tone: 'danger' }),
  })
  const actions = (s: Storm): RowAction[] => [
    { label: 'Run under this storm', icon: <Play className="h-3.5 w-3.5" />, on: () => open.mutate(s.id), hide: active === s.id },
    { label: 'Rename', icon: <Pencil className="h-3.5 w-3.5" />, on: () => (setPicked(s.id), setRenaming(s.id)), hide: s.kind === 'model' },
    { label: 'Edit the rain gage', icon: <Gauge className="h-3.5 w-3.5" />, on: () => onMake('gages'), hide: s.kind !== 'model' },
    { label: 'Delete…', icon: <Trash2 className="h-3.5 w-3.5" />, on: () => setDeleting(s), danger: true, separator: true, hide: s.kind === 'model' },
  ]
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteStorm(id),
    onSuccess: () => invalidateProjectQueries(qc),
    onError: (e: Error) => toast({ title: 'Couldn’t delete the storm', description: e.message, tone: 'danger' }),
  })

  const summary = (s: Storm) =>
    s.kind === 'model'
      ? (s.note ?? 'What the rain gages in the .inp read')
      : [s.total != null ? `${Number(s.total.toFixed(2))} ${(s.units ?? 'IN').toLowerCase()}` : null, s.duration_hr ? `${s.duration_hr} hr` : null, s.interval ? `every ${intervalLabel(s.interval)}` : null]
          .filter(Boolean)
          .join(' · ')

  return (
    <>
      <ViewHeader
        title="Storms"
        actions={
          <>
            <ManualLink href={MANUAL.rainfall}>In the manual</ManualLink>
            <Button
              variant="primary"
              aria-haspopup="menu"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setNewMenu({ x: r.right - 224, y: r.bottom + 4 })
              }}
            >
              New storm <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </>
        }
      >
        The rain your runs use. Every scenario can run under every storm.
      </ViewHeader>
      {gage}
      {storms.isLoading ? (
        <p className="m-0 text-[13px] text-muted">Loading…</p>
      ) : storms.isError ? (
        <p className="m-0 text-[13px] text-danger">{(storms.error as Error).message}</p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            <ul role="listbox" aria-label="Storms" className="m-0 list-none overflow-hidden rounded-[var(--radius-panel)] border border-border bg-elevated p-0">
              {list.map((s) => {
                const on = s.id === picked
                const runs = runsUnder(s.id)
                return (
                  <li
                    key={s.id}
                    role="option"
                    aria-selected={on}
                    className="border-t border-border first:border-t-0"
                    onContextMenu={(e) => {
                      if ((e.target as HTMLElement).closest('input')) return
                      e.preventDefault()
                      setPicked(s.id)
                      setMenu({ s, x: e.clientX, y: e.clientY })
                    }}
                  >
                    <div className={cn('group flex items-center gap-2 px-3 py-2.5', on ? 'bg-fg/[0.07]' : 'hover:bg-fg/[0.04]')}>
                      {renaming === s.id ? (
                        <StormName
                          name={s.name}
                          onDone={(name) => {
                            setRenaming(null)
                            if (name && name !== s.name) patch.mutate({ id: s.id, body: { name } })
                          }}
                        />
                      ) : (
                        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setPicked(s.id)} onDoubleClick={() => s.kind !== 'model' && setRenaming(s.id)}>
                          <span className="flex items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-fg">{s.kind === 'model' ? 'The model’s own rain' : s.name}</span>
                            {s.kind !== 'model' && <span className="shrink-0 rounded border border-border px-1 text-[10.5px] text-muted">{kindLabel[s.kind]}</span>}
                            {active === s.id && <span className="shrink-0 rounded bg-accent/15 px-1 text-[10.5px] font-medium text-accent-soft">In use</span>}
                          </span>
                          <span className="mt-0.5 block truncate text-[11.5px] tabular-nums text-muted">{summary(s)}</span>
                          {runs.length > 0 && (
                            <span className="mt-1 flex flex-wrap gap-1">
                              {runs.map((r) => (
                                <span key={r.name} title={r.stale ? 'Results are out of date' : 'Has results'} className={cn('inline-flex items-center gap-1 rounded-full border px-1.5 text-[10.5px]', r.stale ? 'border-warning/40 text-warning' : 'border-border text-fg-soft')}>
                                  <span className={cn('h-1.5 w-1.5 rounded-full', r.stale ? 'bg-warning' : 'bg-success')} aria-hidden />
                                  {r.name}
                                </span>
                              ))}
                            </span>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`More for ${s.name}`}
                        aria-haspopup="menu"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect()
                          setMenu({ s, x: r.right - 224, y: r.bottom + 4 })
                        }}
                        className="rounded p-1 text-muted opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
            {!made.length && (
              <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-8 text-center">
                <Droplets className="mx-auto h-6 w-6 text-ic-rain" aria-hidden />
                <p className="m-0 mt-2 text-[13px] text-fg">No storms yet, so runs use the model’s own rain.</p>
                <div className="mt-3 flex justify-center gap-2">
                  <Button size="sm" variant="primary" onClick={() => onMake('design')}>Make a design storm</Button>
                  <Button size="sm" variant="outline" onClick={() => onMake('record')}>Download a rain record</Button>
                </div>
              </div>
            )}
          </div>
          <div className="min-w-0 rounded-[var(--radius-panel)] border border-border bg-elevated p-4">
            {current && (
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
                <h2 className="m-0 text-[13px] font-semibold text-fg">{isModel ? 'The model’s own rain' : current.name}</h2>
                {!isModel && <span className="text-[11.5px] tabular-nums text-muted">{rainSummary(pts, `${depthU}/hr`, depthU)}</span>}
              </div>
            )}
            {isModel ? (
              <div className="text-[12.5px] text-fg-soft">
                {modelPreview ?? <p className="m-0">{current?.note ?? 'The rain the .inp’s gages read.'}</p>}
                {active !== 'model' && (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
                    <Button size="sm" variant="ghost" onClick={() => open.mutate('model')}>
                      <Play className="h-3.5 w-3.5" /> Run under it
                    </Button>
                  </div>
                )}
              </div>
            ) : text.isError ? (
              <p className="m-0 text-[12.5px] text-danger">{(text.error as Error).message}</p>
            ) : pts.length ? (
              <Hyetograph data={pts} rateUnit={`${depthU}/hr`} depthUnit={depthU} />
            ) : (
              <p className="m-0 text-[13px] text-muted">{text.isLoading ? 'Loading…' : 'No rain values to plot.'}</p>
            )}
            {current && !isModel && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-[12px] text-muted">
                <AfterHours key={current.id} value={current.after_hours ?? 0} onSave={(h) => patch.mutate({ id: current.id, body: { after_hours: h } })} />
                {active !== current.id && (
                  <Button size="sm" variant="ghost" onClick={() => open.mutate(current.id)}>
                    <Play className="h-3.5 w-3.5" /> Run under it
                  </Button>
                )}
                {current.note && <span className="min-w-0 flex-1 text-right">{current.note}</span>}
              </div>
            )}
          </div>
        </div>
      )}
      <RowMenu
        at={newMenu}
        label="New storm"
        onClose={() => setNewMenu(null)}
        actions={[
          { label: 'Design storm (NOAA Atlas 14)', icon: <CloudRain className="h-3.5 w-3.5" />, on: () => onMake('design') },
          { label: 'Rain record (measured rain)', icon: <CloudSun className="h-3.5 w-3.5" />, on: () => onMake('record') },
          { label: 'Type a time series', icon: <LayoutGrid className="h-3.5 w-3.5" />, on: () => navigate('/series') },
        ]}
      />
      <RowMenu at={menu} label={menu ? `Storm ${menu.s.name}` : ''} actions={menu ? actions(menu.s) : []} onClose={() => setMenu(null)} />
      <AlertDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? ''}?`}
        description="Its rain file and the results run under it are deleted. The model is not changed."
        confirmLabel="Delete"
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id)
          setDeleting(null)
        }}
      />
    </>
  )
}

function StormName({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [v, setV] = useState(name)
  return (
    <input
      autoFocus
      aria-label={`Name of ${name}`}
      className="field h-8 min-w-0 flex-1 text-[13px] font-medium"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => onDone(v.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') onDone(null)
      }}
    />
  )
}

/** How long a run keeps going after the storm's last rain, so the system can drain. */
function AfterHours({ value, onSave }: { value: number; onSave: (h: number) => void }) {
  const [v, setV] = useState(String(value))
  const commit = () => {
    const n = Number(v)
    if (Number.isFinite(n) && n >= 0 && n !== value) onSave(n)
    else setV(String(value))
  }
  return (
    <label className="flex items-center gap-2" title="Runs under this storm end this long after its last rain, so the system can drain">
      Keep running after it
      <input
        type="number"
        min={0}
        step={1}
        className="field h-7 w-16 py-0 text-[12px] tabular-nums"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      hours
    </label>
  )
}

/** Every rain gage's rain on one chart (step lines, one colour per gage) with each gage's peak and total.
 *  After the OpenSWMM GUI's (SWMMVis) rain gage overlay. */
export function GagesChart({ gages, rateUnit, depthUnit, height = 280 }: { gages: GageRain[]; rateUnit: string; depthUnit: string; height?: number }) {
  const { rows, names } = useMemo(() => mergeGageRain(gages), [gages])
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  if (!rows.length) return <p className="m-0 text-[12px] text-muted">No rain values found to plot.</p>
  const colour = (i: number) => PALETTE[i % PALETTE.length]
  return (
    <div>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={rows} margin={{ top: 6, right: 12, bottom: 14, left: 4 }}>
          <CartesianGrid strokeDasharray="2 4" stroke="var(--color-border)" vertical={false} />
          <XAxis
            dataKey="timeHr"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickCount={8}
            tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
            stroke="var(--color-border)"
            tickFormatter={(v) => `${Number(Number(v).toFixed(1))}`}
            label={{ value: 'Time from the first rain (hr)', position: 'insideBottom', offset: -10, fontSize: 11, fill: 'var(--color-muted)' }}
          />
          <YAxis
            width={48}
            tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
            stroke="var(--color-border)"
            label={{ value: `Intensity (${rateUnit})`, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)', style: { textAnchor: 'middle' } }}
          />
          <Tooltip
            contentStyle={{ background: 'var(--color-elevated)', border: '1px solid var(--color-border)', borderRadius: 8, fontSize: 11 }}
            labelFormatter={(h) => `${Number(h).toFixed(2)} h`}
            formatter={(v, n) => [`${Number(v).toFixed(3)} ${rateUnit}`, String(n)]}
          />
          {names.map((n, i) =>
            hidden.has(n) ? null : (
              <Line key={n} type="stepAfter" dataKey={n} name={n} stroke={colour(i)} strokeWidth={1.6} dot={false} connectNulls isAnimationActive={false} />
            ),
          )}
        </ComposedChart>
      </ResponsiveContainer>
      <table className="mt-2 w-full text-[12px] tabular-nums">
        <thead className="text-left text-[11px] text-muted">
          <tr>
            <th className="py-1 font-medium">Gage</th>
            <th className="py-1 text-right font-medium">Peak ({rateUnit})</th>
            <th className="py-1 text-right font-medium">Total ({depthUnit})</th>
          </tr>
        </thead>
        <tbody>
          {names.map((n, i) => {
            const g = gages.find((x) => x.name === n)!
            const t = gageTotals(g.pts)
            const off = hidden.has(n)
            return (
              <tr key={n} className="border-t border-border">
                <td className="py-1">
                  <button
                    type="button"
                    className={cn('inline-flex items-center gap-2 text-left hover:text-fg', off ? 'text-muted line-through' : 'text-fg-soft')}
                    title={off ? 'Show on the chart' : 'Hide from the chart'}
                    onClick={() => setHidden((s) => { const x = new Set(s); if (x.has(n)) x.delete(n); else x.add(n); return x })}
                  >
                    <span className="h-0.5 w-4 rounded" style={{ background: colour(i) }} />
                    {n}
                  </button>
                </td>
                <td className="py-1 text-right">{t.peak.toFixed(3)}</td>
                <td className="py-1 text-right">{t.total.toFixed(2)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
