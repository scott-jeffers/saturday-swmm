/**
 * SWMM low-impact development (LID) controls: [LID_CONTROLS] and [LID_USAGE].
 *
 * A design is one header line (Name Type) followed by one line per layer
 * (Name LAYER values…). This module turns those rows into designs with named,
 * unit-labelled parameters and back, without losing values it doesn't know.
 */

export type LidType = 'BC' | 'RG' | 'GR' | 'IT' | 'PP' | 'RB' | 'RD' | 'VS'
export type LidLayer = 'SURFACE' | 'PAVEMENT' | 'SOIL' | 'STORAGE' | 'DRAIN' | 'DRAINMAT' | 'REMOVALS'

type Row = { values: string[]; comment: string }

/** Unit kinds: depth (in | mm), rate (in/hr | mm/hr), or none. */
type U = 'depth' | 'rate' | 'frac' | '' | 'pct' | 'hr' | 'days' | 'n' | 'yesno' | 'curve'

export type ParamDef = { label: string; unit: U; help?: string; def: string }

export const LAYER_PARAMS: Record<Exclude<LidLayer, 'REMOVALS'>, ParamDef[]> = {
  SURFACE: [
    { label: 'Berm height', unit: 'depth', def: '6', help: 'Ponding depth before overflow' },
    { label: 'Vegetation volume', unit: 'frac', def: '0', help: 'Fraction of the ponded volume taken by plants' },
    { label: 'Surface roughness', unit: 'n', def: '0.1', help: "Manning's n for overland flow" },
    { label: 'Surface slope', unit: 'pct', def: '1' },
    { label: 'Swale side slope', unit: '', def: '5', help: 'Run over rise' },
  ],
  PAVEMENT: [
    { label: 'Thickness', unit: 'depth', def: '6' },
    { label: 'Void ratio', unit: '', def: '0.15', help: 'Voids over solids' },
    { label: 'Impervious surface', unit: 'frac', def: '0', help: 'Fraction for modular blocks' },
    { label: 'Permeability', unit: 'rate', def: '100' },
    { label: 'Clogging factor', unit: '', def: '0', help: '0 = never clogs' },
    { label: 'Regeneration interval', unit: 'days', def: '0' },
    { label: 'Regeneration fraction', unit: 'frac', def: '0' },
  ],
  SOIL: [
    { label: 'Thickness', unit: 'depth', def: '12' },
    { label: 'Porosity', unit: 'frac', def: '0.5' },
    { label: 'Field capacity', unit: 'frac', def: '0.2' },
    { label: 'Wilting point', unit: 'frac', def: '0.1' },
    { label: 'Conductivity', unit: 'rate', def: '0.5' },
    { label: 'Conductivity slope', unit: '', def: '10' },
    { label: 'Suction head', unit: 'depth', def: '3.5' },
  ],
  STORAGE: [
    { label: 'Thickness', unit: 'depth', def: '12' },
    { label: 'Void ratio', unit: '', def: '0.75' },
    { label: 'Seepage rate', unit: 'rate', def: '0.5', help: 'Into the native soil below' },
    { label: 'Clogging factor', unit: '', def: '0' },
    { label: 'Covered', unit: 'yesno', def: 'YES', help: 'Rain barrels only' },
  ],
  DRAIN: [
    { label: 'Flow coefficient', unit: '', def: '0', help: '0 = no underdrain' },
    { label: 'Flow exponent', unit: '', def: '0.5' },
    { label: 'Offset height', unit: 'depth', def: '6', help: 'Drain height above the bottom' },
    { label: 'Drain delay', unit: 'hr', def: '6', help: 'Rain barrels only' },
    { label: 'Open level', unit: 'depth', def: '0' },
    { label: 'Close level', unit: 'depth', def: '0' },
    { label: 'Control curve', unit: 'curve', def: '' },
  ],
  DRAINMAT: [
    { label: 'Thickness', unit: 'depth', def: '3' },
    { label: 'Void fraction', unit: 'frac', def: '0.5' },
    { label: 'Roughness', unit: 'n', def: '0.1' },
  ],
}

