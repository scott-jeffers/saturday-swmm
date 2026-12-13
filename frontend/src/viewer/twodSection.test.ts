import { describe, expect, it } from 'vitest'
import proj4 from 'proj4'
import { readMeshZ, sectionAlong, TriangleGrid } from './twodSection'
import type { TwoDPackage } from './twod'

// Two triangles over a 100 m square in UTM 32N, the ground rising from 10 m (west) to 20 m (east).
const crs = 'EPSG:25832'
const x0 = 500000, y0 = 6000000
const vertices = new Float64Array([x0, y0, x0 + 100, y0, x0 + 100, y0 + 100, x0, y0 + 100])
const triangles = new Uint32Array([0, 1, 2, 0, 2, 3])
const pkg = { header: { crs, vertex_count: 4 }, vertices, triangles, envelope: new Float32Array([0.5, 0]) } as unknown as TwoDPackage

function zFile(z: number[], first = [x0, y0]) {
  const buf = new ArrayBuffer(24 + z.length * 4)
  const dv = new DataView(buf)
  ;[...'SSZ1'].forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)))
  dv.setUint32(4, z.length, true)
  dv.setFloat64(8, first[0]!, true)
  dv.setFloat64(16, first[1]!, true)
  z.forEach((v, i) => dv.setFloat32(24 + i * 4, v, true))
  return buf
}

describe('2D cross-section in the browser', () => {
  it('reads the mesh heights only when they match the package', () => {
    expect(readMeshZ(zFile([10, 20, 20, 10]), pkg)).toEqual(new Float32Array([10, 20, 20, 10]))
    expect(readMeshZ(zFile([10, 20, 20]), pkg)).toBeNull()
    expect(readMeshZ(zFile([10, 20, 20, 10], [0, 0]), pkg)).toBeNull()
  })

  it('samples the mesh ground and the deepest water along a line', () => {
    const z = readMeshZ(zFile([10, 20, 20, 10]), pkg)!
    const grid = new TriangleGrid(vertices, triangles)
    const toWgs = (x: number, y: number) => proj4(crs, 'WGS84', [x, y]) as [number, number]
    const s = sectionAlong(pkg, grid, z, [toWgs(x0 + 1, y0 + 50), toWgs(x0 + 99, y0 + 50)], false)
    expect(s.length).toBeCloseTo(98, 0)
    expect(s.ground[0]).toBeCloseTo(10.1, 1)
    expect(s.ground[s.ground.length - 1]).toBeCloseTo(19.9, 1)
    expect(new Set(s.face)).toEqual(new Set([0, 1]))
    expect(s.max_depth['0']).toBeCloseTo(0.5)
    expect(s.face_bed['0']).toBeCloseTo(50 / 3)
    // Without the heights: the cells and water still, no ground.
    const bare = sectionAlong(pkg, grid, null, [toWgs(x0 + 1, y0 + 50), toWgs(x0 + 99, y0 + 50)], false)
    expect(bare.ground.every((g) => g == null)).toBe(true)
    expect(bare.max_depth['0']).toBeCloseTo(0.5)
  })
})
