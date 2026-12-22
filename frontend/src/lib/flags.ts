/**
 * OpenSWMM 6 user flags: named notes on nodes, links and subcatchments, kept in the model
 * file ([USER_FLAGS] declares them, [USER_FLAG_VALUES] holds the values). They never change
 * results.
 *
 * The engine keeps one value per object and flag, not one per input field. "Where did this
 * roughness come from?" is therefore a STRING flag named after the field, ROUGHNESS_SOURCE,
 * so any program that reads OpenSWMM flags can read it too.
 */
import type { SectionData } from '../api/client'
import type { Target } from './elementAttributes'

export type FlagType = 'BOOLEAN' | 'INTEGER' | 'REAL' | 'STRING'
export type FlagDef = { name: string; type: FlagType; description: string }
export type Flags = {
  defs: FlagDef[]
  /** `${object_type}:${id in lower case}` → flag name → value. */
  values: Map<string, Record<string, string>>
}

export const FLAG_TYPE_LABEL: Record<FlagType, string> = { BOOLEAN: 'Yes / no', INTEGER: 'Whole number', REAL: 'Number', STRING: 'Text' }

const KIND: Record<string, Target> = { NODE: 'node', LINK: 'link', SUBCATCHMENT: 'subcatchment', SUBCATCH: 'subcatchment' }
/** The engine matches object names in any case. */
export const flagKey = (t: Target, id: string) => `${t}:${id.toLowerCase()}`

const bool = (v: string) => (/^(yes|true|on|1)$/i.test(v) ? 'YES' : /^(no|false|off|0)$/i.test(v) ? 'NO' : v)

export function parseFlags(defRows: SectionData['rows'], valueRows: SectionData['rows']): Flags {
  const defs = new Map<string, FlagDef>()
  for (const { values: v } of defRows ?? []) {
    if (v.length < 2) continue
    const type = v[1]!.toUpperCase()
    const name = v[0]!.toUpperCase()
    defs.set(name, { name, type: (type in FLAG_TYPE_LABEL ? type : 'STRING') as FlagType, description: v[2] ?? '' })
  }
  const values: Flags['values'] = new Map()
  for (const { values: v } of valueRows ?? []) {
    const t = KIND[(v[0] ?? '').toUpperCase()]
    if (!t || v.length < 4) continue
    const flag = v[2]!.toUpperCase()
    const key = flagKey(t, v[1]!)
    const on = values.get(key) ?? {}
    on[flag] = defs.get(flag)?.type === 'BOOLEAN' ? bool(v[3]!) : v[3]!
    values.set(key, on)
    // A value whose flag was never declared: the engine reads it as text.
    if (!defs.has(flag)) defs.set(flag, { name: flag, type: 'STRING', description: '' })
  }
  return { defs: [...defs.values()], values }
}

/** Why a typed value can't be kept, or null. */
export function flagProblem(type: FlagType, raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  if (type === 'INTEGER' && !/^[-+]?\d+$/.test(v)) return 'Enter a whole number.'
  if (type === 'REAL' && !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(v)) return 'Enter a number.'
  if (v.includes('"')) return 'Leave out double quotes.'
  return null
}

/** What someone types as a name, as the engine writes names: "Field checked" → FIELD_CHECKED. */
export const flagName = (typed: string) => typed.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
export const prettyFlag = (name: string) => name.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())

// ------------------------------------------------------- where a value came from

export type Source = { value: string; label: string; short: string; hint: string; color: string }
export const SOURCES: Source[] = [
  { value: 'MEASURED', label: 'Measured', short: 'Meas.', hint: 'Surveyed or measured on site', color: '#2166ac' },
  { value: 'RECORD', label: 'From records', short: 'Rec.', hint: 'Taken from drawings, GIS or an earlier model', color: '#67a9cf' },
  { value: 'ESTIMATED', label: 'Estimated', short: 'Est.', hint: 'Worked out or judged from other data', color: '#fdb863' },
  { value: 'FILLED_IN', label: 'Filled in', short: 'Filled', hint: 'The data was missing, so a typical value was used', color: '#b35806' },
]
export const sourceOf = (value: string | undefined) => SOURCES.find((s) => s.value === value?.toUpperCase())

