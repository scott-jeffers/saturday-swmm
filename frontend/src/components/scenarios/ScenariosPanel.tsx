/**
 * Scenarios, in one place: a list at the right of every page.
 *
 * Click one to open it, make a new one, run the ones that need it, and pick
 * another to compare with. Each row shows one number, its flooding under the
 * storm picked at the top; one with no results yet is grey. The same panel idea as the EPANET viewer's.
 */
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, Loader2, Lock, MoreHorizontal, Play, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type RunCell, type RunSummary, type Scenario } from '../../api/client'
import { cn } from '../../lib/cn'
import { useCompare } from '../../lib/compare'
import { useRunBatch } from '../../lib/runBatch'
import { scenarioTree, setScenariosOpen, shortVs } from '../../lib/scenariosPanel'
import { formatVolume } from '../../lib/units'
import { RowMenu } from '../storm/RowMenu'
import { Button, Dialog, DialogContent } from '../ui'
import { ChangesPanel } from './ChangesPanel'
import { Differences } from './Differences'
import { useScenarioActions } from './useScenarioActions'
import { useSwitchStorm } from './useSwitchStorm'

function floodText(s: RunSummary | null | undefined) {
  const v = s?.flood_volume
  if (v == null) return '—'
  if (Number(v) === 0) return 'None'
  // US volumes in ft³, never gallons; metric in liters or ML.
  return formatVolume(Number(v), s?.flood_volume_units ?? '', { nonZero: true })
}

/** Less is better in every row. */
const COMPARE_ROWS: { label: string; key: 'flood_volume' | 'flooded_nodes' | 'surcharged_nodes' | 'surcharged_conduits' }[] = [
  { label: 'Flooding', key: 'flood_volume' },
  { label: 'Flooded nodes', key: 'flooded_nodes' },
  { label: 'Surcharged nodes', key: 'surcharged_nodes' },
  { label: 'Surcharged conduits', key: 'surcharged_conduits' },
]

const linkBtn = 'text-[12px] text-accent-soft hover:underline'

