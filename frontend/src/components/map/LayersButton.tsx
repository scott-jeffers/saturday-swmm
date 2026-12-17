import { ToolbarFit } from '../ui/fit'
import { ChevronRight, CloudFog, Crosshair, Eye, EyeOff, Layers, Mountain, MountainSnow, MousePointerClick, Paintbrush, Waves, PanelLeftClose, RotateCcw, Table2, X } from 'lucide-react'
import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import {
  isStyled,
  STYLE_SWATCHES,
  styleColor,
  styleOpacity,
  styleSize,
  type ElementStyle,
  type MapStyle,
  type StyleKey,
} from '../../lib/mapStyle'
import { Switch } from '../ui'
import { setPref } from '../../lib/prefs'
import { LABEL_OPTIONS, labelPrefKey, type LabelKind } from '../../lib/labelText'
import { useLabelChoices } from '../../lib/labelPrefs'
import type { BasemapMode } from './MapCanvas'
import { BUILDING_COLOURS, BUILDING_DISTANCES, BUILDING_HEIGHTS, type BuildingStyle } from './layers/buildings'
import type { BridgeStyle } from './layers/bridges'
import { TERRAIN_EXAGGERATIONS } from './layers/terrain'
import { RELIEF_RAMPS, rampCssGradient, type ReliefFit, type ReliefRampId } from './layers/colorRelief'
import { ReliefScale } from './ReliefScale'
import { MapContextMenu, type MenuItem } from './MapContextMenu'
import { ColourModeSwitch, defaultGraduated, GraduatedEditor, LIVE_ATTR, type AttrOption } from './GraduatedEditor'

/** What the time bar colours each element type by. */
const LIVE_LABEL: Record<'node' | 'link' | 'subcatchment', string> = { node: 'Depth', link: 'Flow', subcatchment: 'Runoff' }
import type { LegendRow } from '../../lib/graduated'
import type { SurfaceVariable } from '../../lib/surfaceVariables'

/** Little painted previews, so the choice reads at a glance without loading tiles. */
const BACKGROUNDS: { mode: BasemapMode; label: string; swatch: CSSProperties }[] = [
  {
    mode: 'osm',
    label: 'Streets',
    swatch: {
      background:
        'linear-gradient(115deg, transparent 44%, #f6d27a 44% 50%, transparent 50%), linear-gradient(20deg, transparent 58%, #fff 58% 64%, transparent 64%), linear-gradient(160deg, #cfe3c4 0 30%, #eeeae2 30%)',
    },
  },
  {
    mode: 'topo',
    label: 'Topo',
    swatch: {
      background:
        'radial-gradient(ellipse at 30% 35%, transparent 0 18%, #a7825c55 19% 21%, transparent 22% 30%, #a7825c44 31% 33%, transparent 34%), linear-gradient(115deg, transparent 46%, #fff 46% 50%, transparent 50%), linear-gradient(160deg, #d6dfc6 0 35%, #efebe1 35% 75%, #b4c6cd 75%)',
    },
  },
  {
    mode: 'light',
    label: 'Light',
    swatch: {
      background:
        'linear-gradient(115deg, transparent 45%, #fff 45% 51%, transparent 51%), linear-gradient(25deg, transparent 60%, #fff 60% 64%, transparent 64%), #e7e8e4',
    },
  },
  {
    mode: 'dark',
    label: 'Dark',
    swatch: {
      background:
        'linear-gradient(115deg, transparent 45%, #3a3d45 45% 51%, transparent 51%), linear-gradient(25deg, transparent 60%, #2c2f36 60% 64%, transparent 64%), #16171b',
    },
  },
  {
    mode: 'satellite',
    label: 'Satellite',
    swatch: {
      background:
        'radial-gradient(circle at 25% 30%, #5d7a3f 0 22%, transparent 23%), radial-gradient(circle at 75% 70%, #3f5a2d 0 26%, transparent 27%), linear-gradient(115deg, transparent 46%, #b9ad94 46% 50%, transparent 50%), #6b6a4c',
    },
  },
  {
    mode: 'hybrid',
    label: 'Hybrid',
    swatch: {
      background:
        'linear-gradient(20deg, transparent 62%, #f5f0e0 62% 65%, transparent 65%), radial-gradient(circle at 25% 30%, #5d7a3f 0 22%, transparent 23%), radial-gradient(circle at 75% 70%, #3f5a2d 0 26%, transparent 27%), linear-gradient(115deg, transparent 46%, #b9ad94 46% 50%, transparent 50%), #6b6a4c',
    },
  },
  {
    mode: 'projected',
    label: 'None',
    swatch: {
      background:
        'linear-gradient(#ffffff14 1px, transparent 1px) 0 0 / 10px 10px, linear-gradient(90deg, #ffffff14 1px, transparent 1px) 0 0 / 10px 10px, #0b1220',
    },
  },
  { mode: 'custom', label: 'Custom', swatch: {} },
]

type Row = { key: StyleKey; label: string; shape: 'dot' | 'tri' | 'sq' | 'line' | 'area' }
const ROWS: Row[] = [
  { key: 'junction', label: 'Junctions', shape: 'dot' },
  { key: 'outfall', label: 'Outfalls', shape: 'tri' },
  { key: 'storage', label: 'Storage', shape: 'sq' },
  { key: 'conduit', label: 'Conduits', shape: 'line' },
  { key: 'pump', label: 'Pumps', shape: 'line' },
  { key: 'orifice', label: 'Orifices', shape: 'line' },
  { key: 'weir', label: 'Weirs', shape: 'line' },
  { key: 'outlet', label: 'Outlets', shape: 'line' },
  { key: 'subcatchment', label: 'Subcatchments', shape: 'area' },
]

function Glyph({ shape, color, opacity }: { shape: Row['shape']; color: string; opacity: number }) {
  const s = { opacity: Math.max(0.25, opacity) }
  if (shape === 'dot') return <span className="h-2.5 w-2.5 rounded-full ring-1 ring-black/70" style={{ ...s, background: color }} />
  if (shape === 'sq') return <span className="h-2.5 w-2.5 rounded-[1px] ring-1 ring-black/70" style={{ ...s, background: color }} />
  if (shape === 'tri')
    return <span className="h-0 w-0 border-x-[5px] border-b-[9px] border-x-transparent" style={{ ...s, borderBottomColor: color }} />
  if (shape === 'area') return <span className="h-2.5 w-3.5 rounded-[2px] border" style={{ ...s, background: `${color}55`, borderColor: color }} />
  return <span className="h-[3px] w-3.5 rounded-full" style={{ ...s, background: color }} />
}

