/**
 * Scenarios in the EPANET viewer: the picker in the header ("Base vs 2040
 * growth") and the Compare panel (what changed in the inputs and the results,
 * and the list of scenarios).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ChevronDown, ChevronRight, Download, Eye, Link2, Lock, LockOpen, MoreHorizontal, Pencil, Play, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import type { ExampleStory, StoryShow } from './stories'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { clock, type EpanetOut } from './out'
import type { EpModel } from './inp'
import { fmt } from './colors'
import { inputChanges, summarize, type ResultSummary, type ScenarioSet } from './scenarios'
import { compareRows, modelOf, outOfDate, parentOf, shortChange, treeOrder, type ScenarioNumbers, type TreeScenario } from './scenarioTree'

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

/** What a scenario's results look like in the list and compare table. */
export type ScenarioResult = ScenarioNumbers | 'running' | 'error'

/** The Scenarios panel: `model`/`out` are the active scenario, `baseModel`/`baseOut` what it's compared with on the map. */
export function ComparePanel(props: {
  set: ScenarioSet
  model: EpModel
  text: string
  out: EpanetOut | null
  baseModel: EpModel | null
  baseOut: EpanetOut | null
  us: boolean
  flowUnit: string
  lowLimit: number
  results: Map<string, ScenarioResult>
  checked: string[]
  runningAll: boolean
  onCheck: (ids: string[]) => void
  onRunAll: () => void
  onActive: (id: string) => void
  onCompare: (id: string | null) => void
  onNew: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  onUpdate: (id: string) => void
  onNotes: (id: string, notes: string) => void
  onLock: (id: string, locked: boolean) => void
  onMakeBase: (id: string) => void
  onSaveInp: (id: string) => void
  onLink: (id: string) => void
  /** Hide the panel (the header's scenario button brings it back). */
  onClose: () => void
  /** The pin that docks the right panel, as the inspector has it. */
  pin?: ReactNode
  /** A showcase example's story: the About card, a plain line per scenario and Show me. */
  story?: ExampleStory | null
  onShow?: (id: string, show: StoryShow) => void
}) {
  const { set, story } = props
  // With a story, the change lists, notes and how-to text fold away under Details for those who want them.
  const [details, setDetails] = useState(false)
  const [aboutOpen, setAboutOpenState] = useState(() => localStorage.getItem('epanet-about-folded') !== '1')
  const setAboutOpen = (v: boolean) => {
    setAboutOpenState(v)
    localStorage.setItem('epanet-about-folded', v ? '0' : '1')
  }
  const showDetails = !story || details
  const textOf = (s: TreeScenario) => (s.id === set.active ? props.text : s.text)
  const active = set.items.find((s) => s.id === set.active)! as TreeScenario
  const other = set.items.find((s) => s.id === set.compare) ?? null
  const changes = useMemo(() => (props.baseModel ? inputChanges(props.baseModel, props.model) : null), [props.baseModel, props.model])
  const table = useMemo(() => {
    if (!props.out || !props.baseOut || !props.baseModel) return null
    return rows(summarize(props.baseModel, props.baseOut, props.lowLimit), summarize(props.model, props.out, props.lowLimit), props.us, props.out, props.flowUnit, props.lowLimit)
  }, [props.out, props.baseOut, props.baseModel, props.model, props.us, props.flowUnit, props.lowLimit])
  // Each scenario's change from its own parent, in a few words.
  const tree = useMemo(() => {
    const live = { ...set, items: set.items.map((s) => (s.id === set.active ? { ...s, text: props.text } : s)) }
    return treeOrder(live).map(({ s, depth }) => {
      const p = parentOf(live, s)
      return { s, depth, what: shortChange(p ? modelOf(p.text) : null, s.id === set.active ? props.model : modelOf(s.text)), stale: outOfDate(live, s) }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, props.text, props.model])
  const [naming, setNaming] = useState<{ id: string | null; name: string } | null>(null)
  const [more, setMore] = useState(false)
  const [notes, setNotes] = useState<{ id: string; text: string } | null>(null)
  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const status = (s: TreeScenario, stale: boolean) => {
    const r = props.results.get(textOf(s))
    if (stale) return <span className="text-[11px] text-warning">out of date</span>
    if (r === 'running') return <span className="text-[11px] text-muted">running…</span>
    if (r === 'error') return <span className="text-[11px] text-danger">doesn’t run</span>
    return <span className={cn('inline-block h-2 w-2 rounded-full', r ? 'bg-success' : 'bg-border-strong')} title={r ? 'Results are up to date' : 'Not run yet'} />
  }
  const toggle = (id: string) => props.onCheck(props.checked.includes(id) ? props.checked.filter((x) => x !== id) : [...props.checked, id])
  const activeTree = tree.find((t) => t.s.id === set.active)
  const activeChanges = useMemo(() => {
    const p = parentOf(set, active)
    return p ? inputChanges(modelOf(p.id === set.active ? props.text : p.text), props.model, 6) : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, active, props.model, props.text])
  const iconBtn = 'inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-fg-soft hover:bg-fg/[0.05] hover:text-fg'
  return (
    <div className="flex flex-col gap-5 p-4" data-testid="compare-panel">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-[15px] font-semibold">{other ? 'Compare scenarios' : 'Scenarios'}</h2>
          <span className="flex items-center gap-1">
            {set.items.length > 1 && (
              <Button variant="outline" size="sm" onClick={props.onRunAll} disabled={props.runningAll}>
                <Play className="h-3.5 w-3.5" /> {props.runningAll ? 'Running…' : 'Run all'}
              </Button>
            )}
            {props.pin}
            <button type="button" onClick={props.onClose} aria-label="Hide scenarios" title="Hide the panel (the scenario button at the top brings it back)" className="rounded p-1 text-muted hover:bg-fg/5 hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>
        <p className="m-0 mt-1 text-[12.5px] text-muted">
          {other ? (
            <>
              {active.name} against {other.name}. The map shows the change, {active.name} minus {other.name}.
            </>
          ) : story ? (
            'Click a scenario to load it, or Show me to jump to the moment that matters. Tick two or more to compare.'
          ) : (
            'A child keeps every change its parent has, plus its own. Tick two or more to compare. Kept in this browser.'
          )}
        </p>
      </div>

      {story && (
        <section className="rounded-lg border border-border bg-fg/[0.025] p-3" data-testid="about-model">
          <button type="button" className="flex w-full items-center gap-1.5 text-left" onClick={() => setAboutOpen(!aboutOpen)} aria-expanded={aboutOpen}>
            {aboutOpen ? <ChevronDown className="h-3.5 w-3.5 text-muted" /> : <ChevronRight className="h-3.5 w-3.5 text-muted" />}
            <span className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">About this model</span>
            {!aboutOpen && <span className="ml-1 truncate text-[12.5px] text-fg-soft">{story.title}</span>}
          </button>
          {aboutOpen && (
            <div className="mt-1.5 flex flex-col gap-1.5 text-[12.5px] leading-snug">
              <div className="font-medium text-fg">{story.title}</div>
              <p className="m-0 text-fg-soft">{story.about}</p>
              <p className="m-0 text-fg-soft">
                <span className="font-medium text-fg">Real: </span>
                {story.real}
              </p>
              <p className="m-0 text-fg-soft">
                <span className="font-medium text-fg">Guessed: </span>
                {story.guessed}
              </p>
            </div>
          )}
        </section>
      )}

      <section>
        <ul className="m-0 flex list-none flex-col p-0" aria-label="Scenario tree">
          {tree.map(({ s, depth, what, stale }) => (
            <li
              key={s.id}
              className={cn('group flex flex-col rounded-md py-1.5 pr-2 text-[12.5px]', s.id === set.active ? 'bg-accent/10' : 'hover:bg-fg/[0.04]')}
              style={{ paddingLeft: 8 + depth * 16 }}
            >
              <div className="flex items-center gap-2">
              <input type="checkbox" checked={props.checked.includes(s.id)} onChange={() => toggle(s.id)} aria-label={`Compare ${s.name}`} className="h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]" />
              {depth > 0 && <span className="-ml-1 text-muted">└</span>}
              {naming?.id === s.id ? (
                <form
                  className="flex min-w-0 flex-1"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (naming.name.trim()) props.onRename(s.id, naming.name.trim())
                    setNaming(null)
                  }}
                >
                  <input autoFocus value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} onBlur={() => setNaming(null)} className="h-6 flex-1 rounded border border-border-strong bg-elevated px-1.5" aria-label="Scenario name" />
                </form>
              ) : (
                <button type="button" className={cn('min-w-0 flex-1 truncate text-left', s.id === set.active ? 'font-medium text-accent' : 'text-fg')} onClick={() => props.onActive(s.id)} title={s.notes || s.name}>
                  {s.name}
                  {s.locked && <Lock className="ml-1 inline h-3 w-3 text-muted" aria-label="locked" />}
                  {!story?.lines[s.name] && <span className="ml-1.5 text-[11px] font-normal text-muted">{what}</span>}
                </button>
              )}
              <span className="flex shrink-0 gap-0.5 opacity-0 group-hover:opacity-100">
                <button type="button" title="Rename" aria-label={`Rename ${s.name}`} className="rounded p-0.5 text-muted hover:text-fg" onClick={() => setNaming({ id: s.id, name: s.name })}>
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {s.id !== set.active && (
                  <button type="button" title={`Difference map: ${active.name} minus this`} aria-label={`Compare with ${s.name}`} className="rounded p-0.5 text-muted hover:text-fg" onClick={() => props.onCompare(s.id)}>
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  </button>
                )}
                {s.id !== set.items[0].id && (
                  <button type="button" title="Delete (and its children)" aria-label={`Delete ${s.name}`} className="rounded p-0.5 text-muted hover:text-danger" onClick={() => props.onDelete(s.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
              {stale ? (
                <button type="button" className="shrink-0 text-[11px] text-warning underline-offset-2 hover:underline" onClick={() => props.onUpdate(s.id)} title="Take the parent’s latest changes, keeping this scenario’s own">
                  out of date
                </button>
              ) : (
                <span className="shrink-0">{status(s, false)}</span>
              )}
              </div>
              {story?.lines[s.name] && (
                <div className="ml-[22px] mt-0.5 flex items-start gap-2">
                  <p className="m-0 flex-1 text-[12px] leading-snug text-fg-soft">{story.lines[s.name].look}</p>
                  {props.onShow && (
                    <button
                      type="button"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[11.5px] font-medium text-accent hover:bg-accent/10"
                      onClick={() => props.onShow!(s.id, story.lines[s.name].show)}
                      aria-label={`Show me ${s.name}`}
                      title={story.lines[s.name].show.vsBase && s.id !== set.items[0].id ? `Load it and colour the map by the change from ${set.items[0].name}` : 'Load it and go to the moment that matters'}
                    >
                      <Eye className="h-3.5 w-3.5" /> Show me
                    </button>
                  )}
                </div>
              )}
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
          <div className="mt-2 flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => setNaming({ id: null, name: '' })}>
              <Plus className="h-4 w-4" /> {set.items.length > 1 ? `Child of ${active.name}` : 'New scenario'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => {
                setMore((x) => !x)
                setDetails(true)
              }} aria-label="More for this scenario" aria-expanded={more}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </div>
        )}
        {story && (
          <button type="button" className="mt-3 flex items-center gap-1 text-[12px] text-fg-soft hover:text-fg" onClick={() => setDetails(!details)} aria-expanded={details} title={`What ${active.name} changes, its notes, and how scenarios work`}>
            {details ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />} Details: changes and notes
          </button>
        )}
        {showDetails && <p className="m-0 mt-2 text-[11.5px] text-muted">A new scenario starts as a copy of {active.name} and is its child. When a parent changes, its children show “out of date”; click it to bring them up to date.</p>}
      </section>

      {showDetails && <section>
        <h3 className={h3}>{active.name} changes</h3>
        {!activeChanges ? (
          <p className="m-0 text-[12.5px] text-fg-soft">The base: other scenarios are measured from it.</p>
        ) : activeChanges.count === 0 ? (
          <p className="m-0 text-[12.5px] text-fg-soft">Nothing yet. Edit it to make a change.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12.5px]">
            {activeChanges.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        )}
        {notes?.id === active.id ? (
          <textarea
            autoFocus
            value={notes.text}
            onChange={(e) => setNotes({ id: active.id, text: e.target.value })}
            onBlur={() => {
              props.onNotes(active.id, notes.text.trim())
              setNotes(null)
            }}
            rows={3}
            placeholder="Why this scenario, where the numbers come from…"
            className="mt-2 w-full rounded-md border border-border-strong bg-elevated p-2 text-[12.5px]"
            aria-label="Notes"
          />
        ) : (
          <button type="button" className="mt-1.5 block w-full text-left text-[12.5px] text-fg-soft hover:text-fg" onClick={() => setNotes({ id: active.id, text: active.notes ?? '' })}>
            {active.notes ? (
              <>
                <span className="text-muted">Notes: </span>
                {active.notes}
              </>
            ) : (
              <span className="text-accent">+ Add notes</span>
            )}
          </button>
        )}
        <div className="mt-2 flex flex-wrap gap-1">
          <button type="button" className={iconBtn} onClick={() => props.onSaveInp(active.id)}>
            <Download className="h-3.5 w-3.5" /> .inp
          </button>
          <button type="button" className={iconBtn} onClick={() => props.onLink(active.id)}>
            <Link2 className="h-3.5 w-3.5" /> Link
          </button>
          <button type="button" className={iconBtn} onClick={() => props.onLock(active.id, !active.locked)} aria-pressed={Boolean(active.locked)}>
            {active.locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />} {active.locked ? 'Unlock' : 'Lock'}
          </button>
          {active.id !== set.items[0].id && (
            <button type="button" className={iconBtn} onClick={() => props.onMakeBase(active.id)}>
              <Upload className="h-3.5 w-3.5" /> Make base
            </button>
          )}
          {activeTree?.stale && (
            <button type="button" className={iconBtn} onClick={() => props.onUpdate(active.id)}>
              <RefreshCw className="h-3.5 w-3.5" /> Update from parent
            </button>
          )}
        </div>
        {more && <p className="m-0 mt-2 text-[11.5px] text-muted">Locked scenarios can’t be edited. Make base puts this one at the top; the old base becomes its child.</p>}
      </section>}

      {other && changes && (
        <section>
          <h3 className={h3}>What changed in the inputs, from {other.name}</h3>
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
    </div>
  )
}

/** The compare table over the map: one column per ticked scenario. */
export function CompareManyCard(props: {
  set: ScenarioSet
  text: string
  checked: string[]
  results: Map<string, ScenarioResult>
  us: boolean
  flowUnit: string
  pressureUnit: string
  low: number
  high: number
  onDifference: (a: string, b: string) => void
  onClose: () => void
}) {
  const live = { ...props.set, items: props.set.items.map((s) => (s.id === props.set.active ? { ...s, text: props.text } : s)) }
  const cols = treeOrder(live)
    .map((t) => t.s)
    .filter((s) => props.checked.includes(s.id))
  const nums = cols.map((s) => {
    const r = props.results.get(s.text)
    return r && r !== 'running' && r !== 'error' ? r : null
  })
  const rowsOut = compareRows(nums, { p: props.pressureUnit, v: props.us ? 'ft/s' : 'm/s', l: props.us ? 'ft' : 'm', q: props.flowUnit }, props.low, props.high)
  const waiting = cols.filter((_s, i) => !nums[i]).map((s) => (props.results.get(s.text) === 'error' ? `${s.name} doesn’t run` : props.results.get(s.text) === 'running' ? `${s.name} running` : `${s.name} not run`))
  const show = (v: number | string | null, digits?: number) => (v == null ? '…' : typeof v === 'number' ? (digits === 0 ? String(v) : fmt(v)) : v)
  return (
    <div className="pointer-events-auto max-h-[46%] overflow-auto rounded-xl border border-border bg-elevated shadow-lg" data-testid="compare-many">
      <div className="sticky top-0 flex items-center gap-3 border-b border-border bg-elevated px-3 py-2">
        <span className="text-[13px] font-medium">Compare {cols.length} scenarios</span>
        {cols.length >= 2 && (
          <Button variant="ghost" size="sm" onClick={() => props.onDifference(cols[0].id, cols[1].id)} title={`Map shows ${cols[1].name} minus ${cols[0].name}`}>
            <ArrowLeftRight className="h-3.5 w-3.5" /> Difference map
          </Button>
        )}
        <span className="ml-auto text-[11.5px] text-muted">{waiting.length ? `${waiting.join(', ')}: use Run all` : `Colours compare with ${cols[0]?.name}`}</span>
        <button type="button" onClick={props.onClose} aria-label="Close compare table" className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr>
            <th className="px-3 py-1.5 text-left font-medium text-fg-soft" />
            {cols.map((s) => (
              <th key={s.id} className="whitespace-nowrap px-3 py-1.5 text-right font-medium">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rowsOut.map((r) => (
            <tr key={r.label} className="border-t border-border">
              <td className="px-3 py-1.5 text-fg-soft">{r.label}</td>
              {r.values.map((v, i) => {
                const first = r.values[0]
                const diff = i > 0 && r.better && typeof v === 'number' && typeof first === 'number' && show(v, r.digits) !== show(first, r.digits) ? (v > first) === (r.better === 'up') : null
                return (
                  <td key={i} className={cn('whitespace-nowrap px-3 py-1.5 text-right tabular-nums', diff === true && 'font-medium text-success', diff === false && 'font-medium text-danger')}>
                    {show(v, r.digits)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
