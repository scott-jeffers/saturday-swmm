/**
 * LID controls: each design as a cross-section of its layers with labelled
 * parameters, and where it is placed ([LID_USAGE]).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, CopyPlus, LineChart, MoreHorizontal, Pencil, Plus, Save, Trash2, Undo2, ZoomIn } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { AlertDialog, Button, PageHeader, useToast } from '../components/ui'
import { MapContextMenu, type MenuItem } from '../components/map/MapContextMenu'
import { cn } from '../lib/cn'
import {
  LAYER_LABEL,
  LAYER_PARAMS,
  LID_TYPES,
  designIssues,
  designNote,
  layerThickness,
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

export function LidPage() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  // The section's own text, so the comment lines that describe each design survive a save.
  const inp = useQuery({ queryKey: ['inp'], queryFn: api.getInp, retry: false })
  const usage = useQuery({ queryKey: ['section', 'LID_USAGE'], queryFn: () => api.getSection('LID_USAGE'), retry: false })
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
  const dirty = dirtyControls || dirtyUsage
  const [sel, setSel] = useState<string | null>(null)
  const [layer, setLayer] = useState<LidLayer | null>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const reset = () => {
    setDesigns(doc.designs)
    setUses(parseLidUsage(usage.data?.rows ?? []))
    setDirtyControls(false)
    setDirtyUsage(false)
    setSel((s) => (s && doc.designs.some((x) => x.name === s) ? s : doc.designs[0]?.name ?? null))
  }
  useEffect(reset, [doc, usage.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const subs = useMemo(
    () =>
      (subsSec.data?.rows ?? [])
        .map((r) => ({ id: r.values[0] ?? '', area: Number(r.values[3]) }))
        .filter((s) => s.id)
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    [subsSec.data],
  )
  const subArea = useMemo(() => new Map(subs.map((s) => [s.id, s.area])), [subs])
  const pollutants = useMemo(() => (pollSec.data?.rows ?? []).map((r) => r.values[0] ?? '').filter(Boolean), [pollSec.data])
  const curves = useMemo(() => [...new Set((curveSec.data?.rows ?? []).map((r) => r.values[0] ?? '').filter(Boolean))], [curveSec.data])
  const reportKeys = useMemo(() => new Set(parseLidReports((lidRuns.data?.reports ?? []).map((r) => r.text)).map((r) => r.key)), [lidRuns.data])

  const design = designs.find((d) => d.name === sel) ?? null
  const designUses = uses.map((u, i) => ({ u, i })).filter(({ u }) => u.lid === sel)

  const save = useMutation({
    mutationFn: async () => {
      if (dirtyControls) await api.putSection('LID_CONTROLS', { text: serializeLidControlsText({ header: doc.header, designs, tail: doc.tail }) })
      if (dirtyUsage) await api.putSection('LID_USAGE', { rows: serializeLidUsage(uses) })
    },
    onSuccess: () => {
      setDirtyControls(false)
      setDirtyUsage(false)
      for (const k of ['section', 'network', 'object', 'inp', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Saved LID controls', description: 'Ctrl+Z undoes it.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t save LID controls', description: e.message, tone: 'danger' }),
  })

  const editDesign = (fn: (d: LidDesign) => LidDesign) => {
    if (!design) return
    setDesigns((all) => all.map((d) => (d.name === design.name ? fn(d) : d)))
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

  const freeName = (base: string) => {
    let n = 1
    while (designs.some((d) => d.name === `${base}${n}`)) n++
    return `${base}${n}`
  }
  const addDesign = (type: LidType) => {
    const d = newDesign(freeName(LID_TYPES[type].label.replace(/[^A-Za-z]/g, '')), type, us)
    setDesigns((all) => [...all, d])
    setSel(d.name)
    setLayer(null)
    setDirtyControls(true)
  }
  const duplicateDesign = (name: string) => {
    const src = designs.find((d) => d.name === name)
    if (!src) return
    const copy: LidDesign = { ...structuredClone(src), name: freeName(`${src.name}_`) }
    setDesigns((all) => [...all, copy])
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
    setSel(to)
    setDirtyControls(true)
  }

  const deleteDesign = (from: string) => {
    setDesigns((all) => all.filter((d) => d.name !== from))
    if (uses.some((u) => u.lid === from)) {
      setUses((all) => all.filter((u) => u.lid !== from))
      setDirtyUsage(true)
    }
    setSel((s) => (s === from ? designs.find((d) => d.name !== from)?.name ?? null : s))
    setDirtyControls(true)
  }
  const askDelete = (name: string) => (uses.some((u) => u.lid === name) ? setConfirmDelete(name) : deleteDesign(name))

  const designMenu = (name: string): MenuItem[] => [
    { kind: 'header', label: name },
    {
      label: 'Rename',
      icon: <Pencil className={ic} />,
      onSelect: () => {
        setSel(name)
        window.setTimeout(() => nameRef.current?.select(), 0)
      },
    },
    { label: 'Duplicate', icon: <CopyPlus className={ic} />, onSelect: () => duplicateDesign(name) },
    { kind: 'separator' },
    { label: 'Delete', icon: <Trash2 className={ic} />, danger: true, onSelect: () => askDelete(name) },
  ]
  const useMenu = (u: LidUse, i: number): MenuItem[] => {
    const key = `${u.subcatchment} · ${u.lid}`
    return [
      { kind: 'header', label: key },
      {
        label: 'Zoom to on the map',
        icon: <ZoomIn className={ic} />,
        onSelect: () => {
          focusOnMap({ object_type: 'subcatchment', id: u.subcatchment })
          navigate('/map')
        },
      },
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
        label: 'Copy subcatchment ID',
        icon: <Copy className={ic} />,
        onSelect: () => void navigator.clipboard?.writeText(u.subcatchment).then(() => toast({ title: `Copied ${u.subcatchment}`, tone: 'success' })),
      },
      { kind: 'separator' },
      { label: 'Remove from this subcatchment', icon: <Trash2 className={ic} />, danger: true, onSelect: () => removeUse(i) },
    ]
  }
  const openMenu = (e: ReactMouseEvent, items: MenuItem[]) => {
    e.preventDefault()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu({ x: e.type === 'contextmenu' ? e.clientX : r.right - 4, y: e.type === 'contextmenu' ? e.clientY : r.bottom + 2, items })
  }

  // Everything an LID takes up in each subcatchment, to flag one filled past 100 %.
  const perSubUnit = us ? 43560 : 10000 // subcatchment area is in ac or ha
  const coverBySub = useMemo(() => {
    const m = new Map<string, number>()
    for (const u of uses) m.set(u.subcatchment, (m.get(u.subcatchment) ?? 0) + Number(u.number) * Number(u.area))
    return m
  }, [uses])

  const loading = inp.isLoading || usage.isLoading

  return (
    <div className="h-full overflow-auto px-6 py-5">
      <div className="mx-auto max-w-6xl">
        <PageHeader
          title="LID controls"
          description="Green infrastructure designs and the subcatchments they treat."
          actions={
            <>
              <ManualLink href={MANUAL.lid}>In the manual</ManualLink>
              {dirty && (
                <Button variant="ghost" size="sm" onClick={reset}>
                  <Undo2 className={ic} /> Discard
                </Button>
              )}
              {(dirty || designs.length > 0) && (
                <Button variant="primary" size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
                  <Save className={ic} /> {save.isPending ? 'Saving…' : 'Save'}
                </Button>
              )}
            </>
          }
        />

        {!loading && designs.length === 0 ? (
          <EmptyState onAdd={addDesign} />
        ) : (
          <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <aside>
              <ul className="m-0 list-none space-y-0.5 p-0">
                {designs.map((d) => {
                  const n = uses.filter((u) => u.lid === d.name).length
                  return (
                    <li key={d.name}>
                      <button
                        type="button"
                        onClick={() => {
                          setSel(d.name)
                          setLayer(null)
                        }}
                        onContextMenu={(e) => openMenu(e, designMenu(d.name))}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                          sel === d.name ? 'bg-fg/[0.07]' : 'hover:bg-fg/[0.04]',
                        )}
                      >
                        <TypeMark type={d.type} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-fg">{d.name}</span>
                          <span className="block truncate text-[11px] text-muted">{LID_TYPES[d.type].label}</span>
                        </span>
                        <span className={cn('text-[11.5px] tabular-nums', n ? 'text-fg-soft' : 'text-muted')} title={n ? `Placed in ${n} subcatchment${n === 1 ? '' : 's'}` : 'Not placed in any subcatchment'}>
                          {n || 'unused'}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              <NewDesignMenu onPick={addDesign} />
            </aside>

            {design && (
              <section className="min-w-0 space-y-5">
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
                      className="-ml-1 w-full rounded-md border border-transparent bg-transparent px-1 text-[16px] font-semibold text-fg hover:border-border focus:border-accent focus:outline-none"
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
                  <button
                    type="button"
                    onClick={(e) => openMenu(e, designMenu(design.name))}
                    className="rounded-md p-1.5 text-muted hover:bg-fg/[0.06] hover:text-fg"
                    aria-label={`More for ${design.name}`}
                    title="More"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid gap-5 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
                  <CrossSection design={design} us={us} active={layer} onPick={setLayer} />
                  <LayerForm
                    design={design}
                    us={us}
                    pollutants={pollutants}
                    curves={curves}
                    active={layer ?? presentLayers(design)[0] ?? null}
                    onPick={setLayer}
                    onChange={editDesign}
                  />
                </div>

                <div>
                  <div className="mb-2 flex items-baseline gap-3">
                    <h3 className="m-0 text-[13px] font-semibold text-fg">Where it’s used</h3>
                    <span className="text-[12px] text-muted">
                      {designUses.length ? `${designUses.length} subcatchment${designUses.length === 1 ? '' : 's'}` : 'Not placed in any subcatchment yet'}
                    </span>
                  </div>
                  <UsageTable
                    rows={designUses}
                    subArea={subArea}
                    coverBySub={coverBySub}
                    perSubUnit={perSubUnit}
                    us={us}
                    onChange={editUse}
                    onMenu={(e, u, i) => openMenu(e, useMenu(u, i))}
                    onShow={(id) => {
                      focusOnMap({ object_type: 'subcatchment', id })
                      navigate('/map')
                    }}
                  />
                  {subs.length > 0 && (
                    <AddUse
                      subs={subs.filter((s) => !designUses.some(({ u }) => u.subcatchment === s.id))}
                      onAdd={(sub) => {
                        setUses((all) => [
                          ...all,
                          { subcatchment: sub, lid: design.name, number: '1', area: us ? '100' : '10', width: '0', initSat: '0', fromImp: '25', toPerv: '0', rptFile: '', drainTo: '', fromPerv: '' },
                        ])
                        setDirtyUsage(true)
                      }}
                    />
                  )}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      <AlertDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={`Delete “${confirmDelete}”?`}
        description={`It is also removed from the ${uses.filter((u) => u.lid === confirmDelete).length} subcatchments it is placed in. Nothing changes in the model until you save.`}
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
      {type}
    </span>
  )
}

function EmptyState({ onAdd }: { onAdd: (t: LidType) => void }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
      <p className="m-0 text-[14px] font-medium text-fg">No LID controls in this model</p>
      <p className="mx-auto mb-5 mt-1 max-w-md text-[12px] text-muted">Pick a type to start a design, then place it in subcatchments.</p>
      <div className="mx-auto grid max-w-2xl gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {(Object.keys(LID_TYPES) as LidType[]).map((t) => (
          <button key={t} type="button" onClick={() => onAdd(t)} title={LID_TYPES[t].blurb} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-left hover:border-border-strong hover:bg-fg/[0.03]">
            <TypeMark type={t} />
            <span className="text-[12px] text-fg-soft">{LID_TYPES[t].label}</span>
          </button>
        ))}
      </div>
    </div>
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
    <div ref={ref} className="relative mt-2">
      <Button variant="outline" size="sm" className="w-full" onClick={() => setOpen((v) => !v)}>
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

/* ------------------------------------------------------------ cross-section */

