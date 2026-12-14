/** Scenarios: each one in the section list; the picked one shows its runs and what differs. */
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, GitBranch, GitCommitHorizontal, MoreHorizontal } from 'lucide-react'
import { api, type ModelNetwork, type RunCell, type Scenario } from '../api/client'
import { Button, IconButton, PageHeader, Panel } from '../components/ui'
import { NetworkPlan } from '../components/NetworkPlan'
import { ScenarioManager } from '../components/ScenarioManager'
import { SectionNav, type SectionNavItem } from '../components/layout/SectionNav'
import { useScenarioActions } from '../components/scenarios/useScenarioActions'
import { RowMenu } from '../components/storm/RowMenu'
import { formatVolume } from '../lib/units'

const CHANGE_COLOR = { added: '#22c55e', removed: '#ef4444', modified: '#f59e0b' } as const
const COMPARE = 'compare'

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
  const raw = c.summary?.flood_volume_units ?? ''
  // US volumes in ft³, like the run summary; never gallons.
  if (/^10\^6\s*gal$/i.test(raw.trim())) return formatVolume(Number(v), raw, { nonZero: true })
  const units = raw.replace(/^10\^6\s*(ltr|liters?)$/i, 'ML')
  return `${Number(v).toFixed(Number(v) < 1 ? 3 : 2)} ${units}`.trim()
}

