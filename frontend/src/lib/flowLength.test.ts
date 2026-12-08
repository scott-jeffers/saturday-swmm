import { describe, expect, it } from 'vitest'
import { flowLengthOf, widthFor } from './flowLength'
import { cellProblem, columnsFor } from './tableColumns'

describe('flow length', () => {
  it('is area ÷ width in ft (acres) or m (hectares)', () => {
    expect(flowLengthOf(1, 43560 / 200, true)).toBe(200)
    expect(flowLengthOf('2', '100', false)).toBe(200)
    expect(widthFor(1, 200, true)).toBe(217.8)
    expect(widthFor(2, 200, false)).toBe(100)
  })
  it('round-trips a width without noise', () => {
    for (const [a, w, us] of [[4.25, 500, true], [0.37, 81.3, false], [12.9, 1234.5, true]] as const) {
      expect(Math.abs(widthFor(a, flowLengthOf(a, w, us), us)! - w) / w).toBeLessThan(1e-4)
    }
  })
  it('gives nothing for missing, zero or negative values', () => {
    expect(flowLengthOf(1, 0, true)).toBeNull()
    expect(flowLengthOf('', 100, true)).toBeNull()
    expect(widthFor(1, -5, true)).toBeNull()
    expect(widthFor(0, 100, true)).toBeNull()
  })
  it('swaps Width for Flow length in the table with the preference on', () => {
    const keys = columnsFor('subcatchments', null, true).map((c) => c.key)
    expect(keys).toContain('flow_length')
    expect(keys).not.toContain('width')
    expect(columnsFor('subcatchments').map((c) => c.key)).toContain('width')
    const col = columnsFor('subcatchments', null, true).find((c) => c.key === 'flow_length')!
    expect(cellProblem(col, '0', new Set())).toBe('Must be greater than zero')
  })
})
