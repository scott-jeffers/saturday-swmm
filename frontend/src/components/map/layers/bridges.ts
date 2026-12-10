/**
 * 3D bridges reference layer. The ground the map stands on is bare-earth lidar,
 * so a bridge is just a road painted on the river. This raises OpenStreetMap's
 * bridges (OpenMapTiles "transportation" lines tagged brunnel=bridge) into decks
 * on piers, so the 2D water and flow lines read as passing underneath.
 *
 * Deck heights: where the SWMM model has a ROADWAY weir at the crossing, its crest
 * is the road surface, so that is used. Elsewhere the deck is estimated from the
 * ground at the bridge's ends (the approach embankments, which the lidar keeps),
 * and never lower than a few metres over the lowest ground under it. Estimated
 * decks are approximate.
 *
 * Everything here is pure (no map) so it can be tested; NetworkMap feeds it the
 * tile features and a ground sampler, and draws the result as fill-extrusions.
 */

import type { ExpressionSpecification, FilterSpecification } from 'maplibre-gl'
import type { Feature, FeatureCollection, Polygon } from 'geojson'
import { DEFAULT_BUILDING_STYLE, DISTANCE_ZOOM, parseBuildingStyle, type BuildingStyle } from './buildings'

export const BRIDGES_SOURCE = 'bridges-3d-src'
export const BRIDGES_LAYER = 'bridges-3d'
/** An invisible line layer on the OpenFreeMap tiles, so their bridge lines load. */
export const BRIDGES_PROBE_LAYER = 'bridges-3d-probe'
export const BRIDGES_MIN_ZOOM = 13
export const BRIDGE_FILTER: FilterSpecification = ['==', ['get', 'brunnel'], 'bridge']

export type LngLat = [number, number]
export type BridgeLine = { coords: LngLat[]; cls: string; layer: number }
/** A known road surface from the model (a ROADWAY weir's crest), in metres. */
export type DeckAnchor = { id: string; lng: number; lat: number; elev: number }
export type Ground = (lng: number, lat: number) => number

const DECK_THICKNESS = 1.2
/** Pieces a deck is cut into, so each stands right on 3D terrain (it is placed by its centre). */
const PIECE_M = 12
const PIER_EVERY_M = 30
/** How near a roadway weir must be to a bridge to give it its height. */
const ANCHOR_M = 60
/** Fragments of one bridge, cut at tile edges, within this of each other are joined. */
const JOIN_M = 3

/** Deck width (m) by OpenMapTiles road class. */
export function bridgeWidth(cls: string): number {
  switch (cls) {
    case 'motorway':
      return 24
    case 'trunk':
    case 'primary':
      return 16
    case 'secondary':
      return 13
    case 'tertiary':
      return 10
    case 'minor':
    case 'busway':
      return 8
    case 'rail':
    case 'transit':
      return 7
    case 'service':
    case 'track':
      return 5
    case 'path':
      return 3
    default:
      return 7
  }
}

/** Least clear height (m) under the deck's underside: more for each OSM layer up. */
function minClearance(b: BridgeLine): number {
  const base = b.cls === 'path' ? 2.5 : 3.5
  return base + Math.max(0, b.layer - 1) * 6
}

// --- local metric helpers ----------------------------------------------------

const M_PER_DEG_LAT = 110540
const mPerDegLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180)

function distM(a: LngLat, b: LngLat): number {
  const k = mPerDegLng((a[1] + b[1]) / 2)
  return Math.hypot((a[0] - b[0]) * k, (a[1] - b[1]) * M_PER_DEG_LAT)
}

/** Distance (m) from p to segment ab. */
function distToSeg(p: LngLat, a: LngLat, b: LngLat): number {
  const k = mPerDegLng(p[1])
  const ax = (a[0] - p[0]) * k
  const ay = (a[1] - p[1]) * M_PER_DEG_LAT
  const bx = (b[0] - p[0]) * k
  const by = (b[1] - p[1]) * M_PER_DEG_LAT
  const dx = bx - ax
  const dy = by - ay
  const l2 = dx * dx + dy * dy
  const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0
  return Math.hypot(ax + t * dx, ay + t * dy)
}

function distToLine(p: LngLat, line: LngLat[]): number {
  let d = Infinity
  for (let i = 1; i < line.length; i++) d = Math.min(d, distToSeg(p, line[i - 1], line[i]))
  return line.length === 1 ? distM(p, line[0]) : d
}

