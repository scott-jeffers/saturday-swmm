/**
 * The EPANET map's panels: the Layers panel on the left, Find by ID, the Tools
 * menu and the measuring readout. Laid out like the SWMM map's, built here so
 * nothing here depends on SWMM's layer or project state.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, CircleDot, Eye, EyeOff, Paintbrush, RotateCcw, Table2, MousePointerClick, Palette, Lasso, Flame, Gauge, Target, ShieldAlert, Upload, Route, Layers, MapPin, Video, PanelLeftClose, Printer, Ruler, Search, Spline, SquareDashed, Waypoints, X, Users, Droplets, TrendingUp, ListChecks, Zap, Beaker, MessageCircleQuestion, Activity } from 'lucide-react'
import { cn } from '../lib/cn'
import { CrsSearch } from '../components/ui/CrsSearch'
import type { EpModel } from './inp'
import { nodeCounts } from './inp'
import type { LinkVar, NodeVar } from './out'
import type { Placement } from './geo'
import { BASEMAPS, KIND_COLOR, kindColor, LINK_KINDS, NODE_KINDS, type Basemap, type Kind, type KindStyle, type KindStyles, type MapTool } from './EpanetMap'
import { MapContextMenu, type MenuItem } from '../components/map/MapContextMenu'
import { KIND_PLURAL } from './labels'
import { areaText, distanceText } from './labels'
import type { MeasureResult } from '../components/map/MeasureTool'
import { defaultGraduated, GRAD_METHODS, rampCss, type Graduated, type GradMethod } from '../lib/graduated'
import { RampPicker } from '../components/map/GraduatedEditor'

/** A Layers section that folds, like SWMM's; each one's open state is kept in this browser. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const key = `epanet-layers-${title.toLowerCase().replace(/\W+/g, '-')}`
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== 'closed')
  const toggle = () => {
    localStorage.setItem(key, open ? 'closed' : 'open')
    setOpen(!open)
  }
  return (
    <section className="flex flex-col gap-1.5 border-b border-border px-3 py-2.5 last:border-0">
      <h3 className="m-0">
        <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-1 text-left text-[11.5px] font-semibold uppercase tracking-wide text-muted hover:text-fg">
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', !open && '-rotate-90')} />
          {title}
        </button>
      </h3>
      {open && children}
    </section>
  )
}

function Check({ checked, onChange, children, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; hint?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex items-center gap-2 text-[12.5px]', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-accent)]" />
      <span className="flex flex-1 items-center gap-1.5">{children}</span>
      {hint && <span className="text-[11px] text-muted">{hint}</span>}
    </label>
  )
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[12.5px] text-fg-soft">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="h-7 max-w-[140px] rounded-md border border-border-strong bg-elevated px-1.5 text-[12px] text-fg" aria-label={label}>
        {options.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  )
}

export function LayersPanel(props: {
  model: EpModel
  visible: Record<Kind, boolean>
  setVisible: (k: Kind, v: boolean) => void
  labels: boolean
  setLabels: (v: boolean) => void
  hasResults: boolean
  nodeVar: NodeVar | 'none'
  linkVar: LinkVar | 'none'
  setNodeVar: (v: NodeVar | 'none') => void
  setLinkVar: (v: LinkVar | 'none') => void
  nodeOpts: [NodeVar | 'none', string][]
  linkOpts: [LinkVar | 'none', string][]
  placement: Placement
  setCrs: (c: string) => void
  basemap: Basemap
  setBasemap: (b: Basemap) => void
  hillshade: boolean
  setHillshade: (v: boolean) => void
  terrain3d: boolean
  setTerrain3d: (v: boolean) => void
  buildings: boolean
  setBuildings: (v: boolean) => void
  haze: boolean
  setHaze: (v: boolean) => void
  bridges: boolean
  setBridges: (v: boolean) => void
  flowArrows: boolean
  setFlowArrows: (v: boolean) => void
  nodeGrad: Graduated | null
  setNodeGrad: (g: Graduated | null) => void
  linkGrad: Graduated | null
  setLinkGrad: (g: Graduated | null) => void
  /** The added layers (web services and GIS files). */
  added: React.ReactNode
  /** Each kind's colour, size and opacity (right-click a layer, or its brush). */
  kindStyle: KindStyles
  setKindStyle: (k: Kind, s: KindStyle | null) => void
  /** Select every element of a kind (and zoom to them). */
  onSelectKind?: (k: Kind) => void
  /** Show a kind in the Table. */
  onTableKind?: (k: Kind) => void
  onClose: () => void
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [styling, setStyling] = useState<Kind | null>(null)
  const [rampOpen, setRampOpen] = useState<{ which: 'node' | 'link'; seq: number } | null>(null)
  const ic = 'h-3.5 w-3.5'
  const menuAt = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const kindMenu = (e: React.MouseEvent, k: Kind) =>
    menuAt(e, [
      { kind: 'header', label: KIND_PLURAL[k] },
      { label: props.visible[k] ? 'Hide' : 'Show', icon: props.visible[k] ? <EyeOff className={ic} /> : <Eye className={ic} />, onSelect: () => props.setVisible(k, !props.visible[k]) },
      { label: 'Style: colour, size, opacity…', icon: <Paintbrush className={ic} />, onSelect: () => setStyling(k) },
      ...(props.kindStyle[k] ? [{ label: 'Reset the style', icon: <RotateCcw className={ic} />, onSelect: () => props.setKindStyle(k, null) }] : []),
      { kind: 'separator' },
      ...(props.onSelectKind ? [{ label: `Select all ${KIND_PLURAL[k].toLowerCase()}`, icon: <MousePointerClick className={ic} />, disabled: !counts[k], onSelect: () => props.onSelectKind?.(k) }] : []),
      ...(props.onTableKind ? [{ label: 'Show in the Table', icon: <Table2 className={ic} />, disabled: !counts[k], onSelect: () => props.onTableKind?.(k) }] : []),
    ])
  const colourMenu = (e: React.MouseEvent, which: 'node' | 'link') => {
    const grad = which === 'node' ? props.nodeGrad : props.linkGrad
    const setGrad = which === 'node' ? props.setNodeGrad : props.setLinkGrad
    const v = which === 'node' ? props.nodeVar : props.linkVar
    menuAt(e, [
      { kind: 'header', label: which === 'node' ? 'Node colours' : 'Link colours' },
      { label: 'Ramp and classes…', icon: <Palette className={ic} />, disabled: v === 'none', onSelect: () => {
        if (!grad) setGrad(DEFAULT_GRAD)
        setRampOpen({ which, seq: Date.now() })
      } },
      ...(grad ? [{ label: 'Back to the standard ramp', icon: <RotateCcw className={ic} />, onSelect: () => setGrad(null) }] : []),
      ...(v !== 'none' ? [{ label: 'Colour by type instead', icon: <Paintbrush className={ic} />, onSelect: () => (which === 'node' ? props.setNodeVar('none') : props.setLinkVar('none')) }] : []),
    ])
  }
  const counts = useMemo(() => nodeCounts(props.model), [props.model])
  const crsText = props.placement.kind === 'epsg' ? props.placement.code : props.placement.kind === 'lnglat' ? 'EPSG:4326' : 'local'
  const [crs, setCrsText] = useState(crsText)
  useEffect(() => setCrsText(crsText), [crsText])
  const placed = props.placement.kind !== 'local'
  return (
    <aside className="flex w-[240px] shrink-0 flex-col overflow-y-auto border-r border-border bg-elevated" aria-label="Layers">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Layers className="h-4 w-4 text-fg-soft" aria-hidden />
        <span className="text-[13px] font-semibold">Layers</span>
        <button type="button" onClick={props.onClose} className="ml-auto rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg" aria-label="Hide layers" title="Hide layers">
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>
      {props.hasResults && (
        <Section title="Colour by">
          <div onContextMenu={(e) => colourMenu(e, 'node')}>
            <Select label="Nodes" value={props.nodeVar} options={props.nodeOpts} onChange={props.setNodeVar} />
          </div>
          <div onContextMenu={(e) => colourMenu(e, 'link')}>
            <Select label="Links" value={props.linkVar} options={props.linkOpts} onChange={props.setLinkVar} />
          </div>
          {props.nodeVar !== 'none' && (
            <div onContextMenu={(e) => colourMenu(e, 'node')}>
              <ColourStyle what="Node colours" value={props.nodeGrad} onChange={props.setNodeGrad} openSeq={rampOpen?.which === 'node' ? rampOpen.seq : 0} />
            </div>
          )}
          {props.linkVar !== 'none' && (
            <div onContextMenu={(e) => colourMenu(e, 'link')}>
              <ColourStyle what="Link colours" value={props.linkGrad} onChange={props.setLinkGrad} openSeq={rampOpen?.which === 'link' ? rampOpen.seq : 0} />
            </div>
          )}
          <Check checked={props.flowArrows} onChange={props.setFlowArrows} hint="animated">
            Flow arrows
          </Check>
        </Section>
      )}
      <Section title="EPANET model">
        {[...NODE_KINDS, ...LINK_KINDS].map((k) => (
          <div key={k} className="group flex flex-col gap-1" onContextMenu={(e) => kindMenu(e, k)} title="Right-click for style and options">
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <Check checked={props.visible[k]} onChange={(v) => props.setVisible(k, v)} hint={String(counts[k])}>
                  {k === 'pipe' ? <span className="h-[3px] w-3 rounded" style={{ background: kindColor(k, props.kindStyle) }} /> : <span className="h-2.5 w-2.5 rounded-full" style={{ background: kindColor(k, props.kindStyle) }} />}
                  {KIND_PLURAL[k]}
                </Check>
              </div>
              <button type="button" onClick={() => setStyling(styling === k ? null : k)} className={cn('rounded p-0.5 text-muted hover:text-fg', styling === k ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100')} aria-label={`Style ${KIND_PLURAL[k].toLowerCase()}`} title="Style">
                <Paintbrush className="h-3.5 w-3.5" />
              </button>
            </div>
            {styling === k && <KindStyleEditor kind={k} value={props.kindStyle[k] ?? {}} onChange={(st) => props.setKindStyle(k, st)} onClose={() => setStyling(null)} />}
          </div>
        ))}
        <Check checked={props.labels} onChange={props.setLabels} hint="zoomed in">
          IDs as labels
        </Check>
      </Section>
      <Section title="Reference layers">
        <Check checked={placed && props.hillshade} onChange={props.setHillshade} disabled={!placed}>
          Terrain shading
        </Check>
        <Check checked={placed && props.terrain3d} onChange={props.setTerrain3d} disabled={!placed} hint="tilts">
          3D terrain
        </Check>
        <Check checked={placed && props.buildings} onChange={props.setBuildings} disabled={!placed} hint="zoomed in">
          3D buildings
        </Check>
        <Check checked={placed && props.bridges} onChange={props.setBridges} disabled={!placed} hint="zoomed in">
          3D bridges
        </Check>
        <Check checked={props.haze} onChange={props.setHaze} hint="when tilted">
          Haze and depth blur
        </Check>
        {!placed && <p className="m-0 text-[11.5px] leading-snug text-muted">Set the coordinates below to place the network on the earth.</p>}
      </Section>
      <Section title="Added layers">{props.added}</Section>
      <Section title="Basemap">
        <select value={placed ? props.basemap : 'none'} disabled={!placed} onChange={(e) => props.setBasemap(e.target.value as Basemap)} className="h-8 rounded-md border border-border-strong bg-elevated px-2 text-[12.5px] disabled:opacity-50" aria-label="Basemap">
          {BASEMAPS.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </Section>
      <Section title="Coordinates">
        <div title="EPANET files don’t say what their coordinates are. Search by code, name, zone or area to place the network on a basemap, or choose 'local'.">
          <CrsSearch
            float
            value={crs}
            onChange={setCrsText}
            onPick={(c) => props.setCrs(c)}
            onBlur={() => crs !== crsText && props.setCrs(crs)}
            extras={LOCAL_CRS}
            inputClassName="h-7 py-0"
            aria-label="Coordinate system (EPSG code or local)"
          />
        </div>
        <p className="m-0 text-[11.5px] leading-snug text-muted">
          {props.placement.kind === 'lnglat' ? 'Longitude/latitude.' : props.placement.kind === 'epsg' ? `Projected, ${props.placement.code}.` : 'A local plan, not placed on the earth.'} Type a code, name or zone (2272, UTM 18N, Pennsylvania South ft) to place it.
        </p>
      </Section>
      <p className="m-0 px-3 py-2 text-[11px] leading-snug text-muted">Right-click a layer to change its style.</p>
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  )
}

const SIZE_STEPS = [0.5, 0.75, 1, 1.5, 2, 3]

/** A kind's colour, size and opacity: right-click a layer in the Layers panel, or its brush. */
function KindStyleEditor({ kind, value, onChange, onClose }: { kind: Kind; value: KindStyle; onChange: (s: KindStyle | null) => void; onClose: () => void }) {
  const set = (p: KindStyle) => onChange({ ...value, ...p })
  const isLink = (LINK_KINDS as readonly string[]).includes(kind)
  const size = value.size ?? 1
  const row = 'flex items-center gap-2'
  const lab = 'w-14 shrink-0 text-fg-soft'
  return (
    <div className="ml-5 flex flex-col gap-1.5 rounded-md border border-border p-2 text-[11.5px]" aria-label={`${KIND_PLURAL[kind]} style`}>
      <label className={row}>
        <span className={lab}>Colour</span>
        <input type="color" value={kindColor(kind, { [kind]: value })} onChange={(e) => set({ color: e.target.value })} className="h-6 w-10 cursor-pointer rounded border border-border-strong bg-transparent p-0" aria-label={`${KIND_PLURAL[kind]} colour`} />
      </label>
      <div className="flex flex-wrap gap-1 pl-16">
        {SWATCHES.map((c) => (
          <button key={c} type="button" onClick={() => set({ color: c })} className="h-3.5 w-3.5 rounded-full ring-1 ring-black/15" style={{ background: c }} aria-label={`Colour ${c}`} title={c} />
        ))}
      </div>
      <label className={row}>
        <span className={lab}>{isLink ? 'Width' : 'Size'}</span>
        <input type="range" min={0} max={SIZE_STEPS.length - 1} step={1} value={Math.max(0, SIZE_STEPS.indexOf(SIZE_STEPS.reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a))))} onChange={(e) => set({ size: SIZE_STEPS[Number(e.target.value)] })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={`${KIND_PLURAL[kind]} ${isLink ? 'width' : 'size'}`} />
        <span className="w-8 text-right tabular-nums">×{size}</span>
      </label>
      <label className={row}>
        <span className={lab}>Opacity</span>
        <input type="range" min={0.1} max={1} step={0.05} value={value.opacity ?? 1} onChange={(e) => set({ opacity: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={`${KIND_PLURAL[kind]} opacity`} />
        <span className="w-8 text-right tabular-nums">{Math.round((value.opacity ?? 1) * 100)}%</span>
      </label>
      <p className="m-0 text-[10.5px] leading-snug text-muted">While the map is coloured by a result, the ramp sets the colour; size and opacity still apply.</p>
      <div className="flex justify-between">
        <button type="button" className="text-muted hover:text-fg" onClick={() => onChange(null)}>
          Reset
        </button>
        <button type="button" className="font-medium text-accent hover:underline" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

const SWATCHES = ['#2563eb', '#0891b2', '#16a34a', '#ea580c', '#dc2626', '#7c3aed', '#64748b', '#111827']

const LOCAL_CRS = [{ code: 'local', name: 'Local plan, not placed on the earth', area: 'Shown on a plain grid' }]

/** Find by ID: type, pick a match, and the map goes there. Ctrl F (⌘F) jumps here while the map shows. */
export function FindBox({ model, onFind, active }: { model: EpModel; onFind: (s: { kind: 'node' | 'link'; id: string }) => void; active: boolean }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        ref.current?.focus()
        ref.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    const out: { kind: 'node' | 'link'; id: string; what: string }[] = []
    const push = (kind: 'node' | 'link', id: string, what: string) => out.length < 8 && out.push({ kind, id, what })
    // Exact and prefix matches first, then anywhere in the ID.
    for (const pass of [0, 1, 2])
      for (const [list, kind] of [
        [model.nodes, 'node'],
        [model.links, 'link'],
      ] as const)
        for (const [id, el] of list) {
          const l = id.toLowerCase()
          const hit = pass === 0 ? l === s : pass === 1 ? l.startsWith(s) && l !== s : l.includes(s) && !l.startsWith(s)
          if (hit) push(kind, id, el.kind)
        }
    return out
  }, [q, model])
  const pick = (m: { kind: 'node' | 'link'; id: string }) => {
    onFind(m)
    setOpen(false)
    setQ(m.id)
  }
  return (
    <div className="relative w-64">
      <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-elevated/95 px-2.5 shadow-md backdrop-blur">
        <Search className="h-3.5 w-3.5 text-muted" aria-hidden />
        <input
          ref={ref}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
            setHi(0)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setHi((h) => Math.min(h + 1, matches.length - 1))
            else if (e.key === 'ArrowUp') setHi((h) => Math.max(h - 1, 0))
            else if (e.key === 'Enter' && matches[hi]) pick(matches[hi])
            else if (e.key === 'Escape') {
              setOpen(false)
              ref.current?.blur()
            }
          }}
          placeholder="Find by ID"
          className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-muted"
          aria-label="Find by ID"
        />
        <kbd className="font-mono text-[10.5px] text-muted">Ctrl F</kbd>
      </div>
      {open && q.trim() && (
        <div className="absolute left-0 right-0 top-10 z-20 overflow-hidden rounded-lg border border-border bg-elevated shadow-lg" role="listbox">
          {matches.length === 0 ? (
            <div className="px-3 py-2 text-[12px] text-muted">No node or link with that ID.</div>
          ) : (
            matches.map((m, i) => (
              <button
                key={`${m.kind}:${m.id}`}
                type="button"
                role="option"
                aria-selected={i === hi}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(m)}
                className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px]', i === hi ? 'bg-accent/10' : 'hover:bg-fg/[0.04]')}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[m.what] }} />
                <span className="flex-1 truncate">{m.id}</span>
                <span className="text-[11px] capitalize text-muted">{m.what}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

export type ToolAction = 'select' | 'distance' | 'area' | 'profile' | 'trace' | 'print' | 'place' | 'record' | 'fire' | 'critical' | 'ops' | 'import' | 'streets' | 'calibrate' | 'valves' | 'demands' | 'pressure' | 'design' | 'qa' | 'pumps' | 'quality' | 'ask' | 'surge'

export function ToolsMenu({ onTool, hasResults, placed }: { onTool: (t: ToolAction) => void; hasResults: boolean; placed: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  const items: { id: ToolAction; label: string; icon: React.ReactNode; off?: string }[] = [
    { id: 'distance', label: 'Measure distance', icon: <Ruler className="h-4 w-4" />, off: placed ? undefined : 'Place the network on the earth first' },
    { id: 'area', label: 'Measure area', icon: <SquareDashed className="h-4 w-4" />, off: placed ? undefined : 'Place the network on the earth first' },
    { id: 'profile', label: 'Profile between two nodes', icon: <Spline className="h-4 w-4" /> },
    { id: 'select', label: 'Select an area (L)', icon: <Lasso className="h-4 w-4" /> },
    { id: 'trace', label: 'Trace downstream of a node', icon: <Waypoints className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'fire', label: 'Fire flow at every junction', icon: <Flame className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'surge', label: 'Surge (water hammer)', icon: <Activity className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'import', label: 'Add pipes from a GIS file', icon: <Upload className="h-4 w-4" />, off: placed ? undefined : 'Needs a coordinate system' },
    { id: 'streets', label: 'Add pipes along streets in view', icon: <Route className="h-4 w-4" />, off: placed ? undefined : 'Needs a coordinate system' },
    { id: 'ops', label: 'Tanks, pumps and water age', icon: <Gauge className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'calibrate', label: 'Calibrate to field readings', icon: <Target className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'demands', label: 'Demands from customer data', icon: <Users className="h-4 w-4" />, off: placed ? undefined : 'Needs a coordinate system' },
    { id: 'ask', label: 'Ask the model a question', icon: <MessageCircleQuestion className="h-4 w-4" /> },
    { id: 'quality', label: 'Chlorine decay and flushing', icon: <Beaker className="h-4 w-4" /> },
    { id: 'pumps', label: 'Pump schedules at least cost', icon: <Zap className="h-4 w-4" /> },
    { id: 'qa', label: 'Check, simplify, export to GIS', icon: <ListChecks className="h-4 w-4" /> },
    { id: 'design', label: 'Pipe sizing at least cost', icon: <TrendingUp className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'pressure', label: 'Pressure and leakage', icon: <Droplets className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'valves', label: 'Isolation valves', icon: <CircleDot className="h-4 w-4" /> },
    { id: 'critical', label: 'Criticality of every pipe', icon: <ShieldAlert className="h-4 w-4" />, off: hasResults ? undefined : 'Needs results' },
    { id: 'place', label: 'Go to a place', icon: <MapPin className="h-4 w-4" />, off: placed ? undefined : 'Place the network on the earth first' },
    { id: 'print', label: 'Print or export the map', icon: <Printer className="h-4 w-4" /> },
    { id: 'record', label: 'Record a video of the map', icon: <Video className="h-4 w-4" /> },
  ]
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-elevated/95 px-3 text-[12.5px] font-medium shadow-md backdrop-blur hover:bg-elevated"
      >
        Tools <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-20 w-64 overflow-hidden rounded-lg border border-border bg-elevated py-1 shadow-lg" role="menu">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              role="menuitem"
              disabled={Boolean(it.off)}
              title={it.off}
              onClick={() => {
                setOpen(false)
                onTool(it.id)
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[12.5px] hover:bg-fg/[0.05] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="text-fg-soft">{it.icon}</span>
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** A strip under the map's top bar while a tool waits for input or shows its result. */
export function ToolStrip({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-elevated/95 px-3 py-2 text-[12.5px] shadow-md backdrop-blur" role="status">
      <span className="flex-1">{children}</span>
      <button type="button" onClick={onClose} className="rounded p-0.5 text-muted hover:text-fg" aria-label="Close tool">
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

export function measureText(tool: MapTool, r: MeasureResult | null, us: boolean): string {
  if (!r || r.points === 0) return tool === 'area' ? 'Click points around the area. Double-click to finish.' : 'Click points along the way. Double-click to finish.'
  if (tool === 'area') return r.points < 3 ? `${r.points} points: keep clicking.` : `Area ${areaText(r.area_m2, us)} · perimeter ${distanceText(r.distance_m, us)}${r.done ? '' : ' (double-click to finish)'}`
  return `Distance ${distanceText(r.distance_m, us)}${r.done ? '' : ' (double-click to finish)'}`
}

/**
 * How results colour the map: the standard ramp, or a palette with classes
 * (natural breaks, quantile…) or a smooth gradient, like the SWMM layer editor.
 */
function ColourStyle({ what, value, onChange, openSeq = 0 }: { what: string; value: Graduated | null; onChange: (g: Graduated | null) => void; openSeq?: number }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (openSeq) setOpen(true)
  }, [openSeq])
  const g = value ?? DEFAULT_GRAD
  const set = (patch: Partial<Graduated>) => onChange({ ...g, ...patch })
  return (
    <div className="rounded-md border border-border">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12px] text-fg-soft hover:text-fg">
        <span className="h-2.5 w-10 shrink-0 rounded-[2px]" style={{ background: value ? rampCss(value.palette, value.reverse) : 'linear-gradient(90deg,#2c7bb6,#00ccbc,#f9d057,#d7191c)' }} />
        <span className="flex-1">{what}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 border-t border-border px-2 py-2 text-[12px]">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={value == null} onChange={(e) => onChange(e.target.checked ? null : g)} className="h-3.5 w-3.5 accent-[var(--color-accent)]" />
            Standard ramp
          </label>
          {value && (
            <>
              <div className="flex items-center gap-2">
                <span className="w-14 shrink-0 text-fg-soft">Ramp</span>
                <RampPicker palette={g.palette} reverse={g.reverse} onChange={set} label={`${what}: ramp`} />
              </div>
              <div className="flex rounded-md bg-fg/[0.05] p-0.5" role="radiogroup" aria-label={`${what}: style`}>
                {(['classes', 'continuous'] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={g.mode === m} onClick={() => set({ mode: m })} className={cn('flex-1 rounded px-2 py-0.5 text-[11.5px]', g.mode === m ? 'bg-elevated font-medium shadow-sm' : 'text-muted')}>
                    {m === 'classes' ? 'Classes' : 'Gradient'}
                  </button>
                ))}
              </div>
              {g.mode === 'classes' && (
                <>
                  <label className="flex items-center gap-2">
                    <span className="w-14 shrink-0 text-fg-soft">Method</span>
                    <select value={g.method} onChange={(e) => set({ method: e.target.value as GradMethod })} className="h-7 min-w-0 flex-1 rounded-md border border-border-strong bg-elevated px-1 text-[12px]" aria-label={`${what}: method`}>
                      {GRAD_METHODS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-14 shrink-0 text-fg-soft">Classes</span>
                    <input type="range" min={2} max={9} value={g.classes} onChange={(e) => set({ classes: Number(e.target.value) })} className="flex-1" aria-label={`${what}: classes`} />
                    <span className="w-4 text-right tabular-nums">{g.classes}</span>
                  </label>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export const DEFAULT_GRAD: Graduated = defaultGraduated('')
