/**
 * LID controls, laid out like Water quality: a section list on the left
 * (Designs and Pollutant removal; Placements and Coverage) and one section at
 * a time. Designs are [LID_CONTROLS], drawn as a cross-section of their layers;
 * placements are [LID_USAGE].
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, CopyPlus, Cylinder, Filter, LineChart, MapPin, MoreHorizontal, PieChart, Plus, Save, Sprout, Trash2, Undo2, ZoomIn, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { AlertDialog, Button, useToast } from '../components/ui'
import { MapContextMenu, type MenuItem } from '../components/map/MapContextMenu'
import { SectionNav } from '../components/layout/SectionNav'
import { LidSection } from '../components/lid/LidSection'
import { NodeLidSection } from '../components/lid/NodeLidSection'
import { AddNodeLid, LayerTreatmentTable, NodeLayerForm, StorageNodesTable } from '../components/lid/NodeLidParts'
import { RichardsFlow } from '../components/lid/RichardsFlow'
import { deleteRichards, disableRichards, enableRichards, followStack, parseRichards, renameRichards, serializeRichards, type RichardsDesign } from '../lib/lidRichards'
import {
  parseLidNodes,
  parseLidTreatments,
  renameLidRefs,
  serializeLidNodes,
  serializeLidTreatmentsText,
  type LidNode,
  type LidTreatment,
} from '../lib/lidNodes'
import { FormSection, ViewHeader } from '../components/storm/RainParts'
import { EmptyBox, FilterBox, ItemList, SubGrid } from '../components/quality/QualityParts'
import { cn } from '../lib/cn'
import {
  LAYER_LABEL,
  LAYER_PARAMS,
  LID_TYPES,
  designIssues,
  designNote,
  newDesign,
  noteLines,
  parseLidControlsText,
  parseLidUsage,
  sectionBody,
  serializeLidControlsText,
  serializeLidUsage,
  shownParams,
  unitLabel,
  type LidDesign,
  type LidLayer,
  type LidType,
  type LidUse,
} from '../lib/lid'
import { focusOnMap } from '../lib/mapFocus'
import { requestGraph } from '../lib/graphRequest'
import { parseLidReports } from '../lib/lidReport'
import { ManualLink } from '../components/ManualLink'
import { MANUAL } from '../lib/manual'

type Menu = { x: number; y: number; items: MenuItem[] }
const ic = 'h-3.5 w-3.5'
const plural = (n: number, w: string) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`

/* ------------------------------------------------------------- section nav */

type LidView = 'designs' | 'removal' | 'placements' | 'coverage' | 'nodes'
const VIEWS: { id: LidView; label: string; icon: LucideIcon; group: 'designs' | 'placement' }[] = [
  { id: 'designs', label: 'Designs', icon: Sprout, group: 'designs' },
  { id: 'removal', label: 'Pollutant removal', icon: Filter, group: 'designs' },
  { id: 'placements', label: 'Placements', icon: MapPin, group: 'placement' },
    { id: 'coverage', label: 'Coverage', icon: PieChart, group: 'placement' },
  { id: 'nodes', label: 'Storage nodes', icon: Cylinder, group: 'placement' },
]
const lidViewOf = (tab: string | null): LidView => (VIEWS.some((v) => v.id === tab) ? (tab as LidView) : 'designs')

/* -------------------------------------------------------------------- page */