/** Step `m` metres from a along the direction a→b (or beyond b). */
function stepFrom(a: LngLat, b: LngLat, m: number): LngLat {
  const len = distM(a, b)
  if (len === 0) return a
  const t = m / len
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

// --- joining tile fragments ---------------------------------------------------

/**
 * One bridge comes as several lines: OSM ways (carriageways, ramps) and the
 * pieces tiles cut them into, which overlap a little at tile edges. Group the
 * lines of one structure: same class, touching within a few metres.
 */
export function groupBridges(lines: BridgeLine[]): BridgeLine[][] {
  const parent = lines.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  // Bounding boxes, padded, to skip far pairs quickly.
  const pad = JOIN_M / M_PER_DEG_LAT
  const boxes = lines.map((l) => {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
    for (const [x, y] of l.coords) {
      w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y)
    }
    const padX = pad * 1.6
    return [w - padX, s - pad, e + padX, n + pad]
  })
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = boxes[i], b = boxes[j]
      if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) continue
      if (lines[i].cls !== lines[j].cls || find(i) === find(j)) continue
      const li = lines[i].coords, lj = lines[j].coords
      const touch =
        distToLine(li[0], lj) < JOIN_M || distToLine(li[li.length - 1], lj) < JOIN_M ||
        distToLine(lj[0], li) < JOIN_M || distToLine(lj[lj.length - 1], li) < JOIN_M
      if (touch) parent[find(i)] = find(j)
    }
  }
  const groups = new Map<number, BridgeLine[]>()
  lines.forEach((l, i) => {
    const r = find(i)
    const g = groups.get(r)
    if (g) g.push(l)
    else groups.set(r, [l])
  })
  return [...groups.values()]
}

/**
 * The ends of a bridge: line ends that don't run on into another line of the
 * group. Each with the point a little further out, on the approach.
 */
function freeEnds(group: BridgeLine[]): { at: LngLat; out: LngLat }[] {
  const ends: { at: LngLat; out: LngLat }[] = []
  group.forEach((l, i) => {
    const c = l.coords
    if (c.length < 2) return
    for (const [at, prev] of [[c[0], c[1]], [c[c.length - 1], c[c.length - 2]]] as [LngLat, LngLat][]) {
      const joined = group.some((o, j) => j !== i && distToLine(at, o.coords) < JOIN_M)
      if (!joined) ends.push({ at, out: stepFrom(prev, at, distM(prev, at) + 8) })
    }
  })
  return ends
}

// --- decks -------------------------------------------------------------------

export type BridgeProps = {
  /** Top and underside, as elevations (m). */
  hi: number
  lo: number
  /** Ground under the piece's centre (m): heights are drawn above it. */
  g: number
  kind: 'deck' | 'pier'
  /** The deck height came from the model, not an estimate. */
  model: boolean
}

function quad(a: LngLat, b: LngLat, halfW: number, extend: number): LngLat[] {
  const k = mPerDegLng((a[1] + b[1]) / 2)
  const dx = (b[0] - a[0]) * k
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len, uy = dy / len
  // Perpendicular, and a small overlap along so pieces meet without gaps.
  const px = (-uy * halfW) / k, py = (ux * halfW) / M_PER_DEG_LAT
  const ex = (ux * extend) / k, ey = (uy * extend) / M_PER_DEG_LAT
  const a2: LngLat = [a[0] - ex, a[1] - ey]
  const b2: LngLat = [b[0] + ex, b[1] + ey]
  return [
    [a2[0] + px, a2[1] + py],
    [b2[0] + px, b2[1] + py],
    [b2[0] - px, b2[1] - py],
    [a2[0] - px, a2[1] - py],
    [a2[0] + px, a2[1] + py],
  ]
}

/** Points every `step` metres along a line, as [from, to] pieces. */
function pieces(line: LngLat[], step: number): [LngLat, LngLat][] {
  const out: [LngLat, LngLat][] = []
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i]
    const len = distM(a, b)
    const n = Math.max(1, Math.ceil(len / step))
    for (let j = 0; j < n; j++) {
      const t0 = j / n, t1 = (j + 1) / n
      out.push([
        [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0],
        [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1],
      ])
    }
  }
  return out
}

/** Every point the ground must be known at to build these bridges. */
export function groundPoints(lines: BridgeLine[]): LngLat[] {
  const pts: LngLat[] = []
  for (const l of lines) {
    for (const [a, b] of pieces(l.coords, PIECE_M)) pts.push(a, b)
    const c = l.coords
    if (c.length >= 2) {
      pts.push(stepFrom(c[1], c[0], distM(c[1], c[0]) + 8), stepFrom(c[c.length - 2], c[c.length - 1], distM(c[c.length - 2], c[c.length - 1]) + 8))
    }
  }
  return pts
}