export const LAYER_LABEL: Record<LidLayer, string> = {
  SURFACE: 'Surface',
  PAVEMENT: 'Pavement',
  SOIL: 'Soil',
  STORAGE: 'Storage',
  DRAIN: 'Underdrain',
  DRAINMAT: 'Drainage mat',
  REMOVALS: 'Pollutant removal',
}

export const LID_TYPES: Record<LidType, { label: string; layers: LidLayer[]; optional?: LidLayer[]; color: string; blurb: string }> = {
  BC: { label: 'Bio-retention cell', layers: ['SURFACE', 'SOIL', 'STORAGE', 'DRAIN'], color: '#16a34a', blurb: 'Planted depression over engineered soil and gravel.' },
  RG: { label: 'Rain garden', layers: ['SURFACE', 'SOIL'], optional: ['STORAGE'], color: '#65a30d', blurb: 'Bio-retention without an underdrain.' },
  GR: { label: 'Green roof', layers: ['SURFACE', 'SOIL', 'DRAINMAT'], color: '#15803d', blurb: 'Soil and plants over a drainage mat on a roof.' },
  IT: { label: 'Infiltration trench', layers: ['SURFACE', 'STORAGE', 'DRAIN'], color: '#a16207', blurb: 'Gravel-filled trench that soaks runoff into the ground.' },
  PP: { label: 'Permeable pavement', layers: ['SURFACE', 'PAVEMENT', 'STORAGE', 'DRAIN'], optional: ['SOIL'], color: '#64748b', blurb: 'Porous paving over a gravel storage bed.' },
  RB: { label: 'Rain barrel', layers: ['STORAGE', 'DRAIN'], color: '#0891b2', blurb: 'Tank that collects roof runoff and releases it later.' },
  RD: { label: 'Rooftop disconnection', layers: ['SURFACE', 'DRAIN'], color: '#0e7490', blurb: 'Downspouts sent to pervious ground instead of the sewer.' },
  VS: { label: 'Vegetative swale', layers: ['SURFACE'], color: '#4d7c0f', blurb: 'Grassed channel that slows and soaks up runoff.' },
}

export type LidDesign = {
  name: string
  type: LidType
  /** Layer values as written in the file (strings, to round-trip exactly). */
  layers: Partial<Record<LidLayer, string[]>>
  /** Inline comment on the design's first line. */
  comment: string
  /** Full-line comments just above the design (EPA SWMM's object description), as written. */
  notes?: string[]
  /** Comments on layer lines, kept as they were. */
  layerNotes?: Partial<Record<LidLayer, { before: string[]; inline: string }>>
}

export type LidUse = {
  subcatchment: string
  lid: string
  number: string
  area: string
  width: string
  initSat: string
  fromImp: string
  toPerv: string
  rptFile: string
  drainTo: string
  fromPerv: string
}

const isType = (v: string): v is LidType => v.toUpperCase() in LID_TYPES

export function parseLidControls(rows: Row[]): LidDesign[] {
  const out: LidDesign[] = []
  const byName = new Map<string, LidDesign>()
  for (const r of rows) {
    const [name, second, ...rest] = r.values
    if (!name || !second) continue
    const up = second.toUpperCase()
    if (rest.length === 0 && isType(up)) {
      const d: LidDesign = { name, type: up as LidType, layers: {}, comment: r.comment }
      byName.set(name, d)
      out.push(d)
      continue
    }
    const d = byName.get(name)
    if (!d) continue
    if (up === 'REMOVALS') d.layers.REMOVALS = [...(d.layers.REMOVALS ?? []), ...rest]
    else d.layers[up as LidLayer] = rest
  }
  return out
}

