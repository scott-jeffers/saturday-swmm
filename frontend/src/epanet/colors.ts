/** How results colour the map: one ramp, low (blue) to high (red), over the whole run's range. */
export const RAMP = ['#2c7bb6', '#00a6ca', '#00ccbc', '#90eb9d', '#f9d057', '#f29e2e', '#d7191c']

import type { GradScale } from '../lib/graduated'

/** `scale`: a classed or continuous colour scale from the colour editor; without it the RAMP spans `range`. */
/** names: one legend word per class, in place of the class ranges. missing: colour for elements with no value (else their kind's colour). */
export type Coloring = { range: [number, number]; abs: boolean; unit: string; label: string; scale?: GradScale | null; names?: string[]; missing?: string }

/** A number shown with about three significant figures. */
export function fmt(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a < 1e-4) return '0'
  if (a >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 })
  if (a >= 100) return v.toFixed(1)
  if (a >= 10) return v.toFixed(2)
  if (a >= 0.01) return v.toFixed(3)
  return v.toPrecision(2)
}