/**
 * Decks and piers for the bridges, as polygons with their elevations. `ground`
 * is the bare earth (m); `anchors` are known road surfaces from the model (m).
 */
export function buildBridges(lines: BridgeLine[], ground: Ground, anchors: DeckAnchor[] = []): FeatureCollection<Polygon, BridgeProps> {
  const features: Feature<Polygon, BridgeProps>[] = []
  for (const group of groupBridges(lines)) {
    const all = group.flatMap((l) => pieces(l.coords, PIECE_M))
    if (!all.length) continue
    const mid = (a: LngLat, b: LngLat): LngLat => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    let lowest = Infinity
    for (const [a, b] of all) {
      const v = ground(...mid(a, b))
      if (Number.isFinite(v)) lowest = Math.min(lowest, v)
    }
    // No ground here yet (tiles still loading or missing).
    if (!Number.isFinite(lowest)) continue
    const clear = Math.max(...group.map(minClearance))
    const floor = lowest + clear + DECK_THICKNESS

    // A roadway weir on this crossing gives the real road surface.
    let anchor: DeckAnchor | null = null
    let best = ANCHOR_M
    for (const an of anchors) {
      for (const l of group) {
        const d = distToLine([an.lng, an.lat], l.coords)
        if (d < best) (best = d), (anchor = an)
      }
    }
    // Otherwise the approach ground at each free end; the deck runs between them.
    const ends = anchor
      ? []
      : freeEnds(group)
          .map((e) => ({ at: e.at, z: Math.max(ground(...e.at), ground(...e.out)) }))
          .filter((e) => Number.isFinite(e.z))
    const topAt = (p: LngLat): number => {
      if (anchor) return anchor.elev
      if (!ends.length) return floor
      let wsum = 0, zsum = 0
      for (const e of ends) {
        const d = distM(p, e.at)
        if (d < 0.5) return Math.max(e.z, floor)
        const w = 1 / (d * d)
        wsum += w
        zsum += w * e.z
      }
      return Math.max(zsum / wsum, floor)
    }

    for (const l of group) {
      const halfW = bridgeWidth(l.cls) / 2
      let along = 0
      for (const [a, b] of pieces(l.coords, PIECE_M)) {
        const c = mid(a, b)
        const g = ground(...c)
        const hi = topAt(c)
        const lo = hi - DECK_THICKNESS
        if (!Number.isFinite(g)) {
          along += distM(a, b)
          continue
        }
        // Low enough to sit on the ground here: an approach, not over anything.
        if (lo - g < 0.5) {
          along += distM(a, b)
          continue
        }
        features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [quad(a, b, halfW, 0.4)] }, properties: { hi, lo, g, kind: 'deck', model: !!anchor } })
        // A pier: a thin wall across the deck, standing on the ground.
        const len = distM(a, b)
        if (Math.floor((along + len) / PIER_EVERY_M) > Math.floor(along / PIER_EVERY_M) && lo - g > 2) {
          const p0 = stepFrom(a, b, len / 2 - 0.6)
          const p1 = stepFrom(a, b, len / 2 + 0.6)
          features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [quad(p0, p1, halfW * 0.7, 0)] }, properties: { hi: lo, lo: g, g, kind: 'pier', model: !!anchor } })
        }
        along += len
      }
    }
  }
  return { type: 'FeatureCollection', features }
}

/** Lines from tile features (already in lon/lat), split into simple lines. */
export function bridgeLinesFromFeatures(features: { geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> | null }[]): BridgeLine[] {
  const out: BridgeLine[] = []
  for (const f of features) {
    const p = f.properties ?? {}
    if (p.brunnel !== 'bridge') continue
    const cls = String(p.class ?? '')
    if (cls === 'ferry' || cls === 'aerialway') continue
    const layer = Number(p.layer) || 1
    const g = f.geometry
    const parts = g.type === 'LineString' ? [g.coordinates as LngLat[]] : g.type === 'MultiLineString' ? (g.coordinates as LngLat[][]) : []
    for (const c of parts) if (c.length >= 2) out.push({ coords: c, cls, layer })
  }
  return out
}

/** A cheap fingerprint of a set of lines, to skip rebuilding when nothing new loaded. */
export function linesKey(lines: BridgeLine[]): string {
  let s = 0
  for (const l of lines) for (const [x, y] of l.coords) s += x * 31 + y * 17
  return `${lines.length}:${s.toFixed(6)}`
}

// --- drawing -----------------------------------------------------------------

/**
 * Set each piece's drawn ground `gd`: what the map draws under its centre. On
 * the flat map that is the map plane; with 3D terrain, MapLibre lifts every
 * extrusion by the terrain at its centre (exaggerated), so `drawnGround` must
 * read that same terrain or the decks step up and down between pieces.
 */
