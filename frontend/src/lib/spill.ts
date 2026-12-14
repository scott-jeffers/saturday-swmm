/**
 * A spill tracked through the saved 2D run: decode the backend's frames and
 * turn one moment into map features (the particles and the paths they took).
 *
 * The backend sends each particle's triangle and barycentric weights, so a
 * particle on the surface is placed on the mesh the map already has in WGS84.
 * A particle in the pipes comes as a model-coordinate point (relative to the
 * summary's pipe_origin), projected once with projectSpillPipes.
 */

import type { Feature, FeatureCollection, MultiLineString, Point } from 'geojson'
import type { CompactMeshWgs } from './meshGeoJson'

/** Particle states, as the backend codes them. */
export const SPILL_STATE = {
  pending: 0,
  active: 1,
  stranded: 2,
  exitedEdge: 3,
  exitedPipes: 4,
  unplaced: 5,
  inPipes: 6,
  exitedOutfall: 7,
} as const

export type SpillFrames = {
  frames: number
  particles: number
  tri: Int32Array // [frame * particles + p], -1 when not on the surface
  w: Float32Array // [(frame * particles + p) * 2 + 0|1] = w1, w2
  state: Uint8Array
  /** [(frame * particles + p) * 2 + 0|1] = x, y in the pipes (model units from pipe_origin), NaN elsewhere. */
  pipeXY: Float32Array
  /** The same, projected: lng, lat (NaN off the pipes). Filled by projectSpillPipes. */
  pipeLngLat?: Float64Array
}

const ENTRY_BYTES = 4 + 8 + 1 + 8

export function decodeSpillFrames(buf: ArrayBuffer, frames: number, particles: number): SpillFrames {
  const n = frames * particles
  if (buf.byteLength !== n * ENTRY_BYTES)
    throw new Error(`Spill frames are ${buf.byteLength} bytes; expected ${n * ENTRY_BYTES}`)
  // The pipe block starts at 13·n bytes, which isn't 4-byte aligned for odd n: copy it out.
  const pipeXY = new Float32Array(n * 2)
  new Uint8Array(pipeXY.buffer).set(new Uint8Array(buf, n * 13, n * 8))
  return {
    frames,
    particles,
    tri: new Int32Array(buf, 0, n),
    w: new Float32Array(buf, n * 4, n * 2),
    state: new Uint8Array(buf, n * 12, n),
    pipeXY,
  }
}

/** Project the pipe positions to lng/lat once, so drawing a frame stays cheap. */
export function projectSpillPipes(
  s: SpillFrames,
  origin: [number, number],
  toWgs: (x: number, y: number) => [number, number],
): SpillFrames {
  const n = s.frames * s.particles
  const out = new Float64Array(n * 2).fill(NaN)
  for (let i = 0; i < n; i++) {
    const x = s.pipeXY[i * 2]!
    if (Number.isNaN(x)) continue
    const [lng, lat] = toWgs(origin[0] + x, origin[1] + s.pipeXY[i * 2 + 1]!)
    out[i * 2] = lng
    out[i * 2 + 1] = lat
  }
  return { ...s, pipeLngLat: out }
}

/** Longitude/latitude of particle p at frame f (on the surface or in a pipe), or null when it's neither. */
export function particleLngLat(s: SpillFrames, mesh: CompactMeshWgs, f: number, p: number): [number, number] | null {
  const i = f * s.particles + p
  const t = s.tri[i]!
  if (t < 0) {
    const ll = s.pipeLngLat
    if (!ll || Number.isNaN(ll[i * 2]!)) return null
    return [ll[i * 2]!, ll[i * 2 + 1]!]
  }
  const tri = mesh.triangles[t]
  if (!tri) return null
  const a = mesh.vertices[tri[0]!], b = mesh.vertices[tri[1]!], c = mesh.vertices[tri[2]!]
  if (!a || !b || !c) return null
  const w1 = s.w[i * 2]!, w2 = s.w[i * 2 + 1]!
  const w0 = 1 - w1 - w2
  return [w0 * a[0]! + w1 * b[0]! + w2 * c[0]!, w0 * a[1]! + w1 * b[1]! + w2 * c[1]!]
}

export type SpillFeatures = {
  /** state: SPILL_STATE code; age: 0..1, time since release over the whole trace. */
  particles: FeatureCollection<Point, { state: number; age: number }>
  /**
   * The paths, cut into bands of time since release (age 0..1, the middle of
   * the band), one feature per band, so each stretch of a trail is coloured by
   * how long after the release the spill got there.
   */
  paths: FeatureCollection<MultiLineString, { age: number }>
}

/**
 * Colours for time since release, just released (light amber) to oldest (dark
 * red). Paths and particles coloured by age share it, so one legend bar reads for both.
 */
export const SPILL_AGE_RAMP = ['#fcd34d', '#f97316', '#dc2626', '#7f1d1d'] as const

export type SpillRampId = 'amber' | 'heat' | 'viridis' | 'spectral' | 'rainbow' | 'greens'

/**
 * Gradients the spill card offers for time since release, first is the default.
 * Heat and Greens are the graduated-colour ramps, Viridis and Blue to red the terrain-shading ones.
 */
