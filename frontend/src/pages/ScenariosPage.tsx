/** Scenarios: the tree on the left; the picked one on the right with its runs and what differs from another. */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { GitBranch } from 'lucide-react'
import { api, type ModelNetwork, type RunCell, type Scenario } from '../api/client'
import { Button, PageHeader, Panel, useToast } from '../components/ui'
import { NetworkPlan } from '../components/NetworkPlan'
import { ScenarioManager } from '../components/ScenarioManager'
import { invalidateProjectQueries } from '../lib/projectQueries'
import { cn } from '../lib/cn'

const CHANGE_COLOR = { added: '#22c55e', removed: '#ef4444', modified: '#f59e0b' } as const

function tree(list: Scenario[]): { s: Scenario; depth: number }[] {
  const out: { s: Scenario; depth: number }[] = []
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

const sectionLabel = (sec: string) => sec.charAt(0) + sec.slice(1).toLowerCase().replace(/_/g, ' ')

function floodText(c: RunCell) {
  const v = c.summary?.flood_volume
  if (v == null) return '—'
  if (Number(v) === 0) return 'No flooding'
  const units = (c.summary?.flood_volume_units ?? '').replace(/^10\^6\s*gal$/i, 'Mgal').replace(/^10\^6\s*(ltr|liters?)$/i, 'ML')
  return `${Number(v).toFixed(Number(v) < 1 ? 3 : 2)} ${units}`.trim()
}

/** One line on a scenario's runs, for the tree. */
function runLine(cells: RunCell[]) {
  const done = cells.filter((c) => c.has_results)
  if (!done.length) return { text: 'Not run yet', tone: 'text-muted' }
  if (done.some((c) => c.stale)) return { text: 'Results out of date', tone: 'text-warning' }
  const first = done[0]!
  const flooded = first.summary?.flooded_nodes
  const more = done.length > 1 ? ` · ${done.length} storms` : ''
  return { text: `${floodText(first)}${flooded ? ` · ${flooded} flooded` : ''}${more}`, tone: 'text-fg-soft' }
}

export function ScenariosPage() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios })
  const matrix = useQuery({ queryKey: ['run-matrix'], queryFn: api.runMatrix, retry: false })
  const network = useQuery<ModelNetwork>({ queryKey: ['network'], queryFn: () => api.getNetwork() })
  const list = useMemo(() => scenarios.data?.scenarios ?? [], [scenarios.data])
  const active = scenarios.data?.active ?? 'base'
  const [manage, setManage] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => {
    if (list.length && !list.some((s) => s.id === picked)) setPicked(list.find((s) => s.id !== 'base')?.id ?? list[0]!.id)
  }, [list, picked])
  const sel = list.find((s) => s.id === picked) ?? null
  const name = (id: string | null | undefined) => list.find((s) => s.id === id)?.name ?? id ?? ''
  const cellsOf = (id: string) => (matrix.data?.cells ?? []).filter((c) => c.scenario === id)
  const stormName = (id: string) => matrix.data?.storms.find((s) => s.id === id)?.name ?? (id === 'model' ? 'Model rainfall' : id)

  // What differs: from its parent by default; the base compares with its first child.
  const [vs, setVs] = useState('')
  const defaultVs = sel ? (sel.parent ?? list.find((s) => s.id !== sel.id)?.id ?? '') : ''
  const other = vs && vs !== sel?.id && list.some((s) => s.id === vs) ? vs : defaultVs
  useEffect(() => setVs(''), [picked])
  const cmp = useQuery({
    queryKey: ['scenario-compare', other, sel?.id],
    queryFn: () => api.compareScenarios(other, sel!.id),
    enabled: Boolean(sel && other && other !== sel.id),
    retry: false,
  })
  const changes = useMemo(() => cmp.data?.changes ?? [], [cmp.data])
  const colourById = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of changes) if (c.object) m.set(`${c.object}:${c.id}`, CHANGE_COLOR[c.change])
    return m
  }, [changes])
  const bySection = useMemo(() => {
    const m = new Map<string, typeof changes>()
    for (const c of changes) m.set(c.section, [...(m.get(c.section) ?? []), c])
    return m
  }, [changes])

  const open = useMutation({
    mutationFn: (id: string) => api.setActiveScenario(id),
    onSuccess: (d) => {
      qc.setQueryData(['scenarios'], d)
      invalidateProjectQueries(qc)
    },
    onError: (e: Error) => toast({ title: 'Couldn’t open the scenario', description: e.message, tone: 'danger' }),
  })

  const selCells = sel ? cellsOf(sel.id) : []

  return (
    <div className="h-full overflow-auto px-6 py-5">
      <div className="mx-auto max-w-6xl">
        <PageHeader
          title="Scenarios"
          description="Versions of the model. Each starts from its parent and keeps its own changes."
          actions={
            <Button variant="primary" onClick={() => setManage(true)}>
              <GitBranch className="h-3.5 w-3.5" /> New scenario
            </Button>
          }
        />
        {scenarios.isLoading ? (
          <p className="text-[13px] text-muted">Loading…</p>
        ) : scenarios.isError ? (
          <p className="text-[13px] text-danger">Couldn’t read the scenarios: {(scenarios.error as Error).message}</p>
        ) : list.length < 2 ? (
          <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
            <GitBranch className="mx-auto h-6 w-6 text-ic-scen" aria-hidden />
            <p className="m-0 mt-2 text-[13px] text-fg">Only the base model so far. Try a change, such as a bigger pipe or a new tank, without touching it.</p>
            <div className="mt-3 flex justify-center">
              <Button size="sm" variant="primary" onClick={() => setManage(true)}>
                New scenario
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)]">
            <ul role="listbox" aria-label="Scenarios" className="m-0 list-none overflow-hidden rounded-[var(--radius-panel)] border border-border bg-elevated p-0">
              {tree(list).map(({ s, depth }) => {
                const on = s.id === picked
                const run = runLine(cellsOf(s.id))
                return (
                  <li key={s.id} role="option" aria-selected={on} className="border-t border-border first:border-t-0">
                    <button
                      type="button"
                      onClick={() => setPicked(s.id)}
                      className={cn('relative flex w-full items-start gap-2 py-2.5 pr-3 text-left', on ? 'bg-fg/[0.07]' : 'hover:bg-fg/[0.04]')}
                      style={{ paddingLeft: 12 + depth * 18 }}
                    >
                      {on && <span className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
                      {depth > 0 && <span className="pt-px text-muted" aria-hidden>└</span>}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-fg">{s.name}</span>
                          {s.id === active && <span className="rounded bg-accent/15 px-1.5 text-[10.5px] font-medium text-accent-soft">Open</span>}
                          {s.locked && <span className="text-[10.5px] text-muted">Locked</span>}
                        </span>
                        <span className={cn('mt-0.5 block truncate text-[11.5px]', run.tone)}>{run.text}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>

            {sel && (
              <div className="flex min-w-0 flex-col gap-4">
                <Panel>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="m-0 text-[15px] font-semibold text-fg">{sel.name}</h2>
                      <p className="m-0 mt-0.5 text-[12.5px] text-muted">
                        {sel.parent ? <>From {name(sel.parent)}</> : 'The base model'}
                        {sel.description ? ` · ${sel.description}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {sel.id === active ? (
                        <span className="inline-flex h-7 items-center text-[12px] text-muted">Open now</span>
                      ) : (
                        <Button size="sm" variant="outline" disabled={open.isPending} onClick={() => open.mutate(sel.id)}>
                          Open this scenario
                        </Button>
                      )}
                    </div>
                  </div>

                  <h3 className="m-0 mb-2 mt-4 text-[12px] font-semibold uppercase tracking-wide text-muted">Runs</h3>
                  {selCells.length ? (
                    <table className="w-full border-collapse text-[12.5px]">
                      <thead>
                        <tr className="text-left text-[11px] text-muted">
                          <th className="py-1 pr-3 font-medium">Storm</th>
                          <th className="py-1 pr-3 font-medium">Flood volume</th>
                          <th className="py-1 pr-3 font-medium">Flooded nodes</th>
                          <th className="py-1 pr-3 font-medium">Surcharged conduits</th>
                          <th className="py-1 font-medium" />
                        </tr>
                      </thead>
                      <tbody>
                        {selCells.map((c) => (
                          <tr key={c.id} className="border-t border-border/60">
                            <td className="py-1.5 pr-3 text-fg">{stormName(c.storm)}</td>
                            {c.has_results ? (
                              <>
                                <td className="py-1.5 pr-3 tabular-nums">{floodText(c)}</td>
                                <td className="py-1.5 pr-3 tabular-nums">{c.summary?.flooded_nodes ?? '—'}</td>
                                <td className="py-1.5 pr-3 tabular-nums">{c.summary?.surcharged_conduits ?? '—'}</td>
                                <td className="py-1.5 text-right text-[11.5px]">{c.stale ? <span className="text-warning">Out of date</span> : null}</td>
                              </>
                            ) : (
                              <td colSpan={4} className="py-1.5 text-muted">
                                Not run yet
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="m-0 text-[12.5px] text-muted">{matrix.isLoading ? 'Loading…' : 'Not run yet.'}</p>
                  )}
                  <div className="mt-2 flex gap-4 text-[12px]">
                    <Link to="/runs" className="text-accent-soft hover:underline">
                      All runs
                    </Link>
                    <Link to="/results?tab=compare" className="text-accent-soft hover:underline">
                      Compare results
                    </Link>
                  </div>
                </Panel>

                <Panel
                  title="What differs"
                  actions={
                    <label className="flex items-center gap-2 text-[12px] text-muted">
                      from
                      <select className="field h-7 w-52 py-0 text-[12.5px]" value={other} onChange={(e) => setVs(e.target.value)}>
                        {list
                          .filter((s) => s.id !== sel.id)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                              {s.id === sel.parent ? ' (parent)' : ''}
                            </option>
                          ))}
                      </select>
                    </label>
                  }
                >
                  {cmp.isLoading ? (
                    <p className="m-0 text-[12.5px] text-muted">Comparing…</p>
                  ) : cmp.isError ? (
                    <p className="m-0 text-[12.5px] text-danger">Couldn’t compare: {(cmp.error as Error).message}</p>
                  ) : !changes.length ? (
                    <p className="m-0 text-[12.5px] text-muted">
                      {sel.name} and {name(other)} are the same model.
                    </p>
                  ) : (
                    <>
                      <p className="m-0 mb-3 text-[12.5px] text-fg-soft">
                        {changes.length} difference{changes.length === 1 ? '' : 's'} in{' '}
                        {[...bySection].map(([sec, items]) => `${sectionLabel(sec)} (${items.length})`).join(', ')}.
                      </p>
                      {network.data && colourById.size > 0 && (
                        <div className="mb-3 rounded-md bg-surface">
                          <NetworkPlan network={network.data} className="h-auto w-full" height={280} colorFor={(k, id) => colourById.get(`${k}:${id}`) ?? null} />
                          <div className="flex gap-4 px-3 pb-2 text-[11px] text-muted">
                            {Object.entries(CHANGE_COLOR).map(([k, c]) => (
                              <span key={k} className="inline-flex items-center gap-1.5 capitalize">
                                <span className="h-1 w-4 rounded" style={{ background: c }} />
                                {k}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="space-y-3">
                        {[...bySection].map(([sec, items]) => (
                          <details key={sec} open={bySection.size <= 3}>
                            <summary className="cursor-pointer text-[12px] font-medium text-fg-soft">
                              {sectionLabel(sec)} · {items.length}
                            </summary>
                            <table className="mt-1 w-full border-collapse text-[12px]">
                              <tbody>
                                {items.map((c) => (
                                  <tr key={`${c.id}-${c.change}`} className="border-t border-border/60 align-top">
                                    <td className="w-28 py-1 pr-2 font-medium text-fg">{c.id}</td>
                                    <td className="w-20 py-1 pr-2 capitalize" style={{ color: CHANGE_COLOR[c.change] }}>
                                      {c.change}
                                    </td>
                                    <td className="py-1 font-mono text-[11px] text-muted">
                                      {c.a.length > 0 && <div className="line-through decoration-danger/60">{c.a.join(' ⏎ ')}</div>}
                                      {c.b.length > 0 && <div className="text-fg-soft">{c.b.join(' ⏎ ')}</div>}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </details>
                        ))}
                      </div>
                    </>
                  )}
                </Panel>
              </div>
            )}
          </div>
        )}
      </div>
      {manage && <ScenarioManager open={manage} onOpenChange={setManage} />}
    </div>
  )
}