export function serializeLidControls(designs: LidDesign[]): Row[] {
  const rows: Row[] = []
  for (const d of designs) {
    rows.push({ values: [d.name, d.type], comment: d.comment })
    const order: LidLayer[] = ['SURFACE', 'PAVEMENT', 'SOIL', 'STORAGE', 'DRAIN', 'DRAINMAT', 'REMOVALS']
    for (const layer of order) {
      const v = d.layers[layer]
      if (!v || (layer === 'REMOVALS' && v.length === 0)) continue
      rows.push({ values: [d.name, layer, ...trimTrailingDefaults(layer, v)], comment: '' })
    }
  }
  return rows
}

/** Drop empty trailing optional values so SWMM 5.1 files stay valid. */
function trimTrailingDefaults(layer: LidLayer, v: string[]): string[] {
  const out = [...v]
  while (out.length && out[out.length - 1] === '') out.pop()
  if (layer === 'REMOVALS') return out
  return out
}

export function parseLidUsage(rows: Row[]): LidUse[] {
  return rows
    .filter((r) => r.values.length >= 2)
    .map((r) => {
      const v = r.values
      return {
        subcatchment: v[0] ?? '',
        lid: v[1] ?? '',
        number: v[2] ?? '1',
        area: v[3] ?? '0',
        width: v[4] ?? '0',
        initSat: v[5] ?? '0',
        fromImp: v[6] ?? '0',
        toPerv: v[7] ?? '0',
        rptFile: v[8] ?? '',
        drainTo: v[9] ?? '',
        fromPerv: v[10] ?? '',
      }
    })
}

export function serializeLidUsage(uses: LidUse[]): Row[] {
  return uses.map((u) => {
    const tail = [u.rptFile || '*', u.drainTo || '*', u.fromPerv]
    while (tail.length && (tail[tail.length - 1] === '' || tail[tail.length - 1] === '*')) tail.pop()
    return {
      values: [u.subcatchment, u.lid, u.number || '1', u.area || '0', u.width || '0', u.initSat || '0', u.fromImp || '0', u.toPerv || '0', ...tail],
      comment: '',
    }
  })
}

/** Layer values for a new design, with every layer its type needs. */
export function newDesign(name: string, type: LidType, us: boolean): LidDesign {
  const layers: LidDesign['layers'] = {}
  for (const layer of LID_TYPES[type].layers) {
    if (layer === 'REMOVALS') continue
    layers[layer] = LAYER_PARAMS[layer].map((p) => (us || p.unit !== 'depth' && p.unit !== 'rate' ? p.def : toSi(p.def, p.unit)))
  }
  return { name, type, layers, comment: '' }
}

function toSi(v: string, _unit: U): string {
  const n = Number(v)
  if (!Number.isFinite(n) || n === 0) return v
  return String(Math.round(n * 25.4 * 100) / 100)
}

export function unitLabel(unit: U, us: boolean): string {
  switch (unit) {
    case 'depth':
      return us ? 'in' : 'mm'
    case 'rate':
      return us ? 'in/hr' : 'mm/hr'
    case 'frac':
      return 'fraction'
    case 'pct':
      return '%'
    case 'hr':
      return 'hours'
    case 'days':
      return 'days'
    default:
      return ''
  }
}

/** Total thickness of the layers that stack up (for the cross-section). */
export function layerThickness(d: LidDesign, layer: LidLayer): number {
  const v = d.layers[layer]
  if (!v) return 0
  const n = Number(v[0])
  return Number.isFinite(n) ? n : 0
}

/* ------------------------------------------------- section text, with notes */

