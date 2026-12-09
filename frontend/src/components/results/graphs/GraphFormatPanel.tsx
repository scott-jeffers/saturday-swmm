/**
 * Format: a panel beside the chart, so changes show as you make them.
 * Series: colour, type (line, steps, area, bars), width, line style, markers,
 * show or hide, a pane of its own. Chart: titles, gridlines, legend, peak
 * labels, each axis's range, scale and title, your own lines and time marks,
 * and the export size.
 */
import { useState, type ReactNode } from 'react'
import { Plus, RotateCcw, X } from 'lucide-react'
import { cn } from '../../../lib/cn'
import {
  LINE_DASHES,
  MARKERS,
  newGraphId,
  PALETTE,
  SERIES_TYPES,
  TEXT_SIZES,
  type AxisFormat,
  type GraphFormat,
  type LegendPlace,
  type SeriesStyle,
  type TextSize,
} from '../../../lib/graphs'

export type FormatSeries = {
  /** Series key: what the style is kept under. */
  key: string
  label: string
  /** The colour drawn now, and the key a picked colour is kept under (the series, or a run). */
  color: string
  colorKey: string
  rain: boolean
}
export type FormatRun = { colorKey: string; label: string; color: string }
export type FormatPane = { key: string; title: string; rain: boolean }

const EXTRA = ['#1a1a1a', '#6b7280', '#0b5394', '#38761d', '#990000', '#e69138']
const SWATCHES = [...PALETTE, ...EXTRA]

const field = 'h-7 w-full rounded-md border border-border bg-bg px-2 text-[12.5px] text-fg outline-none placeholder:text-muted focus:border-accent/60'

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11.5px] font-medium text-fg-soft">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-muted">{hint}</span>}
    </div>
  )
}

function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T | undefined; options: { id: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-0.5 rounded-md border border-border p-0.5">
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          onClick={() => onChange(o.id)}
          className={cn('h-6 min-w-0 flex-1 rounded px-1.5 text-[11.5px]', value === o.id ? 'bg-fg/[0.1] font-medium text-fg' : 'text-muted hover:bg-fg/[0.05] hover:text-fg')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-fg-soft">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-accent)]" />
      {label}
    </label>
  )
}

function ColourPicker({ value, onPick, onReset, custom, label }: { value: string; onPick: (c: string) => void; onReset?: () => void; custom: boolean; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {SWATCHES.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`${label}: ${c}`}
          onClick={() => onPick(c)}
          className={cn('h-5 w-5 rounded border', value.toLowerCase() === c.toLowerCase() ? 'border-fg ring-1 ring-fg' : 'border-black/10')}
          style={{ background: c }}
        />
      ))}
      <label className="relative inline-flex h-5 cursor-pointer items-center gap-1 rounded border border-border px-1.5 text-[11px] text-fg-soft hover:bg-fg/[0.05]" title="Any colour">
        More…
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#888888'} onChange={(e) => onPick(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={`${label}: any colour`} />
      </label>
      {custom && onReset && (
        <button type="button" onClick={onReset} className="ml-1 text-[11px] text-accent-soft hover:underline">
          Automatic
        </button>
      )}
    </div>
  )
}

/** A number box that keeps what you type until it parses (blank = automatic). */
function NumBox({ value, onChange, placeholder, label, step }: { value: number | null | undefined; onChange: (v: number | null) => void; placeholder: string; label: string; step?: number }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <input
      type="number"
      inputMode="decimal"
      aria-label={label}
      step={step ?? 'any'}
      className={field}
      placeholder={placeholder}
      value={text ?? (value ?? '')}
      onChange={(e) => {
        setText(e.target.value)
        const t = e.target.value.trim()
        if (!t) onChange(null)
        else if (Number.isFinite(Number(t))) onChange(Number(t))
      }}
      onBlur={() => setText(null)}
    />
  )
}

