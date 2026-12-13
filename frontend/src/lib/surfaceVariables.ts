/**
 * What the 2D surface colours show. Flood depth is the default; the groundwater
 * variables come from OpenSWMM 6's aquifer under the mesh ([2D_AQUIFER]), and water
 * quality from its 2D transport ([POLLUTANTS] carried on the mesh). Each is only
 * offered when the run wrote it.
 */

import { MESH_DEPTH_COLORS } from './resultsSymbology'

export type SurfaceVariable = 'depth' | 'speed' | 'dv' | 'hazard' | 'gw_depth' | 'gw_rise' | 'gw_dunne' | 'gw_infil' | 'wq'

export type PaletteStop = { t: number; c: string }

export type SurfaceVariableInfo = {
  id: SurfaceVariable
  /** Menu and legend name. */
  label: string
  /** One line under the menu. */
  hint: string
  /** Colour stops from 0 to the legend max. */
  stops: PaletteStop[]
  /** Legend's low-end label, when 0 needs words. */
  zeroLabel?: string
  /** A fixed scale top (classes), instead of the run's largest value. */
  fixedMax?: number
  /** Named classes for the legend, value 1, 2, … in order. */
  classes?: { label: string; hint: string; color: string }[]
  /**
   * Coloured on a log scale over this many powers of ten below the legend max: the stops
   * sit at max x 10^-n ... max (linear within each decade), and the legend max snaps up to
   * a power of ten.
   */
  logDecades?: number
}

/** AIDR (2017) flood hazard classes: who and what the water is unsafe for. */
export const HAZARD_CLASSES = [
  { label: 'H1', hint: 'Generally safe', color: '#86efac' },
  { label: 'H2', hint: 'Unsafe for small cars', color: '#fde047' },
  { label: 'H3', hint: 'Unsafe for cars, children and the elderly', color: '#fb923c' },
  { label: 'H4', hint: 'Unsafe for cars and people', color: '#ef4444' },
  { label: 'H5', hint: 'Unsafe for people; buildings can be damaged', color: '#b91c1c' },
  { label: 'H6', hint: 'Unsafe for people; buildings can fail', color: '#581c87' },
]

/** Stops at max x 10^-n ... max for a log-scaled variable, transparent below the lowest. */
function logStops(colors: string[]): PaletteStop[] {
  const n = colors.length - 1
  return [{ t: 0, c: 'rgba(0,0,144,0)' }, ...colors.map((c, i) => ({ t: Number(`1e${i - n}`), c }))]
}

/** Six decades in a blue-to-red rainbow, as dye and tracer maps usually show them. */
const WQ_COLORS = ['#000090', '#0030ff', '#00b0ff', '#30e8b0', '#d8f030', '#ff9000', '#b00000']

const DEPTH_STOPS: PaletteStop[] = [
  { t: 0, c: MESH_DEPTH_COLORS.zero },
  { t: 0.05, c: MESH_DEPTH_COLORS.low },
  { t: 0.35, c: MESH_DEPTH_COLORS.mid },
  { t: 0.65, c: MESH_DEPTH_COLORS.high },
  { t: 1, c: MESH_DEPTH_COLORS.max },
]

