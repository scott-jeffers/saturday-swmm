/**
 * Editing in the EPANET viewer: the drawing toolbar, the editable attribute
 * table in the inspector, and Model setup (title, options, times, controls,
 * rules, patterns and curves). Every change goes through edit.ts, which edits
 * the .inp text line by line.
 */
import { useEffect, useState } from 'react'
import { CircleDot, Container, Cylinder, Hand, MousePointer2, Redo2, Spline, ToggleRight, Trash2, Undo2, Zap } from 'lucide-react'
import { Button, Dialog, DialogContent } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel, LinkKind, NodeKind } from './inp'
import { editableAttrs, sectionBody, TEXT_ATTRS } from './edit'
import { KIND_COLOR } from './EpanetMap'

export type EditTool = 'select' | NodeKind | LinkKind | 'bend'

const TOOLS: { id: EditTool; label: string; icon: React.ReactNode; key: string }[] = [
  { id: 'select', label: 'Select and move', icon: <MousePointer2 className="h-4 w-4" />, key: 'V' },
  { id: 'junction', label: 'Junction', icon: <CircleDot className="h-4 w-4" style={{ color: KIND_COLOR.junction }} />, key: 'J' },
  { id: 'tank', label: 'Tank', icon: <Cylinder className="h-4 w-4" style={{ color: KIND_COLOR.tank }} />, key: 'T' },
  { id: 'reservoir', label: 'Reservoir', icon: <Container className="h-4 w-4" style={{ color: KIND_COLOR.reservoir }} />, key: 'R' },
  { id: 'pipe', label: 'Pipe', icon: <Spline className="h-4 w-4" />, key: 'P' },
  { id: 'pump', label: 'Pump', icon: <Zap className="h-4 w-4" style={{ color: KIND_COLOR.pump }} />, key: 'U' },
  { id: 'valve', label: 'Valve', icon: <ToggleRight className="h-4 w-4" style={{ color: KIND_COLOR.valve }} />, key: 'L' },
]

export const TOOL_HINT: Record<EditTool, string> = {
  select: 'Click to select, drag a node to move it. Delete removes the selection.',
  junction: 'Click to place a junction. Click on a pipe to split it there. Its elevation comes from the ground when terrain is available.',
  tank: 'Click to place a tank.',
  reservoir: 'Click to place a reservoir.',
  pipe: 'Click a node (or empty map for a new junction), click to add bends, then click the end node. Esc cancels.',
  pump: 'Click the suction node, then the discharge node.',
  valve: 'Click the upstream node, then the downstream node.',
  bend: 'Click a pipe to add a bend there; click a bend to take it out.',
}

export function EditBar(props: {
  tool: EditTool
  setTool: (t: EditTool) => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  canDelete: boolean
  onDelete: () => void
  onDone: () => void
}) {
  // One-key shortcuts while editing (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable=true]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) props.onRedo()
        else props.onUndo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        props.onRedo()
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (props.canDelete) {
          e.preventDefault()
          props.onDelete()
        }
        return
      }
      const tool = TOOLS.find((x) => x.key === e.key.toUpperCase())
      if (tool) props.setTool(tool.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const btn = (on: boolean) => cn('inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px]', on ? 'bg-accent-fill text-white' : 'text-fg-soft hover:bg-fg/[0.06] hover:text-fg')
  return (
    <div className="pointer-events-auto flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-elevated/95 p-1 shadow-md backdrop-blur" role="toolbar" aria-label="Edit the network">
      {TOOLS.map((t) => (
        <button key={t.id} type="button" className={btn(props.tool === t.id)} onClick={() => props.setTool(t.id)} aria-pressed={props.tool === t.id} title={`${t.label} (${t.key})`}>
          {t.icon}
          <span className={t.id === 'select' ? 'sr-only' : ''}>{t.label}</span>
        </button>
      ))}
      <span className="mx-1 h-5 w-px bg-border" />
      <button type="button" className={btn(false)} onClick={props.onDelete} disabled={!props.canDelete} title="Delete the selection (Delete)" aria-label="Delete">
        <Trash2 className={cn('h-4 w-4', !props.canDelete && 'opacity-40')} />
      </button>
      <button type="button" className={btn(false)} onClick={props.onUndo} disabled={!props.canUndo} title="Undo (Ctrl Z)" aria-label="Undo">
        <Undo2 className={cn('h-4 w-4', !props.canUndo && 'opacity-40')} />
      </button>
      <button type="button" className={btn(false)} onClick={props.onRedo} disabled={!props.canRedo} title="Redo (Ctrl Shift Z)" aria-label="Redo">
        <Redo2 className={cn('h-4 w-4', !props.canRedo && 'opacity-40')} />
      </button>
      <span className="mx-1 h-5 w-px bg-border" />
      <button type="button" className={cn(btn(false), 'font-medium')} onClick={props.onDone}>
        <Hand className="h-4 w-4" /> Done
      </button>
    </div>
  )
}

