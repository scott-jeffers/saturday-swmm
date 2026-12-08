/**
 * Subcatchment overland flow length, as an alternative to SWMM's Width.
 *
 * SWMM only stores Width. With the "Flow length instead of width" preference on,
 * the app shows and edits flow length = area / width and writes the matching
 * Width back, so the INP file never changes shape.
 *
 * Area is in acres (US units) or hectares (SI); width and flow length in ft or m.
 */
import { getPref, setPref, usePref } from './prefs'

const PREF = 'subcatch-flow-length'

export const useFlowLengthPref = () => usePref(PREF, '') === '1'
export const getFlowLengthPref = () => getPref(PREF, '') === '1'
export const setFlowLengthPref = (on: boolean) => setPref(PREF, on ? '1' : '')

/** ft² per acre, or m² per hectare. */
export const areaFactor = (us: boolean) => (us ? 43560 : 10000)

/** Is this flow unit a US one (CFS, GPM, MGD)? Anything else is SI. */
export const isUsFlow = (flowUnits: unknown) => ['CFS', 'GPM', 'MGD'].includes(String(flowUnits ?? 'CFS').toUpperCase())

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** Six significant figures: enough to read, and to write Width without noise like 400.0000001. */
const tidy = (n: number) => Number(n.toPrecision(6))

/** Flow length from area and width (to 0.01 ft or m), or null when either is missing or not positive. */
export function flowLengthOf(area: unknown, width: unknown, us: boolean): number | null {
  const a = num(area)
  const w = num(width)
  if (a == null || w == null || a <= 0 || w <= 0) return null
  const L = (a * areaFactor(us)) / w
  return L >= 1 ? Math.round(L * 100) / 100 : tidy(L)
}

/** The Width that gives this flow length on this area, or null when it can't be worked out. */
export function widthFor(area: unknown, flowLength: unknown, us: boolean): number | null {
  const a = num(area)
  const l = num(flowLength)
  if (a == null || l == null || a <= 0 || l <= 0) return null
  return tidy((a * areaFactor(us)) / l)
}

export const FLOW_LENGTH_HINT = 'Overland flow length = area ÷ width. Saved to the INP file as Width; changing Area keeps Width as it is.'
