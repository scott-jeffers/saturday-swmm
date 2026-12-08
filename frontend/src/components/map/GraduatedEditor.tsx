/**
 * The "Graduated" half of a layer's colour options: which attribute, which ramp,
 * classes or a smooth gradient. Used for SWMM layers and GIS reference layers.
 */
import { cn } from '../../lib/cn'
import { defaultGraduated, GRAD_METHODS, GRAD_PALETTES, rampCss, type Graduated, type GradMethod, type LegendRow } from '../../lib/graduated'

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
      <label className="flex items-center gap-2">
        <span className="w-14 shrink-0">Ramp</span>
        <select className="field h-7 min-w-0 flex-1 py-0 text-[12px]" value={value.palette} onChange={(e) => set({ palette: e.target.value })} aria-label="Colour ramp">
          {GRAD_PALETTES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0" />
        <span className="h-3 min-w-0 flex-1 rounded-sm ring-1 ring-black/20" style={{ background: rampCss(value.palette, value.reverse) }} aria-hidden />
        <label className="inline-flex shrink-0 items-center gap-1">
          <input type="checkbox" className="h-3 w-3 accent-[var(--color-accent)]" checked={Boolean(value.reverse)} onChange={(e) => set({ reverse: e.target.checked })} />
          Flip
        </label>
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
