/**
 * The Graphs tab's model: a graph is a list of series (element × variable)
 * drawn for one or more runs (scenario × storm). Series that share a unit share
 * a pane; panes stack on one time axis, rainfall on top. Pure functions here,
 * so they can be tested; the view is components/results/GraphsView.tsx.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { getPref, setPref } from './prefs'
import { formatFt3, showUnit } from './units'

export type SeriesKind = 'node' | 'link' | 'subcatchment' | 'system' | 'lid' | 'ts' | 'dwf' | 'inflow' | 'pat'
export type MapKind = 'node' | 'link' | 'subcatchment'
export type InputKind = 'ts' | 'dwf' | 'inflow' | 'pat'
export const INPUT_KINDS: InputKind[] = ['ts', 'dwf', 'inflow', 'pat']
export const isInputKind = (k: string): k is InputKind => (INPUT_KINDS as string[]).includes(k)
export const isMapKind = (k: string): k is MapKind => k === 'node' || k === 'link' || k === 'subcatchment'

/** "node:J1", "node:J1|head", "system:rainfall", "ts:DESIGN". */
export type SeriesKey = string
export type SeriesRef = { kind: SeriesKind; id: string; variable: string }

export const DEFAULT_VARIABLE: Partial<Record<SeriesKind, string>> = { node: 'depth', link: 'flow', subcatchment: 'runoff', lid: 'inflow' }

export function parseKey(key: SeriesKey): SeriesRef | null {
  const i = key.indexOf(':')
  if (i <= 0) return null
  const kind = key.slice(0, i) as SeriesKind
  let id = key.slice(i + 1)
  let variable = ''
  const bar = id.lastIndexOf('|')
  if (bar > 0) {
    variable = id.slice(bar + 1)
    id = id.slice(0, bar)
  }
  if (!id) return null
  if (kind === 'system') return { kind, id, variable: id }
  return { kind, id, variable: variable || DEFAULT_VARIABLE[kind] || '' }
}

/** The key for a ref; the default variable is left out, as the map's "Show in Graphs" writes it. */
export function keyOf(r: { kind: SeriesKind; id: string; variable?: string }): SeriesKey {
  const v = r.variable && r.kind !== 'system' && r.variable !== DEFAULT_VARIABLE[r.kind] ? `|${r.variable}` : ''
  return `${r.kind}:${r.id}${v}`
}

/** Same series, whichever way its key was written. */
export const sameSeries = (a: SeriesKey, b: SeriesKey) => {
  const x = parseKey(a), y = parseKey(b)
  return Boolean(x && y && x.kind === y.kind && x.id === y.id && x.variable === y.variable)
}

export function uniqueKeys(keys: SeriesKey[]): SeriesKey[] {
  const out: SeriesKey[] = []
  for (const k of keys) {
    const r = parseKey(k)
    if (!r) continue
    const n = keyOf(r)
    if (!out.includes(n)) out.push(n)
  }
  return out
}

// ------------------------------------------------------------------ variables

type UnitKey = 'flow' | 'length' | 'volume' | 'velocity' | 'fraction' | 'rainfall' | 'temp' | 'none'
export type VariableInfo = { id: string; label: string; unit: UnitKey }

