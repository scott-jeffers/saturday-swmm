import { describe, expect, it } from 'vitest'
import { decodeSpillFrames, formatDuration, projectSpillPipes, spillFeatures, spillShares } from './spill'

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
    const f2 = spillFeatures(s, mesh, 2)
    expect(f2.paths.features).toHaveLength(2)
    expect(f2.paths.features[1]!.geometry.coordinates).toEqual([
      [0.5, 0.5],
      [0.75, 0.5],
    ])
    expect(spillFeatures(s, mesh, 2, 1).paths.features[0]!.geometry.coordinates).toHaveLength(2)
  })

  it('places particles in the pipes from projected model points', () => {
    // 2 frames, 1 particle (odd count, so the pipe block is unaligned): in a pipe, then back on the surface.
    const b = pack([-1, 0], [0, 0, 0.5, 0.5], [6, 1], [2, 3, NaN, NaN])
    const p = projectSpillPipes(decodeSpillFrames(b, 2, 1), [10, 20], (x, y) => [x / 100, y / 100])
    expect(spillFeatures(p, mesh, 0).particles.features[0]!.geometry.coordinates).toEqual([0.12, 0.23])
    expect(spillFeatures(p, mesh, 1).paths.features[0]!.geometry.coordinates).toEqual([
      [0.12, 0.23],
      [0.5, 0.5],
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