/** Options for the 3D buildings row: all paint and zoom settings on one layer. */
function BuildingOptions({ style, onChange }: { style: BuildingStyle; onChange: (patch: Partial<BuildingStyle>) => void }) {
  return (
    <div className="mb-2 ml-6 mr-1 mt-0.5 space-y-2.5 rounded-lg bg-fg/[0.035] p-2.5">
      <StyleControls style={style} onChange={onChange} what="Building" />
    </div>
  )
}

/** Options for the bridges row: linked to the 3D buildings' by default, or their own. */
function BridgeOptions({ style, buildings, onChange }: { style: BridgeStyle; buildings?: BuildingStyle; onChange: (patch: Partial<BridgeStyle>) => void }) {
  const linked = style.link && !!buildings
  return (
    <div className="mb-2 ml-6 mr-1 mt-0.5 space-y-2.5 rounded-lg bg-fg/[0.035] p-2.5">
      <label className="flex items-center gap-2 text-[12px] text-fg-soft" title="While on, bridges look the way the 3D buildings are set. Turn off to set them on their own.">
        <input type="checkbox" className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--color-accent)]" checked={style.link} onChange={(e) => onChange({ link: e.target.checked })} />
        Link to 3D buildings
      </label>
      <fieldset disabled={linked} className={cn('m-0 min-w-0 space-y-2.5 border-0 p-0', linked && 'opacity-50')}>
        <StyleControls style={linked ? buildings! : style} onChange={onChange} what="Bridge" />
      </fieldset>
    </div>
  )
}

/** Opacity, draw distance, colour and height: shared by 3D buildings and bridges. */
function StyleControls({ style, onChange, what }: { style: BuildingStyle; onChange: (patch: Partial<BuildingStyle>) => void; what: 'Building' | 'Bridge' }) {
  const seg = (active: boolean) =>
    cn('h-6 flex-1 whitespace-nowrap rounded-md px-1 text-[11.5px]', active ? 'bg-elevated font-medium text-fg shadow-sm ring-1 ring-border' : 'text-fg-soft enabled:hover:text-fg')
  return (
    <>
      <Slider label="Opacity" min={0.1} max={1} step={0.05} value={style.opacity} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => onChange({ opacity: v })} />
      <div className="space-y-1 text-[12px] text-fg-soft">
        <span>Draw distance</span>
        <div className="flex gap-1 rounded-lg bg-fg/[0.05] p-0.5" role="radiogroup" aria-label={what === 'Building' ? 'Draw distance' : 'Bridge draw distance'}>
          {BUILDING_DISTANCES.map((d) => (
            <button key={d.id} type="button" role="radio" aria-checked={style.distance === d.id} title={d.hint} className={seg(style.distance === d.id)} onClick={() => onChange({ distance: d.id })}>
              {d.label}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-1 text-[12px] text-fg-soft">
        <span>Colour</span>
        <div className="flex gap-1 rounded-lg bg-fg/[0.05] p-0.5" role="radiogroup" aria-label={`${what} colour`}>
          {BUILDING_COLOURS.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={style.colour === c.id} className={seg(style.colour === c.id)} onClick={() => onChange({ colour: c.id })}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <label
        className="flex items-center justify-between gap-2 text-[12px] text-fg-soft"
        title={what === 'Building' ? 'Raise buildings in flat towns so they read when tilted' : 'Raise bridge decks higher over the ground so they read when tilted'}
      >
        Height
        <select className="field h-6 w-[58px] px-1 text-[11px]" aria-label={`${what} height`} value={style.height} onChange={(e) => onChange({ height: Number(e.target.value) })}>
          {BUILDING_HEIGHTS.map((h) => (
            <option key={h} value={h}>
              {h}×
            </option>
          ))}
        </select>
      </label>
    </>
  )
}

export type LayersButtonProps = {
  /** Desktop: the button shows and hides the docked panel instead of opening a popover. */
  dock?: { open: boolean; onToggle: () => void }
  /** Opens an element type's attribute table under the map. */
  onOpenTable?: (key: StyleKey) => void
  basemap: BasemapMode
  onBasemap: (b: BasemapMode) => void
  customTiles: string
  onCustomTiles: (url: string) => void
  /** Basemaps that need a world position are pointless without a CRS. */
  hasCrs: boolean
  visible: Record<StyleKey, boolean>
  counts: Partial<Record<StyleKey, number>>
  onToggle: (key: StyleKey) => void
  style: MapStyle
  onStyle: (key: StyleKey, patch: ElementStyle | null) => void
  showLabels: boolean
  onShowLabels: (v: boolean) => void
  show3DBuildings: boolean
  /** Look of the 3D buildings; options show when the row is opened. */
  buildingStyle?: BuildingStyle
  onBuildingStyle?: (patch: Partial<BuildingStyle>) => void
  onShow3DBuildings: (v: boolean) => void
  /** OSM bridges raised into decks over the water; off until turned on. */
  show3DBridges?: boolean
  onShow3DBridges?: (v: boolean) => void
  /** Look of the bridges, or a link to the 3D buildings'; options show when the row is opened. */
  bridgeStyle?: BridgeStyle
  onBridgeStyle?: (patch: Partial<BridgeStyle>) => void
  /** Ground elevation from streamed tiles: shading and 3D terrain, both off until turned on. */
  terrain?: {
    hillshade: boolean
    onHillshade: (v: boolean) => void
    /** Colour ramp for the shading: grey, or the ground coloured by height. */
    ramp?: ReliefRampId
    onRamp?: (v: ReliefRampId) => void
    /** What the colours stretch over: the model's area (fixed) or the view. */
    fit?: ReliefFit
    onFit?: (v: ReliefFit) => void
    /** Heights (m) the colours run over, once known. */
    range?: [number, number] | null
    /** Show heights in feet. */
    feet?: boolean
    relief: boolean
    onRelief: (v: boolean) => void
    /** Distance haze and depth blur when the map is tilted. */
    haze?: boolean
    onHaze?: (v: boolean) => void
    exaggeration: number
    onExaggeration: (v: number) => void
    /** Why 3D terrain can't be on right now (3D pipes), if so. */
    reliefBlocked?: string
  }
  /** In results mode the colours are the results, so colour picking is off. */
  resultsMode: boolean
  /** The 2D surface, when the model has a mesh. */
  surface?: {
    triangles: number
    mesh: boolean
    onMesh: (v: boolean) => void
    depth: boolean
    onDepth: (v: boolean) => void
    /** What the colours show; groundwater choices appear when the run has an aquifer under the mesh. */
    variable?: SurfaceVariable
    variables?: { id: SurfaceVariable; label: string; hint: string }[]
    onVariable?: (v: SurfaceVariable) => void
    hasResults: boolean
    opacity: number
    onOpacity: (v: number) => void
    /** Flood depth drawn as water (ripples, foam, caustics) instead of a colour ramp. */
    waterLook?: boolean
    onWaterLook?: (v: boolean) => void
    /** Water look strength, 0 (default) to 1 (nearly opaque). */
    waterStrength?: number
    onWaterStrength?: (v: number) => void
    /** Depth contour lines over the surface. */
    contours?: boolean
    onContours?: (v: boolean) => void
    /** Velocity arrows (when the run wrote velocities). */
    arrows?: boolean
    onArrows?: (v: boolean) => void
    /** Open mesh edges and their boundary conditions. */
    boundaries?: boolean
    onBoundaries?: (v: boolean) => void
  } | null
  /** HAND floodplain polygons from a DEM flow-accumulation run (app only). */
  floodplain?: { on: boolean; onToggle: (v: boolean) => void; available: boolean; note?: string } | null
  /** Each SWMM layer's element IDs, listed when its row is expanded. */
  elements?: Partial<Record<StyleKey, string[]>>
  /** Select one element on the map (and zoom to it). */
  onPickElement?: (key: StyleKey, id: string) => void
  /** Select every element of a layer and zoom to them. */
  onSelectLayer?: (key: StyleKey) => void
  /** Numeric attributes each element type can be coloured by. */
  attributes?: Record<'node' | 'link' | 'subcatchment', AttrOption[]>
  /** The classes of each layer coloured by an attribute, for the tree. */
  graduatedLegend?: Partial<Record<StyleKey, LegendRow[]>>
  /** Flow lines animated along the pipes and, on a 2D model, over the surface. */
  flow?: {
    on: boolean
    onToggle: (v: boolean) => void
    /** Where they run; offered only when the model has a 2D surface. */
    where?: FlowWhere
    onWhere?: (v: FlowWhere) => void
  }
  /** Background GIS layers (DEMs and vector files), shown at the bottom. */
  gis?: ReactNode
  /** Drawn as a toolbar button (the map's tab bar) instead of over the map. */
  toolbar?: boolean
  /** Toolbar: show the label only on wide screens. */
  compact?: boolean
}

/** Where flow lines run: pipes (1D), the 2D surface, or both. */
export type FlowWhere = 'both' | '1d' | '2d'
const FLOW_WHERE: [FlowWhere, string][] = [
  ['both', 'Pipes + 2D'],
  ['1d', 'Pipes'],
  ['2d', '2D surface'],
]

/** A layer's on/off box, as in desktop GIS. */
function LayerCheck({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => onChange(e.target.checked)}
      className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--color-accent)] disabled:cursor-default disabled:opacity-40"
    />
  )
}

