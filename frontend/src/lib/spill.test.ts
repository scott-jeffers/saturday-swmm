import { describe, expect, it } from 'vitest'
import { decodeSpillFrames, formatDuration, isSpillRamp, projectSpillPipes, SPILL_AGE_RAMP, SPILL_AGE_RAMPS, spillAgeRamp, spillFeatures, spillShares, spillTailFrames, spillTrailOpacity } from './spill'

const mesh = {
  vertices: [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
  triangles: [
    [0, 1, 2],
    [1, 3, 2],
  ],
}

function pack(tri: number[], w: number[], state: number[], pipe?: number[]) {
  const n = tri.length
  const buf = new ArrayBuffer(n * 21)
  new Int32Array(buf, 0, n).set(tri)
  new Float32Array(buf, n * 4, n * 2).set(w)
  new Uint8Array(buf, n * 12, n).set(state)
  const xy = new Float32Array(pipe ?? new Array(n * 2).fill(NaN))
  new Uint8Array(buf, n * 13, n * 8).set(new Uint8Array(xy.buffer))
  return buf
}

describe('spill frames', () => {
  // 3 frames, 2 particles. Particle 0 moves across both triangles; particle 1 leaves after frame 1.
  const buf = pack(
    [0, 0, 1, 1, 1, -1],
    [0, 0, 0.5, 0.5, 0.5, 0, 0.25, 0.25, 1, 0, 0, 0],
    [1, 1, 1, 1, 1, 3],
  )
  const s = decodeSpillFrames(buf, 3, 2)

  it('places particles on the mesh from barycentric weights', () => {
    const f0 = spillFeatures(s, mesh, 0)
    expect(f0.particles.features.map((p) => p.geometry.coordinates)).toEqual([
      [0, 0],
      [0.5, 0.5],
    ])
    const f2 = spillFeatures(s, mesh, 2)
    // Particle 0 ends at corner (1,1) of triangle 1; particle 1 has left.
    expect(f2.particles.features.map((p) => p.geometry.coordinates)).toEqual([[1, 1]])
  })

  it('keeps the path of a particle that left', () => {
    // Without times every stretch is in the first band: one feature, a line per particle.
    const f2 = spillFeatures(s, mesh, 2)
    expect(f2.paths.features).toHaveLength(1)
    const lines = f2.paths.features[0]!.geometry.coordinates
    expect(lines).toHaveLength(2)
    expect(lines[1]).toEqual([
      [0.5, 0.5],
      [0.75, 0.5],
    ])
    expect(spillFeatures(s, mesh, 2, 1).paths.features[0]!.geometry.coordinates[0]).toHaveLength(2)
  })

  it('cuts paths into bands of time since release, joined end to end', () => {
    const f2 = spillFeatures(s, mesh, 2, 0, { times: [0, 100, 200] })
    // Particle 0: hop 0->1 is age 0, hop 1->2 is age 0.5. Particle 1: one hop at age 0.
    expect(f2.paths.features.map((p) => p.properties.age)).toEqual([0.5 / 16, 8.5 / 16])
    const [young, old] = f2.paths.features
    expect(young!.geometry.coordinates).toEqual([
      [
        [0, 0],
        [1, 0.5],
      ],
      [
        [0.5, 0.5],
        [0.75, 0.5],
      ],
    ])
    expect(old!.geometry.coordinates).toEqual([
      [
        [1, 0.5],
        [1, 1],
      ],
    ])
  })

  it('places particles in the pipes from projected model points', () => {
    // 2 frames, 1 particle (odd count, so the pipe block is unaligned): in a pipe, then back on the surface.
    const b = pack([-1, 0], [0, 0, 0.5, 0.5], [6, 1], [2, 3, NaN, NaN])
    const p = projectSpillPipes(decodeSpillFrames(b, 2, 1), [10, 20], (x, y) => [x / 100, y / 100])
    expect(spillFeatures(p, mesh, 0).particles.features[0]!.geometry.coordinates).toEqual([0.12, 0.23])
    expect(spillFeatures(p, mesh, 1).paths.features[0]!.geometry.coordinates).toEqual([
      [
        [0.12, 0.23],
        [0.5, 0.5],
      ],
    ])
  })

  it('refuses a payload of the wrong size', () => {
    expect(() => decodeSpillFrames(new ArrayBuffer(10), 3, 2)).toThrow()
  })
})

describe('spill shares', () => {
  it('counts only released particles', () => {
    const counts = { pending: [10, 0], active: [0, 6], stranded: [0, 1], exited_edge: [0, 3], exited_pipes: [0, 0], unplaced: [0, 0] }
    expect(spillShares(counts, 0, 10).released).toBe(0)
    const s = spillShares(counts, 1, 10)
    expect(s.onWater).toBeCloseTo(0.6)
    expect(s.leftEdge).toBeCloseTo(0.3)
  })

  it('formats travel times', () => {
    expect(formatDuration(45 * 60)).toBe('45 min')
    expect(formatDuration(130 * 60)).toBe('2 h 10 min')
    expect(formatDuration(null)).toBe('—')
  })
})

describe('spill display options', () => {
  // 3 frames, 2 particles: particle 1 is released a frame later and is stranded at the end.
  const n = 6
  const buf = new ArrayBuffer(n * 21)
  new Int32Array(buf, 0, n).set([0, 0, 0, 0, 1, 1])
  new Float32Array(buf, n * 4, n * 2).fill(0.25)
  new Uint8Array(buf, n * 12, n).set([1, 0, 1, 1, 1, 2])
  new Uint8Array(buf, n * 13, n * 8).set(new Uint8Array(new Float32Array(n * 2).fill(NaN).buffer))
  const s = decodeSpillFrames(buf, 3, 2)

  it('ages particles from their own release', () => {
    const f = spillFeatures(s, mesh, 2, 0, { times: [0, 100, 200] })
    expect(f.particles.features.map((p) => p.properties.age)).toEqual([1, 0.5])
  })

  it('makes trails fainter the more particles there are, and tails a share of the trace', () => {
    expect(spillTrailOpacity(1000)).toBeCloseTo(0.15)
    expect(spillTrailOpacity(10)).toBe(0.35)
    expect(spillTrailOpacity(100000)).toBe(0.05)
    expect(spillTailFrames(72)).toBe(11)
    expect(spillTailFrames(5)).toBe(3)
  })

  it('hides groups and paths', () => {
    const f = spillFeatures(s, mesh, 2, 0, { hidden: new Set(['stranded', 'paths'] as const) })
    expect(f.particles.features).toHaveLength(1)
    expect(f.paths.features).toHaveLength(0)
  })
})

describe('spillAgeRamp', () => {
  it('defaults to amber to dark red, also for an unknown saved choice', () => {
    expect(spillAgeRamp(undefined)).toEqual(SPILL_AGE_RAMP)
    expect(spillAgeRamp('nope')).toEqual(SPILL_AGE_RAMP)
    expect(isSpillRamp('nope')).toBe(false)
  })
  it('gives each offered gradient its own stops', () => {
    for (const r of SPILL_AGE_RAMPS) {
      expect(isSpillRamp(r.id)).toBe(true)
      expect(spillAgeRamp(r.id)).toBe(r.stops)
      expect(r.stops.length).toBeGreaterThan(1)
    }
  })
})
