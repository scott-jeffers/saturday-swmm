/**
 * The EPANET network on a MapLibre map: pipes, pumps and valves as lines,
 * junctions, tanks and reservoirs as dots. Results colour them through
 * feature state, so stepping through time never re-tiles the network.
 *
 * Basemaps, terrain shading, 3D terrain and buildings, labels, measuring and
 * the ground readout come from the SWMM map's own engine-neutral tools (listed
 * in isolation.test.ts), used as they are.
 */
import { useEffect, useRef, useState } from 'react'
import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { EpModel } from './inp'
import type { ToLngLat } from './geo'
import { RAMP, type Coloring } from './colors'
import { inPolygon } from './mapShow'
import { emptyStyle, isLightBasemap, type MapBackground } from '../components/map/MapCanvas'
import { syncHillshade, syncTerrain } from '../components/map/layers/terrain'
import { syncTopo } from '../components/map/layers/topo'
import { applyBuildingStyle, buildingMinZoom, buildingPaint, DEFAULT_BUILDING_STYLE } from '../components/map/layers/buildings'
import { MapLabels } from '../components/map/MapLabels'
import { MeasureTool, type MeasureResult } from '../components/map/MeasureTool'
import { groundMetres } from '../components/map/cursorReadout'
import type { EditTool } from './editing'
import { setCurrentMap, getCurrentMap } from '../lib/mapRegistry'
import { followTilt, syncHaze } from '../components/map/layers/haze'
import { PIPE_FLOW_LAYER_ID, PipeFlowLayer } from '../components/map/layers/PipeFlowLayer'
import { syncGisBackgroundLayers } from '../components/map/layers/GisBackgroundLayer'
import { groundSampler } from '../components/map/layers/demSampler'
import { groundAt, hasTerrain } from '../components/map/layers/terrain'
import {
  BRIDGE_FILTER,
  BRIDGES_LAYER,
  BRIDGES_PROBE_LAYER,
  BRIDGES_SOURCE,
  bridgeLinesFromFeatures,
  bridgeMinZoom,
  bridgePaint,
  buildBridges,
  groundPoints,
  linesKey,
  withDrawnGround,
  type BridgeProps,
} from '../components/map/layers/bridges'

/** A layer added with "Add a layer" (the SWMM map's GIS layer shape). */
export type ExtraLayer = Parameters<typeof syncGisBackgroundLayers>[1][number]

export type Selection = { kind: 'node' | 'link'; id: string } | null

export const KIND_COLOR: Record<string, string> = {
  junction: '#2563eb',
  reservoir: '#0891b2',
  tank: '#7c3aed',
  pipe: '#64748b',
  pump: '#ea580c',
  valve: '#16a34a',
}
/** A kind's look, set from the Layers panel (right-click a layer). Size and opacity are multipliers of the default. */
export type KindStyle = { color?: string; size?: number; opacity?: number }
export type KindStyles = Partial<Record<string, KindStyle>>
/** A kind's colour: its style's, else the default. */
export const kindColor = (k: string, st?: KindStyles | null) => st?.[k]?.color || KIND_COLOR[k] || '#64748b'
export const NODE_KINDS = ['junction', 'tank', 'reservoir'] as const
export const LINK_KINDS = ['pipe', 'pump', 'valve'] as const
export type Kind = (typeof NODE_KINDS)[number] | (typeof LINK_KINDS)[number]

export type Basemap = 'none' | 'light' | 'dark' | 'osm' | 'topo' | 'satellite' | 'hybrid'
export const BASEMAPS: [Basemap, string][] = [
  ['none', 'None'],
  ['light', 'Light grey'],
  ['dark', 'Dark grey'],
  ['osm', 'Streets (OpenStreetMap)'],
  ['topo', 'Topo with contours'],
  ['satellite', 'Aerial photo'],
  ['hybrid', 'Aerial with roads'],
]

export type MapTool = 'distance' | 'area' | null
export type Highlight = { nodes: Set<string>; links: Set<string> } | null
export type Focus = { kind: 'node' | 'link'; id: string; seq: number } | null

const HL = '#a21caf'

function background(basemap: Basemap, theme: 'light' | 'dark'): MapBackground {
  return basemap === 'none' ? (theme === 'light' ? 'projected-light' : 'projected') : basemap
}

type Props = {
  model: EpModel
  toLngLat: ToLngLat
  basemap: Basemap
  /** On the earth (lon/lat or a named CRS), not a local plan. */
  placed: boolean
  us: boolean
  theme: 'light' | 'dark'
  /** Per-feature values in feature order (nodes, links), or null to colour by kind. */
  nodeColoring: Coloring | null
  linkColoring: Coloring | null
  nodeValues: Float32Array | null
  linkValues: Float32Array | null
  selected: Selection
  onSelect: (s: Selection) => void
  /** Feature order: the model's nodes and links, as given to the map. */
  nodeOrder: string[]
  linkOrder: string[]
  visible: Record<Kind, boolean>
  labels: boolean
  hillshade: boolean
  terrain3d: boolean
  /** Ground coloured by height under the shading, and how much 3D terrain is stretched (1.5 when left out). */
  relief?: Parameters<typeof syncHillshade>[4]
  exaggeration?: number
  /** The part the height colours are spread over; what's in view when left out. */
  reliefBox?: [number, number, number, number]
  buildings: boolean
  highlight: Highlight
  focus: Focus
  /** Width of the panel floating over the map's right edge (0 when none): zooms and reveals allow for it. */
  rightInset?: number
  tool: MapTool
  onMeasure: (r: MeasureResult | null) => void
  /** Crosshair cursor while the page waits for a node to be picked. */
  picking: boolean
  haze: boolean
  bridges: boolean
  /** Animated arrows along links in the direction of flow, sized by flow. */
  flowArrows: boolean
  /** Signed flows in link order (for the arrows), or null. */
  linkFlows: Float32Array | null
  extraLayers: ExtraLayer[]
  /** The map, once made (for the map buttons, bookmarks and recording). */
  onMap?: (m: MapLibreMap | null) => void
  /** The map fits the network when this changes (a new model or placement), not on every edit. */
  fitKey: string
  /** Editing: the drawing tool, or null when not editing. */
  editTool: EditTool | null
  /** A click while drawing: where, what's under it, and the ground (metres) when terrain is loaded. */
  onEditClick?: (e: EditClick) => void
  /** A node dragged to a new place (select tool while editing). */
  onMoveNode?: (id: string, lngLat: [number, number]) => void
  /** A link being drawn: its points so far (a dashed line follows the pointer from the last). */
  draft: [number, number][] | null
  /** Isolation valves, drawn a little way along their pipe (shown from zoom 14). */
  isoValves?: { at: [number, number]; pipe: string; node: string }[]
  /** Many selected elements ("node:J1", "link:P5"), drawn like the selected one. */
  multi?: Set<string>
  /** Shift or Ctrl click on an element. Shift on a node picks a path to it (the page decides); Ctrl adds or removes one. */
  onToggle?: (s: NonNullable<Selection>, how: 'shift' | 'ctrl') => void
  /** Each kind's colour, size and opacity (Layers panel). */
  kindStyle?: KindStyles
  /** Values as labels: the text for each element (by ID), or null for none. */
  valueText?: { node?: (id: string) => string; link?: (id: string) => string } | null
  /** Filled contour bands under the network (properties.color), or null. */
  contours?: GeoJSON.FeatureCollection | null
  /** A right-click on the map. */
  onContext?: (c: MapContext) => void
  /** Area select: drag a loop on the map; elements inside come back as selection keys.
   * Shift-drag draws a box and Shift+Alt-drag a loop at any time (like the SWMM map). */
  lasso?: boolean
  onLasso?: (keys: string[], add: boolean) => void
  /** Pipe bends to draw as dots (while adding and removing bends). */
  bendDots?: [number, number][] | null
}

