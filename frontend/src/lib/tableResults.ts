/**
 * Read-only columns the Elements table adds to the model's inputs: values worked
 * out from them (rim elevation, conduit slope and cover) and the last run's
 * results from the report (maximum depth, peak flow, flooding…), as desktop modelling tools and
 * the EPA SWMM report tables show them.
 */
import type { Feature } from 'geojson'
import type { RptTable } from '../api/client'
import { buildAttributes } from './elementAttributes'
import type { ColDef, TabKind } from './tableColumns'
import { flagKey, flagLabel, sourceField, valueLabel, type Flags } from './flags'
import { FT3_PER_MGAL } from './units'

export type ExtraColumns = {
  cols: ColDef[]
  /** Element ID → column key → cell text. */
  values: Map<string, Record<string, string>>
}

const NODE_KIND: Partial<Record<TabKind, string>> = { junctions: 'junction', outfalls: 'outfall', storage: 'storage' }
const LINK_KIND: Partial<Record<TabKind, string>> = { conduits: 'conduit', pumps: 'pump', orifices: 'orifice', weirs: 'weir', outlets: 'outlet' }

/** Report columns shown without asking, per tab; the rest are a tick away in Columns. */
const SHOWN: Partial<Record<TabKind, string[]>> = {
  junctions: ['Maximum Depth', 'Maximum HGL', 'Max Total Inflow', 'Hours Surcharged', 'Hours Flooded', 'Total Flood Volume'],
  outfalls: ['Maximum HGL', 'Avg Flow', 'Max Flow', 'Total Volume'],
  storage: ['Maximum Depth', 'Maximum HGL', 'Max Pcnt Full', 'Maximum Outflow', 'Hours Flooded'],
  conduits: ['Maximum Flow', 'Maximum Velocity', 'Max/Full Flow', 'Max/Full Depth', 'Hours Full Both Ends'],
  pumps: ['Percent Utilized', 'Number of Start-Ups', 'Max Flow', 'Total Volume'],
  orifices: ['Maximum Flow', 'Max/Full Depth'],
  weirs: ['Maximum Flow', 'Max/Full Depth'],
  outlets: ['Maximum Flow'],
  subcatchments: ['Total Runoff', 'Peak Runoff', 'Runoff Coeff'],
}

/** Report tables that list only the elements it happened to: the rest had none (0 hours, 0 volume). */
const ONLY_IF_ANY = new Set(['Node Surcharge Summary', 'Node Flooding Summary', 'Conduit Surcharge Summary'])

/** Columns that repeat what the row already says (its own type) or split a time over two cells. */
const SKIP = new Set(['Type', 'Days'])

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/%/g, 'pct')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

const short = (title: string) => title.replace(/ Summary$/, '').toLowerCase()

/** Unit words the report prints, shortened to what the column headers use. */
function unitText(u: string | undefined): string | undefined {
  if (!u) return undefined
  const map: Record<string, string> = {
    Feet: 'ft', Meters: 'm', Percent: '%', 'ft/sec': 'ft/s', 'm/sec': 'm/s', CFS: 'cfs', CMS: 'm³/s', LPS: 'L/s', GPM: 'gpm',
    '10^6 gal': 'Mgal', '10^6 ltr': 'ML', '1000 ft3': '1000 ft³', '1000 m3': '1000 m³',
  }
  return map[u] ?? u
}

/** "Max Pcnt Full" → "Max % full", as the other column headers are written. */
export function sentence(c: string): string {
  const s = c.replace(/Pcnt/g, '%').replace(/Dnstream/, 'Downstream').replace(/^Maximum /, 'Max ').replace(/^Average /, 'Avg ')
  return (s.charAt(0) + s.slice(1).toLowerCase()).replace(/\bhgl\b/g, 'HGL').replace(/start-ups/, 'start-ups')
}

const fmt = (n: number) => String(Number(n.toPrecision(6)))

/** The model's OpenSWMM flags as read-only columns; the source of each input is a tick away in Columns. */
export function flagColumns(target: 'node' | 'link' | 'subcatchment', ids: string[], flags: Flags): ExtraColumns {
  const cols: ColDef[] = []
  const values: ExtraColumns['values'] = new Map()
  for (const def of flags.defs) {
    const source = sourceField(def)
    let any = false
    for (const id of ids) {
      const v = flags.values.get(flagKey(target, id))?.[def.name]
      if (v == null) continue
      any = true
      values.set(id, { ...values.get(id), [`flag_${def.name}`]: valueLabel(def, v) })
    }
    if (!any) continue
    cols.push({ key: `flag_${def.name}`, label: flagLabel(def), group: 'Flags', num: def.type === 'INTEGER' || def.type === 'REAL', readOnly: true, hint: `${def.description || def.name}. Set it in the inspector.`, source: 'derived', optional: Boolean(source) })
  }
  return { cols, values }
}