/** The same lists the engine readers offer (backend output_service, viewer out.ts). */
export const VARIABLES: Record<MapKind | 'system', VariableInfo[]> = {
  node: [
    { id: 'depth', label: 'Depth', unit: 'length' },
    { id: 'head', label: 'Head', unit: 'length' },
    { id: 'total_inflow', label: 'Total inflow', unit: 'flow' },
    { id: 'lateral_inflow', label: 'Lateral inflow', unit: 'flow' },
    { id: 'overflow', label: 'Flooding', unit: 'flow' },
    { id: 'volume', label: 'Volume', unit: 'volume' },
  ],
  link: [
    { id: 'flow', label: 'Flow', unit: 'flow' },
    { id: 'depth', label: 'Depth', unit: 'length' },
    { id: 'velocity', label: 'Velocity', unit: 'velocity' },
    { id: 'capacity', label: 'Fraction full', unit: 'fraction' },
    { id: 'volume', label: 'Volume', unit: 'volume' },
  ],
  subcatchment: [
    { id: 'runoff', label: 'Runoff', unit: 'flow' },
    { id: 'rainfall', label: 'Rainfall', unit: 'rainfall' },
    { id: 'infil', label: 'Infiltration loss', unit: 'rainfall' },
    { id: 'evap', label: 'Evaporation loss', unit: 'rainfall' },
    { id: 'gw_flow', label: 'Groundwater flow', unit: 'flow' },
    { id: 'gw_elev', label: 'Groundwater elevation', unit: 'length' },
    { id: 'soil_moist', label: 'Soil moisture', unit: 'fraction' },
    { id: 'snow_depth', label: 'Snow depth', unit: 'length' },
  ],
  system: [
    { id: 'rainfall', label: 'Rainfall', unit: 'rainfall' },
    { id: 'runoff', label: 'Runoff', unit: 'flow' },
    { id: 'outflow', label: 'Outfall outflow', unit: 'flow' },
    { id: 'flooding', label: 'Flooding out of the network', unit: 'flow' },
    { id: 'lateral_inflow', label: 'Total lateral inflow', unit: 'flow' },
    { id: 'dwf', label: 'Dry-weather inflow', unit: 'flow' },
    { id: 'gw_inflow', label: 'Groundwater inflow', unit: 'flow' },
    { id: 'rdii', label: 'RDII inflow', unit: 'flow' },
    { id: 'external_inflow', label: 'External inflow', unit: 'flow' },
    { id: 'losses', label: 'Evaporation + infiltration', unit: 'rainfall' },
    { id: 'storage', label: 'Stored volume', unit: 'volume' },
    { id: 'snow_depth', label: 'Snow depth', unit: 'length' },
    { id: 'temperature', label: 'Air temperature', unit: 'temp' },
  ],
}

export const isUsUnits = (flowUnits: string | null | undefined) => ['CFS', 'GPM', 'MGD'].includes(String(flowUnits ?? 'CFS').toUpperCase())

export function unitText(u: UnitKey, flowUnits: string | null | undefined): string {
  const us = isUsUnits(flowUnits)
  switch (u) {
    case 'flow':
      return String(flowUnits ?? 'CFS').toUpperCase()
    case 'length':
      return us ? 'ft' : 'm'
    case 'volume':
      return us ? 'ft³' : 'm³'
    case 'velocity':
      return us ? 'ft/s' : 'm/s'
    case 'rainfall':
      return us ? 'in/hr' : 'mm/hr'
    case 'temp':
      return us ? '°F' : '°C'
    case 'fraction':
      return 'fraction'
    default:
      return ''
  }
}

export const variableInfo = (kind: SeriesKind, variable: string): VariableInfo | undefined =>
  isMapKind(kind) || kind === 'system' ? VARIABLES[kind].find((v) => v.id === variable) : undefined

export const isRainUnit = (unit: string) => /^(in|mm)\s*\/\s*(hr|h)$/i.test(unit.trim())

// ------------------------------------------------------------------ graphs

export type GraphDef = {
  id: string
  name: string
  series: SeriesKey[]
  /** Run ids to draw; null follows the app (the current run, and the compared one if any). */
  runs: string[] | null
  /** The run the % change is measured from; null = the first run. */
  baseline: string | null
  colourBy?: ColourBy | 'auto'
  /** Colours picked by hand: by series key ("node:J1"), or "@runId" when colouring by run. */
  colors?: Record<string, string>
  /** Text size on the chart and in exports. */
  textSize?: TextSize
  /** Line look, by the same key as colours (series key, or "@runId" when colouring by run). */
  styles?: Record<string, SeriesStyle>
  /** Titles, axes, gridlines, legend, your own lines and marks, export size. */
  format?: GraphFormat
}

