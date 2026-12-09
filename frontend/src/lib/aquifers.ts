/**
 * SWMM groundwater: [AQUIFERS] (the soil and water table under the ground) and
 * [GROUNDWATER] (which aquifer sits under each subcatchment, the node it drains
 * to and the coefficients of its flow equation), as plain objects and back.
 *
 *   [AQUIFERS]    Name Por WP FC Ksat Kslope Tslope ETu ETs Seep Ebot Egw Umc (Epat)
 *   [GROUNDWATER] Subcatch Aquifer Node Esurf A1 B1 A2 B2 A3 Dsw (Egwt Ebot Egw Umc)
 *
 * Lateral groundwater flow to the node per unit area (SWMM 5):
 *   Q = A1 (Hgw − Hcb)^B1 − A2 (Hsw − Hcb)^B2 + A3 Hgw Hsw
 * with heights measured above the aquifer bottom and Hcb the threshold (Egwt).
 *
 * Values stay as strings while editing so a half-typed number isn't lost.
 */
import type { Row } from './seriesData'

export type Aquifer = {
  name: string
  porosity: string
  wiltingPoint: string
  fieldCapacity: string
  ksat: string
  kSlope: string
  tSlope: string
  etUpper: string
  etDepth: string
  seepage: string
  bottom: string
  waterTable: string
  moisture: string
  /** Monthly pattern for upper zone evaporation ("" = none). */
  pattern: string
}

export type Groundwater = {
  sub: string
  aquifer: string
  node: string
  surface: string
  a1: string
  b1: string
  a2: string
  b2: string
  a3: string
  /** Fixed depth of surface water at the node (0 = use the node's computed depth). */
  dsw: string
  /** Threshold water table elevation for flow ("" or "*" = the node's invert). */
  threshold: string
  /** Overrides of the aquifer's bottom, water table and moisture ("" = the aquifer's). */
  bottom: string
  waterTable: string
  moisture: string
}

export const AQUIFER_KEYS = ['porosity', 'wiltingPoint', 'fieldCapacity', 'ksat', 'kSlope', 'tSlope', 'etUpper', 'etDepth', 'seepage', 'bottom', 'waterTable', 'moisture'] as const
export type AquiferKey = (typeof AQUIFER_KEYS)[number]

const unq = (v: string | undefined) => (v ?? '').replace(/^"(.*)"$/, '$1')
const up = (s: string) => s.toUpperCase()
const toks = (r: Row) => r.values.map(unq).filter((v) => v !== '')

/** EPA SWMM's defaults for a new aquifer, in US or SI units. */
export function newAquifer(name: string, us: boolean): Aquifer {
  return {
    name,
    porosity: '0.5',
    wiltingPoint: '0.15',
    fieldCapacity: '0.3',
    ksat: us ? '5.0' : '127',
    kSlope: '10',
    tSlope: '15',
    etUpper: '0.35',
    etDepth: us ? '14' : '4.3',
    seepage: us ? '0.002' : '0.05',
    bottom: '0',
    waterTable: us ? '10' : '3',
    moisture: '0.3',
    pattern: '',
  }
}

/**
 * Soil textures with porosity, field capacity, wilting point and saturated
 * conductivity (in/hr), from the SWMM 5 Reference Manual Vol. I (Rawls et al., 1983).
 */
