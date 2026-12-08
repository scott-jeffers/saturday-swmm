/**
 * Geometry editing on the map (Edit mode, from the right-click menu):
 *
 * - move: the node or subcatchment follows the pointer; click places it.
 *   A node's links follow it.
 * - vertices: drag a bend (a link's or a subcatchment outline's corner);
 *   click or drag a segment to add one; right-click or Del removes one.
 *   Bends snap to nodes and to other subcatchments' corners (hold Alt to
 *   place freely). Enter, Done or a click on empty map finishes.
 * - reconnect: one end of a link follows the pointer; click a node to attach it.
 *
 * Esc cancels at any point. Ctrl+Z inside a vertex edit steps back one change.
 * The whole edit is sent as one change, so it is one undo step afterwards.
 *
 * Works in lon/lat on the map; corners the user did not touch keep their
 * exact model coordinates when written back.
 */

import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl'
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson'

export type GeomEditSession =
  | { mode: 'move'; object_type: 'node' | 'subcatchment'; id: string; geometry: Geometry; anchor: [number, number] }
  | { mode: 'vertices'; object_type: 'link' | 'subcatchment'; id: string; geometry: Geometry }
  | { mode: 'reconnect'; object_type: 'link'; id: string; geometry: Geometry; end: 'from' | 'to'; fromNode: string; toNode: string }

export type GeomEditCommit =
  | {
      kind: 'geometry'
      nodes?: Record<string, [number, number]>
      vertices?: Record<string, [number, number][]>
      polygons?: Record<string, [number, number][]>
      label: string
    }
  | { kind: 'reconnect'; link: string; end: 'from' | 'to'; node: string }

type XY = [number, number]
/** w: lon/lat on the map; p: exact model coordinates, null once the point moved. */
type Pt = { w: XY; p: XY | null }

export interface GeometryEditorDeps {
  toWgs: (x: number, y: number) => XY
  toProject: (lng: number, lat: number) => XY
  /** The network as drawn (lon/lat) and in model coordinates. */
  wgsNetwork: () => FeatureCollection
  projNetwork: () => FeatureCollection
  onEnd: (commit: GeomEditCommit | null) => void
  onHint: (hint: string | null) => void
}

const SRC = 'geom-edit'
const LAYERS = ['geom-edit-fill', 'geom-edit-ghost', 'geom-edit-line', 'geom-edit-mid', 'geom-edit-end', 'geom-edit-vertex', 'geom-edit-point', 'geom-edit-snap']
const COLOR = '#f59e0b'
const SNAP_PX = 12

const HINTS = {
  move: 'Move the pointer, then click to place it. Esc cancels.',
  vertices: 'Drag a bend to move it. Drag a segment to add one. Right-click or Del removes one. Alt skips snapping. Enter finishes, Esc cancels.',
  reconnect: 'Click the node to connect this end to. Esc cancels.',
}

const typingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return Boolean(el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)))
}

export class GeometryEditor {
  active = false
  private s: GeomEditSession | null = null
  /** Working points: a link's whole line (ends fixed), a ring without its closing point, or one point. */
  private pts: Pt[] = []
  /** For move: where the pointer is now (lon/lat). */
  private cursor: XY | null = null
  private hot = -1
  private drag: { i: number; moved: boolean; inserted: boolean } | null = null
  private snap: { w: XY; p: XY; node?: string } | null = null
  private history: Pt[][] = []
  /** When the last drag ended: the click MapLibre fires right after it is not a finish. */
  private dragEndedAt = 0
  private rightDown: { x: number; y: number } | null = null
  /** Links touching a moved node: their line (lon/lat) and which end moves. */
  private ghosts: { line: XY[]; atStart: boolean; atEnd: boolean }[] = []
  private nodeW = new Map<string, XY>()
  private nodeP = new Map<string, XY>()

  private map: MapLibreMap
  private deps: GeometryEditorDeps

  constructor(map: MapLibreMap, deps: GeometryEditorDeps) {
    this.map = map
    this.deps = deps
  }

