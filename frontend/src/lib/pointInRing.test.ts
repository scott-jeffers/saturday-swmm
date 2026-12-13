import { describe, expect, it } from 'vitest'
import { pointInRing } from './pointInRing'

describe('pointInRing', () => {
  const l: [number, number][] = [[0, 0], [10, 0], [10, 10], [5, 3], [0, 10]]
  it('handles a concave loop', () => {
    expect(pointInRing([2, 2], l)).toBe(true)
    expect(pointInRing([5, 8], l)).toBe(false)
    expect(pointInRing([12, 5], l)).toBe(false)
  })
})