export function withDrawnGround(
  fc: FeatureCollection<Polygon, BridgeProps>,
  exaggeration: number,
  drawnGround?: (lng: number, lat: number) => number,
): FeatureCollection<Polygon, BridgeProps & { gd: number }> {
  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) => {
      let gd = 0
      if (drawnGround) {
        const r = f.geometry.coordinates[0]
        const cx = (r[0][0] + r[1][0] + r[2][0] + r[3][0]) / 4
        const cy = (r[0][1] + r[1][1] + r[2][1] + r[3][1]) / 4
        const v = drawnGround(cx, cy)
        // 0 is a terrain tile not loaded yet: use our own ground meanwhile.
        gd = v !== 0 && Number.isFinite(v) ? v : exaggeration * f.properties.g
      } else {
        gd = f.properties.g
      }
      return { ...f, properties: { ...f.properties, gd } }
    }),
  }
}

// --- look -----------------------------------------------------------------------

/**
 * Bridges take the same options as 3D buildings. Linked (the default), they
 * follow whatever the buildings are set to; unlinked, they keep their own.
 */
export type BridgeStyle = BuildingStyle & { link: boolean }

export const DEFAULT_BRIDGE_STYLE: BridgeStyle = { ...DEFAULT_BUILDING_STYLE, link: true }

/** Parse a saved bridge style, falling back to the defaults (linked) for anything missing or odd. */
export function parseBridgeStyle(raw: string | null | undefined): BridgeStyle {
  let link = true
  try {
    const v = JSON.parse(raw ?? '{}') as { link?: unknown }
    if (typeof v.link === 'boolean') link = v.link
  } catch {
    /* defaults */
  }
  return { ...parseBuildingStyle(raw), link }
}

/** The look the bridges are drawn with: the buildings' while linked, else their own. */
export function effectiveBridgeStyle(bridges: BridgeStyle, buildings: BuildingStyle): BuildingStyle {
  if (bridges.link) return buildings
  const { link: _link, ...own } = bridges
  return own
}

/** The zoom the bridges start showing (and being built) at. Never before the tiles carry bridges. */
export function bridgeMinZoom(style: BuildingStyle): number {
  return Math.max(12, DISTANCE_ZOOM[style.distance][0])
}

function bridgeColour(style: BuildingStyle, light: boolean): ExpressionSpecification | string {
  const pier = light ? '#a8a29e' : '#475569'
  if (style.colour === 'glass') return light ? '#dbe7ef' : '#3b5570'
  if (style.colour === 'height') {
    // Decks shaded by how high they stand over the ground under them.
    const clear = ['-', ['get', 'hi'], ['get', 'g']] as ExpressionSpecification
    const deck = light
      ? (['interpolate', ['linear'], clear, 0, '#e7e2d8', 8, '#cfc6b6', 20, '#a99c87', 40, '#7d705e'] as ExpressionSpecification)
      : (['interpolate', ['linear'], clear, 0, '#334155', 8, '#3f4f66', 20, '#53698a', 40, '#7391bb'] as ExpressionSpecification)
    return ['match', ['get', 'kind'], 'pier', pier, deck] as ExpressionSpecification
  }
  return ['match', ['get', 'kind'], 'pier', pier, light ? '#d6d0c4' : '#7b8798'] as ExpressionSpecification
}

/**
 * Paint for the bridges fill-extrusion: heights are above the drawn ground `gd`.
 * The height multiplier stretches the deck's height over the ground (and the
 * piers with it), as it stretches buildings.
 */
export function bridgePaint(light: boolean, exaggeration: number, style: BuildingStyle = DEFAULT_BUILDING_STYLE) {
  const k = exaggeration
  const m = style.height
  const above = (prop: 'hi' | 'lo') => {
    const h = ['-', ['*', k, ['get', prop]], ['get', 'gd']] as ExpressionSpecification
    return (m === 1 ? h : ['*', m, h]) as ExpressionSpecification
  }
  const [z0] = DISTANCE_ZOOM[style.distance]
  const start = bridgeMinZoom(style)
  const opacity = style.colour === 'glass' ? Math.min(style.opacity, 0.45) : style.opacity
  return {
    'fill-extrusion-height': above('hi'),
    'fill-extrusion-base': ['max', 0, above('lo')] as ExpressionSpecification,
    'fill-extrusion-color': bridgeColour(style, light),
    'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], Math.max(start, z0), 0, Math.max(start, z0) + 0.8, opacity] as ExpressionSpecification,
    'fill-extrusion-vertical-gradient': false,
  }
}
