/**
 * The elements behind run problems: every node and link a status report names for a continuity
 * error, flow instability, a critical time step or not converging, across all runs, worst first.
 * Like InfoDrainage's simulation health report, but over every scenario × storm at once.
 */
import { useQuery } from '@tanstack/react-query'
import { ListChecks } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, type HealthIssue, type RunMatrix } from '../../api/client'
import { useElementMenu } from '../ElementMenu'
import { loadRules } from '../map/ReviewPanel'
import { Panel } from '../ui'
import { focusOnMap } from '../../lib/mapFocus'
import { cn } from '../../lib/cn'

const ISSUES: { id: HealthIssue; label: string; title: string; pct: boolean }[] = [
  { id: 'continuity', label: 'Continuity error', title: 'Highest Continuity Errors: the share of flow this element loses or gains', pct: true },
  { id: 'instability', label: 'Flow instability', title: 'Highest Flow Instability Indexes: how often the flow flipped direction', pct: false },
  { id: 'timestep', label: 'Sets the time step', title: 'Time-Step Critical Elements: share of time steps this element set', pct: true },
  { id: 'nonconverging', label: 'Not converging', title: 'Most Frequent Nonconverging Nodes: share of time steps it did not converge', pct: true },
]
const SHOW = 100

export function ProblemElements({ matrix }: { matrix: RunMatrix }) {
  const navigate = useNavigate()
  const menu = useElementMenu({ graphs: true })
  const cells = matrix.cells.filter((c) => c.has_results)
  const ids = cells.map((c) => c.id)
  const q = useQuery({ queryKey: ['run-health', ids], queryFn: () => api.runHealth(ids), enabled: ids.length > 0 })
  const name = (runId: string) => {
    const c = cells.find((x) => x.id === runId)
    if (!c) return runId
    const sc = matrix.scenarios.find((s) => s.id === c.scenario)?.name ?? c.scenario
    const st = matrix.storms.find((s) => s.id === c.storm)?.name ?? c.storm
    return `${sc} · ${st}`
  }
  if (!ids.length) return null
  const els = q.data?.elements ?? []
  return (
    <Panel
      className="mt-4 p-0"
      title={<span className="block px-4 pt-3">Elements the status reports flag</span>}
      actions={q.data ? <span className="px-4 pt-3 text-[12px] text-muted">{els.length} in {q.data.runs.length} run{q.data.runs.length === 1 ? '' : 's'}</span> : null}
    >
      {q.isError ? (
        <p className="m-0 px-4 pb-3 text-[13px] text-danger">{(q.error as Error).message}</p>
      ) : !q.data ? (
        <p className="m-0 px-4 pb-3 text-[13px] text-muted">Loading…</p>
      ) : !els.length ? (
        <p className="m-0 px-4 pb-3 text-[13px] text-fg-soft">No status report names an element with a continuity error, unstable flow, a critical time step or a node that doesn’t converge.</p>
      ) : (
        <div className="overflow-auto">
          <p className="m-0 px-4 pb-2 text-[12px] text-muted">Each run’s status report names the elements behind its continuity error and time step. Those named in the most runs come first.</p>
          <table className="w-full text-[12.5px]">
            <thead className="text-left text-[11.5px] text-muted">
              <tr>
                <th className="px-3 py-1.5 font-medium">Element</th>
                <th className="px-3 py-1.5 font-medium">Runs</th>
                {ISSUES.map((i) => (
                  <th key={i.id} className="px-3 py-1.5 text-right font-medium" title={i.title}>{i.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {els.slice(0, SHOW).map((e) => (
                <tr key={`${e.object_type}:${e.id}`} className="border-t border-border/60 hover:bg-fg/5" onContextMenu={(ev) => menu.open(ev, { object_type: e.object_type, id: e.id })}>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    <button
                      type="button"
                      title="Show on map"
                      className="font-medium text-accent-soft hover:underline"
                      onClick={() => {
                        focusOnMap({ object_type: e.object_type, id: e.id })
                        navigate('/map')
                      }}
                    >
                      {e.id}
                    </button>
                    <span className="ml-1.5 text-[11px] text-muted">{e.object_type}</span>
                  </td>
                  <td className="px-3 py-1.5 tabular-nums text-fg-soft" title={e.runs.map(name).join('\n')}>
                    {e.runs.length} of {q.data!.runs.length}
                  </td>
                  {ISSUES.map((i) => {
                    const v = e.issues[i.id]
                    const bad = v && i.id === 'continuity' && Math.abs(v.value) > 10
                    return (
                      <td key={i.id} className="whitespace-nowrap px-3 py-1.5 text-right" title={v ? `Worst in ${name(v.run)}; named in ${v.count} run${v.count === 1 ? '' : 's'}` : undefined}>
                        {v ? (
                          <span className={cn('tabular-nums', bad ? 'font-medium text-danger' : Math.abs(v.value) > (i.pct ? 1 : 0) ? 'text-warning' : 'text-fg')}>
                            {i.pct ? `${v.value.toFixed(2)}%` : v.value}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {els.length > SHOW ? <p className="m-0 border-t border-border px-3 py-2 text-[12px] text-muted">The first {SHOW} of {els.length}.</p> : null}
        </div>
      )}
      {menu.element}
    </Panel>
  )
}

/**
 * The current run's design check failures that a fix can resolve, with a link to Design checks on the map:
 * pipes over capacity open the panel with Fix (resize) ready.
 */
export function DesignChecksLink() {
  const navigate = useNavigate()
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject })
  const rpt = useQuery({ queryKey: ['rpt-summary', 'review', project.data?.has_out], queryFn: api.getRptSummary, retry: false, enabled: Boolean(project.data?.has_out) })
  if (!rpt.data?.available) return null
  const us = ['CFS', 'GPM', 'MGD'].includes(String(project.data?.flow_units ?? 'CFS').toUpperCase())
  const cap = loadRules(us).find((r) => r.id === 'cap')
  const t = rpt.data.tables?.find((x) => x.title === 'Link Flow Summary')
  const col = t?.columns.indexOf('Max/Full Flow') ?? -1
  const over = cap?.enabled && t && col >= 0 ? t.rows.filter((r) => typeof r[col] === 'number' && (r[col] as number) > cap.limit).map((r) => String(r[0])) : []
  return (
    <div className={cn('mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-4 py-2.5 text-[12.5px]', over.length ? 'border-warning/40 bg-warning/[0.06]' : 'border-border')}>
      <ListChecks className={cn('h-4 w-4 shrink-0', over.length ? 'text-warning' : 'text-muted')} />
      <span className="min-w-0 flex-1 text-fg-soft">
        {over.length ? (
          <>
            <span className="font-medium text-fg">{over.length === 1 ? '1 pipe is' : `${over.length.toLocaleString()} pipes are`} over capacity</span> in the run you’re viewing
            {' '}({over.slice(0, 5).join(', ')}
            {over.length > 5 ? ` +${over.length - 5}` : ''}).
          </>
        ) : (
          'Check pipe capacity, velocity, slope, cover and flooding against your rules.'
        )}
      </span>
      <button type="button" className="shrink-0 font-medium text-accent-soft hover:underline" onClick={() => navigate(over.length ? '/map?tool=checks&fix=cap' : '/map?tool=checks')}>
        {over.length ? 'Resize them in Design checks' : 'Open Design checks'}
      </button>
    </div>
  )
}
