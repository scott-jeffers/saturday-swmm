import { describe, expect, it } from 'vitest'
import { contourLevels, meshContours, velocityArrows, vertexValues } from './meshOverlays'

// A strip of four triangles along x: 0..2, y 0..1. Depth rises to the east.
const mesh = {
  vertices: [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]],
  triangles: [[0, 1, 4], [0, 4, 3], [1, 2, 5], [1, 5, 4]],
}
const depth = [0, 0, 2, 2]

describe('2D overlays', () => {
  it('picks round contour steps in the display unit', () => {
    expect(contourLevels(3.2, true)).toEqual([0.5, 1, 1.5, 2, 2.5, 3])
    expect(contourLevels(0, true)).toEqual([])
    expect(contourLevels(0.5, false)).toEqual([0.1, 0.2, 0.3, 0.4])
  })

  it('averages cells to corners', () => {
    const v = vertexValues(mesh, depth)
    expect(v[0]).toBe(0)
    expect(v[2]).toBe(2)
    expect(v[1]).toBeCloseTo(4 / 3)
  })

  it('chains a contour across triangles into one line', () => {
    const fc = meshContours(mesh, depth, [1])
    expect(fc.features).toHaveLength(1)
    const xs = fc.features[0].geometry.coordinates.map((c) => c[0])
    expect(Math.min(...xs)).toBeGreaterThan(0)
    expect(Math.max(...xs)).toBeLessThan(2)
    expect(fc.features[0].geometry.coordinates.length).toBeGreaterThanOrEqual(3)
  })

  it('points arrows downstream and skips dry cells', () => {
    const fc = velocityArrows(mesh, [0, 0, 1, 1], [0, 0, 0, 0], depth, { bins: 1 })
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0].properties.bearing).toBe(90)
    expect(fc.features[0].properties.speed).toBe(1)
  })
})
