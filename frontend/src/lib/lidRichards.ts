/**
 * OpenSWMM 6 Richards 1D flow for storage-node (NODE) LIDs: [LID_RICHARDS].
 *
 *   Control OPTIONS CellsPerPorousLayer AbsTol RelTol MaxInternalStepSeconds
 *   Control PhysicalLayer ResidualTheta Alpha n l Ss
 *
 * An OPTIONS row switches the design from the layered (SWMM-style) flow model to a
 * Richards column. Every MEDIA and AGGREGATE layer then needs a van Genuchten–Mualem
 * retention row. Alpha and Ss are in 1/m in both unit systems (the engine does not
 * convert them). Layer numbers count from the top, SURFACE included, BOTTOM not.
 */
import { physicalLayers, type LidDesign, type NodeLayerKind } from './lid'

type Row = { values: string[]; comment: string }

export type RichardsOptions = { cells: string; atol: string; rtol: string; maxStep: string; comment: string }
export type RichardsMaterial = { layer: string; thetaR: string; alpha: string; n: string; l: string; ss: string; comment: string }
export type RichardsDesign = { lid: string; options: RichardsOptions | null; materials: RichardsMaterial[] }

/** The engine's defaults for the numerical settings. */
export const RICHARDS_OPTION_DEFAULTS: Omit<RichardsOptions, 'comment'> = { cells: '8', atol: '1e-7', rtol: '1e-5', maxStep: '30' }

export const RICHARDS_PARAMS: { key: keyof Omit<RichardsMaterial, 'layer' | 'comment'>; label: string; unit: string; help: string }[] = [
  { key: 'thetaR', label: 'Residual θr', unit: '', help: 'Residual water content: below the porosity, and below the wilting point for media' },
  { key: 'alpha', label: 'α', unit: '1/m', help: 'van Genuchten α, in 1/m even in US projects. Larger means coarser: the layer drains at lower suction' },
  { key: 'n', label: 'n', unit: '', help: 'van Genuchten n, greater than 1. Larger means a sharper drop in moisture once the layer starts to drain' },
  { key: 'l', label: 'l', unit: '', help: 'Mualem pore-connectivity exponent, usually 0.5' },
  { key: 'ss', label: 'Ss', unit: '1/m', help: 'Specific storage of the saturated layer, in 1/m' },
]

/**
 * Typical starting values. Media: a sandy loam (Carsel and Parrish 1988, θr 0.065, α 7.5 /m, n 1.89).
 * Aggregate: a coarse, fast-draining stone. Starting points only; calibrate for a real design.
 */
export const RICHARDS_TYPICAL: Record<'MEDIA' | 'AGGREGATE', Omit<RichardsMaterial, 'layer' | 'comment'>> = {
  MEDIA: { thetaR: '0.065', alpha: '7.5', n: '1.89', l: '0.5', ss: '1e-4' },
  AGGREGATE: { thetaR: '0.02', alpha: '30', n: '2.5', l: '0.5', ss: '1e-4' },
}

const porous = (k: NodeLayerKind): k is 'MEDIA' | 'AGGREGATE' => k === 'MEDIA' || k === 'AGGREGATE'

export function parseRichards(rows: Row[]): Map<string, RichardsDesign> {
  const out = new Map<string, RichardsDesign>()
  const get = (lid: string) => {
    let d = out.get(lid)
    if (!d) out.set(lid, (d = { lid, options: null, materials: [] }))
    return d
  }
  for (const r of rows) {
    const [lid, tag, ...v] = r.values
    if (!lid || !tag) continue
    if (tag.toUpperCase() === 'OPTIONS') {
      get(lid).options = { cells: v[0] ?? RICHARDS_OPTION_DEFAULTS.cells, atol: v[1] ?? RICHARDS_OPTION_DEFAULTS.atol, rtol: v[2] ?? RICHARDS_OPTION_DEFAULTS.rtol, maxStep: v[3] ?? RICHARDS_OPTION_DEFAULTS.maxStep, comment: r.comment }
    } else {
      get(lid).materials.push({ layer: tag, thetaR: v[0] ?? '', alpha: v[1] ?? '', n: v[2] ?? '', l: v[3] ?? '0.5', ss: v[4] ?? '1e-4', comment: r.comment })
    }
  }
  return out
}