export const SOIL_TEXTURES: { name: string; porosity: number; fc: number; wp: number; ksat: number }[] = [
  { name: 'Sand', porosity: 0.437, fc: 0.062, wp: 0.024, ksat: 4.74 },
  { name: 'Loamy sand', porosity: 0.437, fc: 0.105, wp: 0.047, ksat: 1.18 },
  { name: 'Sandy loam', porosity: 0.453, fc: 0.19, wp: 0.085, ksat: 0.43 },
  { name: 'Loam', porosity: 0.463, fc: 0.232, wp: 0.116, ksat: 0.13 },
  { name: 'Silt loam', porosity: 0.501, fc: 0.284, wp: 0.135, ksat: 0.26 },
  { name: 'Sandy clay loam', porosity: 0.398, fc: 0.244, wp: 0.136, ksat: 0.06 },
  { name: 'Clay loam', porosity: 0.464, fc: 0.31, wp: 0.187, ksat: 0.04 },
  { name: 'Silty clay loam', porosity: 0.471, fc: 0.342, wp: 0.21, ksat: 0.04 },
  { name: 'Sandy clay', porosity: 0.43, fc: 0.321, wp: 0.221, ksat: 0.02 },
  { name: 'Silty clay', porosity: 0.479, fc: 0.371, wp: 0.251, ksat: 0.02 },
  { name: 'Clay', porosity: 0.475, fc: 0.378, wp: 0.265, ksat: 0.01 },
]

export function parseAquifers(rows: Row[]): Aquifer[] {
  return rows
    .map(toks)
    .filter((t) => t.length >= 13)
    .map((t) => ({
      name: t[0]!,
      porosity: t[1]!,
      wiltingPoint: t[2]!,
      fieldCapacity: t[3]!,
      ksat: t[4]!,
      kSlope: t[5]!,
      tSlope: t[6]!,
      etUpper: t[7]!,
      etDepth: t[8]!,
      seepage: t[9]!,
      bottom: t[10]!,
      waterTable: t[11]!,
      moisture: t[12]!,
      pattern: t[13] ?? '',
    }))
}

export function serializeAquifers(list: Aquifer[]): Row[] {
  const z = (s: string) => (s.trim() === '' ? '0' : s.trim())
  return list.map((a) => ({ values: [a.name, ...AQUIFER_KEYS.map((k) => z(a[k])), ...(a.pattern.trim() ? [a.pattern.trim()] : [])] }))
}

export function parseGroundwater(rows: Row[]): Groundwater[] {
  return rows
    .map(toks)
    .filter((t) => t.length >= 10)
    .map((t) => ({
      sub: t[0]!,
      aquifer: t[1]!,
      node: t[2]!,
      surface: t[3]!,
      a1: t[4]!,
      b1: t[5]!,
      a2: t[6]!,
      b2: t[7]!,
      a3: t[8]!,
      dsw: t[9]!,
      threshold: t[10] === '*' ? '' : (t[10] ?? ''),
      bottom: t[11] === '*' ? '' : (t[11] ?? ''),
      waterTable: t[12] === '*' ? '' : (t[12] ?? ''),
      moisture: t[13] === '*' ? '' : (t[13] ?? ''),
    }))
}

export function serializeGroundwater(list: Groundwater[]): Row[] {
  const z = (s: string) => (s.trim() === '' ? '0' : s.trim())
  const star = (s: string) => (s.trim() === '' ? '*' : s.trim())
  return list.map((g) => {
    const opt = [g.threshold, g.bottom, g.waterTable, g.moisture]
    // Trailing optional fields are left off when not set, as EPA SWMM writes them.
    let n = opt.length
    while (n > 0 && !opt[n - 1]!.trim()) n--
    return { values: [g.sub, g.aquifer, g.node, z(g.surface), z(g.a1), z(g.b1), z(g.a2), z(g.b2), z(g.a3), z(g.dsw), ...opt.slice(0, n).map(star)] }
  })
}

/** A new groundwater row for a subcatchment, draining to `node`. */
export function newGroundwater(sub: string, aquifer: string, node: string, surface: string): Groundwater {
  return { sub, aquifer, node, surface, a1: '0.001', b1: '2', a2: '0', b2: '0', a3: '0', dsw: '0', threshold: '', bottom: '', waterTable: '', moisture: '' }
}

const n = (s: string) => {
  const v = Number(s.trim())
  return s.trim() !== '' && Number.isFinite(v) ? v : null
}

