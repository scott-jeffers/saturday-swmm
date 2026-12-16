/**
 * The EPANET network on a MapLibre map: pipes, pumps and valves as lines,
 * junctions, tanks and reservoirs as dots. Results colour them through
 * feature state, so stepping through time never re-tiles the network.
 */
import { useEffect, useRef } from 'react'
import maplibregl, { type Map as MapLibreMap, type StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { EpModel } from './inp'
import type { ToLngLat } from './geo'
import { RAMP, type Coloring } from './colors'

export type Selection = { kind: 'node' | 'link'; id: string } | null

export const KIND_COLOR: Record<string, string> = {
  junction: '#2563eb',
  reservoir: '#0891b2',
  tank: '#7c3aed',
  pipe: '#64748b',
  pump: '#ea580c',
  valve: '#16a34a',
}

const AERIAL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const GREY = (t: 'light' | 'dark') =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${t === 'light' ? 'Light' : 'Dark'}_Gray_Base/MapServer/tile/{z}/{y}/{x}`

export type Basemap = 'none' | 'streets' | 'aerial'

function style(basemap: Basemap, theme: 'light' | 'dark'): StyleSpecification {
  const bg = theme === 'light' ? '#eef1f5' : '#0b1220'
  const sources: StyleSpecification['sources'] = {}
  const layers: StyleSpecification['layers'] = [{ id: 'bg', type: 'background', paint: { 'background-color': bg } }]
  if (basemap !== 'none') {
    sources.base = { type: 'raster', tiles: [basemap === 'aerial' ? AERIAL : GREY(theme)], tileSize: 256, maxzoom: basemap === 'aerial' ? 19 : 16, attribution: '© Esri' }
    layers.push({ id: 'base', type: 'raster', source: 'base' })
  }
  return { version: 8, sources, layers }
}

type Props = {
  model: EpModel
  toLngLat: ToLngLat
  basemap: Basemap
  /** On the earth (lon/lat or a named CRS), not a local plan. */
  placed: boolean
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
}

function colorExpr(c: Coloring | null, fallback: maplibregl.ExpressionSpecification): maplibregl.ExpressionSpecification {
  if (!c) return fallback
  const [lo, hi] = c.range
  const span = hi - lo || 1
  const stops: (number | string)[] = []
  RAMP.forEach((col, i) => stops.push(lo + (span * i) / (RAMP.length - 1), col))
  const v = c.abs ? ['abs', ['feature-state', 'v']] : ['feature-state', 'v']
  return ['case', ['==', ['typeof', ['feature-state', 'v']], 'number'], ['interpolate', ['linear'], v, ...stops], fallback] as unknown as maplibregl.ExpressionSpecification
}

export function EpanetMap(p: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const ready = useRef(false)
  const latest = useRef(p)
  latest.current = p

  // Create the map once.
  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style: style(p.basemap, p.theme), attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false })
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    map.current = m
    ;(window as unknown as { __epMap?: MapLibreMap }).__epMap = m
    m.on('click', (e) => {
      const hits = m.queryRenderedFeatures([
        [e.point.x - 6, e.point.y - 6],
        [e.point.x + 6, e.point.y + 6],
      ], { layers: ['ep-nodes', 'ep-links', 'ep-marks'].filter((l) => m.getLayer(l)) })
      const h = hits.find((f) => f.layer.id === 'ep-nodes') ?? hits[0]
      latest.current.onSelect(h ? { kind: h.layer.id === 'ep-nodes' ? 'node' : 'link', id: String(h.properties.id) } : null)
    })
    for (const l of ['ep-nodes', 'ep-links', 'ep-marks']) {
      m.on('mouseenter', l, () => (m.getCanvas().style.cursor = 'pointer'))
      m.on('mouseleave', l, () => (m.getCanvas().style.cursor = ''))
    }
    return () => {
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
    if (p.placed && !scale.current) m.addControl((scale.current = new maplibregl.ScaleControl({ unit: 'imperial' })), 'bottom-left')
    if (!p.placed && scale.current) {
      m.removeControl(scale.current)
      scale.current = null
    }
  }, [p.placed])

  // Network geometry and layers: whenever the model or its placement change.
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
    if (m.isStyleLoaded()) build()
    else m.once('style.load', build)

    // Fit the network the first time it's placed (and when the placement changes).
    const pts = nodeFeatures.map((f) => (f.geometry as GeoJSON.Point).coordinates as [number, number])
    if (pts.length) {
      const b = pts.reduce((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [Infinity, Infinity, -Infinity, -Infinity])
      m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 50, duration: 0, maxZoom: 18 })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.model, p.toLngLat])

  const geom = useRef<{ nodeFeatures: GeoJSON.Feature[]; linkFeatures: GeoJSON.Feature[]; markFeatures: GeoJSON.Feature[] } | null>(null)
  function build() {
      const m = map.current
      const g = geom.current
      if (!m || !g) return
      const { nodeFeatures, linkFeatures, markFeatures } = g
      const fc = (f: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: f })
      for (const l of ['ep-marks', 'ep-nodes', 'ep-links-sel', 'ep-links']) if (m.getLayer(l)) m.removeLayer(l)
      for (const s of ['ep-n', 'ep-l', 'ep-m']) if (m.getSource(s)) m.removeSource(s)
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
          'circle-stroke-color': ['case', ['boolean', ['feature-state', 'sel'], false], '#f59e0b', ['match', ['get', 'kind'], 'junction', 'rgba(255,255,255,0.7)', '#ffffff']],
          'circle-stroke-width': ['case', ['boolean', ['feature-state', 'sel'], false], 3, ['match', ['get', 'kind'], 'junction', 0.8, 2]],
        },
      })
      ready.current = true
      applyColors()
      applyValues()
      prevSel.current = null
      applySelection(null)
      prevSel.current = latest.current.selected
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
    m.setStyle(style(p.basemap, p.theme), { diff: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleKey])

  function applyColors() {
    const m = map.current
    if (!m || !ready.current) return
    const { nodeColoring, linkColoring } = latest.current
    const kindNode: maplibregl.ExpressionSpecification = ['match', ['get', 'kind'], 'tank', KIND_COLOR.tank, 'reservoir', KIND_COLOR.reservoir, KIND_COLOR.junction]
    m.setPaintProperty('ep-nodes', 'circle-color', colorExpr(nodeColoring, kindNode))
    m.setPaintProperty('ep-links', 'line-color', colorExpr(linkColoring, ['literal', KIND_COLOR.pipe] as unknown as maplibregl.ExpressionSpecification))
  }
  function applyValues() {
    const m = map.current
    if (!m || !ready.current) return
    const { nodeValues, linkValues, nodeOrder, linkOrder } = latest.current
    for (let i = 0; i < nodeOrder.length; i++) m.setFeatureState({ source: 'ep-n', id: i }, { v: nodeValues ? nodeValues[i] : null })
    for (let i = 0; i < linkOrder.length; i++) m.setFeatureState({ source: 'ep-l', id: i }, { v: linkValues ? linkValues[i] : null })
  }
  const prevSel = useRef<Selection>(null)
  function applySelection(prev: Selection) {
    const m = map.current
    if (!m || !ready.current) return
    const { selected, nodeOrder, linkOrder } = latest.current
    const fid = (s: Selection) => (s ? (s.kind === 'node' ? nodeOrder : linkOrder).indexOf(s.id) : -1)
    if (prev && fid(prev) >= 0) m.setFeatureState({ source: prev.kind === 'node' ? 'ep-n' : 'ep-l', id: fid(prev) }, { sel: false })
    if (selected && fid(selected) >= 0) m.setFeatureState({ source: selected.kind === 'node' ? 'ep-n' : 'ep-l', id: fid(selected) }, { sel: true })
  }

  useEffect(applyColors, [p.nodeColoring, p.linkColoring])
  useEffect(applyValues, [p.nodeValues, p.linkValues])
  useEffect(() => {
    applySelection(prevSel.current)
    prevSel.current = p.selected
  }, [p.selected])

  // MapLibre makes its container position: relative, so the container fills a positioned wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" data-testid="epanet-map" />
    </div>
  )
}