/** Rows for the whole section, designs in the order given. Retention rows follow the layer order. */
export function serializeRichards(all: Map<string, RichardsDesign>, order: string[] = [...all.keys()]): Row[] {
  const rows: Row[] = []
  const names = [...order.filter((n) => all.has(n)), ...[...all.keys()].filter((n) => !order.includes(n))]
  for (const name of names) {
    const d = all.get(name)!
    if (d.options) {
      const o = d.options
      rows.push({ values: [name, 'OPTIONS', o.cells, o.atol, o.rtol, o.maxStep], comment: o.comment })
    }
    for (const m of [...d.materials].sort((a, b) => Number(a.layer) - Number(b.layer))) {
      rows.push({ values: [name, m.layer, m.thetaR, m.alpha, m.n, m.l, m.ss], comment: m.comment })
    }
  }
  return rows
}

export const usesRichards = (all: Map<string, RichardsDesign>, lid: string) => !!all.get(lid)?.options

/** Turn Richards on for a design: default numerical settings plus a typical row for each porous layer that has none. */
export function enableRichards(all: Map<string, RichardsDesign>, design: LidDesign): Map<string, RichardsDesign> {
  const next = new Map(all)
  const cur = all.get(design.name) ?? { lid: design.name, options: null, materials: [] }
  const have = new Set(cur.materials.map((m) => m.layer))
  const added = physicalLayers(design)
    .filter((p) => porous(p.layer.kind) && !have.has(String(p.n)))
    .map((p) => ({ layer: String(p.n), ...RICHARDS_TYPICAL[p.layer.kind as 'MEDIA' | 'AGGREGATE'], comment: '' }))
  next.set(design.name, { ...cur, options: cur.options ?? { ...RICHARDS_OPTION_DEFAULTS, comment: '' }, materials: [...cur.materials, ...added] })
  return next
}

/**
 * Back to the layered model. The retention rows stay (the engine keeps them too), so
 * switching back to Richards restores them.
 */
export function disableRichards(all: Map<string, RichardsDesign>, lid: string): Map<string, RichardsDesign> {
  const cur = all.get(lid)
  if (!cur) return all
  const next = new Map(all)
  next.set(lid, { ...cur, options: null })
  return next
}

export function renameRichards(all: Map<string, RichardsDesign>, from: string, to: string): Map<string, RichardsDesign> {
  const cur = all.get(from)
  if (!cur) return all
  const next = new Map<string, RichardsDesign>()
  for (const [k, v] of all) next.set(k === from ? to : k, k === from ? { ...v, lid: to } : v)
  return next
}

export function deleteRichards(all: Map<string, RichardsDesign>, lid: string): Map<string, RichardsDesign> {
  if (!all.has(lid)) return all
  const next = new Map(all)
  next.delete(lid)
  return next
}

/**
 * Keep the retention rows on the same physical layers when the stack is edited
 * (a layer inserted, removed or moved): rows follow the layer they were on, by
 * position in the stack; rows of removed layers are dropped.
 */
export function followStack(all: Map<string, RichardsDesign>, before: LidDesign, after: LidDesign): Map<string, RichardsDesign> {
  const cur = all.get(before.name)
  if (!cur || !cur.materials.length) return all
  // A value edit replaces one layer object but keeps the stack's shape: nothing moves.
  const a = before.nodeLayers ?? []
  const b = after.nodeLayers ?? []
  if (a.length === b.length && a.filter((l, i) => l !== b[i]).length <= 1) return all
  const was = new Map(physicalLayers(before).map((p) => [String(p.n), before.nodeLayers![p.index]!]))
  const now = new Map(physicalLayers(after).map((p) => [after.nodeLayers![p.index]!, String(p.n)]))
  const moved = cur.materials.flatMap((m) => {
    const layer = was.get(m.layer)
    const n = layer ? now.get(layer) : undefined
    return n ? [{ ...m, layer: n }] : layer ? [] : [m]
  })
  const same = moved.length === cur.materials.length && moved.every((m, i) => m.layer === cur.materials[i]!.layer)
  if (same) return all
  const next = new Map(all)
  next.set(before.name, { ...cur, materials: moved })
  return next
}