export type LineDash = 'solid' | 'dash' | 'dot' | 'dashdot'
export type Marker = 'none' | 'circle' | 'square' | 'triangle' | 'diamond'
export type SeriesType = 'line' | 'step' | 'area' | 'bar'
export type SeriesStyle = {
  color?: string
  /** Line width in px (screen) and pt-ish (export). */
  width?: number
  dash?: LineDash
  marker?: Marker
  type?: SeriesType
  /** Left off the chart but kept in the table. Keyed by series. */
  hidden?: boolean
  /** In a pane of its own, with its own y-axis, instead of sharing its unit's pane. Keyed by series. */
  ownPane?: boolean
}
export const DASH_ARRAYS: Record<LineDash, string> = { solid: '', dash: '7 4', dot: '1.5 3', dashdot: '7 3 1.5 3' }
export const LINE_DASHES: { id: LineDash; label: string }[] = [
  { id: 'solid', label: 'Solid' },
  { id: 'dash', label: 'Dashed' },
  { id: 'dot', label: 'Dotted' },
  { id: 'dashdot', label: 'Dash-dot' },
]
export const MARKERS: { id: Marker; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'circle', label: 'Circle' },
  { id: 'square', label: 'Square' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'diamond', label: 'Diamond' },
]
export const SERIES_TYPES: { id: SeriesType; label: string }[] = [
  { id: 'line', label: 'Line' },
  { id: 'step', label: 'Steps' },
  { id: 'area', label: 'Area' },
  { id: 'bar', label: 'Bars' },
]
export type AxisFormat = { min?: number | null; max?: number | null; log?: boolean; label?: string }
/** A horizontal line you draw on a pane (a design flow, a weir crest…). */
export type UserLine = { id: string; pane: string; value: number; label: string; color?: string }
/** A vertical line at a time (hours from the start of the run). */
export type TimeMark = { id: string; x: number; label: string }
export type LegendPlace = 'top' | 'right' | 'bottom' | 'none'
export type GraphFormat = {
  /** Shown above the chart and on exports; empty = the graph's name. */
  title?: string
  subtitle?: string
  grid?: 'both' | 'y' | 'none'
  legend?: LegendPlace
  peaks?: boolean
  /** By pane key (Pane.key). */
  axes?: Record<string, AxisFormat>
  /** The time axis title; empty = automatic. */
  xLabel?: string
  lines?: UserLine[]
  marks?: TimeMark[]
  /** Export size in inches and resolution. */
  exportSize?: { w: number; h: number; dpi: number }
}

export type TextSize = 's' | 'm' | 'l' | 'xl'
export const TEXT_SIZES: { id: TextSize; label: string; scale: number }[] = [
  { id: 's', label: 'Small', scale: 0.9 },
  { id: 'm', label: 'Medium', scale: 1 },
  { id: 'l', label: 'Large', scale: 1.2 },
  { id: 'xl', label: 'Extra large', scale: 1.45 },
]
export const textScale = (t?: TextSize) => TEXT_SIZES.find((x) => x.id === t)?.scale ?? 1

/** Show the current (unsaved) graph next time the Graphs tab draws: "Show in Graphs" lands there. */
export function showCurrentGraph(project: string) {
  setPref(`graph-active:${project}`, 'current')
}

export const newGraphId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Where this browser kept saved graphs before they moved into the project folder. */
const legacyKey = (project: string) => `graphs:${project}`

/** Saved graphs for the open project. They live in its folder (graphs.json), so they
 *  travel with it; graphs this browser kept for it before are moved in once. */
export function useSavedGraphs(project: string) {
  const qc = useQueryClient()
  const key = ['saved-graphs', project]
  const q = useQuery({ queryKey: key, queryFn: async () => parseSaved((await api.getGraphs()).graphs), enabled: Boolean(project), staleTime: Infinity, retry: false })
  const list = useMemo(() => q.data ?? [], [q.data])
  const write = (next: GraphDef[]) => {
    qc.setQueryData(key, next)
    api.putGraphs(next).catch(() => void qc.invalidateQueries({ queryKey: key }))
  }
  const writeRef = useRef(write)
  writeRef.current = write
  useEffect(() => {
    if (!project || !q.isSuccess) return
    const old = parseSaved(getPref(legacyKey(project), '[]'))
    if (!old.length) return
    setPref(legacyKey(project), '[]')
    writeRef.current([...list, ...old.filter((g) => !list.some((x) => x.id === g.id))])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, q.isSuccess])
  return [list, write] as const
}

