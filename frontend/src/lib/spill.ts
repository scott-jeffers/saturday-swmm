/**
 * A spill tracked through the saved 2D run: decode the backend's frames and
 * turn one moment into map features (the particles and the paths they took).
 *
 * The backend sends each particle's triangle and barycentric weights, so the
 * particle is placed on the mesh the map already has in WGS84, with no
 * reprojection here.
 */

import type { Feature, FeatureCollection, LineString, Point } from 'geojson'
import type { CompactMeshWgs } from './meshGeoJson'

/** Particle states, as the backend codes them. */
export const SPILL_STATE = {
  pending: 0,
  active: 1,
  stranded: 2,
  exitedEdge: 3,
  exitedPipes: 4,
  unplaced: 5,
} as const

export type SpillFrames = {
  frames: number
  particles: number
  tri: Int32Array // [frame * particles + p], -1 when not on the surface
  w: Float32Array // [(frame * particles + p) * 2 + 0|1] = w1, w2
  state: Uint8Array
}

export function decodeSpillFrames(buf: ArrayBuffer, frames: number, particles: number): SpillFrames {
  const n = frames * particles
  if (buf.byteLength !== n * 13) throw new Error(`Spill frames are ${buf.byteLength} bytes; expected ${n * 13}`)
  return {
    frames,
    particles,
    tri: new Int32Array(buf, 0, n),
    w: new Float32Array(buf, n * 4, n * 2),
    state: new Uint8Array(buf, n * 12, n),
  }
}

/** Longitude/latitude of particle p at frame f, or null when it isn't on the surface. */
export function particleLngLat(s: SpillFrames, mesh: CompactMeshWgs, f: number, p: number): [number, number] | null {
  const i = f * s.particles + p
  const t = s.tri[i]!
  if (t < 0) return null
  const tri = mesh.triangles[t]
  if (!tri) return null
  const a = mesh.vertices[tri[0]!], b = mesh.vertices[tri[1]!], c = mesh.vertices[tri[2]!]
  if (!a || !b || !c) return null
  const w1 = s.w[i * 2]!, w2 = s.w[i * 2 + 1]!
  const w0 = 1 - w1 - w2
  return [w0 * a[0]! + w1 * b[0]! + w2 * c[0]!, w0 * a[1]! + w1 * b[1]! + w2 * c[1]!]
}

export type SpillFeatures = {
  particles: FeatureCollection<Point, { state: number }>
  paths: FeatureCollection<LineString>
}

/**
 * The particles at frame `frame`, and each one's path up to then (the last
 * `trail` frames, or the whole way with trail <= 0). A particle that has left
 * the surface keeps the path it took, ending where it left.
 */
export function spillFeatures(s: SpillFrames, mesh: CompactMeshWgs, frame: number, trail = 0): SpillFeatures {
  const f = Math.max(0, Math.min(frame, s.frames - 1))
  const from = trail > 0 ? Math.max(0, f - trail) : 0
  const particles: Feature<Point, { state: number }>[] = []
  const paths: Feature<LineString>[] = []
  for (let p = 0; p < s.particles; p++) {
    const here = particleLngLat(s, mesh, f, p)
    if (here) particles.push({ type: 'Feature', properties: { state: s.state[f * s.particles + p]! }, geometry: { type: 'Point', coordinates: here } })
    const coords: [number, number][] = []
    for (let k = from; k <= f; k++) {
      const q = particleLngLat(s, mesh, k, p)
      if (q) coords.push(q)
    }
    if (coords.length >= 2) paths.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } })
  }
  return { particles: { type: 'FeatureCollection', features: particles }, paths: { type: 'FeatureCollection', features: paths } }
}

/** Share of the released particles in each state at a frame, for the fate table. */
export function spillShares(counts: Record<string, number[]>, frame: number, total: number) {
  const at = (k: string) => counts[k]?.[Math.max(0, Math.min(frame, (counts[k]?.length ?? 1) - 1))] ?? 0
  const released = Math.max(0, total - at('pending') - at('unplaced'))
  const share = (k: string) => (released > 0 ? at(k) / released : 0)
  return {
    released,
    onWater: share('active'),
    stranded: share('stranded'),
    leftEdge: share('exited_edge'),
    intoPipes: share('exited_pipes'),
  }
}

/** "45 min", "2 h 10 min", for travel times. */
export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '—'
  const m = Math.round(sec / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} h ${r} min` : `${h} h`
}