/** A collapsible group heading in the layer tree. */
function Group({ title, open, onToggle, action, children }: { title: string; open: boolean; onToggle: () => void; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-1">
      <div className="flex h-8 items-center gap-1 pr-1">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-1 text-left text-[12px] font-semibold text-fg-soft hover:text-fg">
          <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden />
          {title}
        </button>
        {action}
      </div>
      {open && children}
    </section>
  )
}

const rowClass = 'group flex h-7 items-center gap-2 rounded-md pl-6 pr-1 hover:bg-fg/[0.05]'

/** The layer tree: the SWMM model, then reference layers (GIS files, buildings, floodplain), then the basemap. */
function LayersBody(p: LayersButtonProps) {
  const labelChoice = useLabelChoices()
  const [expanded, setExpanded] = useState<StyleKey | null>(null)
  const [openGroups, setOpenGroups] = useState({ swmm: true, ref: true, base: true })
  const [listed, setListed] = useState<StyleKey | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const openMenu = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }
  const layerMenu = (r: Row): MenuItem[] => {
    const vis = p.visible[r.key]
    return [
      { kind: 'header', label: r.label },
      { label: vis ? 'Hide' : 'Show', icon: vis ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />, onSelect: () => p.onToggle(r.key) },
      { label: 'Style and labels…', icon: <Paintbrush className="h-3.5 w-3.5" />, onSelect: () => setExpanded(r.key) },
      { label: listed === r.key ? 'Hide the element list' : 'List the elements', icon: <ChevronRight className="h-3.5 w-3.5" />, onSelect: () => setListed(listed === r.key ? null : r.key) },
      { kind: 'separator' },
      ...(p.onSelectLayer ? [{ label: 'Select all and zoom to them', icon: <MousePointerClick className="h-3.5 w-3.5" />, onSelect: () => p.onSelectLayer?.(r.key) }] : []),
      ...(p.onOpenTable ? [{ label: 'Open the attribute table', icon: <Table2 className="h-3.5 w-3.5" />, onSelect: () => p.onOpenTable?.(r.key) }] : []),
      ...(isStyled(p.style[r.key]) ? [{ kind: 'separator' as const }, { label: `Reset ${r.label.toLowerCase()} style`, icon: <RotateCcw className="h-3.5 w-3.5" />, onSelect: () => p.onStyle(r.key, null) }] : []),
    ]
  }
  const flip = (k: keyof typeof openGroups) => setOpenGroups((g) => ({ ...g, [k]: !g[k] }))
  const rows = ROWS.filter((r) => (p.counts[r.key] ?? 0) > 0)
  const props = (r: Row) => {
    const st = p.style[r.key]
    const color = styleColor(p.style, r.key)
    const kind = r.key as LabelKind
    const opts = LABEL_OPTIONS[kind]
    const target = r.shape === 'line' ? 'link' : r.shape === 'area' ? 'subcatchment' : 'node'
    const canGrad = r.key !== 'outfall' && r.key !== 'storage'
    const gradOpts = p.attributes?.[target] ?? []
    return (
      <div
        className="relative mb-2 ml-6 mr-1 mt-0.5 space-y-2.5 rounded-lg bg-fg/[0.035] p-2.5"
        onKeyDown={(e) => e.key === 'Escape' && setExpanded(null)}
      >
        <div className="-mb-1 flex items-center justify-between">
          <span className="text-[11px] font-medium text-muted">Style</span>
          <button type="button" aria-label={`Close the ${r.label.toLowerCase()} style`} title="Close (Esc)" onClick={() => setExpanded(null)} className="inline-flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-fg/[0.08] hover:text-fg">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <Slider
          label={r.shape === 'area' ? 'Outline' : 'Size'}
          min={0.4}
          max={2.5}
          step={0.1}
          value={styleSize(p.style, r.key)}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => p.onStyle(r.key, { size: Math.abs(v - 1) < 0.001 ? undefined : v })}
        />
        <Slider
          label="Opacity"
          min={0.1}
          max={1}
          step={0.05}
          value={styleOpacity(p.style, r.key)}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => p.onStyle(r.key, { opacity: v >= 0.999 ? undefined : v })}
        />
        <div className="space-y-2">
          <div className="text-[11px] text-muted">Colour</div>
          {canGrad && (
            <ColourModeSwitch
              mode={st?.colourBy === 'single' ? 'single' : 'graduated'}
              onSingle={() => p.onStyle(r.key, { graduated: undefined, colourBy: 'single' })}
              onGraduated={() => p.onStyle(r.key, { graduated: undefined, colourBy: undefined })}
            />
          )}
          {canGrad && st?.colourBy !== 'single' && (
            <GraduatedEditor
              value={st?.graduated ?? defaultGraduated(LIVE_ATTR)}
              options={gradOpts}
              live={LIVE_LABEL[target]}
              onChange={(g) => p.onStyle(r.key, { graduated: g.attr === LIVE_ATTR ? undefined : g })}
              widths={r.shape === 'line'}
              legend={p.graduatedLegend?.[r.key]}
              unit={gradOpts.find((o) => o.key === st?.graduated?.attr)?.unit}
            />
          )}
          {canGrad && st?.colourBy !== 'single' && !st?.graduated && <div className="text-[11px] text-muted">Colour without results</div>}
          {canGrad && st?.graduated ? null : (
            <div className="flex flex-wrap gap-1.5">
              {STYLE_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  onClick={() => p.onStyle(r.key, { color: c })}
                  className={cn('h-5 w-5 rounded-full ring-1 ring-black/20 transition-transform hover:scale-110', color === c && 'ring-2 ring-accent ring-offset-1 ring-offset-elevated')}
                  style={{ background: c }}
                />
              ))}
            </div>
          )}
        </div>
        {opts && (
          <label className="flex items-center gap-2 text-[11px] text-muted">
            <span className="w-12 shrink-0">Label</span>
            <select className="field h-7 min-w-0 flex-1 py-0 text-[12px]" value={labelChoice[kind]} onChange={(e) => setPref(labelPrefKey(kind), e.target.value)}>
              {opts.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex items-center justify-between">
          {isStyled(st) ? (
            <button type="button" onClick={() => p.onStyle(r.key, null)} className="inline-flex items-center gap-1 text-[11px] text-accent-soft hover:underline">
              <RotateCcw className="h-3 w-3" /> Reset {r.label.toLowerCase()}
            </button>
          ) : (
            <span />
          )}
          <button type="button" onClick={() => setExpanded(null)} className="rounded px-2 py-0.5 text-[11.5px] font-medium text-fg-soft hover:bg-fg/[0.08] hover:text-fg">
            Done
          </button>
        </div>
      </div>
    )
  }
  const sf = p.surface
  const surfaceOpen = expanded === ('surface' as StyleKey)
  const buildingsOpen = expanded === ('buildings' as StyleKey)
  const bridgesOpen = expanded === ('bridges' as StyleKey)
  const backgrounds = BACKGROUNDS.filter((b) => p.hasCrs || b.mode === 'projected' || b.mode === 'custom' || b.mode === p.basemap)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2 text-[12.5px]">
      <ColourByBlock rows={rows} {...p} />
      <Group title="SWMM model" open={openGroups.swmm} onToggle={() => flip('swmm')}>
        <ul className="m-0 list-none p-0">
          {rows.map((r) => {
            const vis = p.visible[r.key]
            const isOpen = expanded === r.key
            return (
              <li key={r.key}>
                <div className={cn(rowClass, 'pl-0', isOpen && 'bg-fg/[0.05]')} onContextMenu={(e) => openMenu(e, layerMenu(r))}>
                  <button
                    type="button"
                    aria-label={`${listed === r.key ? 'Hide' : 'List'} the ${r.label.toLowerCase()}`}
                    aria-expanded={listed === r.key}
                    onClick={() => setListed(listed === r.key ? null : r.key)}
                    className="inline-flex h-5 w-4 shrink-0 items-center justify-center rounded text-muted hover:text-fg"
                  >
                    <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', listed === r.key && 'rotate-90')} />
                  </button>
                  <LayerCheck checked={vis} onChange={() => p.onToggle(r.key)} label={`Show ${r.label}`} />
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    title="Style and labels"
                    onClick={() => setExpanded(isOpen ? null : r.key)}
                    className={cn('flex h-full min-w-0 flex-1 items-center gap-2 text-left', !vis && 'opacity-50')}
                  >
                    <span className="flex w-4 justify-center">
                      <Glyph shape={r.shape} color={styleColor(p.style, r.key)} opacity={styleOpacity(p.style, r.key)} />
                    </span>
                    <span className="flex-1 truncate text-fg-soft">{r.label}</span>
                    {isStyled(p.style[r.key]) && <span className="h-1.5 w-1.5 rounded-full bg-accent" title="Styled" />}
                    <span className="text-[11px] tabular-nums text-muted">{(p.counts[r.key] ?? 0).toLocaleString('en-US')}</span>
                  </button>
                  {p.onOpenTable && (
                    <button
                      type="button"
                      aria-label={`Open the ${r.label} attribute table`}
                      title="Attribute table"
                      onClick={() => p.onOpenTable?.(r.key)}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted opacity-0 hover:bg-fg/[0.08] hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Table2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {isOpen && props(r)}
                {listed === r.key && (
                  <ElementList
                    ids={p.elements?.[r.key] ?? []}
                    label={r.label}
                    onPick={(id) => p.onPickElement?.(r.key, id)}
                    onMenu={(e, id) =>
                      openMenu(e, [
                        { kind: 'header', label: id },
                        { label: 'Select and zoom to it', icon: <Crosshair className="h-3.5 w-3.5" />, onSelect: () => p.onPickElement?.(r.key, id) },
                        ...(p.onOpenTable ? [{ label: 'Open the attribute table', icon: <Table2 className="h-3.5 w-3.5" />, onSelect: () => p.onOpenTable?.(r.key) }] : []),
                      ])
                    }
                    onMore={p.onOpenTable ? () => p.onOpenTable?.(r.key) : undefined}
                  />
                )}
              </li>
            )
          })}
          {sf && (
            <li>
              <div className={rowClass}>
                <LayerCheck
                  checked={sf.mesh || sf.depth}
                  label="Show 2D surface"
                  onChange={(on) => {
                    sf.onMesh(on)
                    sf.onDepth(on && sf.hasResults)
                  }}
                />
                <button type="button" aria-expanded={surfaceOpen} onClick={() => setExpanded(surfaceOpen ? null : ('surface' as StyleKey))} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left">
                  <span className="flex w-4 justify-center">
                    <span className="h-2.5 w-3.5 rounded-[2px]" style={{ background: 'linear-gradient(90deg,#38bdf8,#22c55e,#facc15,#ef4444)', opacity: Math.max(0.3, sf.opacity) }} />
                  </span>
                  <span className="flex-1 truncate text-fg-soft">2D surface</span>
                  <span className="text-[11px] tabular-nums text-muted">{sf.triangles.toLocaleString('en-US')}</span>
                </button>
              </div>
              {surfaceOpen && (
                <div className="mb-2 ml-6 mr-1 mt-0.5 space-y-2.5 rounded-lg bg-fg/[0.035] p-2.5">
                  <Slider label="Opacity" min={0.1} max={1} step={0.05} value={sf.opacity} format={(v) => `${Math.round(v * 100)}%`} onChange={sf.onOpacity} />
                  <label className="flex items-center justify-between gap-2 text-[12px] text-fg-soft">
                    Mesh outline
                    <Switch checked={sf.mesh} onCheckedChange={sf.onMesh} />
                  </label>
                  <label className={cn('flex items-center justify-between gap-2 text-[12px] text-fg-soft', !sf.hasResults && 'opacity-50')}>
                    {(sf.variables?.length ?? 0) > 1 ? 'Results colours' : 'Flood depth'}
                    <Switch checked={sf.depth && sf.hasResults} disabled={!sf.hasResults} onCheckedChange={sf.onDepth} />
                  </label>
                  {sf.hasResults && sf.onVariable && (sf.variables?.length ?? 0) > 1 && (
                    <div className="space-y-1">
                      <label className="block space-y-1 text-[12px] text-fg-soft">
                        <span>Colour by</span>
                        <select
                          className="field h-7 w-full py-0 text-[12px]"
                          value={sf.variable ?? 'depth'}
                          onChange={(e) => sf.onVariable?.(e.target.value as SurfaceVariable)}
                          aria-label="What the 2D surface colours show"
                        >
                          {sf.variables!.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p className="m-0 text-[11px] text-muted">{sf.variables!.find((v) => v.id === (sf.variable ?? 'depth'))?.hint}</p>
                    </div>
                  )}
                  {sf.hasResults && sf.onWaterLook && (sf.variable ?? 'depth') === 'depth' && (
                    <label className="flex items-center justify-between gap-2 text-[12px] text-fg-soft" title="Draw flood depth as calm water: pale in the shallows, slate in deep water, with a fine ripple and a soft waterline. Off shows the depth colour scale.">
                      Water look
                      <Switch checked={Boolean(sf.waterLook)} disabled={!sf.depth} onCheckedChange={sf.onWaterLook} />
                    </label>
                  )}
                  {sf.hasResults && sf.waterLook && sf.depth && sf.onWaterStrength && (sf.variable ?? 'depth') === 'depth' && (
                    <div title="How solid the water looks. Raise it when imagery shows through too much.">
                      <Slider
                        label="Water strength"
                        min={0}
                        max={1}
                        step={0.05}
                        value={sf.waterStrength ?? 0}
                        format={(v) => (v <= 0 ? 'Default' : `+${Math.round(v * 100)}%`)}
                        onChange={sf.onWaterStrength}
                      />
                    </div>
                  )}
                  {sf.hasResults && sf.onContours && (
                    <label className="flex items-center justify-between gap-2 text-[12px] text-fg-soft" title="Lines of equal flood depth at the time on the slider (or the peaks), labelled when you zoom in">
                      Depth contours
                      <Switch checked={Boolean(sf.contours)} disabled={!sf.depth} onCheckedChange={sf.onContours} />
                    </label>
                  )}
                  {sf.hasResults && sf.onArrows && (
                    <label className="flex items-center justify-between gap-2 text-[12px] text-fg-soft" title="Which way the water flows over the ground at the time on the slider; bigger arrows are faster">
                      Velocity arrows
                      <Switch checked={Boolean(sf.arrows)} disabled={!sf.depth} onCheckedChange={sf.onArrows} />
                    </label>
                  )}
                  {!sf.hasResults && <p className="m-0 text-[11px] text-muted">Depths show after a 2D run, in Results.</p>}
                  {sf.onBoundaries && (
                    <label className="flex items-center justify-between gap-2 text-[12px] text-fg-soft" title="Open mesh edges and their boundary conditions; click an edge to edit it">
                      Boundaries
                      <Switch checked={Boolean(sf.boundaries)} onCheckedChange={sf.onBoundaries} />
                    </label>
                  )}
                </div>
              )}
            </li>
          )}
          {p.flow && (p.counts.conduit ?? 0) > 0 && (
            <li>
              <label className={rowClass} title={p.flow.onWhere ? 'Animate flow in the pipes and on the 2D surface' : 'Animate flow along the pipes'}>
                <LayerCheck checked={p.flow.on} onChange={p.flow.onToggle} label="Show flow lines" />
                <span className="flex w-4 justify-center">
                  <Waves className="h-3.5 w-3.5 text-ic-water" />
                </span>
                <span className="flex-1 truncate text-fg-soft">Flow lines</span>
                {p.flow.on && p.flow.onWhere ? (
                  <select
                    className="field h-6 w-[92px] px-1 text-[11px]"
                    aria-label="Where flow lines run"
                    title="Animate flow in the pipes, on the 2D surface, or both"
                    value={p.flow.where ?? 'both'}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => p.flow?.onWhere?.(e.target.value as FlowWhere)}
                  >
                    {FLOW_WHERE.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[11px] text-muted">animated</span>
                )}
              </label>
            </li>
          )}
          <li>
            <label className={rowClass} title="Element labels show when you zoom in. Pick what each type shows in its style options.">
              <LayerCheck checked={p.showLabels} onChange={p.onShowLabels} label="Show labels" />
              <span className="flex w-4 justify-center text-[11px] font-semibold text-muted" aria-hidden>
                Aa
              </span>
              <span className="flex-1 truncate text-fg-soft">Labels</span>
              <span className="text-[11px] text-muted">zoomed in</span>
            </label>
          </li>
        </ul>
      </Group>

      <Group title="Reference layers" open={openGroups.ref} onToggle={() => flip('ref')}>
        <ul className="m-0 list-none p-0">
          <li>
<div className={cn(rowClass, !p.hasCrs && 'opacity-50', buildingsOpen && 'bg-fg/[0.05]')} title={p.hasCrs ? 'Tilt the map to see them' : 'Set the coordinate system first'}>
              <LayerCheck checked={p.show3DBuildings} disabled={!p.hasCrs} onChange={p.onShow3DBuildings} label="Show 3D buildings" />
              <button
                type="button"
                aria-expanded={buildingsOpen}
                disabled={!p.buildingStyle}
                onClick={() => setExpanded(buildingsOpen ? null : ('buildings' as StyleKey))}
                className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="flex w-4 justify-center">
                  <span className="h-2.5 w-2.5 rounded-[1px] bg-fg/30" />
                </span>
                <span className="flex-1 truncate text-fg-soft">3D buildings</span>
              </button>
            </div>
            {buildingsOpen && p.buildingStyle && p.onBuildingStyle && (
              <BuildingOptions style={p.buildingStyle} onChange={p.onBuildingStyle} />
            )}
          </li>
          {p.onShow3DBridges && (
            <li>
              <div
                className={cn(rowClass, 'pl-6', !p.hasCrs && 'opacity-50', bridgesOpen && 'bg-fg/[0.05]')}
                title={
                  p.hasCrs
                    ? 'OpenStreetMap bridges as raised decks, so water shows passing under them. Tilt the map and zoom in to see them. Deck heights come from roadway weirs where the model has them, otherwise they are estimated from the ground at each end.'
                    : 'Set the coordinate system first'
                }
              >
                <LayerCheck checked={!!p.show3DBridges} disabled={!p.hasCrs} onChange={p.onShow3DBridges} label="Show 3D bridges" />
                <button
                  type="button"
                  aria-expanded={bridgesOpen}
                  disabled={!p.bridgeStyle}
                  onClick={() => setExpanded(bridgesOpen ? null : ('bridges' as StyleKey))}
                  className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="flex w-4 justify-center">
                    <span className="h-1 w-3 rounded-[1px] bg-fg/30" />
                  </span>
                  <span className="flex-1 truncate text-fg-soft">Bridges</span>
                  <span className="text-[11px] text-muted">{p.bridgeStyle && !p.bridgeStyle.link ? 'own look' : 'zoomed in'}</span>
                </button>
              </div>
              {bridgesOpen && p.bridgeStyle && p.onBridgeStyle && <BridgeOptions style={p.bridgeStyle} buildings={p.buildingStyle} onChange={p.onBridgeStyle} />}
            </li>
          )}
          {p.terrain && (
            <>
              <li>
                <label className={cn(rowClass, !p.hasCrs && 'opacity-50')} title={p.hasCrs ? 'Shaded relief of the ground, like a terrain map' : 'Set the coordinate system first'}>
                  <LayerCheck checked={p.terrain.hillshade} disabled={!p.hasCrs} onChange={p.terrain.onHillshade} label="Show terrain shading" />
                  <span className="flex w-4 justify-center">
                    <Mountain className="h-3.5 w-3.5 text-muted" aria-hidden />
                  </span>
                  <span className="flex-1 truncate text-fg-soft">Terrain shading</span>
                  {p.terrain.hillshade && p.hasCrs && p.terrain.onRamp && (
                    <select
                      className="field h-6 w-[92px] px-1 text-[11px]"
                      aria-label="Terrain shading colours"
                      title="Colour the ground by height"
                      value={p.terrain.ramp ?? 'grey'}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => p.terrain?.onRamp?.(e.target.value as ReliefRampId)}
                    >
                      {RELIEF_RAMPS.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
                {p.terrain.hillshade && p.hasCrs && p.terrain.ramp && p.terrain.ramp !== 'grey' && (
                  <div className="mb-2 ml-6 mr-1 mt-0.5 space-y-2 rounded-lg bg-fg/[0.035] p-2.5">
                    <ReliefScale gradient={rampCssGradient(p.terrain.ramp)} range={p.terrain.range ?? null} feet={!!p.terrain.feet} fit={p.terrain.fit ?? 'model'} />
                    {p.terrain.onFit && (
                      <div className="flex gap-1 rounded-lg bg-fg/[0.05] p-0.5" role="radiogroup" aria-label="Terrain colour scale">
                        {(
                          [
                            ['model', 'Model area', "Colours fixed over the model's lowest to highest ground"],
                            ['view', 'Fit to view', 'Colours stretch over the heights in view, and again after a big move'],
                          ] as const
                        ).map(([id, label, hint]) => {
                          const on = (p.terrain?.fit ?? 'model') === id
                          return (
                            <button
                              key={id}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              title={hint}
                              onClick={() => p.terrain?.onFit?.(id)}
                              className={cn('h-6 flex-1 whitespace-nowrap rounded-md px-1 text-[11.5px]', on ? 'bg-elevated font-medium text-fg shadow-sm ring-1 ring-border' : 'text-fg-soft hover:text-fg')}
                            >
                              {label}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </li>
              <li>
                <label
                  className={cn(rowClass, (!p.hasCrs || p.terrain.reliefBlocked) && 'opacity-50')}
                  title={!p.hasCrs ? 'Set the coordinate system first' : p.terrain.reliefBlocked ?? 'Tilt the map to see the ground rise'}
                >
                  <LayerCheck checked={p.terrain.relief} disabled={!p.hasCrs} onChange={p.terrain.onRelief} label="Show 3D terrain" />
                  <span className="flex w-4 justify-center">
                    <MountainSnow className="h-3.5 w-3.5 text-muted" aria-hidden />
                  </span>
                  <span className="flex-1 truncate text-fg-soft">3D terrain</span>
                  {p.terrain.relief && !p.terrain.reliefBlocked && (
                    <select
                      className="field h-6 w-[58px] px-1 text-[11px]"
                      aria-label="Terrain height"
                      title="Height: flat towns read better a little raised"
                      value={p.terrain.exaggeration}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => p.terrain?.onExaggeration(Number(e.target.value))}
                    >
                      {TERRAIN_EXAGGERATIONS.map((x) => (
                        <option key={x} value={x}>
                          {x}×
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              </li>
              {p.terrain.onHaze && (
                <li>
                  <label className={rowClass} title="Fog toward the horizon and a soft blur at the top and bottom of a tilted map">
                    <LayerCheck checked={Boolean(p.terrain.haze)} onChange={p.terrain.onHaze} label="Show haze and depth blur" />
                    <span className="flex w-4 justify-center">
                      <CloudFog className="h-3.5 w-3.5 text-muted" aria-hidden />
                    </span>
                    <span className="flex-1 truncate text-fg-soft">Haze and depth blur</span>
                  </label>
                </li>
              )}
            </>
          )}
          {p.floodplain?.available && (
            <li>
              <label className={rowClass} title="HAND floodplain polygons from the DEM flow-accumulation run">
                <LayerCheck checked={p.floodplain.on} onChange={p.floodplain.onToggle} label="Show floodplain" />
                <span className="flex w-4 justify-center">
                  <span className="h-2.5 w-3.5 rounded-[2px] border border-sky-400 bg-sky-400/30" />
                </span>
                <span className="flex-1 truncate text-fg-soft">Floodplain</span>
              </label>
            </li>
          )}
        </ul>
        {p.gis && <div className="pl-6 pr-1 pt-1">{p.gis}</div>}
      </Group>

      <Group title="Basemap" open={openGroups.base} onToggle={() => flip('base')}>
        <div className="pl-6 pr-1">
          <select className="field h-7 w-full text-[12px]" aria-label="Basemap" value={p.basemap} onChange={(e) => p.onBasemap(e.target.value as BasemapMode)}>
            {backgrounds.map((b) => (
              <option key={b.mode} value={b.mode}>
                {b.mode === 'projected' ? 'None (grid)' : b.mode === 'custom' ? 'Custom tiles…' : b.label}
              </option>
            ))}
          </select>
          {!p.hasCrs && <p className="m-0 mt-1 text-[11px] text-muted">Set the coordinate system to use street and satellite maps.</p>}
          {p.basemap === 'custom' && (
            <input
              className="field mt-2 h-7 w-full font-mono text-[11px]"
              aria-label="Custom tile URL"
              defaultValue={p.customTiles}
              placeholder="https://tile.example.com/{z}/{x}/{y}.png"
              onBlur={(e) => p.onCustomTiles(e.target.value.trim())}
              onKeyDown={(e) => e.key === 'Enter' && p.onCustomTiles((e.target as HTMLInputElement).value.trim())}
            />
          )}
        </div>
      </Group>
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

const LIST_MAX = 300

/** The elements of one SWMM layer, under its row: click one to select it on the map. */
function ElementList({ ids, label, onPick, onMenu, onMore }: { ids: string[]; label: string; onPick: (id: string) => void; onMenu: (e: React.MouseEvent, id: string) => void; onMore?: () => void }) {
  const [q, setQ] = useState('')
  const shown = (q ? ids.filter((id) => id.toLowerCase().includes(q.toLowerCase())) : ids).slice(0, LIST_MAX)
  return (
    <div className="mb-1 ml-9 mr-1">
      {ids.length > 12 && (
        <input className="field mb-1 h-6 w-full text-[11.5px]" placeholder={`Find in ${label.toLowerCase()}…`} aria-label={`Find in ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} />
      )}
      <ul className="m-0 max-h-56 list-none overflow-y-auto border-l border-border p-0 pl-1">
        {shown.map((id) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => onPick(id)}
              onContextMenu={(e) => onMenu(e, id)}
              className="block h-6 w-full truncate rounded px-1.5 text-left font-mono text-[11.5px] text-fg-soft hover:bg-fg/[0.06] hover:text-fg"
              title={`Select ${id} on the map`}
            >
              {id}
            </button>
          </li>
        ))}
      </ul>
      {(q ? ids.filter((id) => id.toLowerCase().includes(q.toLowerCase())).length : ids.length) > LIST_MAX && (
        <button type="button" onClick={onMore} className="mt-0.5 px-1.5 text-[11px] text-accent-soft hover:underline">
          More in the attribute table…
        </button>
      )}
    </div>
  )
}

/** Layers as a panel docked on the left of the map, the way GIS tools show them. */
export function LayersDock(p: LayersButtonProps & { onClose: () => void }) {
  return (
    <aside aria-label="Layers" className="print-hidden flex h-full w-[260px] shrink-0 flex-col border-r border-border bg-elevated max-md:hidden">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border pl-3 pr-1.5">
        <h2 className="m-0 flex-1 text-[13px] font-semibold">Layers</h2>
        <button type="button" onClick={p.onClose} aria-label="Hide the layers panel" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg">
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>
      <LayersBody {...p} />
    </aside>
  )
}

/** The Layers panel folded away: a thin strip on the left that brings it back. */
export function LayersRail({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="print-hidden flex h-full w-9 shrink-0 flex-col items-center border-r border-border bg-elevated pt-1.5 max-md:hidden">
      <button type="button" onClick={onOpen} aria-label="Show the layers panel" title="Layers" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg">
        <Layers className="h-4 w-4 text-ic-land" />
      </button>
    </div>
  )
}

export function LayersButton(p: LayersButtonProps) {
  const squeezed = useContext(ToolbarFit) >= 1
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => {
      const t = e.target as Element
      // A dialog opened from inside (e.g. a GIS layer's CRS question) is not "outside".
      if (t.closest?.('[role="dialog"],[role="alertdialog"],[data-radix-popper-content-wrapper]') && !root.current?.contains(t)) return
      if (root.current && !root.current.contains(t)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  return (
    <div ref={root} className="pointer-events-auto relative">
      <button
        type="button"
        aria-expanded={p.dock ? p.dock.open : open}
        aria-label="Layers"
        title={p.dock ? (p.dock.open ? 'Hide the layers panel' : 'Show the layers panel') : 'Layers: background, visibility and style'}
        onClick={() => (p.dock ? p.dock.onToggle() : setOpen((v) => !v))}
        className={
          p.toolbar
            ? cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] transition-colors',
                (p.dock ? p.dock.open : open) ? 'bg-accent/15 font-medium text-accent-soft' : 'text-fg-soft hover:bg-fg/[0.06] hover:text-fg',
              )
            : cn(
                'inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium shadow-[var(--shadow-panel)] backdrop-blur transition-colors',
                open ? 'border-accent/60 bg-elevated text-fg' : 'border-border bg-elevated/95 text-fg-soft hover:text-fg',
              )
        }
      >
        <Layers className={p.toolbar ? 'h-3.5 w-3.5' : 'h-4 w-4 text-ic-land'} />
        {p.toolbar ? !squeezed && <span className={p.compact ? 'hidden 2xl:inline' : 'hidden lg:inline'}>Layers</span> : 'Layers'}
      </button>

      {open && !p.dock && (
        <div
          role="dialog"
          aria-label="Layers"
          className={cn(
            'absolute right-0 z-40 flex max-h-[min(680px,calc(100vh-10rem))] w-[300px] flex-col overflow-hidden rounded-xl border border-border bg-elevated shadow-[var(--shadow-panel)]',
            p.toolbar ? 'top-9' : 'top-11',
            // Phones: the tab bar scrolls, so the panel floats over the map instead.
            'max-md:fixed max-md:inset-x-2 max-md:top-[7.5rem] max-md:w-auto max-md:max-h-[calc(100vh-9rem)]',
          )}
        >
          <LayersBody {...p} />
        </div>
      )}
    </div>
  )
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (v: number) => string
  onChange: (v: number) => void
}) {
  return (
    <label className="block">
      <span className="mb-0.5 flex justify-between text-[11px] text-muted">
        {label}
        <span className="tabular-nums text-fg-soft">{format(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer accent-[var(--color-accent)]"
      />
    </label>
  )
}

type ColourTarget = 'node' | 'link' | 'subcatchment'
const targetOf = (r: Row): ColourTarget => (r.shape === 'line' ? 'link' : r.shape === 'area' ? 'subcatchment' : 'node')
const COLOUR_TARGETS: [ColourTarget, string][] = [
  ['node', 'Nodes'],
  ['link', 'Links'],
  ['subcatchment', 'Areas'],
]

/**
 * "Colour by" at the top of Layers, as the EPANET viewer has it: one choice for all
 * node layers, all link layers and the subcatchments. Each layer's own style (in its
 * fold-out) can still differ; the box then says "Mixed".
 */
function ColourByBlock(p: LayersButtonProps & { rows: Row[] }) {
  const choiceOf = (r: Row) => {
    const st = p.style[r.key]
    return st?.colourBy === 'single' ? 'single' : st?.graduated ? st.graduated.attr : LIVE_ATTR
  }
  const shown = COLOUR_TARGETS.map(([t, label]) => ({ t, label, rows: p.rows.filter((r) => targetOf(r) === t && r.key !== 'outfall' && r.key !== 'storage') })).filter((x) => x.rows.length)
  if (!shown.length) return null
  const set = (rows: Row[], v: string) => {
    for (const r of rows) {
      const st = p.style[r.key]
      if (v === 'single') p.onStyle(r.key, { graduated: undefined, colourBy: 'single' })
      else if (v === LIVE_ATTR) p.onStyle(r.key, { graduated: undefined, colourBy: undefined })
      else p.onStyle(r.key, { colourBy: undefined, graduated: { ...(st?.graduated ?? defaultGraduated(v)), attr: v } })
    }
  }
  return (
    <section className="mb-2 space-y-1.5 border-b border-border px-1.5 pb-2.5" data-testid="layers-colour-by">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Colour by</div>
      {shown.map(({ t, label, rows }) => {
        const choices = [...new Set(rows.map(choiceOf))]
        const value = choices.length === 1 ? choices[0] : 'mixed'
        const opts = p.attributes?.[t] ?? []
        return (
          <label key={t} className="flex items-center gap-2 text-[12.5px] text-fg-soft">
            <span className="w-12 shrink-0">{label}</span>
            <select className="field h-7 min-w-0 flex-1 py-0 text-[12px]" value={value} onChange={(e) => set(rows, e.target.value)} aria-label={`Colour ${label.toLowerCase()} by`}>
              {value === 'mixed' && (
                <option value="mixed" disabled>
                  Mixed (set per layer)
                </option>
              )}
              <option value={LIVE_ATTR}>{LIVE_LABEL[t]} (results)</option>
              <option value="single">Type colour</option>
              {opts.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                  {o.unit ? ` (${o.unit})` : ''}
                </option>
              ))}
            </select>
          </label>
        )
      })}
    </section>
  )
}