/** A right-click on the map: where (pixels in the map), what's under it, and the place. */
export type MapContext = { x: number; y: number; hit: Selection; lngLat: [number, number] }

export type EditClick = { lngLat: [number, number]; node: string | null; link: string | null; ground: number | null }

/** A number that changes only when a value's colour would (null for no value). */
export function colourKey(c: Coloring | null, v: number | null): number {
  if (v == null) return -1e300
  if (!c) return v
  const x = c.abs ? Math.abs(v) : v
  const s = c.scale
  if (s && s.mode !== 'continuous') {
    let k = 0
    for (let i = 1; i < s.edges.length; i++) if (x >= s.edges[i]) k = i
    return k
  }
  const [lo, hi] = s ? [s.edges[0], s.edges[1]] : c.range
  return Math.round(((Math.min(Math.max(x, lo), hi) - lo) / (hi - lo || 1)) * 1024)
}

function colorExpr(c: Coloring | null, fallback: maplibregl.ExpressionSpecification): maplibregl.ExpressionSpecification {
  if (!c) return fallback
  if (c.missing) fallback = ['literal', c.missing] as unknown as maplibregl.ExpressionSpecification
  const has = ['==', ['typeof', ['feature-state', 'v']], 'number']
  const val = c.abs ? ['abs', ['feature-state', 'v']] : ['feature-state', 'v']
  const s = c.scale
  if (s) {
    let e: unknown
    if (s.mode === 'continuous') {
      const [lo, hi] = s.edges
      const stops: (number | string)[] = []
      s.colors.forEach((col, i) => stops.push(lo + ((hi - lo || 1) * i) / (s.colors.length - 1), col))
      e = ['interpolate', ['linear'], val, ...stops]
    } else {
      const parts: (number | string)[] = [s.colors[0]]
      for (let i = 1; i < s.colors.length; i++) parts.push(s.edges[i], s.colors[i])
      e = parts.length > 1 ? ['step', val, ...parts] : ['literal', s.colors[0]]
    }
    return ['case', has, e, fallback] as unknown as maplibregl.ExpressionSpecification
  }
  const [lo, hi] = c.range
  const span = hi - lo || 1
  const stops: (number | string)[] = []
  RAMP.forEach((col, i) => stops.push(lo + (span * i) / (RAMP.length - 1), col))
  const v = c.abs ? ['abs', ['feature-state', 'v']] : ['feature-state', 'v']
  return ['case', ['==', ['typeof', ['feature-state', 'v']], 'number'], ['interpolate', ['linear'], v, ...stops], fallback] as unknown as maplibregl.ExpressionSpecification
}

/**
 * The style is in and the network drawn. (isStyleLoaded() also waits for every
 * tile source, so it stays false while a basemap host is slow or blocked.)
 */
const styleIn = (m: MapLibreMap) => m.isStyleLoaded() || Boolean(m.getLayer('ep-links'))

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

const kindFilter = (kinds: string[]) => ['in', ['get', 'kind'], ['literal', kinds]] as unknown as maplibregl.FilterSpecification

type Geom = { nodeFeatures: GeoJSON.Feature[]; linkFeatures: GeoJSON.Feature[]; markFeatures: GeoJSON.Feature[] }

