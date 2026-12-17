/**
 * Editing many elements at once: the panel for a selection (one field, many
 * elements), the second edit bar (area, bends, reverse, copy, join, defaults), and
 * the defaults for new elements.
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, Copy, Lasso, Merge, Mountain, Ruler, Settings2, Spline, Trash2, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { Dialog, DialogContent } from '../components/ui'
import type { EpModel, LinkKind, NodeKind } from './inp'
import { editableAttrs, TEXT_ATTRS } from './edit'
import { kindOfKey, spreadOf, type NewDefaults } from './bulkEdit'
import { KIND_PLURAL } from './labels'
import { fmt } from './colors'

type Kind = NodeKind | LinkKind
const ORDER: Kind[] = ['pipe', 'junction', 'tank', 'reservoir', 'pump', 'valve']

/** A typed value for many: a number, text, or a change to each one's own value ("+10", "*1.1", "-5%"). */
export type ManyValue = number | string | ((old: number | string | undefined) => number | string)
export function parseManyValue(raw: string, isText: boolean): ManyValue | null {
  const s = raw.trim()
  if (!s) return null
  if (isText) return s
  // +10, -5, *1.1, /2, +10%, -10% change each one's own value; =-5 sets a negative value.
  const rel = /^([+\-*/])\s*(\d*\.?\d+)\s*(%?)$/.exec(s)
  if (rel) {
    const [, op, n, pct] = rel
    const k = Number(n)
    return (old) => {
      const o = Number(old) || 0
      const v = op === '+' ? o + (pct ? (o * k) / 100 : k) : op === '-' ? o - (pct ? (o * k) / 100 : k) : op === '*' ? o * (pct ? k / 100 : k) : o / (pct ? k / 100 : k)
      return Number(v.toPrecision(8))
    }
  }
  const abs = s.startsWith('=') ? s.slice(1).trim() : s
  const v = Number(abs)
  return abs !== '' && Number.isFinite(v) ? v : null
}

