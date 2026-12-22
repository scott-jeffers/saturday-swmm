import { ELEMENT_COLOR } from '../lib/elementColors'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownToLine,
  Calculator,
  Circle,
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  Columns3,
  Download,
  EyeOff,
  Filter,
  HelpCircle,
  GitBranch,
  Hexagon,
  MapPin,
  MousePointerClick,
  Pentagon,
  Rows3,
  Search,
  Spline,
  Triangle,
  Wand2,
  X,
} from 'lucide-react'
import * as DM from '@radix-ui/react-dropdown-menu'
import { columnStats, filterReady, matchFilter, parsePasteGrid, statText } from '../lib/tableFilter'
import { setPref, usePref } from '../lib/prefs'
import { api, ApiError } from '../api/client'
import { useInheritance } from '../hooks/useInheritance'
import { featuresByType } from '../lib/networkCache'
import { Button, Dialog, DialogContent, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger, useToast } from '../components/ui'
import type { Feature } from 'geojson'
import { cn } from '../lib/cn'
import { useElementMenu } from '../components/ElementMenu'
import { cellProblem, columnsFor, unitLabel, type ColDef, type TabKind } from '../lib/tableColumns'
import { flowLengthOf, useFlowLengthPref, widthFor } from '../lib/flowLength'
import { cellToValue, compileExpr, ExprError, truthy, valueToCell, type Compiled } from '../lib/tableExpr'
import { planPaste, type PasteEdit } from '../lib/tablePaste'
import { requestMapSelection, useMapSelection } from '../lib/mapSelection'
import { useFlags } from '../hooks/useFlags'
import { extraColumns, flagColumns } from '../lib/tableResults'
import { downloadText, safeName, toCsv } from '../lib/exportFiles'
import { MapContextMenu, type MenuItem } from '../components/map/MapContextMenu'
import { ManualLink } from '../components/ManualLink'
import { MANUAL } from '../lib/manual'
import { useVirtualRows } from '../hooks/useVirtualRows'

const TAB_KINDS = ['junctions', 'outfalls', 'storage', 'conduits', 'pumps', 'orifices', 'weirs', 'outlets', 'subcatchments'] as const
export type { TabKind }

const LINK_KIND_TABS = new Set<TabKind>(['conduits', 'pumps', 'orifices', 'weirs', 'outlets'])

type SelectMode = 'new' | 'add' | 'remove' | 'within'

function rowValues(props: Record<string, unknown> | null | undefined, keys: readonly string[], us = true): Record<string, string> {
  const out: Record<string, string> = {}
  for (const c of keys) {
    const v = c === 'flow_length' ? flowLengthOf(props?.area, props?.width, us) : props?.[c]
    out[c] = v == null ? '' : String(v)
  }
  return out
}

function filterNodes(features: Feature[], kind: string) {
  return features.filter((f) => String(f.properties?.node_kind ?? '') === kind)
}

function filterLinks(features: Feature[], kind: string) {
  return features.filter((f) => String(f.properties?.link_kind ?? '') === kind)
}

const idOf = (f: Feature) => String(f.properties?.id ?? '')
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** An editable cell's width in characters, as wide as its value (long coordinates, IDs) but no wider than 18. */
const cellCh = (len: number) => Math.min(18, Math.max(4, len + 1))

/**
 * `embedded`: shown as an attribute table under the map, opened from a layer in the Layers
 * panel. It starts on `kind`, ignores the page's URL and shows a Close button instead of the
 * page description.
 */
