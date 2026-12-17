/**
 * The EPANET viewer's Table tab: one table per element type, inputs you can type
 * or paste into (white), results (grey) at the slider time or over the whole run,
 * expressions to select, filter and set columns, and a min, mean, max footer.
 * Edits go through edit.ts like the inspector's, so undo works.
 */
import { useEffect, useMemo, useState } from 'react'
import { Calculator, Columns3, Download, Filter, Redo2, Undo2, X } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel, LinkKind, NodeKind } from './inp'
import { clock, STATUS_TEXT, type EpanetOut, type LinkVar, type NodeVar } from './out'
import { fmt } from './colors'
import { download, toCsv } from './analysis'
import { KIND_PLURAL, qualityLabel, VAR_LABEL } from './labels'
import { setAttr, TEXT_ATTRS, type EditResult } from './edit'
import { ExprError, isTrue, parseExpr, asNumber, type Value } from './expr'
import { columnSummary, valuesFor, type StatMode } from './stats'
import type { Selection } from './EpanetMap'

type Kind = NodeKind | LinkKind
const KINDS: Kind[] = ['junction', 'tank', 'reservoir', 'pipe', 'pump', 'valve']
const isNode = (k: Kind): k is NodeKind => k === 'junction' || k === 'tank' || k === 'reservoir'

const INPUTS: Record<Kind, string[]> = {
  junction: ['Elevation', 'Base demand', 'Demand pattern'],
  reservoir: ['Total head', 'Head pattern'],
  tank: ['Elevation', 'Initial level', 'Minimum level', 'Maximum level', 'Diameter', 'Minimum volume', 'Volume curve', 'Overflow'],
  pipe: ['Length', 'Diameter', 'Roughness', 'Minor loss', 'Initial status'],
  pump: ['Head', 'Power', 'Speed', 'Pattern'],
  valve: ['Diameter', 'Type', 'Setting', 'Minor loss'],
}
const RESULTS: Record<Kind, (NodeVar | LinkVar)[]> = {
  junction: ['demand', 'head', 'pressure', 'quality'],
  tank: ['demand', 'head', 'pressure', 'quality'],
  reservoir: ['demand', 'head', 'quality'],
  pipe: ['flow', 'velocity', 'headloss', 'status', 'quality'],
  pump: ['flow', 'status', 'setting'],
  valve: ['flow', 'velocity', 'status', 'setting'],
}
const MODE_WORD: Record<Exclude<StatMode, 'now'>, string> = { min: 'Lowest', max: 'Highest', mean: 'Average' }
export const MAX_ROWS = 3000

/** Units of the input attributes. */
export function inputUnit(kind: Kind, key: string, us: boolean, flow: string): string {
  if (kind === 'tank' && key === 'Diameter') return us ? 'ft' : 'm'
  if (/Elevation|head|level|Length/i.test(key) && !/pattern/i.test(key) && !(kind === 'pump' && key === 'Head')) return us ? 'ft' : 'm'
  if (key === 'Diameter') return us ? 'in' : 'mm'
  if (key === 'Minimum volume') return us ? 'ft³' : 'm³'
  if (key === 'Base demand') return flow
  return ''
}

type Col = { key: string; label: string; unit: string; role: 'id' | 'info' | 'input' | 'result'; attr?: string; text?: boolean }
type Row = { id: string; vals: Value[] }

const hiddenKey = (k: Kind) => `epanet-table-hidden:${k}`
function loadHidden(k: Kind): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(hiddenKey(k)) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