export function parseSaved(v: unknown): GraphDef[] {
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return []
    }
  }
  return Array.isArray(v) ? (v as GraphDef[]).filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.series)) : []
}

// ------------------------------------------------------------------ panes

export type PaneSeries = { key: SeriesKey; ref: SeriesRef; label: string; unit: string; /** Rainfall: drawn hanging from the top of its own pane. */ rain?: boolean; /** In a pane of its own. */ own?: boolean }
/** `key` names the pane for its settings: "cfs", "rain:in/hr", or "own:node:J1". */
export type Pane = { key: string; unit: string; title: string; rain: boolean; series: PaneSeries[] }

/**
 * One pane per unit, in the order the units first appear; rainfall first.
 * Never two y-scales on one pane: a new unit gets a pane of its own.
 */
export function groupPanes(series: PaneSeries[]): Pane[] {
  const byUnit = new Map<string, PaneSeries[]>()
  for (const s of series) {
    // System runoff is often ten times the outfall flow and flooding: on one scale it flattens them,
    // so it gets a pane of its own when it shares one with other flows.
    const runoff = String(s.key).split('|')[0] === 'system:runoff' && series.some((o) => o !== s && o.unit === s.unit && !o.rain && !o.own)
    const k = s.own ? `own:${s.key}` : runoff ? `runoff:${s.unit}` : `${s.rain ? 'rain:' : ''}${s.unit}`
    byUnit.set(k, [...(byUnit.get(k) ?? []), s])
  }
  const panes = [...byUnit].map(([key, list]) => {
    const unit = list[0]!.unit
    const rain = Boolean(list[0]!.rain)
    const labels = [...new Set(list.map((s) => s.label))]
    const title = key.startsWith('runoff:') ? 'Runoff into the system' : labels.length === 1 ? labels[0]! : rain ? 'Rainfall' : key === unit && series.some((o) => String(o.key).split('|')[0] === 'system:runoff') ? 'Outfall flow and flooding' : unitTitle(unit)
    const own = list[0]!.own ? `${list[0]!.ref.kind === 'system' ? 'System' : list[0]!.ref.id} ` : ''
    return { key, unit, title: unit && unit !== 'fraction' ? `${own}${own ? title.toLowerCase() : title} (${showUnit(unit)})` : `${own}${title}`, rain, series: list }
  })
  return [...panes.filter((p) => p.rain), ...panes.filter((p) => !p.rain)]
}

function unitTitle(unit: string): string {
  if (isRainUnit(unit)) return 'Rainfall'
  if (/^(cfs|gpm|mgd|cms|lps|mld)$/i.test(unit)) return 'Flow'
  if (unit === 'ft' || unit === 'm') return 'Depth or level'
  if (unit === 'ft/s' || unit === 'm/s') return 'Velocity'
  if (unit === 'ft³' || unit === 'm³') return 'Volume'
  if (unit === 'fraction') return 'Fraction'
  return 'Value'
}

// ------------------------------------------------------------------ colour and line style

// Distinct in light and dark themes; the first is the app accent. Checked with the dataviz palette validator.
export const PALETTE = ['#2F80C8', '#D9861A', '#2E9E6B', '#C0392B', '#8E5BD6', '#13A3B5', '#B8860B', '#D6457A']
export const PRINT_PALETTE = ['#1f6fe0', '#c4620a', '#1e8a55', '#b3261e', '#7048c8', '#0e8597', '#8f6a05', '#b8336a']
export const DASHES = ['', '7 4', '2 3', '9 3 2 3']

export type ColourBy = 'run' | 'element'

/**
 * Colour the dimension that varies most where the eye compares: with one
 * series per pane, colour by run; otherwise colour by series and tell runs
 * apart by line style. The other dimension gets the dashes.
 */
