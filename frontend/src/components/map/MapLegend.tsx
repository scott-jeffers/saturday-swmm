import { useEffect, useState, type ReactNode } from 'react'
import { ListTree, Minus } from 'lucide-react'
import { setPref, usePref } from '../../lib/prefs'
import { ELEMENT_COLOR } from '../../lib/elementColors'
import {
  linkFlowCssGradient,
  meshDepthCssGradient,
  nodeDepthCssGradient,
  runoffCssGradient,
  NODE_DEPTH_COLORS,
} from '../../lib/resultsSymbology'
import type { ReliefFit } from './layers/colorRelief'
import { ReliefScale } from './ReliefScale'

type GroundLegend = { gradient: string; range: [number, number]; feet: boolean; fit: ReliefFit }

/** The terrain shading's colours, when the ground is coloured by height. */
function GroundSection({ ground, last }: { ground: GroundLegend; last?: boolean }) {
  return (
    <div className={last ? '' : 'mb-3 border-b border-border pb-3'}>
      <div className="mb-1 text-muted">Ground elevation{ground.fit === 'view' ? ' (in view)' : ''}</div>
      <ReliefScale gradient={ground.gradient} range={ground.range} feet={ground.feet} fit={ground.fit} />
    </div>
  )
}

type LegendKey = 'depthMax' | 'flowMax' | 'runoffMax' | 'twodDepthMax'

function LegendMaxControl({
  value,
  autoValue,
  digits,
  overridden,
  onCommit,
  onReset,
}: {
  value: number
  autoValue: number
  digits: number
  overridden: boolean
  onCommit: (v: number) => void
  onReset: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value.toFixed(digits))

  useEffect(() => {
    if (!editing) setDraft(value.toFixed(digits))
  }, [value, digits, editing])

  if (editing) {
    return (
      <span className="inline-flex items-center gap-1">
        <input
          type="number"
          step="any"
          min={0}
          autoFocus
          className="w-16 rounded border border-border bg-surface px-1 py-0.5 text-[10px] text-fg"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const n = Number(draft)
            setEditing(false)
            if (Number.isFinite(n) && n > 0) onCommit(n)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const n = Number(draft)
              setEditing(false)
              if (Number.isFinite(n) && n > 0) onCommit(n)
            } else if (e.key === 'Escape') {
              setEditing(false)
              setDraft(value.toFixed(digits))
            }
          }}
        />
      </span>
    )
  }

  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        title="Click to set scale max"
        className={`rounded px-0.5 hover:bg-border/40 hover:text-fg ${
          overridden ? 'font-medium text-[var(--color-accent)]' : ''
        }`}
        onClick={() => setEditing(true)}
      >
        {value.toFixed(digits)}
      </button>
      {overridden && (
        <button
          type="button"
          title={`Reset to auto (${autoValue.toFixed(digits)})`}
          className="text-[9px] text-muted underline hover:text-fg"
          onClick={onReset}
        >
          auto
        </button>
      )}
    </span>
  )
}

type Shape = 'dot' | 'triangle' | 'square' | 'line' | 'area'
/** Every kind of element the map draws, keyed by the network's count names. */
const ELEMENT_KINDS: [string, string, string, Shape][] = [
  ['junctions', 'Junction', ELEMENT_COLOR.junction, 'dot'],
  ['outfalls', 'Outfall', ELEMENT_COLOR.outfall, 'triangle'],
  ['storage', 'Storage', ELEMENT_COLOR.storage, 'square'],
  ['conduits', 'Conduit', ELEMENT_COLOR.conduit, 'line'],
  ['pumps', 'Pump', ELEMENT_COLOR.pump, 'line'],
  ['orifices', 'Orifice', ELEMENT_COLOR.orifice, 'line'],
  ['weirs', 'Weir', ELEMENT_COLOR.weir, 'line'],
  ['outlets', 'Outlet', ELEMENT_COLOR.outlet, 'line'],
  ['subcatchments', 'Subcatchment', ELEMENT_COLOR.subcatchment, 'area'],
]

function Swatch({ shape, color }: { shape: Shape; color: string }) {
  if (shape === 'line') return <span aria-hidden className="h-0.5 w-4 shrink-0 rounded-full" style={{ background: color }} />
  if (shape === 'triangle')
    return (
      <svg aria-hidden viewBox="0 0 10 10" className="h-2.5 w-4 shrink-0">
        <path d="M5 0.5 L9.5 9.5 L0.5 9.5 Z" fill={color} />
      </svg>
    )
  const box = shape === 'dot' ? 'h-2.5 w-2.5 rounded-full' : shape === 'square' ? 'h-2.5 w-2.5 rounded-[2px]' : 'h-2.5 w-3.5 rounded-[2px] border'
  return (
    <span className="flex w-4 shrink-0 justify-center" aria-hidden>
      <span className={box} style={shape === 'area' ? { background: `${color}55`, borderColor: color } : { background: color }} />
    </span>
  )
}

