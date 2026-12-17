/**
 * The EPANET viewer's Problems tab (Profile is in profile.tsx, Graphs in graphs.tsx).
 */
import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, type EpanetOut } from './out'
import { fmt } from './colors'
import { DEFAULT_LIMITS, download, findProblems, toCsv, type Limits, type Problem } from './analysis'
import { KIND_NAME } from './labels'
import type { Selection } from './EpanetMap'


function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted">{children}</div>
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