export function EpanetMap(p: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const ready = useRef(false)
  const latest = useRef(p)
  latest.current = p
  const [styleGen, setStyleGen] = useState(0)
  const [readout, setReadout] = useState<string | null>(null)
  const dragEnd = useRef(0)

  // Create the map once.
  useEffect(() => {
    const m = new maplibregl.Map({
      container: el.current!,
      style: emptyStyle(background(p.basemap, p.theme)),
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: true,
    })
    // Zoom buttons live with the other map buttons on the left (MapButtons), as in SWMM.
    map.current = m
    setCurrentMap(m)
    ;(window as unknown as { __epMap?: MapLibreMap }).__epMap = m
    latest.current.onMap?.(m)
    const clickAt = (point: { x: number; y: number }, lngLat: { lng: number; lat: number }, oe: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
      const e = { point, lngLat }
      const hits = m.queryRenderedFeatures([
        [e.point.x - 6, e.point.y - 6],
        [e.point.x + 6, e.point.y + 6],
      ], { layers: ['ep-nodes', 'ep-links', 'ep-marks'].filter((l) => m.getLayer(l)) })
      const h = hits.find((f) => f.layer.id === 'ep-nodes') ?? hits[0]
      const et = latest.current.editTool
      if (et && et !== 'select') {
        const g = groundMetres(e.lngLat.lng, e.lngLat.lat, m.getZoom(), () => {})
        latest.current.onEditClick?.({
          lngLat: [e.lngLat.lng, e.lngLat.lat],
          node: h && h.layer.id === 'ep-nodes' ? String(h.properties.id) : null,
          link: h && h.layer.id !== 'ep-nodes' ? String(h.properties.id) : null,
          ground: typeof g === 'number' && latest.current.placed ? g : null,
        })
        return
      }
      const hit: Selection = h ? { kind: h.layer.id === 'ep-nodes' ? 'node' : 'link', id: String(h.properties.id) } : null
      if (hit && (oe.shiftKey || oe.ctrlKey || oe.metaKey) && latest.current.onToggle) {
        latest.current.onToggle(hit, oe.ctrlKey || oe.metaKey ? 'ctrl' : 'shift')
        return
      }
      // Shift/Ctrl on empty map keeps the selection.
      if (!hit && (oe.shiftKey || oe.ctrlKey || oe.metaKey)) return
      latest.current.onSelect(hit)
    }
    m.on('click', (e) => {
      if (latest.current.tool) return
      if (Date.now() - dragEnd.current < 250) return
      clickAt(e.point, e.lngLat, e.originalEvent)
    })
    m.on('contextmenu', (e) => {
      if (latest.current.tool || !latest.current.onContext) return
      e.preventDefault()
      const hits = m.queryRenderedFeatures([
        [e.point.x - 6, e.point.y - 6],
        [e.point.x + 6, e.point.y + 6],
      ], { layers: ['ep-nodes', 'ep-links', 'ep-marks'].filter((l) => m.getLayer(l)) })
      const h = hits.find((f) => f.layer.id === 'ep-nodes') ?? hits[0]
      latest.current.onContext({
        x: e.point.x,
        y: e.point.y,
        hit: h ? { kind: h.layer.id === 'ep-nodes' ? 'node' : 'link', id: String(h.properties.id) } : null,
        lngLat: [e.lngLat.lng, e.lngLat.lat],
      })
    })
    // Drag a node to move it (select tool while editing).
    m.on('mousedown', 'ep-nodes', (e) => {
      if (latest.current.editTool !== 'select' || !e.features?.length || e.originalEvent.button !== 0) return
      e.preventDefault()
      const id = String(e.features[0].properties.id)
      const g = geom.current
      if (!g) return
      const nodeF = g.nodeFeatures.find((f) => f.properties!.id === id)
      if (!nodeF) return
      const model = latest.current.model
      const touching = g.linkFeatures.filter((f) => {
        const l = model.links.get(String(f.properties!.id))
        return l && (l.from === id || l.to === id)
      })
      let moved: [number, number] | null = null
      m.getCanvas().style.cursor = 'grabbing'
      const move = (ev: maplibregl.MapMouseEvent) => {
        moved = [ev.lngLat.lng, ev.lngLat.lat]
        ;(nodeF.geometry as GeoJSON.Point).coordinates = moved
        for (const f of touching) {
          const l = model.links.get(String(f.properties!.id))!
          const c = (f.geometry as GeoJSON.LineString).coordinates
          if (l.from === id) c[0] = moved
          if (l.to === id) c[c.length - 1] = moved
        }
        ;(m.getSource('ep-n') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: g.nodeFeatures })
        ;(m.getSource('ep-l') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: g.linkFeatures })
      }
      m.on('mousemove', move)
      m.once('mouseup', () => {
        m.off('mousemove', move)
        m.getCanvas().style.cursor = ''
        if (moved) {
          dragEnd.current = Date.now()
          latest.current.onMoveNode?.(id, moved)
        }
      })
    })
    // The link being drawn follows the pointer.
    m.on('mousemove', (e) => {
      const d = latest.current.draft
      const src = m.getSource('ep-draft') as maplibregl.GeoJSONSource | undefined
      if (!src) return
      src.setData(d && d.length ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [...d, [e.lngLat.lng, e.lngLat.lat]] } } : EMPTY_FC)
    })
    for (const l of ['ep-nodes', 'ep-links', 'ep-marks']) {
      m.on('mouseenter', l, () => {
        if (!latest.current.tool && (!latest.current.editTool || latest.current.editTool === 'select')) m.getCanvas().style.cursor = latest.current.editTool ? 'move' : 'pointer'
      })
      m.on('mouseleave', l, () => {
        if (!latest.current.tool) m.getCanvas().style.cursor = latest.current.picking || (latest.current.editTool && latest.current.editTool !== 'select') ? 'crosshair' : ''
      })
    }
    // Middle mouse button drag pans the map (as on the SWMM map), whatever tool is on.
    const canvas = m.getCanvas()
    let mid: { x: number; y: number } | null = null
    const midDown = (ev: MouseEvent) => {
      if (ev.button !== 1) return
      ev.preventDefault()
      mid = { x: ev.clientX, y: ev.clientY }
      canvas.style.cursor = 'grabbing'
    }
    const midMove = (ev: MouseEvent) => {
      if (!mid) return
      const dx = ev.clientX - mid.x
      const dy = ev.clientY - mid.y
      mid = { x: ev.clientX, y: ev.clientY }
      m.panBy([-dx, -dy], { animate: false })
    }
    const midUp = (ev: MouseEvent) => {
      if (!mid || ev.button !== 1) return
      mid = null
      canvas.style.cursor = latest.current.picking || latest.current.lasso || latest.current.tool ? 'crosshair' : ''
    }
    // No browser auto-scroll (Windows) or paste (Linux) from the middle button over the map.
    const noAuto = (ev: MouseEvent) => ev.button === 1 && ev.preventDefault()
    canvas.addEventListener('mousedown', midDown)
    canvas.addEventListener('auxclick', noAuto)
    window.addEventListener('mousemove', midMove)
    window.addEventListener('mouseup', midUp)

    // Shift-drag: box select; Shift+Alt-drag: a free loop (replaces MapLibre's Shift box zoom, as on the SWMM map).
    // A Shift-click without a drag is a click: on a node, with a node selected, it picks the path between them.
    m.boxZoom.disable()
    const box = m.getCanvasContainer()
    let drag: { start: [number, number]; pts: [number, number][]; free: boolean; add: boolean } | null = null
    const at = (ev: MouseEvent): [number, number] => {
      const r = canvas.getBoundingClientRect()
      return [ev.clientX - r.left, ev.clientY - r.top]
    }
    const rect = (a: [number, number], b: [number, number]): [number, number][] => [a, [b[0], a[1]], b, [a[0], b[1]]]
    const dragMove = (ev: MouseEvent) => {
      if (!drag) return
      const q = at(ev)
      if (drag.free) {
        const lastPt = drag.pts[drag.pts.length - 1]
        if (Math.hypot(q[0] - lastPt[0], q[1] - lastPt[1]) < 4) return
        drag.pts = [...drag.pts, q]
      } else drag.pts = rect(drag.start, q)
      setLoop(drag.pts)
    }
    const dragUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', dragMove)
      window.removeEventListener('mouseup', dragUp)
      if (!drag) return
      const d = drag
      drag = null
      setLoop(null)
      m.dragPan.enable()
      const q = at(ev)
      if (Math.hypot(q[0] - d.start[0], q[1] - d.start[1]) < 4) {
        // Handled here; the map's own click for this press is skipped (dragEnd).
        dragEnd.current = Date.now()
        clickAt({ x: q[0], y: q[1] }, m.unproject(q), { shiftKey: true, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey })
        return
      }
      dragEnd.current = Date.now()
      if (d.pts.length < 3) return
      latest.current.onLasso?.(keysInside(d.pts), d.add)
    }
    const dragDown = (ev: MouseEvent) => {
      const c = latest.current
      if (!ev.shiftKey || ev.button !== 0 || c.tool || c.lasso || !c.onLasso || (c.editTool && c.editTool !== 'select')) return
      ev.preventDefault()
      ev.stopPropagation()
      m.dragPan.disable()
      const s0 = at(ev)
      drag = { start: s0, pts: [s0], free: ev.altKey, add: ev.ctrlKey || ev.metaKey }
      window.addEventListener('mousemove', dragMove)
      window.addEventListener('mouseup', dragUp)
    }
    box.addEventListener('mousedown', dragDown, true)

    // Ground under the pointer, from the same elevation tiles as terrain shading.
    let raf = 0
    let last: maplibregl.LngLat | null = null
    const show = () => {
      raf = 0
      if (!last || !latest.current.placed) return setReadout(null)
      const { lng, lat } = last
      const g = groundMetres(lng, lat, m.getZoom(), () => !raf && (raf = requestAnimationFrame(show)))
      const us = latest.current.us
      const ground = g == null ? (g === undefined ? 'Ground …' : '') : `Ground ${Math.round(us ? g / 0.3048 : g).toLocaleString()} ${us ? 'ft' : 'm'}`
      setReadout([ground, `${lat.toFixed(5)}, ${lng.toFixed(5)}`].filter(Boolean).join(' · '))
    }
    m.on('mousemove', (e) => {
      last = e.lngLat
      if (!raf) raf = requestAnimationFrame(show)
    })
    m.getCanvas().addEventListener('mouseleave', () => {
      last = null
      setReadout(null)
    })
    return () => {
      if (raf) cancelAnimationFrame(raf)
      canvas.removeEventListener('mousedown', midDown)
      canvas.removeEventListener('auxclick', noAuto)
      window.removeEventListener('mousemove', midMove)
      window.removeEventListener('mouseup', midUp)
      box.removeEventListener('mousedown', dragDown, true)
      window.removeEventListener('mousemove', dragMove)
      window.removeEventListener('mouseup', dragUp)
      labels.current?.destroy()
      labels.current = null
      if (getCurrentMap() === m) setCurrentMap(null)
      latest.current.onMap?.(null)
      m.remove()
      map.current = null
      ready.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A scale bar only when the network is placed on the earth (a local plan has no real scale).
  const scale = useRef<maplibregl.ScaleControl | null>(null)
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (p.placed && !scale.current) m.addControl((scale.current = new maplibregl.ScaleControl({ unit: p.us ? 'imperial' : 'metric' })), 'bottom-left')
    if (!p.placed && scale.current) {
      m.removeControl(scale.current)
      scale.current = null
    }
  }, [p.placed, p.us])

  // Network geometry and layers: whenever the model or its placement change.
  const geom = useRef<Geom | null>(null)
  const insetRef = useRef(0)
  insetRef.current = p.rightInset ?? 0
  const focusAt = useRef(0)
  const fitted = useRef<string | null>(null)
  useEffect(() => {
    const m = map.current
    if (!m) return
    ready.current = false
    const { model, toLngLat, nodeOrder, linkOrder } = p
    const nodeFeatures: GeoJSON.Feature[] = []
    nodeOrder.forEach((id, i) => {
      const n = model.nodes.get(id)!
      const xy = model.coords.get(id)
      if (xy) nodeFeatures.push({ type: 'Feature', id: i, properties: { id, kind: n.kind }, geometry: { type: 'Point', coordinates: toLngLat(xy) } })
    })
    const linkFeatures: GeoJSON.Feature[] = []
    const markFeatures: GeoJSON.Feature[] = []
    linkOrder.forEach((id, i) => {
      const l = model.links.get(id)!
      const a = model.coords.get(l.from)
      const b = model.coords.get(l.to)
      if (!a || !b) return
      const pts = [a, ...(model.vertices.get(id) ?? []), b].map(toLngLat)
      linkFeatures.push({ type: 'Feature', id: i, properties: { id, kind: l.kind }, geometry: { type: 'LineString', coordinates: pts } })
      if (l.kind !== 'pipe') {
        const mid = pts[Math.floor((pts.length - 1) / 2)]
        const nxt = pts[Math.floor((pts.length - 1) / 2) + 1]
        markFeatures.push({ type: 'Feature', id: i, properties: { id, kind: l.kind }, geometry: { type: 'Point', coordinates: [(mid[0] + nxt[0]) / 2, (mid[1] + nxt[1]) / 2] } })
      }
    })
    geom.current = { nodeFeatures, linkFeatures, markFeatures }
    if (styleIn(m)) build()
    else m.once('style.load', build)

    // Fit the network the first time it's placed (and when the placement changes), not after edits.
    const pts = nodeFeatures.map((f) => (f.geometry as GeoJSON.Point).coordinates as [number, number])
    if (pts.length && fitted.current !== p.fitKey) {
      fitted.current = p.fitKey
      const b = pts.reduce((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [Infinity, Infinity, -Infinity, -Infinity])
      m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 50, duration: 0, maxZoom: 18 })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.model, p.toLngLat])

  function build() {
    const m = map.current
    const g = geom.current
    if (!m || !g) return
    const { nodeFeatures, linkFeatures, markFeatures } = g
    const fc = (f: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: f })
    for (const l of ['ep-isov', 'ep-draft', 'ep-marks', 'ep-nodes', 'ep-links', 'ep-links-hl', 'ep-links-sel']) if (m.getLayer(l)) m.removeLayer(l)
    for (const s of ['ep-isov', 'ep-n', 'ep-l', 'ep-m', 'ep-draft']) if (m.getSource(s)) m.removeSource(s)
    m.addSource('ep-l', { type: 'geojson', data: fc(linkFeatures) })
    m.addSource('ep-n', { type: 'geojson', data: fc(nodeFeatures) })
    m.addSource('ep-m', { type: 'geojson', data: fc(markFeatures) })
    m.addLayer({
      id: 'ep-links-sel',
      type: 'line',
      source: 'ep-l',
      paint: { 'line-color': '#f59e0b', 'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 9, 0], 'line-opacity': 0.8 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    })
    m.addLayer({
      id: 'ep-links-hl',
      type: 'line',
      source: 'ep-l',
      paint: { 'line-color': HL, 'line-width': ['case', ['boolean', ['feature-state', 'hl'], false], 8, 0], 'line-opacity': 0.55 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    })
    m.addLayer({
      id: 'ep-links',
      type: 'line',
      source: 'ep-l',
      paint: { 'line-color': KIND_COLOR.pipe, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 15, 3.5, 18, 6] },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    })
    m.addLayer({
      id: 'ep-marks',
      type: 'circle',
      source: 'ep-m',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 16, 7],
        'circle-color': ['match', ['get', 'kind'], 'pump', KIND_COLOR.pump, KIND_COLOR.valve],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1.5,
      },
    })
    m.addLayer({
      id: 'ep-nodes',
      type: 'circle',
      source: 'ep-n',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, ['match', ['get', 'kind'], 'junction', 2, 5], 16, ['match', ['get', 'kind'], 'junction', 5, 10]],
        'circle-color': ['match', ['get', 'kind'], 'tank', KIND_COLOR.tank, 'reservoir', KIND_COLOR.reservoir, KIND_COLOR.junction],
        'circle-stroke-color': [
          'case',
          ['boolean', ['feature-state', 'sel'], false],
          '#f59e0b',
          ['boolean', ['feature-state', 'hl'], false],
          HL,
          ['match', ['get', 'kind'], 'junction', 'rgba(255,255,255,0.7)', '#ffffff'],
        ],
        'circle-stroke-width': ['case', ['boolean', ['feature-state', 'sel'], false], 3, ['boolean', ['feature-state', 'hl'], false], 2.5, ['match', ['get', 'kind'], 'junction', 0.8, 2]],
      },
    })
    m.addSource('ep-draft', { type: 'geojson', data: EMPTY_FC })
    m.addLayer({ id: 'ep-draft', type: 'line', source: 'ep-draft', paint: { 'line-color': '#f59e0b', 'line-width': 2.5, 'line-dasharray': [2, 1.5] } })
    ready.current = true
    shown.current = null
    applyColors()
    applyValues()
    applyVisible()
    prevSel.current = null
    applySelection()
    prevHl.current = null
    applyHighlight()
    applyRefs()
    applyLabels()
    if (m.getSource('ep-contours')) {
      if (m.getLayer('ep-contours')) m.removeLayer('ep-contours')
      m.removeSource('ep-contours')
    }
    applyContours()
    if (m.getLayer('ep-bends')) m.removeLayer('ep-bends')
    if (m.getSource('ep-bends')) m.removeSource('ep-bends')
    applyBends()
    applyExtraLayers()
    setStyleGen((n) => n + 1)
  }

  // Basemap / theme: a new style, then the network again.
  const styleKey = `${p.basemap}:${p.theme}`
  const lastStyle = useRef(styleKey)
  useEffect(() => {
    const m = map.current
    if (!m || lastStyle.current === styleKey) return
    lastStyle.current = styleKey
    ready.current = false
    m.once('style.load', build)
    m.setStyle(emptyStyle(background(p.basemap, p.theme)), { diff: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleKey])

  function applyColors() {
    const m = map.current
    if (!m || !ready.current) return
    const { nodeColoring, linkColoring, kindStyle: st } = latest.current
    const kindNode = ['match', ['get', 'kind'], 'tank', kindColor('tank', st), 'reservoir', kindColor('reservoir', st), kindColor('junction', st)] as unknown as maplibregl.ExpressionSpecification
    // Pump and valve lines keep the pipe colour unless their own colour was set.
    const kindLink = ['match', ['get', 'kind'], 'pump', st?.pump?.color || kindColor('pipe', st), 'valve', st?.valve?.color || kindColor('pipe', st), kindColor('pipe', st)] as unknown as maplibregl.ExpressionSpecification
    m.setPaintProperty('ep-nodes', 'circle-color', colorExpr(nodeColoring, kindNode))
    m.setPaintProperty('ep-links', 'line-color', colorExpr(linkColoring, kindLink))
    m.setPaintProperty('ep-marks', 'circle-color', ['match', ['get', 'kind'], 'pump', kindColor('pump', st), kindColor('valve', st)])
    applySizes()
  }
  /** Each kind's size and opacity from the Layers panel (multipliers of the defaults). */
  function applySizes() {
    const m = map.current
    if (!m || !ready.current) return
    const st = latest.current.kindStyle
    const k = (kind: string, what: 'size' | 'opacity') => st?.[kind]?.[what] ?? 1
    const byKind = (base: Record<string, number>, what: 'size' | 'opacity', other: string) => {
      const e: unknown[] = ['match', ['get', 'kind']]
      for (const [kind, v] of Object.entries(base)) if (kind !== other) e.push(kind, v * k(kind, what))
      e.push(base[other] * k(other, what))
      return e as unknown as maplibregl.ExpressionSpecification
    }
    m.setPaintProperty('ep-nodes', 'circle-radius', ['interpolate', ['linear'], ['zoom'], 10, byKind({ junction: 2, tank: 5, reservoir: 5 }, 'size', 'junction'), 16, byKind({ junction: 5, tank: 10, reservoir: 10 }, 'size', 'junction')])
    m.setPaintProperty('ep-nodes', 'circle-opacity', byKind({ junction: 1, tank: 1, reservoir: 1 }, 'opacity', 'junction'))
    m.setPaintProperty('ep-nodes', 'circle-stroke-opacity', byKind({ junction: 1, tank: 1, reservoir: 1 }, 'opacity', 'junction'))
    m.setPaintProperty('ep-links', 'line-width', ['interpolate', ['linear'], ['zoom'], 10, byKind({ pipe: 1.5, pump: 1.5, valve: 1.5 }, 'size', 'pipe'), 15, byKind({ pipe: 3.5, pump: 3.5, valve: 3.5 }, 'size', 'pipe'), 18, byKind({ pipe: 6, pump: 6, valve: 6 }, 'size', 'pipe')])
    m.setPaintProperty('ep-links', 'line-opacity', byKind({ pipe: 1, pump: 1, valve: 1 }, 'opacity', 'pipe'))
    m.setPaintProperty('ep-marks', 'circle-radius', ['interpolate', ['linear'], ['zoom'], 10, byKind({ pump: 3.5, valve: 3.5 }, 'size', 'valve'), 16, byKind({ pump: 7, valve: 7 }, 'size', 'valve')])
    m.setPaintProperty('ep-marks', 'circle-opacity', byKind({ pump: 1, valve: 1 }, 'opacity', 'valve'))
    m.setPaintProperty('ep-marks', 'circle-stroke-opacity', byKind({ pump: 1, valve: 1 }, 'opacity', 'valve'))
  }
  // What was last set per feature, as a colour key: big models only update
  // the features whose colour changes (feature-state on 75k features takes
  // about a second, and most of them don't move a shade between time steps).
  const shown = useRef<{ n: Float64Array; l: Float64Array; nc: Coloring | null; lc: Coloring | null } | null>(null)
  function applyValues() {
    const m = map.current
    if (!m || !ready.current) return
    const { nodeValues, linkValues, nodeOrder, linkOrder, nodeColoring, linkColoring } = latest.current
    // NaN (no value for this element, e.g. a tank in fire flow) draws in its kind's colour.
    const val = (x: number | undefined) => (x != null && Number.isFinite(x) ? x : null)
    let c = shown.current
    if (!c || c.n.length !== nodeOrder.length || c.l.length !== linkOrder.length || c.nc !== nodeColoring || c.lc !== linkColoring)
      c = shown.current = { n: new Float64Array(nodeOrder.length).fill(NaN), l: new Float64Array(linkOrder.length).fill(NaN), nc: nodeColoring, lc: linkColoring }
    const put = (src: 'ep-n' | 'ep-l', keys: Float64Array, values: ArrayLike<number> | null | undefined, col: Coloring | null) => {
      for (let i = 0; i < keys.length; i++) {
        const v = values ? val(values[i]) : null
        const k = colourKey(col, v)
        if (k === keys[i]) continue
        keys[i] = k
        m.setFeatureState({ source: src, id: i }, { v })
      }
    }
    put('ep-n', c.n, nodeValues, nodeColoring)
    put('ep-l', c.l, linkValues, linkColoring)
  }
  function applyVisible() {
    const m = map.current
    if (!m || !ready.current) return
    const v = latest.current.visible
    const nodes = NODE_KINDS.filter((k) => v[k])
    const links = LINK_KINDS.filter((k) => v[k])
    m.setFilter('ep-nodes', kindFilter(nodes))
    for (const l of ['ep-links', 'ep-links-sel', 'ep-links-hl']) m.setFilter(l, kindFilter(links))
    m.setFilter('ep-marks', kindFilter(links))
    applyLabels()
  }
  // Selected elements (the one in the panel and the many selected), as feature indexes.
  const prevSel = useRef<{ n: Set<number>; l: Set<number> } | null>(null)
  function applySelection() {
    const m = map.current
    if (!m || !ready.current) return
    const { selected, multi, nodeOrder, linkOrder } = latest.current
    const nIdx = new Map(nodeOrder.map((id, i) => [id, i]))
    const lIdx = new Map(linkOrder.map((id, i) => [id, i]))
    const n = new Set<number>()
    const l = new Set<number>()
    const add = (kind: 'node' | 'link', id: string) => {
      const i = (kind === 'node' ? nIdx : lIdx).get(id)
      if (i != null) (kind === 'node' ? n : l).add(i)
    }
    if (selected) add(selected.kind, selected.id)
    for (const k of multi ?? []) {
      const c = k.indexOf(':')
      add(k.slice(0, c) as 'node' | 'link', k.slice(c + 1))
    }
    const was = prevSel.current
    for (const i of was?.n ?? []) if (!n.has(i)) m.setFeatureState({ source: 'ep-n', id: i }, { sel: false })
    for (const i of was?.l ?? []) if (!l.has(i)) m.setFeatureState({ source: 'ep-l', id: i }, { sel: false })
    for (const i of n) if (!was?.n.has(i)) m.setFeatureState({ source: 'ep-n', id: i }, { sel: true })
    for (const i of l) if (!was?.l.has(i)) m.setFeatureState({ source: 'ep-l', id: i }, { sel: true })
    prevSel.current = { n, l }
  }
  const prevHl = useRef<{ n: number[]; l: number[] } | null>(null)
  function applyHighlight() {
    const m = map.current
    if (!m || !ready.current) return
    const { highlight, nodeOrder, linkOrder } = latest.current
    for (const i of prevHl.current?.n ?? []) m.setFeatureState({ source: 'ep-n', id: i }, { hl: false })
    for (const i of prevHl.current?.l ?? []) m.setFeatureState({ source: 'ep-l', id: i }, { hl: false })
    const n: number[] = []
    const l: number[] = []
    if (highlight) {
      nodeOrder.forEach((id, i) => highlight.nodes.has(id) && n.push(i))
      linkOrder.forEach((id, i) => highlight.links.has(id) && l.push(i))
    }
    for (const i of n) m.setFeatureState({ source: 'ep-n', id: i }, { hl: true })
    for (const i of l) m.setFeatureState({ source: 'ep-l', id: i }, { hl: true })
    prevHl.current = { n, l }
  }

  // Reference layers: terrain shading, 3D terrain and buildings, and the Topo basemap's own layers.
  const tilted = useRef(false)
  function applyRefs() {
    const m = map.current
    if (!m || !ready.current) return
    const { placed, hillshade, terrain3d, relief, reliefBox, exaggeration, buildings, basemap, theme, us } = latest.current
    const bg = background(basemap, theme)
    const light = isLightBasemap(bg)
    syncTopo(m, placed && basemap === 'topo', 'ep-links-sel', us)
    syncHillshade(m, placed && hillshade, light, undefined, relief, { fixedBox: reliefBox })
    syncTerrain(m, placed && terrain3d, exaggeration ?? 1.5)
    const want3d = placed && (terrain3d || buildings || latest.current.bridges)
    if (placed && buildings) {
      if (!m.getSource('ofm')) m.addSource('ofm', { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors' })
      if (!m.getLayer('buildings-3d')) {
        const before = ['measure-fill'].find((id) => m.getLayer(id))
        m.addLayer(
          { id: 'buildings-3d', type: 'fill-extrusion', source: 'ofm', 'source-layer': 'building', minzoom: buildingMinZoom(DEFAULT_BUILDING_STYLE), paint: buildingPaint(DEFAULT_BUILDING_STYLE, light, false) },
          before,
        )
      } else {
        m.setLayoutProperty('buildings-3d', 'visibility', 'visible')
        applyBuildingStyle(m, 'buildings-3d', DEFAULT_BUILDING_STYLE, light, false)
      }
    } else if (m.getLayer('buildings-3d')) m.setLayoutProperty('buildings-3d', 'visibility', 'none')
    // 3D only reads when tilted: allow tilting while it's on, and tilt once when it's first turned on.
    if (want3d) {
      m.dragRotate.enable()
      if (!tilted.current && m.getPitch() < 20) m.easeTo({ pitch: 55, duration: 700 })
      tilted.current = true
    } else {
      m.dragRotate.disable()
      if (tilted.current) m.easeTo({ pitch: 0, bearing: 0, duration: 500 })
      tilted.current = false
    }
  }

  // Labels: IDs drawn on a canvas over the map once zoomed in (no font tiles needed).
  const labels = useRef<MapLabels | null>(null)
  function applyLabels() {
    const m = map.current
    const g = geom.current
    if (!m || !g) return
    const { labels: ids, valueText, visible, basemap, theme } = latest.current
    const on = ids || Boolean(valueText)
    if (!on) {
      labels.current?.destroy()
      labels.current = null
      return
    }
    if (!labels.current) labels.current = new MapLabels(m)
    labels.current.setLight(isLightBasemap(background(basemap, theme)))
    const fc = (f: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: f.filter((x) => visible[x.properties!.kind as Kind]) })
    const text = (vt?: (id: string) => string) => (pr: Record<string, unknown>) => {
      const id = String(pr.id ?? '')
      const v = vt ? vt(id) : ''
      return ids && v ? `${id} · ${v}` : ids ? id : v
    }
    labels.current.setData(fc(g.nodeFeatures), fc(g.linkFeatures), { node: text(valueText?.node), link: text(valueText?.link) })
  }

  useEffect(applyColors, [p.nodeColoring, p.linkColoring, p.kindStyle])
  useEffect(applyValues, [p.nodeValues, p.linkValues])
  useEffect(applySelection, [p.selected, p.multi])
  useEffect(applyVisible, [p.visible])
  useEffect(applyHighlight, [p.highlight])
  useEffect(applyRefs, [p.placed, p.hillshade, p.terrain3d, p.relief, p.exaggeration, p.buildings, p.bridges, p.us])
  useEffect(applyLabels, [p.labels, p.valueText])

  // Contour bands of node values, under the pipes.
  function applyContours() {
    const m = map.current
    if (!m || !ready.current) return
    const fc = latest.current.contours
    const src = m.getSource('ep-contours') as maplibregl.GeoJSONSource | undefined
    if (!fc) {
      if (m.getLayer('ep-contours')) m.setLayoutProperty('ep-contours', 'visibility', 'none')
      return
    }
    if (src) src.setData(fc)
    else m.addSource('ep-contours', { type: 'geojson', data: fc })
    if (!m.getLayer('ep-contours'))
      m.addLayer({ id: 'ep-contours', type: 'fill', source: 'ep-contours', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.28, 'fill-antialias': false } }, 'ep-links-sel')
    else m.setLayoutProperty('ep-contours', 'visibility', 'visible')
  }
  useEffect(applyContours, [p.contours])

  // Bends, as dots, while editing them.
  function applyBends() {
    const m = map.current
    if (!m || !ready.current) return
    const pts = latest.current.bendDots
    const fc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: (pts ?? []).map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })) }
    const src = m.getSource('ep-bends') as maplibregl.GeoJSONSource | undefined
    if (src) src.setData(fc)
    else m.addSource('ep-bends', { type: 'geojson', data: fc })
    if (!m.getLayer('ep-bends')) m.addLayer({ id: 'ep-bends', type: 'circle', source: 'ep-bends', paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': '#f59e0b', 'circle-stroke-width': 2 } })
  }
  useEffect(applyBends, [p.bendDots])

  // Area select: draw a loop with the mouse; what's inside is selected (Shift adds to it).
  const [loop, setLoop] = useState<[number, number][] | null>(null)
  /** Selection keys of the shown nodes (by their point) and links (by their middle) inside a loop of screen points. */
  function keysInside(poly: [number, number][]): string[] {
    const m = map.current
    const g = geom.current
    if (!m || !g) return []
    const { visible } = latest.current
    const inside = (c: number[]) => {
      const q = m.project(c as [number, number])
      return inPolygon([q.x, q.y], poly)
    }
    const keys: string[] = []
    for (const f of g.nodeFeatures) if (visible[f.properties!.kind as Kind] && inside((f.geometry as GeoJSON.Point).coordinates)) keys.push(`node:${f.properties!.id}`)
    for (const f of g.linkFeatures) {
      if (!visible[f.properties!.kind as Kind]) continue
      const cs = (f.geometry as GeoJSON.LineString).coordinates
      const mid = cs[Math.floor((cs.length - 1) / 2)]
      const nxt = cs[Math.floor((cs.length - 1) / 2) + 1] ?? mid
      if (inside([(mid[0] + nxt[0]) / 2, (mid[1] + nxt[1]) / 2])) keys.push(`link:${f.properties!.id}`)
    }
    return keys
  }
  useEffect(() => {
    const m = map.current
    if (!m || !p.lasso) return
    m.dragPan.disable()
    const canvas = m.getCanvas()
    canvas.style.cursor = 'crosshair'
    let pts: [number, number][] | null = null
    let add = false
    const at = (e: MouseEvent): [number, number] => {
      const r = canvas.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }
    const down = (e: MouseEvent) => {
      if (e.button !== 0) return
      pts = [at(e)]
      add = e.shiftKey || e.ctrlKey || e.metaKey
      setLoop(pts)
    }
    const move = (e: MouseEvent) => {
      if (!pts) return
      const q = at(e)
      const last = pts[pts.length - 1]
      if (Math.hypot(q[0] - last[0], q[1] - last[1]) < 4) return
      pts = [...pts, q]
      setLoop(pts)
    }
    const up = () => {
      if (!pts) return
      const poly = pts
      pts = null
      setLoop(null)
      dragEnd.current = Date.now()
      if (poly.length < 3) return
      latest.current.onLasso?.(keysInside(poly), add)
    }
    canvas.addEventListener('mousedown', down)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      canvas.removeEventListener('mousedown', down)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      setLoop(null)
      if (map.current !== m) return
      m.dragPan.enable()
      canvas.style.cursor = ''
    }
  }, [p.lasso])

  // Layers added with "Add a layer": drawn by the SWMM map's own GIS layer code, under the network.
  function applyExtraLayers() {
    const m = map.current
    if (!m || !ready.current) return
    syncGisBackgroundLayers(m, latest.current.extraLayers)
  }
  useEffect(applyExtraLayers, [p.extraLayers])

  // Haze and depth blur (fog in MapLibre, blur bands that follow the tilt).
  const hazeEl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const m = map.current
    if (!m) return
    const light = isLightBasemap(background(p.basemap, p.theme))
    const go = () => syncHaze(m, p.haze, light)
    if (styleIn(m)) go()
    else m.once('style.load', go)
  }, [p.haze, p.basemap, p.theme, styleGen])
  useEffect(() => {
    const m = map.current
    if (!m || !hazeEl.current || !p.haze) return
    return followTilt(m, hazeEl.current)
  }, [p.haze])

  // Flow arrows: the SWMM map's flow-line layer, fed EPANET flows.
  const flowLayer = useRef<PipeFlowLayer | null>(null)
  const flowOn = p.flowArrows && !!p.linkFlows
  useEffect(() => {
    const m = map.current
    if (!m || !flowOn) return
    const layer = new PipeFlowLayer()
    flowLayer.current = layer
    const place = () => {
      if (m.getLayer(PIPE_FLOW_LAYER_ID) || !m.getLayer('ep-marks')) return
      m.addLayer(layer, 'ep-marks')
      feedFlows()
    }
    place()
    m.on('styledata', place)
    return () => {
      flowLayer.current = null
      // On unmount the map is already gone (its effect cleans up first): touching it throws.
      if (map.current !== m) return
      m.off('styledata', place)
      if (m.getLayer(PIPE_FLOW_LAYER_ID)) m.removeLayer(PIPE_FLOW_LAYER_ID)
      flowLayer.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowOn, styleGen])
  function feedFlows() {
    const layer = flowLayer.current
    const g = geom.current
    if (!layer || !g) return
    const { linkFlows, linkOrder, visible, basemap, theme } = latest.current
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: g.linkFeatures.map((f) => ({ ...f, properties: { ...f.properties, link_kind: f.properties!.kind } })),
    }
    // Flow as a share of the largest flow in the run, signed by direction (from → to is positive).
    let max = 0
    if (linkFlows) for (const q of linkFlows) max = Math.max(max, Math.abs(q))
    const idx = new Map(linkOrder.map((id, i) => [id, i]))
    const ratios = new Float32Array(fc.features.length)
    fc.features.forEach((f, i) => {
      const q = linkFlows?.[idx.get(String(f.properties!.id)) ?? -1] ?? 0
      ratios[i] = max > 0 ? Math.max(-1, Math.min(1, (q / max) * 1.6)) : 0
    })
    layer.setPipes(fc)
    layer.setFlows(ratios)
    layer.setKinds(LINK_KINDS.filter((k) => visible[k]))
    layer.setOptions({ light: isLightBasemap(background(basemap, theme)), still: !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches })
  }
  useEffect(feedFlows, [p.linkFlows, p.visible, p.basemap, p.theme, p.model, p.toLngLat])

  // 3D bridges: the SWMM map's bridge builder over OpenFreeMap's bridge lines, on 3DEP-free Terrarium ground.
  useEffect(() => {
    const m = map.current
    if (!m) return
    const on = p.bridges && p.placed
    if (!on) {
      for (const id of [BRIDGES_LAYER, BRIDGES_PROBE_LAYER]) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'none')
      return
    }
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastKey = ''
    let built: GeoJSON.FeatureCollection<GeoJSON.Polygon, BridgeProps> | null = null
    const exag = p.terrain3d ? (p.exaggeration ?? 1.5) : 1
    const push = () => {
      const src = m.getSource(BRIDGES_SOURCE) as maplibregl.GeoJSONSource | undefined
      if (!alive || !built || !src) return
      src.setData(withDrawnGround(built, exag, hasTerrain(m) ? (lng, lat) => groundAt(m, lng, lat) : undefined))
    }
    const rebuild = async () => {
      timer = null
      if (!alive || !m.getSource('ofm') || m.getZoom() < bridgeMinZoom(DEFAULT_BUILDING_STYLE)) return
      const lines = bridgeLinesFromFeatures(m.querySourceFeatures('ofm', { sourceLayer: 'transportation', filter: BRIDGE_FILTER }) as unknown as Parameters<typeof bridgeLinesFromFeatures>[0])
      const key = linesKey(lines)
      if (key === lastKey) return
      const ground = await groundSampler(groundPoints(lines))
      if (!alive) return
      lastKey = key
      built = buildBridges(lines, ground)
      push()
    }
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void rebuild(), 350)
    }
    const onData = (e: { sourceId?: string; tile?: unknown }) => e.sourceId === 'ofm' && e.tile && schedule()
    const setup = () => {
      if (!alive) return
      const light = isLightBasemap(background(latest.current.basemap, latest.current.theme))
      if (!m.getSource('ofm')) m.addSource('ofm', { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors' })
      if (!m.getSource(BRIDGES_SOURCE)) m.addSource(BRIDGES_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      const minzoom = bridgeMinZoom(DEFAULT_BUILDING_STYLE)
      if (!m.getLayer(BRIDGES_PROBE_LAYER)) m.addLayer({ id: BRIDGES_PROBE_LAYER, type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom, filter: BRIDGE_FILTER, paint: { 'line-opacity': 0 } }, 'ep-links-sel')
      else m.setLayoutProperty(BRIDGES_PROBE_LAYER, 'visibility', 'visible')
      const paint = bridgePaint(light, exag)
      if (!m.getLayer(BRIDGES_LAYER)) m.addLayer({ id: BRIDGES_LAYER, type: 'fill-extrusion', source: BRIDGES_SOURCE, minzoom, paint }, m.getLayer('buildings-3d') ? 'buildings-3d' : 'ep-links-sel')
      else {
        m.setLayoutProperty(BRIDGES_LAYER, 'visibility', 'visible')
        for (const [k, v] of Object.entries(paint)) m.setPaintProperty(BRIDGES_LAYER, k, v as never)
      }
      lastKey = ''
      push()
      schedule()
    }
    if (m.getLayer('ep-links-sel')) setup()
    else m.once('idle', setup)
    m.on('sourcedata', onData)
    m.on('moveend', schedule)
    // A basemap change drops the layers with the old style.
    const again = () => m.once('idle', setup)
    m.on('style.load', again)
    if (!tilted.current && m.getPitch() < 20) {
      m.dragRotate.enable()
      m.easeTo({ pitch: 55, duration: 700 })
      tilted.current = true
    }
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      m.off('sourcedata', onData)
      m.off('moveend', schedule)
      m.off('style.load', again)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.bridges, p.placed, p.terrain3d])

  // Zoom to an element (Find, Problems, the table).
  useEffect(() => {
    const m = map.current
    const g = geom.current
    if (!m || !g || !p.focus) return
    const list = p.focus.kind === 'node' ? g.nodeFeatures : g.linkFeatures
    const f = list.find((x) => x.properties!.id === p.focus!.id)
    if (!f) return
    // A floating panel covers the right edge: centre in the part of the map still showing.
    const inset = Math.min(insetRef.current, m.getContainer().clientWidth / 2)
    focusAt.current = Date.now()
    if (f.geometry.type === 'Point') m.easeTo({ center: f.geometry.coordinates as [number, number], zoom: Math.max(m.getZoom(), 16), duration: 600, offset: [-inset / 2, 0] })
    else if (f.geometry.type === 'LineString') {
      const cs = f.geometry.coordinates as [number, number][]
      const b = cs.reduce((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [Infinity, Infinity, -Infinity, -Infinity])
      m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 120, bottom: 120, left: 120, right: 120 + inset }, maxZoom: 17.5, duration: 600 })
    }
  }, [p.focus])

  // A clicked element that the floating panel now covers: pan just far enough to bring it
  // back into the part of the map still showing (as on the SWMM map). Nothing moves when
  // any of it is already in view, and a zoom to the element (above) centres it instead.
  const selKey = p.selected ? `${p.selected.kind}:${p.selected.id}` : ''
  const rightInset = p.rightInset ?? 0
  useEffect(() => {
    const m = map.current
    const g = geom.current
    const sel = p.selected
    if (!m || !g || !sel || rightInset <= 0) return
    if (Date.now() - focusAt.current < 300) return
    const f = (sel.kind === 'node' ? g.nodeFeatures : g.linkFeatures).find((x) => x.properties!.id === sel.id)
    if (!f) return
    const W = m.getContainer().clientWidth
    const H = m.getContainer().clientHeight
    const edge = W - rightInset
    if (edge < 120) return
    const pts = f.geometry.type === 'Point' ? [f.geometry.coordinates as [number, number]] : f.geometry.type === 'LineString' ? (f.geometry.coordinates as [number, number][]) : []
    const xs = pts.map((c) => m.project(c)).filter((q) => q.x >= 0 && q.x <= W && q.y >= 0 && q.y <= H).map((q) => q.x)
    if (!xs.length) return
    const pad = 48
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    if (minX < edge - pad) return
    const dx = Math.min(maxX - (edge - pad), minX - pad)
    if (dx > 0) m.panBy([dx, 0], { duration: 300 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey, rightInset > 0])

  // Measuring: the SWMM map's measure tool, as it is.
  useEffect(() => {
    const m = map.current
    if (!m || !p.tool) return
    const t = new MeasureTool(m, p.tool, (r) => latest.current.onMeasure(r))
    return () => {
      if (map.current === m) t.destroy()
      latest.current.onMeasure(null)
    }
  }, [p.tool, styleGen])

  useEffect(() => {
    const m = map.current
    if (m && !p.tool) m.getCanvas().style.cursor = p.picking || (p.editTool && p.editTool !== 'select') ? 'crosshair' : ''
  }, [p.picking, p.tool, p.editTool])

  // Isolation valves: small bow-tie-ish dark dots near the pipe ends.
  useEffect(() => {
    const m = map.current
    if (!m || !styleIn(m)) return
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: (p.isoValves ?? []).map((v) => ({ type: 'Feature', properties: { pipe: v.pipe, node: v.node }, geometry: { type: 'Point', coordinates: v.at } })),
    }
    const src = m.getSource('ep-isov') as maplibregl.GeoJSONSource | undefined
    if (src) src.setData(fc)
    else {
      m.addSource('ep-isov', { type: 'geojson', data: fc })
      m.addLayer(
        {
          id: 'ep-isov',
          type: 'circle',
          source: 'ep-isov',
          minzoom: 14,
          paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 2.5, 18, 5], 'circle-color': '#111827', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.2 },
        },
        m.getLayer('ep-nodes') ? 'ep-nodes' : undefined,
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.isoValves, styleGen])

  // Clear the dashed line once a link is finished or cancelled.
  useEffect(() => {
    if (!p.draft || !p.draft.length) (map.current?.getSource('ep-draft') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC)
  }, [p.draft])

  // MapLibre makes its container position: relative, so the container fills a positioned wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={el} className="network-map-canvas h-full w-full" data-testid="epanet-map" />
      {p.haze && (
        <div ref={hazeEl} className="map-tiltshift pointer-events-none absolute inset-0 z-[1]" aria-hidden>
          <div className="map-tiltshift-far" />
          <div className="map-tiltshift-near" />
        </div>
      )}
      {loop && loop.length > 1 && (
        <svg className="pointer-events-none absolute inset-0 z-[2] h-full w-full" aria-hidden>
          <polygon points={loop.map((q) => q.join(',')).join(' ')} fill="rgba(245,158,11,0.12)" stroke="#f59e0b" strokeWidth={2} strokeDasharray="5 4" />
        </svg>
      )}
      {readout && (
        <div className="pointer-events-none absolute bottom-9 left-2 z-10 rounded-md border border-border bg-elevated/90 px-2 py-1 font-mono text-[11.5px] tabular-nums text-fg-soft shadow-sm" data-testid="epanet-readout">
          {readout}
        </div>
      )}
    </div>
  )
}
