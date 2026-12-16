/**
 * The EPANET viewer's Profile, Graphs and Problems tabs.
 */
import { useMemo, useState } from 'react'
import { Crosshair, Download, Repeat2, X } from 'lucide-react'
import { CartesianGrid, ComposedChart, Legend as ChartLegend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, type EpanetOut, type LinkVar, type NodeVar } from './out'
import { fmt } from './colors'
import { DEFAULT_LIMITS, download, findProblems, profile, shortestPath, toCsv, type Limits, type Problem } from './analysis'
import { KIND_NAME, varLabel } from './labels'
import type { Selection } from './EpanetMap'

const tick = { fontSize: 11, fill: 'var(--color-muted)' }
const yFmt = (v: number) => (Math.abs(v) < 1e-4 ? '0' : String(Number(v.toPrecision(4))))

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted">{children}</div>
}

function NodeInput({ label, value, onChange, onPick, ids, picking }: { label: string; value: string; onChange: (v: string) => void; onPick: () => void; ids: string; picking: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-[12.5px] text-fg-soft">
      <label className="flex items-center gap-1.5">
        {label}
        <input value={value} onChange={(e) => onChange(e.target.value)} list={ids} placeholder="Node ID" className="h-7 w-32 rounded-md border border-border-strong bg-elevated px-2 text-[12.5px] text-fg" aria-label={`${label} node`} />
      </label>
      <button
        type="button"
        onClick={onPick}
        title="Pick on the map"
        aria-label={`Pick the ${label.toLowerCase()} node on the map`}
        className={cn('inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-strong text-fg-soft hover:text-fg', picking && 'border-accent bg-accent/10 text-accent')}
      >
        <Crosshair className="h-3.5 w-3.5" />
      </button>
    </span>
  )
}