export function TableView(props: {
  model: EpModel
  text: string
  out: EpanetOut | null
  period: number
  flowFactor: number
  flowUnit: string
  name: string
  onPick: (s: NonNullable<Selection>) => void
  /** Apply an edit of the model text (undoable). Returns false when nothing changed. */
  onEdit: (r: EditResult) => boolean
  /** Rows ticked, shared with the map when given. */
  selected?: Set<string>
  onSelect?: (kind: 'node' | 'link', ids: string[]) => void
  /** Undo and redo of model edits (when the edit bar isn't open). */
  undo?: { canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void }
  /** Open this element type's tab (seq changes to open it again). */
  showKind?: { kind: string; seq: number } | null
}) {
  const { model, out, period, flowFactor, flowUnit } = props
  const us = flowUnit === 'cfs'
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const n of model.nodes.values()) c[n.kind] = (c[n.kind] ?? 0) + 1
    for (const l of model.links.values()) c[l.kind] = (c[l.kind] ?? 0) + 1
    return c
  }, [model])
  const [kind, setKind] = useState<Kind>((props.showKind?.kind as Kind) ?? 'junction')
  useEffect(() => {
    if (props.showKind) setKind(props.showKind.kind as Kind)
  }, [props.showKind])
  const [mode, setMode] = useState<StatMode>('now')
  const [idFilter, setIdFilter] = useState('')
  const [expr, setExpr] = useState('')
  const [keep, setKeep] = useState<string | null>(null)
  const [setCol, setSetCol] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [sort, setSort] = useState<{ col: number; desc: boolean } | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(() => loadHidden('junction'))
  const [showCols, setShowCols] = useState(false)
  const [localSel, setLocalSel] = useState<Set<string>>(new Set())
  const [cell, setCell] = useState<{ id: string; key: string } | null>(null)
  const [draft, setDraft] = useState('')
  const sel = props.selected ?? localSel
  const elKind: 'node' | 'link' = isNode(kind) ? 'node' : 'link'
  const selKey = (id: string) => `${elKind}:${id}`

  useEffect(() => {
    setHidden(loadHidden(kind))
    setSort(null)
    setKeep(null)
    setCell(null)
    setMsg(null)
  }, [kind])
  const undo = props.undo
  useEffect(() => {
    if (!undo) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, select, [contenteditable=true]')) return
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
        e.preventDefault()
        if (k === 'y' || e.shiftKey) undo.onRedo()
        else undo.onUndo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo])
  useEffect(() => {
    if (!msg) return
    const t = window.setTimeout(() => setMsg(null), msg.bad ? 6000 : 3500)
    return () => window.clearTimeout(t)
  }, [msg])

  const hasQ = Boolean(out && out.qualityKind !== 'none')
  const cols: Col[] = useMemo(() => {
    const c: Col[] = [{ key: 'ID', label: 'ID', unit: '', role: 'id' }]
    if (!isNode(kind)) c.push({ key: 'From', label: 'From', unit: '', role: 'info' }, { key: 'To', label: 'To', unit: '', role: 'info' })
    for (const a of INPUTS[kind]) {
      const label = kind === 'pump' && a === 'Head' ? 'Head curve' : a
      c.push({ key: `in:${a}`, label, unit: inputUnit(kind, a, us, flowUnit), role: 'input', attr: a, text: TEXT_ATTRS.has(a) })
    }
    if (out) {
      for (const v of RESULTS[kind]) {
        if (v === 'quality' && !hasQ) continue
        if (v === 'status' && mode !== 'now') continue
        const base = v === 'quality' ? qualityLabel(out) : (VAR_LABEL[v] ?? v)
        const label = mode === 'now' ? base : `${MODE_WORD[mode]} ${base.charAt(0).toLowerCase()}${base.slice(1)}${v === 'flow' ? ', either way' : ''}`
        c.push({ key: `r:${v}`, label, unit: v === 'status' || v === 'setting' ? '' : out.unit(elKind, v), role: 'result' })
      }
      if (kind === 'tank') c.push({ key: 'r:level', label: mode === 'now' ? 'Level' : `${MODE_WORD[mode]} level`, unit: us ? 'ft' : 'm', role: 'result' })
      if ((kind === 'junction' || kind === 'tank') && mode !== 'now') c.push({ key: 'r:swing', label: 'Pressure swing', unit: out.pressureUnit, role: 'result' })
    }
    return c
  }, [kind, out, mode, us, flowUnit, hasQ, elKind])

  const rows: Row[] = useMemo(() => {
    const ids: string[] = []
    if (isNode(kind)) for (const n of model.nodes.values()) n.kind === kind && ids.push(n.id)
    else for (const l of model.links.values()) l.kind === kind && ids.push(l.id)
    const idx = new Map((out ? (elKind === 'node' ? out.nodeIds : out.linkIds) : []).map((id, i) => [id, i]))
    const res = new Map<string, Float32Array>()
    if (out) {
      for (const v of RESULTS[kind]) {
        if (v === 'quality' && !hasQ) continue
        res.set(v, valuesFor(out, elKind, v, v === 'status' ? 'now' : mode, period))
      }
      if (kind === 'junction' || kind === 'tank') {
        res.set('_pmin', valuesFor(out, 'node', 'pressure', 'min', period))
        res.set('_pmax', valuesFor(out, 'node', 'pressure', 'max', period))
      }
    }
    return ids.map((id) => {
      const el = isNode(kind) ? model.nodes.get(id)! : model.links.get(id)!
      const i = idx.get(id)
      const vals = cols.map((c): Value => {
        if (c.role === 'id') return id
        if (c.key === 'From') return 'from' in el ? el.from : null
        if (c.key === 'To') return 'to' in el ? el.to : null
        if (c.role === 'input') {
          const v = el.attrs[c.attr!]
          if (v == null || v === '') return c.text ? '' : null
          if (typeof v === 'number') return c.attr === 'Base demand' ? v * flowFactor : v
          return v
        }
        if (i == null) return null
        if (c.key === 'r:level') {
          const h = res.get('head')?.[i]
          const e = el.attrs.Elevation
          return h != null && typeof e === 'number' ? h - e : null
        }
        if (c.key === 'r:swing') return res.get('_pmax')![i] - res.get('_pmin')![i]
        const v = c.key.slice(2)
        const x = res.get(v)?.[i]
        if (x == null || !Number.isFinite(x)) return null
        if (v === 'headloss' && kind !== 'pipe') return null
        return x
      })
      return { id, vals }
    })
  }, [kind, model, out, period, mode, cols, flowFactor, hasQ, elKind])

  const visibleCols = cols.map((c, i) => ({ c, i })).filter(({ c }) => c.role === 'id' || !hidden.has(c.key))
  const colNames = cols.map((c) => c.label)

  const keepFn = useMemo(() => {
    if (!keep) return null
    try {
      return parseExpr(keep, colNames)
    } catch {
      return null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keep, colNames.join('|')])

  const shown = useMemo(() => {
    const q = idFilter.trim().toLowerCase()
    let r = q ? rows.filter((x) => x.id.toLowerCase().includes(q)) : rows.slice()
    if (keepFn) r = r.filter((x) => isTrue(keepFn((c) => x.vals[c])))
    if (sort) {
      const c = sort.col
      r.sort((a, b) => {
        const x = a.vals[c]
        const y = b.vals[c]
        if (x == null && y == null) return 0
        if (x == null) return 1
        if (y == null) return -1
        const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
        return sort.desc ? -d : d
      })
    }
    return r
  }, [rows, idFilter, keepFn, sort])

  const setSelection = (ids: string[]) => {
    if (props.onSelect) props.onSelect(elKind, ids)
    else setLocalSel(new Set(ids.map(selKey)))
  }
  const selectedHere = shown.filter((r) => sel.has(selKey(r.id)))
  const allTicked = shown.length > 0 && selectedHere.length === shown.length

  /** Write values into input cells: [row id, column key, typed text][]. One undo step. */
  const writeCells = (cells: [string, string, string][]): number => {
    let text = props.text
    let n = 0
    for (const [id, key, raw] of cells) {
      const c = cols.find((x) => x.key === key)
      if (!c || c.role !== 'input') continue
      let v: number | string
      if (c.text) v = raw.trim()
      else {
        const s = raw.trim().replace(/,/g, '')
        if (s === '' && kind === 'pump') v = ''
        else {
          const x = Number(s)
          if (!Number.isFinite(x)) continue
          v = c.attr === 'Base demand' ? x / flowFactor : x
        }
      }
      const r = setAttr(text, model, { kind: elKind, id }, c.attr!, v)
      if ('error' in r) {
        setMsg({ text: r.error, bad: true })
        continue
      }
      text = r.text
      n++
    }
    if (n) props.onEdit({ text })
    return n
  }

  const startEdit = (id: string, c: Col, v: Value) => {
    setCell({ id, key: c.key })
    setDraft(v == null ? '' : typeof v === 'number' ? String(Number(v.toPrecision(7))) : String(v))
  }
  const moveEdit = (dRow: number, dCol: number) => {
    if (!cell) return
    const inputs = visibleCols.filter(({ c }) => c.role === 'input')
    const ci = inputs.findIndex(({ c }) => c.key === cell.key)
    const ri = shown.findIndex((r) => r.id === cell.id)
    const nc = inputs[ci + dCol]
    const nr = shown[ri + dRow]
    if (!nc || !nr) return setCell(null)
    startEdit(nr.id, nc.c, nr.vals[nc.i])
  }
  const commitCell = () => {
    if (!cell) return
    const row = rows.find((r) => r.id === cell.id)
    const ci = cols.findIndex((c) => c.key === cell.key)
    const old = row?.vals[ci]
    const oldText = old == null ? '' : typeof old === 'number' ? String(Number(old.toPrecision(7))) : String(old)
    if (draft.trim() !== oldText) writeCells([[cell.id, cell.key, draft]])
  }
  const onPaste = (e: React.ClipboardEvent) => {
    if (!cell) return
    const t = e.clipboardData.getData('text/plain')
    if (!/[\t\n]/.test(t.trim())) return // one value: let the input take it
    e.preventDefault()
    const grid = t
      .replace(/\r/g, '')
      .replace(/\n$/, '')
      .split('\n')
      .map((l) => l.split('\t'))
    const inputs = visibleCols.filter(({ c }) => c.role === 'input')
    const ci = inputs.findIndex(({ c }) => c.key === cell.key)
    const ri = shown.findIndex((r) => r.id === cell.id)
    const cells: [string, string, string][] = []
    grid.forEach((line, dr) =>
      line.forEach((v, dc) => {
        const r = shown[ri + dr]
        const c = inputs[ci + dc]
        if (r && c) cells.push([r.id, c.c.key, v])
      }),
    )
    const n = writeCells(cells)
    setCell(null)
    setMsg({ text: n ? `Pasted ${n} cell${n === 1 ? '' : 's'}. Undo takes them all back.` : 'Nothing could be pasted there.', bad: !n })
  }

  const run = (what: 'select' | 'keep') => {
    if (!expr.trim()) return setMsg({ text: 'Type an expression first, such as Pressure < 35.', bad: true })
    try {
      const f = parseExpr(expr, colNames)
      if (what === 'keep') {
        setKeep(expr)
        return
      }
      const base = idFilter.trim() || keepFn ? shown : rows
      const hits = base.filter((r) => isTrue(f((c) => r.vals[c]))).map((r) => r.id)
      setSelection(hits)
      setMsg({ text: `${hits.length.toLocaleString()} ${hits.length === 1 ? 'row' : 'rows'} selected.` })
    } catch (e) {
      setMsg({ text: e instanceof ExprError ? e.message : String(e), bad: true })
    }
  }
  const applySet = () => {
    const c = cols.find((x) => x.key === setCol)
    if (!c) return
    try {
      const f = parseExpr(expr, colNames)
      const target = selectedHere.length ? selectedHere : shown
      const cells: [string, string, string][] = []
      for (const r of target) {
        const v = f((k) => r.vals[k])
        if (v == null || typeof v === 'boolean') continue
        cells.push([r.id, c.key, typeof v === 'number' ? String(v) : v])
      }
      const n = writeCells(cells)
      setMsg({ text: `Set ${c.label} on ${n.toLocaleString()} ${kindWord(kind, n)}. Undo takes it back.`, bad: !n })
      if (n) {
        setSetCol(null)
        setExpr('')
      }
    } catch (e) {
      setMsg({ text: e instanceof ExprError ? e.message : String(e), bad: true })
    }
  }

  const csv = () => {
    const head = visibleCols.map(({ c }) => (c.unit ? `${c.label} (${c.unit})` : c.label))
    const st = cols.findIndex((c) => c.key === 'r:status')
    const body = shown.map((r) =>
      visibleCols.map(({ i }) => (i === st && typeof r.vals[i] === 'number' ? (STATUS_TEXT[Math.round(r.vals[i] as number)] ?? r.vals[i]) : (r.vals[i] as string | number | null))),
    )
    const when = out ? (mode === 'now' ? `-${clock(out.time(period)).replace(':', 'h')}` : `-${mode}`) : ''
    download(`${props.name.replace(/\.inp$/i, '')}-${KIND_PLURAL[kind].toLowerCase()}${when}.csv`, toCsv([head, ...body]))
  }

  const toggleHidden = (key: string) => {
    const h = new Set(hidden)
    if (h.has(key)) h.delete(key)
    else h.add(key)
    setHidden(h)
    try {
      localStorage.setItem(hiddenKey(kind), JSON.stringify([...h]))
    } catch {
      /* private mode */
    }
  }

  const summaries = useMemo(
    () => visibleCols.map(({ c, i }) => (c.role === 'id' || c.role === 'info' || c.text || c.key === 'r:status' ? null : columnSummary(shown.map((r) => asNumber(r.vals[i]))))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, cols, hidden],
  )
  const statusIdx = cols.findIndex((c) => c.key === 'r:status')
  const inputCols = cols.filter((c) => c.role === 'input' && !hidden.has(c.key))

  return (
    <div className="absolute inset-0 flex flex-col bg-surface" data-testid="epanet-table">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="inline-flex rounded-md border border-border-strong p-0.5" role="tablist" aria-label="Element type">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              disabled={!counts[k]}
              onClick={() => setKind(k)}
              className={cn('h-7 rounded px-2.5 text-[12.5px] disabled:opacity-40', kind === k ? 'bg-accent-fill text-white' : 'text-fg-soft hover:text-fg')}
            >
              {KIND_PLURAL[k]} <span className={cn('tabular-nums', kind === k ? 'opacity-80' : 'text-muted')}>{(counts[k] ?? 0).toLocaleString()}</span>
            </button>
          ))}
        </span>
        <span className="ml-auto inline-flex rounded-md border border-border-strong p-0.5" role="radiogroup" aria-label="Results shown">
          {(['now', 'min', 'max', 'mean'] as StatMode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              disabled={!out}
              onClick={() => setMode(m)}
              title={m === 'now' ? 'Results at the time on the slider' : `${MODE_WORD[m]} value over the whole run`}
              className={cn('h-7 rounded px-2.5 text-[12.5px] disabled:opacity-40', mode === m ? 'bg-accent-fill text-white' : 'text-fg-soft hover:text-fg')}
            >
              {m === 'now' ? (out ? `At ${clock(out.time(period))} h` : 'Now') : MODE_WORD[m]}
            </button>
          ))}
        </span>
        <span className="relative">
          <Button variant="ghost" size="sm" onClick={() => setShowCols((s) => !s)} aria-expanded={showCols} aria-label="Columns" title="Show or hide columns">
            <Columns3 className="h-3.5 w-3.5" />
          </Button>
          {showCols && (
            <div className="absolute right-0 top-8 z-20 w-56 rounded-lg border border-border bg-elevated p-1.5 shadow-lg" onMouseLeave={() => setShowCols(false)}>
              {cols
                .filter((c) => c.role !== 'id')
                .map((c) => (
                  <label key={c.key} className="flex h-7 items-center gap-2 rounded px-2 text-[12.5px] hover:bg-fg/[0.05]">
                    <input type="checkbox" checked={!hidden.has(c.key)} onChange={() => toggleHidden(c.key)} />
                    {c.label}
                    {c.unit && <span className="text-muted">{c.unit}</span>}
                  </label>
                ))}
            </div>
          )}
        </span>
        {undo && (
          <span className="inline-flex">
            <Button variant="ghost" size="sm" disabled={!undo.canUndo} onClick={undo.onUndo} title="Undo (Ctrl Z)" aria-label="Undo">
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="sm" disabled={!undo.canRedo} onClick={undo.onRedo} title="Redo (Ctrl Shift Z)" aria-label="Redo">
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
          </span>
        )}
        <Button variant="ghost" size="sm" onClick={csv} title="Download the rows and columns shown as a CSV file">
          <Download className="h-3.5 w-3.5" /> CSV
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <input
          value={idFilter}
          onChange={(e) => setIdFilter(e.target.value)}
          placeholder="Filter by ID"
          aria-label="Filter by ID"
          className="h-7 w-32 rounded-md border border-border-strong bg-elevated px-2 text-[12.5px]"
        />
        {setCol != null && (
          <select value={setCol} onChange={(e) => setSetCol(e.target.value)} aria-label="Column to set" className="h-7 rounded-md border border-border-strong bg-elevated px-1.5 text-[12.5px]">
            {inputCols.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        )}
        {setCol != null && <span className="text-[12.5px] text-muted">=</span>}
        <span className="flex h-7 min-w-[260px] flex-1 items-center gap-1.5 rounded-md border border-border-strong bg-elevated px-2">
          <Filter className="h-3.5 w-3.5 shrink-0 text-muted" />
          <input
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (setCol != null ? applySet() : run('select'))}
            placeholder={setCol != null ? 'Value or expression, e.g. Diameter * 1.5' : 'Expression, e.g. Pressure < 35 and Elevation > 400'}
            aria-label={setCol != null ? 'Value or expression' : 'Select by expression'}
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent font-mono text-[12px] outline-none"
          />
        </span>
        {setCol != null ? (
          <>
            <Button size="sm" onClick={applySet}>
              Set on {(selectedHere.length || shown.length).toLocaleString()} {selectedHere.length ? 'selected' : 'shown'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSetCol(null)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={() => run('select')}>
              Select where
            </Button>
            <Button variant="ghost" size="sm" onClick={() => run('keep')}>
              Keep only where
            </Button>
            <Button variant="ghost" size="sm" disabled={!inputCols.length} onClick={() => setSetCol(inputCols[0]?.key ?? null)} title="Set an input column from a value or an expression">
              <Calculator className="h-3.5 w-3.5" /> Set a column…
            </Button>
          </>
        )}
        {keep && (
          <span className="inline-flex h-7 items-center gap-1 rounded-full border border-accent/40 bg-accent/10 pl-2.5 pr-1 text-[12px] text-accent">
            Only {keep}
            <button type="button" onClick={() => setKeep(null)} className="rounded-full p-0.5 hover:bg-accent/15" aria-label="Show all rows">
              <X className="h-3 w-3" />
            </button>
          </span>
        )}
        <span className={cn('ml-auto text-[12px]', msg?.bad ? 'text-danger' : 'text-muted')} role="status">
          {msg ? msg.text : `${selectedHere.length ? `${selectedHere.length.toLocaleString()} selected · ` : ''}${shown.length.toLocaleString()} of ${rows.length.toLocaleString()} rows`}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto" onPaste={onPaste}>
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-elevated">
            <tr>
              {visibleCols.map(({ c, i }) => (
                <th
                  key={c.key}
                  onClick={() => setSort((s) => (s && s.col === i ? (s.desc ? null : { col: i, desc: true }) : { col: i, desc: false }))}
                  className={cn(
                    'cursor-pointer select-none whitespace-nowrap border-b border-border px-3 py-1.5 font-medium text-fg-soft hover:text-fg',
                    c.role === 'id' || c.role === 'info' || c.text ? 'text-left' : 'text-right',
                    c.role === 'result' && 'bg-fg/[0.03]',
                  )}
                >
                  {c.role === 'id' && (
                    <input
                      type="checkbox"
                      className="mr-2 align-[-2px]"
                      checked={allTicked}
                      aria-label="Select all rows shown"
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => setSelection(allTicked ? [] : shown.map((r) => r.id))}
                    />
                  )}
                  {c.label}
                  {c.unit && <span className="ml-1 font-normal text-muted">{c.unit}</span>}
                  {sort?.col === i && <span className="ml-1">{sort.desc ? '▼' : '▲'}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, MAX_ROWS).map((r) => {
              const ticked = sel.has(selKey(r.id))
              return (
                <tr key={r.id} className={cn('border-b border-border', ticked ? 'bg-accent/[0.07]' : 'hover:bg-fg/[0.03]')}>
                  {visibleCols.map(({ c, i }) => {
                    const v = r.vals[i]
                    const editing = cell?.id === r.id && cell.key === c.key
                    if (c.role === 'id')
                      return (
                        <td key={c.key} className="whitespace-nowrap px-3 py-1">
                          <input
                            type="checkbox"
                            className="mr-2 align-[-2px]"
                            checked={ticked}
                            aria-label={`Select ${r.id}`}
                            onChange={() => {
                              const ids = new Set(selectedHere.map((x) => x.id))
                              if (ticked) ids.delete(r.id)
                              else ids.add(r.id)
                              setSelection([...ids])
                            }}
                          />
                          <button type="button" className="hover:text-accent hover:underline" onClick={() => props.onPick({ kind: elKind, id: r.id })} title="Show on the map">
                            {r.id}
                          </button>
                        </td>
                      )
                    if (c.role === 'input')
                      return (
                        <td
                          key={c.key}
                          onClick={() => !editing && startEdit(r.id, c, v)}
                          className={cn('cursor-text whitespace-nowrap px-3 py-1', c.text ? 'text-left' : 'text-right tabular-nums', !ticked && 'bg-elevated', editing && 'p-0')}
                        >
                          {editing ? (
                            <input
                              autoFocus
                              value={draft}
                              onChange={(e) => setDraft(e.target.value)}
                              onBlur={() => {
                                commitCell()
                                setCell(null)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') setCell(null)
                                else if (e.key === 'Enter' || e.key === 'Tab') {
                                  e.preventDefault()
                                  commitCell()
                                  moveEdit(e.key === 'Enter' ? (e.shiftKey ? -1 : 1) : 0, e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0)
                                }
                              }}
                              aria-label={`${c.label} of ${r.id}`}
                              className={cn(
                                'h-[26px] w-full min-w-[70px] rounded-sm border-0 bg-elevated px-3 text-[12.5px] outline outline-2 -outline-offset-2 outline-accent',
                                !c.text && 'text-right tabular-nums',
                              )}
                            />
                          ) : typeof v === 'number' ? (
                            fmt(v)
                          ) : (
                            v || <span className="text-muted">—</span>
                          )}
                        </td>
                      )
                    return (
                      <td
                        key={c.key}
                        onClick={() => props.onPick({ kind: elKind, id: r.id })}
                        className={cn(
                          'cursor-pointer whitespace-nowrap px-3 py-1 text-fg-soft',
                          c.role === 'info' ? 'text-left' : 'text-right tabular-nums',
                          c.role === 'result' && !ticked && 'bg-fg/[0.03]',
                        )}
                      >
                        {i === statusIdx && typeof v === 'number' ? (STATUS_TEXT[Math.round(v)] ?? fmt(v)) : typeof v === 'number' ? fmt(v) : (v ?? '—')}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
          {shown.length > 1 && (
            <tfoot className="sticky bottom-0 bg-elevated">
              <tr className="border-t border-border-strong">
                {visibleCols.map(({ c }, k) => {
                  const s = summaries[k]
                  return (
                    <td key={c.key} className={cn('whitespace-nowrap px-3 py-1.5 text-[11.5px]', c.role === 'id' ? 'text-muted' : 'text-right tabular-nums text-fg-soft')}>
                      {c.role === 'id' ? 'min · mean · max' : s ? `${fmt(s.min)} · ${fmt(s.mean)} · ${fmt(s.max)}` : ''}
                    </td>
                  )
                })}
              </tr>
            </tfoot>
          )}
        </table>
        {shown.length > MAX_ROWS && (
          <p className="m-0 p-3 text-[12px] text-muted">
            Showing the first {MAX_ROWS.toLocaleString()} rows. Filter or sort to find others; the footer and CSV use all {shown.length.toLocaleString()}.
          </p>
        )}
        {!out && <p className="m-0 p-3 text-[12px] text-muted">Results appear here once the model has run.</p>}
        <p className="m-0 px-3 pb-3 pt-1 text-[11.5px] text-muted">
          White cells are inputs: click to type, Enter for the next row, or paste a block from a spreadsheet. Grey cells are results. Expressions use the column names: Pressure &lt; 35, Type = PRV,
          Diameter * 1.5.
        </p>
      </div>
    </div>
  )
}

function kindWord(k: Kind, n: number): string {
  const w = KIND_PLURAL[k].toLowerCase()
  return n === 1 ? w.replace(/s$/, '') : w
}
