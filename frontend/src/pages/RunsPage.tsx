/**
 * Runs: every scenario (a version of the model) under every storm (a
 * rainfall event), as a grid. Each cell is one simulation with its own
 * results. Click a cell to look at it; tick cells and run them in one go;
 * pick any other cell to compare against.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ShieldAlert, ArrowLeftRight, CheckCircle2, CloudRain, Eye, FileText, GitBranch, History, LayoutGrid, Loader2, Map as MapIcon, MoreHorizontal, Play, Plus, RotateCw, Square, Trash2, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, type RunCell, type RunMatrix, type Storm } from '../api/client'
import { AlertDialog, Button, PageHeader, useToast } from '../components/ui'
import { SectionNav } from '../components/layout/SectionNav'
import { WorstCase } from '../components/results/WorstCase'
import { DesignChecksLink, ProblemElements } from '../components/results/ProblemElements'
import { ManualLink } from '../components/ManualLink'
import { cn } from '../lib/cn'
import { useCompare } from '../lib/compare'
import { MANUAL } from '../lib/manual'
import { invalidateProjectQueries } from '../lib/projectQueries'
import { formatVolume } from '../lib/units'

type Metric = 'flooded_nodes' | 'flood_volume' | 'surcharged_nodes' | 'surcharged_conduits'
const METRICS: { k: Metric; label: string; short: string }[] = [
  { k: 'flood_volume', label: 'Flood volume', short: 'flood vol.' },
  { k: 'flooded_nodes', label: 'Flooded nodes', short: 'flooded' },
  { k: 'surcharged_nodes', label: 'Surcharged nodes', short: 'surcharged' },
  { k: 'surcharged_conduits', label: 'Surcharged conduits', short: 'surch. pipes' },
]

function tree(list: RunMatrix['scenarios']) {
  const out: { s: RunMatrix['scenarios'][number]; depth: number }[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const s of list.filter((x) => (x.parent ?? null) === parent)) {
      out.push({ s, depth })
      walk(s.id, depth + 1)
    }
  }
  walk(null, 0)
  for (const s of list) if (!out.some((o) => o.s.id === s.id)) out.push({ s, depth: 0 })
  return out
}

const key = (scenario: string, storm: string) => `${scenario}~${storm}`

/** The worse of the runoff and routing continuity errors, in percent. EPA SWMM treats over 10% as
 *  a run to distrust; PCSWMM flags anything over 1%. */