/**
 * Legend frame with a minimise button in its title row. Minimised, it shrinks
 * to a small "Legend" pill in the same corner. Remembered between sessions.
 */
export function LegendShell({
  title,
  width,
  chip = 'Legend',
  prefKey = 'legend-folded',
  children,
}: {
  title: string
  width: string
  /** Text on the minimised pill. */
  chip?: string
  /** Remembered folded/open setting; each legend can keep its own. */
  prefKey?: string
  children: ReactNode
}) {
  // Folded until asked for, so it doesn't cover the map.
  const collapsed = usePref(prefKey, '1') === '1'
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setPref(prefKey, '0')}
        data-map-legend className="map-overlay absolute bottom-[var(--map-dock-h,0.75rem)] right-inset-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-fg-soft hover:text-fg"
        aria-label={`Show ${title.toLowerCase()}`}
        title={`Show ${title.toLowerCase()}`}
      >
        <ListTree className="h-3.5 w-3.5" /> {chip}
      </button>
    )
  }
  return (
    <div data-map-legend className={`map-overlay absolute bottom-[var(--map-dock-h,0.75rem)] right-inset-3 z-10 ${width} p-3 text-xs`}>
      <div className="mb-2 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-fg-soft">{title}</span>
        <button
          type="button"
          onClick={() => setPref(prefKey, '1')}
          className="-m-1 rounded p-1 text-muted hover:bg-fg/5 hover:text-fg"
          aria-label="Minimise legend"
          title="Minimise legend"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
      </div>
      {children}
    </div>
  )
}

