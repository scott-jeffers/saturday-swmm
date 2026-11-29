/**
 * The part of a profile route that the profile is zoomed to, as map
 * geometry: whole pipes inside the window, and the pipes the window edges
 * cut through trimmed to the visible part.
 */

import type { ProfileResponse } from '../api/client'

type Pos = [number, number]
type Line = Pos[]

interface Feature {
  type: 'Feature'
  properties: Record<string, unknown> | null
  geometry: { type: string; coordinates: unknown } | null
}

export interface ProfileWindowGeo {
  geojson: { type: 'FeatureCollection'; features: { type: 'Feature'; properties: { id: string }; geometry: { type: 'LineString'; coordinates: Line } }[] }
  nodeIds: string[]
}

/** Planar length in metres-ish units (longitude scaled by latitude), good enough for fractions. */
function segLen(a: Pos, b: Pos, kx: number) {
  return Math.hypot((b[0] - a[0]) * kx, b[1] - a[1])
}

/** The piece of a polyline between fractions t0 and t1 (0 ≤ t0 < t1 ≤ 1) of its length. */
export function sliceLine(line: Line, t0: number, t1: number, geographic = true): Line {
  if (line.length < 2) return line
  if (t0 <= 0 && t1 >= 1) return line
  const lat = line[0][1]
  const kx = geographic ? Math.cos((lat * Math.PI) / 180) : 1
  const lens = line.slice(1).map((p, i) => segLen(line[i], p, kx))
  const total = lens.reduce((s, l) => s + l, 0)
  if (!(total > 0)) return line
  const at = (d: number): [Pos, number] => {
    let acc = 0
    for (let i = 0; i < lens.length; i++) {
      if (acc + lens[i] >= d || i === lens.length - 1) {
        const t = lens[i] > 0 ? Math.min(1, Math.max(0, (d - acc) / lens[i])) : 0
        const a = line[i]
        const b = line[i + 1]
        return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], i]
      }
      acc += lens[i]
    }
    return [line[line.length - 1], lens.length - 1]
  }
  const [p0, i0] = at(Math.max(0, t0) * total)
  const [p1, i1] = at(Math.min(1, t1) * total)
  return [p0, ...line.slice(i0 + 1, i1 + 1), p1]
}

function lineOf(f: Feature | undefined): Line | null {
  const g = f?.geometry
  if (!g) return null
  if (g.type === 'LineString') return g.coordinates as Line
  if (g.type === 'MultiLineString') return (g.coordinates as Line[]).flat()
  return null
}

/**
 * What the map should highlight for a profile zoomed to [lo, hi] (chainage).
 * `null` window → nothing (the whole route is already marked).
 */
export function profileWindowGeo(
  profile: ProfileResponse | undefined,
  window: [number, number] | null,
  linkFeatures: Map<string, Feature>,
  geographic = true,
): ProfileWindowGeo | null {
  if (!profile || !window) return null
  const [lo, hi] = window
  const features: ProfileWindowGeo['geojson']['features'] = []
  for (const l of profile.links) {
    const span = l.end_distance - l.start_distance
    if (l.end_distance < lo || l.start_distance > hi) continue
    const line = lineOf(linkFeatures.get(l.id))
    if (!line || line.length < 2) continue
    // Fractions along the path direction, then onto the drawn from→to line.
    let a = span > 0 ? (Math.max(lo, l.start_distance) - l.start_distance) / span : 0
    let b = span > 0 ? (Math.min(hi, l.end_distance) - l.start_distance) / span : 1
    if (l.reversed) [a, b] = [1 - b, 1 - a]
    if (b - a <= 1e-6 && span > 0) continue
    features.push({ type: 'Feature', properties: { id: l.id }, geometry: { type: 'LineString', coordinates: sliceLine(line, a, b, geographic) } })
  }
  const nodeIds = profile.nodes.filter((n) => n.distance >= lo - 1e-9 && n.distance <= hi + 1e-9).map((n) => n.id)
  return { geojson: { type: 'FeatureCollection', features }, nodeIds }
}