export function TablePage({ embedded = false, docked = false, kind, onClose }: { embedded?: boolean; /** Under the map's dock tabs: no title of its own. */ docked?: boolean; kind?: TabKind; onClose?: () => void } = {}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  // ?tab=conduits&ids=C1,C2: open on that tab showing just those rows (from a map selection).
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<TabKind>(() => kind ?? (TAB_KINDS.includes(params.get('tab') as TabKind) ? (params.get('tab') as TabKind) : 'junctions'))
  const onlyIds = useMemo(() => {
    const raw = embedded ? null : params.get('ids')
    return raw ? new Set(raw.split(',').filter(Boolean)) : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])
  const clearOnly = () => {
    const next = new URLSearchParams(params)
    next.delete('ids')
    setParams(next, { replace: true })
  }
  // Arriving with ?tab= (from "Open in table") switches tab even if the page is already open.
  const paramTab = embedded ? null : params.get('tab')
  useEffect(() => {
    if (paramTab && TAB_KINDS.includes(paramTab as TabKind)) setTab(paramTab as TabKind)
  }, [paramTab])
  // Embedded: clicking another layer's table switches this one.
  useEffect(() => {
    if (kind) setTab(kind)
  }, [kind])
  const [filter, setFilter] = useState('')
  const compact = usePref('table-density', '') === 'compact'
  const hiddenPref = usePref(`table-hidden-${tab}`, '')
  const hidden = useMemo(() => new Set(hiddenPref.split(',').filter(Boolean)), [hiddenPref])
  /** Optional columns (most report columns) the person ticked. */
  const shownPref = usePref(`table-shown-${tab}`, '')
  const shownOpt = useMemo(() => new Set(shownPref.split(',').filter(Boolean)), [shownPref])
  const [showFilters, setShowFilters] = useState(false)
  const showTools = usePref('table-edit-tools', '') === 'on'
  const [colFilters, setColFilters] = useState<Record<string, string>>({})
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({})
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set())
  /** Bumped after an edit is finished (leaving a cell, Enter, a fill or paste): saves the changed rows. */
  const [autoSave, setAutoSave] = useState(0)
  /** Rows whose last save was refused: they keep their edits until fixed or discarded. */
  const [failed, setFailed] = useState<Set<string>>(new Set())

  // Row selection (checkboxes, Shift-click ranges, expressions, the map).
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const [onlySelected, setOnlySelected] = useState(false)
  const syncMap = usePref('table-sync-map', embedded ? 'on' : '') === 'on'
  const [selExpr, setSelExpr] = useState('')
  const [selMode, setSelMode] = useState<SelectMode>('new')
  const [selError, setSelError] = useState<string | null>(null)
  /** The toolbar's "where" box: typed text, and the expression applied as a filter ("Keep only"). */
  const [whereText, setWhereText] = useState('')
  const [keepWhere, setKeepWhere] = useState('')
  const [whereError, setWhereError] = useState<string | null>(null)
  const [calcCol, setCalcCol] = useState('')
  const [calcInput, setCalcInput] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')

  const network = useQuery({
    queryKey: ['network'],
    queryFn: () => api.getNetwork(),
  })
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject, retry: false })
  const elementMenu = useElementMenu({ graphs: Boolean(project.data?.has_out) })
  // The last run's report tables (the map's colouring reads the same query).
  const rpt = useQuery({ queryKey: ['rpt-summary', 'review', project.data?.has_out], queryFn: api.getRptSummary, retry: false, enabled: Boolean(project.data?.has_out) })
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number; col: ColDef } | null>(null)

  const grouped = useMemo(() => {
    if (!network.data) {
      return { junctions: [], outfalls: [], storage: [], conduits: [], pumps: [], orifices: [], weirs: [], outlets: [], subs: [] }
    }
    const { nodes, links, subs } = featuresByType(network.data.geojson)
    return {
      junctions: filterNodes(nodes, 'junction'),
      outfalls: filterNodes(nodes, 'outfall'),
      storage: filterNodes(nodes, 'storage'),
      conduits: filterLinks(links, 'conduit'),
      pumps: filterLinks(links, 'pump'),
      orifices: filterLinks(links, 'orifice'),
      weirs: filterLinks(links, 'weir'),
      outlets: filterLinks(links, 'outlet'),
      subs,
    }
  }, [network.data])

  const us = !['CMS', 'LPS', 'MLD'].includes(String(project.data?.flow_units ?? 'CFS').toUpperCase())
  const { flags } = useFlags()
  const extra = useMemo(() => {
    const features = (network.data?.geojson.features ?? []) as Feature[]
    const results = extraColumns(tab, features, rpt.data?.available ? rpt.data.tables : undefined, us)
    if (!flags.defs.length) return results
    const mine = grouped[tab === 'subcatchments' ? 'subs' : tab] as Feature[]
    const marked = flagColumns(tab === 'subcatchments' ? 'subcatchment' : LINK_KIND_TABS.has(tab) ? 'link' : 'node', mine.map(idOf), flags)
    for (const [id, v] of marked.values) results.values.set(id, { ...results.values.get(id), ...v })
    return { cols: [...marked.cols, ...results.cols], values: results.values }
  }, [tab, network.data, rpt.data, us, flags, grouped])
  const flowLengthPref = useFlowLengthPref()
  const allCols = useMemo(() => [...columnsFor(tab, project.data?.infiltration, flowLengthPref), ...extra.cols], [tab, project.data?.infiltration, flowLengthPref, extra])
  const isShown = (c: ColDef) => c.key === 'id' || (hidden.has(c.key) ? false : c.optional ? shownOpt.has(c.key) : true)
  const allKeys = useMemo(() => allCols.map((c) => c.key), [allCols])
  const def = useMemo(() => new Map(allCols.map((c) => [c.key, c])), [allCols])
  const isNum = (k: string) => Boolean(def.get(k)?.num)
  const cols = allCols.filter(isShown)
  const colKeys = cols.map((c) => c.key)
  const editableAll = allCols.filter((c) => !c.readOnly)
  const editableCols = cols.filter((c) => !c.readOnly)
  // Expressions read [Label] too: a results column named like an input ("Max depth") answers to "Max depth (result)".
  const fieldNames = useMemo(() => {
    const taken = new Set<string>()
    return Object.fromEntries(
      allCols.map((c) => {
        const label = c.source && taken.has(c.label.toLowerCase()) ? `${c.label} (${c.source === 'result' ? 'result' : 'computed'})` : c.label
        taken.add(label.toLowerCase())
        return [c.key, label]
      }),
    )
  }, [allCols])

  const rows: Feature[] = tab === 'subcatchments' ? grouped.subs : grouped[tab]
  const rowById = useMemo(() => new Map(rows.map((f) => [idOf(f), f])), [rows])

  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null)
  // In a child scenario: rows and values this scenario changed from its parent.
  const inh = useInheritance(project.data?.scenario_id)
  const [onlyChanged, setOnlyChanged] = useState(false)
  const tabObject: 'node' | 'link' | 'subcatchment' = LINK_KIND_TABS.has(tab) ? 'link' : tab === 'subcatchments' ? 'subcatchment' : 'node'
  const nodeIds = useMemo(
    () => new Set([...grouped.junctions, ...grouped.outfalls, ...grouped.storage].map(idOf)),
    [grouped],
  )

  /** A row's saved values: inputs, then computed and results columns. */
  const baseRow = (id: string, props: Record<string, unknown> | null | undefined) => ({ ...rowValues(props, allKeys, us), ...extra.values.get(id) })
  const getRow = (id: string, props: Record<string, unknown> | null | undefined) => drafts[id] ?? baseRow(id, props)
  /** One row as expression values: numeric columns are numbers. */
  const rowGetter = (f: Feature) => {
    const v = getRow(idOf(f), f.properties as Record<string, unknown>)
    return (k: string) => cellToValue(v[k], isNum(k))
  }

  const keepExpr = useMemo(() => {
    if (!keepWhere.trim()) return null
    try {
      return compileExpr(keepWhere, fieldNames)
    } catch {
      return null
    }
  }, [keepWhere, fieldNames])
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const active = Object.entries(colFilters).filter(([c, e]) => colKeys.includes(c) && filterReady(e, isNum(c)))
    const out = rows.filter((f) => {
      const id = idOf(f)
      if (onlyIds && !onlyIds.has(id)) return false
      if (onlySelected && !selected.has(id)) return false
      if (onlyChanged && inh && !inh.byObject.has(`${tabObject}:${id}`)) return false
      if (q && !id.toLowerCase().includes(q)) return false
      if (keepExpr) {
        try {
          if (!truthy(keepExpr.run(rowGetter(f)))) return false
        } catch {
          return false
        }
      }
      for (const [c, e] of active) {
        const v = getRow(id, f.properties as Record<string, unknown>)[c] ?? ''
        if (!matchFilter(v, e, isNum(c))) return false
      }
      return true
    })
    if (sort) {
      const num = isNum(sort.col)
      const val = (f: Feature) => getRow(idOf(f), f.properties as Record<string, unknown>)[sort.col] ?? ''
      out.sort((a, b) => {
        const av = val(a)
        const bv = val(b)
        if (num) {
          // Blanks (no result for that element) sort last either way.
          if (av === '' || bv === '') return av === bv ? 0 : av === '' ? 1 : -1
          return ((Number(av) || 0) - (Number(bv) || 0)) * sort.dir
        }
        return av.localeCompare(bv, undefined, { numeric: true }) * sort.dir
      })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filter, sort, colFilters, onlyIds, colKeys.join(','), onlyChanged, inh, tabObject, onlySelected, selected, def, extra, drafts, keepExpr])
  /** The footer: min, mean and max of each number column over the rows shown. */
  const footStats = useMemo(() => {
    const m = new Map<string, NonNullable<ReturnType<typeof columnStats>>>()
    for (const c of cols) {
      if (!c.num || c.key === 'id' || c.group === 'Location') continue
      const st = columnStats(filtered.map((f) => getRow(idOf(f), f.properties as Record<string, unknown>)[c.key] ?? ''))
      if (st) m.set(c.key, st)
    }
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, colKeys.join(',')])
  const activeFilterCount = Object.entries(colFilters).filter(([c, e]) => colKeys.includes(c) && filterReady(e, isNum(c))).length

  /** What the mass-edit tools change: the selected rows shown, or every row shown. */
  const targets = selected.size ? filtered.filter((f) => selected.has(idOf(f))) : filtered
  const hiddenSelected = selected.size ? selected.size - targets.length : 0
  const targetText = selected.size ? `the ${plural(targets.length, 'selected row')}` : `all ${plural(targets.length, 'row')} shown`

  // ------------------------------------------------------------------ selection
  const mapSel = useMapSelection()
  const mapIdsHere = useMemo(() => mapSel.filter((s) => s.object_type === tabObject && rowById.has(s.id)).map((s) => s.id), [mapSel, tabObject, rowById])
  /** Change the selection; with "Sync with map" on, the map follows. */
  const changeSelection = (next: Set<string>) => {
    setSelected(next)
    if (syncMap) requestMapSelection([...next].map((id) => ({ object_type: tabObject, id })))
  }
  // Sync with map: the map's selection (of this tab's type) becomes the table's.
  const mapKey = mapIdsHere.join('\u0000')
  useEffect(() => {
    if (!syncMap) return
    setSelected((prev) => {
      if (prev.size === mapIdsHere.length && mapIdsHere.every((id) => prev.has(id))) return prev
      return new Set(mapIdsHere)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapKey, syncMap])

  const shownIds = filtered.map(idOf)
  const toggleRow = (id: string, e: { shiftKey: boolean }) => {
    const next = new Set(selected)
    if (e.shiftKey && anchor.current) {
      const a = shownIds.indexOf(anchor.current)
      const b = shownIds.indexOf(id)
      if (a >= 0 && b >= 0) {
        const on = selected.has(anchor.current)
        for (const rid of shownIds.slice(Math.min(a, b), Math.max(a, b) + 1)) {
          if (on) next.add(rid)
          else next.delete(rid)
        }
        changeSelection(next)
        return
      }
    }
    if (next.has(id)) next.delete(id)
    else next.add(id)
    anchor.current = id
    changeSelection(next)
  }
  const keepOnlyWhere = () => {
    try {
      compileExpr(whereText, fieldNames)
    } catch (e) {
      setWhereError((e as Error).message)
      return
    }
    setWhereError(null)
    setKeepWhere(whereText.trim())
  }
  const allShownSelected = shownIds.length > 0 && shownIds.every((id) => selected.has(id))
  const someShownSelected = shownIds.some((id) => selected.has(id))

  const selectByExpr = (text = selExpr, mode: SelectMode = selMode, onError: (m: string | null) => void = setSelError) => {
    let expr: Compiled
    try {
      expr = compileExpr(text, fieldNames)
    } catch (e) {
      onError((e as Error).message)
      return
    }
    const matched = new Set<string>()
    let failedRows = 0
    let firstError = ''
    for (const f of rows) {
      try {
        if (truthy(expr.run(rowGetter(f)))) matched.add(idOf(f))
      } catch (e) {
        failedRows++
        firstError ||= `${idOf(f)}: ${(e as Error).message}`
      }
    }
    let next: Set<string>
    if (mode === 'new') next = matched
    else if (mode === 'add') next = new Set([...selected, ...matched])
    else if (mode === 'remove') next = new Set([...selected].filter((id) => !matched.has(id)))
    else next = new Set([...selected].filter((id) => matched.has(id)))
    changeSelection(next)
    onError(failedRows ? `Couldn’t test ${plural(failedRows, 'row')} (${firstError})` : null)
    const shown = new Set(shownIds)
    const hiddenByFilter = [...next].filter((id) => !shown.has(id)).length
    toast({
      title: `${plural(next.size, 'row')} selected`,
      description: `${plural(matched.size, 'row')} match${matched.size === 1 ? 'es' : ''} “${text.trim()}”.${hiddenByFilter ? ` ${hiddenByFilter} of the selected ${hiddenByFilter === 1 ? 'is' : 'are'} hidden by the filters.` : ''}`,
      key: 'table-select',
    })
  }

  // ------------------------------------------------------------------ editing
  const setCell = (id: string, props: Record<string, unknown> | null | undefined, key: string, value: string) => {
    setDrafts((prev) => {
      const base = prev[id] ?? baseRow(id, props)
      return { ...prev, [id]: { ...base, [key]: value } }
    })
    setDirtyIds((prev) => new Set(prev).add(id))
  }
  /** Many cells in one go (one save, one undo step). */
  const applyEdits = (edits: PasteEdit[]) => {
    if (!edits.length) return
    setDrafts((prev) => {
      const next = { ...prev }
      for (const e of edits) {
        const base = next[e.id] ?? baseRow(e.id, rowById.get(e.id)?.properties as Record<string, unknown>)
        next[e.id] = { ...base, [e.key]: e.value }
      }
      return next
    })
    setDirtyIds((prev) => {
      const next = new Set(prev)
      edits.forEach((e) => next.add(e.id))
      return next
    })
    setAutoSave((n) => n + 1)
  }

  /** The field calculator: `=expression` is worked out per row, anything else is set as typed. */
  const calc = useMemo(() => {
    const raw = calcInput.trim()
    const col = def.get(calcCol)
    if (!col) return { error: null as string | null, preview: null as string | null, expr: null as Compiled | null }
    if (!raw.startsWith('=')) {
      if (col.num && raw !== '' && !Number.isFinite(Number(raw))) return { error: `${col.label} needs a number (start with = for an expression)`, preview: null, expr: null }
      return { error: null, preview: null, expr: null }
    }
    try {
      const expr = compileExpr(raw.slice(1), fieldNames)
      const first = targets[0]
      let preview: string | null = null
      if (first) {
        try {
          const before = getRow(idOf(first), first.properties as Record<string, unknown>)[calcCol] ?? ''
          preview = `${idOf(first)}: ${before || '(blank)'} → ${valueToCell(expr.run(rowGetter(first))) || '(blank)'}`
        } catch (e) {
          preview = `${idOf(first)}: ${(e as Error).message}`
        }
      }
      return { error: null, preview, expr }
    } catch (e) {
      return { error: e instanceof ExprError ? e.message : String(e), preview: null, expr: null }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calcInput, calcCol, def, fieldNames, targets.length, targets[0], drafts])

  const applyCalc = () => {
    const col = def.get(calcCol)
    if (!col || calc.error) return
    const edits: PasteEdit[] = []
    let bad = 0
    let firstBad = ''
    for (const f of targets) {
      let v: string
      try {
        v = calc.expr ? valueToCell(calc.expr.run(rowGetter(f))) : calcInput.trim()
      } catch (e) {
        bad++
        firstBad ||= `${idOf(f)}: ${(e as Error).message}`
        continue
      }
      if (col.num && v !== '' && !Number.isFinite(Number(v))) {
        bad++
        firstBad ||= `${idOf(f)}: “${v}” isn’t a number`
        continue
      }
      edits.push({ id: idOf(f), key: col.key, value: v })
    }
    applyEdits(edits)
    toast({
      title: `Set ${col.label} on ${plural(edits.length, 'row')}`,
      description: bad ? `${plural(bad, 'row')} skipped (${firstBad}).` : 'Ctrl+Z undoes it.',
      tone: bad ? 'danger' : 'success',
      key: 'table-calc',
    })
  }
  /** Copy the first target row's value down to the rest. */
  const fillDown = () => {
    const col = def.get(calcCol)
    const first = targets[0]
    if (!col || !first || targets.length < 2) return
    const v = getRow(idOf(first), first.properties as Record<string, unknown>)[col.key] ?? ''
    applyEdits(targets.slice(1).map((f) => ({ id: idOf(f), key: col.key, value: v })))
    toast({ title: `Filled ${col.label} down ${plural(targets.length - 1, 'row')}`, description: `Copied ${idOf(first)}’s value “${v}”. Ctrl+Z undoes it.`, tone: 'success', key: 'table-calc' })
  }

  /** Ctrl+D: the value from the row above, or (in a selection) the first selected row's value. */
  const onCellKey = (e: React.KeyboardEvent, id: string, col: string) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      if (selected.has(id) && targets.length > 1) {
        const first = targets[0]!
        const v = getRow(idOf(first), first.properties as Record<string, unknown>)[col] ?? ''
        applyEdits(targets.slice(1).map((f) => ({ id: idOf(f), key: col, value: v })))
        return
      }
      const i = filtered.findIndex((f) => idOf(f) === id)
      const above = filtered[i - 1]
      if (!above) return
      applyEdits([{ id, key: col, value: getRow(idOf(above), above.properties as Record<string, unknown>)[col] ?? '' }])
    }
  }
  /** Pasting a block from Excel into a cell fills down and across from there (or by ID, with a header). */
  const onCellPaste = (e: React.ClipboardEvent, id: string, col: string) => {
    const text = e.clipboardData.getData('text/plain')
    if (!parsePasteGrid(text)) return
    e.preventDefault()
    const r0 = filtered.findIndex((f) => idOf(f) === id)
    if (r0 < 0) return
    const plan = planPaste(
      text,
      editableCols.map((c) => ({ key: c.key, label: c.label, editable: true })),
      filtered.slice(r0).map(idOf),
      new Set(rowById.keys()),
      col,
    )
    if (plan) applyEdits(plan.edits)
  }
  const pastePlan = useMemo(
    () =>
      pasteOpen && pasteText.trim()
        ? planPaste(
            pasteText,
            allCols.map((c) => ({ key: c.key, label: c.label, editable: !c.readOnly })),
            targets.map(idOf),
            new Set(rowById.keys()),
            calcCol || editableAll[0]?.key,
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pasteOpen, pasteText, allCols, targets.length, targets[0], rowById, calcCol],
  )

  const problemCount = useMemo(() => {
    let n = 0
    for (const f of rows) for (const c of cols) if (cellProblem(c, rowValues(f.properties, [c.key], us)[c.key]!, nodeIds)) n++
    return n
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, colKeys.join(','), nodeIds, us])

  /** The row's edited values as a patch; with `base`, only those that changed. */
  const buildPatch = (draft: Record<string, string>, base?: Record<string, string>, props?: Record<string, unknown>): Record<string, unknown> => {
    const patch: Record<string, unknown> = {}
    for (const c of editableAll) {
      const raw = draft[c.key]
      if (raw == null) continue
      if (base && raw === (base[c.key] ?? '')) continue
      if (c.num) {
        if (raw.trim() === '') continue
        const n = Number(raw)
        if (!Number.isFinite(n)) continue
        patch[c.key] = n
      } else if (raw !== '') {
        patch[c.key] = c.options ? (c.options.find((o) => o.toLowerCase() === raw.trim().toLowerCase()) ?? raw.trim()) : raw.trim()
      }
    }
    // Flow length is saved as the Width that gives it on the row's (new) area.
    if (patch.flow_length != null) {
      const w = widthFor(patch.area ?? props?.area, patch.flow_length, us)
      if (w != null) patch.width = w
      delete patch.flow_length
    }
    return patch
  }
  const clearDraft = (ids: string[]) => {
    setDirtyIds((prev) => {
      const next = new Set(prev)
      ids.forEach((id) => next.delete(id))
      return next
    })
    setDrafts((prev) => {
      const next = { ...prev }
      ids.forEach((id) => delete next[id])
      return next
    })
  }
  /** Every changed row in one edit (one undo step). */
  const saveAll = useMutation({
    mutationFn: (ids: string[]) =>
      api.bulkPatch(
        ids
          .filter((id) => drafts[id])
          .map((id) => {
            const props = rowById.get(id)?.properties as Record<string, unknown> | undefined
            return { object_type: tabObject, id, patch: buildPatch(drafts[id]!, props ? rowValues(props, allKeys, us) : undefined, props) }
          })
          .filter((it) => Object.keys(it.patch).length > 0),
      ),
    onSuccess: (r, ids) => {
      const bad = new Set(r.errors.map((e) => e.id))
      // Rows that saved, or whose values ended up unchanged.
      clearDraft([...new Set([...r.changed, ...ids.filter((id) => !bad.has(id))])])
      setFailed(bad)
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      void queryClient.invalidateQueries({ queryKey: ['object'] })
      void queryClient.invalidateQueries({ queryKey: ['network'] })
      if (r.errors.length) {
        const first = r.errors[0]!
        const d = first.detail as unknown
        const msg = d && typeof d === 'object' && 'message' in (d as object) ? String((d as { message: string }).message) : String(d)
        toast({
          title: r.errors.length === 1 ? `${first.id} wasn’t saved` : `${r.errors.length} rows weren’t saved`,
          description: `${first.id}: ${msg}`,
          error: new ApiError(422, d, `${first.id}: ${msg}`),
          goTo: {
            label: 'Show me',
            onClick: () => {
              const field = d && typeof d === 'object' && 'field' in (d as object) ? String((d as { field: string }).field) : ''
              revealRow(first.id, (row) => {
                const el =
                  (field && row?.querySelector<HTMLElement>(`td[data-col="${CSS.escape(field)}"] input, td[data-col="${CSS.escape(field)}"] select`)) ||
                  row?.querySelector<HTMLElement>('td[data-col] input')
                el?.scrollIntoView({ block: 'center' })
                el?.focus()
              })
            },
          },
          tone: 'danger',
          key: 'table-save',
        })
      }
    },
    onError: (err, ids) => (setFailed(new Set(ids)), toast({ title: 'Changes weren’t saved', error: err, description: (err as Error).message, tone: 'danger', key: 'table-save' })),
  })
  const saveNow = () => saveAll.mutate([...dirtyIds])
  useEffect(() => {
    if (autoSave && dirtyIds.size && !saveAll.isPending) saveNow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSave])
  // Edits finished while a save was running go out when it ends.
  const wasPending = useRef(false)
  useEffect(() => {
    if (wasPending.current && !saveAll.isPending && !saveAll.isError) {
      const waiting = [...dirtyIds].filter((id) => !failed.has(id))
      if (waiting.length) saveAll.mutate(waiting)
    }
    wasPending.current = saveAll.isPending
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveAll.isPending])

  const tabMeta: Array<{ value: TabKind; label: string; count: number; icon: typeof Circle; mapColor: string }> = [
    { value: 'junctions', mapColor: ELEMENT_COLOR.junction, label: 'Junctions', count: grouped.junctions.length, icon: Circle },
    { value: 'outfalls', mapColor: ELEMENT_COLOR.outfall, label: 'Outfalls', count: grouped.outfalls.length, icon: Triangle },
    { value: 'storage', mapColor: ELEMENT_COLOR.storage, label: 'Storage', count: grouped.storage.length, icon: Hexagon },
    { value: 'conduits', mapColor: ELEMENT_COLOR.conduit, label: 'Conduits', count: grouped.conduits.length, icon: Spline },
    { value: 'pumps', mapColor: ELEMENT_COLOR.pump, label: 'Pumps', count: grouped.pumps.length, icon: Spline },
    { value: 'orifices', mapColor: ELEMENT_COLOR.orifice, label: 'Orifices', count: grouped.orifices.length, icon: Spline },
    { value: 'weirs', mapColor: ELEMENT_COLOR.weir, label: 'Weirs', count: grouped.weirs.length, icon: Spline },
    { value: 'outlets', mapColor: ELEMENT_COLOR.outlet, label: 'Outlets', count: grouped.outlets.length, icon: Spline },
    { value: 'subcatchments', mapColor: ELEMENT_COLOR.subcatchment, label: 'Subcatchments', count: grouped.subs.length, icon: Pentagon },
  ]


  // Column groups: one header cell spanning each run of columns in the same group.
  const groupSpans: { group: string; span: number }[] = []
  const groupStarts = new Set<string>()
  for (const c of cols) {
    if (c.key === 'id') continue
    const last = groupSpans[groupSpans.length - 1]
    if (last && last.group === c.group) last.span++
    else {
      groupSpans.push({ group: c.group, span: 1 })
      groupStarts.add(c.key)
    }
  }
  const showGroups = groupSpans.length > 1
  const colGroups = useMemo(() => {
    const m = new Map<string, ColDef[]>()
    for (const c of allCols) if (c.key !== 'id') m.set(c.group, [...(m.get(c.group) ?? []), c])
    return [...m.entries()]
  }, [allCols])
  /** Show or hide columns; remembered per tab. */
  const setShown = (keys: string[], on: boolean) => {
    const h = new Set(hidden)
    const o = new Set(shownOpt)
    for (const k of keys) {
      if (on) {
        h.delete(k)
        if (def.get(k)?.optional) o.add(k)
      } else {
        h.add(k)
        o.delete(k)
      }
    }
    setPref(`table-hidden-${tab}`, [...h].join(','))
    setPref(`table-shown-${tab}`, [...o].join(','))
  }
  const hiddenHere = allCols.filter((c) => c.key !== 'id' && !isShown(c)).length

  /** The rows shown, with the columns shown, as a CSV file (units in the headers). */
  const exportCsv = () => {
    const header = cols.map((c) => {
      const u = unitLabel(c.unit, us) || c.unitText
      const name = c.source === 'result' ? `Result: ${c.label}` : c.label
      return u ? `${name} (${u})` : name
    })
    const body = filtered.map((f) => {
      const v = getRow(idOf(f), f.properties as Record<string, unknown>)
      return cols.map((c) => v[c.key] ?? '')
    })
    const label = tabMeta.find((m) => m.value === tab)?.label ?? tab
    downloadText(`${safeName(`${project.data?.inp_name?.replace(/\.inp$/i, '') ?? 'model'}-${label.toLowerCase()}`)}.csv`, toCsv(header, body))
    toast({ title: `Exported ${plural(body.length, 'row')} of ${label.toLowerCase()}`, description: `${plural(cols.length, 'column')}, as shown.`, tone: 'success', key: 'table-export' })
  }

  /** Right-click on a column header. */
  const headerItems = (c: ColDef): MenuItem[] => {
    const items: MenuItem[] = [
      { kind: 'header', label: c.label },
      { label: 'Sort ascending', icon: <ArrowUp className="h-3.5 w-3.5" />, onSelect: () => setSort({ col: c.key, dir: 1 }) },
      { label: 'Sort descending', icon: <ArrowDown className="h-3.5 w-3.5" />, onSelect: () => setSort({ col: c.key, dir: -1 }) },
    ]
    if (sort) items.push({ label: 'Original order', onSelect: () => setSort(null) })
    items.push({ kind: 'separator' })
    if (c.key !== 'id') {
      items.push({
        label: `Filter ${c.label}`,
        icon: <Filter className="h-3.5 w-3.5" />,
        onSelect: () => {
          setShowFilters(true)
          window.setTimeout(() => document.querySelector<HTMLInputElement>(`input[aria-label="Filter ${CSS.escape(c.label)}"]`)?.focus(), 50)
        },
      })
    }
    if (!c.readOnly) {
      items.push({
        label: `Set ${c.label} for ${selected.size ? 'the selected rows' : 'all rows shown'}…`,
        icon: <Calculator className="h-3.5 w-3.5" />,
        onSelect: () => {
          setCalcCol(c.key)
          setPref('table-edit-tools', 'on')
          window.setTimeout(() => document.querySelector<HTMLInputElement>('input[aria-label="Value or =expression"]')?.focus(), 50)
        },
      })
    }
    if (c.key !== 'id') items.push({ label: 'Hide column', icon: <EyeOff className="h-3.5 w-3.5" />, onSelect: () => setShown([c.key], false) })
    if (hiddenHere) items.push({ label: `Show all ${allCols.length - 1} columns`, icon: <Columns3 className="h-3.5 w-3.5" />, onSelect: () => setShown(allCols.map((x) => x.key), true) })
    return items
  }

  const resetForTab = () => {
    setSort(null)
    setFilter('')
    setColFilters({})
    setCalcCol('')
    setSelected(new Set())
    setOnlySelected(false)
    setSelError(null)
    anchor.current = null
    if (onlyIds) clearOnly()
    setDrafts({})
    setDirtyIds(new Set())
  }

  const cellInput = 'w-full min-w-[5rem] rounded border border-transparent bg-transparent px-2 tabular-nums text-fg hover:border-border focus:border-accent focus:bg-surface focus:outline-none'
  // ------------------------------------------------------------------ rows in view
  // Big models only put the rows in view on the page (see useVirtualRows).
  const { ref: scrollRef, virtual, first, last, padTop, padBottom, scrollToIndex } = useVirtualRows(filtered.length, compact ? 25 : 33)
  const visibleRows = virtual ? filtered.slice(first, last) : filtered
  /** Each column's width from its longest value in the whole tab, so columns don't shift while scrolling. */
  const colCh = useMemo(() => {
    const out: Record<string, number> = {}
    if (!virtual) return out
    for (const f of rows) {
      const v = baseRow(idOf(f), f.properties as Record<string, unknown>)
      for (const k of colKeys) {
        const n = (v[k] ?? '').length
        if (n > (out[k] ?? 0)) out[k] = n
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [virtual, rows, colKeys.join(','), extra, us])
  const colMinWidth = (c: ColDef): string | undefined => {
    if (!virtual) return undefined
    const n = colCh[c.key] ?? 0
    if (c.readOnly) return `calc(${n}ch + 1.5rem)`
    return c.options ? `calc(${cellCh(n)}ch + 2.5rem)` : `calc(${cellCh(n)}ch + 1.5rem)`
  }
  /** Scroll a row into the rendered window (it may not be on the page yet), then run `then`. */
  const revealRow = (id: string, then: (row: HTMLTableRowElement | null) => void) => {
    const i = filtered.findIndex((f) => idOf(f) === id)
    if (i >= 0) scrollToIndex(i)
    window.setTimeout(() => then(document.querySelector<HTMLTableRowElement>(`tr[data-row-id="${CSS.escape(id)}"]`)), 60)
  }

  const calcDef = def.get(calcCol)
  const pasteStart = def.get(calcCol || editableAll[0]?.key || '')

  return (
    <div className={cn('flex h-full min-h-0 flex-col', embedded ? 'gap-2 px-3 pb-2 pt-2' : 'gap-3 px-6 py-5')}>
      <PageHeader
        className={docked ? 'pb-0' : 'pb-1'}
        title={docked ? <span className="sr-only">Attribute table</span> : embedded ? 'Attribute table' : 'Elements'}
        description={embedded ? undefined : `Every element's SWMM inputs${rpt.data?.available ? ' and last-run results' : ''}. Click a value to edit it.`}
        actions={
          <>
            {failed.size > 0 && (
              <>
                <Button
                  size="md"
                  variant="ghost"
                  onClick={() => {
                    setDrafts({})
                    setDirtyIds(new Set())
                    setFailed(new Set())
                  }}
                >
                  Discard
                </Button>
                <Button size="md" variant="primary" disabled={saveAll.isPending} onClick={saveNow}>
                  {saveAll.isPending ? 'Saving…' : `Try again (${dirtyIds.size})`}
                </Button>
              </>
            )}
            {!embedded && (
              <ManualLink href={`${MANUAL.home}users-manual/appendix-b/`} className="self-center">
                Element properties
              </ManualLink>
            )}
            {embedded && onClose && (
              <Button size="md" variant="ghost" onClick={onClose} aria-label="Close the attribute table">
                <X className="h-3.5 w-3.5" /> Close
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as TabKind)
          resetForTab()
        }}
      >
        <TabsList className="flex h-auto flex-wrap gap-1">
          {tabMeta
            .filter((m) => !embedded || m.count > 0 || m.value === tab)
            .map(({ value, label, count, icon: Icon, mapColor }) => (
              <TabsTrigger key={value} value={value} className={cn('gap-1.5', count === 0 && 'text-muted')}>
                <Icon className="h-3.5 w-3.5" style={{ color: mapColor }} strokeWidth={2.2} />
                {label}
                <span className="text-[11px] tabular-nums text-muted">{count}</span>
              </TabsTrigger>
            ))}
        </TabsList>

        {tabMeta.map(({ value: kind }) => (
          <TabsContent key={kind} value={kind} className="min-h-0 flex-1 data-[state=active]:flex data-[state=active]:flex-col">
            {/* Fills what is left of the page, so the grid's own scrollbars (both ways) stay in view. */}
            <div className="mt-3 flex min-h-[320px] flex-1 flex-col overflow-hidden rounded-[var(--radius-panel)] border border-border bg-elevated">
              {network.isLoading && <p className="p-4 text-[13px] text-muted">Loading…</p>}
              {network.isError && <p className="p-4 text-sm text-danger">{(network.error as Error).message}</p>}
              {network.data && kind === tab && rows.length > 0 && (
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
            <label className="relative block w-52 max-sm:w-full">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by ID" aria-label="Filter by ID" className="field h-7 w-full pl-8 text-[12.5px]" />
            </label>
            <Button size="sm" variant={showFilters ? 'primary' : 'outline'} aria-pressed={showFilters} onClick={() => setShowFilters((v) => !v)} title="Filter any column: > 5, 0.1-0.5, != 0, or words">
              <Filter className="h-3.5 w-3.5" /> Filters{activeFilterCount ? ` (${activeFilterCount})` : ''}
            </Button>
            <label className="relative flex min-w-[14rem] flex-1 items-center max-sm:w-full" title={`A rule on any column, by its name in brackets: ${tab === 'subcatchments' ? '[Area] > 0.5 and [% Imperv] < 50' : LINK_KIND_TABS.has(tab) ? '[Length] > 300' : '[Max depth] > 4'}. Press Enter to keep only the rows that match.`}>
              <span className="pointer-events-none absolute left-2 text-[11.5px] font-medium text-muted">Where</span>
              <input
                value={whereText}
                onChange={(e) => {
                  setWhereText(e.target.value)
                  setWhereError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && whereText.trim()) keepOnlyWhere()
                  if (e.key === 'Escape') {
                    setWhereText('')
                    setKeepWhere('')
                    setWhereError(null)
                  }
                }}
                placeholder={tab === 'subcatchments' ? 'area > 0.5 and pct_imperv < 50' : LINK_KIND_TABS.has(tab) ? 'length > 300' : 'max_depth < 4 and elevation > 100'}
                aria-label="Rows where"
                className={cn('field h-7 w-full pl-12 font-mono text-[12px]', whereError && 'border-warning', keepWhere && keepWhere === whereText.trim() && 'border-accent')}
              />
            </label>
            <Button size="sm" variant={keepWhere && keepWhere === whereText.trim() ? 'primary' : 'outline'} disabled={!whereText.trim()} onClick={keepOnlyWhere} title="Show only the rows where the rule is true">
              Keep only
            </Button>
            <Button size="sm" variant="outline" disabled={!whereText.trim()} onClick={() => selectByExpr(whereText, 'new', setWhereError)} title="Select the rows where the rule is true (they stay in view with the rest)">
              Select
            </Button>
            <Button
              size="sm"
              variant={showTools ? 'primary' : 'outline'}
              aria-pressed={showTools}
              onClick={() => setPref('table-edit-tools', showTools ? '' : 'on')}
              title="Select by expression or from the map, calculate a field, fill down, paste from a spreadsheet"
            >
              <Wand2 className="h-3.5 w-3.5" /> Edit tools
            </Button>
            <DM.Root>
              <DM.Trigger asChild>
                <Button size="sm" variant="outline" title="Show or hide columns">
                  <Columns3 className="h-3.5 w-3.5" /> Columns{hiddenHere ? ` (${allCols.length - 1 - hiddenHere}/${allCols.length - 1})` : ''}
                </Button>
              </DM.Trigger>
              <DM.Portal>
                <DM.Content
                  align="end"
                  sideOffset={6}
                  className="z-[70] max-h-[min(560px,calc(100vh-6rem))] w-64 overflow-y-auto rounded-xl border border-border bg-elevated p-1.5 text-[13px] shadow-[var(--shadow-panel)]"
                >
                  <div className="flex items-center justify-between px-2 pb-1 pt-0.5 text-[11.5px]">
                    <span className="text-muted">
                      {allCols.length - 1 - hiddenHere} of {allCols.length - 1} shown
                    </span>
                    <button type="button" className="text-accent-soft hover:underline disabled:opacity-40" disabled={!hiddenHere} onClick={() => setShown(allCols.map((c) => c.key), true)}>
                      Show all
                    </button>
                  </div>
                  {colGroups.map(([group, gcols]) => {
                    const shown = gcols.filter(isShown).length
                    return (
                      <Fragment key={group}>
                        <DM.CheckboxItem
                          checked={shown === gcols.length ? true : shown === 0 ? false : 'indeterminate'}
                          onSelect={(e) => e.preventDefault()}
                          onCheckedChange={() => setShown(gcols.map((c) => c.key), shown !== gcols.length)}
                          className="mt-1 flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-[11.5px] font-semibold text-muted outline-none data-[highlighted]:bg-fg/[0.06]"
                        >
                          <span className={cn('flex h-3.5 w-3.5 items-center justify-center rounded border text-[10px]', shown ? 'border-accent bg-accent text-white' : 'border-border-strong')}>
                            {shown === gcols.length ? '✓' : shown ? '–' : ''}
                          </span>
                          {group}
                        </DM.CheckboxItem>
                        {gcols.map((c) => (
                          <DM.CheckboxItem
                            key={c.key}
                            checked={isShown(c)}
                            onSelect={(e) => e.preventDefault()}
                            onCheckedChange={(on) => setShown([c.key], on === true)}
                            className="flex h-7 cursor-default items-center gap-2 rounded-md pl-5 pr-2 outline-none data-[highlighted]:bg-fg/[0.06]"
                          >
                            <span className={cn('flex h-4 w-4 items-center justify-center rounded border', isShown(c) ? 'border-accent bg-accent text-white' : 'border-border-strong')}>
                              {isShown(c) && '✓'}
                            </span>
                            {c.label}
                          </DM.CheckboxItem>
                        ))}
                      </Fragment>
                    )
                  })}
                  <DM.Separator className="my-1.5 h-px bg-border" />
                  <DM.CheckboxItem
                    checked={compact}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={(on) => setPref('table-density', on ? 'compact' : '')}
                    className="flex h-7 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-fg/[0.06]"
                  >
                    <Rows3 className="h-3.5 w-3.5 text-muted" />
                    <span className="flex-1">Compact rows</span>
                    <span className={cn('flex h-4 w-4 items-center justify-center rounded border', compact ? 'border-accent bg-accent text-white' : 'border-border-strong')}>{compact && '✓'}</span>
                  </DM.CheckboxItem>
                </DM.Content>
              </DM.Portal>
            </DM.Root>
            {inh && (
              <Button
                size="sm"
                variant={onlyChanged ? 'primary' : 'outline'}
                aria-pressed={onlyChanged}
                onClick={() => setOnlyChanged((v) => !v)}
                title={`Show only the rows this scenario changed from ${inh.parentName}`}
              >
                <GitBranch className="h-3.5 w-3.5" /> Changed here
                <span className="tabular-nums opacity-80">{rows.filter((r) => inh.byObject.has(`${tabObject}:${idOf(r)}`)).length}</span>
              </Button>
            )}

            {problemCount > 0 && (
              <span className="text-[12px] text-danger" title="Hover a red value to see what's wrong with it">
                {plural(problemCount, 'value')} look{problemCount === 1 ? 's' : ''} wrong
              </span>
            )}
            <span className="flex-1" />
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={!filtered.length} title="Download the rows and columns shown as a CSV file (opens in Excel)">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
                </div>
              )}
              {network.data && kind === tab && whereError && <p className="shrink-0 border-b border-border bg-surface/60 px-3 py-1.5 text-[12px] text-warning">{whereError}</p>}
              {network.data && kind === tab && (onlyIds || selected.size > 0 || keepWhere) && (
                <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-surface/60 px-3 py-1.5 text-[12px]">
                  {onlyIds && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/12 px-2.5 py-1 text-accent-soft">
                      Showing {filtered.length} from the map selection
                      <button type="button" onClick={clearOnly} aria-label="Show all rows" className="rounded-full p-0.5 hover:bg-accent/20">
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                  {keepWhere && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/12 px-2.5 py-1 text-accent-soft">
                      {plural(filtered.length, 'row')} where <span className="font-mono">{keepWhere}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setKeepWhere('')
                          setWhereText('')
                        }}
                        aria-label="Show all rows"
                        className="rounded-full p-0.5 hover:bg-accent/20"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                  {selected.size > 0 && (
                    <>
                      <span className="font-medium text-fg">{plural(selected.size, 'row')} selected</span>
                      {hiddenSelected > 0 && <span className="text-muted">({hiddenSelected} hidden by filters; edits skip them)</span>}
                      <button
                        type="button"
                        className={cn('rounded px-1.5 py-0.5 hover:bg-fg/[0.06]', onlySelected ? 'bg-accent/15 text-accent-soft' : 'text-fg-soft')}
                        aria-pressed={onlySelected}
                        onClick={() => setOnlySelected((v) => !v)}
                      >
                        Show selected only
                      </button>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-fg-soft hover:bg-fg/[0.06]"
                        onClick={() => {
                          requestMapSelection([...selected].map((id) => ({ object_type: tabObject, id })))
                          if (!embedded) navigate('/map')
                        }}
                      >
                        <MapPin className="h-3 w-3" /> Show on map
                      </button>
                      <button
                        type="button"
                        className="rounded px-1.5 py-0.5 text-fg-soft hover:bg-fg/[0.06]"
                        onClick={() => {
                          changeSelection(new Set())
                          setOnlySelected(false)
                        }}
                      >
                        Clear selection
                      </button>
                    </>
                  )}
                </div>
              )}
              {network.data && kind === tab && showTools && (
                <div className="shrink-0 space-y-1.5 border-b border-border bg-surface/60 px-3 py-2 text-[12px] text-fg-soft">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex w-[4.5rem] items-center gap-1 font-medium text-fg">
                      <MousePointerClick className="h-3.5 w-3.5" /> Select
                    </span>
                    <Button size="sm" variant="outline" onClick={() => changeSelection(new Set([...selected, ...shownIds]))} disabled={!shownIds.length}>
                      All shown
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => changeSelection(new Set(rows.map(idOf).filter((id) => !selected.has(id))))}>
                      Invert
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!mapIdsHere.length}
                      onClick={() => changeSelection(new Set(mapIdsHere))}
                      title={mapIdsHere.length ? `Select the ${mapIdsHere.length} ${tab} selected on the map` : `Nothing on this tab is selected on the map (Shift-click or box-select ${tab} there)`}
                    >
                      <MapPin className="h-3 w-3" /> From map{mapIdsHere.length ? ` (${mapIdsHere.length})` : ''}
                    </Button>
                    <label className="ml-1 inline-flex items-center gap-1.5" title="Selecting rows here selects them on the map, and the other way round">
                      <input type="checkbox" className="accent-[var(--color-accent)]" checked={syncMap} onChange={(e) => setPref('table-sync-map', e.target.checked ? 'on' : 'off')} />
                      Sync with map
                    </label>
                    <span className="mx-1 h-4 w-px bg-border" />
                    <select className="field h-7 w-auto text-[12px]" value={selMode} onChange={(e) => setSelMode(e.target.value as SelectMode)} aria-label="How to combine with the current selection">
                      <option value="new">Select where</option>
                      <option value="add">Add where</option>
                      <option value="remove">Remove where</option>
                      <option value="within">Keep only where</option>
                    </select>
                    <input
                      className={cn('field h-7 min-w-[16rem] flex-1 font-mono text-[12px]', selError && 'border-warning')}
                      value={selExpr}
                      onChange={(e) => {
                        setSelExpr(e.target.value)
                        setSelError(null)
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && selExpr.trim() && selectByExpr()}
                      placeholder={tab === 'subcatchments' ? 'area > 0.5 and pct_imperv < 50' : LINK_KIND_TABS.has(tab) ? 'contains(from_node, "MH0") or length > 300' : 'max_depth < 4 and elevation > 100'}
                      aria-label="Select by expression"
                    />
                    <Button size="sm" variant="outline" disabled={!selExpr.trim()} onClick={() => selectByExpr()}>
                      Apply
                    </Button>
                  </div>
                  {selError && <p className="pl-[5.25rem] text-warning">{selError}</p>}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex w-[4.5rem] items-center gap-1 font-medium text-fg">
                      <Calculator className="h-3.5 w-3.5" /> Set
                    </span>
                    <select className="field h-7 w-auto text-[12px]" value={calcCol} onChange={(e) => setCalcCol(e.target.value)} aria-label="Column to set">
                      <option value="">a column…</option>
                      {colGroups.map(([group, gcols]) => (
                        <optgroup key={group} label={group}>
                          {gcols
                            .filter((c) => !c.readOnly)
                            .map((c) => (
                              <option key={c.key} value={c.key}>
                                {c.label}
                              </option>
                            ))}
                        </optgroup>
                      ))}
                    </select>
                    <span>for {targetText} to</span>
                    <input
                      className={cn('field h-7 min-w-[12rem] flex-1 font-mono text-[12px]', calc.error && calcInput.trim() && 'border-warning')}
                      value={calcInput}
                      onChange={(e) => setCalcInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && calcCol && !calc.error && targets.length > 0 && applyCalc()}
                      list={calcDef?.options ? 'table-calc-options' : undefined}
                      placeholder={calcDef?.num ? `a value, or =${calcCol} * 1.1` : 'a value, or =expression'}
                      aria-label="Value or =expression"
                    />
                    <datalist id="table-calc-options">
                      {calcDef?.options?.map((o) => (
                        <option key={o} value={o} />
                      ))}
                    </datalist>
                    <Button size="sm" variant="primary" disabled={!calcCol || Boolean(calc.error) || !targets.length} onClick={applyCalc}>
                      Apply to {targets.length}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!calcCol || targets.length < 2}
                      onClick={fillDown}
                      title={targets[0] ? `Copy ${idOf(targets[0])}’s value to the other ${targets.length - 1} rows` : undefined}
                    >
                      <ArrowDownToLine className="h-3 w-3" /> Fill down
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setPasteOpen(true)} title="Paste a block from Excel or Google Sheets, matched by ID or by position">
                      <ClipboardPaste className="h-3 w-3" /> Paste…
                    </Button>
                    <DM.Root>
                      <DM.Trigger asChild>
                        <button type="button" className="ml-auto inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-muted hover:bg-fg/[0.06] hover:text-fg" aria-label="How expressions and shortcuts work">
                          <HelpCircle className="h-3.5 w-3.5" /> Help
                        </button>
                      </DM.Trigger>
                      <DM.Portal>
                        <DM.Content
                          align="end"
                          sideOffset={6}
                          className="z-[70] w-80 space-y-2 rounded-xl border border-border bg-elevated p-3 text-[12px] leading-relaxed text-fg-soft shadow-[var(--shadow-panel)]"
                        >
                          <p className="font-medium text-fg">Expressions</p>
                          <p>
                            Use column names (
                            <code className="font-mono text-fg">
                              {allCols
                                .filter((c) => c.num)
                                .slice(0, 2)
                                .map((c) => c.key)
                                .join(', ')}
                            </code>
                            ) or labels in brackets (<code className="font-mono text-fg">[{allCols.find((c) => c.num)?.label ?? 'Label'}]</code>), with + − * / ^ and, or, not.
                          </p>
                          <p>
                            Functions: <code className="font-mono text-fg">round(x, 2)</code>, min, max, abs, sqrt, <code className="font-mono text-fg">if(test, a, b)</code>,{' '}
                            <code className="font-mono text-fg">contains(text, "x")</code>.
                          </p>
                          <p className="font-medium text-fg">In the table</p>
                          <p>Ctrl+D copies the value above, or fills the selection. Paste a block from Excel into any cell. Every change is one undo step.</p>
                        </DM.Content>
                      </DM.Portal>
                    </DM.Root>
                  </div>
                  {(calc.error || calc.preview) && calcInput.trim() && (
                    <p className={cn('pl-[5.25rem]', calc.error ? 'text-warning' : 'text-muted')}>{calc.error ?? `Preview: ${calc.preview}`}</p>
                  )}

                </div>
              )}
              {network.data && kind === tab && rows.length === 0 && (
                <div className="m-4 flex flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
                  {(() => {
                    const m = tabMeta.find((x) => x.value === kind)!
                    const Icon = m.icon
                    return (
                      <>
                        <Icon className="h-6 w-6 text-ic-data" />
                        <p className="m-0 text-[13px] text-fg-soft">This model has no {kind === 'storage' ? 'storage units' : m.label.toLowerCase()}.</p>
                        <Button size="sm" variant="primary" onClick={() => navigate('/map')}>
                          Draw on the map
                        </Button>
                      </>
                    )
                  })()}
                </div>
              )}
              {network.data && kind === tab && rows.length > 0 && (
                <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
                  <table className={cn('w-full min-w-[720px] border-separate border-spacing-0 text-left', compact ? 'text-[12px]' : 'text-[13px]')}>
                    <thead className="sticky top-0 z-30 bg-elevated">
                      {showGroups && (
                        <tr className="text-[11px] text-muted">
                          <th className="sticky left-0 z-20 w-8 min-w-8 max-w-8 border-b border-border bg-elevated" />
                          <th className="sticky left-8 z-20 border-b border-border bg-elevated" />
                          {groupSpans.map((g, i) => (
                            <th key={`${g.group}-${i}`} colSpan={g.span} className="whitespace-nowrap border-b border-l border-border px-3 pb-0.5 pt-1.5 font-semibold">
                              {g.group}
                            </th>
                          ))}
                          <th className="border-b border-border" />
                        </tr>
                      )}
                      <tr className="text-[12px] text-muted">
                        <th className="sticky left-0 z-20 w-8 min-w-8 max-w-8 border-b border-border bg-elevated px-2">
                          <input
                            type="checkbox"
                            className="align-middle accent-[var(--color-accent)]"
                            aria-label={allShownSelected ? 'Deselect all rows shown' : 'Select all rows shown'}
                            checked={allShownSelected}
                            ref={(el) => {
                              if (el) el.indeterminate = !allShownSelected && someShownSelected
                            }}
                            onChange={() => {
                              const next = new Set(selected)
                              if (allShownSelected) shownIds.forEach((id) => next.delete(id))
                              else shownIds.forEach((id) => next.add(id))
                              changeSelection(next)
                            }}
                          />
                        </th>
                        {cols.map((c) => (
                          <th
                            key={c.key}
                            aria-sort={sort?.col === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                            title={c.hint}
                            style={{ minWidth: colMinWidth(c) }}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              setHeaderMenu({ x: e.clientX, y: e.clientY, col: c })
                            }}
                            className={cn(
                              'whitespace-nowrap border-b border-border px-3 font-medium',
                              compact ? 'py-1.5' : 'py-2',
                              c.num && 'text-right',
                              c.key === 'id' && 'sticky left-8 z-20 bg-elevated',
                              c.source === 'result' && 'bg-accent/[0.06] text-accent-soft',
                              showGroups && groupStarts.has(c.key) && 'border-l',
                            )}
                          >
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 hover:text-fg"
                              onClick={() => setSort((p) => (p?.col === c.key ? (p.dir === 1 ? { col: c.key, dir: -1 } : null) : { col: c.key, dir: 1 }))}
                            >
                              {c.label}
                              {(unitLabel(c.unit, us) || c.unitText) && <span className="font-normal text-muted/70">{unitLabel(c.unit, us) || c.unitText}</span>}
                              {sort?.col === c.key && <span aria-hidden>{sort.dir === 1 ? '↑' : '↓'}</span>}
                            </button>
                          </th>
                        ))}
                        <th className="w-20 border-b border-border px-3 py-2" aria-label="Row actions" />
                      </tr>
                      {showFilters && (
                        <tr>
                          <th className="sticky left-0 z-20 w-8 min-w-8 max-w-8 border-b border-border bg-elevated" />
                          {cols.map((c) => {
                            const e = colFilters[c.key] ?? ''
                            const bad = e.trim() !== '' && !filterReady(e, Boolean(c.num))
                            return (
                              <th key={c.key} className={cn('border-b border-border px-1 py-1 font-normal', c.key === 'id' && 'sticky left-8 z-20 bg-elevated')}>
                                {c.key === 'id' ? (
                                  <span className="px-2 text-[11px] text-muted">Filter</span>
                                ) : (
                                  <input
                                    value={e}
                                    onChange={(ev) => setColFilters((f) => ({ ...f, [c.key]: ev.target.value }))}
                                    placeholder={c.num ? '> 0' : 'contains'}
                                    aria-label={`Filter ${c.label}`}
                                    className={cn(
                                      'h-6 w-full min-w-[4rem] rounded border border-border bg-surface px-1.5 text-[11.5px] font-normal text-fg placeholder:text-muted/60 focus:border-accent focus:outline-none',
                                      c.num && 'text-right',
                                      bad && 'border-warning',
                                    )}
                                  />
                                )}
                              </th>
                            )
                          })}
                          <th className="border-b border-border px-2 py-1 text-right">
                            {activeFilterCount > 0 && (
                              <button type="button" className="text-[11px] font-normal text-accent-soft hover:underline" onClick={() => setColFilters({})}>
                                Clear
                              </button>
                            )}
                          </th>
                        </tr>
                      )}
                    </thead>
                    <tbody>
                      {padTop > 0 && (
                        <tr aria-hidden style={{ height: padTop }}>
                          <td colSpan={cols.length + 2} className="p-0" />
                        </tr>
                      )}
                      {visibleRows.map((f) => {
                        const id = idOf(f)
                        const values = getRow(id, f.properties as Record<string, unknown>)
                        const dirty = dirtyIds.has(id)
                        const isSel = selected.has(id)
                        // Sticky cells need an opaque background.
                        const stickyBg = isSel ? 'bg-[color-mix(in_srgb,var(--color-accent)_16%,var(--color-elevated))]' : 'bg-elevated'
                        return (
                          <tr
                            key={id}
                            data-row-id={id}
                            data-vrow
                            aria-selected={isSel}
                            className={cn('group hover:bg-fg/[0.025]', dirty && 'bg-accent/[0.06] hover:bg-accent/[0.08]', isSel && 'bg-accent/[0.12] hover:bg-accent/[0.15]')}
                            onContextMenu={(e) => {
                              const p = (f.properties ?? {}) as Record<string, unknown>
                              const t = p.object_type as 'node' | 'link' | 'subcatchment' | undefined
                              if (!t) return
                              const kindName = String(p.node_kind ?? p.link_kind ?? t)
                              elementMenu.open(e, { object_type: t, id, label: `${kindName.charAt(0).toUpperCase()}${kindName.slice(1)} ${id}` })
                            }}
                          >
                            <td className={cn('sticky left-0 z-10 w-8 min-w-8 max-w-8 border-b border-border/60 px-2', stickyBg)}>
                              <input
                                type="checkbox"
                                className="align-middle accent-[var(--color-accent)]"
                                checked={isSel}
                                aria-label={`Select ${id}`}
                                // Not onClick + preventDefault: the browser undoes the tick after the
                                // handler, so the box stayed empty while the row was selected.
                                // A checkbox's change comes from its click, which carries Shift.
                                onChange={(e) => toggleRow(id, e.nativeEvent as MouseEvent)}
                              />
                            </td>
                            {cols.map((c) => {
                              const editable = !c.readOnly
                              const v = values[c.key] ?? ''
                              const problem = cellProblem(c, v, nodeIds)
                              const changed = inh?.byField.has(`${tabObject}:${id}:${c.key}`)
                              return (
                                <td
                                  key={c.key}
                                  data-col={c.key}
                                  title={problem ?? (changed ? `Changed in this scenario. ${inh!.parentName}: ${String(inh!.byField.get(`${tabObject}:${id}:${c.key}`)?.parent ?? '—')}` : undefined)}
                                  className={cn(
                                    'border-b border-border/60',
                                    compact ? 'px-0.5 py-0' : 'px-1 py-0.5',
                                    changed && 'bg-accent/[0.05] shadow-[inset_2px_0_0_var(--color-accent)]',
                                    c.source === 'result' && !changed && 'bg-accent/[0.035]',
                                    c.num && 'text-right [&_input]:text-right',
                                    c.key === 'id' && cn('sticky left-8 z-10 cursor-pointer select-none px-3 font-medium text-fg', stickyBg),
                                    showGroups && groupStarts.has(c.key) && 'border-l border-l-border/60',
                                    problem && '[&_input]:border-danger/60 [&_input]:text-danger [&_select]:text-danger [&_span]:text-danger',
                                  )}
                                  onClick={c.key === 'id' ? (e) => toggleRow(id, e) : undefined}
                                >
                                  {editable && c.options ? (
                                    <select
                                      value={v}
                                      aria-label={`${c.label} for ${id}`}
                                      onChange={(e) => {
                                        setCell(id, f.properties as Record<string, unknown>, c.key, e.target.value)
                                        setAutoSave((n) => n + 1)
                                      }}
                                      onKeyDown={(e) => onCellKey(e, id, c.key)}
                                      style={{ minWidth: `calc(${cellCh(v.length)}ch + 2rem)` }}
                                      className={cn(cellInput, compact ? 'h-6' : 'h-7', 'pr-1')}
                                    >
                                      {!c.options.some((o) => o === v) && <option value={v}>{v || '—'}</option>}
                                      {c.options.map((o) => (
                                        <option key={o} value={o}>
                                          {o}
                                        </option>
                                      ))}
                                    </select>
                                  ) : editable ? (
                                    <input
                                      value={v}
                                      onChange={(e) => setCell(id, f.properties as Record<string, unknown>, c.key, e.target.value)}
                                      onBlur={() => dirty && setAutoSave((n) => n + 1)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' && dirty) setAutoSave((n) => n + 1)
                                        else onCellKey(e, id, c.key)
                                      }}
                                      onPaste={(e) => onCellPaste(e, id, c.key)}
                                      aria-label={`${c.label} for ${id}`}
                                      // Wide enough for the value (long coordinates, IDs), so nothing is cut off.
                                      style={{ minWidth: `calc(${cellCh(v.length)}ch + 1rem)` }}
                                      className={cn(cellInput, compact ? 'h-6' : 'h-7')}
                                    />
                                  ) : (
                                    <span className={cn('whitespace-nowrap px-1', c.key === 'id' ? 'text-fg' : 'text-fg-soft')}>{v}</span>
                                  )}
                                </td>
                              )
                            })}
                            <td className="border-b border-border/60 px-2 py-0.5 text-right">
                              {failed.has(id) &&
                                (saveAll.isPending ? (
                                  <span className="text-[11px] text-muted">Saving…</span>
                                ) : (
                                  <Button size="sm" variant="outline" onClick={saveNow}>
                                    Retry
                                  </Button>
                                ))}
                            </td>
                          </tr>
                        )
                      })}
                      {padBottom > 0 && (
                        <tr aria-hidden style={{ height: padBottom }}>
                          <td colSpan={cols.length + 2} className="p-0" />
                        </tr>
                      )}
                      {filtered.length === 0 && (
                        <tr>
                          <td colSpan={cols.length + 2} className="px-3 py-8 text-center text-[13px] text-muted">
                            Nothing matches {filter.trim() ? `“${filter.trim()}”` : keepWhere ? `“${keepWhere}”` : onlySelected ? 'the selection' : 'the filters'}.{' '}
                            <button
                              type="button"
                              className="text-accent-soft hover:underline"
                              onClick={() => {
                                setFilter('')
                                setKeepWhere('')
                                setWhereText('')
                                setColFilters({})
                                setOnlySelected(false)
                                if (onlyIds) clearOnly()
                              }}
                            >
                              Show all {rows.length}
                            </button>
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {filtered.length > 1 && (
                      <tfoot className="sticky bottom-0 z-30 bg-elevated text-[11.5px] text-muted">
                        <tr>
                          <td className="sticky left-0 z-20 w-8 min-w-8 max-w-8 border-t border-border bg-elevated" />
                          {cols.map((c) => {
                            const st = c.num && c.key !== 'id' ? footStats.get(c.key) : null
                            return (
                              <td
                                key={c.key}
                                className={cn(
                                  'whitespace-nowrap border-t border-border px-2 py-1',
                                  c.num && 'text-right',
                                  c.key === 'id' && 'sticky left-8 z-20 bg-elevated px-3 font-medium text-fg-soft',
                                  c.source === 'result' && 'bg-[color-mix(in_srgb,var(--color-accent)_5%,var(--color-elevated))]',
                                )}
                                title={st ? `Over ${plural(st.n, 'row')} shown: min ${statText(st.min)}, mean ${statText(st.mean)}, max ${statText(st.max)}` : undefined}
                              >
                                {c.key === 'id' ? 'min · mean · max' : st ? `${statText(st.min)} · ${statText(st.mean)} · ${statText(st.max)}` : ''}
                              </td>
                            )
                          })}
                          <td className="border-t border-border" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </div>
          </TabsContent>
        ))}
      </Tabs>
      {elementMenu.element}
      {headerMenu && <MapContextMenu x={headerMenu.x} y={headerMenu.y} items={headerItems(headerMenu.col)} onClose={() => setHeaderMenu(null)} />}
      <Dialog
        open={pasteOpen}
        onOpenChange={(o) => {
          setPasteOpen(o)
          if (!o) setPasteText('')
        }}
      >
        <DialogContent
          title="Paste from a spreadsheet"
          description="Copy cells in Excel or Google Sheets and paste them here. With a header row and an ID column, rows are matched by ID; otherwise they fill the rows in order."
          className="w-[min(40rem,calc(100vw-2rem))]"
        >
          <textarea
            autoFocus
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={`ID\t${editableAll
              .slice(0, 3)
              .map((c) => c.label)
              .join('\t')}\n${rows[0] ? idOf(rows[0]) : 'P001'}\t…`}
            className="field h-48 w-full resize-y whitespace-pre py-2 font-mono text-[12px]"
            aria-label="Pasted cells"
          />
          <div className="mt-2 min-h-[3rem] text-[12.5px] text-fg-soft">
            {!pastePlan ? (
              <p className="text-muted">
                Without a header row, the first pasted column goes to <b>{pasteStart?.label ?? '—'}</b> (choose another under Set) and rows fill {targetText}, top to bottom.
              </p>
            ) : (
              <ul className="space-y-0.5">
                <li>
                  {pastePlan.mode === 'by-id' ? 'Matched by ID: ' : `In order, from ${targets[0] ? idOf(targets[0]) : 'the first row'}: `}
                  <b className="text-fg">
                    {plural(pastePlan.rowIds.length, 'row')} × {plural(pastePlan.columns.length, 'column')}
                  </b>{' '}
                  ({pastePlan.columns.map((k) => def.get(k)?.label ?? k).join(', ') || 'none'})
                </li>
                {pastePlan.unknownIds.length > 0 && (
                  <li className="text-warning">
                    {plural(pastePlan.unknownIds.length, 'ID')} not on this tab, skipped: {pastePlan.unknownIds.slice(0, 6).join(', ')}
                    {pastePlan.unknownIds.length > 6 ? '…' : ''}
                  </li>
                )}
                {pastePlan.ignored.length > 0 && <li className="text-warning">Columns not editable here, skipped: {pastePlan.ignored.join(', ')}</li>}
                {pastePlan.extraRows > 0 && <li className="text-warning">{plural(pastePlan.extraRows, 'pasted row')} past the last row, skipped</li>}
              </ul>
            )}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPasteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!pastePlan?.edits.length}
              onClick={() => {
                applyEdits(pastePlan!.edits)
                toast({ title: `Pasted into ${plural(pastePlan!.rowIds.length, 'row')}`, description: 'Ctrl+Z undoes it.', tone: 'success', key: 'table-calc' })
                setPasteOpen(false)
                setPasteText('')
              }}
            >
              Apply{pastePlan?.edits.length ? ` ${plural(pastePlan.edits.length, 'value')}` : ''}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