/** The fields a source can be kept for, by the names the model API uses, and what they're called. */
export const SOURCE_FIELDS: Record<Target, [string, string][]> = {
  node: [
    ['elevation', 'Invert elevation'], ['max_depth', 'Max depth'], ['init_depth', 'Initial depth'], ['sur_depth', 'Surcharge depth'], ['aponded', 'Ponded area'],
    ['curve', 'Storage curve'], ['coeff_a', 'Coeff A'], ['coeff_b', 'Coeff B'], ['coeff_c', 'Coeff C'],
  ],
  link: [
    ['length', 'Length'], ['roughness', "Manning's N"], ['in_offset', 'Inlet offset'], ['out_offset', 'Outlet offset'], ['shape', 'Cross-section shape'],
    ['geom1', 'Diameter or height'], ['geom2', 'Width (geom2)'], ['pump_curve', 'Pump curve'], ['offset', 'Offset'], ['crest_height', 'Crest height'], ['qcoeff', 'Discharge coeff.'],
  ],
  subcatchment: [
    ['area', 'Area'], ['pct_imperv', '% Impervious'], ['width', 'Width'], ['slope', '% Slope'], ['n_imperv', 'N-Imperv'], ['n_perv', 'N-Perv'],
    ['s_imperv', 'Dstore-Imperv'], ['s_perv', 'Dstore-Perv'], ['infil_p1', 'Infil param 1'], ['infil_p2', 'Infil param 2'], ['infil_p3', 'Infil param 3'],
  ],
}
const ALL_FIELDS = new Map(Object.values(SOURCE_FIELDS).flat())
export const sourceFlag = (field: string) => `${field.toUpperCase()}_SOURCE`
/** The field a flag gives the source of, or null for any other flag. */
export function sourceField(def: Pick<FlagDef, 'name' | 'type'>): string | null {
  if (def.type !== 'STRING' || !def.name.endsWith('_SOURCE')) return null
  const f = def.name.slice(0, -'_SOURCE'.length).toLowerCase()
  return ALL_FIELDS.has(f) ? f : null
}
export const sourceDef = (field: string): FlagDef => ({ name: sourceFlag(field), type: 'STRING', description: `Where ${ALL_FIELDS.get(field) ?? field} came from` })

/** A flag's name as people read it, and a value's. */
export const flagLabel = (def: FlagDef) => (sourceField(def) ? `${ALL_FIELDS.get(sourceField(def)!)}: source` : prettyFlag(def.name))
export const valueLabel = (def: FlagDef, v: string) => (sourceField(def) ? (sourceOf(v)?.label ?? v) : def.type === 'BOOLEAN' ? (v === 'YES' ? 'Yes' : v === 'NO' ? 'No' : v) : v)

// ------------------------------------------------------------------- summary

export type FlagGroup = { value: string | null; label: string; color: string; ids: string[] }
const NOT_SET = '#9ca3af'
const CATEGORY = ['#4e79a7', '#f28e2b', '#59a14f', '#b07aa1', '#edc948', '#76b7b2', '#ff9da7', '#9c755f']

/** The elements of one kind by a flag's value, "not marked" last. Many different values: the most used eight, the rest together. */
export function groupByFlag(flags: Flags, def: FlagDef, target: Target, ids: string[]): FlagGroup[] {
  const by = new Map<string, string[]>()
  const none: string[] = []
  for (const id of ids) {
    const v = flags.values.get(flagKey(target, id))?.[def.name]
    if (v == null) none.push(id)
    else if (by.has(v)) by.get(v)!.push(id)
    else by.set(v, [id])
  }
  const isSource = Boolean(sourceField(def))
  const order = (v: string) => (isSource ? SOURCES.findIndex((s) => s.value === v.toUpperCase()) + 1 || 99 : def.type === 'BOOLEAN' ? (v === 'YES' ? 0 : 1) : 0)
  const num = def.type === 'INTEGER' || def.type === 'REAL'
  let groups = [...by].sort((a, b) => order(a[0]) - order(b[0]) || b[1].length - a[1].length)
  let rest: string[] = []
  if (groups.length > CATEGORY.length) {
    rest = groups.slice(CATEGORY.length - 1).flatMap((g) => g[1])
    groups = groups.slice(0, CATEGORY.length - 1)
  }
  if (num) groups.sort((a, b) => Number(a[0]) - Number(b[0]))
  const out: FlagGroup[] = groups.map(([v, list], i) => ({ value: v, label: valueLabel(def, v), color: (isSource && sourceOf(v)?.color) || CATEGORY[i]!, ids: list }))
  if (rest.length) out.push({ value: null, label: 'Other values', color: CATEGORY[CATEGORY.length - 1]!, ids: rest })
  if (none.length) out.push({ value: null, label: 'Not marked', color: NOT_SET, ids: none })
  return out
}

/** The text of a run's model without the user flags, which EPA SWMM 5.2 stops on ("invalid keyword"). */
export function withoutFlags(text: string): string {
  if (!/^[ \t]*\[USER_FLAG/im.test(text)) return text
  let skip = false
  return text
    .split(/(?<=\n)/)
    .filter((ln) => {
      const s = /^\s*\[([^\]]+)\]\s*$/.exec(ln)
      if (s) skip = /^USER_FLAG(S|_VALUES)$/i.test(s[1]!.trim())
      return !skip
    })
    .join('')
}