export const SURFACE_VARIABLES: SurfaceVariableInfo[] = [
  { id: 'depth', label: 'Flood depth', hint: 'Water standing on the surface.', stops: DEPTH_STOPS },
  {
    id: 'speed',
    label: 'Water speed',
    hint: 'How fast the water moves over the ground.',
    stops: [
      { t: 0, c: 'rgba(56,189,248,0)' },
      { t: 0.03, c: '#bae6fd' },
      { t: 0.3, c: '#38bdf8' },
      { t: 0.6, c: '#6366f1' },
      { t: 1, c: '#a21caf' },
    ],
  },
  {
    id: 'dv',
    label: 'Depth × velocity',
    hint: 'Depth times speed: what knocks people and cars over.',
    stops: [
      { t: 0, c: 'rgba(250,204,21,0)' },
      { t: 0.03, c: '#fef08a' },
      { t: 0.3, c: '#facc15' },
      { t: 0.6, c: '#f97316' },
      { t: 1, c: '#b91c1c' },
    ],
  },
  {
    id: 'hazard',
    label: 'Flood hazard (H1–H6)',
    hint: 'AIDR hazard classes from depth and speed together.',
    fixedMax: HAZARD_CLASSES.length,
    classes: HAZARD_CLASSES,
    stops: [{ t: 0, c: 'rgba(134,239,172,0)' }, ...HAZARD_CLASSES.map((c, i) => ({ t: (i + 1) / HAZARD_CLASSES.length, c: c.color }))],
  },
  {
    id: 'gw_depth',
    label: 'Depth to water table',
    hint: 'How far down the groundwater is. Dark blue reaches the ground.',
    zeroLabel: '0 (at ground)',
    stops: [
      { t: 0, c: '#1e3a8a' },
      { t: 0.12, c: '#1d4ed8' },
      { t: 0.35, c: '#38bdf8' },
      { t: 0.65, c: '#bae6fd' },
      { t: 1, c: 'rgba(214,196,160,0.75)' },
    ],
  },
  {
    id: 'gw_rise',
    label: 'Water table rise',
    hint: 'How much the water table has risen since the start.',
    stops: [
      { t: 0, c: 'rgba(45,212,191,0)' },
      { t: 0.04, c: '#99f6e4' },
      { t: 0.35, c: '#2dd4bf' },
      { t: 0.7, c: '#0d9488' },
      { t: 1, c: '#4338ca' },
    ],
  },
  {
    id: 'gw_dunne',
    label: 'Groundwater surfacing',
    hint: 'Where a full aquifer pushes water back onto the ground.',
    stops: [
      { t: 0, c: 'rgba(217,70,239,0)' },
      { t: 0.03, c: '#f0abfc' },
      { t: 0.35, c: '#d946ef' },
      { t: 0.7, c: '#a21caf' },
      { t: 1, c: '#581c87' },
    ],
  },
  {
    id: 'gw_infil',
    label: 'Soaking into the ground',
    hint: 'Rain and runoff entering the aquifer.',
    stops: [
      { t: 0, c: 'rgba(132,204,22,0)' },
      { t: 0.04, c: '#d9f99d' },
      { t: 0.35, c: '#84cc16' },
      { t: 0.7, c: '#15803d' },
      { t: 1, c: '#14532d' },
    ],
  },
  {
    id: 'wq',
    label: 'Water quality',
    hint: 'The pollutant the run carried across the surface, on a log scale.',
    stops: logStops(WQ_COLORS),
    logDecades: WQ_COLORS.length - 1,
  },
]

export const surfaceVariableInfo = (id: string | null | undefined): SurfaceVariableInfo =>
  SURFACE_VARIABLES.find((v) => v.id === id) ?? SURFACE_VARIABLES[0]

export const isSurfaceVariable = (id: string): id is SurfaceVariable => SURFACE_VARIABLES.some((v) => v.id === id)

export function surfaceCssGradient(id: SurfaceVariable): string {
  const stops = surfaceVariableInfo(id).stops
  // The transparent zero stop reads as a gap in a legend bar; start it at the first colour.
  const shown = stops[0].c.startsWith('rgba') && stops[0].c.endsWith(',0)') ? stops.slice(1) : stops
  return `linear-gradient(90deg,${shown.map((s) => s.c).join(',')})`
}

/** The legend max for a log-scaled variable: its largest value, rounded up to a power of ten. */
export function logScaleMax(max: number): number {
  return max > 0 && Number.isFinite(max) ? 10 ** Math.ceil(Math.log10(max) - 1e-9) : 1
}

/** A power of ten for a legend end, such as 1e-6 or 0.01. */
export function formatPowerOfTen(v: number): string {
  if (!(v > 0)) return '0'
  const e = Math.round(Math.log10(v))
  return e >= -2 && e <= 3 ? String(10 ** e) : `1e${e}`
}