/** The body of an INP section (the lines between its header and the next one), or null. */
export function sectionBody(inp: string, name: string): string | null {
  const lines = inp.split(/\r?\n/)
  const head = `[${name.toUpperCase()}]`
  const i = lines.findIndex((l) => l.trim().toUpperCase() === head)
  if (i < 0) return null
  let j = i + 1
  while (j < lines.length && !/^\s*\[/.test(lines[j]!)) j++
  return lines.slice(i + 1, j).join('\n')
}

const isColumnHeader = (l: string) => /^;;\s*(name\b|-{3,})/i.test(l.trim())

function splitLine(line: string): { values: string[]; comment: string } {
  const values: string[] = []
  let i = 0
  const n = line.length
  while (i < n) {
    const c = line[i]!
    if (c === ';') return { values, comment: line.slice(i + 1).trim() }
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === '"') {
      const end = line.indexOf('"', i + 1)
      const stop = end < 0 ? n : end
      values.push(line.slice(i + 1, stop))
      i = stop + 1
      continue
    }
    let j = i
    while (j < n && !/\s/.test(line[j]!) && line[j] !== ';') j++
    values.push(line.slice(i, j))
    i = j
  }
  return { values, comment: '' }
}

export type LidControlsText = { header: string[]; designs: LidDesign[]; tail: string[] }

/**
 * [LID_CONTROLS] from the section's text. Unlike parseLidControls it keeps the
 * comment lines, so a design's description ("; Extensive green roof …") and any
 * notes on its layers survive a save.
 */
export function parseLidControlsText(body: string): LidControlsText {
  const header: string[] = []
  const designs: LidDesign[] = []
  const byName = new Map<string, LidDesign>()
  let pending: string[] = []
  let seenData = false
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    if (line.trim().startsWith(';')) {
      if (!seenData && isColumnHeader(line)) header.push(line.trim())
      else pending.push(line.trim())
      continue
    }
    seenData = true
    const { values, comment } = splitLine(line)
    const [name, second, ...rest] = values
    if (!name || !second) continue
    const up = second.toUpperCase()
    if (rest.length === 0 && isType(up)) {
      const d: LidDesign = { name, type: up as LidType, layers: {}, comment, notes: pending }
      pending = []
      byName.set(name, d)
      designs.push(d)
      continue
    }
    const d = byName.get(name)
    if (!d) continue
    const layer = up as LidLayer
    if (layer === 'REMOVALS') d.layers.REMOVALS = [...(d.layers.REMOVALS ?? []), ...rest]
    else d.layers[layer] = rest
    if (pending.length || comment) {
      d.layerNotes = { ...d.layerNotes, [layer]: { before: [...(d.layerNotes?.[layer]?.before ?? []), ...pending], inline: comment } }
    }
    pending = []
  }
  return { header, designs, tail: pending }
}

const LAYER_ORDER: LidLayer[] = ['SURFACE', 'PAVEMENT', 'SOIL', 'STORAGE', 'DRAIN', 'DRAINMAT', 'REMOVALS']

/** [LID_CONTROLS] as text, columns aligned the way EPA SWMM writes them. */
export function serializeLidControlsText(src: { header?: string[]; designs: LidDesign[]; tail?: string[] }): string {
  type Line = { note: string } | { values: string[]; comment: string }
  const lines: Line[] = []
  const note = (t: string) => lines.push({ note: t })
  src.designs.forEach((d) => {
    for (const t of d.notes ?? []) note(t)
    lines.push({ values: [d.name, d.type], comment: d.comment })
    for (const layer of LAYER_ORDER) {
      const v = d.layers[layer]
      if (!v || v.length === 0) continue
      const extra = d.layerNotes?.[layer]
      for (const t of extra?.before ?? []) note(t)
      lines.push({ values: [d.name, layer, ...trimTrailingDefaults(layer, v)], comment: extra?.inline ?? '' })
    }
  })
  for (const t of src.tail ?? []) note(t)
  const q = (v: string) => (/\s/.test(v) ? `"${v}"` : v)
  const rows = lines.filter((l): l is { values: string[]; comment: string } => 'values' in l)
  const w = [16, 10]
  for (const r of rows) r.values.forEach((v, i) => (w[i] = Math.max(w[i] ?? 10, q(v).length + 1)))
  const header = src.header?.length ? src.header : [';;Name           Type/Layer Parameters', ';;-------------- ---------- ----------']
  const out = [...header]
  for (const l of lines) {
    if ('note' in l) out.push(l.note)
    else {
      const text = l.values.map((v, i) => (i === l.values.length - 1 ? q(v) : q(v).padEnd(i < 2 ? w[i]! : Math.max(10, q(v).length + 1)))).join(' ')
      out.push(l.comment ? `${text} ;${l.comment}` : text)
    }
  }
  return out.join('\n')
}

