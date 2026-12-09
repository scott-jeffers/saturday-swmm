import { describe, expect, it } from 'vitest'
import { sizeLabel, suggestDiameter } from './pipeSizing'

describe('pipe sizes for a capacity check', () => {
  it('picks the next standard size that brings the pipe under the limit', () => {
    // 12 in at 1.5 × full: needs 12 × 1.5^(3/8) = 14.4 in → 15 in.
    const s = suggestDiameter(1, 1.5, 1, true)!
    expect(sizeLabel(s.size, true)).toBe('15 in')
    expect(s.expected).toBeLessThan(1)
    // A stricter target asks for more.
    expect(sizeLabel(suggestDiameter(1, 1.5, 0.8, true)!.size, true)).toBe('18 in')
    // SI: 300 mm at 2 × full → 300 × 2^(3/8) = 389 → 450 mm.
    expect(sizeLabel(suggestDiameter(0.3, 2, 1, false)!.size, false)).toBe('450 mm')
  })
  it('always goes up a size, and gives up past the largest', () => {
    expect(suggestDiameter(1, 1.01, 1, true)!.size).toBeGreaterThan(1)
    expect(suggestDiameter(12, 3, 1, true)).toBeNull()
  })
})