export function autoColourBy(panes: Pane[], runCount: number): ColourBy {
  if (runCount <= 1) return 'element'
  return panes.every((p) => p.series.length <= 1) ? 'run' : 'element'
}

/**
 * Colour and dash for series i (in graph order; `inPane` is its place within its
 * pane) in run j (in run order). Stable: never by rank.
 */
export function styleFor(i: number, j: number, by: ColourBy, print = false, inPane = i): { color: string; dash: string } {
  const pal = print ? PRINT_PALETTE : PALETTE
  // Colour by run: series in one pane differ by dash. Colour by series: runs differ by dash.
  const [c, d] = by === 'run' ? [j, inPane] : [i, j]
  // Past eight colours, they repeat with a different line style.
  const extra = Math.floor(c / pal.length)
  return { color: pal[c % pal.length]!, dash: DASHES[(d + extra) % DASHES.length]! }
}

// ------------------------------------------------------------------ reference lines

export type RefLine = { value: number; label: string }
type Props = Record<string, unknown>
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)

/** Full-pipe flow of a circular conduit by Manning, in the model's flow units. */
export function fullPipeFlow(link: Props, nodes: Map<string, Props>, flowUnits: string): number | null {
  if (String(link.shape ?? '').toUpperCase() !== 'CIRCULAR') return null
  const d = num(link.diameter), n = num(link.roughness), len = num(link.length)
  const up = nodes.get(String(link.from_node ?? '')), dn = nodes.get(String(link.to_node ?? ''))
  if (!(d > 0 && n > 0 && len > 0) || !up || !dn) return null
  const zUp = num(up.elevation) + (num(link.in_offset) || 0)
  const zDn = num(dn.elevation) + (num(link.out_offset) || 0)
  const s = (zUp - zDn) / len
  if (!(s > 0)) return null
  const us = isUsUnits(flowUnits)
  const q = ((us ? 1.486 : 1) / n) * ((Math.PI * d * d) / 4) * Math.pow(d / 4, 2 / 3) * Math.sqrt(s) * (num(link.barrels) || 1)
  const per: Record<string, number> = { CFS: 1, GPM: 448.831, MGD: 0.646317, CMS: 1, LPS: 1000, MLD: 86.4 }
  return q * (per[String(flowUnits).toUpperCase()] ?? 1)
}

/** Lines a pane can show from the model: max depth, rim, full depth, full-pipe flow. */
export function referenceLines(
  pane: Pane,
  features: Map<string, Props>,
  nodes: Map<string, Props>,
  flowUnits: string,
): RefLine[] {
  const ids = new Set(pane.series.map((s) => s.ref.id))
  // "Full" is the same line for every pipe.
  if (pane.series.length && pane.series.every((s) => s.ref.kind === 'link' && s.ref.variable === 'capacity')) return [{ value: 1, label: 'Full' }]
  // A few elements at most, or the lines turn into a second set of data.
  if (ids.size > 3) return []
  const one = ids.size === 1
  const out: RefLine[] = []
  const add = (value: number, what: string, id: string) => {
    if (!Number.isFinite(value)) return
    if (out.some((r) => Math.abs(r.value - value) < 1e-9)) return
    out.push({ value, label: one ? what : `${what}, ${id}` })
  }
  for (const s of pane.series) {
    const { kind, id, variable } = s.ref
    const p = features.get(`${kind}:${id}`)
    if (!p) continue
    if (kind === 'node') {
      const md = num(p.max_depth)
      if (variable === 'depth' && md > 0) add(md, 'Max depth', id)
      if (variable === 'head' && md > 0) add(num(p.elevation) + md, 'Rim', id)
    } else if (kind === 'link' && String(p.link_kind ?? 'conduit') === 'conduit') {
      const d = num(p.diameter)
      if (variable === 'depth' && d > 0) add(d, 'Full depth', id)
      if (variable === 'capacity') add(1, 'Full', id)
      if (variable === 'flow') {
        const q = fullPipeFlow(p, nodes, flowUnits)
        if (q != null) add(q, 'Full-pipe flow', id)
      }
    }
  }
  return out.slice(0, 4)
}