/* ----------------------------------------------------- what each type shows */

export type ShownParam = ParamDef & { index: number }

/**
 * The parameters EPA SWMM's LID Control Editor shows for a layer of a given
 * type, with type-specific names. Hidden ones keep their values in the file.
 */
export function shownParams(type: LidType, layer: Exclude<LidLayer, 'REMOVALS'>): ShownParam[] {
  const all = LAYER_PARAMS[layer].map((p, index) => ({ ...p, index }))
  if (layer === 'SURFACE') {
    if (type === 'RD')
      return all.filter((p) => [0, 2, 3].includes(p.index)).map((p) => (p.index === 0 ? { ...p, label: 'Storage depth', help: 'Depression storage on the roof' } : p))
    return all.filter((p) => p.index !== 4 || type === 'VS')
  }
  if (layer === 'STORAGE') {
    if (type === 'RB') return all.filter((p) => p.index === 0 || p.index === 4).map((p) => (p.index === 0 ? { ...p, label: 'Barrel height' } : { ...p, help: 'A covered barrel gets no direct rain' }))
    return all.filter((p) => p.index !== 4)
  }
  if (layer === 'DRAIN') {
    if (type === 'RD') return [{ ...all[0]!, label: 'Flow capacity', unit: 'rate', help: 'Most the roof drains can carry; 0 sends nothing to them' }]
    return all.filter((p) => p.index !== 3 || type === 'RB').map((p) => (p.index === 3 ? { ...p, help: 'Dry hours before the barrel drains' } : p))
  }
  return all
}

/** Problems a design's values would cause SWMM to reject or misbehave on. */
export function designIssues(d: LidDesign): Partial<Record<LidLayer, Record<number, string>>> {
  const out: Partial<Record<LidLayer, Record<number, string>>> = {}
  const add = (l: LidLayer, i: number, msg: string) => ((out[l] ??= {})[i] = msg)
  for (const layer of LAYER_ORDER) {
    if (layer === 'REMOVALS') continue
    const v = d.layers[layer]
    if (!v) continue
    shownParams(d.type, layer).forEach((p) => {
      const x = v[p.index]
      if (p.unit === 'curve' || p.unit === 'yesno' || x == null || x === '') return
      const n = Number(x)
      if (!Number.isFinite(n)) add(layer, p.index, 'Not a number')
      else if (n < 0) add(layer, p.index, 'Can’t be negative')
      else if (p.unit === 'frac' && n > 1) add(layer, p.index, 'A fraction, 0 to 1')
    })
  }
  const s = d.layers.SOIL?.map(Number)
  if (s) {
    const [, por, fc, wp] = s
    if (por != null && fc != null && fc >= por) add('SOIL', 2, 'Must be below the porosity')
    if (fc != null && wp != null && wp >= fc) add('SOIL', 3, 'Must be below the field capacity')
  }
  return out
}

/** A design's description: the comment lines above it, without the semicolons. */
export function designNote(d: LidDesign): string {
  return (d.notes ?? []).map((l) => l.replace(/^;+\s?/, '')).join(' ').trim()
}

/** Comment lines for a new description (EPA SWMM writes one ";" line). */
export function noteLines(text: string): string[] {
  const t = text.replace(/\s+/g, ' ').trim()
  return t ? [`;${t}`] : []
}
