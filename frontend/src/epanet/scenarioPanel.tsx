/**
 * Scenarios in the EPANET viewer: the picker in the header ("Base vs 2040
 * growth") and the Compare panel (what changed in the inputs and the results,
 * and the list of scenarios).
 */
import { useMemo, useState } from 'react'
import { ArrowLeftRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { clock, type EpanetOut } from './out'
import { parseEpanet, type EpModel } from './inp'
import { fmt } from './colors'
import { inputChanges, summarize, type ResultSummary, type ScenarioSet } from './scenarios'

export function ScenarioPicker({ set, onActive, onCompare }: { set: ScenarioSet; onActive: (id: string) => void; onCompare: (id: string | null) => void }) {
  const sel = 'h-8 max-w-[170px] rounded-md border border-border-strong bg-elevated px-1.5 text-[12.5px]'
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-fg-soft">
      <select value={set.active} onChange={(e) => onActive(e.target.value)} className={cn(sel, 'font-medium text-fg')} aria-label="Scenario">
        {set.items.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <span>vs</span>
      <select value={set.compare ?? ''} onChange={(e) => onCompare(e.target.value || null)} className={sel} aria-label="Compare with">
        <option value="">Nothing</option>
        {set.items
          .filter((s) => s.id !== set.active)
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
      </select>
    </span>
  )
}

type Row = { label: string; a: string; b: string; worse: boolean | null }

function rows(a: ResultSummary, b: ResultSummary, us: boolean, out: EpanetOut, flowUnit: string, low: number): Row[] {
  const p = us ? 'psi' : 'm'
  const when = (period: number) => `${clock(out.time(Math.min(period, out.periods - 1)))} h`
  return [
    { label: `Junctions below ${low} ${p} at some time`, a: String(a.lowCount), b: String(b.lowCount), worse: b.lowCount === a.lowCount ? null : b.lowCount > a.lowCount },
    {
      label: 'Lowest pressure',
      a: a.lowest ? `${fmt(a.lowest.value)} ${p}` : '—',
      b: b.lowest ? `${fmt(b.lowest.value)} ${p}` : '—',
      worse: a.lowest && b.lowest ? (Math.abs(b.lowest.value - a.lowest.value) < 0.05 ? null : b.lowest.value < a.lowest.value) : null,
    },
    { label: 'Negative pressures', a: String(a.negative), b: String(b.negative), worse: a.negative === b.negative ? null : b.negative > a.negative },
    {
      label: 'A tank empties?',
      a: a.tankEmpty ? `at ${when(a.tankEmpty.period)}` : 'No',
      b: b.tankEmpty ? `at ${when(b.tankEmpty.period)}` : 'No',
      worse: Boolean(a.tankEmpty) === Boolean(b.tankEmpty) ? null : Boolean(b.tankEmpty),
    },
    { label: 'Peak total demand', a: `${fmt(a.peakDemand)} ${flowUnit}`, b: `${fmt(b.peakDemand)} ${flowUnit}`, worse: null },
  ]
}

/** The Compare panel: `model`/`out` are the active scenario, `baseModel`/`baseOut` what it's compared with. */
export function ComparePanel(props: {
  set: ScenarioSet
  model: EpModel
  out: EpanetOut | null
  baseModel: EpModel | null
  baseOut: EpanetOut | null
  us: boolean
  flowUnit: string
  lowLimit: number
  onActive: (id: string) => void
  onCompare: (id: string | null) => void
  onNew: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
}) {
  const { set } = props
  const active = set.items.find((s) => s.id === set.active)!
  const other = set.items.find((s) => s.id === set.compare) ?? null
  const changes = useMemo(() => (props.baseModel ? inputChanges(props.baseModel, props.model) : null), [props.baseModel, props.model])
  const table = useMemo(() => {
    if (!props.out || !props.baseOut || !props.baseModel) return null
    return rows(summarize(props.baseModel, props.baseOut, props.lowLimit), summarize(props.model, props.out, props.lowLimit), props.us, props.out, props.flowUnit, props.lowLimit)
  }, [props.out, props.baseOut, props.baseModel, props.model, props.us, props.flowUnit, props.lowLimit])
  // Change counts against the first scenario, the base.
  const counts = useMemo(() => {
    const base = parseEpanet(set.items[0].text)
    return new Map(set.items.map((s, i) => [s.id, i === 0 ? null : inputChanges(base, s.id === set.active ? props.model : parseEpanet(s.text)).count]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, props.model])
  const [naming, setNaming] = useState<{ id: string | null; name: string } | null>(null)
  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  return (
    <div className="flex flex-col gap-5 p-4" data-testid="compare-panel">
      <div>
        <h2 className="m-0 text-[15px] font-semibold">{other ? 'Compare scenarios' : 'Scenarios'}</h2>
        <p className="m-0 mt-1 text-[12.5px] text-muted">
          {other ? (
            <>
              {active.name} against {other.name}. The map shows the change, {active.name} minus {other.name}.
            </>
          ) : (
            'Make a copy of the model, change it, and compare it with the base. Each scenario is kept in this browser.'
          )}
        </p>
      </div>

      {other && changes && (
        <section>
          <h3 className={h3}>What changed in the inputs</h3>
          {changes.count === 0 ? (
            <p className="m-0 text-[12.5px] text-fg-soft">Nothing: the two are the same model. Edit this scenario to see a difference.</p>
          ) : (
            <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-[12.5px]">
              {changes.lines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {other && (
        <section>
          <h3 className={h3}>What changed in the results</h3>
          {!table ? (
            <p className="m-0 text-[12.5px] text-fg-soft">Running both…</p>
          ) : (
            <table className="w-full text-[12.5px]">
              <tbody>
                {table.map((r) => (
                  <tr key={r.label} className="border-b border-border last:border-0">
                    <td className="py-1.5 pr-2 text-fg-soft">{r.label}</td>
                    <td className={cn('whitespace-nowrap py-1.5 text-right tabular-nums', r.worse === true && 'font-medium text-danger', r.worse === false && 'font-medium text-success')}>
                      {r.a === r.b ? r.b : `${r.a} → ${r.b}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <section>
        <h3 className={h3}>Scenarios</h3>
        <ul className="m-0 flex list-none flex-col p-0">
          {set.items.map((s, i) => (
            <li key={s.id} className={cn('group flex items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px]', s.id === set.active ? 'bg-accent/10 font-medium text-accent' : 'hover:bg-fg/[0.04]')}>
              {naming?.id === s.id ? (
                <form
                  className="flex flex-1"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (naming.name.trim()) props.onRename(s.id, naming.name.trim())
                    setNaming(null)
                  }}
                >
                  <input autoFocus value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} onBlur={() => setNaming(null)} className="h-6 flex-1 rounded border border-border-strong bg-elevated px-1.5" aria-label="Scenario name" />
                </form>
              ) : (
                <button type="button" className="flex-1 truncate text-left" onClick={() => props.onActive(s.id)}>
                  {s.name}
                </button>
              )}
              <span className="text-[11.5px] text-muted">{i === 0 ? 'base' : `${counts.get(s.id)} change${counts.get(s.id) === 1 ? '' : 's'}`}</span>
              <span className="flex gap-0.5 opacity-0 group-hover:opacity-100">
                <button type="button" title="Rename" aria-label={`Rename ${s.name}`} className="rounded p-0.5 text-muted hover:text-fg" onClick={() => setNaming({ id: s.id, name: s.name })}>
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {s.id !== set.active && (
                  <button type="button" title={`Compare ${active.name} with this`} aria-label={`Compare with ${s.name}`} className="rounded p-0.5 text-muted hover:text-fg" onClick={() => props.onCompare(s.id)}>
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  </button>
                )}
                {i > 0 && (
                  <button type="button" title="Delete" aria-label={`Delete ${s.name}`} className="rounded p-0.5 text-muted hover:text-danger" onClick={() => props.onDelete(s.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
        {naming?.id === null ? (
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              props.onNew(naming.name.trim() || `Scenario ${set.items.length}`)
              setNaming(null)
            }}
          >
            <input autoFocus value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} placeholder="e.g. 2040 growth" className="h-8 flex-1 rounded-md border border-border-strong bg-elevated px-2 text-[12.5px]" aria-label="New scenario name" />
            <Button type="submit">Make it</Button>
          </form>
        ) : (
          <Button variant="outline" className="mt-2" onClick={() => setNaming({ id: null, name: '' })}>
            <Plus className="h-4 w-4" /> New scenario
          </Button>
        )}
        <p className="m-0 mt-2 text-[11.5px] text-muted">A new scenario starts as a copy of {active.name}. It compares with what you copied, so edit it and the map shows the change.</p>
      </section>
    </div>
  )
}