export function GraphFormatPanel({
  tab,
  onTab,
  series,
  selected,
  onSelect,
  styleOf,
  onStyle,
  colorOverridden,
  onColor,
  runs,
  panes,
  format,
  onFormat,
  textSize,
  onTextSize,
  formatTime,
  parseTime,
  viewMid,
  onClose,
}: {
  tab: 'series' | 'chart'
  onTab: (t: 'series' | 'chart') => void
  series: FormatSeries[]
  selected: string | null
  onSelect: (key: string) => void
  styleOf: (key: string) => SeriesStyle
  onStyle: (key: string, patch: Partial<SeriesStyle> | null) => void
  colorOverridden: (colorKey: string) => boolean
  onColor: (colorKey: string, color: string | null) => void
  /** Colouring by run: the runs, each with its colour. Empty when colouring by series. */
  runs: FormatRun[]
  panes: FormatPane[]
  format: GraphFormat
  onFormat: (patch: Partial<GraphFormat>) => void
  textSize: TextSize
  onTextSize: (t: TextSize) => void
  /** Hours → the text shown and typed for a time mark. */
  formatTime: (x: number) => string
  parseTime: (s: string) => number | null
  /** The middle of the time shown: where a new mark goes. */
  viewMid: number | null
  onClose: () => void
}) {
  const cur = series.find((s) => s.key === selected) ?? series[0]
  const st = cur ? styleOf(cur.key) : {}
  const axes = format.axes ?? {}
  const setAxis = (key: string, patch: Partial<AxisFormat>) => {
    const next = { ...(axes[key] ?? {}), ...patch }
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false))
    const all = { ...axes }
    if (Object.keys(clean).length) all[key] = clean
    else delete all[key]
    onFormat({ axes: all })
  }
  const lines = format.lines ?? []
  const marks = format.marks ?? []
  const size = format.exportSize ?? { w: 6.5, h: 4, dpi: 300 }

  return (
    <aside aria-label="Format" className="flex max-h-full w-[19rem] shrink-0 flex-col overflow-hidden rounded-[var(--radius-panel)] border border-border bg-elevated">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        <Segmented
          label="Format"
          value={tab}
          onChange={onTab}
          options={[
            { id: 'series', label: 'Series' },
            { id: 'chart', label: 'Chart' },
          ]}
        />
        <button type="button" aria-label="Close format" onClick={onClose} className="ml-auto rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3">
        {tab === 'series' ? (
          !cur ? (
            <p className="m-0 text-[12.5px] text-muted">Add a series to style it.</p>
          ) : (
            <>
              <Row label="Series">
                <select aria-label="Series to format" className={field} value={cur.key} onChange={(e) => onSelect(e.target.value)}>
                  {series.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Row>
              {runs.length ? (
                <Row label="Colours" hint="Colours stand for the runs. Pick a colour for each run.">
                  {runs.map((r) => (
                    <div key={r.colorKey} className="flex flex-col gap-1">
                      <span className="text-[11.5px] text-fg-soft">{r.label}</span>
                      <ColourPicker label={`${r.label} colour`} value={r.color} custom={colorOverridden(r.colorKey)} onPick={(c) => onColor(r.colorKey, c)} onReset={() => onColor(r.colorKey, null)} />
                    </div>
                  ))}
                </Row>
              ) : (
                <Row label="Colour">
                  <ColourPicker label="Colour" value={cur.color} custom={colorOverridden(cur.colorKey)} onPick={(c) => onColor(cur.colorKey, c)} onReset={() => onColor(cur.colorKey, null)} />
                </Row>
              )}
              <Row label="Draw as">
                <Segmented label="Draw as" value={st.type ?? (cur.rain ? 'area' : 'line')} onChange={(v) => onStyle(cur.key, { type: v })} options={SERIES_TYPES.map((t) => ({ id: t.id, label: t.label }))} />
              </Row>
              <Row label="Line width">
                <Segmented
                  label="Line width"
                  value={st.width ?? (cur.rain ? 1 : 1.8)}
                  onChange={(v) => onStyle(cur.key, { width: v })}
                  options={[1, 1.8, 2.5, 3.5, 5].map((w) => ({
                    id: w,
                    title: `${w} px`,
                    label: (
                      <svg width="24" height="10" aria-hidden className="mx-auto">
                        <line x1="1" x2="23" y1="5" y2="5" stroke="currentColor" strokeWidth={w} strokeLinecap="round" />
                      </svg>
                    ),
                  }))}
                />
              </Row>
              <Row label="Line style">
                <Segmented
                  label="Line style"
                  value={st.dash ?? ('auto' as const)}
                  onChange={(v) => onStyle(cur.key, { dash: v === 'auto' ? undefined : v })}
                  options={[
                    { id: 'auto' as const, label: 'Auto', title: 'Automatic: runs or series told apart by line style' },
                    ...LINE_DASHES.map((d) => ({
                      id: d.id,
                      title: d.label,
                      label: (
                        <svg width="26" height="8" aria-hidden className="mx-auto">
                          <line x1="1" x2="25" y1="4" y2="4" stroke="currentColor" strokeWidth={2} strokeDasharray={d.id === 'solid' ? undefined : d.id === 'dash' ? '6 3' : d.id === 'dot' ? '1.5 2.5' : '6 2.5 1.5 2.5'} />
                        </svg>
                      ),
                    })),
                  ]}
                />
              </Row>
              <Row label="Markers">
                <Segmented
                  label="Markers"
                  value={st.marker ?? 'none'}
                  onChange={(v) => onStyle(cur.key, { marker: v })}
                  options={MARKERS.map((m) => ({
                    id: m.id,
                    title: m.label,
                    label:
                      m.id === 'none' ? (
                        'None'
                      ) : (
                        <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden className="mx-auto">
                          {m.id === 'circle' && <circle r="4" fill="currentColor" />}
                          {m.id === 'square' && <rect x="-3.6" y="-3.6" width="7.2" height="7.2" fill="currentColor" />}
                          {m.id === 'triangle' && <path d="M0 -4.6L4.4 3.2L-4.4 3.2Z" fill="currentColor" />}
                          {m.id === 'diamond' && <path d="M0 -5L4.3 0L0 5L-4.3 0Z" fill="currentColor" />}
                        </svg>
                      ),
                  }))}
                />
              </Row>
              <div className="flex flex-col gap-2">
                <Toggle label="Show on the chart" checked={!st.hidden} onChange={(v) => onStyle(cur.key, { hidden: !v })} />
                <Toggle label="Own pane, with its own y-axis" checked={Boolean(st.ownPane)} onChange={(v) => onStyle(cur.key, { ownPane: v })} />
                <span className="-mt-1 pl-[22px] text-[11px] text-muted">For a small series next to a large one in the same unit.</span>
              </div>
              <button type="button" onClick={() => onStyle(cur.key, null)} className="inline-flex items-center gap-1.5 self-start text-[12px] text-accent-soft hover:underline">
                <RotateCcw className="h-3 w-3" /> Reset this series
              </button>
            </>
          )
        ) : (
          <>
            <Row label="Title" hint="On exports. Blank: the graph's name.">
              <input className={field} value={format.title ?? ''} placeholder="Graph name" onChange={(e) => onFormat({ title: e.target.value || undefined })} aria-label="Title" />
            </Row>
            <Row label="Subtitle" hint="Blank: the model, runs, storm and time shown.">
              <input className={field} value={format.subtitle ?? ''} placeholder="Automatic" onChange={(e) => onFormat({ subtitle: e.target.value || undefined })} aria-label="Subtitle" />
            </Row>
            <Row label="Text size">
              <Segmented label="Text size" value={textSize} onChange={onTextSize} options={TEXT_SIZES.map((t) => ({ id: t.id, label: t.label.replace('Extra large', 'XL') }))} />
            </Row>
            <Row label="Gridlines">
              <Segmented
                label="Gridlines"
                value={format.grid ?? 'y'}
                onChange={(v) => onFormat({ grid: v === 'y' ? undefined : v })}
                options={[
                  { id: 'y', label: 'Across' },
                  { id: 'both', label: 'Both' },
                  { id: 'none', label: 'None' },
                ]}
              />
            </Row>
            <Row label="Legend on exports" hint="On screen, the table under the chart is the legend.">
              <Segmented<LegendPlace>
                label="Legend on exports"
                value={format.legend ?? 'top'}
                onChange={(v) => onFormat({ legend: v === 'top' ? undefined : v })}
                options={[
                  { id: 'top', label: 'Top' },
                  { id: 'right', label: 'Right' },
                  { id: 'bottom', label: 'Bottom' },
                  { id: 'none', label: 'None' },
                ]}
              />
            </Row>
            <Toggle label="Label the peaks" checked={format.peaks ?? true} onChange={(v) => onFormat({ peaks: v ? undefined : false })} />

            <div className="flex flex-col gap-3">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted">Axes</span>
              {panes.map((p) => {
                const a = axes[p.key] ?? {}
                return (
                  <div key={p.key} className="flex flex-col gap-1.5 rounded-md border border-border p-2">
                    <input className={field} value={a.label ?? ''} placeholder={p.title} onChange={(e) => setAxis(p.key, { label: e.target.value || undefined })} aria-label={`${p.title} axis title`} />
                    <div className="grid grid-cols-2 gap-1.5">
                      <NumBox label={`${p.title} minimum`} placeholder="Min: auto" value={a.min} onChange={(v) => setAxis(p.key, { min: v })} />
                      <NumBox label={`${p.title} maximum`} placeholder="Max: auto" value={a.max} onChange={(v) => setAxis(p.key, { max: v })} />
                    </div>
                    {!p.rain && <Toggle label="Log scale" checked={Boolean(a.log)} onChange={(v) => setAxis(p.key, { log: v })} />}
                  </div>
                )
              })}
              <Row label="Time axis title">
                <input className={field} value={format.xLabel ?? ''} placeholder="Automatic" onChange={(e) => onFormat({ xLabel: e.target.value || undefined })} aria-label="Time axis title" />
              </Row>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted">Your lines</span>
              {lines.map((l) => (
                <div key={l.id} className="flex flex-col gap-1.5 rounded-md border border-border p-2">
                  <div className="flex items-center gap-1.5">
                    <select aria-label="Pane" className={field} value={l.pane} onChange={(e) => onFormat({ lines: lines.map((x) => (x.id === l.id ? { ...x, pane: e.target.value } : x)) })}>
                      {panes.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                    <button type="button" aria-label="Remove line" onClick={() => onFormat({ lines: lines.filter((x) => x.id !== l.id) })} className="rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-[5rem_1fr_auto] gap-1.5">
                    <NumBox label="Value" placeholder="Value" value={l.value} onChange={(v) => v != null && onFormat({ lines: lines.map((x) => (x.id === l.id ? { ...x, value: v } : x)) })} />
                    <input className={field} value={l.label} placeholder="Label" aria-label="Line label" onChange={(e) => onFormat({ lines: lines.map((x) => (x.id === l.id ? { ...x, label: e.target.value } : x)) })} />
                    <label className="relative h-7 w-7 cursor-pointer rounded-md border border-border" style={{ background: l.color ?? '#c0392b' }} title="Colour">
                      <input type="color" aria-label="Line colour" value={l.color ?? '#c0392b'} onChange={(e) => onFormat({ lines: lines.map((x) => (x.id === l.id ? { ...x, color: e.target.value } : x)) })} className="absolute inset-0 cursor-pointer opacity-0" />
                    </label>
                  </div>
                </div>
              ))}
              {panes.length > 0 && (
                <button type="button" onClick={() => onFormat({ lines: [...lines, { id: newGraphId(), pane: panes.find((p) => !p.rain)?.key ?? panes[0]!.key, value: 0, label: '', color: '#c0392b' }] })} className="inline-flex items-center gap-1.5 self-start text-[12px] text-accent-soft hover:underline">
                  <Plus className="h-3 w-3" /> Add a line at a value
                </button>
              )}
              {marks.map((m) => (
                <div key={m.id} className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5">
                  <TimeBox value={m.x} format={formatTime} parse={parseTime} onChange={(x) => onFormat({ marks: marks.map((k) => (k.id === m.id ? { ...k, x } : k)) })} />
                  <input className={field} value={m.label} placeholder="Label" aria-label="Mark label" onChange={(e) => onFormat({ marks: marks.map((k) => (k.id === m.id ? { ...k, label: e.target.value } : k)) })} />
                  <button type="button" aria-label="Remove mark" onClick={() => onFormat({ marks: marks.filter((k) => k.id !== m.id) })} className="rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {viewMid != null && (
                <button type="button" onClick={() => onFormat({ marks: [...marks, { id: newGraphId(), x: viewMid, label: '' }] })} className="inline-flex items-center gap-1.5 self-start text-[12px] text-accent-soft hover:underline">
                  <Plus className="h-3 w-3" /> Add a mark at a time
                </button>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted">Export size</span>
              <div className="grid grid-cols-3 gap-1.5">
                <label className="flex flex-col gap-0.5 text-[11px] text-muted">
                  Width (in)
                  <NumBox label="Export width in inches" placeholder="6.5" value={size.w} step={0.5} onChange={(v) => v && v >= 2 && v <= 40 && onFormat({ exportSize: { ...size, w: v } })} />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] text-muted">
                  Height (in)
                  <NumBox label="Export height in inches" placeholder="4" value={size.h} step={0.5} onChange={(v) => v && v >= 1.5 && v <= 30 && onFormat({ exportSize: { ...size, h: v } })} />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] text-muted">
                  DPI
                  <select aria-label="Export resolution" className={field} value={size.dpi} onChange={(e) => onFormat({ exportSize: { ...size, dpi: Number(e.target.value) } })}>
                    {[96, 150, 200, 300, 600].map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <span className="text-[11px] text-muted">
                Report figure: {Math.round(size.w * size.dpi)} × {Math.round(size.h * size.dpi)} px.
                {format.exportSize && (
                  <button type="button" className="ml-1.5 text-accent-soft hover:underline" onClick={() => onFormat({ exportSize: undefined })}>
                    Reset
                  </button>
                )}
              </span>
            </div>
          </>
        )}
      </div>
    </aside>
  )
}

function TimeBox({ value, format, parse, onChange }: { value: number; format: (x: number) => string; parse: (s: string) => number | null; onChange: (x: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const bad = text != null && parse(text) == null
  return (
    <input
      aria-label="Mark time"
      className={cn(field, bad && 'border-danger')}
      value={text ?? format(value)}
      onChange={(e) => {
        setText(e.target.value)
        const x = parse(e.target.value)
        if (x != null) onChange(x)
      }}
      onBlur={() => setText(null)}
      title="Date and time (Jun 1 12:30), or hours since the start (12.5)"
    />
  )
}