export type RichardsIssue = { layer?: string; field?: string; text: string }

/** What the engine will refuse, checked the way it checks. */
export function richardsIssues(design: LidDesign, rd: RichardsDesign | undefined): RichardsIssue[] {
  if (!rd?.options) return []
  const out: RichardsIssue[] = []
  const o = rd.options
  const cells = Number(o.cells)
  if (!Number.isInteger(cells) || cells < 1 || cells > 256) out.push({ field: 'cells', text: 'Cells per layer must be a whole number from 1 to 256.' })
  for (const [k, label] of [['atol', 'Absolute tolerance'], ['rtol', 'Relative tolerance'], ['maxStep', 'Max internal step']] as const) {
    if (!(Number(o[k]) > 0)) out.push({ field: k, text: `${label} must be greater than 0.` })
  }
  const phys = physicalLayers(design)
  const byLayer = new Map(rd.materials.map((m) => [m.layer, m]))
  for (const p of phys) {
    if (!porous(p.layer.kind)) continue
    const m = byLayer.get(String(p.n))
    const name = `Layer ${p.n} (${p.layer.kind === 'MEDIA' ? 'media' : 'aggregate'})`
    if (!m) {
      out.push({ layer: String(p.n), text: `${name} needs retention values.` })
      continue
    }
    const por = Number(p.layer.values[1])
    const tr = Number(m.thetaR)
    if (!(tr >= 0) || !(tr < por)) out.push({ layer: m.layer, field: 'thetaR', text: `${name}: θr must be at least 0 and below the porosity (${p.layer.values[1]}).` })
    else if (p.layer.kind === 'MEDIA' && !(tr < Number(p.layer.values[3]))) out.push({ layer: m.layer, field: 'thetaR', text: `${name}: θr must be below the wilting point (${p.layer.values[3]}).` })
    if (!(Number(m.alpha) > 0)) out.push({ layer: m.layer, field: 'alpha', text: `${name}: α must be greater than 0.` })
    if (!(Number(m.n) > 1)) out.push({ layer: m.layer, field: 'n', text: `${name}: n must be greater than 1.` })
    if (!(Number(m.l) >= 0)) out.push({ layer: m.layer, field: 'l', text: `${name}: l must be 0 or more.` })
    if (!(Number(m.ss) > 0)) out.push({ layer: m.layer, field: 'ss', text: `${name}: Ss must be greater than 0.` })
  }
  for (const m of rd.materials) {
    const p = phys.find((x) => String(x.n) === m.layer)
    if (!p || !porous(p.layer.kind)) out.push({ layer: m.layer, text: `Layer ${m.layer} isn't a media or aggregate layer; remove its retention row.` })
  }
  return out
}

/* ------------------------------------------------- van Genuchten–Mualem curves */

/** Volumetric moisture at suction s (m, positive = drier). */
export function vgTheta(s: number, thetaR: number, thetaS: number, alpha: number, n: number): number {
  if (s <= 0) return thetaS
  const m = 1 - 1 / n
  return thetaR + (thetaS - thetaR) * Math.pow(1 + Math.pow(alpha * s, n), -m)
}

/** Relative conductivity K/Ks at suction s (m). */
export function vgRelK(s: number, alpha: number, n: number, l: number): number {
  if (s <= 0) return 1
  const m = 1 - 1 / n
  const se = Math.pow(1 + Math.pow(alpha * s, n), -m)
  return Math.pow(se, l) * Math.pow(1 - Math.pow(1 - Math.pow(se, 1 / m), m), 2)
}

/**
 * Moisture a free-draining layer of this thickness keeps after drainage stops: the
 * average of θ over a hydrostatic profile, 0 suction at the layer's bottom and
 * `thickness` at its top. Shows what the retention values imply next to the layer's
 * field capacity.
 */
export function drainedMoisture(thicknessM: number, thetaR: number, thetaS: number, alpha: number, n: number): number {
  if (!(thicknessM > 0)) return thetaS
  const k = 40
  let sum = 0
  for (let i = 0; i < k; i++) sum += vgTheta(((i + 0.5) / k) * thicknessM, thetaR, thetaS, alpha, n)
  return sum / k
}
