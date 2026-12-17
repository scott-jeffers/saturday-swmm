/**
 * The "Graduated" half of a layer's colour options: which attribute, which ramp,
 * classes or a smooth gradient. Used for SWMM layers and GIS reference layers.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../../lib/cn'
import { defaultGraduated, GRAD_METHODS, GRAD_PALETTES, rampCss, type Graduated, type GradMethod, type LegendRow } from '../../lib/graduated'

const RAMP_GROUPS: { kind: string; label: string }[] = [
  { kind: 'sequential', label: 'Low to high' },
  { kind: 'diverging', label: 'Two-sided (around a middle)' },
  { kind: 'traffic', label: 'Good to bad' },
]

/**
 * Pick a colour ramp from swatches, grouped low-to-high / two-sided / good-to-bad,
 * with Flip beside it. Shared by the SWMM and EPANET layer colour options.
 */
export function RampPicker({ palette, reverse, onChange, label = 'Colour ramp' }: { palette: string; reverse?: boolean; onChange: (p: { palette?: string; reverse?: boolean }) => void; label?: string }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ x: number; y: number; w: number; up: boolean } | null>(null)
  useEffect(() => {
    if (!open) return
    const r = btn.current?.getBoundingClientRect()
    if (r) {
      const up = r.bottom + 330 > window.innerHeight && r.top > 330
      setAt({ x: Math.min(r.left, window.innerWidth - 248), y: up ? r.top - 4 : r.bottom + 4, w: Math.max(r.width, 240), up })
    }
    const close = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  const current = GRAD_PALETTES.find((p) => p.id === palette)
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? palette}`}
        title={current?.label ?? palette}
        className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border border-border-strong bg-elevated px-1.5 text-left text-[12px] text-fg"
      >
        <span className="h-3 w-full min-w-0 flex-1 rounded-sm ring-1 ring-black/20" style={{ background: rampCss(palette, reverse) }} aria-hidden />
      </button>
      <label className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted">
        <input type="checkbox" className="h-3 w-3 accent-[var(--color-accent)]" checked={Boolean(reverse)} onChange={(e) => onChange({ reverse: e.target.checked })} />
        Flip
      </label>
      {open &&
        at &&
        createPortal(
          <div
            ref={pop}
            role="listbox"
            aria-label={label}
            className="fixed z-[70] max-h-[320px] overflow-y-auto rounded-lg border border-border bg-elevated p-1.5 shadow-lg"
            style={{ left: at.x, width: at.w, ...(at.up ? { bottom: window.innerHeight - at.y } : { top: at.y }) }}
          >
            {RAMP_GROUPS.map((g) => {
              const list = GRAD_PALETTES.filter((p) => p.kind === g.kind)
              if (!list.length) return null
              return (
                <div key={g.kind} className="mb-1 last:mb-0">
                  <div className="px-1 pb-0.5 pt-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">{g.label}</div>
                  {list.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="option"
                      aria-selected={p.id === palette}
                      onClick={() => {
                        onChange({ palette: p.id })
                        setOpen(false)
                      }}
                      className={cn('flex w-full items-center gap-2 rounded px-1 py-1 text-left text-[11.5px] hover:bg-fg/[0.06]', p.id === palette && 'bg-accent/10 font-medium')}
                    >
                      <span className="h-3 w-20 shrink-0 rounded-sm ring-1 ring-black/15" style={{ background: rampCss(p.id, reverse) }} aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{p.label}</span>
                    </button>
                  ))}
                </div>
              )
            })}
          </div>,
          document.body,
        )}
    </div>
  )
}

export type AttrOption = { key: string; label: string; group?: string; unit?: string }

const seg = (on: boolean) => cn('flex-1 rounded px-2 py-1 text-[11.5px] transition-colors', on ? 'bg-elevated font-medium text-fg shadow-sm' : 'text-muted hover:text-fg')

/** Single colour or graduated: the switch above a layer's colour options. */
export type ColourMode = 'single' | 'graduated'
/**
 * The value that follows the time bar (depth, flow or runoff): SWMM layers
 * start graduated on it.
 */
export const LIVE_ATTR = '@live'
/** How a layer is coloured: one colour, or graduated by a value. */
export function ColourModeSwitch({ mode, onSingle, onGraduated, disabled }: { mode: ColourMode; onSingle: () => void; onGraduated: () => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Colour" className="flex rounded-md bg-fg/[0.05] p-0.5">
      <button type="button" role="radio" aria-checked={mode === 'single'} className={seg(mode === 'single')} onClick={onSingle}>
        Single
      </button>
      <button type="button" role="radio" aria-checked={mode === 'graduated'} className={cn(seg(mode === 'graduated'), disabled && 'opacity-50')} onClick={onGraduated} disabled={disabled}>
        Graduated
      </button>
    </div>
  )
}

export function GraduatedEditor({
  value,
  options: given,
  onChange,
  widths,
  legend,
  unit,
  live,
}: {
  value: Graduated
  options: AttrOption[]
  onChange: (g: Graduated) => void
  widths?: boolean
  legend?: LegendRow[]
  unit?: string
  /** The time bar's value for this layer, e.g. "Depth": offered first. */
  live?: string
}) {
  const set = (patch: Partial<Graduated>) => onChange({ ...value, ...patch })
  const options: AttrOption[] = live ? [{ key: LIVE_ATTR, label: `${live} (time bar)`, group: 'Results as they play' }, ...given] : given
  const groups = [...new Set(options.map((o) => o.group ?? ''))]
  function valueSelect() {
    return (
      <label className="flex items-center gap-2">
          <span className="w-14 shrink-0">Value</span>
          <select className="field h-7 min-w-0 flex-1 py-0 text-[12px]" value={value.attr} onChange={(e) => set({ attr: e.target.value })} aria-label="Colour by">
            {!options.some((o) => o.key === value.attr) && <option value={value.attr}>{value.attr || 'Choose…'}</option>}
            {groups.map((g) =>
              g ? (
                <optgroup key={g} label={g}>
                  {options.filter((o) => (o.group ?? '') === g).map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                      {o.unit ? ` (${o.unit})` : ''}
                    </option>
                  ))}
                </optgroup>
              ) : (
                options.filter((o) => !o.group).map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))
              ),
            )}
          </select>
        </label>
    )
  }
  if (value.attr === LIVE_ATTR)
    return (
      <div className="space-y-2 text-[11px] text-muted">
        {valueSelect()}
        <p className="m-0">Follows the time bar, with the legend on the map. Without results, the layer uses its single colour.</p>
      </div>
    )
  return (
    <div className="space-y-2 text-[11px] text-muted">
      {valueSelect()}
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0">Ramp</span>
        <RampPicker palette={value.palette} reverse={value.reverse} onChange={set} />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0">Style</span>
        <div className="flex flex-1 rounded-md bg-fg/[0.05] p-0.5">
          <button type="button" className={seg(value.mode === 'classes')} aria-pressed={value.mode === 'classes'} onClick={() => set({ mode: 'classes' })}>
            Classes
          </button>
          <button type="button" className={seg(value.mode === 'continuous')} aria-pressed={value.mode === 'continuous'} onClick={() => set({ mode: 'continuous' })}>
            Gradient
          </button>
        </div>
      </div>
      {value.mode === 'classes' && (
        <div className="flex items-center gap-2">
          <select className="field h-7 w-[5.5rem] shrink-0 px-2 py-0 text-[12px]" value={value.classes} onChange={(e) => set({ classes: Number(e.target.value) })} aria-label="Number of classes">
            {[3, 4, 5, 6, 7, 8, 9].map((n) => (
              <option key={n} value={n}>
                {n} classes
              </option>
            ))}
          </select>
          <select className="field h-7 min-w-0 flex-1 py-0 text-[12px]" value={value.method} onChange={(e) => set({ method: e.target.value as GradMethod })} aria-label="Class breaks">
            {GRAD_METHODS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {widths && (
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0" />
          <input type="checkbox" className="h-3 w-3 accent-[var(--color-accent)]" checked={Boolean(value.widths)} onChange={(e) => set({ widths: e.target.checked })} />
          Wider lines for higher values
        </label>
      )}
      {legend && legend.length > 0 && <GradLegend rows={legend} unit={unit} />}
    </div>
  )
}

/** The classes (or gradient) as swatches and ranges, like a GIS layer tree. */
export function GradLegend({ rows, unit, className }: { rows: LegendRow[]; unit?: string; className?: string }) {
  return (
    <ul className={cn('m-0 list-none space-y-0.5 p-0', className)}>
      {rows.map((r, i) => (
        <li key={i} className="flex items-center gap-2 text-[11px] text-fg-soft">
          <span className={cn('h-2.5 shrink-0 rounded-[2px] ring-1 ring-black/20', r.color.startsWith('linear') ? 'w-12' : 'w-3.5')} style={{ background: r.color }} />
          <span className="tabular-nums">
            {r.label}
            {unit ? ` ${unit}` : ''}
          </span>
        </li>
      ))}
    </ul>
  )
}

export { defaultGraduated }