export function LidPage() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const view = lidViewOf(searchParams.get('tab'))
  const setView = (v: LidView) => {
    const next = new URLSearchParams(searchParams)
    if (v === 'designs') next.delete('tab')
    else next.set('tab', v)
    setSearchParams(next, { replace: true })
  }

  // The section's own text, so the comment lines that describe each design survive a save.
  const inp = useQuery({ queryKey: ['inp'], queryFn: api.getInp, retry: false })
  const usage = useQuery({ queryKey: ['section', 'LID_USAGE'], queryFn: () => api.getSection('LID_USAGE'), retry: false })
  const nodesSec = useQuery({ queryKey: ['section', 'LID_NODES'], queryFn: () => api.getSection('LID_NODES'), retry: false })
  const treatSec = useQuery({ queryKey: ['section', 'LID_LAYER_TREATMENT'], queryFn: () => api.getSection('LID_LAYER_TREATMENT'), retry: false })
  const richSec = useQuery({ queryKey: ['section', 'LID_RICHARDS'], queryFn: () => api.getSection('LID_RICHARDS'), retry: false })
  const storageSec = useQuery({ queryKey: ['section', 'STORAGE'], queryFn: () => api.getSection('STORAGE'), retry: false })
  const subsSec = useQuery({ queryKey: ['section', 'SUBCATCHMENTS'], queryFn: () => api.getSection('SUBCATCHMENTS'), retry: false })
  const pollSec = useQuery({ queryKey: ['section', 'POLLUTANTS'], queryFn: () => api.getSection('POLLUTANTS'), retry: false })
  const curveSec = useQuery({ queryKey: ['section', 'CURVES'], queryFn: () => api.getSection('CURVES'), retry: false })
  const lidRuns = useQuery({ queryKey: ['lid-reports', 'current', 'lid-page'], queryFn: () => api.lidReports('current'), retry: false, staleTime: 30_000 })
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject })
  const us = ['CFS', 'GPM', 'MGD'].includes(String(project.data?.flow_units ?? 'CFS').toUpperCase())

  const doc = useMemo(() => parseLidControlsText(inp.data ? (sectionBody(inp.data.text, 'LID_CONTROLS') ?? '') : ''), [inp.data])
  const [designs, setDesigns] = useState<LidDesign[]>([])
  const [uses, setUses] = useState<LidUse[]>([])
  const [dirtyControls, setDirtyControls] = useState(false)
  const [dirtyUsage, setDirtyUsage] = useState(false)
  const [nodeLids, setNodeLids] = useState<LidNode[]>([])
  const [treats, setTreats] = useState<LidTreatment[]>([])
  const [dirtyNodes, setDirtyNodes] = useState(false)
  const [dirtyTreat, setDirtyTreat] = useState(false)
  const [richards, setRichards] = useState<Map<string, RichardsDesign>>(new Map())
  const [dirtyRich, setDirtyRich] = useState(false)
  const [nodeLayer, setNodeLayer] = useState<number | null>(null)
  const [nodeFilter, setNodeFilter] = useState('')
  const dirty = dirtyControls || dirtyUsage || dirtyNodes || dirtyTreat || dirtyRich
  const [sel, setSel] = useState<string | null>(null)
  const [layer, setLayer] = useState<LidLayer | null>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [subFilter, setSubFilter] = useState('')
  const [lidFilter, setLidFilter] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)

  const reset = () => {
    setDesigns(doc.designs)
    setUses(parseLidUsage(usage.data?.rows ?? []))
    setNodeLids(parseLidNodes(nodesSec.data?.rows ?? []))
    setTreats(parseLidTreatments(treatSec.data?.rows ?? []))
    setRichards(parseRichards(richSec.data?.rows ?? []))
    setDirtyRich(false)
    setDirtyControls(false)
    setDirtyUsage(false)
    setDirtyNodes(false)
    setDirtyTreat(false)
    setSel((s) => (s && doc.designs.some((x) => x.name === s) ? s : doc.designs[0]?.name ?? null))
  }
  useEffect(reset, [doc, usage.data, nodesSec.data, treatSec.data, richSec.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const subs = useMemo(
    () =>
      (subsSec.data?.rows ?? [])
        .map((r) => ({ id: r.values[0] ?? '', area: Number(r.values[3]), pctImp: Number(r.values[4]) }))
        .filter((s) => s.id)
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    [subsSec.data],
  )
  const subArea = useMemo(() => new Map(subs.map((s) => [s.id, s.area])), [subs])
  const storage = useMemo(
    () => new Map((storageSec.data?.rows ?? []).filter((r) => r.values[0]).map((r) => [r.values[0]!, Number(r.values[2])] as const)),
    [storageSec.data],
  )
  const pollutants = useMemo(() => (pollSec.data?.rows ?? []).map((r) => r.values[0] ?? '').filter(Boolean), [pollSec.data])
  const curves = useMemo(() => [...new Set((curveSec.data?.rows ?? []).map((r) => r.values[0] ?? '').filter(Boolean))], [curveSec.data])
  const reportKeys = useMemo(() => new Set(parseLidReports((lidRuns.data?.reports ?? []).map((r) => r.text)).map((r) => r.key)), [lidRuns.data])

  const design = designs.find((d) => d.name === sel) ?? null

  const save = useMutation({
    mutationFn: async () => {
      if (dirtyControls) await api.putSection('LID_CONTROLS', { text: serializeLidControlsText({ header: doc.header, designs, tail: doc.tail }) })
      if (dirtyUsage) await api.putSection('LID_USAGE', { rows: serializeLidUsage(uses) })
      if (dirtyNodes) await api.putSection('LID_NODES', { rows: serializeLidNodes(nodeLids) })
      if (dirtyTreat) await api.putSection('LID_LAYER_TREATMENT', { text: serializeLidTreatmentsText(treats) })
      if (dirtyRich) await api.putSection('LID_RICHARDS', { rows: serializeRichards(richards, designs.map((d) => d.name)) })
    },
    onSuccess: () => {
      setDirtyControls(false)
      setDirtyUsage(false)
      setDirtyNodes(false)
      setDirtyTreat(false)
      setDirtyRich(false)
      for (const k of ['section', 'network', 'object', 'inp', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Saved LID controls', description: 'Ctrl+Z undoes it.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t save LID controls', description: e.message, tone: 'danger' }),
  })

  const editDesign = (fn: (d: LidDesign) => LidDesign) => {
    if (!design) return
    const after = fn(design)
    setDesigns((all) => all.map((d) => (d.name === design.name ? after : d)))
    setDirtyControls(true)
    // [LID_RICHARDS] retention rows are numbered by layer: keep them on their layers when the stack changes.
    if (design.type === 'NODE') {
      const next = followStack(richards, design, after)
      if (next !== richards) {
        setRichards(next)
        setDirtyRich(true)
      }
    }
  }
  const editRichards = (next: Map<string, RichardsDesign>) => {
    setRichards(next)
    setDirtyRich(true)
  }
  const editNamed = (name: string, fn: (d: LidDesign) => LidDesign) => {
    setDesigns((all) => all.map((d) => (d.name === name ? fn(d) : d)))
    setDirtyControls(true)
  }
  const editUse = (i: number, patch: Partial<LidUse>) => {
    setUses((all) => all.map((u, j) => (j === i ? { ...u, ...patch } : u)))
    setDirtyUsage(true)
  }
  const removeUse = (i: number) => {
    setUses((all) => all.filter((_, j) => j !== i))
    setDirtyUsage(true)
  }
  const addUse = (sub: string, lid: string) => {
    setUses((all) => [...all, { subcatchment: sub, lid, number: '1', area: us ? '100' : '10', width: '0', initSat: '0', fromImp: '25', toPerv: '0', rptFile: '', drainTo: '', fromPerv: '' }])
    setDirtyUsage(true)
  }

  const freeName = (base: string) => {
    let n = 1
    while (designs.some((d) => d.name === `${base}${n}`)) n++
    return `${base}${n}`
  }
  const addDesign = (type: LidType) => {
    const d = newDesign(freeName(LID_TYPES[type].label.split(/[^A-Za-z]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('')), type, us)
    setDesigns((all) => [...all, d])
    setSel(d.name)
    setLayer(null)
    setDirtyControls(true)
    setView('designs')
  }
  const duplicateDesign = (name: string) => {
    const src = designs.find((d) => d.name === name)
    if (!src) return
    const copy: LidDesign = { ...structuredClone(src), name: freeName(`${src.name}_`) }
    setDesigns((all) => [...all, copy])
    const rd = richards.get(name)
    if (rd) editRichards(new Map(richards).set(copy.name, { ...structuredClone(rd), lid: copy.name }))
    setSel(copy.name)
    setDirtyControls(true)
  }

  const renameDesign = (to: string) => {
    if (!design || !to || to === design.name) return
    if (/\s/.test(to) || designs.some((d) => d.name === to)) {
      toast({ title: `Can’t rename to “${to}”`, description: /\s/.test(to) ? 'Names can’t have spaces.' : 'Another design has that name.', tone: 'danger' })
      if (nameRef.current) nameRef.current.value = design.name
      return
    }
    const from = design.name
    setDesigns((all) => all.map((d) => (d.name === from ? { ...d, name: to } : d)))
    if (uses.some((u) => u.lid === from)) {
      setUses((all) => all.map((u) => (u.lid === from ? { ...u, lid: to } : u)))
      setDirtyUsage(true)
    }
    // Storage-node LIDs name the design too.
    if (richards.has(from)) editRichards(renameRichards(richards, from, to))
    if (nodeLids.some((n) => n.lid === from)) {
      setNodeLids((all) => renameLidRefs(all, from, to))
      setDirtyNodes(true)
    }
    if (treats.some((t) => t.lid === from)) {
      setTreats((all) => renameLidRefs(all, from, to))
      setDirtyTreat(true)
    }
    setSel(to)
    setDirtyControls(true)
  }

  const deleteDesign = (from: string) => {
    setDesigns((all) => all.filter((d) => d.name !== from))
    if (uses.some((u) => u.lid === from)) {
      setUses((all) => all.filter((u) => u.lid !== from))
      setDirtyUsage(true)
    }
    if (nodeLids.some((n) => n.lid === from)) {
      setNodeLids((all) => all.filter((n) => n.lid !== from))
      setDirtyNodes(true)
    }
    if (treats.some((t) => t.lid === from)) {
      setTreats((all) => all.filter((t) => t.lid !== from))
      setDirtyTreat(true)
    }
    if (richards.has(from)) editRichards(deleteRichards(richards, from))
    setSel((s) => (s === from ? designs.find((d) => d.name !== from)?.name ?? null : s))
    setDirtyControls(true)
  }
  const askDelete = (name: string) => (uses.some((u) => u.lid === name) || nodeLids.some((n) => n.lid === name) ? setConfirmDelete(name) : deleteDesign(name))
  const placedCount = (name: string) => uses.filter((u) => u.lid === name).length + nodeLids.filter((n) => n.lid === name).length

  const editNode = (i: number, patch: Partial<LidNode>) => {
    setNodeLids((all) => all.map((n, j) => (j === i ? { ...n, ...patch } : n)))
    setDirtyNodes(true)
  }
  const removeNode = (i: number) => {
    setNodeLids((all) => all.filter((_, j) => j !== i))
    setDirtyNodes(true)
  }
  const addNode = (node: string, lid: string) => {
    setNodeLids((all) => [...all, { node, lid, initSat: '0', bottom: 'CURRENT', comment: '' }])
    setDirtyNodes(true)
  }
  const fixDepth = useMutation({
    mutationFn: ({ node, depth }: { node: string; depth: number }) => api.patchObject('node', node, { max_depth: Math.round(depth * 10000) / 10000 }),
    onSuccess: (_r, v) => {
      for (const k of ['section', 'network', 'object', 'inp', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `Set ${v.node}’s max depth`, description: 'Ctrl+Z undoes it.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t set the max depth', description: e.message, tone: 'danger' }),
  })
  const zoomToNode = (id: string) => {
    focusOnMap({ object_type: 'node', id })
    navigate('/map')
  }
  const nodeMenu = (n: LidNode, i: number): MenuItem[] => [
    { kind: 'header', label: `${n.node} · ${n.lid}` },
    { label: 'Zoom to on the map', icon: <ZoomIn className={ic} />, onSelect: () => zoomToNode(n.node) },
    {
      label: `Open ${n.lid}`,
      icon: <Sprout className={ic} />,
      onSelect: () => {
        setSel(n.lid)
        setView('designs')
      },
    },
    { kind: 'separator' },
    { label: 'Remove the LID from this node', icon: <Trash2 className={ic} />, danger: true, onSelect: () => removeNode(i) },
  ]

  const designMenu = (name: string): MenuItem[] => [
    { kind: 'header', label: name },
    {
      label: designs.find((d) => d.name === name)?.type === 'NODE' ? 'Show storage nodes' : 'Show placements',
      icon: <MapPin className={ic} />,
      onSelect: () => {
        if (designs.find((d) => d.name === name)?.type === 'NODE') {
          setNodeFilter(name)
          setView('nodes')
          return
        }
        setLidFilter(name)
        setSubFilter('')
        setView('placements')
      },
    },
    { label: 'Duplicate', icon: <CopyPlus className={ic} />, onSelect: () => duplicateDesign(name) },
    { kind: 'separator' },
    { label: 'Delete', icon: <Trash2 className={ic} />, danger: true, onSelect: () => askDelete(name) },
  ]
  const zoomTo = (id: string) => {
    focusOnMap({ object_type: 'subcatchment', id })
    navigate('/map')
  }
  const useMenu = (u: LidUse, i: number): MenuItem[] => {
    const key = `${u.subcatchment} · ${u.lid}`
    return [
      { kind: 'header', label: key },
      { label: 'Zoom to on the map', icon: <ZoomIn className={ic} />, onSelect: () => zoomTo(u.subcatchment) },
      {
        label: 'Show in Graphs',
        hint: reportKeys.has(key) ? undefined : 'after a run',
        disabled: !reportKeys.has(key),
        icon: <LineChart className={ic} />,
        onSelect: () => {
          navigate('/map?panel=charts')
          window.setTimeout(() => requestGraph(`lid:${key}`), 300)
        },
      },
      {
        label: `Open ${u.lid}`,
        icon: <Sprout className={ic} />,
        onSelect: () => {
          setSel(u.lid)
          setView('designs')
        },
      },
      {
        label: 'Copy subcatchment ID',
        icon: <Copy className={ic} />,
        onSelect: () => void navigator.clipboard?.writeText(u.subcatchment).then(() => toast({ title: `Copied ${u.subcatchment}`, tone: 'success' })),
      },
      { kind: 'separator' },
      { label: 'Remove this placement', icon: <Trash2 className={ic} />, danger: true, onSelect: () => removeUse(i) },
    ]
  }
  const openMenu = (e: ReactMouseEvent, items: MenuItem[]) => {
    e.preventDefault()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu({ x: e.type === 'contextmenu' ? e.clientX : r.right - 8, y: e.type === 'contextmenu' ? e.clientY : r.bottom + 4, items })
  }

  // What the LIDs in each subcatchment add up to: SWMM rejects more than 100 % of its area or runoff.
  const perSubUnit = us ? 43560 : 10000 // subcatchment area is in ac or ha
  const coverage = useMemo(() => {
    const m = new Map<string, { n: number; lidArea: number; imp: number; perv: number; lids: string[] }>()
    for (const u of uses) {
      const c = m.get(u.subcatchment) ?? { n: 0, lidArea: 0, imp: 0, perv: 0, lids: [] }
      c.n++
      c.lidArea += Number(u.number) * Number(u.area) || 0
      c.imp += Number(u.fromImp) || 0
      c.perv += Number(u.fromPerv) || 0
      c.lids.push(u.lid)
      m.set(u.subcatchment, c)
    }
    return [...m.entries()]
      .map(([id, c]) => {
        const sa = subArea.get(id)
        const pct = sa && sa > 0 ? (c.lidArea / (sa * perSubUnit)) * 100 : null
        return { id, ...c, pct, missing: sa == null, bad: (pct != null && pct > 100) || c.imp > 100 || c.perv > 100 }
      })
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
  }, [uses, subArea, perSubUnit])
  const coverBySub = useMemo(() => new Map(coverage.map((c) => [c.id, c.pct])), [coverage])
  const badCoverage = coverage.filter((c) => c.bad)
  const withRemoval = designs.filter((d) => (d.layers.REMOVALS?.length ?? 0) > 0).length
  const subDesigns = designs.filter((d) => d.type !== 'NODE')
  const nodeDesigns = designs.filter((d) => d.type === 'NODE')

  const loading = inp.isLoading || usage.isLoading

  /* ------------------------------------------------------------ frame */
  const actions = (
    <>
      <ManualLink href={MANUAL.lid}>In the manual</ManualLink>
      {dirty && (
        <Button variant="ghost" size="sm" onClick={reset}>
          <Undo2 className={ic} /> Discard
        </Button>
      )}
      <Button variant="primary" size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
        <Save className={ic} /> {save.isPending ? 'Saving…' : 'Save'}
      </Button>
    </>
  )
  const header = (title: string, line: ReactNode) => (
    <ViewHeader title={title} actions={actions}>
      {line}
    </ViewHeader>
  )
  const noDesigns = (
    <EmptyBox title="This model has no LID controls yet. Pick a type to start a design, then place it in subcatchments.">
      <div className="grid max-w-2xl gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {(Object.keys(LID_TYPES) as LidType[]).map((t) => (
          <button key={t} type="button" onClick={() => addDesign(t)} title={LID_TYPES[t].blurb} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-left hover:border-border-strong hover:bg-fg/[0.03]">
            <TypeMark type={t} />
            <span className="text-[12px] text-fg-soft">{LID_TYPES[t].label}</span>
          </button>
        ))}
      </div>
    </EmptyBox>
  )

  const filteredUses = uses
    .map((u, i) => ({ u, i }))
    .filter(({ u }) => (!lidFilter || u.lid === lidFilter) && (!subFilter || u.subcatchment.toLowerCase().includes(subFilter.toLowerCase())))

  const views: Record<LidView, ReactNode> = {
    designs: (
      <>
        {header('Designs', 'Each green infrastructure design and its layers. Place a design in subcatchments under Placements.')}
        {designs.length === 0 ? (
          noDesigns
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(14rem,17rem)_minmax(0,1fr)]">
            <ItemList
              label="Designs"
              items={designs.map((d) => {
                if (d.type === 'NODE') {
                  const m = nodeLids.filter((x) => x.lid === d.name).length
                  return { name: d.name, sub: `${LID_TYPES[d.type].label} · ${m ? `on ${plural(m, 'storage node')}` : 'not placed'}` }
                }
                const n = uses.filter((u) => u.lid === d.name).length
                return { name: d.name, sub: `${LID_TYPES[d.type].label} · ${n ? `in ${plural(n, 'subcatchment')}` : 'not placed'}` }
              })}
              selected={design?.name}
              onSelect={(n) => {
                setSel(n)
                setLayer(null)
                setNodeLayer(null)
              }}
              onMenu={(e, n) => openMenu(e, designMenu(n))}
              footer={<NewDesignMenu onPick={addDesign} />}
            />
            {design && (
              <div className="min-w-0 rounded-[var(--radius-panel)] border border-border bg-elevated">
                <FormSection title="Design">
                  <div className="flex items-start gap-3">
                    <TypeMark type={design.type} large />
                    <div className="min-w-0 flex-1">
                      <input
                        ref={nameRef}
                        key={design.name}
                        defaultValue={design.name}
                        aria-label="Design name"
                        title="Rename"
                        onBlur={(e) => renameDesign(e.target.value.trim())}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                          if (e.key === 'Escape') {
                            ;(e.target as HTMLInputElement).value = design.name
                            ;(e.target as HTMLInputElement).blur()
                          }
                        }}
                        className="-ml-1 w-full rounded-md border border-transparent bg-transparent px-1 text-[15px] font-semibold text-fg hover:border-border focus:border-accent focus:outline-none"
                      />
                      <div className="flex items-baseline gap-1.5 text-[12px] text-muted">
                        <span className="shrink-0" title={LID_TYPES[design.type].blurb}>
                          {LID_TYPES[design.type].label} ·
                        </span>
                        <input
                          key={`${design.name}-note`}
                          defaultValue={designNote(design)}
                          placeholder="Add a description"
                          aria-label="Description"
                          onBlur={(e) => {
                            const v = e.target.value.trim()
                            if (v !== designNote(design)) editDesign((d) => ({ ...d, notes: noteLines(v) }))
                          }}
                          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                          className="-ml-1 min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 text-[12px] text-muted placeholder:text-muted/60 hover:border-border focus:border-accent focus:text-fg focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                </FormSection>
                <FormSection title="Layers">
                  {design.type === 'NODE' ? (
                    <div className="grid gap-5 xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
                      <NodeLidSection design={design} us={us} active={nodeLayer ?? 0} onPick={setNodeLayer} />
                      <div>
                        <NodeLayerForm design={design} us={us} active={nodeLayer ?? 0} onPick={setNodeLayer} onChange={editDesign} />
                        <p className="m-0 mt-4 text-[11.5px] text-muted">
                          Layers are numbered from the top. A storage node carrying this design must be as deep as its layers add up to. Connect pipes, orifices and weirs to it at
                          any layer and anchor them in the node’s Inspector (LID tab). Runs with OpenSWMM 6 only.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-5 xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
                      <LidSection design={design} us={us} active={layer ?? presentLayers(design)[0] ?? null} onPick={setLayer} />
                      <LayerForm design={design} us={us} curves={curves} active={layer ?? presentLayers(design)[0] ?? null} onPick={setLayer} onChange={editDesign} />
                    </div>
                  )}
                </FormSection>
                {design.type === 'NODE' && (
                  <FormSection title="Flow model">
                    <RichardsFlow
                      design={design}
                      us={us}
                      rd={richards.get(design.name)}
                      onToggle={(on) => editRichards(on ? enableRichards(richards, design) : disableRichards(richards, design.name))}
                      onChange={(rd) => editRichards(new Map(richards).set(design.name, rd))}
                    />
                  </FormSection>
                )}
                {design.type === 'NODE' && (
                  <FormSection title="Treatment by layer">
                    <LayerTreatmentTable
                      design={design}
                      rows={treats}
                      pollutants={pollutants}
                      onChange={(next) => {
                        setTreats(next)
                        setDirtyTreat(true)
                      }}
                    />
                  </FormSection>
                )}
                <FormSection title="Used in">
                  {design.type === 'NODE' ? (() => {
                    const n = nodeLids.filter((x) => x.lid === design.name).length
                    return (
                      <button
                        type="button"
                        className="text-[12.5px] text-accent-soft hover:underline"
                        onClick={() => {
                          setNodeFilter(design.name)
                          setView('nodes')
                        }}
                      >
                        {n ? `${plural(n, 'storage node')} →` : 'Not on a storage node yet. Add it →'}
                      </button>
                    )
                  })() : (() => {
                    const n = uses.filter((u) => u.lid === design.name).length
                    return (
                      <button
                        type="button"
                        className="text-[12.5px] text-accent-soft hover:underline"
                        onClick={() => {
                          setLidFilter(design.name)
                          setSubFilter('')
                          setView('placements')
                        }}
                      >
                        {n ? `${plural(n, 'subcatchment')} →` : 'Not placed yet. Place it →'}
                      </button>
                    )
                  })()}
                </FormSection>
              </div>
            )}
          </div>
        )}
      </>
    ),

    removal: (
      <>
        {header('Pollutant removal', 'Share of each pollutant taken out of the water leaving a design through its underdrain.')}
        {pollutants.length === 0 ? (
          <EmptyBox title="This model has no pollutants, so there is nothing for LIDs to remove. Add pollutants under Water quality.">
            <Button size="sm" variant="primary" onClick={() => navigate('/quality')}>
              Go to Water quality
            </Button>
          </EmptyBox>
        ) : designs.length === 0 ? (
          noDesigns
        ) : (
          <>
            <RemovalGrid designs={subDesigns} pollutants={pollutants} onChange={editNamed} onRowMenu={(e, n) => openMenu(e, designMenu(n))} />
            {nodeDesigns.length > 0 && <p className="m-0 mt-3 text-[12px] text-muted">Storage-node designs treat pollutants layer by layer: open one under Designs.</p>}
          </>
        )}
      </>
    ),

    placements: (
      <>
        {header('Placements', 'Which subcatchments hold each design, how many units and how much of their runoff the units take.')}
        {designs.length === 0 ? (
          noDesigns
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <FilterBox value={subFilter} onChange={setSubFilter} placeholder="Find subcatchment" />
              <select className="field h-8 w-48 text-[12.5px]" value={lidFilter} onChange={(e) => setLidFilter(e.target.value)} aria-label="Design">
                <option value="">All designs</option>
                {subDesigns.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
              <span className="text-[12px] text-muted">{filteredUses.length === uses.length ? plural(uses.length, 'placement') : `${filteredUses.length} of ${plural(uses.length, 'placement')}`}</span>
            </div>
            {filteredUses.length > 0 ? (
              <UsageTable
                rows={filteredUses}
                showLid={!lidFilter}
                subArea={subArea}
                coverBySub={coverBySub}
                perSubUnit={perSubUnit}
                us={us}
                onChange={editUse}
                onMenu={(e, u, i) => openMenu(e, useMenu(u, i))}
                onShow={zoomTo}
              />
            ) : (
              <p className="m-0 text-[12.5px] text-muted">{uses.length ? 'No placements match.' : 'No design is placed in a subcatchment yet.'}</p>
            )}
            {subs.length > 0 && <AddUse subs={subs} designs={subDesigns.map((d) => d.name)} lid={lidFilter} taken={uses} onAdd={addUse} />}
          </>
        )}
      </>
    ),

    coverage: (
      <>
        {header('Coverage', 'Each subcatchment with LIDs, all designs together. SWMM allows 100 % at most in each column.')}
        {coverage.length === 0 ? (
          <EmptyBox title="No subcatchment has an LID yet. Place designs under Placements." />
        ) : (
          <>
            {badCoverage.length > 0 && (
              <p className="m-0 mb-3 text-[12px] text-danger">
                {plural(badCoverage.length, 'subcatchment')} over 100 %: SWMM stops with an error until they’re fixed.
              </p>
            )}
            <CoverageTable
              rows={coverage}
              onShow={zoomTo}
              onPick={(id) => {
                setSubFilter(id)
                setLidFilter('')
                setView('placements')
              }}
            />
          </>
        )}
      </>
    ),

    nodes: (
      <>
        {header('Storage nodes', 'Storage nodes that carry a layered LID (OpenSWMM 6). Pipes, orifices and weirs connect to them at any layer.')}
        {nodeDesigns.length === 0 ? (
          <EmptyBox title="No storage-node LID designs yet. A storage-node LID is a layered cell (ponding, media, stone) on a storage node, with ordinary links at any layer.">
            <Button size="sm" variant="primary" onClick={() => addDesign('NODE')}>
              <Plus className={ic} /> New storage-node design
            </Button>
          </EmptyBox>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select className="field h-8 w-48 text-[12.5px]" value={nodeFilter} onChange={(e) => setNodeFilter(e.target.value)} aria-label="Design">
                <option value="">All designs</option>
                {nodeDesigns.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
              <span className="text-[12px] text-muted">{plural(nodeLids.length, 'storage node')}</span>
            </div>
            {nodeLids.length > 0 ? (
              <StorageNodesTable
                rows={nodeLids.map((n, i) => ({ n, i })).filter(({ n }) => !nodeFilter || n.lid === nodeFilter)}
                designs={designs}
                storage={storage}
                us={us}
                onChange={editNode}
                onMenu={(e, n, i) => openMenu(e, nodeMenu(n, i))}
                onShow={zoomToNode}
                onFixDepth={(node, depth) => fixDepth.mutate({ node, depth })}
              />
            ) : (
              <p className="m-0 text-[12.5px] text-muted">{storage.size ? 'No storage node carries an LID yet.' : 'This model has no storage nodes. Add one on the map first.'}</p>
            )}
            <AddNodeLid storage={[...storage.keys()]} designs={nodeDesigns.map((d) => d.name)} lid={nodeFilter} taken={new Set(nodeLids.map((n) => n.node))} onAdd={addNode} />
            {nodeLids.length > 0 && <p className="m-0 mt-3 text-[11.5px] text-muted">A storage node’s Inspector (LID tab) anchors its links to a layer.</p>}
          </>
        )}
      </>
    ),
  }

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <SectionNav
        label="LID controls"
        tone="text-ic-land"
        value={view}
        onChange={(id) => setView(id as LidView)}
        items={VIEWS.map((v) => ({
          ...v,
          group: v.group === 'designs' ? 'Designs' : 'Placement',
          count: loading ? null : { designs: designs.length, removal: withRemoval, placements: uses.length, coverage: coverage.length, nodes: nodeLids.length }[v.id],
        }))}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-6xl px-5 pb-10 pt-5 sm:px-6">{loading ? <p className="text-[13px] text-muted">Loading…</p> : views[view]}</div>
      </div>
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      <AlertDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={`Delete “${confirmDelete}”?`}
        description={`It is also removed from the ${confirmDelete ? placedCount(confirmDelete) : 0} ${designs.find((d) => d.name === confirmDelete)?.type === 'NODE' ? 'storage nodes' : 'subcatchments'} it is placed in. Nothing changes in the model until you save.`}
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (confirmDelete) deleteDesign(confirmDelete)
          setConfirmDelete(null)
        }}
      />
    </div>
  )
}