/** What differs between two scenarios: a plan of the changed elements and a list by section. */
function Differences({ a, b, names }: { a: string; b: string; names: (id: string) => string }) {
  const network = useQuery<ModelNetwork>({ queryKey: ['network'], queryFn: () => api.getNetwork() })
  const cmp = useQuery({ queryKey: ['scenario-compare', a, b], queryFn: () => api.compareScenarios(a, b), enabled: Boolean(a && b && a !== b), retry: false })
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

  if (!a || !b || a === b) return <p className="m-0 text-[12.5px] text-muted">Pick two different scenarios.</p>
  if (cmp.isLoading) return <p className="m-0 text-[12.5px] text-muted">Comparing…</p>
  if (cmp.isError) return <p className="m-0 text-[12.5px] text-danger">Couldn’t compare: {(cmp.error as Error).message}</p>
  if (!changes.length)
    return (
      <p className="m-0 text-[12.5px] text-muted">
        {names(b)} and {names(a)} are the same model.
      </p>
    )
  return (
    <>
      <p className="m-0 mb-3 text-[12.5px] text-fg-soft">
        {changes.length} difference{changes.length === 1 ? '' : 's'}: {[...bySection].map(([sec, items]) => `${sectionLabel(sec)} (${items.length})`).join(', ')}.
      </p>
      {network.data && colourById.size > 0 && (
        <div className="mb-3 rounded-md bg-surface">
          <NetworkPlan network={network.data} className="h-auto w-full" height={280} colorFor={(k, id) => colourById.get(`${k}:${id}`) ?? null} />
          <div className="flex gap-4 px-3 pb-2 text-[11px] text-muted">
            {Object.entries(CHANGE_COLOR).map(([k, c]) => (
              <span key={k} className="inline-flex items-center gap-1.5 capitalize">
                <span className="h-1 w-4 rounded" style={{ background: c }} />
                {k} in {names(b)}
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
  )
}

function ScenarioSelect({ list, value, onChange, exclude }: { list: Scenario[]; value: string; onChange: (id: string) => void; exclude?: string }) {
  return (
    <select className="field h-8 w-56 py-0 text-[12.5px]" value={value} onChange={(e) => onChange(e.target.value)}>
      {list
        .filter((s) => s.id !== exclude)
        .map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
    </select>
  )
}

export function ScenariosPage() {
  const [params, setParams] = useSearchParams()
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios })
  const matrix = useQuery({ queryKey: ['run-matrix'], queryFn: api.runMatrix, retry: false })
  const list = useMemo(() => scenarios.data?.scenarios ?? [], [scenarios.data])
  const active = scenarios.data?.active ?? 'base'
  const [manage, setManage] = useState(false)
  const name = (id: string | null | undefined) => list.find((s) => s.id === id)?.name ?? id ?? ''
  const cellsOf = (id: string) => (matrix.data?.cells ?? []).filter((c) => c.scenario === id)
  const stormName = (id: string) => matrix.data?.storms.find((s) => s.id === id)?.name ?? (id === 'model' ? 'Model rainfall' : id)

  // The picked section, kept in the URL: a scenario's id, or the side-by-side comparison.
  const asked = params.get('section') ?? ''
  const section = asked === COMPARE || list.some((s) => s.id === asked) ? asked : (list.find((s) => s.id === active)?.id ?? list[0]?.id ?? '')
  const pick = (id: string) =>
    setParams(
      (p) => {
        p.set('section', id)
        return p
      },
      { replace: true },
    )
  const sel = list.find((s) => s.id === section) ?? null

  const items: SectionNavItem[] = [
    ...tree(list).map(({ s, depth }) => ({
      id: s.id,
      label: s.name,
      group: 'Scenarios',
      icon: depth ? GitCommitHorizontal : GitBranch,
      depth,
      count: cellsOf(s.id).filter((c) => c.has_results).length,
    })),
    ...(list.length > 1 ? [{ id: COMPARE, label: 'Side by side', group: 'Compare', icon: ArrowLeftRight }] : []),
  ]

  // What differs, for the picked scenario: from its parent, or any other.
  const [vs, setVs] = useState('')
  useEffect(() => setVs(''), [section])
  const defaultVs = sel ? (sel.parent ?? list.find((s) => s.id !== sel.id)?.id ?? '') : ''
  const other = vs && vs !== sel?.id && list.some((s) => s.id === vs) ? vs : defaultVs
  // The side-by-side comparison's two.
  const [ca, setCa] = useState('')
  const [cb, setCb] = useState('')
  const cmpA = ca || 'base'
  const cmpB = cb && cb !== cmpA ? cb : (list.find((s) => s.id !== cmpA)?.id ?? '')

  // Right-click in the list, or the ⋯ by the title: open, rename, duplicate, delete…
  const { actions, dialogs, activate: open } = useScenarioActions({ onCreated: pick, onDeleted: (s) => pick(s.parent ?? 'base') })
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; page?: boolean } | null>(null)
  const menuOf = list.find((s) => s.id === menu?.id)

  const newButton = (
    <Button variant="primary" onClick={() => setManage(true)}>
      <GitBranch className="h-3.5 w-3.5" /> New scenario
    </Button>
  )
  const selCells = sel ? cellsOf(sel.id) : []

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <SectionNav
        label="Scenarios"
        items={items}
        value={section}
        onChange={pick}
        tone="text-ic-scen"
        onItemMenu={(id, at) => id !== COMPARE && setMenu({ id, ...at })}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-6xl px-6 pb-10 pt-5">
          {scenarios.isLoading ? (
            <p className="text-[13px] text-muted">Loading…</p>
          ) : scenarios.isError ? (
            <p className="text-[13px] text-danger">Couldn’t read the scenarios: {(scenarios.error as Error).message}</p>
          ) : section === COMPARE ? (
            <>
              <PageHeader title="Side by side" description="What differs between any two scenarios." actions={newButton} />
              <Panel
                title={
                  <span className="flex flex-wrap items-center gap-2 font-normal">
                    <ScenarioSelect list={list} value={cmpA} onChange={setCa} />
                    <span className="text-[12px] text-muted">to</span>
                    <ScenarioSelect list={list} value={cmpB} onChange={setCb} exclude={cmpA} />
                  </span>
                }
              >
                <Differences a={cmpA} b={cmpB} names={name} />
                <div className="mt-3 text-[12px]">
                  <Link to="/results?tab=compare" className="text-accent-soft hover:underline">
                    Compare their results
                  </Link>
                </div>
              </Panel>
            </>
          ) : sel ? (
            <>
              <PageHeader
                title={sel.name}
                description={
                  <>
                    {sel.parent ? `From ${name(sel.parent)}` : 'The base model'}
                    {sel.description ? ` · ${sel.description}` : ''}
                  </>
                }
                actions={
                  <>
                    {sel.id === active ? (
                      <span className="text-[12px] text-muted">Open now</span>
                    ) : (
                      <Button variant="outline" disabled={open.isPending} onClick={() => open.mutate(sel.id)}>
                        Open this scenario
                      </Button>
                    )}
                    <IconButton
                      label={`More for ${sel.name}`}
                      variant="outline"
                      aria-haspopup="menu"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect()
                        setMenu({ id: sel.id, x: r.right - 224, y: r.bottom + 4, page: true })
                      }}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </IconButton>
                    {newButton}
                  </>
                }
              />
              {list.length < 2 ? (
                <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
                  <GitBranch className="mx-auto h-6 w-6 text-ic-scen" aria-hidden />
                  <p className="m-0 mt-2 text-[13px] text-fg">No scenarios yet. Try a change, such as a bigger pipe or a new tank, without touching this model.</p>
                  <div className="mt-3 flex justify-center">
                    <Button size="sm" variant="primary" onClick={() => setManage(true)}>
                      New scenario
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <Panel title="Runs">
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
                    <div className="mt-2 text-[12px]">
                      <Link to="/runs" className="text-accent-soft hover:underline">
                        All runs
                      </Link>
                    </div>
                  </Panel>
                  <Panel
                    title="What differs"
                    actions={
                      <label className="flex items-center gap-2 text-[12px] text-muted">
                        from
                        <ScenarioSelect list={list} value={other} onChange={setVs} exclude={sel.id} />
                      </label>
                    }
                  >
                    <Differences a={other} b={sel.id} names={name} />
                  </Panel>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
      <RowMenu
        at={menu && menuOf ? menu : null}
        label={menuOf ? `Scenario ${menuOf.name}` : ''}
        // On the page the Open button is right there; in the list, Open leads.
        actions={menuOf ? actions(menuOf).map((a) => (menu?.page && a.label === 'Open' ? { ...a, hide: true } : a)) : []}
        onClose={() => setMenu(null)}
      />
      {dialogs}
      {manage && <ScenarioManager open={manage} onOpenChange={setManage} />}
    </div>
  )
}