function continuity(c: RunCell): { pct: number; level: 'ok' | 'warn' | 'bad'; text: string } | null {
  const ro = c.summary?.runoff_continuity_pct
  const rt = c.summary?.routing_continuity_pct
  const vals = [ro, rt].filter((v): v is number => v != null && Number.isFinite(v))
  if (!vals.length) return null
  const pct = vals.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a))
  const level = Math.abs(pct) > 10 ? 'bad' : Math.abs(pct) > 1 ? 'warn' : 'ok'
  const f = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(2)}%`)
  return { pct, level, text: `Continuity error: runoff ${f(ro)}, routing ${f(rt)}` }
}

function when(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

type View = 'grid' | 'log' | 'worst' | 'problems'
const VIEWS: { id: View; label: string; icon: LucideIcon; group: string }[] = [
  { id: 'grid', label: 'Scenarios × storms', icon: LayoutGrid, group: 'Runs' },
  { id: 'log', label: 'Run log', icon: History, group: 'Runs' },
  { id: 'worst', label: 'Worst case', icon: ShieldAlert, group: 'Results' },
  { id: 'problems', label: 'Problems', icon: AlertTriangle, group: 'Checks' },
]

type MenuAction = { label: string; icon: ReactNode; on: () => void; hide?: boolean }

function stormDetail(s: Storm) {
  if (s.kind === 'model') return s.note ?? 'as the rain gages are set'
  const parts: string[] = []
  if (s.total != null) parts.push(`${s.total.toFixed(2)} ${s.units === 'MM' ? 'mm' : 'in'}`)
  if (s.start && s.end) {
    const h = (new Date(s.end).getTime() - new Date(s.start).getTime()) / 3.6e6
    if (Number.isFinite(h)) parts.push(h >= 48 ? `${Math.round(h / 24)} days` : `${Math.round(h)} h`)
  }
  return parts.join(' · ')
}

export function RunsPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const compare = useCompare()
  const matrix = useQuery({ queryKey: ['run-matrix'], queryFn: api.runMatrix })
  const [metric, setMetric] = useState<Metric>('flood_volume')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirmStorm, setConfirmStorm] = useState<Storm | null>(null)
  const [menu, setMenu] = useState<{ c: RunCell; x: number; y: number } | null>(null)
  const [params, setParams] = useSearchParams()
  const view: View = VIEWS.some((v) => v.id === params.get('section')) ? (params.get('section') as View) : 'grid'
  const setView = (v: View) => setParams((p) => {
    const n = new URLSearchParams(p)
    if (v === 'grid') n.delete('section')
    else n.set('section', v)
    return n
  }, { replace: true })
  const batch = useQuery({ queryKey: ['run-batch'], queryFn: api.batchStatus, refetchInterval: (q) => (q.state.data?.running ? 1000 : false) })
  const wasRunning = useRef(false)

  // When a batch finishes, refresh the grid and anything showing results.
  useEffect(() => {
    const running = Boolean(batch.data?.running)
    if (wasRunning.current && !running) {
      invalidateProjectQueries(qc)
      const failed = batch.data?.items.filter((i) => i.state === 'failed') ?? []
      toast(
        failed.length
          ? { title: `${failed.length} run${failed.length === 1 ? '' : 's'} failed`, description: failed[0]?.note ?? undefined, tone: 'danger' }
          : { title: 'Runs finished', tone: 'success' },
      )
    }
    if (running) void qc.invalidateQueries({ queryKey: ['run-matrix'] })
    wasRunning.current = running
  }, [batch.data, qc, toast])

  // A right-click menu closes on any click elsewhere, a key or a scroll.
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])

  const m = matrix.data
  const rows = useMemo(() => (m ? tree(m.scenarios) : []), [m])
  const cellOf = useMemo(() => new Map((m?.cells ?? []).map((c) => [key(c.scenario, c.storm), c])), [m])
  // Cells running now: one at a time in this browser, several at once on the Runner.
  const runningKeys = new Set((batch.data?.running ? batch.data.items.filter((i) => i.state === 'running') : []).map((i) => key(i.scenario, i.storm)))
  const queued = new Set((batch.data?.running ? batch.data.items.filter((i) => i.state === 'waiting') : []).map((i) => key(i.scenario, i.storm)))
  // Runs that failed in the last batch keep saying so (and why) until they are run again.
  const failed = new Map((batch.data?.items ?? []).filter((i) => i.state === 'failed').map((i) => [key(i.scenario, i.storm), i.note ?? 'The run failed']))
  const max = Math.max(0, ...(m?.cells ?? []).map((c) => Number(c.summary?.[metric] ?? 0)))
  const rawUnits = m?.cells.find((c) => c.summary?.flood_volume_units)?.summary?.flood_volume_units ?? ''
  const units = rawUnits.replace(/^10\^6\s*gal$/i, 'ft³ flooded').replace(/^10\^6\s*(ltr|liters?)$/i, 'ML')

  const open = useMutation({
    mutationFn: async ({ c }: { c: RunCell; to: string }) => {
      if (!m) return
      if (c.scenario !== m.active.scenario) await api.setActiveScenario(c.scenario)
      if (c.storm !== m.active.storm) await api.setActiveStorm(c.storm)
    },
    onSuccess: (_d, { to }) => {
      invalidateProjectQueries(qc)
      navigate(to)
    },
    onError: (e: Error) => toast({ title: 'Couldn’t open those results', description: e.message, tone: 'danger' }),
  })
  const run = useMutation({
    mutationFn: (cells: { scenario: string; storm: string }[]) => api.startBatch(cells.map(({ scenario, storm }) => ({ scenario, storm }))),
    onSuccess: (d) => {
      qc.setQueryData(['run-batch'], d)
      setPicked(new Set())
    },
    onError: (e: Error) => toast({ title: 'Couldn’t start the runs', description: e.message, tone: 'danger' }),
  })
  const stop = useMutation({ mutationFn: api.cancelBatch, onSuccess: (d) => qc.setQueryData(['run-batch'], d) })
  const removeStorm = useMutation({
    mutationFn: (id: string) => api.deleteStorm(id),
    onSuccess: () => {
      setConfirmStorm(null)
      invalidateProjectQueries(qc)
    },
    onError: (e: Error) => toast({ title: 'Couldn’t delete the storm', description: e.message, tone: 'danger' }),
  })

  if (!m) {
    return <div className="p-6 text-[13px]">{matrix.isError ? <span className="text-danger">{(matrix.error as Error).message}</span> : <span className="text-muted">Loading…</span>}</div>
  }

  const all = m.cells
  const missing = all.filter((c) => !c.has_results)
  const stale = all.filter((c) => c.stale)
  const pickedCells = all.filter((c) => picked.has(key(c.scenario, c.storm)))
  const busy = Boolean(batch.data?.running) || run.isPending
  const toggle = (c: RunCell) =>
    setPicked((p) => {
      const n = new Set(p)
      const k = key(c.scenario, c.storm)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
  /** A bar down the cell's left edge: green with no flooding, amber to red as it gets worse. */
  const severity = (c: RunCell) => {
    const v = Number(c.summary?.[metric] ?? 0)
    if (!c.has_results) return undefined
    if (v <= 0) return 'var(--color-success)'
    const t = max > 0 ? v / max : 0
    return t < 0.34 ? '#f0a13a' : t < 0.67 ? '#e2672b' : '#d4361f'
  }
  /** Against the scenario it was copied from, under the same storm: "−44% vs Base". */
  const vsParent = (c: RunCell): string | null => {
    const parent = m.scenarios.find((x) => x.id === c.scenario)?.parent
    if (!parent || !c.has_results) return null
    const pc = cellOf.get(key(parent, c.storm))
    if (!pc?.has_results) return null
    const v = Number(c.summary?.[metric] ?? 0)
    const pv = Number(pc.summary?.[metric] ?? 0)
    const name = m.scenarios.find((x) => x.id === parent)?.name ?? 'parent'
    if (pv === 0) return v === 0 ? `same as ${name}` : `new vs ${name}`
    const pct = Math.round(((v - pv) / pv) * 100)
    return pct === 0 ? `same as ${name}` : `${pct > 0 ? '+' : '−'}${Math.abs(pct)}% vs ${name}`
  }
  const actions = (c: RunCell): MenuAction[] => {
    const isActive = m.active.scenario === c.scenario && m.active.storm === c.storm
    const isTarget = compare.target?.id === c.id
    return [
      { label: isActive ? 'Show on the map' : 'View on the map', icon: <MapIcon className="h-3.5 w-3.5" />, on: () => open.mutate({ c, to: '/map' }), hide: !c.has_results },
      { label: 'Open the status report', icon: <FileText className="h-3.5 w-3.5" />, on: () => open.mutate({ c, to: '/results?tab=report' }), hide: !c.has_results },
      { label: c.has_results ? 'Run again' : 'Run', icon: c.has_results ? <RotateCw className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />, on: () => run.mutate([c]), hide: busy },
      { label: isTarget ? 'Stop comparing' : 'Compare with the results you’re viewing', icon: <ArrowLeftRight className="h-3.5 w-3.5" />, on: () => compare.setTarget(isTarget ? null : c.id), hide: !c.has_results || isActive },
    ].filter((a) => !a.hide)
  }
  const fmt = (c: RunCell, k: Metric) => {
    const v = c.summary?.[k]
    if (v == null) return '—'
    if (k === 'flood_volume') {
      if (Number(v) === 0) return 'No flooding'
      // US volumes in ft³ ("1.05 million"); the unit sits beside the number.
      if (/^10\^6\s*gal$/i.test(rawUnits)) return formatVolume(Number(v), rawUnits).replace(/ ft³$/, '')
      return `${Number(v).toFixed(Number(v) < 1 ? 3 : 2)}`
    }
    return String(v)
  }

  const scenName = new Map(m.scenarios.map((x) => [x.id, x.name]))
  const stormName = new Map(m.storms.map((x) => [x.id, x.name]))
  /** One run's status, worst first: what the Run log and Problems show. */
  const statusOf = (c: RunCell): { label: string; tone: 'muted' | 'ok' | 'warn' | 'bad'; problem: boolean; note?: string } => {
    const k = key(c.scenario, c.storm)
    if (runningKeys.has(k)) return { label: 'Running', tone: 'muted', problem: false }
    if (queued.has(k)) return { label: 'Queued', tone: 'muted', problem: false }
    const f = failed.get(k)
    if (f) return { label: 'Failed', tone: 'bad', problem: true, note: f }
    if (!c.has_results) return { label: 'Not run', tone: 'muted', problem: false }
    const cont = continuity(c)
    if (cont?.level === 'bad') return { label: `Continuity ${cont.pct.toFixed(1)}%`, tone: 'bad', problem: true, note: cont.text }
    if (cont?.level === 'warn') return { label: `Continuity ${cont.pct.toFixed(1)}%`, tone: 'warn', problem: true, note: cont.text }
    const w = Number(c.summary?.warnings ?? 0)
    if (w > 0) return { label: `${w} warning${w === 1 ? '' : 's'}`, tone: 'warn', problem: true }
    if (c.stale) return { label: 'Out of date', tone: 'warn', problem: true, note: 'The model or storm changed after this run' }
    return { label: 'OK', tone: 'ok', problem: false }
  }
  const ran = all.filter((c) => c.has_results).sort((a, b) => String(b.finished ?? '').localeCompare(String(a.finished ?? '')))
  const problems = all.filter((c) => statusOf(c).problem)
  const fmtPct = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(2)}%`)
  const runTable = (list: RunCell[]) => (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr className="whitespace-nowrap border-b border-border bg-fg/[0.02] text-left text-[12px] text-muted">
            <th className="px-3 py-2 font-medium">Scenario</th>
            <th className="px-3 py-2 font-medium">Storm</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Ran</th>
            <th className="px-3 py-2 text-right font-medium">Flood volume{units ? ` (${units})` : ''}</th>
            <th className="px-3 py-2 text-right font-medium">Flooded nodes</th>
            <th className="px-3 py-2 text-right font-medium">Runoff continuity</th>
            <th className="px-3 py-2 text-right font-medium">Routing continuity</th>
            <th className="px-3 py-2 text-right font-medium">Warnings</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {list.map((c) => {
            const st = statusOf(c)
            const isActive = m.active.scenario === c.scenario && m.active.storm === c.storm
            return (
              <tr
                key={c.id}
                className="group whitespace-nowrap border-b border-border last:border-b-0 hover:bg-fg/[0.03]"
                onContextMenu={(e) => {
                  if (!actions(c).length) return
                  e.preventDefault()
                  setMenu({ c, x: e.clientX, y: e.clientY })
                }}
              >
                <td className="px-3 py-1.5 font-medium text-fg">
                  {scenName.get(c.scenario) ?? c.scenario}
                  {isActive ? <span className="ml-1.5 text-[10.5px] font-medium text-accent-soft">viewing</span> : null}
                </td>
                <td className="px-3 py-1.5 text-fg-soft">{stormName.get(c.storm) ?? c.storm}</td>
                <td className="px-3 py-1.5" title={st.note}>
                  <span className={cn(st.tone === 'bad' ? 'font-medium text-danger' : st.tone === 'warn' ? 'text-warning' : st.tone === 'ok' ? 'text-success' : 'text-muted')}>{st.label}</span>
                  {st.label === 'Failed' && st.note ? <span className="block min-w-[14rem] max-w-xs whitespace-normal text-[11px] text-danger/90">{st.note}</span> : null}
                </td>
                <td className="px-3 py-1.5 text-muted">{when(c.finished) || '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{c.has_results ? fmt(c, 'flood_volume') : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{c.has_results ? fmt(c, 'flooded_nodes') : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{c.has_results ? fmtPct(c.summary?.runoff_continuity_pct) : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{c.has_results ? fmtPct(c.summary?.routing_continuity_pct) : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{c.has_results ? (c.summary?.warnings ?? '—') : '—'}</td>
                <td className="px-1 py-1.5">
                  {actions(c).length ? (
                    <button
                      type="button"
                      aria-label={`More for ${scenName.get(c.scenario) ?? c.scenario} under ${stormName.get(c.storm) ?? c.storm}`}
                      className="grid h-6 w-6 place-items-center rounded text-muted opacity-0 hover:bg-fg/10 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect()
                        setMenu({ c, x: r.left, y: r.bottom + 4 })
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
  const empty = (title: string, done = false) => (
    <section className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
      {done ? <CheckCircle2 className="mx-auto h-7 w-7 text-ic-scen" aria-hidden /> : <LayoutGrid className="mx-auto h-7 w-7 text-ic-scen" aria-hidden />}
      <p className="mx-auto mb-4 mt-3 max-w-lg text-[13px] text-fg-soft">{title}</p>
      {!done && !busy ? (
        <Button variant="primary" disabled={!missing.length && !stale.length} onClick={() => run.mutate([...missing, ...stale])}>
          <Play className="h-3.5 w-3.5" /> Run {missing.length + stale.length} not run or out of date
        </Button>
      ) : null}
    </section>
  )

  const runActions = busy ? (
    <Button variant="outline" onClick={() => stop.mutate()}>
      <Square className="h-3.5 w-3.5" /> Stop
    </Button>
  ) : null

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <SectionNav
        label="Runs"
        tone="text-ic-scen"
        value={view}
        onChange={(v) => setView(v as View)}
        items={VIEWS.map((v) => ({ ...v, count: v.id === 'grid' ? all.length : v.id === 'log' ? ran.length : v.id === 'worst' ? null : problems.length }))}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="mx-auto max-w-6xl px-5 pb-10 pt-5 sm:px-6">
        {view === 'log' ? (
          <>
            <PageHeader title="Run log" description="Every run with results, newest first." actions={<>{runActions}<ManualLink href={MANUAL.results}>In the manual</ManualLink></>} />
            {ran.length ? runTable(ran) : empty('Nothing has run yet.')}
          </>
        ) : view === 'worst' ? (
          <>
            <PageHeader title="Worst case" description="Each element's worst result over a scenario's storms, and the storm that gave it." actions={<>{runActions}<ManualLink href={MANUAL.results}>In the manual</ManualLink></>} />
            <WorstCase matrix={m} onGoToGrid={() => setView('grid')} />
          </>
        ) : view === 'problems' ? (
          <>
            <PageHeader title="Problems" description="Failed runs, continuity errors over 1%, warnings and out-of-date results." actions={<>{runActions}<ManualLink href={MANUAL.results}>In the manual</ManualLink></>} />
            {problems.length ? runTable(problems) : ran.length ? empty('No problems: every run finished, is up to date, has no warnings and keeps continuity within 1%.', true) : empty('Nothing has run yet.')}
            <DesignChecksLink />
            <ProblemElements matrix={m} />
          </>
        ) : (
        <>
        <PageHeader
          title="Scenarios × storms"
          description="Every scenario under every storm. Right-click a run for more."
          actions={
            busy ? (
              <Button variant="outline" onClick={() => stop.mutate()}>
                <Square className="h-3.5 w-3.5" /> Stop
              </Button>
            ) : (
              <>
                {pickedCells.length ? (
                  <Button variant="primary" onClick={() => run.mutate(pickedCells)}>
                    <Play className="h-3.5 w-3.5" /> Run {pickedCells.length} selected
                  </Button>
                ) : null}
                <Button variant={pickedCells.length || (!missing.length && !stale.length) ? 'outline' : 'primary'} disabled={!missing.length && !stale.length} onClick={() => run.mutate([...missing, ...stale])}>
                  <Play className="h-3.5 w-3.5" /> {missing.length || stale.length ? `Run ${missing.length + stale.length} not run or out of date` : 'All up to date'}
                </Button>
                <ManualLink href={MANUAL.results}>In the manual</ManualLink>
              </>
            )
          }
        />

        <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-muted">Show</span>
          <div className="flex gap-0.5 rounded-lg border border-border p-0.5" role="radiogroup" aria-label="Number shown in each cell">
            {METRICS.map((x) => (
              <button
                key={x.k}
                type="button"
                role="radio"
                aria-checked={metric === x.k}
                onClick={() => setMetric(x.k)}
                className={cn('h-7 rounded-md px-2.5', metric === x.k ? 'bg-fg/[0.08] font-medium text-fg' : 'text-muted hover:text-fg')}
              >
                {x.label}
              </button>
            ))}
          </div>
          {busy && batch.data ? (
            <span className="ml-auto inline-flex items-center gap-1.5 text-muted" aria-live="polite">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {batch.data.where === 'computer' || batch.data.where === 'neer'
                ? `${batch.data.where === 'neer' ? 'On NEER' : 'On this computer'}: ${batch.data.items.filter((i) => i.state === 'done' || i.state === 'failed').length} of ${batch.data.items.length} done, ${runningKeys.size} running`
                : `Running ${batch.data.items.filter((i) => i.state === 'done' || i.state === 'failed').length + 1} of ${batch.data.items.length}`}
            </span>
          ) : null}
        </div>

        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-border bg-fg/[0.02]">
                <th className="w-56 px-3 py-2 text-left align-bottom font-medium text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <GitBranch className="h-3.5 w-3.5 text-ic-scen" /> Scenario
                  </span>
                  <span className="mx-1 text-border-strong">×</span>
                  <span className="inline-flex items-center gap-1.5">
                    <CloudRain className="h-3.5 w-3.5 text-ic-rain" /> Storm
                  </span>
                </th>
                {m.storms.map((s) => (
                  <th key={s.id} className="group w-56 min-w-[11rem] px-3 py-2 text-left align-bottom">
                    <div className="flex items-start gap-1">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-fg" title={s.note ?? undefined}>
                          {s.name}
                        </div>
                        <div className="truncate text-[11px] font-normal text-muted">{stormDetail(s)}</div>
                      </div>
                      {s.kind !== 'model' ? (
                        <button
                          type="button"
                          aria-label={`Delete ${s.name}`}
                          title={`Delete ${s.name} and its results`}
                          className="rounded p-0.5 text-muted opacity-0 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                          onClick={() => setConfirmStorm(s)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </th>
                ))}
                <th className="px-3 py-2 text-left align-bottom">
                  <Link to="/storm" className="inline-flex items-center gap-1 text-[12px] font-normal text-accent-soft hover:underline">
                    <Plus className="h-3.5 w-3.5" /> Add storm
                  </Link>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, depth }) => (
                <tr key={s.id} className="border-b border-border last:border-b-0">
                  <th scope="row" className="px-3 py-2 text-left align-middle font-medium text-fg" style={{ paddingLeft: 12 + depth * 16 }}>
                    <span className="block truncate" title={s.description || undefined}>
                      {depth ? <span className="mr-1 text-border-strong">└</span> : null}
                      {s.name}
                    </span>
                  </th>
                  {m.storms.map((st) => {
                    const c = cellOf.get(key(s.id, st.id))
                    if (!c) return <td key={st.id} />
                    const k = key(s.id, st.id)
                    const isActive = m.active.scenario === s.id && m.active.storm === st.id
                    const isTarget = compare.target?.id === c.id
                    const isRunning = runningKeys.has(key(s.id, st.id))
                    const isQueued = queued.has(k)
                    const failNote = !isRunning && !isQueued ? failed.get(k) : undefined
                    const cont = c.has_results ? continuity(c) : null
                    const warnings = Number(c.summary?.warnings ?? 0)
                    const finished = when(c.finished)
                    return (
                      <td key={st.id} className="p-1.5 align-top">
                        <div
                          onContextMenu={(e) => {
                            if (!actions(c).length) return
                            e.preventDefault()
                            setMenu({ c, x: e.clientX, y: e.clientY })
                          }}
                          className={cn(
                            'group relative overflow-hidden rounded-lg border bg-panel py-2 pl-3.5 pr-2.5 transition-colors',
                            isActive ? 'border-accent ring-1 ring-accent' : isTarget ? 'border-dashed border-accent-soft' : 'border-border',
                          )}
                        >
                          {severity(c) && <span aria-hidden className="absolute bottom-0 left-0 top-0 w-1" style={{ background: severity(c) }} />}
                          <div className="flex items-start gap-2">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              aria-label={`Select ${s.name} under ${st.name}`}
                              checked={picked.has(k)}
                              disabled={busy}
                              onChange={() => toggle(c)}
                            />
                            <button
                              type="button"
                              className="min-w-0 flex-1 text-left disabled:cursor-default"
                              disabled={!c.has_results || isActive}
                              title={c.has_results ? `${isActive ? 'You’re looking at these results' : 'View these results on the map'}${finished ? ` · run ${finished}` : ''}${cont ? `\n${cont.text}` : ''}\nRight-click for more` : 'Not run yet'}
                              onClick={() => open.mutate({ c, to: '/map' })}
                            >
                              {isRunning ? (
                                <span className="inline-flex items-center gap-1.5 text-[12px] text-accent-soft">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> {Math.round(batch.data?.items.find((i) => i.scenario === s.id && i.storm === st.id)?.progress ?? 0)}%
                                </span>
                              ) : isQueued ? (
                                <span className="text-[12px] text-muted">Queued</span>
                              ) : c.has_results ? (
                                <>
                                  <span className="block text-[18px] font-semibold leading-tight tabular-nums text-fg">
                                    {fmt(c, metric)}
                                    {metric === 'flood_volume' && units && Number(c.summary?.flood_volume) !== 0 ? <span className="ml-1 text-[11px] font-normal text-muted">{units}</span> : null}
                                  </span>
                                  <span className="block truncate text-[11px] text-muted">
                                    {vsParent(c) ??
                                      METRICS.filter((x) => x.k !== metric)
                                        .slice(0, 2)
                                        .map((x) => `${fmt(c, x.k)} ${x.short}`)
                                        .join(', ')}
                                  </span>
                                </>
                              ) : failNote ? (
                                <span className="block text-[12px] font-medium text-danger">Failed</span>
                              ) : (
                                <span className="text-[12px] text-muted">Not run</span>
                              )}
                            </button>
                            {!busy && !c.has_results ? (
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-accent-soft hover:bg-fg/10"
                                title={`Run ${s.name} under ${st.name}`}
                                onClick={() => run.mutate([c])}
                              >
                                <Play className="h-3 w-3" /> Run
                              </button>
                            ) : null}
                            {actions(c).length ? (
                              <button
                                type="button"
                                aria-label={`More for ${s.name} under ${st.name}`}
                                className="-mr-1 grid h-5 w-5 place-items-center rounded text-muted opacity-0 hover:bg-fg/10 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
                                onClick={(e) => {
                                  const r = e.currentTarget.getBoundingClientRect()
                                  setMenu({ c, x: r.left, y: r.bottom + 4 })
                                }}
                                onPointerDown={(e) => e.stopPropagation()}
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                          {failNote ? <p className="mt-1 line-clamp-2 text-[11px] text-danger/90" title={failNote}>{failNote}</p> : null}
                          <div className="mt-1 flex items-center gap-1 text-[10.5px]">
                            {isActive ? <span className="inline-flex items-center gap-1 font-medium text-accent-soft"><Eye className="h-3 w-3" /> Viewing</span> : null}
                            {isTarget ? <span className="inline-flex items-center gap-1 font-medium text-accent-soft"><ArrowLeftRight className="h-3 w-3" /> Comparing</span> : null}
                            {c.stale ? <span className="text-warning" title="The model or storm changed after this run">Out of date</span> : null}
                            {cont && cont.level !== 'ok' ? (
                              <span className={cn('tabular-nums', cont.level === 'bad' ? 'font-medium text-danger' : 'text-warning')} title={`${cont.text}. Over 10% means the results can’t be trusted; shorten the routing step or check the model.`}>
                                Continuity {cont.pct > 0 ? '+' : ''}{cont.pct.toFixed(1)}%
                              </span>
                            ) : null}
                            {warnings > 0 ? (
                              <span className="text-warning" title="Warnings in the status report: right-click → Open the status report">
                                {warnings} warning{warnings === 1 ? '' : 's'}
                              </span>
                            ) : null}
                            {isTarget ? (
                              <button type="button" className="ml-auto rounded px-1 text-accent-soft hover:bg-fg/10" title="Stop comparing" onClick={() => compare.setTarget(null)}>
                                Stop
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </td>
                    )
                  })}
                  <td />
                </tr>
              ))}
              <tr>
                <td className="px-3 py-2" colSpan={m.storms.length + 2}>
                  <Link to="/scenarios" className="inline-flex items-center gap-1 text-[12px] text-accent-soft hover:underline">
                    <Plus className="h-3.5 w-3.5" /> Add scenario
                  </Link>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        </>
        )}
      </div>
      </div>

      {menu ? (
        <div
          role="menu"
          className="fixed z-[200] min-w-[15rem] rounded-lg border border-border bg-elevated p-1 text-[13px] shadow-[var(--shadow-panel)]"
          style={{ left: Math.min(menu.x, window.innerWidth - 260), top: Math.min(menu.y, window.innerHeight - 180) }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {actions(menu.c).map((a) => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              onClick={() => (setMenu(null), a.on())}
              className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-fg hover:bg-fg/[0.06]"
            >
              <span className="text-muted">{a.icon}</span>
              {a.label}
            </button>
          ))}
        </div>
      ) : null}

      <AlertDialog
        open={Boolean(confirmStorm)}
        onOpenChange={(o) => !o && setConfirmStorm(null)}
        title={`Delete “${confirmStorm?.name}”?`}
        description="The storm and every scenario’s results under it are deleted. The model isn’t changed."
        confirming={removeStorm.isPending}
        onConfirm={() => confirmStorm && removeStorm.mutate(confirmStorm.id)}
      />
    </div>
  )
}
