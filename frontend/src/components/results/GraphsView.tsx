/**
 * Graphs: saved and quick graphs on the left; on the right the picked graph,
 * its panes stacked on one time axis, and one table that is both its legend
 * and its numbers. A series is element × variable; every series is drawn for
 * each run picked (scenario × storm). See lib/graphs.ts for the rules.
 */

import { useEffect, useMemo, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import * as DM from '@radix-ui/react-dropdown-menu'
import {
  Bookmark,
  ChartLine as ChartLineIcon,
  ChevronDown,
  Copy,
  Crosshair,
  Download,
  Droplets,
  Ellipsis,
  Paintbrush,
  FileImage,
  Gauge,
  Layers,
  Leaf,
  MousePointerClick,
  Plus,
  Presentation,
  Sheet,
  Waves,
  X,
} from 'lucide-react'
import { Button, PageHeader, useToast } from '../ui'
import { AlertDialog } from '../ui/AlertDialog'
import { SectionNav, type SectionNavItem } from '../layout/SectionNav'
import { setPref, usePref } from '../../lib/prefs'
import { cn } from '../../lib/cn'
import { useElementMenu } from '../ElementMenu'
import { useCompare } from '../../lib/compare'
import { lidSeriesAtPeriods, lidUnit, parseLidReports, usedColumns, type LidReport } from '../../lib/lidReport'
import { api, type ModelNetwork, type TimeSeriesResponse } from '../../api/client'
import { parseTimeseries, type InputSeries } from '../../lib/inputSeries'
import { dwfProfile, inflowSeries, parseDwf, parseInflows, parsePatterns, patternSeries } from '../../lib/inflows'
import { useRunSummary } from '../RunSummaryCard'
import { BRIEF_HOURS, problemsFromSummary } from './ProblemsList'
import { flowVolumeUnit, rainDepthUnit, seriesStats } from './chartZoom'
import {
  autoColourBy,
  DEFAULT_VARIABLE,
  DASH_ARRAYS,
  fmtClock,
  fmtDay,
  fmtElapsed,
  fmtNum,
  groupPanes,
  isInputKind,
  isMapKind,
  isUsUnits,
  keyOf,
  newGraphId,
  parseKey,
  parseStamp,
  pctChange,
  readableVolume,
  referenceLines,
  sameSeries,
  styleFor,
  TEXT_SIZES,
  textScale,
  uniqueKeys,
  unitText,
  useSavedGraphs,
  variableInfo,
  VARIABLES,
  type ColourBy,
  type GraphFormat,
  type SeriesStyle,
  type GraphDef,
  type InputKind,
  type MapKind,
  type PaneSeries,
  type SeriesKey,
  type SeriesKind,
  type SeriesRef,
} from '../../lib/graphs'
import { GraphChart, type ChartLine, type ChartPane, type Step, type TimeMode, type XRange } from './graphs/GraphChart'
import { GraphsSidebar } from './graphs/GraphsSidebar'
import { GraphFormatPanel } from './graphs/GraphFormatPanel'
import { AddSeriesDialog, NameDialog, RunsDialog, type PickGroup, type RunInfo } from './graphs/GraphDialogs'
import { copyPng, saveCsv, savePng, saveSvg, type Figure } from './graphs/exportGraph'
import { showUnit } from '../../lib/units'

export type GraphKind = MapKind
/** "node:J1", "node:J1|head", "system:rainfall", "ts:DESIGN" */
export type GraphKey = SeriesKey

/** Lines on one graph (series × runs) before the rest are left off. */
const MAX_LINES = 48
/** Elements a quick graph shows, worst or first. */
const QUICK_MAX = 8

const GROUPS: { label: string; kind: SeriesKind; match?: (p: Record<string, unknown>) => boolean }[] = [
  { label: 'Junction', kind: 'node', match: (p) => p.node_kind === 'junction' },
  { label: 'Outfall', kind: 'node', match: (p) => p.node_kind === 'outfall' },
  { label: 'Storage', kind: 'node', match: (p) => p.node_kind === 'storage' },
  { label: 'Divider', kind: 'node', match: (p) => p.node_kind === 'divider' },
  { label: 'Conduit', kind: 'link', match: (p) => p.link_kind === 'conduit' },
  { label: 'Pump', kind: 'link', match: (p) => p.link_kind === 'pump' },
  { label: 'Orifice', kind: 'link', match: (p) => p.link_kind === 'orifice' },
  { label: 'Weir', kind: 'link', match: (p) => p.link_kind === 'weir' },
  { label: 'Outlet', kind: 'link', match: (p) => p.link_kind === 'outlet' },
  { label: 'Subcatchment', kind: 'subcatchment' },
]
const INPUT_LABEL: Record<InputKind, string> = { ts: 'Time series', dwf: 'Dry-weather inflow', inflow: 'External inflow', pat: 'Pattern' }

type Active = { kind: 'current' } | { kind: 'saved'; id: string } | { kind: 'quick'; id: string }
const activeId = (a: Active) => (a.kind === 'current' ? 'current' : `${a.kind}:${a.id}`)
const parseActive = (s: string): Active => {
  if (s.startsWith('saved:')) return { kind: 'saved', id: s.slice(6) }
  if (s.startsWith('quick:')) return { kind: 'quick', id: s.slice(6) }
  return { kind: 'current' }
}
type Settings = Pick<GraphDef, 'runs' | 'baseline' | 'colourBy' | 'colors' | 'textSize'>

export function GraphsView({
  network,
  checked,
  onCheckedChange,
  mapSelection,
  hasResults,
  runStamp,
  onShowOnMap,
  onSelectElement,
  height,
}: {
  network: ModelNetwork
  /** The current (unsaved) graph's series; the map's "Show in Graphs" adds here. */
  checked: GraphKey[]
  onCheckedChange: (next: GraphKey[]) => void
  /** What is selected on the map right now, offered as "Add map selection". */
  mapSelection: { object_type: string; id: string }[]
  hasResults: boolean
  /** Changes after each run so graphs refetch. */
  runStamp?: string
  onShowOnMap: (item: { object_type: GraphKind; id: string }) => void
  /** Select it and show its properties in the inspector. */
  onSelectElement?: (item: { object_type: GraphKind; id: string }) => void
  height: number
  stacked?: boolean
}) {
  const { toast } = useToast()
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject })
  const path = project.data?.path ?? ''
  const flowUnits = String(project.data?.flow_units ?? 'CFS').toUpperCase()
  const us = isUsUnits(flowUnits)
  const [saved, setSaved] = useSavedGraphs(path)
  const active = parseActive(usePref(`graph-active:${path}`, 'current'))
  const setActive = (a: Active) => setPref(`graph-active:${path}`, activeId(a))
  const settingsRaw = usePref(`graph-current:${path}`, '{}')
  const currentSettings: Settings = useMemo(() => {
    try {
      return { runs: null, baseline: null, ...JSON.parse(settingsRaw) }
    } catch {
      return { runs: null, baseline: null }
    }
  }, [settingsRaw])
  const setCurrentSettings = (s: Settings) => setPref(`graph-current:${path}`, JSON.stringify(s))

  // "Show in Graphs" on the map sets the series and picks the current graph (MapPage).
  const setChecked = onCheckedChange
  // The variable a tick in the element list adds, per kind.
  const tickVarsRaw = usePref('graph-tick-variable', '{}')
  const tickVars = useMemo((): Partial<Record<MapKind, string>> => {
    try {
      return JSON.parse(tickVarsRaw)
    } catch {
      return {}
    }
  }, [tickVarsRaw])
  const variableFor = (k: MapKind) => tickVars[k] ?? DEFAULT_VARIABLE[k] ?? ''

  // ---------------------------------------------------------------- model inputs
  const secQ = (n: string) => ({ queryKey: ['section', n], queryFn: () => api.getSection(n), retry: false, staleTime: 30_000 })
  const tsQ = useQuery(secQ('TIMESERIES'))
  const dwfQ = useQuery(secQ('DWF'))
  const infQ = useQuery(secQ('INFLOWS'))
  const patQ = useQuery(secQ('PATTERNS'))
  const gageQ = useQuery(secQ('RAINGAGES'))
  const series = useMemo(() => parseTimeseries(tsQ.data?.rows ?? []), [tsQ.data])
  // Time series that rain gages read, with the gage's format (INTENSITY, VOLUME, CUMULATIVE).
  const rainSeries = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of gageQ.data?.rows ?? []) {
      const v = r.values.map((x) => x.replace(/^"|"$/g, ''))
      if ((v[4] ?? '').toUpperCase() === 'TIMESERIES' && v[5]) m.set(v[5].toUpperCase(), (v[1] ?? 'INTENSITY').toUpperCase())
    }
    return m
  }, [gageQ.data])
  const inputs = useMemo(() => {
    const patterns = parsePatterns(patQ.data?.rows ?? [])
    const dwf = parseDwf(dwfQ.data?.rows ?? []).filter((d) => d.constituent.toUpperCase() === 'FLOW').map((d) => dwfProfile(d, patterns))
    const tsBy = new Map(series.map((x) => [x.name.toUpperCase(), x]))
    const inflow = parseInflows(infQ.data?.rows ?? [])
      .filter((f) => f.constituent.toUpperCase() === 'FLOW')
      .map((f) => inflowSeries(f, f.series ? tsBy.get(f.series.toUpperCase()) : undefined))
    const pat = [...patterns.values()].map(patternSeries)
    return { ts: series, dwf, inflow, pat } as Record<InputKind, InputSeries[]>
  }, [series, dwfQ.data, infQ.data, patQ.data])

  // ---------------------------------------------------------------- runs
  const cmp = useCompare(runStamp)
  const matrixQ = useQuery({ queryKey: ['run-matrix', runStamp], queryFn: api.runMatrix, enabled: hasResults, retry: false, staleTime: 30_000 })
  const scenarioName = (id: string) => matrixQ.data?.scenarios.find((s) => s.id === id)?.name ?? id
  const stormName = (id: string) => matrixQ.data?.storms.find((s) => s.id === id)?.name ?? id
  const runInfos: RunInfo[] = useMemo(() => {
    if (!hasResults || !cmp.current) return []
    return [
      { id: cmp.current.id, label: cmp.current.label, scenario: cmp.current.scenario_id, storm: cmp.current.storm_id, current: true },
      ...cmp.targets.filter((t) => t.has_results).map((t) => ({ id: t.id, label: t.label, scenario: t.scenario_id, storm: t.storm_id, current: false })),
    ]
  }, [hasResults, cmp.current, cmp.targets])
  const defaultRuns = [cmp.current?.id, cmp.target?.id].filter((x): x is string => Boolean(x))

  // ---------------------------------------------------------------- results catalogues
  const sysVarsQ = useQuery({ queryKey: ['system-variables', runStamp], queryFn: api.getSystemVariables, enabled: hasResults, retry: false, staleTime: 60_000 })
  const sysVars = sysVarsQ.data?.variables ?? []
  const lidQ = useQuery({ queryKey: ['lid-reports', 'current', runStamp], queryFn: () => api.lidReports('current'), enabled: hasResults, retry: false, staleTime: 60_000 })
  const lidReports = useMemo(() => parseLidReports((lidQ.data?.reports ?? []).map((r) => r.text)), [lidQ.data])
  const lidCols = useMemo(() => usedColumns(lidReports), [lidReports])
  const lidUs = lidReports[0]?.us ?? us
  const summary = useRunSummary(hasResults ? [project.data?.inp_path, runStamp] : null)
  const problems = useMemo(() => (summary.data?.available ? problemsFromSummary(summary.data) : []), [summary.data])

  const features = useMemo(() => {
    const m = new Map<string, Record<string, unknown>>()
    for (const f of network.geojson?.features ?? []) {
      const p = (f.properties ?? {}) as Record<string, unknown>
      m.set(`${p.object_type}:${p.id}`, p)
    }
    return m
  }, [network])
  const nodeProps = useMemo(() => {
    const m = new Map<string, Record<string, unknown>>()
    for (const [k, p] of features) if (k.startsWith('node:')) m.set(String(p.id), p)
    return m
  }, [features])

  const pickGroups: PickGroup[] = useMemo(() => {
    const feats = network.geojson?.features ?? []
    const sort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
    const groups: PickGroup[] = GROUPS.map((g) => ({
      kind: g.kind,
      label: g.label,
      ids: feats
        .filter((f) => f.properties?.object_type === g.kind && (!g.match || g.match(f.properties as Record<string, unknown>)))
        .map((f) => String(f.properties?.id ?? ''))
        .filter(Boolean)
        .sort(sort),
    }))
    groups.unshift({ kind: 'system', label: 'System', ids: sysVars.map((v) => v.id), name: (id) => sysVars.find((v) => v.id === id)?.label ?? id })
    groups.push({ kind: 'lid', label: 'LID unit', ids: lidReports.map((r) => r.key) })
    for (const k of ['ts', 'dwf', 'inflow', 'pat'] as InputKind[]) groups.push({ kind: k, label: INPUT_LABEL[k], ids: inputs[k].filter((s) => !s.file).map((s) => s.name) })
    return groups
  }, [network, sysVars, lidReports, inputs])

  // ---------------------------------------------------------------- quick graphs
  const outfalls = pickGroups.find((g) => g.label === 'Outfall')?.ids ?? []
  const rainKey = sysVars.some((v) => v.id === 'rainfall') ? ['system:rainfall'] : []
  const flooded = problems.filter((p) => p.kind === 'flooding')
  const surcharged = problems.filter((p) => p.kind === 'surcharge' && p.severity >= BRIEF_HOURS)
  const selKeys = uniqueKeys(mapSelection.filter((s) => isMapKind(s.object_type)).map((s) => `${s.object_type}:${s.id}`))
  const quick = [
    hasResults && { id: 'system', label: 'System flows', icon: Waves, count: null, keys: ['system:rainfall', 'system:runoff', 'system:outflow', 'system:flooding'].filter((k) => sysVars.some((v) => `system:${v.id}` === k)), description: 'Rainfall, runoff, outfall outflow and flooding for the whole model.' },
    hasResults && outfalls.length > 0 && { id: 'outfalls', label: 'Outfall inflows', icon: Droplets, count: outfalls.length, keys: [...rainKey, ...outfalls.slice(0, QUICK_MAX).map((id) => `node:${id}|total_inflow`)], description: outfalls.length > QUICK_MAX ? `The first ${QUICK_MAX} of ${outfalls.length} outfalls.` : 'What reaches each outfall.' },
    hasResults && { id: 'flooded', label: 'Flooded nodes', icon: Droplets, count: flooded.length, keys: flooded.length ? [...rainKey, ...flooded.slice(0, QUICK_MAX).map((p) => `node:${p.id}|overflow`)] : [], description: flooded.length > QUICK_MAX ? `The ${QUICK_MAX} worst of ${flooded.length} flooded nodes, by flood volume.` : 'Flooding at each node that flooded, worst first.', empty: 'No node flooded in this run.' },
    hasResults && { id: 'surcharged', label: 'Surcharged pipes', icon: Gauge, count: surcharged.length, keys: surcharged.slice(0, QUICK_MAX).map((p) => `link:${p.id}|capacity`), description: surcharged.length > QUICK_MAX ? `The ${QUICK_MAX} pipes full longest, of ${surcharged.length}.` : 'How full each pipe that ran full was, longest first.', empty: 'No pipe ran full in this run.' },
    hasResults && lidReports.length > 0 && { id: 'lid', label: 'LID units', icon: Leaf, count: lidReports.length, keys: lidReports.slice(0, QUICK_MAX).map((r) => `lid:${r.key}`), description: 'Inflow to each LID unit.' },
    selKeys.length > 0 && { id: 'selection', label: 'Map selection', icon: MousePointerClick, count: selKeys.length, keys: selKeys, description: 'What is selected on the map.' },
  ].filter(Boolean) as { id: string; label: string; icon: typeof Waves; count: number | null; keys: string[]; description: string; empty?: string }[]

  // ---------------------------------------------------------------- the graph shown
  const savedGraph = active.kind === 'saved' ? saved.find((g) => g.id === active.id) : undefined
  const quickGraph = active.kind === 'quick' ? quick.find((q) => q.id === active.id) : undefined
  const shown: Active = savedGraph ? active : quickGraph ? active : { kind: 'current' }
  const graph: GraphDef = savedGraph
    ? savedGraph
    : quickGraph
      ? { id: `quick-${quickGraph.id}`, name: quickGraph.label, series: quickGraph.keys, ...currentSettings }
      : { id: 'current', name: 'Current graph', series: uniqueKeys(checked), ...currentSettings }
  const scale = textScale(graph.textSize)
  const colorOf = (id: string, auto: string) => graph.styles?.[id]?.color ?? graph.colors?.[id] ?? auto
  const styleOf = (key: string): SeriesStyle => graph.styles?.[key] ?? {}
  const fmt: GraphFormat = graph.format ?? {}

  /** Change the graph shown. A quick graph becomes the current graph first. */
  const update = (patch: Partial<GraphDef>) => {
    if (savedGraph) {
      setSaved(saved.map((g) => (g.id === savedGraph.id ? { ...g, ...patch } : g)))
      return
    }
    const { series: s, ...rest } = patch
    if (quickGraph) {
      setChecked(s ?? graph.series)
      setCurrentSettings({ runs: graph.runs, baseline: graph.baseline, colourBy: graph.colourBy, colors: graph.colors, textSize: graph.textSize, ...rest })
      setActive({ kind: 'current' })
      return
    }
    if (s) setChecked(s)
    if (Object.keys(rest).length) setCurrentSettings({ ...currentSettings, ...rest })
  }

  const runIds = (graph.runs ?? defaultRuns).filter((id) => runInfos.some((r) => r.id === id))
  const runs = (runIds.length ? runIds : defaultRuns.filter((id) => runInfos.some((r) => r.id === id))).map((id) => runInfos.find((r) => r.id === id)!)
  const baseline = runs.find((r) => r.id === graph.baseline) ?? runs[0]
  // Short run names: the part that differs between them.
  const sameStorm = runs.length > 1 && runs.every((r) => r.storm && r.storm === runs[0]!.storm)
  const sameScenario = runs.length > 1 && runs.every((r) => r.scenario && r.scenario === runs[0]!.scenario)
  const runName = (r: RunInfo) => (sameStorm && r.scenario ? scenarioName(r.scenario) : sameScenario && r.storm ? stormName(r.storm) : r.label)

  // ---------------------------------------------------------------- series → panes
  const refs = graph.series.map(parseKey).filter((r): r is SeriesRef => Boolean(r))
  const lidVariables = lidCols.map((c) => ({ id: c.id, label: c.label, unit: lidUnit(c, lidUs) }))
  const describe = (r: SeriesRef): { name: string; variable: string; unit: string; step: Step; rain: boolean } => {
    if (isMapKind(r.kind) || r.kind === 'system') {
      const info = variableInfo(r.kind, r.variable)
      const unit = info ? unitText(info.unit, flowUnits) : ''
      return {
        name: r.kind === 'system' ? 'System' : r.id,
        variable: info?.label ?? (sysVars.find((v) => v.id === r.variable)?.label || r.variable),
        unit,
        step: r.variable === 'rainfall' ? 'before' : 'line',
        rain: r.variable === 'rainfall',
      }
    }
    if (r.kind === 'lid') {
      const c = lidVariables.find((x) => x.id === r.variable) ?? lidVariables[0]
      return { name: r.id, variable: c?.label ?? r.variable, unit: c?.unit ?? '', step: 'line', rain: false }
    }
    const k = r.kind as InputKind
    if (k === 'ts') {
      const fmt = rainSeries.get(r.id.toUpperCase())
      const unit = fmt === 'INTENSITY' ? (us ? 'in/hr' : 'mm/hr') : fmt ? (us ? 'in' : 'mm') : ''
      return { name: r.id, variable: fmt ? 'Rainfall' : INPUT_LABEL.ts, unit, step: 'after', rain: fmt === 'INTENSITY' }
    }
    return { name: r.id, variable: INPUT_LABEL[k], unit: k === 'pat' ? 'multiplier' : flowUnits, step: 'after', rain: false }
  }
  const paneSeries: PaneSeries[] = refs.map((r) => {
    const d = describe(r)
    return { key: keyOf(r), ref: r, label: d.variable, unit: d.unit, rain: d.rain, own: styleOf(keyOf(r)).ownPane }
  })
  const basePanes = groupPanes(paneSeries)

  // Result fetches: one per series and run.
  const resultRefs = refs.filter((r) => isMapKind(r.kind) || r.kind === 'system')
  const pairs = resultRefs.flatMap((r) => runs.map((run) => ({ r, run }))).slice(0, MAX_LINES)
  const fetched = useQueries({
    queries: pairs.map(({ r, run }) => ({
      queryKey: ['graph-series', run.current ? `current:${runStamp}` : run.id, r.kind, r.id, r.variable],
      queryFn: (): Promise<TimeSeriesResponse> =>
        r.kind === 'system'
          ? run.current
            ? api.getSystemSeries(r.id)
            : api.runSystemSeries(run.id, r.id)
          : run.current
            ? r.kind === 'node'
              ? api.getNodeSeries(r.id, r.variable)
              : r.kind === 'link'
                ? api.getLinkSeries(r.id, r.variable)
                : api.getSubcatchmentSeries(r.id, r.variable)
            : api.runSeries(run.id, r.kind as MapKind, r.id, r.variable),
      enabled: hasResults,
      retry: false,
      staleTime: 60_000,
    })),
  })
  const resultOf = (r: SeriesRef, run: RunInfo) => {
    const i = pairs.findIndex((p) => p.r === r && p.run.id === run.id)
    return i < 0 ? undefined : fetched[i]
  }
  const hasLid = refs.some((r) => r.kind === 'lid')
  const lidRuns = useQueries({
    queries: runs.map((run) => ({
      queryKey: ['lid-reports', run.current ? 'current' : run.id, runStamp],
      queryFn: () => api.lidReports(run.current ? 'current' : run.id),
      enabled: hasResults && hasLid,
      retry: false,
      staleTime: 60_000,
    })),
  })
  const lidParsed = useMemo(() => lidRuns.map((q) => (q.data ? parseLidReports(q.data.reports.map((r) => r.text)) : null)), [lidRuns])
  const periodsQ = useQuery({ queryKey: ['out-periods-graphs', runStamp], queryFn: api.getOutPeriods, enabled: hasResults && hasLid, retry: false, staleTime: 60_000 })

  // When each run starts (ms): the first report is one step in.
  const runStart = runs.map((run) => {
    for (const r of resultRefs) {
      const d = resultOf(r, run)?.data
      if (d?.times?.length) return parseStamp(d.times[0]) - d.report_step_sec * 1000
    }
    return NaN
  })
  const lidStart = periodsQ.data?.times.length ? parseStamp(periodsQ.data.times[0]) - periodsQ.data.report_step_sec * 1000 : NaN
  const t0 = runStart.find(Number.isFinite) ?? (Number.isFinite(lidStart) ? lidStart : undefined)
  const startsAgree = runStart.every((t) => !Number.isFinite(t) || Math.abs(t - t0!) < 60_000)
  const [axisPref, setAxisPref] = [usePref('graph-time', 'date'), (v: string) => setPref('graph-time', v)]
  const time: TimeMode = axisPref !== 'elapsed' && t0 != null && Number.isFinite(t0) && startsAgree ? { kind: 'clock', t0 } : { kind: 'elapsed' }

  type Built = { line: ChartLine; colorKey: string; ref: SeriesRef; seriesIndex: number; run: RunInfo | null; error?: string; note?: string; unit: string; loading: boolean }
  const built: Built[] = []
  const nRuns = runs.length
  const colourBy: ColourBy = graph.colourBy && graph.colourBy !== 'auto' ? graph.colourBy : autoColourBy(basePanes, nRuns)
  // A series' place within its pane: with colour by run, it sets the line style.
  const inPane = (r: SeriesRef) => {
    const p = basePanes.find((x) => x.series.some((s) => sameSeries(s.key, keyOf(r))))
    return Math.max(0, p?.series.findIndex((s) => sameSeries(s.key, keyOf(r))) ?? 0)
  }
  refs.forEach((r, i) => {
    const d = describe(r)
    const name = r.kind === 'system' ? d.variable : `${d.name} ${d.variable.toLowerCase()}`
    if (isInputKind(r.kind)) {
      const s = inputs[r.kind].find((x) => x.name === r.id)
      const xs = s ? s.hours.map((h) => (s.start != null && t0 != null && Number.isFinite(t0) ? (s.start - t0) / 3_600_000 + h : h)) : []
      const st = styleFor(i, 0, 'element')
      built.push({ colorKey: keyOf(r), line: { id: `${r.kind}:${r.id}`, label: name, color: colorOf(keyOf(r), st.color), dash: st.dash, xs, ys: s?.values ?? [], step: d.step }, ref: r, seriesIndex: i, run: null, unit: d.unit, loading: false, error: s?.file ? `Reads its values from ${s.file}, which isn’t drawn here.` : !s ? 'Not in the model any more.' : undefined })
      return
    }
    runs.forEach((run, j) => {
      const st = styleFor(i, j, colourBy, false, inPane(r))
      const id = `${keyOf(r)}@${run.id}`
      const label = name
      const runLabel = nRuns > 1 ? runName(run) : undefined
      // A picked colour follows what the colour stands for: the element, or the run.
      const colorKey = colourBy === 'run' && nRuns > 1 ? `@${run.id}` : keyOf(r)
      if (r.kind === 'lid') {
        const reports: LidReport[] | null = lidParsed[j] ?? null
        const rep = reports?.find((x) => x.key === r.id)
        const step = periodsQ.data?.report_step_sec ?? 0
        const n = periodsQ.data?.times.length ?? 0
        const ys = rep && step && n ? lidSeriesAtPeriods(rep, r.variable, step, n) : []
        built.push({ colorKey, line: { id, label, run: runLabel, color: colorOf(colorKey, st.color), dash: st.dash, xs: ys.map((_, k) => ((k + 1) * step) / 3600), ys, step: 'line' }, ref: r, seriesIndex: i, run, unit: d.unit, loading: !reports && lidRuns[j]?.isLoading === true, note: reports && !rep ? 'Not in this run' : undefined })
        return
      }
      const q = resultOf(r, run)
      const data = q?.data
      const xs = data ? data.times_sec.map((s) => (s + data.report_step_sec) / 3600) : []
      // Runs that start at different times line up at their own start.
      built.push({
        colorKey,
        line: { id, label, run: runLabel, color: colorOf(colorKey, st.color), dash: st.dash, xs, ys: data?.values ?? [], step: d.step },
        ref: r,
        seriesIndex: i,
        run,
        unit: data?.unit || d.unit,
        loading: Boolean(q?.isLoading),
        error: q?.isError ? `No ${d.variable.toLowerCase()} results for ${d.name}${nRuns > 1 ? ` in ${runName(run)}` : ''}.` : !q ? 'Too many lines: left off.' : undefined,
      })
    })
  })

  // Your styles: width, line style, markers, and line / steps / area / bars.
  for (const b of built) {
    const s = styleOf(keyOf(b.ref))
    const l = b.line
    if (s.dash) l.dash = DASH_ARRAYS[s.dash]
    if (s.width) l.width = s.width
    if (s.marker && s.marker !== 'none') l.marker = s.marker
    if (s.type === 'area' || s.type === 'bar' || s.type === 'line') l.kind = s.type
    if (s.type === 'step' && l.step === 'line') l.step = 'after'
    if (s.type === 'step') l.kind = 'line'
  }
  const hiddenKey = (b: Built) => Boolean(styleOf(keyOf(b.ref)).hidden)

  // One rainfall for runs that share a storm: drawn once, in grey.
  const neutralRain = (p: (typeof basePanes)[number]) => p.rain && p.series.length === 1 && nRuns > 1 && sameStorm
  const panes: ChartPane[] = basePanes.map((p) => {
    const lines = built
      .filter((b) => p.series.some((s) => sameSeries(s.key, keyOf(b.ref))) && b.line.xs.length)
      .filter((_, k) => !neutralRain(p) || k === 0)
      .filter((b) => !hiddenKey(b))
      .map((b) => (neutralRain(p) ? { ...b.line, run: undefined, color: colorOf(keyOf(b.ref), '#8592a3'), dash: b.line.dash && styleOf(keyOf(b.ref)).dash ? b.line.dash : '' } : b.line))
    const mine = (fmt.lines ?? []).filter((l) => l.pane === p.key).map((l) => ({ value: l.value, label: l.label, user: true, color: l.color }))
    return { key: p.key, title: p.title, unit: p.unit, rain: p.rain, lines, refs: [...referenceLines(p, features, nodeProps, flowUnits), ...mine], axis: fmt.axes?.[p.key] }
  })

  let lo = Infinity, hi = -Infinity
  for (const p of panes)
    for (const l of p.lines)
      if (l.xs.length) {
        lo = Math.min(lo, l.xs[0]! - (l.step === 'before' && l.xs.length > 1 ? l.xs[1]! - l.xs[0]! : 0))
        hi = Math.max(hi, l.xs[l.xs.length - 1]!)
      }
  const full: XRange | null = Number.isFinite(lo) && hi > lo ? [lo, hi] : null
  const [zoom, setZoom] = useState<XRange | null>(null)
  const fullKey = full ? `${full[0]}:${full[1]}` : ''
  useEffect(() => setZoom(null), [fullKey, graph.id])
  const view: XRange | null = zoom ?? full

  // The storm: from the first rain to when it ends, plus a tail for the flows to pass.
  const rainPane = panes.find((p) => p.rain && p.lines.length)
  const stormWindow = useMemo((): XRange | null => {
    if (!rainPane || !full) return null
    let a = Infinity, b = -Infinity
    // Drizzle at a few per cent of the peak isn't the storm.
    const peak = Math.max(0, ...rainPane.lines.flatMap((l) => l.ys.map((v) => v ?? 0)))
    for (const l of rainPane.lines)
      l.ys.forEach((v, k) => {
        if (v != null && v > peak * 0.05) {
          a = Math.min(a, l.xs[k]!)
          b = Math.max(b, l.xs[k]!)
        }
      })
    if (!Number.isFinite(a)) return null
    const dur = Math.max(1, b - a)
    const w: XRange = [Math.max(full[0], a - Math.max(0.5, dur * 0.25)), Math.min(full[1], b + Math.max(6, dur * 2))]
    return w[1] - w[0] < (full[1] - full[0]) * 0.95 ? w : null
  }, [rainPane, full])

  const timeLabel = (x: number) => (time.kind === 'clock' ? `${fmtDay(time.t0 + x * 3_600_000)} ${fmtClock(time.t0 + x * 3_600_000)}` : fmtElapsed(x))
  const timeTitle = (x: number) => (time.kind === 'clock' ? `${timeLabel(x)} · ${fmtElapsed(x)} elapsed` : `${fmtElapsed(x)} since the start`)

  // ---------------------------------------------------------------- the table
  type Row = Built & { st: ReturnType<typeof seriesStats>; vu: { unit: string; perSecond: number } | null; vs?: ReturnType<typeof seriesStats> }
  const statsOf = (b: Built) => {
    if (!view || !b.line.xs.length) return { st: null, vu: null }
    const rain = rainDepthUnit(b.unit)
    const vu = rain ?? (b.ref.kind === 'pat' ? null : flowVolumeUnit(/^(cfs|gpm|mgd|cms|lps|mld)$/i.test(b.unit) ? b.unit : null))
    return { st: seriesStats(b.line.xs, b.line.ys, view[0], view[1], vu ? 3600 * vu.perSecond : null, b.line.step === 'before' ? 'before' : b.line.step === 'after'), vu }
  }
  // Rain drawn once for runs that share a storm: one row too, in its grey.
  const neutral = (b: Built) => {
    const p = basePanes.find((x) => x.series.some((s) => sameSeries(s.key, keyOf(b.ref))))
    return Boolean(p && neutralRain(p))
  }
  const rows: Row[] = built
    .filter((b) => !neutral(b) || b.run?.id === runs[0]?.id)
    .map((b) => (neutral(b) ? { ...b, run: null, colorKey: keyOf(b.ref), line: { ...b.line, color: colorOf(keyOf(b.ref), '#8592a3'), dash: '' } } : b))
    .map((b) => ({ ...b, ...statsOf(b) }))
  for (const r of rows) {
    if (!r.run || nRuns < 2 || r.run.id === baseline?.id) continue
    r.vs = rows.find((x) => x.seriesIndex === r.seriesIndex && x.run?.id === baseline?.id)?.st ?? null
  }
  const anyVolume = rows.some((r) => r.vu)

  const removeSeries = (i: number) => update({ series: graph.series.filter((_, k) => k !== i) })
  const setVariable = (i: number, variable: string) => {
    const r = refs[i]!
    const next = keyOf({ ...r, variable })
    if (graph.series.some((k, j) => j !== i && sameSeries(k, next))) return
    update({ series: graph.series.map((k, j) => (j === i ? next : k)) })
  }
  const addKeys = (keys: SeriesKey[]) => update({ series: uniqueKeys([...graph.series, ...keys]) })
  /** A colour by its key (a series, or "@run"): kept in styles; the old colours map is cleared of it. */
  const setColor = (key: string, color: string | null) => {
    const styles = { ...graph.styles }
    const s = { ...styles[key] }
    if (color) s.color = color
    else delete s.color
    if (Object.keys(s).length) styles[key] = s
    else delete styles[key]
    const colors = { ...graph.colors }
    delete colors[key]
    update({ styles, colors })
  }
  /** Change a series' look (null: back to automatic, keeping a picked colour). */
  const setStyle = (key: string, patch: Partial<SeriesStyle> | null) => {
    const styles = { ...graph.styles }
    const cur = styles[key] ?? {}
    const next: SeriesStyle = patch ? { ...cur, ...patch } : cur.color ? { color: cur.color } : {}
    for (const k of Object.keys(next) as (keyof SeriesStyle)[]) if (next[k] === undefined || next[k] === false) delete next[k]
    if (Object.keys(next).length) styles[key] = next
    else delete styles[key]
    update({ styles })
  }
  const setFormat = (patch: Partial<GraphFormat>) => {
    const next: GraphFormat = { ...fmt, ...patch }
    for (const k of Object.keys(next) as (keyof GraphFormat)[]) if (next[k] === undefined) delete next[k]
    update({ format: next })
  }
  const [formatOpen, setFormatOpen] = useState(false)
  const [formatTab, setFormatTab] = useState<'series' | 'chart'>('series')
  const [formatSeries, setFormatSeries] = useState<string | null>(null)
  const openFormat = (seriesKey?: string) => {
    if (seriesKey) {
      setFormatSeries(seriesKey)
      setFormatTab('series')
    }
    setFormatOpen(true)
  }
  // Mark times typed as "Jun 1 12:30", "12:30" (the first day) or hours since the start.
  const parseTime = (text: string): number | null => {
    const t = text.trim()
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t)
    if (time.kind !== 'clock') return null
    const d0 = new Date(time.t0)
    const m = t.match(/^(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+)?(\d{1,2}):(\d{2})$/)
    if (!m) return null
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
    const mon = m[1] ? months.indexOf(m[1].toLowerCase()) : d0.getUTCMonth()
    if (mon < 0) return null
    const day = m[2] ? Number(m[2]) : d0.getUTCDate()
    const ms = Date.UTC(d0.getUTCFullYear(), mon, day, Number(m[3]), Number(m[4]))
    return (ms - time.t0) / 3_600_000
  }
  const markText = (x: number) => (time.kind === 'clock' ? timeLabel(x) : String(Math.round(x * 100) / 100))
  // The element list: ticked when any of its series is on the graph.
  const onGraph = useMemo(() => new Set(refs.map((r) => `${r.kind}:${r.id}`)), [graph.series]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggleElement = (kind: SeriesKind, id: string, on: boolean) => {
    if (on) addKeys([keyOf({ kind, id, variable: isMapKind(kind) ? variableFor(kind) : undefined })])
    else update({ series: graph.series.filter((k) => { const r = parseKey(k); return !(r && r.kind === kind && r.id === id) }) })
  }

  const elementMenu = useElementMenu({
    onZoom: (t) => onShowOnMap({ object_type: t.object_type as GraphKind, id: t.id }),
    onSelect: onSelectElement ? (t) => onSelectElement({ object_type: t.object_type as GraphKind, id: t.id }) : undefined,
  })

  // ---------------------------------------------------------------- dialogs
  const [adding, setAdding] = useState(false)
  const [pickingRuns, setPickingRuns] = useState(false)
  const [naming, setNaming] = useState<null | 'save' | 'rename' | 'copy'>(null)
  const [deleting, setDeleting] = useState(false)
  const suggestName = () => {
    const names = [...new Set(refs.map((r) => (r.kind === 'system' ? 'System' : r.id)))]
    const base = names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} more`
    return nRuns > 1 ? `${base} · ${runs.map(runName).join(' vs ')}` : base || 'New graph'
  }
  const saveAs = (name: string) => {
    const g: GraphDef = { id: newGraphId(), name, series: graph.series, runs: graph.runs, baseline: graph.baseline, colourBy: graph.colourBy, colors: graph.colors, textSize: graph.textSize }
    setSaved([...saved, g])
    if (shown.kind === 'current') setChecked([])
    setActive({ kind: 'saved', id: g.id })
  }

  // ---------------------------------------------------------------- export
  const figure = (): Figure | null =>
    view
      ? {
          panes,
          view,
          time,
          title: fmt.title || (graph.name === 'Current graph' ? suggestName() : graph.name),
          subtitle: fmt.subtitle || [project.data?.inp_name, runs.length ? runs.map(runName).join(' vs ') : null, sameStorm && runs[0]?.storm ? stormName(runs[0].storm) : null, `${timeLabel(view[0])} – ${timeLabel(view[1])}`].filter(Boolean).join(' · '),
          footer: 'Saturday-SWMM · EPA SWMM 5.2 results',
          textScale: scale,
          grid: fmt.grid,
          legend: fmt.legend,
          peaks: fmt.peaks === false ? false : undefined,
          marks: fmt.marks,
          xLabel: fmt.xLabel,
          reportSize: fmt.exportSize,
        }
      : null
  const doExport = async (what: 'png' | 'slide' | 'svg' | 'copy' | 'csv') => {
    const f = figure()
    if (!f) return
    try {
      if (what === 'png') await savePng(f, 'report')
      else if (what === 'slide') await savePng(f, 'slide')
      else if (what === 'svg') await saveSvg(f)
      else if (what === 'copy') {
        await copyPng(f)
        toast({ title: 'Copied the graph as an image' })
      } else saveCsv(f, (pi) => panes[pi]?.unit ?? '')
    } catch (e) {
      toast({ title: 'Export failed', description: (e as Error).message, tone: 'danger' })
    }
  }

  // ---------------------------------------------------------------- nav
  const navItems: SectionNavItem[] = [
    { id: 'current', label: 'Current graph', group: 'Graphs', icon: ChartLineIcon, count: uniqueKeys(checked).length },
    ...saved.map((g) => ({ id: `saved:${g.id}`, label: g.name, group: 'Graphs', icon: Bookmark, count: g.series.length })),
    ...quick.map((q) => ({ id: `quick:${q.id}`, label: q.label, group: 'Quick graphs', icon: q.icon, count: q.count })),
  ]

  // Series for the format panel: one per series, with the colour drawn now.
  const formatList = refs.map((r) => {
    const b = built.find((x) => sameSeries(keyOf(x.ref), keyOf(r)))
    const d = describe(r)
    return { key: keyOf(r), label: r.kind === 'system' ? d.variable : `${d.name} ${d.variable.toLowerCase()}`, color: b?.line.color ?? '#888888', colorKey: b?.colorKey ?? keyOf(r), rain: d.rain }
  })
  const tableRows = rows.length
  const tableH = Math.min(300, 92 + tableRows * 31)
  const chartH = Math.max(300, Math.min(900, height - 150 - (refs.length ? tableH : 0)))
  const anyLoading = built.some((b) => b.loading)
  const description = quickGraph
    ? quickGraph.description
    : refs.length
      ? `${refs.length} series${nRuns > 1 ? ` in ${nRuns} runs` : ''}${shown.kind === 'current' ? ' · not saved' : ''}`
      : shown.kind === 'current'
        ? 'Tick elements on the left, or right-click one on the map and pick Show in Graphs.'
        : 'This graph has no series.'
  const resultsNeeded = refs.some((r) => !isInputKind(r.kind))

  const menuItem = 'flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] text-fg-soft outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-fg/[0.06] data-[highlighted]:text-fg'
  const menuBox = 'z-50 min-w-[13rem] rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-panel)]'
  const trigger = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong px-2.5 text-[12.5px] text-fg-soft outline-none hover:bg-fg/[0.04] hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-40'

  return (
    <div className="flex h-full min-h-0 max-md:flex-col">
      <GraphsSidebar
        items={navItems}
        value={activeId(shown)}
        onChange={(id) => setActive(parseActive(id))}
        groups={pickGroups}
        isOn={(kind, id) => onGraph.has(`${kind}:${id}`)}
        onToggle={toggleElement}
        variableFor={variableFor}
        onVariableFor={(k, v) => setPref('graph-tick-variable', JSON.stringify({ ...tickVars, [k]: v }))}
        hasResults={hasResults}
        onContextMenu={(e, kind, id) => isMapKind(kind) && elementMenu.open(e, { object_type: kind as GraphKind, id, label: id })}
      />
      <div className="md:hidden">
        <SectionNav label="Graphs" items={navItems} value={activeId(shown)} onChange={(id) => setActive(parseActive(id))} tone="text-ic-water" />
      </div>
      <div className="min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-[1440px] px-6 py-5">
          <PageHeader
            title={graph.name}
            description={description}
            actions={
              <>
                {runInfos.length > 1 && resultsNeeded && (
                  <button type="button" className={trigger} onClick={() => setPickingRuns(true)} title="Pick the runs to draw">
                    <span className="text-muted">Runs</span>
                    {runs.slice(0, 3).map((r, j) => (
                      <span key={r.id} className="inline-flex items-center gap-1">
                        {colourBy === 'run' && <span className="h-2 w-2 rounded-full" style={{ background: colorOf(`@${r.id}`, styleFor(0, j, 'run').color) }} aria-hidden />}
                        <span className="max-w-[10rem] truncate">{runName(r)}</span>
                      </span>
                    ))}
                    {runs.length > 3 && <span className="text-muted">+{runs.length - 3}</span>}
                  </button>
                )}
                {full && (
                  <DM.Root>
                    <DM.Trigger className={trigger}>
                      <span className="text-muted">Time</span> {zoom ? 'Zoomed' : 'Whole run'} · {time.kind === 'clock' ? 'Clock' : 'Elapsed'}
                      <ChevronDown className="h-3.5 w-3.5 text-muted" />
                    </DM.Trigger>
                    <DM.Portal>
                      <DM.Content align="end" sideOffset={6} className={menuBox}>
                        <DM.RadioGroup value={axisPref === 'elapsed' ? 'elapsed' : 'date'} onValueChange={setAxisPref}>
                          <DM.RadioItem value="date" className={menuItem} disabled={!startsAgree || t0 == null}>
                            <span className="w-4 text-accent-soft">{time.kind === 'clock' ? '●' : ''}</span>
                            Date and clock time
                          </DM.RadioItem>
                          <DM.RadioItem value="elapsed" className={menuItem}>
                            <span className="w-4 text-accent-soft">{time.kind === 'elapsed' ? '●' : ''}</span>
                            Hours since the start
                          </DM.RadioItem>
                        </DM.RadioGroup>
                        <DM.Separator className="my-1 h-px bg-border" />
                        <DM.Item className={menuItem} disabled={!stormWindow} onSelect={() => setZoom(stormWindow)}>
                          <span className="w-4" />
                          Zoom to the storm
                        </DM.Item>
                        <DM.Item className={menuItem} disabled={!zoom} onSelect={() => setZoom(null)}>
                          <span className="w-4" />
                          Show the whole run
                        </DM.Item>
                        {!startsAgree && <p className="m-0 max-w-[15rem] px-2 py-1.5 text-[11.5px] text-muted">These runs start at different times, so time counts from each run’s start.</p>}
                      </DM.Content>
                    </DM.Portal>
                  </DM.Root>
                )}
                {full && (
                  <DM.Root>
                    <DM.Trigger className={trigger}>
                      <Download className="h-3.5 w-3.5" /> Export
                      <ChevronDown className="h-3.5 w-3.5 text-muted" />
                    </DM.Trigger>
                    <DM.Portal>
                      <DM.Content align="end" sideOffset={6} className={menuBox}>
                        <DM.Item className={menuItem} onSelect={() => void doExport('png')}>
                          <FileImage className="h-3.5 w-3.5 text-muted" />
                          <span className="flex flex-col py-1">
                            Report figure (PNG)<span className="text-[11px] text-muted">6.5 × 4 in at 300 dpi, white</span>
                          </span>
                        </DM.Item>
                        <DM.Item className={menuItem} onSelect={() => void doExport('slide')}>
                          <Presentation className="h-3.5 w-3.5 text-muted" />
                          <span className="flex flex-col py-1">
                            Slide (PNG)<span className="text-[11px] text-muted">16:9, larger type</span>
                          </span>
                        </DM.Item>
                        <DM.Item className={menuItem} onSelect={() => void doExport('svg')}>
                          <Layers className="h-3.5 w-3.5 text-muted" />
                          <span className="flex flex-col py-1">
                            Vector (SVG)<span className="text-[11px] text-muted">For Word, Illustrator or CAD</span>
                          </span>
                        </DM.Item>
                        <DM.Item className={menuItem} onSelect={() => void doExport('copy')}>
                          <Copy className="h-3.5 w-3.5 text-muted" />
                          Copy image
                        </DM.Item>
                        <DM.Separator className="my-1 h-px bg-border" />
                        <DM.Item className={menuItem} onSelect={() => void doExport('csv')}>
                          <Sheet className="h-3.5 w-3.5 text-muted" />
                          <span className="flex flex-col py-1">
                            Values (CSV)<span className="text-[11px] text-muted">Time, elapsed hours, a column per line</span>
                          </span>
                        </DM.Item>
                      </DM.Content>
                    </DM.Portal>
                  </DM.Root>
                )}
                {refs.length > 0 && (
                  <button type="button" className={cn(trigger, formatOpen && 'bg-fg/[0.08] text-fg')} aria-pressed={formatOpen} onClick={() => (formatOpen ? setFormatOpen(false) : openFormat())} title="Colours, lines, axes, titles and export size">
                    <Paintbrush className="h-3.5 w-3.5" /> Format
                  </button>
                )}
                {shown.kind === 'current' && refs.length > 0 && (
                  <Button size="md" variant="outline" onClick={() => setNaming('save')}>
                    <Bookmark className="h-3.5 w-3.5" /> Save graph
                  </Button>
                )}
                {(shown.kind !== 'current' || refs.length > 0) && (
                  <DM.Root>
                    <DM.Trigger className={cn(trigger, 'w-8 justify-center px-0')} aria-label="More">
                      <Ellipsis className="h-4 w-4" />
                    </DM.Trigger>
                    <DM.Portal>
                      <DM.Content align="end" sideOffset={6} className={menuBox}>
                        {shown.kind === 'saved' && (
                          <DM.Item className={menuItem} onSelect={() => setNaming('rename')}>
                            Rename…
                          </DM.Item>
                        )}
                        {shown.kind !== 'current' && refs.length > 0 && (
                          <DM.Item className={menuItem} onSelect={() => setNaming('copy')}>
                            Save a copy…
                          </DM.Item>
                        )}
                        {shown.kind !== 'current' && refs.length > 0 && (
                          <DM.Item
                            className={menuItem}
                            onSelect={() => {
                              setChecked(graph.series)
                              setCurrentSettings({ runs: graph.runs, baseline: graph.baseline, colourBy: graph.colourBy, colors: graph.colors, textSize: graph.textSize })
                              setActive({ kind: 'current' })
                            }}
                          >
                            Open as the current graph
                          </DM.Item>
                        )}
                        {((graph.colors && Object.keys(graph.colors).length > 0) || (graph.styles && Object.keys(graph.styles).length > 0) || (graph.format && Object.keys(graph.format).length > 0)) && (
                          <DM.Item className={menuItem} onSelect={() => update({ colors: {}, styles: {}, format: {} })}>
                            Reset the formatting
                          </DM.Item>
                        )}
                        {shown.kind === 'current' && (
                          <DM.Item className={menuItem} onSelect={() => setChecked([])}>
                            Clear the graph
                          </DM.Item>
                        )}
                        {shown.kind === 'saved' && (
                          <>
                            <DM.Separator className="my-1 h-px bg-border" />
                            <DM.Item className={cn(menuItem, 'text-danger data-[highlighted]:bg-danger/10 data-[highlighted]:text-danger')} onSelect={() => setDeleting(true)}>
                              Delete graph…
                            </DM.Item>
                          </>
                        )}
                      </DM.Content>
                    </DM.Portal>
                  </DM.Root>
                )}
              </>
            }
          />

          {!refs.length ? (
            <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
              <ChartLineIcon className="mx-auto h-6 w-6 text-ic-water" aria-hidden />
              <p className="m-0 mt-2 text-[13px] text-fg-soft">{quickGraph?.empty ?? 'Nothing on this graph yet.'}</p>
              {!quickGraph && (
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
                    <Plus className="h-3.5 w-3.5" /> Add series
                  </Button>
                  {selKeys.length > 0 ? (
                    <Button size="sm" variant="outline" onClick={() => addKeys(selKeys)}>
                      Add map selection ({selKeys.length})
                    </Button>
                  ) : outfalls.length > 0 && hasResults ? (
                    <Button size="sm" variant="outline" onClick={() => addKeys([...rainKey, ...outfalls.slice(0, QUICK_MAX).map((id) => `node:${id}|total_inflow`)])}>
                      Graph outfall inflow
                    </Button>
                  ) : null}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-start gap-4">
            <div className="flex min-w-0 flex-1 flex-col gap-4">
              <section aria-label="Graph" className="rounded-[var(--radius-panel)] border border-border bg-elevated px-3 pb-2 pt-1">
                {!hasResults && resultsNeeded ? (
                  <div className="flex flex-col items-center gap-3 py-12 text-center">
                    <p className="m-0 text-[13px] text-fg-soft">Run the model to see results here.</p>
                    <Button size="sm" variant="primary" onClick={() => window.dispatchEvent(new Event('saturday-swmm-run'))}>
                      Run the model
                    </Button>
                  </div>
                ) : full && view ? (
                  <>
                    <GraphChart panes={panes.filter((p) => p.lines.length)} full={full} view={view} onView={setZoom} time={time} height={chartH} timeTitle={timeTitle} textScale={scale} peaks={fmt.peaks ?? true} grid={fmt.grid ?? 'y'} marks={fmt.marks} xLabel={fmt.xLabel} />
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-1 pl-[58px] text-[11px] text-muted">
                      <span title="Ctrl + wheel zooms about the pointer">Drag to zoom · double-click for the whole run</span>
                      {zoom && (
                        <button type="button" className="text-accent-soft hover:underline" onClick={() => setZoom(null)}>
                          Show the whole run
                        </button>
                      )}
                      {built.some((b) => b.error === 'Too many lines: left off.') && <span>Drawing the first {MAX_LINES} lines.</span>}
                      <span className="flex-1" />
                      <span className="inline-flex items-center gap-1" role="radiogroup" aria-label="Text size">
                        Text
                        {TEXT_SIZES.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            role="radio"
                            aria-checked={(graph.textSize ?? 'm') === t.id}
                            title={`${t.label} text`}
                            aria-label={`${t.label} text`}
                            onClick={() => update({ textSize: t.id })}
                            className={cn('h-6 min-w-6 rounded px-1 font-medium leading-none', (graph.textSize ?? 'm') === t.id ? 'bg-fg/[0.1] text-fg' : 'text-muted hover:bg-fg/[0.05] hover:text-fg')}
                            style={{ fontSize: 10.5 * t.scale }}
                          >
                            A
                          </button>
                        ))}
                      </span>
                    </div>
                  </>
                ) : anyLoading ? (
                  <p className="m-0 py-12 text-center text-[13px] text-muted">Loading…</p>
                ) : (
                  <p className="m-0 py-12 text-center text-[13px] text-danger">{built.find((b) => b.error)?.error ?? 'Nothing to draw for these series.'}</p>
                )}
              </section>

              <section aria-label="Series" className="overflow-hidden rounded-[var(--radius-panel)] border border-border bg-elevated">
                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full border-collapse text-[12px] tabular-nums">
                    <thead className="sticky top-0 bg-elevated">
                      <tr className="border-b border-border text-[11px] text-muted">
                        <th className="px-3 py-2 text-left font-medium">Series</th>
                        {nRuns > 1 && <th className="px-2 py-2 text-left font-medium">Run</th>}
                        <th className="px-2 py-2 text-right font-medium">Peak</th>
                        <th className="px-2 py-2 text-right font-medium">At</th>
                        <th className="px-2 py-2 text-right font-medium">Mean</th>
                        {anyVolume && <th className="px-2 py-2 text-right font-medium" title="Volume, or rain depth, in the window shown">Volume</th>}
                        {nRuns > 1 && <th className="px-2 py-2 text-right font-medium">vs {baseline ? runName(baseline) : 'baseline'}</th>}
                        <th className="w-16" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, k) => {
                        const first = k === 0 || rows[k - 1]!.seriesIndex !== r.seriesIndex
                        const d = describe(r.ref)
                        const mapKind = isMapKind(r.ref.kind)
                        const vars = mapKind ? VARIABLES[r.ref.kind as MapKind] : r.ref.kind === 'lid' ? lidVariables : []
                        const vol = r.st?.volume != null && r.vu ? readableVolume(r.st.volume, r.vu.unit) : null
                        const drawn = panes.some((p) => p.lines.some((l) => l.id === r.line.id)) || neutral(r)
                        return (
                          <tr
                            key={r.line.id}
                            className={cn('group', first && k > 0 && 'border-t border-border')}
                            onContextMenu={mapKind ? (e) => elementMenu.open(e, { object_type: r.ref.kind as GraphKind, id: r.ref.id, label: r.ref.id }) : undefined}
                          >
                            <td className="px-3 py-1.5">
                              {first ? (
                                <span className="inline-flex items-center gap-2">
                                  <Swatch line={r.line} bar={describe(r.ref).rain && !r.line.kind} muted={!drawn} onClick={() => openFormat(keyOf(r.ref))} />
                                  <span className={cn('text-fg', r.ref.kind !== 'system' && 'font-mono')}>{d.name}</span>
                                  {vars.length > 1 ? (
                                    <select
                                      aria-label={`${d.name} variable`}
                                      className="h-6 rounded border border-transparent bg-transparent px-1 text-[12px] text-fg-soft hover:border-border focus:border-border"
                                      value={r.ref.variable}
                                      onChange={(e) => setVariable(r.seriesIndex, e.target.value)}
                                    >
                                      {vars.map((v) => (
                                        <option key={v.id} value={v.id}>
                                          {v.label}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="text-fg-soft">{d.variable}</span>
                                  )}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-2 pl-0">
                                  <Swatch line={r.line} bar={describe(r.ref).rain && !r.line.kind} muted={!drawn} onClick={() => openFormat(keyOf(r.ref))} />
                                </span>
                              )}
                            </td>
                            {nRuns > 1 && (
                              <td className="px-2 py-1.5 text-fg-soft">
                                {r.run ? runName(r.run) : isInputKind(r.ref.kind) ? 'Model input' : 'Every run (same storm)'}
                                {r.run && r.run.id === baseline?.id && <span className="ml-1.5 text-[11px] text-muted">baseline</span>}
                              </td>
                            )}
                            {r.error || r.note || !r.st ? (
                              <td colSpan={3 + (anyVolume ? 1 : 0) + (nRuns > 1 ? 1 : 0)} className={cn('px-2 py-1.5 text-right', r.error ? 'text-danger' : 'text-muted')}>
                                {r.loading ? 'Loading…' : (r.error ?? r.note ?? 'No values in the window shown')}
                              </td>
                            ) : (
                              <>
                                <td className="px-2 py-1.5 text-right text-fg">
                                  {fmtNum(r.st.peak)} {r.unit !== 'fraction' && <span className="text-muted">{showUnit(r.unit)}</span>}
                                </td>
                                <td className="px-2 py-1.5 text-right text-fg-soft">{time.kind === 'clock' ? fmtClock(time.t0 + r.st.peakX * 3_600_000) : fmtElapsed(r.st.peakX)}</td>
                                <td className="px-2 py-1.5 text-right text-fg-soft">{fmtNum(r.st.mean)}</td>
                                {anyVolume && <td className="px-2 py-1.5 text-right text-fg">{vol ? vol.text : '—'}</td>}
                                {nRuns > 1 && (
                                  <td className="px-2 py-1.5 text-right text-fg">
                                    {r.vs ? (
                                      <>
                                        {pctChange(r.st.peak, r.vs.peak)} <span className="text-muted">peak</span>
                                        {r.vu && r.st.volume != null && r.vs.volume != null && (
                                          <>
                                            {' · '}
                                            {pctChange(r.st.volume, r.vs.volume)} <span className="text-muted">vol</span>
                                          </>
                                        )}
                                      </>
                                    ) : (
                                      <span className="text-muted">—</span>
                                    )}
                                  </td>
                                )}
                              </>
                            )}
                            <td className="px-2 py-1 text-right">
                              {first && (
                                <span className="inline-flex items-center gap-0.5 opacity-60 group-hover:opacity-100">
                                  {mapKind && (
                                    <button type="button" title="Show on the map" aria-label={`Show ${r.ref.id} on the map`} onClick={() => onShowOnMap({ object_type: r.ref.kind as GraphKind, id: r.ref.id })} className="rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg">
                                      <Crosshair className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button type="button" title="Remove from the graph" aria-label={`Remove ${d.name} ${d.variable}`} onClick={() => removeSeries(r.seriesIndex)} className="rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg">
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
                  <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
                    <Plus className="h-3.5 w-3.5" /> Add series
                  </Button>
                  {selKeys.some((k) => !graph.series.some((s) => sameSeries(s, k))) && (
                    <Button size="sm" variant="outline" onClick={() => addKeys(selKeys)}>
                      Add map selection ({selKeys.filter((k) => !graph.series.some((s) => sameSeries(s, k))).length})
                    </Button>
                  )}
                  <span className="flex-1" />
                  <span className="text-[11px] text-muted">{view ? `Values for ${timeLabel(view[0])} – ${timeLabel(view[1])}` : ''}</span>
                </div>
              </section>
            </div>
            {formatOpen && (
              <div className="sticky top-0 flex max-h-[calc(100vh-8rem)] max-lg:hidden">
                <GraphFormatPanel
                  tab={formatTab}
                  onTab={setFormatTab}
                  series={formatList}
                  selected={formatSeries}
                  onSelect={setFormatSeries}
                  styleOf={styleOf}
                  onStyle={setStyle}
                  colorOverridden={(k) => Boolean(graph.styles?.[k]?.color ?? graph.colors?.[k])}
                  onColor={setColor}
                  runs={colourBy === 'run' && nRuns > 1 ? runs.map((run, j) => ({ colorKey: `@${run.id}`, label: runName(run), color: colorOf(`@${run.id}`, styleFor(0, j, 'run').color) })) : []}
                  panes={basePanes.map((p) => ({ key: p.key, title: p.title, rain: p.rain }))}
                  format={fmt}
                  onFormat={setFormat}
                  textSize={graph.textSize ?? 'm'}
                  onTextSize={(t) => update({ textSize: t })}
                  formatTime={markText}
                  parseTime={parseTime}
                  viewMid={view ? (view[0] + view[1]) / 2 : null}
                  onClose={() => setFormatOpen(false)}
                />
              </div>
            )}
            </div>
          )}
        </div>
      </div>
      {elementMenu.element}

      <AddSeriesDialog
        open={adding}
        onOpenChange={setAdding}
        groups={pickGroups}
        lidVariables={lidVariables}
        hasResults={hasResults}
        runCount={nRuns}
        onAdd={addKeys}
        paneFor={(kind, variable) => {
          const r = parseKey(keyOf({ kind, id: '_', variable }))
          if (!r) return ''
          const dd = describe(r)
          return dd.unit ? `the ${groupPanes([{ key: '', ref: r, label: dd.variable, unit: dd.unit, rain: dd.rain }])[0]!.title} pane` : ''
        }}
      />
      <RunsDialog
        open={pickingRuns}
        onOpenChange={setPickingRuns}
        runs={runInfos}
        scenarioName={scenarioName}
        stormName={stormName}
        selected={runs.map((r) => r.id)}
        onSelected={(ids) => update({ runs: ids })}
        baseline={baseline?.id ?? null}
        onBaseline={(id) => update({ baseline: id })}
        colourBy={graph.colourBy ?? 'auto'}
        onColourBy={(v) => update({ colourBy: v })}
      />
      <NameDialog
        open={naming != null}
        onOpenChange={(o) => !o && setNaming(null)}
        title={naming === 'rename' ? 'Rename graph' : naming === 'copy' ? 'Save a copy' : 'Save graph'}
        initial={naming === 'rename' ? graph.name : naming === 'copy' ? `${graph.name} (copy)` : suggestName()}
        confirm={naming === 'rename' ? 'Rename' : 'Save'}
        onConfirm={(name) => (naming === 'rename' && savedGraph ? setSaved(saved.map((g) => (g.id === savedGraph.id ? { ...g, name } : g))) : saveAs(name))}
      />
      <AlertDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete “${graph.name}”?`}
        description="The graph is removed from this project. The results stay as they are."
        confirmLabel="Delete graph"
        danger
        onConfirm={() => {
          if (savedGraph) setSaved(saved.filter((g) => g.id !== savedGraph.id))
          setActive({ kind: 'current' })
          setDeleting(false)
        }}
      />
    </div>
  )
}