export function ProfileView(props: {
  model: EpModel
  out: EpanetOut | null
  period: number
  us: boolean
  from: string
  to: string
  setFrom: (v: string) => void
  setTo: (v: string) => void
  picking: 'from' | 'to' | null
  onPick: (which: 'from' | 'to') => void
}) {
  const { model, out, period, us, from, to } = props
  const path = useMemo(() => (from && to ? shortestPath(model, from, to) : null), [model, from, to])
  const points = useMemo(() => (path ? profile(model, path, out, period) : []), [model, path, out, period])
  const len = us ? 'ft' : 'm'
  const pressures = useMemo(() => {
    if (!out || !path) return null
    const idx = new Map(out.nodeIds.map((id, i) => [id, i]))
    const v = out.values('node', 'pressure', period)
    let lo = { id: '', v: Infinity }
    for (const s of path) {
      const i = idx.get(s.node)
      if (i != null && model.nodes.get(s.node)?.kind === 'junction' && v[i] < lo.v) lo = { id: s.node, v: v[i] }
    }
    return lo.id ? lo : null
  }, [out, path, period, model])
  return (
    <div className="absolute inset-0 flex flex-col bg-surface">
      <datalist id="ep-node-ids">
        {[...model.nodes.keys()].slice(0, 5000).map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2">
        <NodeInput label="From" value={from} onChange={props.setFrom} onPick={() => props.onPick('from')} ids="ep-node-ids" picking={props.picking === 'from'} />
        <button
          type="button"
          onClick={() => {
            props.setFrom(to)
            props.setTo(from)
          }}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-soft hover:bg-fg/[0.06] hover:text-fg"
          aria-label="Swap ends"
          title="Swap ends"
        >
          <Repeat2 className="h-4 w-4" />
        </button>
        <NodeInput label="To" value={to} onChange={props.setTo} onPick={() => props.onPick('to')} ids="ep-node-ids" picking={props.picking === 'to'} />
        {path && (
          <span className="ml-auto text-[12px] text-muted">
            {path.length - 1} links, {fmt(path[path.length - 1].at)} {len}
            {pressures && ` · lowest pressure ${fmt(pressures.v)} ${out?.pressureUnit ?? ''} at ${pressures.id}`}
            {out && ` · at ${clock(out.time(period))} h`}
          </span>
        )}
      </div>
      {!from || !to ? (
        <Empty>Pick two nodes to see the hydraulic grade along the pipes between them. Use the crosshair buttons, then click nodes on the map.</Empty>
      ) : !path ? (
        <Empty>
          {!model.nodes.has(from) || !model.nodes.has(to) ? 'There is no node with that ID.' : `No pipe path joins ${from} and ${to}.`}
        </Empty>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col p-4">
          <div className="min-h-0 flex-1" data-testid="epanet-profile-chart">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 8, right: 16, bottom: 18, left: 8 }}>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                <XAxis dataKey="at" type="number" domain={[0, 'dataMax']} tick={tick} tickFormatter={yFmt} label={{ value: `Distance along the path (${len})`, position: 'insideBottom', offset: -10, fontSize: 11, fill: 'var(--color-muted)' }} />
                <YAxis tick={tick} tickFormatter={yFmt} width={60} domain={['auto', 'auto']} label={{ value: `Elevation (${len})`, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)' }} />
                <Tooltip
                  formatter={(v, name) => [`${fmt(Number(v))} ${len}`, name]}
                  labelFormatter={(_, pl) => {
                    const pt = pl?.[0]?.payload as { node: string; at: number } | undefined
                    return pt ? `Node ${pt.node} · ${fmt(pt.at)} ${len}` : ''
                  }}
                  contentStyle={{ fontSize: 12 }}
                />
                <ChartLegend wrapperStyle={{ fontSize: 12 }} verticalAlign="top" height={26} />
                <Line name="Ground" dataKey="ground" type="linear" stroke="#8b6b4a" strokeWidth={2} dot={false} isAnimationActive={false} />
                {out && <Line name="Highest grade over the run" dataKey="maxHead" type="linear" stroke="#94a3b8" strokeDasharray="5 4" strokeWidth={1.5} dot={false} isAnimationActive={false} />}
                {out && <Line name="Lowest grade over the run" dataKey="minHead" type="linear" stroke="#64748b" strokeDasharray="2 3" strokeWidth={1.5} dot={false} isAnimationActive={false} />}
                {out && <Line name="Hydraulic grade now" dataKey="head" type="linear" stroke="var(--color-accent)" strokeWidth={2.5} dot={{ r: 2.5 }} isAnimationActive={false} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="m-0 mt-1 text-center text-[11.5px] text-muted">
            Shortest pipe path by length. The gap between the grade and the ground is the pressure head ({us ? '1 ft ≈ 0.43 psi' : '1 m ≈ 9.8 kPa'}).
          </p>
        </div>
      )}
    </div>
  )
}

const SERIES_COLORS = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777']
const NODE_GRAPH: NodeVar[] = ['pressure', 'head', 'demand', 'quality']
const LINK_GRAPH: LinkVar[] = ['flow', 'velocity', 'headloss', 'quality', 'setting']

export function GraphsView(props: { out: EpanetOut | null; period: number; pinned: NonNullable<Selection>[]; onUnpin: (s: NonNullable<Selection>) => void; onClear: () => void; selected: Selection; onPin: (s: NonNullable<Selection>) => void; name: string }) {
  const { out, period, pinned } = props
  const [nodeVar, setNodeVar] = useState<NodeVar>('pressure')
  const [linkVar, setLinkVar] = useState<LinkVar>('flow')
  const hasQ = Boolean(out && out.qualityKind !== 'none')
  if (!out) return <Empty>Graphs need results. Run the model first.</Empty>
  const groups = (['node', 'link'] as const)
    .map((kind) => ({ kind, items: pinned.filter((p) => p.kind === kind), v: kind === 'node' ? nodeVar : linkVar }))
    .filter((g) => g.items.length)
  const sel = props.selected
  const canPin = sel && !pinned.some((p) => p.kind === sel.kind && p.id === sel.id)
  const csv = () => {
    const header: string[] = ['Hours']
    const cols: number[][] = []
    for (const g of groups)
      for (const it of g.items) {
        const i = (g.kind === 'node' ? out.nodeIds : out.linkIds).indexOf(it.id)
        if (i < 0) continue
        header.push(`${it.id} ${varLabel(g.v, out)} (${out.unit(g.kind, g.v)})`)
        cols.push(out.series(g.kind, g.v, i))
      }
    const rows: (string | number)[][] = [header]
    for (let p = 0; p < out.periods; p++) rows.push([out.time(p) / 3600, ...cols.map((c) => c[p])])
    download(`${props.name.replace(/\.inp$/i, '')}-graphs.csv`, toCsv(rows))
  }
  return (
    <div className="absolute inset-0 flex flex-col bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        {pinned.length === 0 && <span className="text-[12.5px] text-muted">No elements pinned yet.</span>}
        {pinned.map((p, i) => (
          <span key={`${p.kind}:${p.id}`} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border-strong pl-2.5 pr-1 text-[12px]">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
            {p.kind === 'node' ? 'Node' : 'Link'} {p.id}
            <button type="button" onClick={() => props.onUnpin(p)} className="rounded-full p-0.5 text-muted hover:text-fg" aria-label={`Remove ${p.id}`}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {canPin && (
          <Button variant="outline" size="sm" onClick={() => props.onPin(sel)}>
            + Add {sel.kind} {sel.id}
          </Button>
        )}
        <span className="ml-auto flex items-center gap-2">
          {pinned.length > 0 && (
            <>
              <Button variant="ghost" size="sm" onClick={csv}>
                <Download className="h-3.5 w-3.5" /> CSV
              </Button>
              <Button variant="ghost" size="sm" onClick={props.onClear}>
                Clear
              </Button>
            </>
          )}
        </span>
      </div>
      {groups.length === 0 ? (
        <Empty>Click a node or link on the map, then “Add to Graphs” in its panel, to compare several on one chart.</Empty>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {groups.map((g) => {
            const opts = (g.kind === 'node' ? NODE_GRAPH : LINK_GRAPH).filter((v) => v !== 'quality' || hasQ)
            const data = Array.from({ length: out.periods }, (_, p) => ({ t: out.time(p) / 3600 }) as Record<string, number>)
            for (const it of g.items) {
              const i = (g.kind === 'node' ? out.nodeIds : out.linkIds).indexOf(it.id)
              if (i < 0) continue
              out.series(g.kind, g.v, i).forEach((v, p) => (data[p][it.id] = v))
            }
            return (
              <section key={g.kind} className="flex min-h-[260px] flex-1 flex-col rounded-xl border border-border bg-elevated p-3">
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-[12.5px] font-semibold">{g.kind === 'node' ? 'Nodes' : 'Links'}</span>
                  <select
                    value={g.v}
                    onChange={(e) => (g.kind === 'node' ? setNodeVar(e.target.value as NodeVar) : setLinkVar(e.target.value as LinkVar))}
                    className="h-7 rounded-md border border-border-strong bg-elevated px-1.5 text-[12px]"
                    aria-label={`${g.kind === 'node' ? 'Node' : 'Link'} variable`}
                  >
                    {opts.map((v) => (
                      <option key={v} value={v}>
                        {varLabel(v, out)} ({out.unit(g.kind, v)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-h-0 flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data} margin={{ top: 6, right: 12, bottom: 4, left: 0 }}>
                      <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                      <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tick={tick} />
                      <YAxis tick={tick} tickFormatter={yFmt} width={56} />
                      <Tooltip formatter={(v) => fmt(Number(v))} labelFormatter={(h) => `${clock(Number(h) * 3600)} h`} contentStyle={{ fontSize: 12 }} />
                      <ReferenceLine x={out.time(period) / 3600} stroke="var(--color-accent)" />
                      {g.items.map((it) => (
                        <Line key={it.id} dataKey={it.id} name={it.id} type="linear" dot={false} strokeWidth={2} stroke={SERIES_COLORS[pinned.indexOf(it) % SERIES_COLORS.length]} isAnimationActive={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <p className="m-0 text-center text-[11px] text-muted">Hours</p>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}

const ISSUE: Record<Problem['issue'], string> = { negative: 'Negative pressure', low: 'Low pressure', high: 'High pressure', fast: 'Fast water' }

export function ProblemsView(props: { model: EpModel; out: EpanetOut | null; us: boolean; onPick: (s: NonNullable<Selection>, period: number) => void; name: string }) {
  const { model, out, us } = props
  const [limits, setLimits] = useState<Limits>(() => DEFAULT_LIMITS(us))
  const found = useMemo(() => (out ? findProblems(model, out, limits) : []), [model, out, limits])
  if (!out) return <Empty>Problems are found in the results. Run the model first.</Empty>
  const pu = out.pressureUnit
  const vu = out.unit('link', 'velocity')
  const counts = found.reduce<Record<string, number>>((a, p) => ((a[p.issue] = (a[p.issue] ?? 0) + 1), a), {})
  const num = (k: keyof Limits, label: string, unit: string) => (
    <label className="flex items-center gap-1.5 text-[12.5px] text-fg-soft">
      {label}
      <input
        type="number"
        value={limits[k]}
        onChange={(e) => Number.isFinite(e.target.valueAsNumber) && setLimits((l) => ({ ...l, [k]: e.target.valueAsNumber }))}
        className="h-7 w-16 rounded-md border border-border-strong bg-elevated px-1.5 text-right text-[12.5px]"
        aria-label={label}
      />
      <span className="text-muted">{unit}</span>
    </label>
  )
  const unitOf = (p: Problem) => (p.issue === 'fast' ? vu : pu)
  const csv = () =>
    download(
      `${props.name.replace(/\.inp$/i, '')}-problems.csv`,
      toCsv([['Element', 'ID', 'Problem', 'Worst', 'Unit', 'Worst at (h)', 'Report times out of range'], ...found.map((p) => [p.kind === 'node' ? KIND_NAME[model.nodes.get(p.id)?.kind ?? 'junction'] : KIND_NAME[model.links.get(p.id)?.kind ?? 'pipe'], p.id, ISSUE[p.issue], p.worst, unitOf(p), out.time(p.period) / 3600, p.count])]),
    )
  return (
    <div className="absolute inset-0 flex flex-col bg-surface">
      <div className="flex flex-wrap items-center gap-4 border-b border-border px-3 py-2">
        {num('lowPressure', 'Low pressure below', pu)}
        {num('highPressure', 'High pressure above', pu)}
        {num('highVelocity', 'Velocity above', vu)}
        <span className="ml-auto flex items-center gap-3 text-[12px] text-muted">
          {found.length === 0 ? 'Nothing out of range.' : Object.entries(counts).map(([k, n]) => `${n} ${ISSUE[k as Problem['issue']].toLowerCase()}`).join(' · ')}
          {found.length > 0 && (
            <Button variant="ghost" size="sm" onClick={csv}>
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
          )}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 bg-elevated">
            <tr>
              {['Problem', 'Element', 'Worst', 'When', 'Times out of range'].map((h, i) => (
                <th key={h} className={cn('whitespace-nowrap border-b border-border px-3 py-1.5 font-medium text-fg-soft', i >= 2 ? 'text-right' : 'text-left')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {found.slice(0, 2000).map((p) => (
              <tr key={`${p.issue}:${p.id}`} onClick={() => props.onPick({ kind: p.kind, id: p.id }, p.period)} className="cursor-pointer border-b border-border hover:bg-fg/[0.04]">
                <td className="whitespace-nowrap px-3 py-1">
                  <span className={cn('mr-2 inline-block h-2 w-2 rounded-full', p.issue === 'negative' ? 'bg-red-600' : p.issue === 'low' ? 'bg-amber-500' : p.issue === 'high' ? 'bg-violet-600' : 'bg-sky-600')} />
                  {ISSUE[p.issue]}
                </td>
                <td className="whitespace-nowrap px-3 py-1">
                  {p.kind === 'node' ? KIND_NAME[model.nodes.get(p.id)?.kind ?? 'junction'] : KIND_NAME[model.links.get(p.id)?.kind ?? 'pipe']} {p.id}
                </td>
                <td className="whitespace-nowrap px-3 py-1 text-right tabular-nums">
                  {fmt(p.worst)} <span className="text-muted">{unitOf(p)}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-1 text-right tabular-nums">{clock(out.time(p.period))} h</td>
                <td className="whitespace-nowrap px-3 py-1 text-right tabular-nums">
                  {p.count} of {out.periods}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="m-0 p-3 text-[11.5px] text-muted">Junctions only for pressure (tanks and reservoirs are left out), pipes only for velocity. Click a row to see it on the map at its worst time.</p>
      </div>
    </div>
  )
}