  start(s: GeomEditSession) {
    this.stop(false)
    this.s = s
    this.active = true
    this.history = []
    this.hot = -1
    this.drag = null
    this.snap = null
    this.cursor = null
    this.ghosts = []
    this.indexNodes()
    const g = s.geometry
    const pt = (c: Position): Pt => ({ w: this.deps.toWgs(c[0], c[1]), p: [c[0], c[1]] })
    if (g.type === 'Point') this.pts = [pt(g.coordinates)]
    else if (g.type === 'LineString') this.pts = g.coordinates.map(pt)
    else if (g.type === 'Polygon') {
      const ring = g.coordinates[0].map(pt)
      const [a, b] = [ring[0], ring[ring.length - 1]]
      if (ring.length > 1 && a.p![0] === b.p![0] && a.p![1] === b.p![1]) ring.pop()
      this.pts = ring
    } else {
      this.active = false
      this.s = null
      return
    }
    if (s.mode === 'move' && s.object_type === 'node') {
      for (const f of this.deps.wgsNetwork().features) {
        const pr = f.properties
        if (pr?.object_type !== 'link' || f.geometry?.type !== 'LineString') continue
        const atStart = String(pr.from_node) === s.id
        const atEnd = String(pr.to_node) === s.id
        if (atStart || atEnd) this.ghosts.push({ line: f.geometry.coordinates.map((c) => [c[0], c[1]] as XY), atStart, atEnd })
      }
    }
    if (s.mode === 'move') this.cursor = s.anchor
    const m = this.map
    m.on('mousemove', this.onMove)
    m.on('mousedown', this.onDown)
    m.on('mouseup', this.onUp)
    m.on('click', this.onClick)
    m.on('styledata', this.onStyle)
    window.addEventListener('keydown', this.onKey, true)
    m.doubleClickZoom.disable()
    this.deps.onHint(HINTS[s.mode])
    this.render()
  }

  /** Done button / Enter. */
  finish() {
    if (!this.s) return
    if (this.s.mode === 'reconnect') return // needs a node
    this.end(this.commit())
  }

  cancel() {
    if (this.s) this.end(null)
  }

  /** Leave without reporting (unmount, or a new session replacing this one). */
  stop(report = false) {
    if (!this.active) return
    const m = this.map
    m.off('mousemove', this.onMove)
    m.off('mousedown', this.onDown)
    m.off('mouseup', this.onUp)
    m.off('click', this.onClick)
    m.off('styledata', this.onStyle)
    window.removeEventListener('keydown', this.onKey, true)
    m.doubleClickZoom.enable()
    m.dragPan.enable()
    this.active = false
    this.s = null
    this.removeLayers()
    m.getCanvas().style.cursor = 'grab'
    this.deps.onHint(null)
    if (report) this.deps.onEnd(null)
  }

  private end(c: GeomEditCommit | null) {
    this.stop(false)
    this.deps.onEnd(c)
  }

  // ----------------------------------------------------------- geometry

  private indexNodes() {
    this.nodeW.clear()
    this.nodeP.clear()
    for (const f of this.deps.wgsNetwork().features)
      if (f.properties?.object_type === 'node' && f.geometry?.type === 'Point') this.nodeW.set(String(f.properties.id), f.geometry.coordinates as XY)
    for (const f of this.deps.projNetwork().features)
      if (f.properties?.object_type === 'node' && f.geometry?.type === 'Point') this.nodeP.set(String(f.properties.id), f.geometry.coordinates as XY)
  }

  private get ring() {
    return this.s?.object_type === 'subcatchment'
  }

  /** Points shown on the map, with the move offset applied. */
  private shown(): XY[] {
    const s = this.s
    if (s?.mode === 'move' && this.cursor) {
      const dx = this.cursor[0] - s.anchor[0]
      const dy = this.cursor[1] - s.anchor[1]
      return this.pts.map(({ w }) => [w[0] + dx, w[1] + dy])
    }
    if (s?.mode === 'reconnect' && this.cursor) {
      const line = this.pts.map((p) => p.w)
      const at = this.snap?.w ?? this.cursor
      if (s.end === 'from') line[0] = at
      else line[line.length - 1] = at
      return line
    }
    return this.pts.map((p) => p.w)
  }

