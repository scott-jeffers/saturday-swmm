/**
 * The Series & curves section list, styled like Rainfall's and Water quality's:
 * a column of groups on wide screens, a row of tabs on narrow ones. Curves are
 * listed by kind, so each kind of curve is its own section.
 */
import { Activity, CalendarClock, Cylinder, Dam, Droplets, Fan, Gauge, Shapes, SlidersHorizontal, Spline, Split, Waves, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'
import { sideItemClass } from '../AppLifecycle'

export type CurveKind = 'storage' | 'pump' | 'rating' | 'diversion' | 'tidal' | 'control' | 'shape' | 'weir' | 'other'
export type SeriesView = 'series' | 'patterns' | CurveKind | 'dwf' | 'rdii'

/** Each kind of curve, the SWMM types it holds, and one line on what it's for. */
export const CURVE_KINDS: { id: CurveKind; label: string; one: string; types: string[]; icon: LucideIcon; blurb: string }[] = [
  { id: 'storage', label: 'Storage', one: 'storage curve', types: ['STORAGE'], icon: Cylinder, blurb: 'A storage unit’s surface area at each depth.' },
  { id: 'pump', label: 'Pump', one: 'pump curve', types: ['PUMP1', 'PUMP2', 'PUMP3', 'PUMP4', 'PUMP5'], icon: Fan, blurb: 'A pump’s flow against wet well volume, inlet depth or head.' },
  { id: 'rating', label: 'Rating', one: 'rating curve', types: ['RATING'], icon: Gauge, blurb: 'An outlet’s flow for the head across it.' },
  { id: 'diversion', label: 'Diversion', one: 'diversion curve', types: ['DIVERSION'], icon: Split, blurb: 'How much of a flow divider’s inflow is diverted.' },
  { id: 'tidal', label: 'Tidal', one: 'tidal curve', types: ['TIDAL'], icon: Waves, blurb: 'An outfall’s water level over a day.' },
  { id: 'control', label: 'Control', one: 'control curve', types: ['CONTROL'], icon: SlidersHorizontal, blurb: 'A setting looked up from a value, for control rules and LID underdrains.' },
  { id: 'shape', label: 'Shape', one: 'shape curve', types: ['SHAPE'], icon: Shapes, blurb: 'A custom cross-section’s width at each height.' },
  { id: 'weir', label: 'Weir', one: 'weir curve', types: ['WEIR'], icon: Dam, blurb: 'A weir’s discharge coefficient as the head changes.' },
  { id: 'other', label: 'Other', one: 'curve', types: [], icon: Spline, blurb: 'Curves with a type SWMM 5.2 doesn’t list.' },
]

export function curveKindOf(type: string): CurveKind {
  const t = (type || 'STORAGE').toUpperCase()
  return CURVE_KINDS.find((k) => k.types.includes(t))?.id ?? 'other'
}

type Item = { id: SeriesView; label: string; icon: LucideIcon; tone: string }
const GROUPS: { label: string; items: Item[] }[] = [
  {
    label: 'Over time',
    items: [
      { id: 'series', label: 'Time series', icon: Activity, tone: 'text-ic-rain' },
      { id: 'patterns', label: 'Time patterns', icon: CalendarClock, tone: 'text-ic-scen' },
    ],
  },
  { label: 'Curves', items: CURVE_KINDS.map((k) => ({ id: k.id, label: k.label, icon: k.icon, tone: 'text-ic-data' })) },
  {
    label: 'Sewer flows',
    items: [
      { id: 'dwf', label: 'Dry-weather flow', icon: Droplets, tone: 'text-ic-water' },
      { id: 'rdii', label: 'Unit hydrographs', icon: Waves, tone: 'text-ic-water' },
    ],
  },
]
export const VIEW_LABEL: Record<SeriesView, string> = Object.fromEntries(GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.id === 'rdii' ? 'Unit hydrographs (RDII)' : CURVE_KINDS.some((k) => k.id === i.id) ? `${i.label} curves` : i.label]))) as Record<SeriesView, string>
export const isView = (v: string | null): v is SeriesView => GROUPS.some((g) => g.items.some((i) => i.id === v))

export function SeriesNav({ view, onChange, counts }: { view: SeriesView; onChange: (v: SeriesView) => void; counts: Record<SeriesView, number> }) {
  // "Other" only shows when the model has such curves.
  const shown = (i: Item) => i.id !== 'other' || counts.other > 0 || view === 'other'
  const item = (v: Item, compact = false) => {
    const Icon = v.icon
    const on = v.id === view
    return (
      <button key={v.id} type="button" aria-current={on ? 'page' : undefined} onClick={() => onChange(v.id)} className={cn(sideItemClass(true, on), compact && 'w-auto shrink-0')}>
        {on && !compact && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
        <Icon className={cn('h-4 w-4 shrink-0', v.tone)} strokeWidth={on ? 2.2 : 1.9} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">{compact && CURVE_KINDS.some((k) => k.id === v.id) ? `${v.label} curves` : v.label}</span>
        <span className="text-[11.5px] tabular-nums text-muted">{counts[v.id]}</span>
      </button>
    )
  }
  return (
    <>
      <nav aria-label="Series and curves" className="print-hidden hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-elevated px-2 py-3 md:flex">
        {GROUPS.map((g, i) => (
          <div key={g.label} className="flex flex-col gap-0.5">
            <div className={cn('px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted', i > 0 && 'pt-4')}>{g.label}</div>
            {g.items.filter(shown).map((v) => item(v))}
          </div>
        ))}
      </nav>
      <nav aria-label="Series and curves" className="print-hidden flex gap-1 overflow-x-auto border-b border-border bg-elevated px-3 py-1.5 md:hidden">
        {GROUPS.flatMap((g) => g.items.filter(shown)).map((v) => item(v, true))}
      </nav>
    </>
  )
}