/** The right-hand panel when many elements are selected while editing. */
export function ManyPanel(p: {
  model: EpModel
  keys: Set<string>
  unitOf: (kind: Kind, attr: string) => string
  /** A model value as shown (Base demand in cfs). */
  show: (attr: string, v: number) => number
  onApply: (keys: string[], changes: { attr: string; value: ManyValue }[]) => void
  actions: { lengths?: (keys: string[]) => void; elevations?: (keys: string[]) => void; reverse: (keys: string[]) => void; remove: (keys: string[]) => void; join?: () => void }
  onClose: () => void
}) {
  const byKind = useMemo(() => {
    const g = new Map<Kind, string[]>()
    for (const k of p.keys) {
      const t = kindOfKey(p.model, k)
      if (!t) continue
      const list = g.get(t)
      if (list) list.push(k)
      else g.set(t, [k])
    }
    return ORDER.filter((k) => g.has(k)).map((k) => ({ kind: k, keys: g.get(k)! }))
  }, [p.keys, p.model])
  const [tab, setTab] = useState<Kind | null>(null)
  const cur = byKind.find((g) => g.kind === tab) ?? byKind[0]
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [bad, setBad] = useState<string | null>(null)
  useEffect(() => {
    setDraft({})
    setBad(null)
  }, [cur?.kind, p.keys])
  if (!cur) return null
  const attrs = editableAttrs(cur.kind)
  const isLink = cur.kind === 'pipe' || cur.kind === 'pump' || cur.kind === 'valve'
  const n = cur.keys.length
  const word = n === 1 ? cur.kind : KIND_PLURAL[cur.kind].toLowerCase()
  const apply = () => {
    const changes: { attr: string; value: ManyValue }[] = []
    for (const a of attrs) {
      if (draft[a] == null || !draft[a].trim()) continue
      const v = parseManyValue(draft[a], TEXT_ATTRS.has(a))
      if (v == null) return setBad(`${a}: “${draft[a]}” isn’t a number. Use a value, or +10, -5, *1.1, +10% to change each one.`)
      changes.push({ attr: a, value: v })
    }
    if (!changes.length) return setBad('Type a value in a field first.')
    setBad(null)
    p.onApply(cur.keys, changes)
    setDraft({})
  }
  const act = 'inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[12.5px] hover:bg-fg/5'
  return (
    <div className="flex flex-col gap-3 p-4" data-testid="epanet-many">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">
            {n.toLocaleString()} {word} selected
          </h2>
          <p className="mt-0.5 text-[12.5px] text-fg-muted">Type in a field to set it on all of them, or +10, -5, *1.1, +10% to change each one’s own value.</p>
        </div>
        <button type="button" onClick={p.onClose} aria-label="Clear the selection" className="rounded p-1 text-fg-muted hover:bg-fg/5">
          <X className="h-4 w-4" />
        </button>
      </div>
      {byKind.length > 1 && (
        <div role="tablist" className="flex flex-wrap gap-1">
          {byKind.map((g) => (
            <button
              key={g.kind}
              type="button"
              role="tab"
              aria-selected={g.kind === cur.kind}
              onClick={() => setTab(g.kind)}
              className={cn('rounded-md px-2 py-1 text-[12px]', g.kind === cur.kind ? 'bg-accent-fill text-white' : 'border border-border hover:bg-fg/5')}
            >
              {KIND_PLURAL[g.kind]} {g.keys.length}
            </button>
          ))}
        </div>
      )}
      {attrs.map((a) => {
        const s = spreadOf(p.model, cur.keys, a)
        const unit = p.unitOf(cur.kind, a)
        const sh = (v: number) => fmt(p.show(a, v))
        const ph =
          s.same != null
            ? String(typeof s.same === 'number' ? sh(s.same) : s.same)
            : s.min != null && s.max != null
              ? s.min === s.max
                ? `${sh(s.min)} (some blank)`
                : `mixed ${sh(s.min)} to ${sh(s.max)}`
              : 'each keeps its own'
        return (
          <label key={a} className="block text-[12.5px]">
            <span className="text-fg-soft">
              {a} {unit && <span className="text-fg-muted">{unit}</span>}
            </span>
            <input
              value={draft[a] ?? ''}
              placeholder={ph}
              onChange={(e) => setDraft((d) => ({ ...d, [a]: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && apply()}
              className="mt-1 h-8 w-full rounded-md border border-border-strong bg-elevated px-2 text-[13px] placeholder:text-fg-muted"
            />
          </label>
        )
      })}
      {bad && (
        <p className="text-[12px] text-red-600" role="alert">
          {bad}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button type="button" onClick={apply} className="rounded-md bg-accent-fill px-3 py-1.5 text-[13px] font-medium text-white">
          Apply to {n.toLocaleString()} {word}
        </button>
        <button type="button" onClick={() => setDraft({})} className="px-2 text-[13px] text-fg-soft hover:underline">
          Clear
        </button>
      </div>
      <div className="mt-1 border-t border-border pt-3">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Also</div>
        <div className="flex flex-wrap gap-1.5">
          {cur.kind === 'pipe' && p.actions.lengths && (
            <button type="button" className={act} onClick={() => p.actions.lengths!(cur.keys)}>
              <Ruler className="h-3.5 w-3.5" /> Lengths from the map
            </button>
          )}
          {!isLink && cur.kind !== 'reservoir' && p.actions.elevations && (
            <button type="button" className={act} onClick={() => p.actions.elevations!(cur.keys)}>
              <Mountain className="h-3.5 w-3.5" /> Elevations from the ground
            </button>
          )}
          {isLink && (
            <button type="button" className={act} onClick={() => p.actions.reverse(cur.keys)}>
              <ArrowLeftRight className="h-3.5 w-3.5" /> Reverse
            </button>
          )}
          <button type="button" className={act} onClick={() => p.actions.remove(cur.keys)}>
            <Trash2 className="h-3.5 w-3.5" /> Delete {n === 1 ? 'it' : `these ${word}`}
          </button>
        </div>
      </div>
    </div>
  )
}

export type ExtraTool = 'area' | 'bends'

/** The second edit bar: tools that work on the selection. */
export function EditExtras(p: {
  tool: ExtraTool | null
  setTool: (t: ExtraTool | null) => void
  canReverse: boolean
  onReverse: () => void
  canCopy: boolean
  onCopy: () => void
  canJoin: boolean
  onJoin: () => void
  onDefaults: () => void
}) {
  const b = (on: boolean) => cn('inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] disabled:opacity-40', on ? 'bg-accent/15 text-accent' : 'hover:bg-fg/5')
  return (
    <div className="pointer-events-auto flex flex-wrap items-center gap-0.5 rounded-xl border border-border bg-elevated/95 p-1 shadow-md backdrop-blur" role="toolbar" aria-label="Edit the selection">
      <button
        type="button"
        className={b(p.tool === 'area')}
        aria-pressed={p.tool === 'area'}
        onClick={() => p.setTool(p.tool === 'area' ? null : 'area')}
        title="Drag a loop round elements to select them (Shift adds)"
      >
        <Lasso className="h-4 w-4" /> Area
      </button>
      <button
        type="button"
        className={b(p.tool === 'bends')}
        aria-pressed={p.tool === 'bends'}
        onClick={() => p.setTool(p.tool === 'bends' ? null : 'bends')}
        title="Click a pipe to add a bend; click a bend to take it out"
      >
        <Spline className="h-4 w-4" /> Bends
      </button>
      <button type="button" className={b(false)} disabled={!p.canReverse} onClick={p.onReverse} title="Turn the selected links round">
        <ArrowLeftRight className="h-4 w-4" /> Reverse
      </button>
      <button type="button" className={b(false)} disabled={!p.canCopy} onClick={p.onCopy} title="Copy the selection beside itself">
        <Copy className="h-4 w-4" /> Copy
      </button>
      <button type="button" className={b(false)} disabled={!p.canJoin} onClick={p.onJoin} title="Join the two pipes that meet at the selected junction">
        <Merge className="h-4 w-4" /> Join pipes
      </button>
      <button type="button" className={b(false)} onClick={p.onDefaults} title="Size, roughness and demand for new elements">
        <Settings2 className="h-4 w-4" /> New element defaults
      </button>
    </div>
  )
}

/** Defaults for new pipes, junctions and valves. */
export function DefaultsDialog(p: { open: boolean; onClose: () => void; value: NewDefaults; onSave: (d: NewDefaults) => void; us: boolean; patterns: string[] }) {
  const [d, setD] = useState(p.value)
  useEffect(() => {
    if (p.open) setD(p.value)
  }, [p.open, p.value])
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v))
  const field = (label: string, unit: string, value: number | undefined, set: (v: number | undefined) => void, ph: string) => (
    <label className="block text-[12.5px]">
      <span className="text-fg-soft">
        {label} <span className="text-fg-muted">{unit}</span>
      </span>
      <input
        type="number"
        value={value ?? ''}
        placeholder={ph}
        onChange={(e) => set(num(e.target.value))}
        className="mt-1 h-8 w-full rounded-md border border-border-strong bg-elevated px-2 text-[13px]"
      />
    </label>
  )
  return (
    <Dialog open={p.open} onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent title="New element defaults" className="w-[min(460px,calc(100vw-2rem))]">
        <div className="space-y-4">
          <p className="text-[12.5px] text-fg-muted">Used for pipes, junctions and valves you draw from now on, in this browser. Blank means the usual: the last size you set, and C 130.</p>
          <fieldset className="grid grid-cols-2 gap-3">
            <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Pipes</legend>
            {field('Diameter', p.us ? 'in' : 'mm', d.pipe.Diameter, (v) => setD({ ...d, pipe: { ...d.pipe, Diameter: v } }), p.us ? '8' : '200')}
            {field('Roughness', '', d.pipe.Roughness, (v) => setD({ ...d, pipe: { ...d.pipe, Roughness: v } }), '130')}
          </fieldset>
          <fieldset className="grid grid-cols-2 gap-3">
            <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Junctions</legend>
            {field('Base demand', 'cfs', d.junction['Base demand'], (v) => setD({ ...d, junction: { ...d.junction, 'Base demand': v } }), '0')}
            <label className="block text-[12.5px]">
              <span className="text-fg-soft">Demand pattern</span>
              <select
                value={d.junction['Demand pattern'] ?? ''}
                onChange={(e) => setD({ ...d, junction: { ...d.junction, 'Demand pattern': e.target.value || undefined } })}
                className="mt-1 h-8 w-full rounded-md border border-border-strong bg-elevated px-2 text-[13px]"
              >
                <option value="">The model’s default</option>
                {p.patterns.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
          <fieldset className="grid grid-cols-2 gap-3">
            <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Valves</legend>
            <label className="block text-[12.5px]">
              <span className="text-fg-soft">Type</span>
              <select
                value={d.valve.Type ?? 'PRV'}
                onChange={(e) => setD({ ...d, valve: { ...d.valve, Type: e.target.value } })}
                className="mt-1 h-8 w-full rounded-md border border-border-strong bg-elevated px-2 text-[13px]"
              >
                {['PRV', 'PSV', 'PBV', 'FCV', 'TCV', 'GPV'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            {field('Setting', d.valve.Type === 'FCV' ? 'cfs' : p.us ? 'psi' : 'm', d.valve.Setting, (v) => setD({ ...d, valve: { ...d.valve, Setting: v } }), p.us ? '50' : '35')}
          </fieldset>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={p.onClose} className="rounded-md px-3 py-1.5 text-[13px] hover:bg-fg/5">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                p.onSave(d)
                p.onClose()
              }}
              className="rounded-md bg-accent-fill px-3 py-1.5 text-[13px] font-medium text-white"
            >
              Save defaults
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
