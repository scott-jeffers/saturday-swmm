import { describe, expect, it } from 'vitest'
import { buildLod, chunkBoxes, mortonOrder, vertexTriangles, visibleRuns } from './meshSpatial'

describe('meshSpatial', () => {
  it('puts nearby points next to each other in Morton order', () => {
    const cx = new Float64Array([0, 10, 0.1, 10.1])
    const cy = new Float64Array([0, 10, 0.1, 10.1])
    const o = Array.from(mortonOrder(cx, cy))
    expect(o.sort()).toEqual([0, 1, 2, 3])
    const order = mortonOrder(cx, cy)
    const pos = (i: number) => order.indexOf(i)
    expect(Math.abs(pos(0) - pos(2))).toBe(1)
    expect(Math.abs(pos(1) - pos(3))).toBe(1)
  })

  it('finds the chunks in a box and merges neighbours', () => {
    // 6 one-point items on a line x = 0..5, chunks of 2.
    const xy = new Float64Array([0, 0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0])
    const ch = chunkBoxes(xy, 1, 2)
    expect(Array.from(ch.start)).toEqual([0, 2, 4, 6])
    expect(visibleRuns(ch, 1.5, -1, 3.5, 1)).toEqual([2, 2])
    expect(visibleRuns(ch, 0.5, -1, 4.5, 1)).toEqual([0, 6])
    expect(visibleRuns(ch, 10, -1, 11, 1)).toEqual([])
  })

  it('lists each vertex’s triangles', () => {
    const tris = new Uint32Array([0, 1, 2, 1, 3, 2])
    const v = vertexTriangles(tris, 4)
    const of = (i: number) => Array.from(v.list.slice(v.start[i], v.start[i + 1]))
    expect(of(0)).toEqual([0])
    expect(of(1)).toEqual([0, 1])
    expect(of(2)).toEqual([0, 1])
    expect(of(3)).toEqual([1])
    expect(v.maxCount).toBe(2)
  })

  it('merges vertices closer than a pixel and keeps each triangle’s own cell', () => {
    // A strip of tiny triangles (1e-9 Mercator wide) and one big one.
    const n = 30
    const corners: number[] = []
    const cornerTri: number[] = []
    const cornerVert: number[] = []
    for (let t = 0; t < n; t++) {
      const x = 0.5 + t * 1e-9
      corners.push(x, 0.5, x + 1e-9, 0.5, x, 0.5 + 1e-9)
      cornerTri.push(t, t, t)
      cornerVert.push(t * 3, t * 3 + 1, t * 3 + 2)
    }
    corners.push(0.4, 0.4, 0.41, 0.4, 0.4, 0.41)
    cornerTri.push(n, n, n)
    cornerVert.push(900, 901, 902)
    const c = new Float32Array(corners)
    const lod = buildLod(10, c, new Uint32Array(cornerTri), new Uint32Array(cornerVert), new Float32Array(c.length))
    expect(lod).not.toBeNull()
    expect(lod!.triangles).toBe(1)
    expect(Array.from(lod!.tri)).toEqual([n, n, n])
  })

  it('gives up when merging would barely help', () => {
    const c = new Float32Array([0.1, 0.1, 0.2, 0.1, 0.1, 0.2])
    expect(buildLod(10, c, new Uint32Array([0, 0, 0]), new Uint32Array([0, 1, 2]), new Float32Array(6))).toBeNull()
  })
})