function presentLayers(d: LidDesign): LidLayer[] {
  const order: LidLayer[] = ['SURFACE', 'PAVEMENT', 'SOIL', 'STORAGE', 'DRAINMAT', 'DRAIN']
  return order.filter((l) => d.layers[l])
}

function TypeMark({ type, large }: { type: LidType; large?: boolean }) {
  const t = LID_TYPES[type]
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-md font-semibold text-white', large ? 'h-9 w-9 text-[12px]' : 'h-7 w-7 text-[10px]')}
      style={{ background: t.color }}
      aria-hidden
    >
      {type === 'NODE' ? 'SN' : type}
    </span>
  )
}

function NewDesignMenu({ onPick }: { onPick: (t: LidType) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [open])
  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setOpen((v) => !v)}>
        <Plus className="h-3.5 w-3.5" /> New design
      </Button>
      {open && (
        <div role="menu" className="absolute left-0 right-0 top-9 z-20 rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-panel)]">
          {(Object.keys(LID_TYPES) as LidType[]).map((t) => (
            <button
              key={t}
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false)
                onPick(t)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-fg-soft hover:bg-fg/[0.06]"
            >
              <TypeMark type={t} />
              {LID_TYPES[t].label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------- layer form */

function LayerForm({
  design,
  us,
  curves,
  active,
  onPick,
  onChange,
}: {
  design: LidDesign
  us: boolean
  curves: string[]
  active: LidLayer | null
  onPick: (l: LidLayer) => void
  onChange: (fn: (d: LidDesign) => LidDesign) => void
}) {
  const layers = presentLayers(design)
  const t = LID_TYPES[design.type]
  const optional = (t.optional ?? []).filter((l) => !design.layers[l])
  const issues = designIssues(design)
  if (!active || active === 'REMOVALS' || !design.layers[active]) return null

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1" role="tablist">
        {layers.map((l) => (
          <button
            key={l}
            role="tab"
            type="button"
            aria-selected={l === active}
            onClick={() => onPick(l)}
            className={cn('rounded-md px-2.5 py-1 text-[12px]', l === active ? 'bg-accent/15 font-medium text-fg' : 'text-muted hover:bg-fg/[0.05] hover:text-fg')}
          >
            {LAYER_LABEL[l]}
            {Object.keys(issues[l] ?? {}).length > 0 && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-danger align-middle" aria-label="has a problem" />}
          </button>
        ))}
        {optional.map((l) => (
          <button
            key={l}
            type="button"
            title={`Add a ${LAYER_LABEL[l].toLowerCase()} layer`}
            onClick={() => {
              onChange((d) => ({ ...d, layers: { ...d.layers, [l]: LAYER_PARAMS[l as Exclude<LidLayer, 'REMOVALS'>].map((p) => p.def) } }))
              onPick(l)
            }}
            className="rounded-md border border-dashed border-border px-2.5 py-1 text-[12px] text-muted hover:text-fg"
          >
            + {LAYER_LABEL[l]}
          </button>
        ))}
      </div>
      <ParamForm design={design} layer={active} us={us} curves={curves} issues={issues[active] ?? {}} onChange={onChange} />
      {(t.optional ?? []).includes(active) && (
        <button
          type="button"
          onClick={() => {
            onChange((d) => {
              const next = { ...d.layers }
              delete next[active]
              return { ...d, layers: next }
            })
            onPick(layers[0] ?? 'SURFACE')
          }}
          className="mt-3 text-[12px] text-muted underline-offset-2 hover:text-danger hover:underline"
        >
          Remove the {LAYER_LABEL[active].toLowerCase()} layer
        </button>
      )}
    </div>
  )
}

function ParamForm({
  design,
  layer,
  us,
  curves,
  issues,
  onChange,
}: {
  design: LidDesign
  layer: Exclude<LidLayer, 'REMOVALS'>
  us: boolean
  curves: string[]
  issues: Record<number, string>
  onChange: (fn: (d: LidDesign) => LidDesign) => void
}) {
  const vals = design.layers[layer] ?? []
  const set = (i: number, v: string) =>
    onChange((d) => {
      const cur = [...(d.layers[layer] ?? [])]
      // Fill any gap before i with SWMM's defaults so the columns stay in place.
      while (cur.length < i) cur.push(LAYER_PARAMS[layer][cur.length]?.def || '0')
      cur[i] = v
      return { ...d, layers: { ...d.layers, [layer]: cur } }
    })
  const listId = `lid-curves-${design.name}`
  return (
    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      {shownParams(design.type, layer).map((p) => {
        const u = unitLabel(p.unit, us)
        const issue = issues[p.index]
        return (
          <label key={p.index} className="block">
            <span className="mb-1 flex items-baseline justify-between gap-2 text-[12px] text-fg-soft">
              {p.label}
              {u && <span className="text-[11px] text-muted">{u}</span>}
            </span>
            {p.unit === 'yesno' ? (
              <select className="field h-8 text-[12px]" value={(vals[p.index] || p.def).toUpperCase()} onChange={(e) => set(p.index, e.target.value)}>
                <option value="YES">Yes</option>
                <option value="NO">No</option>
              </select>
            ) : (
              <input
                className={cn('field h-8 text-[12px] tabular-nums', issue && 'border-danger')}
                inputMode={p.unit === 'curve' ? 'text' : 'decimal'}
                list={p.unit === 'curve' ? listId : undefined}
                value={vals[p.index] ?? ''}
                placeholder={p.unit === 'curve' ? 'none' : p.def || '0'}
                aria-invalid={issue ? true : undefined}
                onChange={(e) => set(p.index, e.target.value.trim())}
              />
            )}
            {issue ? <span className="mt-0.5 block text-[11px] text-danger">{issue}</span> : p.help && <span className="mt-0.5 block text-[11px] text-muted">{p.help}</span>}
          </label>
        )
      })}
      {layer === 'DRAIN' && (
        <datalist id={listId}>
          {curves.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      )}
    </div>
  )
}

/* -------------------------------------------------------- pollutant removal */

const pairs = (v: string[]) => v.reduce<[string, string][]>((a, x, i) => (i % 2 ? (a[a.length - 1]![1] = x, a) : [...a, [x, '']]), [])

/** Designs down, pollutants across, % removed in each cell (paste from a spreadsheet works). */
function RemovalGrid({
  designs,
  pollutants,
  onChange,
  onRowMenu,
}: {
  designs: LidDesign[]
  pollutants: string[]
  onChange: (name: string, fn: (d: LidDesign) => LidDesign) => void
  onRowMenu: (e: ReactMouseEvent, name: string) => void
}) {
  const byName = new Map(designs.map((d) => [d.name, new Map(pairs(d.layers.REMOVALS ?? []))]))
  // Pollutants a design lists that the model doesn't have stay visible, so they can be cleared.
  const extra = [...new Set(designs.flatMap((d) => pairs(d.layers.REMOVALS ?? []).map(([p]) => p)))].filter((p) => !pollutants.includes(p))
  const cols = [...pollutants, ...extra]
  const set = (cells: { row: string; col: string; value: string }[]) => {
    const rows = new Set(cells.map((c) => c.row))
    for (const row of rows)
      onChange(row, (d) => {
        const m = new Map(pairs(d.layers.REMOVALS ?? []))
        for (const c of cells.filter((x) => x.row === row)) {
          const v = c.value.trim()
          if (v === '' || v === '0') m.delete(c.col)
          else m.set(c.col, v)
        }
        return { ...d, layers: { ...d.layers, REMOVALS: [...m].flat() } }
      })
  }
  const bad = designs.filter((d) => pairs(d.layers.REMOVALS ?? []).some(([, v]) => !(Number(v) >= 0 && Number(v) <= 100)))
  return (
    <>
      {bad.length > 0 && <p className="m-0 mb-3 text-[12px] text-danger">Removal is a percentage, 0 to 100: check {bad.map((d) => d.name).join(', ')}.</p>}
      <SubGrid
        rows={designs.map((d) => d.name)}
        cols={cols}
        colLabel={(c) => `${c} %${extra.includes(c) ? ' (not in model)' : ''}`}
        get={(r, c) => byName.get(r)?.get(c) ?? ''}
        set={set}
        onColMenu={(e) => e.preventDefault()}
        onRowMenu={onRowMenu}
      />
    </>
  )
}

/* ------------------------------------------------------------------- usage */

function UsageTable({
  rows,
  showLid,
  subArea,
  coverBySub,
  perSubUnit,
  us,
  onChange,
  onMenu,
  onShow,
}: {
  rows: { u: LidUse; i: number }[]
  showLid: boolean
  subArea: Map<string, number>
  coverBySub: Map<string, number | null>
  perSubUnit: number
  us: boolean
  onChange: (i: number, patch: Partial<LidUse>) => void
  onMenu: (e: ReactMouseEvent, u: LidUse, i: number) => void
  onShow: (id: string) => void
}) {
  const a = us ? 'ft²' : 'm²'
  const len = us ? 'ft' : 'm'
  const cell = 'h-7 w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 text-right text-[12px] tabular-nums text-fg placeholder:text-muted/60 hover:border-border focus:border-accent focus:bg-surface focus:outline-none'
  const th = 'whitespace-nowrap px-2 py-2 text-right font-medium'
  const fmt = (v: number) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} %`
  return (
    <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr className="border-b border-border text-left text-[11.5px] text-muted">
            <th className="px-3 py-2 font-medium">Subcatchment</th>
            {showLid && <th className="px-2 py-2 font-medium">Design</th>}
            <th className={th} title="Number of identical units">Units</th>
            <th className={th} title="Area of each unit">Area each ({a})</th>
            <th className={th} title="Share of the subcatchment the units cover">Covers</th>
            <th className={th} title="Width of each unit’s outflow face, for overland flow off its surface (swales: top width). 0 skips surface outflow routing.">Width ({len})</th>
            <th className={th} title="% of the impervious area whose runoff the units treat">From imperv. %</th>
            <th className={th} title="% of the pervious area whose runoff the units treat">From perv. %</th>
            <th className={th} title="How full the soil and storage layers are when the run starts">Initially full %</th>
            <th className="whitespace-nowrap px-2 py-2 text-center font-medium" title="Send the units’ surface and drain outflow onto the subcatchment’s pervious area instead of its outlet">To pervious</th>
            <th className="px-2 py-2 font-medium" title="Node or subcatchment the underdrain flow goes to (blank = the subcatchment’s outlet)">Drain to</th>
            <th className="w-9" />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ u, i }) => {
            const total = Number(u.number) * Number(u.area)
            const sa = subArea.get(u.subcatchment)
            const pct = sa && sa > 0 ? (total / (sa * perSubUnit)) * 100 : null
            const all = coverBySub.get(u.subcatchment)
            const over = all != null && all > 100
            return (
              <tr key={i} className="group border-b border-border/60 last:border-0" onContextMenu={(e) => onMenu(e, u, i)}>
                <td className="px-3 py-0.5">
                  <button type="button" onClick={() => onShow(u.subcatchment)} className="font-medium text-fg hover:text-accent hover:underline" title="Show on the map">
                    {u.subcatchment}
                  </button>
                  {sa == null && <span className="ml-1.5 text-[11px] text-danger">not in model</span>}
                </td>
                {showLid && <td className="whitespace-nowrap px-2 py-0.5 text-fg-soft">{u.lid}</td>}
                <td className="px-1 py-0.5"><input className={cn(cell, 'w-12')} aria-label="Units" value={u.number} onChange={(e) => onChange(i, { number: e.target.value.trim() })} /></td>
                <td className="px-1 py-0.5"><input className={cn(cell, 'w-20')} aria-label="Area each" value={u.area} onChange={(e) => onChange(i, { area: e.target.value.trim() })} /></td>
                <td
                  className={cn('whitespace-nowrap px-2 py-0.5 text-right tabular-nums', over ? 'font-medium text-danger' : 'text-fg-soft')}
                  title={over ? `All LIDs in ${u.subcatchment} add up to ${fmt(all!)} of it; SWMM stops at 100 %` : undefined}
                >
                  {pct == null ? '—' : fmt(pct)}
                </td>
                <td className="px-1 py-0.5"><input className={cn(cell, 'w-16')} aria-label="Width" value={u.width} onChange={(e) => onChange(i, { width: e.target.value.trim() })} /></td>
                <td className="px-1 py-0.5"><input className={cn(cell, 'w-16')} aria-label="From impervious %" value={u.fromImp} onChange={(e) => onChange(i, { fromImp: e.target.value.trim() })} /></td>
                <td className="px-1 py-0.5"><input className={cn(cell, 'w-16')} aria-label="From pervious %" value={u.fromPerv} placeholder="0" onChange={(e) => onChange(i, { fromPerv: e.target.value.trim() })} /></td>
                <td className="px-1 py-0.5"><input className={cn(cell, 'w-16')} aria-label="Initially full %" value={u.initSat} onChange={(e) => onChange(i, { initSat: e.target.value.trim() })} /></td>
                <td className="px-2 py-0.5 text-center">
                  <input type="checkbox" className="accent-[var(--color-accent)]" aria-label="Outflow to pervious area" checked={u.toPerv === '1'} onChange={(e) => onChange(i, { toPerv: e.target.checked ? '1' : '0' })} />
                </td>
                <td className="px-1 py-0.5"><input className={cn(cell, 'w-24 text-left')} aria-label="Drain to" value={u.drainTo === '*' ? '' : u.drainTo} placeholder="outlet" onChange={(e) => onChange(i, { drainTo: e.target.value.trim() })} /></td>
                <td className="px-1 py-0.5 text-right">
                  <button type="button" onClick={(e) => onMenu(e, u, i)} className="grid h-6 w-6 place-items-center rounded text-muted opacity-0 hover:bg-fg/[0.08] hover:text-fg focus-visible:opacity-100 group-hover:opacity-100" aria-label={`More for ${u.subcatchment}`}>
                    <MoreHorizontal className={ic} />
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function AddUse({ subs, designs, lid, taken, onAdd }: { subs: { id: string }[]; designs: string[]; lid: string; taken: LidUse[]; onAdd: (sub: string, lid: string) => void }) {
  const [sub, setSub] = useState('')
  const [pick, setPick] = useState(lid || designs[0] || '')
  useEffect(() => setPick((p) => lid || (designs.includes(p) ? p : designs[0] || '')), [lid, designs])
  const free = subs.filter((s) => !taken.some((u) => u.subcatchment === s.id && u.lid === pick))
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <select className="field h-8 w-44 text-[12.5px]" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Design to place">
        {designs.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>
      <span className="text-[12px] text-muted">in</span>
      <select className="field h-8 w-48 text-[12.5px]" value={sub} onChange={(e) => setSub(e.target.value)} aria-label="Subcatchment to add">
        <option value="">Choose a subcatchment…</option>
        {free.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id}
          </option>
        ))}
      </select>
      <Button
        variant="outline"
        size="sm"
        disabled={!sub || !pick}
        onClick={() => {
          onAdd(sub, pick)
          setSub('')
        }}
      >
        <Plus className={ic} /> Place
      </Button>
    </div>
  )
}

/* ---------------------------------------------------------------- coverage */

function CoverageTable({
  rows,
  onShow,
  onPick,
}: {
  rows: { id: string; n: number; pct: number | null; imp: number; perv: number; lids: string[]; missing: boolean; bad: boolean }[]
  onShow: (id: string) => void
  onPick: (id: string) => void
}) {
  const pctCell = (v: number | null, over: boolean) => (
    <td className={cn('px-3 py-1.5 text-right tabular-nums', over ? 'font-medium text-danger' : 'text-fg-soft')}>{v == null ? '—' : `${v < 1 && v > 0 ? v.toFixed(2) : v.toFixed(1)} %`}</td>
  )
  return (
    <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr className="border-b border-border text-left text-[11.5px] text-muted">
            <th className="px-3 py-2 font-medium">Subcatchment</th>
            <th className="px-3 py-2 font-medium">Designs</th>
            <th className="px-3 py-2 text-right font-medium" title="Share of the subcatchment the LIDs cover, all designs together (100 % at most)">Area covered</th>
            <th className="px-3 py-2 text-right font-medium" title="Impervious runoff sent to LIDs, all designs together (100 % at most)">Impervious runoff treated</th>
            <th className="px-3 py-2 text-right font-medium" title="Pervious runoff sent to LIDs, all designs together (100 % at most)">Pervious runoff treated</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="cursor-pointer border-b border-border/60 last:border-0 hover:bg-fg/[0.03]" onClick={() => onPick(r.id)} title="Show its placements">
              <td className="px-3 py-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onShow(r.id)
                  }}
                  className="font-medium text-fg hover:text-accent hover:underline"
                  title="Show on the map"
                >
                  {r.id}
                </button>
                {r.missing && <span className="ml-1.5 text-[11px] text-danger">not in model</span>}
              </td>
              <td className="px-3 py-1.5 text-fg-soft">{r.lids.join(', ')}</td>
              {pctCell(r.pct, r.pct != null && r.pct > 100)}
              {pctCell(r.imp, r.imp > 100)}
              {pctCell(r.perv, r.perv > 100)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
