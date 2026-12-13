/**
 * Worst case: one scenario under several storms, folded into one result. For every node, link
 * and subcatchment it shows the largest value any of the storms gave (the envelope) and the storm
 * that gave it, so "which storm governs this pipe?" is one look instead of one run at a time.
 */
import { useQuery } from '@tanstack/react-query'
import { CloudRain, Download, ShieldAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type RunMatrix } from '../../api/client'
import { useElementMenu } from '../ElementMenu'
import { Button, Panel } from '../ui'
import { cn } from '../../lib/cn'
import { focusOnMap } from '../../lib/mapFocus'
import { formatVolume } from '../../lib/units'

const SHOW = 200
const SUMMARY_LABEL: Record<string, string> = {
  flood_volume: 'Flood volume',
  flooded_nodes: 'Flooded nodes',
  surcharged_nodes: 'Surcharged nodes',
  surcharged_conduits: 'Surcharged conduits',
}
const TABLE_LABEL: Record<string, string> = {
  'Node Depth Summary': 'Node depth',
  'Node Flooding Summary': 'Node flooding',
  'Node Surcharge Summary': 'Node surcharge',
  'Storage Volume Summary': 'Storage',
  'Link Flow Summary': 'Link flow',
  'Conduit Surcharge Summary': 'Conduit surcharge',
  'Subcatchment Runoff Summary': 'Subcatchment runoff',
}
/** A distinct colour per storm, for the "governed by" chips. */
const STORM_COLOURS = ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#b07aa1', '#76b7b2', '#edc948', '#ff9da7', '#9c755f', '#bab0ac']

const unitText = (u: string) => u.replace(/^10\^6\s*gal$/i, 'Mgal').replace(/^10\^6\s*(ltr|liters?)$/i, 'ML')
function fmt(v: number | null) {
  if (v == null) return '—'
  const a = Math.abs(v)
  return a >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : a >= 10 ? v.toFixed(1) : a >= 0.01 || a === 0 ? v.toFixed(2) : v.toPrecision(2)
}