export function ScenariosPanel() {
  const navigate = useNavigate()
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios, retry: false })
  const matrix = useQuery({ queryKey: ['run-matrix'], queryFn: api.runMatrix, retry: false })
  const cmp = useCompare()
  const { batch, run } = useRunBatch()
  const { actions, dialogs, activate, create, reparent } = useScenarioActions()
  const { switchStorm, switching } = useSwitchStorm()

  const list = scenarios.data?.scenarios ?? []
  const activeId = scenarios.data?.active ?? 'base'
  const active = list.find((s) => s.id === activeId)
  const byId = (id: string | null | undefined) => list.find((s) => s.id === id)
  const storms = matrix.data?.storms ?? []
  const stormId = matrix.data?.active.storm ?? 'model'
  const cellOf = (scenario: string, storm = stormId): RunCell | undefined => matrix.data?.cells.find((c) => c.scenario === scenario && c.storm === storm)
  const jobOf = (scenario: string) => batch.data?.items.find((i) => i.scenario === scenario && i.storm === stormId)

  const [naming, setNaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [changesOf, setChangesOf] = useState<string | null>(null)
  const [differ, setDiffer] = useState<{ a: string; b: string } | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)

  const running = Boolean(batch.data?.running)
  const need = list.filter((s) => {
    const c = cellOf(s.id)
    return c && (!c.has_results || c.stale)
  })

  const open = (id: string) => {
    if (id === activeId || activate.isPending) return
    // Opening the one it's compared with swaps the two, so the pair stays on screen.
    const was = cellOf(activeId)
    const swap = cmp.target != null && cmp.target.id === cellOf(id)?.id && was?.has_results
    activate.mutate(id, { onSuccess: () => swap && cmp.setTarget(was!.id) })
  }
  const canDrop = (target: string) => {
    if (!drag || drag === target || byId(drag)?.parent === target) return false
    // Not into its own branch.
    for (let cur = byId(target); cur; cur = byId(cur.parent)) if (cur.id === drag) return false
    return true
  }
  const pickCompare = (id: string) => {
    cmp.setTarget(id || null)
    if (id) window.dispatchEvent(new Event('saturday-swmm-compare-started'))
  }

  const status = (s: Scenario) => {
    const job = jobOf(s.id)
    const c = cellOf(s.id)
    if (running && job?.state === 'running')
      return (
        <span className="inline-flex items-center gap-1 text-accent-soft">
          <Loader2 className="h-3 w-3 animate-spin" /> {Math.round(job.progress)}%
        </span>
      )
    if (running && job?.state === 'waiting') return <span className="text-muted">Waiting</span>
    if (!running && job?.state === 'failed')
      return (
        <span className="font-medium text-danger" title={job.note ?? undefined}>
          Failed
        </span>
      )
    if (!c) return null
    if (!c.has_results) return <span className="text-muted">Not run</span>
    return (
      <span className="block text-right tabular-nums text-fg">
        {floodText(c.summary)}
        {c.stale && (
          <span className="block text-[11px] text-warning" title="The model changed after this run">
            Out of date
          </span>
        )}
      </span>
    )
  }

  /** What a scenario is, in one line: its note, or how much it changes. */
  const about = (s: Scenario) => {
    if (s.description) return s.description
    if (!s.parent) return 'The starting model'
    const from = byId(s.parent)?.name ?? 'Base'
    return s.changes ? `${s.changes} change${s.changes === 1 ? '' : 's'} from ${from}` : `From ${from}`
  }

  // Compare with: the other scenarios under this storm first, then everything else.
  const mine = cellOf(activeId)
  const same = list.filter((s) => s.id !== activeId).map((s) => ({ s, c: cellOf(s.id) }))
  const sameIds = new Set(same.map((x) => x.c?.id))
  const rest = cmp.targets.filter((t) => t.has_results && !sameIds.has(t.id))
  const target = cmp.target
  const other = target ? matrix.data?.cells.find((c) => c.id === target.id) : undefined
  const otherName = target ? shortVs(target.label, cmp.current?.label ?? '') : ''
  const showing = changesOf ? byId(changesOf) : undefined

  return (
    <aside
      aria-label="Scenarios"
      data-testid="scenarios-panel"
      className="print-hidden flex h-full w-[340px] max-w-full shrink-0 flex-col overflow-y-auto border-l border-border bg-elevated text-[13px] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-50 max-lg:shadow-[var(--shadow-panel)]"
    >
      <div className="flex items-center gap-2 px-4 pt-3">
        <h2 className="m-0 flex-1 text-[15px] font-semibold text-fg">Scenarios</h2>
        <button type="button" aria-label="Close scenarios" title="Close (the scenario button at the top brings it back)" onClick={() => setScenariosOpen(false)} className="-mr-1 rounded p-1 text-muted hover:bg-fg/5 hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="m-0 px-4 pt-0.5 text-[12px] text-muted">Click one to open it.</p>

      {storms.length > 1 && (
        <label className="mx-4 mt-3 flex items-center gap-2 text-[12px] font-medium text-fg-soft">
          Storm
          <select className="field h-8 min-w-0 flex-1 py-0 text-[12.5px] font-normal" value={stormId} disabled={switching || running} onChange={(e) => switchStorm(e.target.value)}>
            {storms.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <section className="px-2 pt-3">
        <div className="flex justify-between px-2 pb-1 text-[11px] font-medium text-muted">
          <span>Scenario</span>
          <span className="pr-7">Flooding</span>
        </div>
        {!scenarios.data && <p className={cn('m-0 px-2 py-2 text-[12.5px]', scenarios.isError ? 'text-danger' : 'text-muted')}>{scenarios.isError ? `Couldn’t read the scenarios: ${(scenarios.error as Error).message}` : 'Loading…'}</p>}
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label="Scenarios">
          {scenarioTree(list).map(({ s, depth }) => {
            const on = s.id === activeId
            // Grey until it has results under this storm; still there to open, change and run.
            const cell = cellOf(s.id)
            const empty = Boolean(cell && !cell.has_results)
            const opening = activate.isPending && activate.variables === s.id
            return (
              <li
                key={s.id}
                draggable={Boolean(s.parent)}
                onDragStart={(e) => {
                  setDrag(s.id)
                  e.dataTransfer.effectAllowed = 'move'
                }}
                onDragEnd={() => (setDrag(null), setOver(null))}
                onDragOver={(e) => {
                  if (!canDrop(s.id)) return
                  e.preventDefault()
                  setOver(s.id)
                }}
                onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
                onDrop={(e) => {
                  e.preventDefault()
                  if (drag && canDrop(s.id)) reparent.mutate({ id: drag, parent: s.id })
                  setDrag(null)
                  setOver(null)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ id: s.id, x: e.clientX, y: e.clientY })
                }}
                className={cn('group relative rounded-md pr-1', on ? (empty ? 'bg-fg/[0.06]' : 'bg-accent/10') : 'hover:bg-fg/[0.04]', over === s.id && 'ring-2 ring-accent', drag === s.id && 'opacity-50')}
                // One step in for copies of a copy; first copies line up under the starting model.
                style={{ paddingLeft: Math.max(0, depth - 1) * 14 }}
              >
                {on && <span className={cn('absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r', empty ? 'bg-muted' : 'bg-accent')} aria-hidden />}
                <div className="flex items-start gap-1">
                  <button type="button" aria-current={on ? 'true' : undefined} disabled={activate.isPending} onClick={() => open(s.id)} className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className={cn('truncate', on ? 'font-semibold' : 'font-medium', empty ? 'text-muted' : on ? 'text-accent' : 'text-fg')} title={s.name}>
                          {s.name}
                        </span>
                        {s.locked && <Lock className="h-3 w-3 shrink-0 text-muted" aria-label="locked" />}
                        {opening && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-muted" aria-label="Opening" />}
                      </span>
                      <span className="line-clamp-2 text-[12px] leading-snug text-muted" title={about(s)}>
                        {about(s)}
                      </span>
                    </span>
                    <span className="shrink-0 pt-px text-[12.5px]">{status(s)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`More for ${s.name}`}
                    aria-haspopup="menu"
                    className="mt-1.5 grid h-6 w-6 shrink-0 place-items-center rounded text-muted hover:bg-fg/[0.08] hover:text-fg"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect()
                      setMenu({ id: s.id, x: r.right - 224, y: r.bottom + 4 })
                    }}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>
                {(s.flags ?? 0) > 0 && (
                  <button type="button" className="mb-1.5 ml-2 text-[12px] text-warning hover:underline" onClick={() => setChangesOf(s.id)}>
                    {byId(s.parent)?.name} changed {s.flags} value{s.flags === 1 ? '' : 's'} you also changed here
                  </button>
                )}
              </li>
            )
          })}
        </ul>

        {naming !== null ? (
          <form
            className="mx-2 mt-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (naming.trim()) create.mutate({ name: naming.trim(), parent: activeId }, { onSuccess: () => setNaming(null) })
            }}
            onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
          >
            <input autoFocus className="field h-8 w-full" aria-label="Name of the new scenario" placeholder="Name, such as Bigger pipes" value={naming} onChange={(e) => setNaming(e.target.value)} />
            <p className="m-0 mt-1.5 text-[12px] text-muted">Starts as a copy of {active?.name ?? 'the open one'}, which stays as it is.</p>
            <div className="mt-2 flex gap-2">
              <Button type="submit" size="sm" variant="primary" disabled={!naming.trim() || create.isPending}>
                {create.isPending ? 'Creating…' : 'Create'}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setNaming(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="mx-2 mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!scenarios.data} onClick={() => setNaming('')}>
              <Plus className="h-3.5 w-3.5" /> New scenario
            </Button>
            {list.length > 1 && (need.length > 0 || running) && (
              <Button size="sm" variant="outline" disabled={running || run.isPending} onClick={() => run.mutate(need.map((s) => ({ scenario: s.id, storm: stormId })))} title={`Not run or out of date: ${need.map((s) => s.name).join(', ')}`}>
                <Play className="h-3.5 w-3.5" /> {running ? 'Running…' : `Run ${need.length} scenario${need.length === 1 ? '' : 's'}`}
              </Button>
            )}
          </div>
        )}
      </section>

      {(list.length > 1 || rest.length > 0) && (
        <section className="mx-4 mt-4 border-t border-border pt-3">
          <label className="flex flex-col gap-1 text-[12px] font-medium text-fg-soft">
            <span className="truncate">Compare {active?.name} with</span>
            <select className="field h-8 w-full py-0 text-[12.5px] font-normal" value={target?.id ?? ''} disabled={!mine?.has_results && !target} onChange={(e) => pickCompare(e.target.value)}>
              <option value="">Nothing</option>
              {same.map(({ s, c }) => (
                <option key={s.id} value={c?.id ?? s.id} disabled={!c?.has_results}>
                  {s.name}
                  {c?.has_results ? '' : ' (not run)'}
                </option>
              ))}
              {rest.length > 0 && (
                <optgroup label="Other storms and files">
                  {rest.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {!mine?.has_results && !target && <p className="m-0 mt-1.5 text-[12px] text-muted">Run {active?.name} first.</p>}
          {target && (
            <>
              {mine?.has_results && other && (
                <table className="mt-3 w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr className="text-[11px] text-muted">
                      <th />
                      <th className="max-w-[5.5rem] truncate pb-1 pl-2 text-right font-medium" title={active?.name}>
                        {active?.name}
                      </th>
                      <th className="max-w-[5.5rem] truncate pb-1 pl-2 text-right font-medium" title={otherName}>
                        {otherName}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMPARE_ROWS.map(({ label, key }) => {
                      const a = mine.summary?.[key]
                      const b = other.summary?.[key]
                      const d = a == null || b == null ? 0 : Number(a) - Number(b)
                      const text = (s: RunSummary | null) => (key === 'flood_volume' ? floodText(s) : (s?.[key] ?? '—'))
                      return (
                        <tr key={key} className="border-t border-border/60">
                          <td className="py-1.5 text-fg-soft">{label}</td>
                          <td className={cn('whitespace-nowrap py-1.5 pl-2 text-right tabular-nums', d < 0 && 'font-medium text-success', d > 0 && 'font-medium text-danger')}>{text(mine.summary)}</td>
                          <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{text(other.summary)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
              <p className="m-0 mt-2 text-[12px] text-muted">
                The map shows {active?.name} minus {otherName}. Graphs and Profile draw both.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                {target.scenario_id && target.scenario_id !== activeId && (
                  <button type="button" className={linkBtn} onClick={() => setDiffer({ a: target.scenario_id!, b: activeId })}>
                    What’s different in the models
                  </button>
                )}
                <button type="button" className={linkBtn} onClick={() => pickCompare('')}>
                  Stop comparing
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <div className="mx-4 mb-4 mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3">
        <Link to="/runs" className={linkBtn}>
          All scenarios and storms
        </Link>
        <Link to="/storm?tab=design" className={linkBtn}>
          Add a storm
        </Link>
      </div>

      <RowMenu
        at={menu && byId(menu.id) ? menu : null}
        label={menu ? `Scenario ${byId(menu.id)?.name}` : ''}
        actions={
          menu && byId(menu.id)
            ? [
                { label: 'See what it changes…', icon: <ArrowLeftRight className="h-3.5 w-3.5" />, on: () => setChangesOf(menu.id), hide: !byId(menu.id)!.parent },
                // Clicking the row opens it: no need to say it again here.
                ...actions(byId(menu.id)!).filter((a) => a.label !== 'Open'),
              ]
            : []
        }
        onClose={() => setMenu(null)}
      />
      {dialogs}
      <Dialog open={Boolean(showing)} onOpenChange={(o) => !o && setChangesOf(null)}>
        <DialogContent
          title={`What ${showing?.name ?? 'it'} changes`}
          description={`Everything else comes from ${byId(showing?.parent)?.name ?? 'Base'}, and follows it when it changes.`}
          className="w-[min(720px,calc(100vw-2rem))]"
        >
          {showing && (
            <ChangesPanel
              sid={showing.id}
              parentName={byId(showing.parent)?.name ?? 'Base'}
              locked={showing.locked}
              onShow={
                showing.id === activeId
                  ? (c) => {
                      setChangesOf(null)
                      if (!c.object) return
                      navigate('/map')
                      window.setTimeout(() => window.dispatchEvent(new CustomEvent('saturday-swmm-select', { detail: { object_type: c.object, id: c.id } })), 400)
                    }
                  : undefined
              }
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(differ)} onOpenChange={(o) => !o && setDiffer(null)}>
        <DialogContent title="What’s different in the models" description={differ ? `From ${byId(differ.a)?.name} to ${byId(differ.b)?.name}.` : ''} className="w-[min(860px,calc(100vw-2rem))]">
          <div className="max-h-[70vh] overflow-y-auto">{differ && <Differences a={differ.a} b={differ.b} names={(id) => byId(id)?.name ?? id} />}</div>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