export const SPILL_AGE_RAMPS: { id: SpillRampId; name: string; stops: readonly string[] }[] = [
  { id: 'amber', name: 'Amber to dark red', stops: SPILL_AGE_RAMP },
  { id: 'heat', name: 'Heat', stops: ['#ffffb2', '#fecc5c', '#fd8d3c', '#f03b20', '#bd0026'] },
  { id: 'viridis', name: 'Viridis', stops: ['#fde725', '#5ec962', '#21918c', '#3b528b', '#440154'] },
  { id: 'spectral', name: 'Blue to red', stops: ['#2c7bb6', '#abd9e9', '#ffffbf', '#fdae61', '#d7191c'] },
  { id: 'rainbow', name: 'Blue to yellow', stops: ['#2563eb', '#14b8a6', '#84cc16', '#facc15'] },
  { id: 'greens', name: 'Greens', stops: ['#c7e9c0', '#a1d99b', '#74c476', '#31a354', '#006d2c'] },
]

/** The stops for a gradient id (the default for anything unknown, e.g. an old saved preference). */
export function spillAgeRamp(id: string | null | undefined): readonly string[] {
  return (SPILL_AGE_RAMPS.find((r) => r.id === id) ?? SPILL_AGE_RAMPS[0]!).stops
}

export function isSpillRamp(v: string | null | undefined): v is SpillRampId {
  return SPILL_AGE_RAMPS.some((r) => r.id === v)
}

/** How many bands of time since release the trails are cut into. */
export const SPILL_TRAIL_BANDS = 16

/**
 * How see-through each trail is: overlapping trails add up, so the main route
 * shows dark and a lone straggler stays faint. Fainter the more particles there are.
 */
export function spillTrailOpacity(particles: number): number {
  return Math.min(0.35, Math.max(0.05, 150 / Math.max(1, particles)))
}

/** Frames in a comet tail: the last 15% of the trace, at least 3 frames. */
export function spillTailFrames(frames: number): number {
  return Math.max(3, Math.round(frames * 0.15))
}

/** Groups of particles the card can hide. */
export type SpillGroup = 'water' | 'stranded' | 'pipes' | 'paths'

const GROUP_OF: Partial<Record<number, SpillGroup>> = {
  [SPILL_STATE.active]: 'water',
  [SPILL_STATE.stranded]: 'stranded',
  [SPILL_STATE.inPipes]: 'pipes',
}

/** The frame each particle was first released at (-1 if never). */
export function releaseFrames(s: SpillFrames): Int32Array {
  const out = new Int32Array(s.particles).fill(-1)
  for (let p = 0; p < s.particles; p++)
    for (let f = 0; f < s.frames; f++) {
      const st = s.state[f * s.particles + p]!
      if (st !== SPILL_STATE.pending && st !== SPILL_STATE.unplaced) {
        out[p] = f
        break
      }
    }
  return out
}

/**
 * The particles at frame `frame`, and each one's path up to then (the last
 * `trail` frames, or the whole way with trail <= 0). A particle that has left
 * the model keeps the path it took, ending where it left. Paths follow pipes as
 * straight hops between saved frames. `times` (seconds per frame) gives each
 * particle's age and colours its path by time since release; `hidden` leaves out groups.
 */
export function spillFeatures(
  s: SpillFrames,
  mesh: CompactMeshWgs,
  frame: number,
  trail = 0,
  opts: { times?: number[]; released?: Int32Array; hidden?: ReadonlySet<SpillGroup> } = {},
): SpillFeatures {
  const f = Math.max(0, Math.min(frame, s.frames - 1))
  const from = trail > 0 ? Math.max(0, f - trail) : 0
  const hidden = opts.hidden
  const times = opts.times
  const released = opts.released ?? (times ? releaseFrames(s) : undefined)
  const span = times && times.length > 1 ? Math.max(1e-9, times[times.length - 1]! - times[0]!) : 1
  const particles: Feature<Point, { state: number; age: number }>[] = []
  // Each band's stretches of trail, across all particles.
  const bands: [number, number][][][] = Array.from({ length: SPILL_TRAIL_BANDS }, () => [])
  const showPaths = !hidden?.has('paths')
  const ageAt = (k: number, r: number) => (times && r >= 0 ? Math.min(1, Math.max(0, (times[k]! - times[r]!) / span)) : 0)
  const bandOf = (age: number) => Math.min(SPILL_TRAIL_BANDS - 1, Math.floor(age * SPILL_TRAIL_BANDS))
  for (let p = 0; p < s.particles; p++) {
    const st = s.state[f * s.particles + p]!
    const group = GROUP_OF[st]
    const here = group && hidden?.has(group) ? null : particleLngLat(s, mesh, f, p)
    const r = released?.[p] ?? -1
    if (here) particles.push({ type: 'Feature', properties: { state: st, age: ageAt(f, r) }, geometry: { type: 'Point', coordinates: here } })
    if (!showPaths) continue
    // Walk the path; a hop from frame k to k+1 takes the band of its start, and a
    // new stretch starts (sharing the hop's first point) where the band changes.
    let prev: [number, number] | null = null
    let prevK = -1
    let run: [number, number][] | null = null
    let runBand = -1
    for (let k = from; k <= f; k++) {
      const q = particleLngLat(s, mesh, k, p)
      if (!q) continue
      if (prev) {
        const b = bandOf(ageAt(prevK, r))
        if (!run || b !== runBand) {
          if (run && run.length >= 2) bands[runBand]!.push(run)
          run = [prev]
          runBand = b
        }
        run.push(q)
      }
      prev = q
      prevK = k
    }
    if (run && run.length >= 2) bands[runBand]!.push(run)
  }
  const paths: Feature<MultiLineString, { age: number }>[] = []
  bands.forEach((lines, b) => {
    if (lines.length) paths.push({ type: 'Feature', properties: { age: (b + 0.5) / SPILL_TRAIL_BANDS }, geometry: { type: 'MultiLineString', coordinates: lines } })
  })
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
    inPipes: share('in_pipes'),
    leftOutfall: share('exited_outfall'),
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