export type Problem = { field?: AquiferKey; text: string }

/** What SWMM refuses in an aquifer, or what will make it misbehave. */
export function aquiferProblems(a: Aquifer): Problem[] {
  const out: Problem[] = []
  for (const k of AQUIFER_KEYS) if (n(a[k]) == null) out.push({ field: k, text: 'Must be a number.' })
  const por = n(a.porosity)
  const fc = n(a.fieldCapacity)
  const wp = n(a.wiltingPoint)
  const um = n(a.moisture)
  if (por != null && (por <= 0 || por >= 1)) out.push({ field: 'porosity', text: 'Porosity is a fraction between 0 and 1.' })
  if (por != null && fc != null && wp != null && !(wp < fc && fc < por)) out.push({ field: 'fieldCapacity', text: 'Needs wilting point < field capacity < porosity.' })
  if (um != null && wp != null && por != null && (um <= wp || um > por)) out.push({ field: 'moisture', text: 'Starting moisture must be above the wilting point and at most the porosity.' })
  const bot = n(a.bottom)
  const wt = n(a.waterTable)
  if (bot != null && wt != null && wt < bot) out.push({ field: 'waterTable', text: 'The water table is below the aquifer bottom.' })
  const et = n(a.etUpper)
  if (et != null && (et < 0 || et > 1)) out.push({ field: 'etUpper', text: 'A fraction between 0 and 1.' })
  return out
}

/** What SWMM refuses in a groundwater row, given the model's names. */
export function groundwaterProblems(g: Groundwater, ctx: { aquifers: Map<string, Aquifer>; nodes: Set<string> }): string[] {
  const out: string[] = []
  const aq = ctx.aquifers.get(up(g.aquifer))
  if (!aq) out.push(g.aquifer ? `No aquifer named ${g.aquifer}` : 'Pick an aquifer')
  if (!g.node.trim()) out.push('Pick the node it drains to')
  else if (!ctx.nodes.has(up(g.node))) out.push(`No node named ${g.node}`)
  for (const [k, label] of [['surface', 'Surface elevation'], ['a1', 'A1'], ['b1', 'B1'], ['a2', 'A2'], ['b2', 'B2'], ['a3', 'A3'], ['dsw', 'Surface water depth']] as const)
    if (n(g[k]) == null) out.push(`${label} must be a number`)
  for (const [k, label] of [['threshold', 'Threshold'], ['bottom', 'Bottom'], ['waterTable', 'Water table'], ['moisture', 'Moisture']] as const)
    if (g[k].trim() && n(g[k]) == null) out.push(`${label} must be a number or blank`)
  // SWMM error 110: ground surface below the water table.
  const surf = n(g.surface)
  const wt = n(g.waterTable) ?? (aq ? n(aq.waterTable) : null)
  if (surf != null && wt != null && surf < wt) out.push('The surface is below the water table')
  const bot = n(g.bottom) ?? (aq ? n(aq.bottom) : null)
  if (surf != null && bot != null && surf <= bot) out.push('The surface is at or below the aquifer bottom')
  return out
}

/** Rename an aquifer in [GROUNDWATER]. */
export function renameAquiferIn(list: Groundwater[], from: string, to: string): Groundwater[] {
  return list.map((g) => (up(g.aquifer) === up(from) ? { ...g, aquifer: to } : g))
}

/** Lateral groundwater outflow per unit area for heights above the aquifer bottom (SWMM 5's equation). */
export function lateralFlow(g: { a1: number; b1: number; a2: number; b2: number; a3: number }, hgw: number, hsw: number, hcb: number): number {
  const t1 = hgw > hcb ? g.a1 * Math.pow(hgw - hcb, g.b1) : 0
  const t2 = hsw > hcb ? g.a2 * Math.pow(hsw - hcb, g.b2) : 0
  return t1 - t2 + g.a3 * hgw * hsw
}