/** The line as drawn; click to format it. */
function Swatch({ line, bar, muted, onClick }: { line: ChartLine; bar: boolean; muted?: boolean; onClick?: () => void }) {
  const mark = <SwatchMark line={line} bar={bar} muted={muted} />
  if (!onClick) return mark
  return (
    <button type="button" onClick={onClick} className="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded hover:bg-fg/[0.08]" title="Colour, width, line style, markers…" aria-label={`Format ${line.label}${line.run ? ` · ${line.run}` : ''}`}>
      {mark}
    </button>
  )
}

function SwatchMark({ line, bar, muted }: { line: ChartLine; bar: boolean; muted?: boolean }) {
  return bar ? (
    <svg width="16" height="9" aria-hidden className={cn('shrink-0', muted && 'opacity-30')}>
      <rect width="16" height="9" fill={line.color} fillOpacity={0.6} />
    </svg>
  ) : (
    <svg width="20" height="10" aria-hidden className={cn('shrink-0', muted && 'opacity-30')}>
      <line x1="0" y1="5" x2="20" y2="5" stroke={line.color} strokeWidth={Math.min(4, line.width ?? 2.5)} strokeDasharray={line.dash || undefined} />
      {line.marker && line.marker !== 'none' && <circle cx="10" cy="5" r="3" fill={line.color} />}
    </svg>
  )
}