  private commit(): GeomEditCommit | null {
    const s = this.s
    if (!s) return null
    const P = (pt: Pt): [number, number] => pt.p ?? this.deps.toProject(pt.w[0], pt.w[1])
    if (s.mode === 'move') {
      if (!this.cursor || (this.cursor[0] === s.anchor[0] && this.cursor[1] === s.anchor[1])) return null
      const pts = this.shown().map((w) => this.deps.toProject(w[0], w[1]))
      return s.object_type === 'node'
        ? { kind: 'geometry', nodes: { [s.id]: pts[0] }, label: `Move ${s.id}` }
        : { kind: 'geometry', polygons: { [s.id]: pts }, label: `Move ${s.id}` }
    }
    if (s.mode === 'vertices') {
      if (!this.history.length) return null
      return s.object_type === 'link'
        ? { kind: 'geometry', vertices: { [s.id]: this.pts.slice(1, -1).map(P) }, label: `Edit the bends of ${s.id}` }
        : { kind: 'geometry', polygons: { [s.id]: this.pts.map(P) }, label: `Reshape ${s.id}` }
    }
    return null
  }

  private remember() {
    this.history.push(this.pts.map((p) => ({ w: [...p.w] as XY, p: p.p ? ([...p.p] as XY) : null })))
  }

  private fixed(i: number) {
    return !this.ring && (i === 0 || i === this.pts.length - 1)
  }

  private deleteVertex(i: number) {
    if (i < 0 || i >= this.pts.length || this.fixed(i)) return
    if (this.ring && this.pts.length <= 3) return
    this.remember()
    this.pts.splice(i, 1)
    this.hot = -1
    this.render()
  }

  // ------------------------------------------------------------ snapping

  private findSnap(point: maplibregl.Point, alt: boolean, nodesOnly: boolean, skip?: string): { w: XY; p: XY; node?: string } | null {
    if (alt) return null
    const m = this.map
    const box: [maplibregl.PointLike, maplibregl.PointLike] = [
      [point.x - SNAP_PX, point.y - SNAP_PX],
      [point.x + SNAP_PX, point.y + SNAP_PX],
    ]
    let best: { w: XY; p: XY; node?: string; d: number } | null = null
    const consider = (w: XY, p: XY, node?: string) => {
      const q = m.project(w as maplibregl.LngLatLike)
      const d = Math.hypot(q.x - point.x, q.y - point.y)
      if (d <= SNAP_PX && (!best || d < best.d)) best = { w, p, node, d }
    }
    const nodeLayers = ['nodes', 'nodes-hit'].filter((id) => m.getLayer(id))
    for (const f of nodeLayers.length ? m.queryRenderedFeatures(box, { layers: nodeLayers }) : []) {
      const id = String(f.properties?.id ?? '')
      if (f.properties?.object_type !== 'node' || id === skip) continue
      const w = this.nodeW.get(id)
      const p = this.nodeP.get(id)
      if (w && p) consider(w, p, id)
    }
    if (!nodesOnly && m.getLayer('subs-fill')) {
      const ids = new Set(
        m
          .queryRenderedFeatures(box, { layers: ['subs-fill'] })
          .map((f) => String(f.properties?.id ?? ''))
          .filter((id) => id && id !== this.s?.id),
      )
      if (ids.size) {
        const ringOf = (fc: FeatureCollection, id: string) => {
          const f = fc.features.find((x) => x.properties?.object_type === 'subcatchment' && String(x.properties?.id) === id)
          return f?.geometry?.type === 'Polygon' ? (f.geometry.coordinates[0] as XY[]) : null
        }
        for (const id of ids) {
          const rw = ringOf(this.deps.wgsNetwork(), id)
          const rp = ringOf(this.deps.projNetwork(), id)
          if (!rw || !rp || rw.length !== rp.length) continue
          rw.forEach((w, k) => consider(w, rp[k]))
        }
      }
    }
    if (!best) return null
    const b = best as { w: XY; p: XY; node?: string }
    return { w: b.w, p: b.p, node: b.node }
  }

