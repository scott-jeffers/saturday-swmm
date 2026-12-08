/** The Graphs tab's dialogs: add series, pick runs, name a graph. */
import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { Button, Dialog, DialogContent } from '../../ui'
import { cn } from '../../../lib/cn'
import { keyOf, VARIABLES, type ColourBy, type SeriesKind, type SeriesKey } from '../../../lib/graphs'

export type PickGroup = {
  kind: SeriesKind
  /** Junctions, Outfalls, Conduits… */
  label: string
  ids: string[]
  /** Shown in place of the id (system values). */
  name?: (id: string) => string
}

type Filter = 'all' | 'node' | 'link' | 'subcatchment' | 'system' | 'lid' | 'inputs'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'node', label: 'Nodes' },
  { id: 'link', label: 'Links' },
  { id: 'subcatchment', label: 'Subcatchments' },
  { id: 'system', label: 'System' },
  { id: 'lid', label: 'LID units' },
  { id: 'inputs', label: 'Inputs' },
]
const ROWS = 300

const matches = (f: Filter, k: SeriesKind) => f === 'all' || f === k || (f === 'inputs' && (k === 'ts' || k === 'dwf' || k === 'inflow' || k === 'pat'))

export function AddSeriesDialog({
  open,
  onOpenChange,
  groups,
  lidVariables,
  hasResults,
  runCount,
  onAdd,
  paneFor,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  groups: PickGroup[]
  lidVariables: { id: string; label: string; unit: string }[]
  hasResults: boolean
  runCount: number
  onAdd: (keys: SeriesKey[]) => void
  /** Which pane a variable lands in ("Flow (CFS)"), for the hint. */
  paneFor: (kind: SeriesKind, variable: string) => string
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<{ kind: SeriesKind; id: string }[]>([])
  const [variable, setVariable] = useState('')
  useEffect(() => {
    if (open) {
      setPicked([])
      setQ('')
    }
  }, [open])
  const available = groups.filter((g) => g.ids.length && (hasResults || !['node', 'link', 'subcatchment', 'system', 'lid'].includes(g.kind)))
  const filters = FILTERS.filter((f) => f.id === 'all' || available.some((g) => matches(f.id, g.kind)))
  // The kinds ticked so far decide which variables make sense.
  const kinds = [...new Set(picked.map((p) => p.kind))]
  const varKind = kinds.length === 1 ? kinds[0] : filter !== 'all' && filter !== 'inputs' && filter !== 'system' ? filter : null
  const varList =
    varKind === 'node' || varKind === 'link' || varKind === 'subcatchment'
      ? VARIABLES[varKind].map((v) => ({ id: v.id, label: v.label }))
      : varKind === 'lid'
        ? lidVariables.map((v) => ({ id: v.id, label: `${v.label}${v.unit ? ` (${v.unit})` : ''}` }))
        : []
  const v = varList.some((x) => x.id === variable) ? variable : (varList[0]?.id ?? '')
  const needle = q.trim().toLowerCase()
  const rows = useMemo(() => {
    const out: { kind: SeriesKind; id: string; group: string; name: string }[] = []
    for (const g of available) {
      if (!matches(filter, g.kind)) continue
      for (const id of g.ids) {
        const name = g.name ? g.name(id) : id
        if (needle && !name.toLowerCase().includes(needle) && !id.toLowerCase().includes(needle)) continue
        out.push({ kind: g.kind, id, group: g.label, name })
      }
    }
    return out
  }, [available, filter, needle])
  const isOn = (k: SeriesKind, id: string) => picked.some((p) => p.kind === k && p.id === id)
  const toggle = (k: SeriesKind, id: string) => setPicked((cur) => (isOn(k, id) ? cur.filter((p) => !(p.kind === k && p.id === id)) : [...cur, { kind: k, id }]))
  const add = () => {
    onAdd(picked.map((p) => keyOf({ kind: p.kind, id: p.id, variable: kinds.length === 1 && varList.length ? v : undefined })))
    onOpenChange(false)
  }
  const pane = kinds.length === 1 && picked[0] ? paneFor(picked[0].kind, kinds.length === 1 && varList.length ? v : '') : ''
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add series" description="Pick elements, then the variable to draw." className="w-[min(520px,calc(100vw-2rem))]">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by ID" aria-label="Find an element by ID" className="field h-8 w-full pl-8 text-[13px]" />
        </label>
        <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn('h-6 rounded-full border px-2.5 text-[11.5px]', filter === f.id ? 'border-accent/40 bg-accent/15 text-accent-soft' : 'border-border text-fg-soft hover:text-fg')}
            >
              {f.label}
            </button>
          ))}
        </div>
        <ul className="m-0 mt-2 max-h-[min(340px,45vh)] list-none overflow-y-auto rounded-md border border-border p-0" aria-label="Elements">
          {rows.slice(0, ROWS).map((r) => (
            <li key={`${r.kind}:${r.id}`}>
              <label className={cn('flex cursor-pointer items-center gap-2 px-2.5 py-1 hover:bg-fg/5', isOn(r.kind, r.id) && 'bg-fg/[0.04]')}>
                <input type="checkbox" checked={isOn(r.kind, r.id)} onChange={() => toggle(r.kind, r.id)} className="h-3.5 w-3.5 accent-[var(--color-accent)]" />
                <span className={cn('min-w-0 flex-1 truncate text-[12.5px] text-fg', r.kind !== 'system' && 'font-mono')}>{r.name}</span>
                <span className="text-[11px] text-muted">{r.group}</span>
              </label>
            </li>
          ))}
          {rows.length === 0 && <li className="px-2.5 py-3 text-[12px] text-muted">{needle ? `Nothing matches “${q.trim()}”.` : 'Nothing to add here.'}</li>}
          {rows.length > ROWS && <li className="px-2.5 py-1.5 text-[11.5px] text-muted">and {(rows.length - ROWS).toLocaleString('en-US')} more. Type an ID to narrow the list.</li>}
        </ul>
        {varList.length > 0 && kinds.length <= 1 && (
          <label className="mt-3 flex flex-col gap-1">
            <span className="text-[12px] font-medium text-fg-soft">Variable</span>
            <select className="field h-8 text-[13px]" value={v} onChange={(e) => setVariable(e.target.value)}>
              {varList.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {kinds.length > 1 && <p className="m-0 mt-2 text-[11.5px] text-muted">Each kind of element gets its usual variable. Change it in the series table.</p>}
        <div className="mt-4 flex items-center gap-2">
          <span className="text-[11.5px] text-muted">
            {picked.length
              ? `${picked.length} element${picked.length === 1 ? '' : 's'}${runCount > 1 ? ` × ${runCount} runs` : ''}${pane ? ` · goes in ${pane}` : ''}`
              : 'Nothing ticked yet'}
          </span>
          <span className="flex-1" />
          <Button size="sm" variant="primary" disabled={!picked.length} onClick={add}>
            Add
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export type RunInfo = { id: string; label: string; scenario?: string | null; storm?: string | null; current: boolean }

export function RunsDialog({
  open,
  onOpenChange,
  runs,
  scenarioName,
  stormName,
  selected,
  onSelected,
  baseline,
  onBaseline,
  colourBy,
  onColourBy,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  runs: RunInfo[]
  scenarioName: (id: string) => string
  stormName: (id: string) => string
  selected: string[]
  onSelected: (ids: string[]) => void
  baseline: string | null
  onBaseline: (id: string) => void
  colourBy: ColourBy | 'auto'
  onColourBy: (v: ColourBy | 'auto') => void
}) {
  const inGrid = runs.filter((r) => r.scenario && r.storm)
  const scenarios = [...new Set(inGrid.map((r) => r.scenario!))]
  const storms = [...new Set(inGrid.map((r) => r.storm!))]
  const grid = scenarios.length > 1 || storms.length > 1
  // Several results for one scenario and storm (the browser keeps them): the newest is in the grid.
  const cell = (sc: string, st: string) => inGrid.find((r) => r.scenario === sc && r.storm === st)
  const listed = grid ? runs.filter((r) => !r.scenario || !r.storm || cell(r.scenario, r.storm) !== r) : runs
  const on = (id: string) => selected.includes(id)
  const toggle = (id: string) => {
    const next = on(id) ? selected.filter((x) => x !== id) : [...selected, id]
    if (next.length) onSelected(next)
  }
  const box = (r: RunInfo) => (
    <input type="checkbox" checked={on(r.id)} onChange={() => toggle(r.id)} aria-label={r.label} className="h-3.5 w-3.5 accent-[var(--color-accent)]" disabled={on(r.id) && selected.length === 1} />
  )
  const base = baseline && selected.includes(baseline) ? baseline : selected[0]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Runs" description="Every series is drawn once for each run ticked here." className="w-[min(600px,calc(100vw-2rem))]">
        {grid && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="text-[11px] text-muted">
                  <th className="px-1.5 py-1.5 text-left font-medium">Scenario</th>
                  {storms.map((st) => (
                    <th key={st} className="px-1.5 py-1.5 text-center font-medium">
                      {stormName(st)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scenarios.map((sc) => (
                  <tr key={sc} className="border-t border-border">
                    <td className="px-1.5 py-2 text-fg">{scenarioName(sc)}</td>
                    {storms.map((st) => {
                      const r = cell(sc, st)
                      return (
                        <td key={st} className="px-1.5 py-2 text-center">
                          {r ? (
                            <span className="inline-flex items-center gap-1.5">
                              {box(r)}
                              {r.current && <span className="text-[10.5px] text-muted">open</span>}
                            </span>
                          ) : (
                            <span className="text-[11px] text-muted">Not run</span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {listed.length > 0 && (
          <ul className={cn('m-0 list-none p-0', grid && 'mt-3 border-t border-border pt-2')}>
            {grid && <li className="pb-1 text-[11px] uppercase tracking-wide text-muted">Other results</li>}
            {listed.map((r) => (
              <li key={r.id}>
                <label className="flex cursor-pointer items-center gap-2 py-1 text-[12.5px] text-fg">
                  {box(r)}
                  <span className="flex-1">{r.label}</span>
                  {r.current && <span className="text-[11px] text-muted">open now</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-fg-soft">Baseline for % change</span>
            <select className="field h-8 text-[13px]" value={base} onChange={(e) => onBaseline(e.target.value)} disabled={selected.length < 2}>
              {runs
                .filter((r) => selected.includes(r.id))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-fg-soft">Colour lines by</span>
            <select className="field h-8 text-[13px]" value={colourBy} onChange={(e) => onColourBy(e.target.value as ColourBy | 'auto')}>
              <option value="auto">Automatic</option>
              <option value="run">Run</option>
              <option value="element">Series</option>
            </select>
          </label>
        </div>
        <p className="m-0 mt-2 text-[11.5px] text-muted">Automatic colours by run when each pane has one series, and by series otherwise. The other one gets line styles.</p>
        <div className="mt-4 flex justify-end">
          <Button size="sm" variant="primary" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function NameDialog({
  open,
  onOpenChange,
  title,
  initial,
  confirm,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  title: string
  initial: string
  confirm: string
  onConfirm: (name: string) => void
}) {
  const [name, setName] = useState(initial)
  useEffect(() => {
    if (open) setName(initial)
  }, [open, initial])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            onConfirm(name.trim())
            onOpenChange(false)
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-fg-soft">Name</span>
            <input autoFocus className="field h-8 text-[13px]" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" type="submit" disabled={!name.trim()}>
              {confirm}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