export function MapLegend({
  depthMax,
  flowMax,
  runoffMax,
  hasSnapshot,
  resultsSymbology,
  twodDepthMax,
  show2dDepth,
  twodLegend,
  autoDepthMax,
  autoFlowMax,
  autoRunoffMax,
  units,
  autoTwodDepthMax,
  overrides = {},
  onOverrideChange,
  counts,
  hideElementTypes = false,
  ground,
  when,
}: {
  /** What moment the colours show, e.g. "At Jun 1, 12:35" or "Highest of the run". */
  when?: string
  depthMax: number
  flowMax: number
  runoffMax: number
  hasSnapshot: boolean
  resultsSymbology: boolean
  twodDepthMax?: number
  show2dDepth?: boolean
  /** The 2D surface shows a groundwater variable instead of flood depth. */
  twodLegend?: { label: string; unit: string; gradient: string; zeroLabel?: string; classes?: { label: string; hint: string; color: string }[] }
  autoDepthMax?: number
  autoFlowMax?: number
  autoRunoffMax?: number
  autoTwodDepthMax?: number
  overrides?: Partial<Record<LegendKey, number>>
  onOverrideChange?: (key: LegendKey, value: number | null) => void
  /** Object counts from the network: types the model doesn't have are hidden. */
  counts?: Record<string, number>
  /** The docked Layers panel already shows the element types, so the legend leaves them out. */
  hideElementTypes?: boolean
  /** Display units, e.g. { len: 'ft', flow: 'cfs' }. */
  units?: { len: string; flow: string }
  /** Terrain shading coloured by height: its scale. */
  ground?: GroundLegend
}) {
  if (!resultsSymbology) {
    if (hideElementTypes) {
      if (!ground) return null
      return (
        <LegendShell title="Legend" width="w-44">
          <GroundSection ground={ground} last />
        </LegendShell>
      )
    }
    return (
      <LegendShell title="Element types" width="w-44">
        {ground && <GroundSection ground={ground} />}
        <div className="space-y-1.5 text-muted">
          {ELEMENT_KINDS.filter(([key]) => !counts || (counts[key] ?? 0) > 0).map(([key, label, color, shape]) => (
            <div key={key} className="flex items-center gap-2">
              <Swatch shape={shape} color={color} />
              {label}
              {counts?.[key] != null && <span className="ml-auto tabular-nums">{counts[key]}</span>}
            </div>
          ))}
        </div>
        {hasSnapshot && (
          <p className="mt-2 border-t border-border pt-2 text-[10px] text-muted">
            Switch to Results colors to show depth / flow.
          </p>
        )}
      </LegendShell>
    )
  }

  if (!hasSnapshot) {
    return (
      <div data-map-legend className="absolute bottom-[var(--map-dock-h,0.75rem)] right-inset-3 z-10 map-overlay px-3 py-2 text-xs text-muted">
        No results yet — run a simulation
      </div>
    )
  }

  const setMax = (key: LegendKey, value: number | null) => {
    onOverrideChange?.(key, value)
  }

  return (
    <LegendShell title={when ?? 'Results'} width="w-52">
      {ground && <GroundSection ground={ground} />}
      {show2dDepth && twodDepthMax != null && (
        <>
          <div className="mb-1 text-muted">
            {twodLegend ? `${twodLegend.label}${twodLegend.unit ? ` (${twodLegend.unit})` : ''}` : `2D depth${units ? ` (${units.len})` : ''}`}
          </div>
          {twodLegend?.classes ? (
            <ul className="mb-3 space-y-0.5 text-[10px] text-muted">
              {twodLegend.classes.map((c) => (
                <li key={c.label} className="flex items-center gap-1.5">
                  <span className="h-2.5 w-3 shrink-0 rounded-[2px]" style={{ background: c.color }} />
                  <span className="text-fg-soft">{c.label}</span>
                  <span className="truncate" title={c.hint}>{c.hint}</span>
                </li>
              ))}
            </ul>
          ) : (<>
          <div
            className="mb-2 h-2 rounded-full"
            style={{ background: twodLegend?.gradient ?? meshDepthCssGradient() }}
          />
          <div className="mb-3 flex justify-between text-[10px] text-muted">
            <span>{twodLegend?.zeroLabel ?? '0'}</span>
            <LegendMaxControl
              value={twodDepthMax}
              autoValue={autoTwodDepthMax ?? twodDepthMax}
              digits={3}
              overridden={overrides.twodDepthMax != null}
              onCommit={(v) => setMax('twodDepthMax', v)}
              onReset={() => setMax('twodDepthMax', null)}
            />
          </div>
          </>)}
        </>
      )}
      <div className="mb-1 text-muted">Manhole depth{units ? ` (${units.len})` : ''}</div>
      <div className="mb-2 flex h-3 items-center justify-between" style={{ background: `${nodeDepthCssGradient()} center / 100% 3px no-repeat` }} aria-hidden>
        {[5, 6, 7, 8, 10].map((d, i) => (
          <span key={i} className="rounded-full border border-white" style={{ width: d, height: d, background: i < 2 ? NODE_DEPTH_COLORS.zero : i === 2 ? NODE_DEPTH_COLORS.q25 : i === 3 ? NODE_DEPTH_COLORS.q60 : NODE_DEPTH_COLORS.max }} />
        ))}
      </div>
      <div className="mb-3 flex justify-between text-[10px] text-muted">
        <span>0</span>
        <LegendMaxControl
          value={depthMax}
          autoValue={autoDepthMax ?? depthMax}
          digits={2}
          overridden={overrides.depthMax != null}
          onCommit={(v) => setMax('depthMax', v)}
          onReset={() => setMax('depthMax', null)}
        />
      </div>
      <div className="mb-1 text-muted">Pipe flow{units ? ` (${units.flow})` : ''}</div>
      <div
        className="mb-2 h-2.5"
        style={{ background: linkFlowCssGradient(), clipPath: 'polygon(0 45%, 100% 0, 100% 100%, 0 55%)' }}
        aria-hidden
      />
      <div className="mb-3 flex justify-between text-[10px] text-muted">
        <span>0</span>
        <LegendMaxControl
          value={flowMax}
          autoValue={autoFlowMax ?? flowMax}
          digits={2}
          overridden={overrides.flowMax != null}
          onCommit={(v) => setMax('flowMax', v)}
          onReset={() => setMax('flowMax', null)}
        />
      </div>
      <div className="mb-1 text-muted">Subcatchment runoff</div>
      <div
        className="mb-2 h-2 rounded-full"
        style={{ background: runoffCssGradient() }}
      />
      <div className="mb-2 flex justify-between text-[10px] text-muted">
        <span>0</span>
        <LegendMaxControl
          value={runoffMax}
          autoValue={autoRunoffMax ?? runoffMax}
          digits={2}
          overridden={overrides.runoffMax != null}
          onCommit={(v) => setMax('runoffMax', v)}
          onReset={() => setMax('runoffMax', null)}
        />
      </div>
      <p className="text-[10px] text-muted">Click a top value to set the colour scale.</p>
    </LegendShell>
  )
}
