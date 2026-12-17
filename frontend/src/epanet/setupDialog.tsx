/**
 * Model setup: one dialog with a sidebar (General, Hydraulics, Times,
 * Patterns, Curves, Controls, Rules, Units, Defaults). Every change goes into
 * a draft copy of the .inp text; Apply and run hands the draft back.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Copy, Plus, Scale, Trash2, Upload } from 'lucide-react'
import { Button, Dialog, DialogContent } from '../components/ui'
import { cn } from '../lib/cn'
import { parseEpanet, type EpModel } from './inp'
import { sectionBody, setOption, setSectionBody, setTitle } from './edit'
import { pumpCurve } from './graphData'
import {
  average,
  checkControls,
  convertFlowUnits,
  CURVE_AXES,
  curveProblems,
  curveUse,
  describeControl,
  flowFactor,
  FLOW_SI,
  FLOW_US,
  formatControl,
  parseControl,
  parseNumbers,
  patternFromReadings,
  patternUse,
  readCurves,
  readPatterns,
  scaleToAverage,
  writeCurves,
  writePatterns,
  type Control,
  type Curve,
  type CurveType,
  type Pattern,
} from './setup'

type Page = 'general' | 'hydraulics' | 'times' | 'patterns' | 'curves' | 'controls' | 'rules' | 'units' | 'defaults'
const PAGES: { id: Page; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'hydraulics', label: 'Hydraulics' },
  { id: 'times', label: 'Times' },
  { id: 'patterns', label: 'Patterns' },
  { id: 'curves', label: 'Curves' },
  { id: 'controls', label: 'Controls' },
  { id: 'rules', label: 'Rules' },
  { id: 'units', label: 'Units' },
  { id: 'defaults', label: 'Defaults' },
]

type Field = { sec: 'OPTIONS' | 'TIMES'; key: string; label: string; choices?: string[]; hint?: string; unit?: string }
const GENERAL: Field[] = [
  {
    sec: 'OPTIONS',
    key: 'Headloss',
    label: 'Head loss formula',
    choices: ['H-W', 'D-W', 'C-M'],
    hint: 'Hazen-Williams, Darcy-Weisbach or Chezy-Manning. Roughness values mean different things in each.',
  },
  { sec: 'OPTIONS', key: 'Quality', label: 'Water quality', hint: 'NONE, AGE, TRACE <node>, or a chemical name and units, e.g. Chlorine mg/L' },
]
const HYDRAULICS: Field[] = [
  { sec: 'OPTIONS', key: 'Demand Multiplier', label: 'Demand multiplier', hint: 'Every demand times this. 1.3 is 30% more.' },
  { sec: 'OPTIONS', key: 'Pattern', label: 'Default demand pattern', hint: 'For junctions that name no pattern.' },
  { sec: 'OPTIONS', key: 'Demand Model', label: 'Demand model', choices: ['DDA', 'PDA'], hint: 'PDA lowers demand where pressure is short.' },
  { sec: 'OPTIONS', key: 'Minimum Pressure', label: 'PDA minimum pressure', unit: 'p' },
  { sec: 'OPTIONS', key: 'Required Pressure', label: 'PDA required pressure', unit: 'p' },
  { sec: 'OPTIONS', key: 'Pressure Exponent', label: 'PDA pressure exponent' },
  { sec: 'OPTIONS', key: 'Emitter Exponent', label: 'Emitter exponent' },
  { sec: 'OPTIONS', key: 'Trials', label: 'Trials', hint: 'Most solver iterations per time step.' },
  { sec: 'OPTIONS', key: 'Accuracy', label: 'Accuracy', hint: 'Stop when flows change less than this share.' },
  { sec: 'OPTIONS', key: 'Unbalanced', label: 'If it doesn’t converge', choices: ['STOP', 'CONTINUE', 'CONTINUE 10'] },
  { sec: 'OPTIONS', key: 'Specific Gravity', label: 'Specific gravity' },
  { sec: 'OPTIONS', key: 'Viscosity', label: 'Relative viscosity' },
]
const TIMES: Field[] = [
  { sec: 'TIMES', key: 'Duration', label: 'Duration', hint: 'h:mm, or 0 for one moment (steady state).' },
  { sec: 'TIMES', key: 'Hydraulic Timestep', label: 'Hydraulic time step' },
  { sec: 'TIMES', key: 'Quality Timestep', label: 'Quality time step' },
  { sec: 'TIMES', key: 'Pattern Timestep', label: 'Pattern time step', hint: 'How long each pattern multiplier lasts.' },
  { sec: 'TIMES', key: 'Pattern Start', label: 'Pattern start' },
  { sec: 'TIMES', key: 'Report Timestep', label: 'Report time step' },
  { sec: 'TIMES', key: 'Report Start', label: 'Report start' },
  { sec: 'TIMES', key: 'Start ClockTime', label: 'Start clock time', hint: 'e.g. 12 am' },
]

const valueOf = (m: EpModel, f: Field) => (f.sec === 'OPTIONS' ? m.options : m.times)[f.key.toUpperCase()] ?? ''

/** Hours in an EPANET time ("1:00", "2", "30 min", "1 hour"). */
function hoursOf(s: string): number {
  const t = s.trim().toLowerCase()
  const c = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(t)
  if (c) return Number(c[1]) + Number(c[2]) / 60 + Number(c[3] ?? 0) / 3600
  const n = /^([\d.]+)\s*([a-z]*)/.exec(t)
  if (!n) return NaN
  const v = Number(n[1])
  const u = n[2]
  return u.startsWith('s') ? v / 3600 : u.startsWith('m') ? v / 60 : u.startsWith('d') ? v * 24 : v
}
const clockOf = (h: number) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`

export function SetupDialog(props: {
  open: boolean
  onClose: () => void
  model: EpModel
  text: string
  name: string
  onApply: (text: string) => void
  onOpenDefaults: () => void
  onPatternGraph?: (id: string) => void
}) {
  const [page, setPage] = useState<Page>('general')
  const [draft, setDraft] = useState(props.text)
  const [log, setLog] = useState<Map<string, string>>(new Map())
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!props.open) return
    setDraft(props.text)
    setLog(new Map())
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open])
  const model = useMemo(() => parseEpanet(draft), [draft])
  const us = FLOW_US.includes((model.options.UNITS ?? 'GPM').toUpperCase())
  const pu = (model.options.UNITS ?? '').toUpperCase() && us ? 'psi' : 'm'
  const change = (r: { text: string } | { error: string }, key: string, words: string) => {
    if ('error' in r) return setError(r.error)
    setError(null)
    setDraft(r.text)
    setLog((l) => new Map(l).set(key, words))
  }
  const setOpt = (f: Field, v: string) => change(setOption(draft, f.sec, f.key, v), `opt:${f.key}`, `${f.label}: ${valueOf(parseEpanet(props.text), f) || 'default'} → ${v || 'default'}`)
  const fields = (list: Field[]) => (
    <div className="grid grid-cols-2 gap-x-5 gap-y-3">
      {list.map((f) => {
        const v = valueOf(model, f)
        const patterns = f.key === 'Pattern' ? readPatterns(draft).map((p) => p.id) : null
        const choices = patterns ? ['', ...patterns] : f.choices
        return (
          <label key={f.key} className="flex flex-col gap-1 text-[12.5px]">
            <span className="text-fg-soft">
              {f.label}
              {f.unit && <span className="text-muted"> ({pu})</span>}
            </span>
            {choices ? (
              <select value={v} onChange={(e) => setOpt(f, e.target.value)} className="h-8 rounded-md border border-border-strong bg-elevated px-1.5" aria-label={f.label}>
                {!choices.map((c) => c.toUpperCase()).includes(v.toUpperCase()) && <option value={v}>{v || 'Default'}</option>}
                {choices.map((c) => (
                  <option key={c} value={c}>
                    {c || 'None'}
                  </option>
                ))}
              </select>
            ) : (
              <input
                defaultValue={v}
                key={`${f.key}:${v}`}
                onBlur={(e) => e.target.value !== v && setOpt(f, e.target.value.trim())}
                placeholder="Default"
                className="h-8 rounded-md border border-border-strong bg-elevated px-2"
                aria-label={f.label}
              />
            )}
            {f.hint && <span className="text-[11px] text-muted">{f.hint}</span>}
          </label>
        )
      })}
    </div>
  )
  const apply = () => {
    if (draft !== props.text) props.onApply(draft)
    props.onClose()
  }
  const changes = [...log.values()]
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent
        title={
          <>
            Model setup <span className="ml-2 text-[13px] font-normal text-muted">{props.name}</span>
          </>
        }
        className="flex h-[min(760px,calc(100vh-4rem))] w-[min(1040px,calc(100vw-2rem))] flex-col"
      >
        <div className="-mx-5 flex min-h-0 flex-1 border-y border-border" data-testid="setup-dialog">
          <nav className="flex w-[180px] shrink-0 flex-col gap-0.5 border-r border-border p-2" aria-label="Setup pages" role="tablist">
            {PAGES.map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={page === p.id}
                onClick={() => setPage(p.id)}
                className={cn('rounded-md px-2.5 py-1.5 text-left text-[13px]', page === p.id ? 'bg-accent/10 font-medium text-fg' : 'text-fg-soft hover:bg-fg/[0.04]')}
              >
                {p.label}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto p-4">
            {page === 'general' && (
              <div className="flex flex-col gap-4">
                <label className="flex flex-col gap-1 text-[12.5px]">
                  <span className="text-fg-soft">Title</span>
                  <textarea
                    key={model.title}
                    defaultValue={model.title}
                    onBlur={(e) => e.target.value !== model.title && change(setTitle(draft, e.target.value), 'title', 'Title')}
                    rows={3}
                    className="rounded-md border border-border-strong bg-elevated px-2 py-1 text-[12.5px]"
                    aria-label="Title"
                  />
                </label>
                <p className="m-0 text-[12.5px] text-fg-soft">
                  Flow units: <b>{(model.options.UNITS ?? 'GPM').toUpperCase()}</b>.{' '}
                  <button type="button" className="text-accent underline-offset-2 hover:underline" onClick={() => setPage('units')}>
                    Change and convert…
                  </button>
                </p>
                {fields(GENERAL)}
              </div>
            )}
            {page === 'hydraulics' && fields(HYDRAULICS)}
            {page === 'times' && <TimesPage model={model} fields={fields(TIMES)} />}
            {page === 'patterns' && (
              <PatternsPage text={draft} model={model} onChange={(body, key, words) => change(setSectionBody(draft, 'PATTERNS', body), key, words)} onGraph={props.onPatternGraph} />
            )}
            {page === 'curves' && <CurvesPage text={draft} model={model} us={us} onChange={(body, key, words) => change(setSectionBody(draft, 'CURVES', body), key, words)} />}
            {page === 'controls' && <ControlsPage text={draft} model={model} us={us} onChange={(body) => change(setSectionBody(draft, 'CONTROLS', body), 'controls', 'Controls')} />}
            {page === 'rules' && <RulesPage text={draft} model={model} onChange={(body) => change(setSectionBody(draft, 'RULES', body), 'rules', 'Rules')} />}
            {page === 'units' && (
              <UnitsPage
                model={model}
                onConvert={(to) => {
                  const r = convertFlowUnits(draft, model, to)
                  change(r, 'units', `Flow units ${(model.options.UNITS ?? 'GPM').toUpperCase()} → ${to}${'changed' in r ? `, ${r.changed} flows converted` : ''}`)
                }}
              />
            )}
            {page === 'defaults' && (
              <div className="flex flex-col gap-3 text-[12.5px] text-fg-soft">
                <p className="m-0">
                  New element defaults (pipe size and roughness, junction demand and pattern, valve type and setting) are kept in this browser and used when you add elements in Edit.
                </p>
                <div>
                  <Button variant="outline" onClick={props.onOpenDefaults}>
                    New element defaults…
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 pt-3">
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted" title={changes.join('\n')}>
            {error ? <span className="text-danger">{error}</span> : changes.length ? `${changes.length} change${changes.length === 1 ? '' : 's'}: ${changes.slice(-2).join('; ')}` : 'No changes yet.'}
          </span>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
          <Button onClick={apply} disabled={draft === props.text}>
            Apply and run
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function TimesPage({ model, fields }: { model: EpModel; fields: React.ReactNode }) {
  const dur = hoursOf(model.times.DURATION ?? '0')
  const rep = hoursOf(model.times['REPORT TIMESTEP'] ?? '1')
  const hyd = hoursOf(model.times['HYDRAULIC TIMESTEP'] ?? '1')
  const notes: string[] = []
  if (Number.isFinite(dur) && Number.isFinite(rep) && rep > 0)
    notes.push(dur ? `${Math.floor(dur / rep) + 1} report times, every ${clockOf(rep)} h, over ${clockOf(dur)} h.` : 'One moment (steady state).')
  if (Number.isFinite(hyd) && Number.isFinite(rep) && hyd > rep) notes.push('The hydraulic step is longer than the report step; EPANET will shorten it.')
  return (
    <div className="flex flex-col gap-3">
      {notes.length > 0 && <p className="m-0 rounded-md bg-fg/[0.04] p-2 text-[12.5px] text-fg-soft">{notes.join(' ')}</p>}
      {fields}
    </div>
  )
}

// ---- Patterns ----

function BarEditor({ values, onChange, avgLine = 1, label }: { values: number[]; onChange: (v: number[]) => void; avgLine?: number; label: (i: number) => string }) {
  const ref = useRef<SVGSVGElement>(null)
  const drag = useRef(false)
  const top = Math.max(1.5, ...values) * 1.1
  const W = 640
  const H = 170
  const L = 34
  const B = 22
  const bw = (W - L - 6) / Math.max(1, values.length)
  const y = (v: number) => H - B - (v / top) * (H - B - 8)
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * W
    const yy = ((e.clientY - r.top) / r.height) * H
    const i = Math.floor((x - L) / bw)
    if (i < 0 || i >= values.length) return
    const v = Math.max(0, Number((((H - B - yy) / (H - B - 8)) * top).toFixed(3)))
    if (v !== values[i]) onChange(values.map((x2, k) => (k === i ? v : x2)))
  }
  const ticks = [0, 0.5, 1, 1.5, 2, 3, 4].filter((t) => t <= top)
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      className="w-full cursor-ns-resize touch-none select-none"
      onPointerDown={(e) => {
        drag.current = true
        ;(e.target as Element).setPointerCapture?.(e.pointerId)
        at(e)
      }}
      onPointerMove={(e) => drag.current && at(e)}
      onPointerUp={() => (drag.current = false)}
      role="img"
      aria-label="Pattern multipliers; drag a bar to change it"
    >
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeDasharray={t === avgLine ? '4 3' : undefined} />
          <text x={L - 4} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--color-muted)">
            {t}
          </text>
        </g>
      ))}
      {values.map((v, i) => (
        <rect key={i} x={L + i * bw + 1.5} width={Math.max(1, bw - 3)} y={y(v)} height={Math.max(0, H - B - y(v))} fill="var(--color-accent)" opacity={0.75} />
      ))}
      {values.map((_, i) =>
        i % Math.max(1, Math.ceil(values.length / 8)) === 0 ? (
          <text key={i} x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize="9.5" fill="var(--color-muted)">
            {label(i)}
          </text>
        ) : null,
      )}
    </svg>
  )
}

function PatternsPage({ text, model, onChange, onGraph }: { text: string; model: EpModel; onChange: (body: string, key: string, words: string) => void; onGraph?: (id: string) => void }) {
  const ps = readPatterns(text)
  const [sel, setSel] = useState<string | null>(ps[0]?.id ?? null)
  const file = useRef<HTMLInputElement>(null)
  const use = useMemo(() => patternUse(model, text), [model, text])
  const p = ps.find((x) => x.id === sel) ?? ps[0]
  const step = hoursOf(model.times['PATTERN TIMESTEP'] ?? '1') || 1
  const save = (next: Pattern[], key: string, words: string) => onChange(writePatterns(next), key, words)
  const put = (q: Pattern, words: string) =>
    save(
      ps.map((x) => (x.id === q.id ? q : x)),
      `pat:${q.id}`,
      words,
    )
  const fresh = (base: string) => {
    let i = 1
    while (ps.some((x) => x.id === `${base}${i}`)) i++
    return `${base}${i}`
  }
  const add = (q: Pattern) => {
    save([...ps, q], `pat:${q.id}`, `New pattern ${q.id}`)
    setSel(q.id)
  }
  const peak = p ? Math.max(...p.values) : 0
  const peakAt = p ? p.values.map((v, i) => (v === peak ? clockOf(i * step) : null)).filter(Boolean) : []
  return (
    <div className="flex gap-4">
      <div className="flex w-[170px] shrink-0 flex-col gap-1">
        {ps.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => setSel(x.id)}
            className={cn('flex items-center justify-between rounded-md px-2 py-1.5 text-left text-[12.5px]', x.id === p?.id ? 'bg-accent/10 font-medium' : 'hover:bg-fg/[0.04]')}
          >
            <span className="truncate">{x.id}</span>
            <span className="text-[11px] text-muted">{x.id === use.defaultId ? 'default' : `${use.counts.get(x.id) ?? 0} use`}</span>
          </button>
        ))}
        <Button variant="outline" size="sm" className="mt-1" onClick={() => add({ id: fresh('PAT'), values: new Array(Math.max(1, Math.round(24 / step))).fill(1), note: '' })}>
          <Plus className="h-3.5 w-3.5" /> New pattern
        </Button>
        <Button variant="ghost" size="sm" onClick={() => file.current?.click()}>
          <Upload className="h-3.5 w-3.5" /> From a CSV of readings
        </Button>
        <input
          ref={file}
          type="file"
          accept=".csv,.txt,.dat"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            const v = patternFromReadings(await f.text(), Math.max(1, Math.round(24 / step)))
            if (v) add({ id: fresh('READ'), values: v, note: `From ${f.name}` })
          }}
          aria-label="Pattern readings file"
        />
      </div>
      {!p ? (
        <p className="m-0 text-[12.5px] text-muted">No patterns yet. Demands stay the same all day without one.</p>
      ) : (
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h3 className="m-0 text-[14px] font-semibold">{p.id}</h3>
            <input
              key={p.id + p.note}
              defaultValue={p.note}
              onBlur={(e) => e.target.value !== p.note && put({ ...p, note: e.target.value.trim() }, `${p.id} description`)}
              placeholder="Add a description"
              className="min-w-0 flex-1 border-0 bg-transparent text-[12.5px] text-muted outline-none"
              aria-label="Pattern description"
            />
          </div>
          <p className="m-0 mt-1 text-[12.5px] text-fg-soft">
            Used by {use.counts.get(p.id) ?? 0} element{(use.counts.get(p.id) ?? 0) === 1 ? '' : 's'}
            {p.id === use.defaultId && ' (it is the default pattern)'} · {p.values.length} steps of {clockOf(step)} = {clockOf(p.values.length * step)} h, then it repeats · average{' '}
            {average(p.values).toFixed(3)}, peak {peak.toFixed(3)} at {peakAt.slice(0, 3).join(' and ')}
          </p>
          <BarEditor values={p.values} onChange={(v) => put({ ...p, values: v }, `${p.id} multipliers`)} label={(i) => clockOf(i * step)} />
          <p className="m-0 mb-1.5 text-[12px] text-muted">Drag a bar or type a value. Paste a column from Excel into any box to fill from there on.</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(66px,1fr))] gap-1.5">
            {p.values.map((v, i) => (
              <label key={`${p.id}:${i}`} className="flex flex-col rounded-md border border-border-strong bg-elevated px-1.5 py-1">
                <span className="text-[10px] text-muted">{clockOf(i * step)}</span>
                <input
                  key={`${p.id}:${i}:${v}`}
                  defaultValue={v}
                  aria-label={`${p.id} at ${clockOf(i * step)}`}
                  className="w-full border-0 bg-transparent p-0 text-[12.5px] tabular-nums outline-none"
                  onBlur={(e) => {
                    const x = Number(e.target.value)
                    if (Number.isFinite(x) && x !== v) put({ ...p, values: p.values.map((y, k) => (k === i ? x : y)) }, `${p.id} multipliers`)
                  }}
                  onPaste={(e) => {
                    const nums = parseNumbers(e.clipboardData.getData('text'))
                    if (nums.length < 2) return
                    e.preventDefault()
                    const next = [...p.values]
                    nums.forEach((x, k) => (next[i + k] = x))
                    put({ ...p, values: next }, `${p.id} multipliers`)
                  }}
                />
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            <Button variant="ghost" size="sm" onClick={() => put({ ...p, values: scaleToAverage(p.values) }, `${p.id} scaled to average 1`)}>
              <Scale className="h-3.5 w-3.5" /> Scale to average 1.0
            </Button>
            <Button variant="ghost" size="sm" onClick={() => add({ ...p, id: fresh(`${p.id}_`), note: `Copy of ${p.id}` })}>
              <Copy className="h-3.5 w-3.5" /> Duplicate
            </Button>
            <Button variant="ghost" size="sm" onClick={() => put({ ...p, values: [...p.values, 1] }, `${p.id} multipliers`)}>
              <Plus className="h-3.5 w-3.5" /> Add a step
            </Button>
            {p.values.length > 1 && (
              <Button variant="ghost" size="sm" onClick={() => put({ ...p, values: p.values.slice(0, -1) }, `${p.id} multipliers`)}>
                Remove the last step
              </Button>
            )}
            {(use.counts.get(p.id) ?? 0) === 0 && p.id !== use.defaultId && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => (
                  save(
                    ps.filter((x) => x.id !== p.id),
                    `pat:${p.id}`,
                    `Pattern ${p.id} removed`,
                  ),
                  setSel(null)
                )}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            )}
            {onGraph && (
              <Button variant="ghost" size="sm" onClick={() => onGraph(p.id)}>
                Compare with the demand in Graphs
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ---- Curves ----

function CurveChart({ c, us, flow }: { c: Curve; us: boolean; flow: string }) {
  const W = 420
  const H = 200
  const L = 44
  const B = 26
  const fit = c.type === 'PUMP' && c.pts.length && c.pts.length !== 2 ? pumpCurve(c.pts) : null
  const all = [...c.pts, ...(fit ?? [])]
  const xMax = Math.max(1e-9, ...all.map((p) => p[0])) * 1.05
  const yMax = Math.max(1e-9, ...all.map((p) => p[1])) * 1.1
  const X = (x: number) => L + (x / xMax) * (W - L - 8)
  const Y = (y: number) => H - B - (y / yMax) * (H - B - 8)
  const [xl, yl] = CURVE_AXES[c.type]
  const unit = (s: string) =>
    s === 'Flow' ? ` (${flow.toLowerCase()})` : s === 'Head' || s === 'Head loss' || s === 'Depth' ? (us ? ' (ft)' : ' (m)') : s === 'Volume' ? (us ? ' (ft³)' : ' (m³)') : ''
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[460px]" role="img" aria-label={`${c.id} curve`}>
      <line x1={L} x2={W - 8} y1={H - B} y2={H - B} stroke="var(--color-border-strong)" />
      <line x1={L} x2={L} y1={8} y2={H - B} stroke="var(--color-border-strong)" />
      {fit && (
        <polyline
          points={fit
            .filter((p) => p[1] >= 0)
            .map((p) => `${X(p[0])},${Y(p[1])}`)
            .join(' ')}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth={2}
        />
      )}
      {!fit && c.pts.length > 1 && <polyline points={c.pts.map((p) => `${X(p[0])},${Y(p[1])}`).join(' ')} fill="none" stroke="var(--color-accent)" strokeWidth={2} />}
      {c.pts.map((p, i) => (
        <circle key={i} cx={X(p[0])} cy={Y(p[1])} r={4} fill="var(--color-elevated)" stroke="var(--color-accent)" strokeWidth={2} />
      ))}
      <text x={(L + W) / 2} y={H - 4} textAnchor="middle" fontSize="10.5" fill="var(--color-muted)">
        {xl}
        {unit(xl)}
      </text>
      <text x={12} y={H / 2} textAnchor="middle" fontSize="10.5" fill="var(--color-muted)" transform={`rotate(-90 12 ${H / 2})`}>
        {yl}
        {unit(yl)}
      </text>
      <text x={L - 4} y={Y(yMax / 1.1) + 3} textAnchor="end" fontSize="9.5" fill="var(--color-muted)">
        {Number((yMax / 1.1).toPrecision(3))}
      </text>
      <text x={X(xMax / 1.05)} y={H - B + 12} textAnchor="middle" fontSize="9.5" fill="var(--color-muted)">
        {Number((xMax / 1.05).toPrecision(3))}
      </text>
    </svg>
  )
}

function CurvesPage({ text, model, us, onChange }: { text: string; model: EpModel; us: boolean; onChange: (body: string, key: string, words: string) => void }) {
  const cs = readCurves(text, model)
  const use = useMemo(() => curveUse(model, text), [model, text])
  const [sel, setSel] = useState<string | null>(cs[0]?.id ?? null)
  const c = cs.find((x) => x.id === sel) ?? cs[0]
  const save = (next: Curve[], key: string, words: string) => onChange(writeCurves(next), key, words)
  const put = (q: Curve) =>
    save(
      cs.map((x) => (x.id === q.id ? q : x)),
      `curve:${q.id}`,
      `Curve ${q.id}`,
    )
  const fresh = () => {
    let i = 1
    while (cs.some((x) => x.id === `C${i}`)) i++
    return `C${i}`
  }
  const probs = c ? curveProblems(c) : []
  return (
    <div className="flex gap-4">
      <div className="flex w-[170px] shrink-0 flex-col gap-1">
        {cs.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => setSel(x.id)}
            className={cn('flex items-center justify-between rounded-md px-2 py-1.5 text-left text-[12.5px]', x.id === c?.id ? 'bg-accent/10 font-medium' : 'hover:bg-fg/[0.04]')}
          >
            <span className="truncate">{x.id}</span>
            <span className="text-[11px] lowercase text-muted">{x.type === 'GENERIC' ? '' : x.type}</span>
          </button>
        ))}
        <Button
          variant="outline"
          size="sm"
          className="mt-1"
          onClick={() => {
            const id = fresh()
            save([...cs, { id, type: 'PUMP', pts: [[us ? 1 : 30, 100]], note: '' }], `curve:${id}`, `New curve ${id}`)
            setSel(id)
          }}
        >
          <Plus className="h-3.5 w-3.5" /> New curve
        </Button>
      </div>
      {!c ? (
        <p className="m-0 text-[12.5px] text-muted">No curves yet. Pumps, tank volumes, efficiencies and general purpose valves use curves.</p>
      ) : (
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-[14px] font-semibold">{c.id}</h3>
            <select
              value={c.type}
              onChange={(e) => put({ ...c, type: e.target.value as CurveType })}
              className="h-7 rounded-md border border-border-strong bg-elevated px-1.5 text-[12.5px]"
              aria-label="Curve type"
            >
              {(['PUMP', 'EFFICIENCY', 'VOLUME', 'HEADLOSS', 'GENERIC'] as CurveType[]).map((t) => (
                <option key={t} value={t}>
                  {t === 'PUMP'
                    ? 'Pump (flow, head)'
                    : t === 'EFFICIENCY'
                      ? 'Efficiency (flow, %)'
                      : t === 'VOLUME'
                        ? 'Tank volume (depth, volume)'
                        : t === 'HEADLOSS'
                          ? 'Valve head loss (flow, head loss)'
                          : 'General'}
                </option>
              ))}
            </select>
            <input
              key={c.id + c.note}
              defaultValue={c.note}
              onBlur={(e) => e.target.value !== c.note && put({ ...c, note: e.target.value.trim() })}
              placeholder="Add a description"
              className="min-w-0 flex-1 border-0 bg-transparent text-[12.5px] text-muted outline-none"
              aria-label="Curve description"
            />
          </div>
          <p className="m-0 mt-1 text-[12.5px] text-fg-soft">{use.get(c.id) ? `Used by ${use.get(c.id)!.by.join(', ')}.` : 'Not used by anything yet.'}</p>
          <div className="mt-2 flex flex-wrap gap-4">
            <table className="text-[12.5px]">
              <thead>
                <tr>
                  <th className="px-1 pb-1 text-left font-medium text-fg-soft">{CURVE_AXES[c.type][0]}</th>
                  <th className="px-1 pb-1 text-left font-medium text-fg-soft">{CURVE_AXES[c.type][1]}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {c.pts.map((pt, i) => (
                  <tr key={`${c.id}:${i}:${pt.join(',')}`}>
                    {[0, 1].map((k) => (
                      <td key={k} className="px-1 py-0.5">
                        <input
                          defaultValue={pt[k]}
                          aria-label={`${CURVE_AXES[c.type][k]} ${i + 1}`}
                          className="h-7 w-24 rounded-md border border-border-strong bg-elevated px-1.5 text-right tabular-nums"
                          onBlur={(e) => {
                            const x = Number(e.target.value)
                            if (Number.isFinite(x) && x !== pt[k]) put({ ...c, pts: c.pts.map((q, j) => (j === i ? ((k === 0 ? [x, q[1]] : [q[0], x]) as [number, number]) : q)) })
                          }}
                        />
                      </td>
                    ))}
                    <td>
                      <button
                        type="button"
                        aria-label={`Remove point ${i + 1}`}
                        className="rounded p-1 text-muted hover:text-danger"
                        onClick={() => put({ ...c, pts: c.pts.filter((_, j) => j !== i) })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={3} className="pt-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const last = c.pts[c.pts.length - 1] ?? [0, 0]
                        put({ ...c, pts: [...c.pts, [last[0] ? last[0] * 1.25 : 1, c.type === 'PUMP' ? last[1] * 0.8 : last[1] * 1.25 || 1]] })
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" /> Add a point
                    </Button>
                  </td>
                </tr>
              </tbody>
            </table>
            <CurveChart c={c} us={us} flow={(model.options.UNITS ?? 'GPM').toUpperCase()} />
          </div>
          {c.type === 'PUMP' && (
            <p className="m-0 mt-1 text-[11.5px] text-muted">
              {c.pts.length === 1
                ? 'One point: EPANET draws a full curve through it (shutoff at 4/3 of the head, zero head at twice the flow).'
                : c.pts.length === 3
                  ? 'Three points: EPANET fits a smooth curve through them.'
                  : 'EPANET joins the points with straight lines.'}
            </p>
          )}
          {probs.map((x) => (
            <p key={x} className="m-0 mt-1 flex items-center gap-1.5 text-[12px] text-danger">
              <AlertTriangle className="h-3.5 w-3.5" /> {x}
            </p>
          ))}
          {!use.get(c.id) && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-2"
              onClick={() => (
                save(
                  cs.filter((x) => x.id !== c.id),
                  `curve:${c.id}`,
                  `Curve ${c.id} removed`,
                ),
                setSel(null)
              )}
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete curve
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// ---- Controls and rules ----

function ControlsPage({ text, model, us, onChange }: { text: string; model: EpModel; us: boolean; onChange: (body: string) => void }) {
  const body = sectionBody(text, 'CONTROLS')
  const [asText, setAsText] = useState(false)
  const lines = body.split('\n').filter((l) => l.trim() && !l.trim().startsWith(';'))
  const rows = lines.map((l) => ({ raw: l.trim(), c: parseControl(l) }))
  const problems = checkControls(model, body, '')
  const write = (next: { raw: string; c: Control | null }[]) => onChange(next.map((r) => (r.c ? formatControl(r.c) : r.raw)).join('\n'))
  const set = (i: number, c: Control) => write(rows.map((r, k) => (k === i ? { raw: formatControl(c), c } : r)))
  const links = [...model.links.values()].filter((l) => l.kind !== 'pipe' || true).map((l) => l.id)
  const nodeUnit = (id: string) => (model.nodes.get(id)?.kind === 'tank' ? (us ? 'ft (level)' : 'm (level)') : us ? 'psi' : 'm')
  const inp = 'h-7 rounded-md border border-border-strong bg-elevated px-1.5 text-[12.5px]'
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <p className="m-0 flex-1 text-[12.5px] text-fg-soft">Simple controls open, close or set a link when a node’s level or pressure crosses a value, or at a time. For anything more, use Rules.</p>
        <Button variant="ghost" size="sm" onClick={() => setAsText((x) => !x)} aria-pressed={asText}>
          {asText ? 'Show as rows' : 'Edit as text'}
        </Button>
      </div>
      <datalist id="ep-setup-links">
        {links.map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
      <datalist id="ep-setup-nodes">
        {[...model.nodes.keys()].map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
      {asText ? (
        <textarea
          key={body}
          defaultValue={body}
          onBlur={(e) => e.target.value !== body && onChange(e.target.value)}
          spellCheck={false}
          rows={14}
          className="rounded-md border border-border-strong bg-elevated p-2 font-mono text-[12px]"
          aria-label="Controls text"
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {rows.length === 0 && <p className="m-0 text-[12.5px] text-muted">No controls.</p>}
          {rows.map((r, i) =>
            r.c ? (
              <div key={`${i}:${r.raw}`} className="flex flex-wrap items-center gap-1.5 rounded-md border border-border p-1.5 text-[12.5px]" data-testid="control-row">
                <span className="text-muted">Link</span>
                <input
                  list="ep-setup-links"
                  defaultValue={r.c.link}
                  onBlur={(e) => e.target.value !== r.c!.link && set(i, { ...r.c!, link: e.target.value.trim() })}
                  className={cn(inp, 'w-24')}
                  aria-label={`Control ${i + 1} link`}
                />
                <select
                  value={r.c.action === 'OPEN' || r.c.action === 'CLOSED' ? r.c.action : 'SET'}
                  onChange={(e) => set(i, { ...r.c!, action: e.target.value === 'SET' ? '1' : e.target.value })}
                  className={inp}
                  aria-label={`Control ${i + 1} action`}
                >
                  <option value="OPEN">opens</option>
                  <option value="CLOSED">closes</option>
                  <option value="SET">is set to</option>
                </select>
                {r.c.action !== 'OPEN' && r.c.action !== 'CLOSED' && (
                  <input
                    defaultValue={r.c.action}
                    onBlur={(e) => e.target.value !== r.c!.action && set(i, { ...r.c!, action: e.target.value.trim() })}
                    className={cn(inp, 'w-16')}
                    aria-label={`Control ${i + 1} setting`}
                  />
                )}
                <select
                  value={r.c.kind}
                  onChange={(e) =>
                    set(i, {
                      ...r.c!,
                      kind: e.target.value as Control['kind'],
                      node: r.c!.node ?? [...model.nodes.keys()][0],
                      rel: r.c!.rel ?? 'BELOW',
                      value: r.c!.value ?? 0,
                      time: r.c!.time ?? (e.target.value === 'clock' ? '6 AM' : '1'),
                    })
                  }
                  className={inp}
                  aria-label={`Control ${i + 1} when`}
                >
                  <option value="node">when node</option>
                  <option value="time">at hour of the run</option>
                  <option value="clock">at clock time</option>
                </select>
                {r.c.kind === 'node' ? (
                  <>
                    <input
                      list="ep-setup-nodes"
                      defaultValue={r.c.node}
                      onBlur={(e) => e.target.value !== r.c!.node && set(i, { ...r.c!, node: e.target.value.trim() })}
                      className={cn(inp, 'w-24')}
                      aria-label={`Control ${i + 1} node`}
                    />
                    <select value={r.c.rel} onChange={(e) => set(i, { ...r.c!, rel: e.target.value as 'ABOVE' | 'BELOW' })} className={inp} aria-label={`Control ${i + 1} above or below`}>
                      <option value="ABOVE">is above</option>
                      <option value="BELOW">is below</option>
                    </select>
                    <input
                      defaultValue={r.c.value}
                      onBlur={(e) => Number(e.target.value) !== r.c!.value && Number.isFinite(Number(e.target.value)) && set(i, { ...r.c!, value: Number(e.target.value) })}
                      className={cn(inp, 'w-16 text-right')}
                      aria-label={`Control ${i + 1} value`}
                    />
                    <span className="text-muted">{nodeUnit(r.c.node ?? '')}</span>
                  </>
                ) : (
                  <input
                    defaultValue={r.c.time}
                    onBlur={(e) => e.target.value !== r.c!.time && set(i, { ...r.c!, time: e.target.value.trim() })}
                    className={cn(inp, 'w-20')}
                    aria-label={`Control ${i + 1} time`}
                  />
                )}
                <span className="ml-auto truncate text-[11.5px] text-muted">{describeControl(r.c, { node: nodeUnit })}</span>
                <button type="button" aria-label={`Remove control ${i + 1}`} className="rounded p-1 text-muted hover:text-danger" onClick={() => write(rows.filter((_, k) => k !== i))}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div key={`${i}:${r.raw}`} className="flex items-center gap-2 rounded-md border border-dashed border-border p-1.5 font-mono text-[12px] text-fg-soft">
                <span className="flex-1">{r.raw}</span>
                <span className="font-sans text-[11px] text-muted">edit as text</span>
              </div>
            ),
          )}
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const link = [...model.links.values()].find((l) => l.kind === 'pump')?.id ?? links[0] ?? ''
                const tank = [...model.nodes.values()].find((n) => n.kind === 'tank')?.id ?? [...model.nodes.keys()][0] ?? ''
                write([...rows, { raw: '', c: { link, action: 'OPEN', kind: 'node', node: tank, rel: 'BELOW', value: 10 } }])
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add a control
            </Button>
          </div>
        </div>
      )}
      {problems.map((x) => (
        <p key={x} className="m-0 flex items-center gap-1.5 text-[12px] text-danger">
          <AlertTriangle className="h-3.5 w-3.5" /> {x}
        </p>
      ))}
    </div>
  )
}

const RULE_TEMPLATE = (pump: string, tank: string, n: number) =>
  `RULE ${n}\nIF TANK ${tank} LEVEL BELOW 10\nAND SYSTEM CLOCKTIME >= 6 AM\nTHEN PUMP ${pump} STATUS IS OPEN\nELSE PUMP ${pump} STATUS IS CLOSED\nPRIORITY 1`

function RulesPage({ text, model, onChange }: { text: string; model: EpModel; onChange: (body: string) => void }) {
  const body = sectionBody(text, 'RULES')
  const [val, setVal] = useState(body)
  useEffect(() => setVal(body), [body])
  const problems = checkControls(model, '', val)
  const count = (val.match(/^\s*RULE\s/gim) ?? []).length
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-[12.5px] text-fg-soft">
        Rules use IF, AND, OR, THEN, ELSE and PRIORITY lines. {count} rule{count === 1 ? '' : 's'}.
      </p>
      <textarea
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => val !== body && onChange(val)}
        spellCheck={false}
        rows={16}
        className="rounded-md border border-border-strong bg-elevated p-2 font-mono text-[12px]"
        aria-label="Rules text"
      />
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            const pump = [...model.links.values()].find((l) => l.kind === 'pump')?.id ?? 'PUMP1'
            const tank = [...model.nodes.values()].find((n) => n.kind === 'tank')?.id ?? 'TANK1'
            const next = `${val.trim() ? `${val.trimEnd()}\n\n` : ''}${RULE_TEMPLATE(pump, tank, count + 1)}`
            setVal(next)
            onChange(next)
          }}
        >
          <Plus className="h-3.5 w-3.5" /> Add a rule
        </Button>
      </div>
      {problems.length ? (
        problems.map((x) => (
          <p key={x} className="m-0 flex items-center gap-1.5 text-[12px] text-danger">
            <AlertTriangle className="h-3.5 w-3.5" /> {x}
          </p>
        ))
      ) : count ? (
        <p className="m-0 text-[12px] text-success">Every rule has an IF and a THEN, and every ID is in the model.</p>
      ) : null}
    </div>
  )
}

// ---- Units ----

function UnitsPage({ model, onConvert }: { model: EpModel; onConvert: (to: string) => void }) {
  const from = (model.options.UNITS ?? 'GPM').toUpperCase()
  const family = FLOW_US.includes(from) ? FLOW_US : FLOW_SI
  const [to, setTo] = useState(family.includes('CFS') && from !== 'CFS' ? 'CFS' : (family.find((u) => u !== from) ?? from))
  const f = flowFactor(from, to)
  return (
    <div className="flex max-w-[560px] flex-col gap-3 text-[12.5px]">
      <p className="m-0 text-fg-soft">
        This model’s flows are in <b>{from}</b>. Converting changes the units and every flow in the file with them: junction demands, extra demands, pump, efficiency and valve curves, flow control
        valve settings and emitter coefficients. Lengths, heads and pressures stay as they are.
      </p>
      <label className="flex items-center gap-2">
        <span className="text-fg-soft">Convert to</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} className="h-8 rounded-md border border-border-strong bg-elevated px-1.5" aria-label="Convert to">
          {family
            .filter((u) => u !== from)
            .map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
        </select>
        {f != null && (
          <span className="text-muted">
            1 {from} = {Number(f.toPrecision(5))} {to}
          </span>
        )}
      </label>
      <div>
        <Button onClick={() => onConvert(to)} disabled={to === from}>
          Convert the model to {to}
        </Button>
      </div>
      <p className="m-0 text-[11.5px] text-muted">
        Between US and metric units every length, diameter and elevation would change too, so that isn’t offered here. The viewer always shows US flows in cfs, whatever the file uses.
      </p>
    </div>
  )
}