export function WorstCase({ matrix, onGoToGrid }: { matrix: RunMatrix; onGoToGrid: () => void }) {
  const navigate = useNavigate()
  const menu = useElementMenu({ graphs: true })
  // Scenarios with at least one run, in the grid's order.
  const scenarios = useMemo(
    () => matrix.scenarios.filter((s) => matrix.cells.some((c) => c.scenario === s.id && c.has_results)),
    [matrix],
  )
  const [scenario, setScenario] = useState<string>(() =>
    scenarios.some((s) => s.id === matrix.active.scenario) ? matrix.active.scenario : scenarios[0]?.id ?? '',
  )
  useEffect(() => {
    if (!scenarios.some((s) => s.id === scenario) && scenarios[0]) setScenario(scenarios[0].id)
  }, [scenarios, scenario])

  const cells = useMemo(() => matrix.cells.filter((c) => c.scenario === scenario && c.has_results), [matrix, scenario])
  const stormName = (id: string) => matrix.storms.find((s) => s.id === id)?.name ?? id
  const [off, setOff] = useState<Set<string>>(new Set())
  const picked = cells.filter((c) => !off.has(c.storm))
  const ids = picked.map((c) => c.id)
  const runStorm = useMemo(() => new Map(cells.map((c) => [c.id, c.storm])), [cells])
  const colour = (stormId: string) => STORM_COLOURS[Math.max(0, cells.findIndex((c) => c.storm === stormId)) % STORM_COLOURS.length]

  const env = useQuery({
    queryKey: ['run-envelope', ids],
    queryFn: () => api.worstCase(ids),
    enabled: ids.length > 0,
  })
  const [table, setTable] = useState('Link Flow Summary')
  const [filter, setFilter] = useState('')
  const [all, setAll] = useState(false)
  const data = env.data
  const t = data?.tables.find((x) => x.title === table) ?? data?.tables[0]

  // How many elements each storm governs, by each table's headline (first) column.
  const governs = useMemo(() => {
    const out = new Map<string, { nodes: number; links: number; subs: number }>()
    if (!data) return out
    const head: Record<string, 'nodes' | 'links' | 'subs'> = {
      'Node Depth Summary': 'nodes',
      'Link Flow Summary': 'links',
      'Subcatchment Runoff Summary': 'subs',
    }
    for (const tb of data.tables) {
      const k = head[tb.title]
      if (!k) continue
      for (const r of tb.rows) {
        const run = r.values[0]?.run
        const st = run ? runStorm.get(run) : undefined
        if (!st) continue
        const g = out.get(st) ?? { nodes: 0, links: 0, subs: 0 }
        g[k]++
        out.set(st, g)
      }
    }
    return out
  }, [data, runStorm])

  if (!scenarios.length) {
    return (
      <section className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
        <ShieldAlert className="mx-auto h-7 w-7 text-ic-scen" aria-hidden />
        <p className="mx-auto mb-4 mt-3 max-w-lg text-[13px] text-fg-soft">Nothing has run yet. Run a scenario under two or more storms to see its worst case.</p>
        <Button variant="primary" onClick={onGoToGrid}>Go to Scenarios × storms</Button>
      </section>
    )
  }

  const q = filter.trim().toLowerCase()
  const rows = (t?.rows ?? []).filter((r) => !q || r.id.toLowerCase().includes(q))
  const shown = all ? rows : rows.slice(0, SHOW)

  const downloadCsv = () => {
    if (!t) return
    const head = ['ID', ...t.columns.flatMap((c, i) => [`${c}${t.units[i] ? ` (${unitText(t.units[i])})` : ''}`, `${c} storm`])]
    const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
    const lines = [head, ...t.rows.map((r) => [r.id, ...r.values.flatMap((v) => [v.value == null ? '' : String(v.value), v.run ? stormName(runStorm.get(v.run) ?? '') : ''])])]
    const blob = new Blob([lines.map((l) => l.map(esc).join(',')).join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `worst-case-${scenarios.find((s) => s.id === scenario)?.name ?? scenario}-${TABLE_LABEL[t.title] ?? t.title}.csv`.replace(/[^\w.-]+/g, '-')
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex flex-wrap items-start gap-4">
          <label className="block">
            <span className="text-[12px] font-medium text-fg-soft">Scenario</span>
            <select className="field mt-1 h-8 min-w-48" value={scenario} onChange={(e) => { setScenario(e.target.value); setOff(new Set()) }}>
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <div className="min-w-0 flex-1">
            <span className="text-[12px] font-medium text-fg-soft">Storms</span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {cells.map((c) => {
                const on = !off.has(c.storm)
                const g = governs.get(c.storm)
                return (
                  <button
                    key={c.storm}
                    type="button"
                    aria-pressed={on}
                    title={c.stale ? 'These results are out of date: the scenario changed since the run' : undefined}
                    onClick={() => setOff((s) => { const n = new Set(s); if (n.has(c.storm)) n.delete(c.storm); else n.add(c.storm); return n })}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px]',
                      on ? 'border-border-strong bg-fg/[0.04] text-fg' : 'border-border text-muted line-through',
                    )}
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: on ? colour(c.storm) : 'transparent', border: `1.5px solid ${colour(c.storm)}` }} aria-hidden />
                    {stormName(c.storm)}
                    {c.stale ? <span className="text-warning">·&nbsp;out of date</span> : null}
                    {on && g ? <span className="text-muted">· governs {g.links} links, {g.nodes} nodes</span> : null}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        {cells.length < 2 ? (
          <p className="mb-0 mt-3 text-[12px] text-muted">
            This scenario has run under one storm. Run it under more storms in Scenarios × storms to find the one that governs each element.
          </p>
        ) : null}
      </Panel>

      {!ids.length ? (
        <p className="text-[13px] text-muted">Pick at least one storm.</p>
      ) : env.isError ? (
        <p className="text-[13px] text-danger">{(env.error as Error).message}</p>
      ) : !data ? (
        <p className="text-[13px] text-muted">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {data.summary.map((s) => (
              <div key={s.key} className="rounded-[var(--radius-panel)] border border-border bg-elevated px-3 py-2.5">
                <div className="text-[12px] text-muted">{SUMMARY_LABEL[s.key] ?? s.key}</div>
                <div className="mt-0.5 text-[17px] font-semibold tabular-nums text-fg">
                  {s.key === 'flood_volume' && /^10\^6\s*gal$/i.test(data.flood_volume_units ?? '') ? formatVolume(s.value, data.flood_volume_units) : s.key === 'flood_volume' ? fmt(s.value) : s.value == null ? '—' : Math.round(s.value).toLocaleString()}
                  {s.key === 'flood_volume' && data.flood_volume_units && !/^10\^6\s*gal$/i.test(data.flood_volume_units) ? <span className="ml-1 text-[12px] font-normal text-muted">{unitText(data.flood_volume_units)}</span> : null}
                </div>
                <StormTag name={s.run ? stormName(runStorm.get(s.run) ?? '') : null} colour={s.run ? colour(runStorm.get(s.run) ?? '') : undefined} />
              </div>
            ))}
          </div>
          {data.missing.length ? <p className="text-[12px] text-warning">{data.missing.length} run{data.missing.length === 1 ? ' has' : 's have'} no status report and {data.missing.length === 1 ? 'is' : 'are'} left out.</p> : null}

          <Panel className="p-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
              <div role="tablist" aria-label="Result" className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
                {data.tables.map((x) => (
                  <button
                    key={x.title}
                    role="tab"
                    type="button"
                    aria-selected={x.title === t?.title}
                    onClick={() => { setTable(x.title); setAll(false) }}
                    className={cn('h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-[12px]', x.title === t?.title ? 'bg-accent-soft/15 font-medium text-fg' : 'text-fg-soft hover:bg-fg/[0.06]')}
                  >
                    {TABLE_LABEL[x.title] ?? x.title} <span className="text-muted">{x.total}</span>
                  </button>
                ))}
              </div>
              <input className="field h-7 w-40" placeholder="Find an element" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find an element" />
              <Button size="sm" variant="ghost" onClick={downloadCsv} title="Save this table as CSV">
                <Download className="h-3.5 w-3.5" /> CSV
              </Button>
            </div>
            {t ? (
              <div className="overflow-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="text-left text-[11.5px] text-muted">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">{t.object === 'node' ? 'Node' : t.object === 'link' ? 'Link' : 'Subcatchment'}</th>
                      {t.columns.map((c, i) => (
                        <th key={c} className="px-3 py-1.5 text-right font-medium">
                          {c}
                          {t.units[i] ? <span className="font-normal"> ({unitText(t.units[i])})</span> : null}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id} className="border-t border-border/60 hover:bg-fg/5" onContextMenu={(e) => menu.open(e, { object_type: t.object, id: r.id })}>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          <button
                            type="button"
                            title="Show on map"
                            className="font-medium text-accent-soft hover:underline"
                            onClick={() => {
                              focusOnMap({ object_type: t.object, id: r.id })
                              navigate('/map')
                            }}
                          >
                            {r.id}
                          </button>
                        </td>
                        {r.values.map((v, i) => {
                          const st = v.run ? runStorm.get(v.run) : undefined
                          const full = t.title === 'Link Flow Summary' && t.columns[i] === 'Max/full flow' && (v.value ?? 0) > 1
                          return (
                            <td key={i} className="whitespace-nowrap px-3 py-1.5 text-right">
                              <span className={cn('tabular-nums', full ? 'font-medium text-warning' : 'text-fg')}>{fmt(v.value)}</span>
                              {cells.length > 1 && st ? (
                                <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-muted" title={`Worst under ${stormName(st)}`}>
                                  <span className="h-2 w-2 rounded-full" style={{ background: colour(st) }} aria-hidden />
                                  <span className="max-w-28 truncate">{stormName(st)}</span>
                                </span>
                              ) : null}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > shown.length ? (
                  <div className="border-t border-border px-3 py-2 text-[12px] text-muted">
                    Showing {shown.length} of {rows.length}, worst first.{' '}
                    <button type="button" className="text-accent-soft hover:underline" onClick={() => setAll(true)}>Show all</button>
                  </div>
                ) : null}
                {!rows.length ? <p className="m-0 px-3 py-4 text-[12.5px] text-muted">{q ? 'No element matches.' : 'None in these runs.'}</p> : null}
              </div>
            ) : (
              <p className="m-0 px-3 py-4 text-[12.5px] text-muted">These runs’ status reports have no summary tables.</p>
            )}
          </Panel>
        </>
      )}
      {menu.element}
    </div>
  )
}

function StormTag({ name, colour }: { name: string | null; colour?: string }) {
  if (!name) return <div className="mt-0.5 text-[11.5px] text-muted">none in any storm</div>
  return (
    <div className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[11.5px] text-muted">
      <CloudRain className="h-3 w-3 shrink-0" style={{ color: colour }} aria-hidden />
      <span className="truncate">{name}</span>
    </div>
  )
}