/** One attribute as an input: commits on Enter or when it loses focus. */
function AttrInput({ label, value, unit, onCommit, choices }: { label: string; value: string; unit: string; onCommit: (v: string) => void; choices?: string[] }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => v !== value && onCommit(v)
  return (
    <tr>
      <td className="py-0.5 pr-2 text-fg-soft">{label}</td>
      <td className="py-0.5">
        {choices ? (
          <select
            value={v}
            onChange={(e) => {
              setV(e.target.value)
              onCommit(e.target.value)
            }}
            className="h-7 w-full rounded border border-border-strong bg-elevated px-1 text-[12.5px]"
            aria-label={label}
          >
            {!choices.includes(v) && <option value={v}>{v || '—'}</option>}
            {choices.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        ) : (
          <input
            value={v}
            onChange={(e) => setV(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') {
                setV(value)
                ;(e.target as HTMLInputElement).blur()
              }
            }}
            className="h-7 w-full rounded border border-border-strong bg-elevated px-1.5 text-right font-mono text-[12.5px] tabular-nums"
            aria-label={label}
          />
        )}
      </td>
      <td className="w-10 py-0.5 pl-1.5 text-[11px] text-muted">{unit}</td>
    </tr>
  )
}

const CHOICES: Record<string, string[]> = {
  'Initial status': ['Open', 'Closed', 'CV'],
  Type: ['PRV', 'PSV', 'PBV', 'FCV', 'TCV', 'GPV', 'PCV'],
  Overflow: ['', 'YES', 'NO'],
}

/** The inspector's attribute table while editing. Values are shown (and typed) in display units; `toModel` converts back. */
export function AttrEditor(props: {
  kind: NodeKind | LinkKind
  attrs: Record<string, string | number>
  unit: (attr: string) => string
  show: (attr: string, v: string | number) => string
  toModel: (attr: string, v: number) => number
  onSet: (attr: string, v: number | string) => void
  patterns: string[]
  curves: string[]
}) {
  return (
    <table className="w-full text-[12.5px]">
      <tbody>
        {editableAttrs(props.kind).map((a) => {
          const raw = props.attrs[a] ?? ''
          const isText = TEXT_ATTRS.has(a)
          const choices = CHOICES[a] ?? (/pattern/i.test(a) || (props.kind === 'pump' && a === 'Pattern') ? ['', ...props.patterns] : /curve/i.test(a) || (props.kind === 'pump' && a === 'Head') ? ['', ...props.curves] : undefined)
          return (
            <AttrInput
              key={a}
              label={a}
              value={isText ? String(raw) : raw === '' ? '' : props.show(a, raw)}
              unit={props.unit(a)}
              choices={choices}
              onCommit={(v) => {
                if (isText) return props.onSet(a, v.trim())
                if (v.trim() === '' && props.kind === 'pump') return props.onSet(a, '')
                const n = Number(v.replace(/,/g, ''))
                if (Number.isFinite(n)) props.onSet(a, props.toModel(a, n))
              }}
            />
          )
        })}
      </tbody>
    </table>
  )
}

/** IDs in [PATTERNS] and [CURVES], for the pattern and curve pickers. */
export function namesIn(text: string, sec: 'PATTERNS' | 'CURVES'): string[] {
  const ids = new Set<string>()
  for (const l of sectionBody(text, sec).split('\n')) {
    const t = l.trim().split(/\s+/)[0]
    if (t && !t.startsWith(';')) ids.add(t)
  }
  return [...ids]
}

