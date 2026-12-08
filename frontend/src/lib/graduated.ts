/**
 * Graduated colours for a layer, the way desktop GIS does it: pick a numeric
 * attribute, a colour ramp, and either classes (Jenks, quantile, equal, pretty)
 * or a smooth continuous gradient. Shared by SWMM layers and GIS reference layers.
 */
import type { ExpressionSpecification } from 'maplibre-gl'
import { breaksFor, fmtNum, PALETTES, samplePalette } from './symbology'

export type GradMethod = 'jenks' | 'quantile' | 'equal' | 'pretty'

export type Graduated = {
  /** Attribute key (SWMM) or field name (GIS layer). */
  attr: string
  palette: string
  reverse?: boolean
  mode: 'classes' | 'continuous'
  classes: number
  method: GradMethod
  /** Links: wider lines for higher values. */
  widths?: boolean
}

/** A computed scale: class edges (or [min, max]) and their colours. */
export type GradScale = { mode: 'classes' | 'continuous'; edges: number[]; colors: string[] }

export const GRAD_METHODS: { id: GradMethod; label: string }[] = [
  { id: 'jenks', label: 'Natural breaks (Jenks)' },
  { id: 'quantile', label: 'Quantile (equal count)' },
  { id: 'equal', label: 'Equal interval' },
  { id: 'pretty', label: 'Pretty breaks' },
]

/** Ramps that read well as a gradient (sequential and diverging). */
export const GRAD_PALETTES = PALETTES.filter((p) => p.kind !== 'traffic' || p.safe)

export const defaultGraduated = (attr: string): Graduated => ({ attr, palette: 'Viridis', reverse: true, mode: 'classes', classes: 5, method: 'jenks' })

const paletteColors = (id: string) => (PALETTES.find((p) => p.id === id) ?? PALETTES[0]!).colors

export function gradScale(values: number[], g: Graduated): GradScale | null {
  const v = values.filter(Number.isFinite)
  if (!v.length) return null
  const stops = paletteColors(g.palette)
  if (g.mode === 'continuous') {
    let lo = Infinity
    let hi = -Infinity
    for (const x of v) {
      if (x < lo) lo = x
      if (x > hi) hi = x
    }
    return { mode: 'continuous', edges: [lo, hi], colors: samplePalette(stops, 9, g.reverse) }
  }
  const edges = breaksFor(v, Math.max(2, Math.min(9, g.classes)), g.method)
  const n = Math.max(1, edges.length - 1)
  return { mode: 'classes', edges, colors: samplePalette(stops, n, g.reverse) }
}

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
const toHex = (rgb: number[]) => `#${rgb.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`

/** 0..1 position of a value in the scale (class index for classes). */
export function gradPosition(v: number, s: GradScale): number {
  if (s.mode === 'continuous') {
    const [lo, hi] = s.edges as [number, number]
    return hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 1
  }
  const n = s.colors.length
  let i = n - 1
  for (let k = 1; k < s.edges.length; k++)
    if (v <= s.edges[k]!) {
      i = k - 1
      break
    }
  return n > 1 ? i / (n - 1) : 1
}

export function gradColor(v: number, s: GradScale): string {
  if (s.mode === 'classes') return s.colors[Math.round(gradPosition(v, s) * (s.colors.length - 1))]!
  const t = gradPosition(v, s) * (s.colors.length - 1)
  const a = Math.floor(t)
  const b = Math.min(s.colors.length - 1, a + 1)
  const A = hex(s.colors[a]!)
  const B = hex(s.colors[b]!)
  return toHex(A.map((x, k) => x + (B[k]! - x) * (t - a)))
}

export type LegendRow = { label: string; color: string }

/** Classes as "lo – hi" rows; a gradient as its two ends (the swatch shows the ramp). */
export function gradLegend(s: GradScale): LegendRow[] {
  if (s.mode === 'continuous') return [{ label: `${fmtNum(s.edges[0]!)} – ${fmtNum(s.edges[1]!)}`, color: `linear-gradient(90deg, ${s.colors.join(', ')})` }]
  return s.colors.map((c, i) => ({ label: `${fmtNum(s.edges[i]!)} – ${fmtNum(s.edges[i + 1]!)}`, color: c }))
}

/** CSS gradient of a palette, for previews. */
export const rampCss = (palette: string, reverse?: boolean) => `linear-gradient(90deg, ${samplePalette(paletteColors(palette), 7, reverse).join(', ')})`

/** A MapLibre colour expression for a feature property (GIS layers); `fallback` where the value is missing. */
export function gradExpression(field: string, s: GradScale, fallback: string): ExpressionSpecification {
  const v: ExpressionSpecification = ['to-number', ['get', field], 0]
  let expr: ExpressionSpecification
  if (s.mode === 'continuous') {
    const [lo, hi] = s.edges as [number, number]
    if (!(hi > lo)) expr = ['literal', s.colors[s.colors.length - 1]] as unknown as ExpressionSpecification
    else {
      const stops: (number | string)[] = []
      s.colors.forEach((c, i) => stops.push(lo + ((hi - lo) * i) / (s.colors.length - 1), c))
      expr = ['interpolate', ['linear'], v, ...stops] as unknown as ExpressionSpecification
    }
  } else {
    const parts: (number | string)[] = [s.colors[0]!]
    for (let i = 1; i < s.colors.length; i++) parts.push(s.edges[i]!, s.colors[i]!)
    // step: value < edge[1] → class 0, and so on (edges are upper bounds, inclusive enough at this scale).
    expr = ['step', v, ...parts] as unknown as ExpressionSpecification
  }
  return ['case', ['all', ['has', field], ['!=', ['to-string', ['get', field]], '']], expr, fallback] as unknown as ExpressionSpecification
}