export function extraColumns(tab: TabKind, features: Feature[], tables: RptTable[] | undefined, us: boolean): ExtraColumns {
  const values = new Map<string, Record<string, string>>()
  const set = (id: string, key: string, v: string) => {
    const r = values.get(id)
    if (r) r[key] = v
    else values.set(id, { [key]: v })
  }
  const ids = new Set<string>()
  for (const f of features) {
    const p = f.properties ?? {}
    const kind = String(p.node_kind ?? p.link_kind ?? '')
    if (tab === 'subcatchments' ? p.object_type === 'subcatchment' : kind === (NODE_KIND[tab] ?? LINK_KIND[tab])) ids.add(String(p.id))
  }
  const cols: ColDef[] = []
  const len = us ? 'ft' : 'm'

  // Worked out from the inputs.
  const derived = buildAttributes(features, undefined, us)
  const add = (attrKey: string, key: string, label: string, hint: string, unit: string | undefined, decimals: number) => {
    const a = derived.find((x) => x.key === attrKey)
    if (!a) return
    let any = false
    for (const [id, v] of a.values) {
      if (!ids.has(id)) continue
      set(id, key, String(Number(v.toFixed(decimals))))
      any = true
    }
    if (any) cols.push({ key, label, group: 'Computed', num: true, readOnly: true, hint, unitText: unit, source: 'derived' })
  }
  if (tab === 'junctions' || tab === 'storage') add('d:rim', 'rim_elev', 'Rim elev.', 'Invert elevation + max depth', len, 3)
  if (tab === 'conduits') {
    add('d:slope', 'calc_slope', 'Slope', 'From the end inverts, offsets and length', '%', 3)
    add('d:cover', 'calc_cover', 'Min. cover', 'Smallest depth from rim to pipe crown at the two manholes', len, 2)
  }

  // The last run's report tables.
  const used = new Set(cols.map((c) => c.key))
  const shown = new Set(SHOWN[tab] ?? [])
  const object = tab === 'subcatchments' ? 'subcatchment' : NODE_KIND[tab] ? 'node' : 'link'
  for (const t of tables ?? []) {
    if (t.object !== object) continue
    const rows = t.rows.filter((r) => ids.has(String(r[0])))
    if (!rows.length) continue
    t.columns.forEach((c, ci) => {
      if (ci === 0 || SKIP.has(c)) return
      let key = `res_${slug(c)}`
      if (used.has(key)) key = `res_${slug(short(t.title))}_${slug(c)}`
      used.add(key)
      const dayCol = c === 'Time of Max' ? t.columns.indexOf('Days') : -1
      // Volumes the report prints in Mgal or thousands of ft³ are shown in ft³, like the rest of the app.
      const rawUnit = t.units?.[ci]
      const toFt3 = rawUnit === '10^6 gal' ? FT3_PER_MGAL : rawUnit === '1000 ft3' ? 1000 : 0
      let numeric = dayCol < 0
      for (const r of rows) {
        const v = r[ci]
        if (v == null || v === '') continue
        if (typeof v !== 'number') numeric = false
        // "Days" and "Time of Max" are one moment: 0 12:30 reads as 12:30, 1 02:15 as 1 d 02:15.
        const day = dayCol >= 0 ? Number(r[dayCol]) : 0
        const text = typeof v === 'number' && numeric ? (toFt3 ? String(Math.round(v * toFt3)) : fmt(v)) : String(v)
        set(String(r[0]), key, day > 0 ? `${day} d ${text}` : text)
      }
      if (ONLY_IF_ANY.has(t.title) && numeric) {
        for (const id of ids) if (values.get(id)?.[key] == null) set(id, key, '0')
      }
      cols.push({
        key,
        label: sentence(c),
        group: `Results: ${short(t.title)}`,
        num: numeric,
        readOnly: true,
        hint: `${t.title}, from the last run`,
        unitText: toFt3 ? 'ft³' : unitText(rawUnit),
        source: 'result',
        optional: !shown.has(c),
      })
    })
  }
  return { cols, values }
}
