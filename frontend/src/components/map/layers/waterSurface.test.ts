import { describe, expect, it } from 'vitest'
import { DEPTH_RANGE, fillWaterBytes, SPEED_RANGE, waterShaders } from './waterSurface'

const scratch = (n: number) => ({ sumD: new Float32Array(n), sumS: new Float32Array(n), cnt: new Uint16Array(n) })

describe('fillWaterBytes', () => {
  // Two triangles sharing the edge 1-2: 0-1-2 and 1-3-2.
  const tris = new Uint32Array([0, 1, 2, 1, 3, 2])

  it('averages depth and speed onto shared corners', () => {
    const out = new Uint8Array(12)
    fillWaterBytes(tris, 4, new Float32Array([DEPTH_RANGE, 0]), new Float32Array([SPEED_RANGE, 0]), out, scratch(4))
    // Corner 0 is only in the wet cell: full depth and speed.
    expect([out[0], out[1]]).toEqual([255, 255])
    // Corner 1 is shared with a dry cell: half depth (sqrt-encoded), half speed.
    expect(out[2]).toBe(Math.round(Math.sqrt(0.5) * 255))
    expect(out[3]).toBe(Math.round(0.5 * 255))
    // The dry cell's corner 3 reads dry.
    expect([out[8], out[9]]).toEqual([0, 0])
  })

  it('keeps a lone shallow wet cell visible and ignores speed on dry cells', () => {
    const out = new Uint8Array(12)
    fillWaterBytes(tris, 4, new Float32Array([0.02, 0]), new Float32Array([1, 5]), out, scratch(4))
    for (let k = 0; k < 3; k++) expect(out[k * 2]).toBeGreaterThan(0)
    expect(out[9]).toBe(0)
  })
})

describe('waterShaders', () => {
  it('builds WebGL1 and WebGL2 sources', () => {
    const g1 = waterShaders(false)
    const g2 = waterShaders(true)
    expect(g2.vs.startsWith('#version 300 es')).toBe(true)
    expect(g1.vs).not.toContain('#version')
    expect(g1.fs).toContain('gl_FragColor')
  })
})
