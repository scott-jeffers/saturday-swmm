import { describe, expect, it } from 'vitest'
import { gageTotals, mergeGageRain } from './gageRain'

describe('all gages on one chart', () => {
  it('lines gages up on the earliest start', () => {
    const a = { name: 'A', startMs: 0, pts: [{ timeHr: 0, value: 1 }, { timeHr: 1, value: 2 }] }
    const b = { name: 'B', startMs: 3_600_000, pts: [{ timeHr: 0, value: 5 }] }
    const { rows, names } = mergeGageRain([a, b, { name: 'C', startMs: 0, pts: [] }])
    expect(names).toEqual(['A', 'B'])
    expect(rows).toEqual([{ timeHr: 0, A: 1 }, { timeHr: 1, A: 2, B: 5 }])
  })
  it('totals a gage', () => {
    expect(gageTotals([{ timeHr: 0, value: 1, cumulative: 0 }, { timeHr: 0.5, value: 2, cumulative: 0.5 }])).toEqual({ total: 1.5, peak: 2 })
  })
})