// ------------------------------------------------------------------ axes

/** 1, 2, 2.5, 5 × 10^n ticks from 0 (or below) to past `hi`. */
/** Log-scale ticks: powers of ten, with 2 and 5 between when there are few decades. */
export function logTicks(lo: number, hi: number): number[] {
  const a = Math.floor(Math.log10(Math.max(lo, 1e-12)))
  const b = Math.ceil(Math.log10(Math.max(hi, lo * 10, 1e-11)))
  const out: number[] = []
  for (let e = a; e <= b; e++) {
    const p = Math.pow(10, e)
    out.push(Number(p.toPrecision(12)))
    if (b - a <= 3 && e < b) out.push(Number((2 * p).toPrecision(12)), Number((5 * p).toPrecision(12)))
  }
  return out
}

export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1]
  if (hi - lo < 1e-12) {
    const pad = Math.abs(hi) * 0.1 || 1
    lo -= pad
    hi += pad
  }
  const raw = (hi - lo) / Math.max(1, count)
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag
  const a = Math.floor(lo / step + 1e-9) * step
  const b = Math.ceil(hi / step - 1e-9) * step
  const out: number[] = []
  for (let v = a; v <= b + step / 2; v += step) out.push(Number(v.toPrecision(12)))
  return out
}

const HOUR_STEPS = [1 / 60, 5 / 60, 10 / 60, 15 / 60, 0.5, 1, 2, 3, 6, 12, 24, 48, 72, 168]

/** Time ticks (in hours) on round clock steps; `offset` is the clock hour at x = 0. */
export function timeTicks(lo: number, hi: number, maxTicks: number, offset = 0): number[] {
  const span = hi - lo
  if (!(span > 0)) return [lo]
  const step = HOUR_STEPS.find((s) => span / s <= maxTicks) ?? Math.ceil(span / maxTicks / 168) * 168
  const first = Math.ceil((lo + offset) / step - 1e-9) * step - offset
  const out: number[] = []
  for (let t = first; t <= hi + 1e-9; t += step) out.push(Number(t.toFixed(6)))
  return out
}

/** "2024-06-01 00:05:00" or "2024-06-01T00:05:00" → ms, read as UTC so every run lines up the same way. */
export function parseStamp(s: string | undefined): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s ?? '')
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0)) : NaN
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const fmtDay = (ms: number) => {
  const d = new Date(Math.round(ms / 60_000) * 60_000)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}
export const fmtClock = (ms: number) => {
  const d = new Date(Math.round(ms / 60_000) * 60_000)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}
/** Hours as "h:mm" (or "2d 3:00"). */
export const fmtElapsed = (h: number) => {
  const m = Math.round(h * 60)
  const d = Math.floor(m / 1440)
  const r = m - d * 1440
  return `${d ? `${d}d ` : ''}${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`
}

/** Readable numbers: 3 significant figures, no trailing zeros, thousands as is. */
export const fmtNum = (v: number) =>
  !Number.isFinite(v) ? '—' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : String(Number(v.toPrecision(3)))

/** "+12%" / "−40%": the change from `b` to `a`, blank when it means nothing. */
export function pctChange(a: number | null | undefined, b: number | null | undefined): string {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b) < 1e-9) return '—'
  const d = ((a - b) / Math.abs(b)) * 100
  if (Math.abs(d) < 0.5) return '0%'
  return `${d > 0 ? '+' : '−'}${Math.abs(d) >= 10 ? Math.abs(d).toFixed(0) : Math.abs(d).toFixed(1)}%`
}

/** Volumes as people read them: ft³ stays ft³ ("1.05 million ft³"), others as they are. */
export function readableVolume(v: number, unit: string): { v: number; unit: string; text: string } {
  if (unit === 'ft³') return { v, unit, text: formatFt3(v) }
  return { v, unit, text: `${fmtNum(v)} ${unit}` }
}