const BAND: Record<Exclude<LidLayer, 'DRAIN' | 'REMOVALS'>, { fill: string; pattern?: string }> = {
  SURFACE: { fill: '#e0f2fe' },
  PAVEMENT: { fill: '#9ca3af', pattern: 'lid-brick' },
  SOIL: { fill: '#a87c4f', pattern: 'lid-soil' },
  STORAGE: { fill: '#d6d3d1', pattern: 'lid-gravel' },
  DRAINMAT: { fill: '#475569' },
}

function CrossSection({ design, us, active, onPick }: { design: LidDesign; us: boolean; active: LidLayer | null; onPick: (l: LidLayer) => void }) {
  const unit = unitLabel('depth', us)
  const isBarrel = design.type === 'RB'
  const bands = (['SURFACE', 'PAVEMENT', 'SOIL', 'STORAGE', 'DRAINMAT'] as const).filter((l) => design.layers[l] && !(isBarrel && l !== 'STORAGE'))
  const thick = bands.map((l) => Math.max(layerThickness(design, l), 0))
  const total = thick.reduce((a, b) => a + b, 0) || 1
  const W = 360
  const H = 210
  const top = 22
  const avail = H - top - 26
  // Proportional, but every layer stays tall enough to read and click.
  const raw = thick.map((t) => Math.max(24, (t / total) * avail))
  const scale = Math.min(1, avail / raw.reduce((a, b) => a + b, 0))
  const hs = raw.map((h) => h * scale)
  let y = top
  const veg = Number(design.layers.SURFACE?.[1] ?? 0) > 0 || ['BC', 'RG', 'GR', 'VS'].includes(design.type)
  const drain = design.layers.DRAIN
  const drainOn = drain && Number(drain[0]) > 0
  const bottom = top + hs.reduce((a, b) => a + b, 0)
  const offset = drain ? Number(drain[2] ?? 0) : 0
  const storeIdx = bands.findIndex((b) => b === 'STORAGE')
  const storeH = storeIdx >= 0 ? hs[storeIdx]! : 0
  const storeT = storeIdx >= 0 ? thick[storeIdx]! : 0
  const drainY = storeIdx >= 0 ? bottom - Math.min(storeH - 8, Math.max(8, storeT ? (offset / storeT) * storeH : 8)) : bottom - 8

  return (
    <figure className="m-0 rounded-xl border border-border bg-surface p-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Cross-section of ${design.name}`}>
        <defs>
          <pattern id="lid-soil" width="10" height="10" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="3" r="0.9" fill="#00000030" />
            <circle cx="7" cy="7" r="0.7" fill="#ffffff30" />
          </pattern>
          <pattern id="lid-gravel" width="14" height="12" patternUnits="userSpaceOnUse">
            <circle cx="4" cy="4" r="3" fill="none" stroke="#78716c80" />
            <circle cx="11" cy="9" r="2.4" fill="none" stroke="#78716c80" />
          </pattern>
          <pattern id="lid-brick" width="20" height="10" patternUnits="userSpaceOnUse">
            <path d="M0 0H20M0 5H20M10 0V5M0 5V10M20 5V10" stroke="#00000035" strokeWidth="1" fill="none" />
          </pattern>
          <pattern id="lid-native" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path d="M0 0V8" stroke="#78716c55" strokeWidth="1.2" />
          </pattern>
        </defs>

        {/* native ground */}
        <rect x="0" y={bottom} width={W} height={H - bottom} fill="url(#lid-native)" />
        {isBarrel ? (
          <g>
            <rect x={W / 2 - 50} y={top} width="100" height={bottom - top} rx="14" fill="#cffafe" stroke="#0891b2" strokeWidth="2" onClick={() => onPick('STORAGE')} className="cursor-pointer" />
            <rect x={W / 2 - 48} y={top + (bottom - top) * 0.45} width="96" height={(bottom - top) * 0.55 - 2} rx="12" fill="#67e8f9" opacity="0.6" pointerEvents="none" />
            <text x={W / 2} y={top + 18} textAnchor="middle" className="fill-[#0e7490] text-[11px] font-medium">
              Barrel {design.layers.STORAGE?.[0]} {unit}
            </text>
          </g>
        ) : (
          bands.map((l, i) => {
            const h = hs[i]!
            const yy = y
            y += h
            const b = BAND[l]
            const on = active === l
            return (
              <g key={l} onClick={() => onPick(l)} className="cursor-pointer">
                <rect x="40" y={yy} width={W - 80} height={h} fill={b.fill} />
                {b.pattern && <rect x="40" y={yy} width={W - 80} height={h} fill={`url(#${b.pattern})`} />}
                {l === 'SURFACE' && <rect x="40" y={yy + h * 0.55} width={W - 80} height={h * 0.45} fill="#7dd3fc" opacity="0.7" />}
                <rect x="40" y={yy} width={W - 80} height={h} fill="none" stroke={on ? 'var(--color-accent)' : '#00000022'} strokeWidth={on ? 2.5 : 1} />
                <text x="50" y={yy + Math.min(h / 2 + 4, 18)} className={cn('text-[11px] font-medium', l === 'DRAINMAT' || l === 'PAVEMENT' ? 'fill-white' : 'fill-[#1f2937]')}>
                  {LAYER_LABEL[l]}
                </text>
                <text x={W - 50} y={yy + Math.min(h / 2 + 4, 18)} textAnchor="end" className={cn('text-[11px] tabular-nums', l === 'DRAINMAT' || l === 'PAVEMENT' ? 'fill-white/90' : 'fill-[#374151]')}>
                  {l === 'SURFACE' ? `berm ${design.layers.SURFACE?.[0] ?? 0} ${unit}` : `${design.layers[l]?.[0] ?? 0} ${unit}`}
                </text>
              </g>
            )
          })
        )}
        {/* plants on top */}
        {!isBarrel && veg && bands[0] === 'SURFACE' && (
          <g fill="none" stroke="#16a34a" strokeWidth="2" strokeLinecap="round">
            {[70, 120, 175, 230, 285].map((x) => (
              <path key={x} d={`M${x} ${top + 2} q-4 -10 -8 -14 M${x} ${top + 2} q2 -12 0 -18 M${x} ${top + 2} q5 -9 10 -12`} />
            ))}
          </g>
        )}
        {/* underdrain */}
        {drain && (
          <g onClick={() => onPick('DRAIN')} className="cursor-pointer">
            <line x1={isBarrel ? W / 2 + 50 : W - 40} y1={drainY} x2={W - 4} y2={drainY} stroke={drainOn ? '#0369a1' : '#94a3b8'} strokeWidth="6" strokeLinecap="round" strokeDasharray={drainOn ? undefined : '3 4'} />
            <circle cx={isBarrel ? W / 2 + 50 : W - 46} cy={drainY} r="7" fill={drainOn ? '#0ea5e9' : '#cbd5e1'} stroke={active === 'DRAIN' ? 'var(--color-accent)' : '#0f172a55'} strokeWidth={active === 'DRAIN' ? 2.5 : 1.5} />
          </g>
        )}
        {/* seepage arrows */}
        {design.layers.STORAGE && Number(design.layers.STORAGE[2] ?? 0) > 0 && (
          <g stroke="#78716c" strokeWidth="1.5" fill="#78716c">
            {[110, 180, 250].map((x) => (
              <g key={x}>
                <line x1={x} y1={bottom + 3} x2={x} y2={bottom + 15} />
                <path d={`M${x - 3} ${bottom + 12} L${x} ${bottom + 18} L${x + 3} ${bottom + 12}Z`} stroke="none" />
              </g>
            ))}
          </g>
        )}
      </svg>
      <figcaption className="mt-1 flex justify-between text-[11px] text-muted">
        <span>Click a layer to edit it</span>
        {drain && <span>{drainOn ? 'Underdrain on' : 'No underdrain flow'}</span>}
      </figcaption>
    </figure>
  )
}

