import { describe, expect, it } from 'vitest'
import { readoutText, triangleUnder } from './cursorReadout'

describe('triangleUnder', () => {
  // A 20×20 grid of squares split into two triangles each.
  const vertices: number[][] = []
  for (let j = 0; j <= 20; j++) for (let i = 0; i <= 20; i++) vertices.push([i * 0.001, j * 0.001])
  const triangles: number[][] = []
  for (let j = 0; j < 20; j++)
    for (let i = 0; i < 20; i++) {
      const a = j * 21 + i
      triangles.push([a, a + 1, a + 22], [a, a + 22, a + 21])
    }
  const mesh = { vertices, triangles }

  it('finds the same triangle as a brute-force search', () => {
    for (const [x, y] of [[0.0053, 0.0011], [0.0011, 0.0053], [0.0199, 0.0199], [0.0001, 0.0001]]) {
      const t = triangleUnder(mesh, x, y)
      expect(t).not.toBeNull()
      const [a, b, c] = triangles[t!].map((k) => vertices[k])
      const s = (p: number[], q: number[]) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
      const signs = [s(a, b), s(b, c), s(c, a)]
      expect(signs.every((v) => v >= 0) || signs.every((v) => v <= 0)).toBe(true)
    }
  })

  it('is null outside the mesh', () => {
    expect(triangleUnder(mesh, -0.001, 0.005)).toBeNull()
    expect(triangleUnder(mesh, 0.005, 0.03)).toBeNull()
  })
})

describe('readoutText', () => {
  it('shows ground, depth and WSE in feet for US models', () => {
    expect(readoutText({ us: true, groundM: 600, depth: 2, depthUnit: 'm', peak: false })).toBe('Ground 1,969 ft  ·  Depth 6.56 ft  ·  WSE 1,975 ft')
  })
  it('says dry for a dry cell and waits for the ground tile', () => {
    expect(readoutText({ us: false, groundM: undefined, depth: 0.001, depthUnit: 'm', peak: true })).toBe('Ground …  ·  Peak depth dry')
  })
})
