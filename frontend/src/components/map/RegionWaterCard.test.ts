import { describe, expect, it } from 'vitest'
import { fmtBig, fmtElapsed } from './RegionWaterCard'
import { waterLine } from './CrossSectionCard'

describe('region and section helpers', () => {
  it('formats big volumes and elapsed times', () => {
    expect(fmtBig(1234567)).toBe('1.23 M')
    expect(fmtBig(12345)).toBe('12,345')
    expect(fmtBig(3.214)).toBe('3.21')
    expect(fmtElapsed(9900)).toBe('+2:45')
    expect(fmtElapsed(90000)).toBe('+1d 1:00')
  })

  it('draws water only where it is wet and above the ground', () => {
    const s = {
      length: 30, unit: 'ft' as const, metres_per_unit: 0.3048,
      distance: [0, 10, 20, 30], face: [0, 0, 1, -1], ground: [10, 9.8, 12, null],
      face_bed: { '0': 9.9, '1': 11.9 }, max_depth: {}, points: [] as [number, number][],
    }
    const depth: Record<number, number> = { 0: 0.5, 1: 0.005 }
    expect(waterLine(s, (f) => depth[f] ?? null)).toEqual([10.4, 10.4, null, null])
  })
})