/* -------------------------------------------------------------- layer form */

function LayerForm({
  design,
  us,
  pollutants,
  curves,
  active,
  onPick,
  onChange,
}: {
  design: LidDesign
  us: boolean
  pollutants: string[]
  curves: string[]
  active: LidLayer | null
  onPick: (l: LidLayer) => void
  onChange: (fn: (d: LidDesign) => LidDesign) => void
}) {
  const layers = presentLayers(design)
  const t = LID_TYPES[design.type]
  const optional = (t.optional ?? []).filter((l) => !design.layers[l])
  // Pollutant removal is its own tab once the model has pollutants (or the design already lists some).
  const removals = pollutants.length > 0 || (design.layers.REMOVALS?.length ?? 0) > 0
  const issues = designIssues(design)
  if (!active || (active !== 'REMOVALS' && !design.layers[active])) return null
  const tabs: LidLayer[] = [...layers, ...(removals ? (['REMOVALS'] as const) : [])]
  const tabIssue = (l: LidLayer) => Object.keys(issues[l] ?? {}).length > 0

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1" role="tablist">
        {tabs.map((l) => (
          <button
            key={l}
            role="tab"
            type="button"
            aria-selected={l === active}
            onClick={() => onPick(l)}
            className={cn('rounded-md px-2.5 py-1 text-[12px]', l === active ? 'bg-accent/15 font-medium text-fg' : 'text-muted hover:bg-fg/[0.05] hover:text-fg')}
          >
            {LAYER_LABEL[l]}
            {tabIssue(l) && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-danger align-middle" aria-label="has a problem" />}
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
      {active === 'REMOVALS' ? (
        <RemovalForm design={design} pollutants={pollutants} onChange={onChange} />
      ) : (
        <ParamForm design={design} layer={active} us={us} curves={curves} issues={issues[active] ?? {}} onChange={onChange} />
      )}
      {(t.optional ?? []).includes(active) && (
        <button
          type="button"
          onClick={() => {
            onChange((d) => {
              const layers = { ...d.layers }
              delete layers[active]
              return { ...d, layers }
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

const pairs = (v: string[]) => v.reduce<[string, string][]>((a, x, i) => (i % 2 ? (a[a.length - 1]![1] = x, a) : [...a, [x, '']]), [])

function RemovalForm({ design, pollutants, onChange }: { design: LidDesign; pollutants: string[]; onChange: (fn: (d: LidDesign) => LidDesign) => void }) {
  const cur = new Map(pairs(design.layers.REMOVALS ?? []))
  const names = [...pollutants, ...[...cur.keys()].filter((p) => !pollutants.includes(p))]
  const set = (p: string, v: string) =>
    onChange((d) => {
      const m = new Map(pairs(d.layers.REMOVALS ?? []))
      if (v === '') m.delete(p)
      else m.set(p, v)
      return { ...d, layers: { ...d.layers, REMOVALS: [...m].flat() } }
    })
  return (
    <div>
      <p className="m-0 mb-3 text-[12px] text-muted">Share of each pollutant taken out of the water leaving through the underdrain.</p>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        {names.map((p) => {
          const v = cur.get(p) ?? ''
          const n = Number(v)
          const bad = v !== '' && (!Number.isFinite(n) || n < 0 || n > 100)
          const unknown = !pollutants.includes(p)
          return (
            <label key={p} className="block">
              <span className="mb-1 flex items-baseline justify-between gap-2 text-[12px] text-fg-soft">
                <span className="font-mono">{p}</span>
                <span className="text-[11px] text-muted">% removed</span>
              </span>
              <input className={cn('field h-8 text-[12px] tabular-nums', bad && 'border-danger')} inputMode="decimal" value={v} placeholder="0" onChange={(e) => set(p, e.target.value.trim())} />
              {bad ? (
                <span className="mt-0.5 block text-[11px] text-danger">0 to 100</span>
              ) : (
                unknown && <span className="mt-0.5 block text-[11px] text-warning">Not a pollutant in this model</span>
              )}
            </label>
          )
        })}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------- usage */

function UsageTable({
  rows,
  subArea,
  coverBySub,
  perSubUnit,
  us,
  onChange,
  onMenu,
  onShow,
}: {
  rows: { u: LidUse; i: number }[]
  subArea: Map<string, number>
  coverBySub: Map<string, number>
  perSubUnit: number
  us: boolean
  onChange: (i: number, patch: Partial<LidUse>) => void
  onMenu: (e: ReactMouseEvent, u: LidUse, i: number) => void
  onShow: (id: string) => void
}) {
  if (!rows.length) return null
  const a = us ? 'ft²' : 'm²'
  const len = us ? 'ft' : 'm'
  const cell = 'field h-7 w-full min-w-0 px-1.5 text-right text-[12px] tabular-nums'
  const th = 'whitespace-nowrap px-2 py-2 text-right font-medium'
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-border bg-fg/[0.02] text-left text-[11px] text-muted">
            <th className="px-3 py-2 font-medium">Subcatchment</th>
            <th className={th} title="Number of identical units">Units</th>
            <th className={th} title="Area of each unit">Area each ({a})</th>
            <th className={th} title="Share of the subcatchment the units cover">Covers</th>
            <th className={th} title="Width of each unit’s outflow face, for overland flow off its surface (swales: top width). 0 skips surface outflow routing.">Width ({len})</th>
            <th className={th} title="% of the impervious area whose runoff the units treat">From imperv. %</th>
            <th className={th} title="% of the pervious area whose runoff the units treat">From perv. %</th>
            <th className={th} title="How full the soil and storage layers are when the run starts">Initially full %</th>
            <th className="whitespace-nowrap px-2 py-2 text-center font-medium" title="Send the units’ surface and drain outflow onto the subcatchment’s pervious area instead of its outlet">To pervious</th>
            <th className="px-2 py-2 font-medium" title="Node or subcatchment the underdrain flow goes to (blank = the subcatchment’s outlet)">Drain to</th>
            <th className="w-14" />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ u, i }) => {
            const total = Number(u.number) * Number(u.area)
            const sa = subArea.get(u.subcatchment)
            const pct = sa && sa > 0 ? (total / (sa * perSubUnit)) * 100 : null
            const all = sa && sa > 0 ? ((coverBySub.get(u.subcatchment) ?? 0) / (sa * perSubUnit)) * 100 : null
            const over = all != null && all > 100
            const fmt = (v: number) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} %`
            return (
              <tr key={i} className="border-b border-border last:border-0 hover:bg-fg/[0.02]" onContextMenu={(e) => onMenu(e, u, i)}>
                <td className="px-3 py-1.5">
                  <button type="button" onClick={() => onShow(u.subcatchment)} className="font-mono text-[12px] text-fg hover:text-accent hover:underline" title="Show on the map">
                    {u.subcatchment}
                  </button>
                  {sa == null && <span className="ml-1.5 text-[11px] text-danger">not in model</span>}
                </td>
                <td className="px-2 py-1.5"><input className={cn(cell, 'w-12')} aria-label="Units" value={u.number} onChange={(e) => onChange(i, { number: e.target.value.trim() })} /></td>
                <td className="px-2 py-1.5"><input className={cn(cell, 'w-20')} aria-label="Area each" value={u.area} onChange={(e) => onChange(i, { area: e.target.value.trim() })} /></td>
                <td
                  className={cn('whitespace-nowrap px-2 py-1.5 text-right tabular-nums', over ? 'text-danger' : 'text-fg-soft')}
                  title={over ? `All LIDs in ${u.subcatchment} add up to ${fmt(all!)} of it; SWMM stops at 100 %` : undefined}
                >
                  {pct == null ? '—' : fmt(pct)}
                </td>
                <td className="px-2 py-1.5"><input className={cn(cell, 'w-16')} aria-label="Width" value={u.width} onChange={(e) => onChange(i, { width: e.target.value.trim() })} /></td>
                <td className="px-2 py-1.5"><input className={cn(cell, 'w-14')} aria-label="From impervious %" value={u.fromImp} onChange={(e) => onChange(i, { fromImp: e.target.value.trim() })} /></td>
                <td className="px-2 py-1.5"><input className={cn(cell, 'w-14')} aria-label="From pervious %" value={u.fromPerv} placeholder="0" onChange={(e) => onChange(i, { fromPerv: e.target.value.trim() })} /></td>
                <td className="px-2 py-1.5"><input className={cn(cell, 'w-14')} aria-label="Initially full %" value={u.initSat} onChange={(e) => onChange(i, { initSat: e.target.value.trim() })} /></td>
                <td className="px-2 py-1.5 text-center">
                  <input type="checkbox" className="accent-[var(--color-accent)]" aria-label="Outflow to pervious area" checked={u.toPerv === '1'} onChange={(e) => onChange(i, { toPerv: e.target.checked ? '1' : '0' })} />
                </td>
                <td className="px-2 py-1.5"><input className={cn(cell, 'w-24 text-left font-mono')} aria-label="Drain to" value={u.drainTo === '*' ? '' : u.drainTo} placeholder="outlet" onChange={(e) => onChange(i, { drainTo: e.target.value.trim() })} /></td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right">
                  <button type="button" onClick={(e) => onMenu(e, u, i)} className="rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg" title="More" aria-label={`More for ${u.subcatchment}`}>
                    <MoreHorizontal className="h-3.5 w-3.5" />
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

function AddUse({ subs, onAdd }: { subs: { id: string }[]; onAdd: (sub: string) => void }) {
  const [v, setV] = useState('')
  if (!subs.length) return null
  return (
    <div className="mt-2 flex items-center gap-2">
      <select className="field h-8 w-56 font-mono text-[12px]" value={v} onChange={(e) => setV(e.target.value)} aria-label="Subcatchment to add">
        <option value="">Choose a subcatchment…</option>
        {subs.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id}
          </option>
        ))}
      </select>
      <Button
        variant="outline"
        size="sm"
        disabled={!v}
        onClick={() => {
          onAdd(v)
          setV('')
        }}
      >
        <Plus className={ic} /> Place here
      </Button>
    </div>
  )
}