  // ------------------------------------------------------------- hit tests

  private hit(point: maplibregl.Point, layer: string): Feature | null {
    if (!this.map.getLayer(layer)) return null
    const pad = layer === 'geom-edit-line' ? 5 : 3
    const f = this.map.queryRenderedFeatures(
      [
        [point.x - pad, point.y - pad],
        [point.x + pad, point.y + pad],
      ],
      { layers: [layer] },
    )
    return (f[0] as Feature | undefined) ?? null
  }

  /** The middle of the segment that ends at point `at` (the ring's closing one when `at` is past the end). */
  private midpoint(at: number): { at: number; w: XY } {
    const a = this.pts[at - 1].w
    const b = this.pts[at % this.pts.length].w
    return { at, w: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }
  }

  /** Nearest segment to a screen point: index to insert at and the point on it. */
  private nearestSegment(point: maplibregl.Point): { at: number; w: XY } | null {
    const n = this.pts.length
    const segs = this.ring ? n : n - 1
    let best: { at: number; w: XY; d: number } | null = null
    for (let i = 0; i < segs; i++) {
      const a = this.map.project(this.pts[i].w as maplibregl.LngLatLike)
      const b = this.map.project(this.pts[(i + 1) % n].w as maplibregl.LngLatLike)
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len2 = dx * dx + dy * dy
      const t = len2 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2)) : 0
      const q = new maplibregl.Point(a.x + dx * t, a.y + dy * t)
      const d = Math.hypot(q.x - point.x, q.y - point.y)
      if (!best || d < best.d) {
        const ll = this.map.unproject(q)
        best = { at: i + 1, w: [ll.lng, ll.lat], d }
      }
    }
    return best && best.d <= 8 ? { at: best.at, w: best.w } : null
  }

  // ---------------------------------------------------------------- events

  private onMove = (e: maplibregl.MapMouseEvent) => {
    const s = this.s
    if (!s) return
    const ev = e.originalEvent
    const canvas = this.map.getCanvas()
    if (s.mode === 'move') {
      this.cursor = [e.lngLat.lng, e.lngLat.lat]
      canvas.style.cursor = 'move'
      this.render()
      return
    }
    if (s.mode === 'reconnect') {
      this.cursor = [e.lngLat.lng, e.lngLat.lat]
      const other = s.end === 'from' ? s.toNode : s.fromNode
      this.snap = this.findSnap(e.point, false, true, other)
      canvas.style.cursor = this.snap ? 'pointer' : 'crosshair'
      this.render()
      return
    }
    if (this.drag) {
      const sn = this.findSnap(e.point, ev.altKey, !this.ring)
      this.snap = sn
      this.pts[this.drag.i] = sn ? { w: sn.w, p: sn.p } : { w: [e.lngLat.lng, e.lngLat.lat], p: null }
      this.drag.moved = true
      this.render()
      return
    }
    if (ev.buttons !== 0) return
    const v = this.hit(e.point, 'geom-edit-vertex')
    const hot = v ? Number(v.properties?.i) : -1
    canvas.style.cursor = v ? 'move' : this.hit(e.point, 'geom-edit-mid') || this.hit(e.point, 'geom-edit-line') ? 'copy' : 'grab'
    if (hot !== this.hot) {
      this.hot = hot
      this.render()
    }
  }

  private onDown = (e: maplibregl.MapMouseEvent) => {
    const s = this.s
    const ev = e.originalEvent
    if (ev.button === 2) this.rightDown = { x: e.point.x, y: e.point.y }
    if (!s || s.mode !== 'vertices' || ev.button !== 0) return
    const v = this.hit(e.point, 'geom-edit-vertex')
    let i = -1
    if (v) {
      i = Number(v.properties?.i)
      this.remember()
    } else {
      const mid = this.hit(e.point, 'geom-edit-mid')
      const seg = mid ? this.midpoint(Number(mid.properties?.at)) : this.hit(e.point, 'geom-edit-line') ? this.nearestSegment(e.point) : null
      if (!seg) return
      this.remember()
      this.pts.splice(seg.at, 0, { w: [seg.w[0], seg.w[1]], p: null })
      i = seg.at
      this.render()
    }
    e.preventDefault()
    this.map.dragPan.disable()
    this.drag = { i, moved: false, inserted: !v }
    this.hot = i
    this.map.getCanvas().style.cursor = 'grabbing'
    // The release can land outside the map.
    window.addEventListener('mouseup', this.onWindowUp, { once: true })
  }

  private onWindowUp = () => this.endDrag()

  private endDrag() {
    if (!this.drag) return
    // Pressing a bend without moving it changed nothing (a click on a segment still added one).
    if (!this.drag.moved && !this.drag.inserted) this.history.pop()
    this.dragEndedAt = performance.now()
    this.drag = null
    this.snap = null
    this.map.dragPan.enable()
    this.render()
  }

  private onUp = (e: maplibregl.MapMouseEvent) => {
    const ev = e.originalEvent
    if (ev.button === 2 && this.rightDown) {
      const moved = Math.hypot(e.point.x - this.rightDown.x, e.point.y - this.rightDown.y)
      this.rightDown = null
      if (moved <= 4 && this.s?.mode === 'vertices') {
        const v = this.hit(e.point, 'geom-edit-vertex')
        if (v) this.deleteVertex(Number(v.properties?.i))
      }
      return
    }
    if (ev.button === 0) this.endDrag()
  }

  private onClick = (e: maplibregl.MapMouseEvent) => {
    const s = this.s
    if (!s) return
    if (performance.now() - this.dragEndedAt < 400) return
    if (s.mode === 'move') {
      this.cursor = [e.lngLat.lng, e.lngLat.lat]
      this.end(this.commit())
      return
    }
    if (s.mode === 'reconnect') {
      const other = s.end === 'from' ? s.toNode : s.fromNode
      const sn = this.findSnap(e.point, false, true, other)
      const current = s.end === 'from' ? s.fromNode : s.toNode
      if (sn?.node && sn.node !== current) this.end({ kind: 'reconnect', link: s.id, end: s.end, node: sn.node })
      else if (sn?.node === current) this.end(null)
      return
    }
    // Vertices: a click away from the shape finishes.
    if (!this.hit(e.point, 'geom-edit-vertex') && !this.hit(e.point, 'geom-edit-mid') && !this.hit(e.point, 'geom-edit-line') && !(this.ring && this.hit(e.point, 'geom-edit-fill')))
      this.end(this.commit())
  }

  private onKey = (ev: KeyboardEvent) => {
    if (!this.s || typingIn(ev.target)) return
    const k = ev.key
    const swallow = () => {
      ev.preventDefault()
      ev.stopImmediatePropagation()
    }
    if (k === 'Escape') {
      swallow()
      this.cancel()
    } else if (k === 'Enter') {
      swallow()
      this.finish()
    } else if (k === 'Delete' || k === 'Backspace') {
      swallow()
      if (this.s.mode === 'vertices') this.deleteVertex(this.hot)
    } else if ((ev.ctrlKey || ev.metaKey) && (k === 'z' || k === 'Z' || k === 'y')) {
      // Inside an edit, undo steps back through it rather than the model's history.
      swallow()
      if (k.toLowerCase() === 'z' && !ev.shiftKey && this.history.length) {
        this.pts = this.history.pop()!
        this.hot = -1
        this.render()
      }
    }
  }

  private onStyle = () => {
    if (this.active && !this.map.getSource(SRC)) this.render()
  }

  // ---------------------------------------------------------------- drawing

  private removeLayers() {
    const m = this.map
    for (const id of LAYERS) if (m.getLayer(id)) m.removeLayer(id)
    if (m.getSource(SRC)) m.removeSource(SRC)
  }

  private ensureLayers() {
    const m = this.map
    if (m.getSource(SRC)) return
    m.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
    const role = (r: string) => ['==', ['get', 'role'], r] as maplibregl.FilterSpecification
    m.addLayer({ id: 'geom-edit-fill', type: 'fill', source: SRC, filter: role('fill'), paint: { 'fill-color': COLOR, 'fill-opacity': 0.15 } })
    m.addLayer({ id: 'geom-edit-ghost', type: 'line', source: SRC, filter: role('ghost'), paint: { 'line-color': COLOR, 'line-width': 2, 'line-dasharray': [2, 2] } })
    m.addLayer({ id: 'geom-edit-line', type: 'line', source: SRC, filter: role('line'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLOR, 'line-width': 3 } })
    m.addLayer({ id: 'geom-edit-mid', type: 'circle', source: SRC, filter: role('mid'), paint: { 'circle-radius': 4, 'circle-color': '#ffffff', 'circle-stroke-color': COLOR, 'circle-stroke-width': 1.5, 'circle-opacity': 0.85 } })
    m.addLayer({ id: 'geom-edit-end', type: 'circle', source: SRC, filter: role('end'), paint: { 'circle-radius': 4.5, 'circle-color': '#64748b', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } })
    m.addLayer({
      id: 'geom-edit-vertex',
      type: 'circle',
      source: SRC,
      filter: role('vertex'),
      paint: { 'circle-radius': ['case', ['get', 'hot'], 7, 5.5], 'circle-color': COLOR, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
    })
    m.addLayer({ id: 'geom-edit-point', type: 'circle', source: SRC, filter: role('point'), paint: { 'circle-radius': 7, 'circle-color': COLOR, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } })
    m.addLayer({ id: 'geom-edit-snap', type: 'circle', source: SRC, filter: role('snap'), paint: { 'circle-radius': 11, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#22c55e', 'circle-stroke-width': 2.5 } })
  }

  private render() {
    const s = this.s
    const m = this.map
    // isStyleLoaded() is false while any tile is still loading; layers can be added once the style itself is in.
    if (!s || !(m as unknown as { style?: { _loaded?: boolean } }).style?._loaded) return
    this.ensureLayers()
    const feats: Feature[] = []
    const add = (role: string, geometry: Geometry, props: Record<string, unknown> = {}) => feats.push({ type: 'Feature', geometry, properties: { role, ...props } })
    const pts = this.shown()
    if (s.object_type === 'node') {
      add('point', { type: 'Point', coordinates: pts[0] })
      if (s.mode === 'move' && this.cursor) {
        const dx = this.cursor[0] - s.anchor[0]
        const dy = this.cursor[1] - s.anchor[1]
        for (const g of this.ghosts) {
          const line = g.line.map((c) => [...c] as XY)
          const moved = (c: XY): XY => [c[0] + dx, c[1] + dy]
          if (g.atStart) line[0] = moved(line[0])
          if (g.atEnd) line[line.length - 1] = moved(line[line.length - 1])
          add('ghost', { type: 'LineString', coordinates: line })
        }
      }
    } else if (this.ring) {
      const closed = [...pts, pts[0]]
      add('fill', { type: 'Polygon', coordinates: [closed] })
      add('line', { type: 'LineString', coordinates: closed })
    } else add('line', { type: 'LineString', coordinates: pts })

    if (s.mode === 'vertices') {
      const n = pts.length
      const segs = this.ring ? n : n - 1
      if (!this.drag)
        for (let i = 0; i < segs; i++) {
          const a = pts[i]
          const b = pts[(i + 1) % n]
          add('mid', { type: 'Point', coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }, { at: i + 1 })
        }
      pts.forEach((c, i) => add(this.fixed(i) ? 'end' : 'vertex', { type: 'Point', coordinates: c }, { i, hot: i === this.hot }))
    }
    if (s.mode === 'reconnect') {
      const at = this.snap?.w ?? this.cursor
      if (at) add('point', { type: 'Point', coordinates: at })
    }
    if (this.snap) add('snap', { type: 'Point', coordinates: this.snap.w })
    ;(m.getSource(SRC) as GeoJSONSource).setData({ type: 'FeatureCollection', features: feats })
  }
}