const OPTION_FIELDS: { sec: 'OPTIONS' | 'TIMES'; key: string; label: string; choices?: string[]; hint?: string }[] = [
  { sec: 'OPTIONS', key: 'Units', label: 'Flow units', choices: ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD', 'LPS', 'LPM', 'MLD', 'CMH', 'CMD'], hint: 'Changing units doesn’t convert the numbers in the file.' },
  { sec: 'OPTIONS', key: 'Headloss', label: 'Head loss formula', choices: ['H-W', 'D-W', 'C-M'] },
  { sec: 'OPTIONS', key: 'Quality', label: 'Water quality', hint: 'NONE, AGE, TRACE <node> or a chemical name and units, e.g. Chlorine mg/L' },
  { sec: 'OPTIONS', key: 'Demand Multiplier', label: 'Demand multiplier' },
  { sec: 'OPTIONS', key: 'Pattern', label: 'Default demand pattern' },
  { sec: 'OPTIONS', key: 'Demand Model', label: 'Demand model', choices: ['DDA', 'PDA'] },
  { sec: 'OPTIONS', key: 'Minimum Pressure', label: 'PDA minimum pressure' },
  { sec: 'OPTIONS', key: 'Required Pressure', label: 'PDA required pressure' },
  { sec: 'TIMES', key: 'Duration', label: 'Duration' },
  { sec: 'TIMES', key: 'Hydraulic Timestep', label: 'Hydraulic time step' },
  { sec: 'TIMES', key: 'Quality Timestep', label: 'Quality time step' },
  { sec: 'TIMES', key: 'Pattern Timestep', label: 'Pattern time step' },
  { sec: 'TIMES', key: 'Report Timestep', label: 'Report time step' },
  { sec: 'TIMES', key: 'Start ClockTime', label: 'Start clock time' },
]

const SECTIONS = ['CONTROLS', 'RULES', 'PATTERNS', 'CURVES'] as const
type Sec = (typeof SECTIONS)[number]

export type SetupChanges = { title: string | null; options: { sec: 'OPTIONS' | 'TIMES'; key: string; value: string }[]; sections: { sec: Sec; body: string }[] }

/** Model setup: title, options and times, and the controls, rules, patterns and curves as text. */
export function ModelSetupDialog({ open, onClose, model, text, onApply }: { open: boolean; onClose: () => void; model: EpModel; text: string; onApply: (c: SetupChanges) => void }) {
  const [tab, setTab] = useState<'options' | Sec>('options')
  const [title, setTitle] = useState('')
  const [vals, setVals] = useState<Record<string, string>>({})
  const [bodies, setBodies] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!open) return
    setTitle(model.title)
    const v: Record<string, string> = {}
    for (const f of OPTION_FIELDS) v[f.key] = (f.sec === 'OPTIONS' ? model.options : model.times)[f.key.toUpperCase()] ?? ''
    setVals(v)
    const b: Record<string, string> = {}
    for (const s of SECTIONS) b[s] = sectionBody(text, s)
    setBodies(b)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const apply = () => {
    const options = OPTION_FIELDS.filter((f) => (vals[f.key] ?? '') !== ((f.sec === 'OPTIONS' ? model.options : model.times)[f.key.toUpperCase()] ?? '')).map((f) => ({ sec: f.sec, key: f.key, value: vals[f.key] ?? '' }))
    const sections = SECTIONS.filter((s) => bodies[s] !== sectionBody(text, s)).map((s) => ({ sec: s, body: bodies[s] }))
    onApply({ title: title !== model.title ? title : null, options, sections })
    onClose()
  }
  const tabBtn = (id: typeof tab, label: string) => (
    <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn('rounded px-2.5 py-1 text-[12.5px]', tab === id ? 'bg-accent-fill text-white' : 'text-fg-soft hover:text-fg')}>
      {label}
    </button>
  )
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Model setup" className="w-[min(640px,calc(100vw-2rem))]">
        <div className="mb-3 flex gap-1" role="tablist">
          {tabBtn('options', 'Options')}
          {tabBtn('CONTROLS', 'Controls')}
          {tabBtn('RULES', 'Rules')}
          {tabBtn('PATTERNS', 'Patterns')}
          {tabBtn('CURVES', 'Curves')}
        </div>
        {tab === 'options' ? (
          <div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto pr-1 text-[12.5px]">
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Title</span>
              <textarea value={title} onChange={(e) => setTitle(e.target.value)} rows={2} className="rounded-md border border-border-strong bg-elevated px-2 py-1 text-[12.5px]" aria-label="Title" />
            </label>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {OPTION_FIELDS.map((f) => (
                <label key={f.key} className="flex flex-col gap-0.5" title={f.hint}>
                  <span className="text-fg-soft">{f.label}</span>
                  {f.choices ? (
                    <select value={vals[f.key] ?? ''} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))} className="h-8 rounded-md border border-border-strong bg-elevated px-1.5" aria-label={f.label}>
                      {!f.choices.includes((vals[f.key] ?? '').toUpperCase()) && <option value={vals[f.key] ?? ''}>{vals[f.key] || 'Default'}</option>}
                      {f.choices.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input value={vals[f.key] ?? ''} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))} placeholder="Default" className="h-8 rounded-md border border-border-strong bg-elevated px-2" aria-label={f.label} />
                  )}
                  {f.hint && f.key === 'Units' && <span className="text-[11px] text-muted">{f.hint}</span>}
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-[12px] text-muted">
              {tab === 'CONTROLS'
                ? 'Simple controls, one per line, e.g. LINK 9 OPEN IF NODE 2 BELOW 110'
                : tab === 'RULES'
                  ? 'Rule-based controls: RULE, IF, THEN, PRIORITY lines.'
                  : tab === 'PATTERNS'
                    ? 'Each line: pattern ID then multipliers, one per pattern time step.'
                    : 'Each line: curve ID, x, y. Pump curves: flow and head.'}
            </p>
            <textarea
              value={bodies[tab] ?? ''}
              onChange={(e) => setBodies((b) => ({ ...b, [tab]: e.target.value }))}
              spellCheck={false}
              rows={16}
              className="rounded-md border border-border-strong bg-elevated p-2 font-mono text-[12px] leading-snug"
              aria-label={tab}
            />
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={apply}>Apply and run</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
