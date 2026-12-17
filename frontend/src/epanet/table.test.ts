import { describe, expect, it } from 'vitest'
import { ExprError, isTrue, parseExpr } from './expr'
import { columnSummary } from './stats'

const cols = ['ID', 'Type', 'Elevation', 'Base demand', 'Lowest pressure', 'Pressure']
const row = (vals: (number | string | null)[]) => (c: number) => vals[c]
const r1 = row(['J1', 'Junction', 450, 0.01, 30, 42])

describe('Table expressions', () => {
  it('compares columns with numbers, longest column name first', () => {
    expect(isTrue(parseExpr('Lowest pressure < 35', cols)(r1))).toBe(true)
    expect(isTrue(parseExpr('pressure < 35', cols)(r1))).toBe(false)
    expect(isTrue(parseExpr('Pressure >= 42 and Elevation > 400', cols)(r1))).toBe(true)
    expect(isTrue(parseExpr('Elevation < 100 or not (Type = Tank)', cols)(r1))).toBe(true)
  })
  it('does arithmetic for Set a column', () => {
    expect(parseExpr('Base demand * 1.3', cols)(r1)).toBeCloseTo(0.013)
    expect(parseExpr('(Elevation - 50) / 2', cols)(r1)).toBe(200)
    expect(parseExpr('-Elevation', cols)(r1)).toBe(-450)
    expect(parseExpr('12', cols)(r1)).toBe(12)
  })
  it('matches text without regard to case', () => {
    expect(isTrue(parseExpr('Type = junction', cols)(r1))).toBe(true)
    expect(isTrue(parseExpr("ID = 'J1'", cols)(r1))).toBe(true)
    expect(isTrue(parseExpr('ID != J2', cols)(r1))).toBe(true)
  })
  it('treats blanks as no match and says what is wrong', () => {
    expect(isTrue(parseExpr('Pressure < 35', cols)(row(['J2', 'Junction', 1, 0, null, null])))).toBe(false)
    expect(() => parseExpr('Pressure <', cols)).toThrow(ExprError)
    expect(() => parseExpr('(Pressure < 3', cols)).toThrow(ExprError)
    expect(() => parseExpr('', cols)).toThrow(ExprError)
  })
})

describe('Column summary', () => {
  it('skips blanks', () => {
    expect(columnSummary([1, null, 3, NaN, 5])).toEqual({ min: 1, mean: 3, max: 5, n: 3 })
    expect(columnSummary([null])).toBeNull()
  })
})

describe('Run statistics', () => {
  it('finds the lowest, highest and average of each element, flow by size', async () => {
    const { runStats, valuesFor } = await import('./stats')
    const series = [[1, -4], [3, 2], [2, -1]]
    const fake = { nNodes: 2, nLinks: 2, periods: 3, values: (_k: string, _v: string, p: number) => Float32Array.from(series[p]) } as unknown as import('./out').EpanetOut
    const s = runStats(fake, 'node', 'pressure')
    expect([...s.min]).toEqual([1, -4])
    expect([...s.max]).toEqual([3, 2])
    expect(s.mean[0]).toBeCloseTo(2)
    expect([...valuesFor(fake, 'link', 'flow', 'max', 0)]).toEqual([3, 4])
    expect([...valuesFor(fake, 'link', 'flow', 'now', 1)]).toEqual([3, 2])
  })
})
