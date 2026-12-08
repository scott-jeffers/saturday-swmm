import { describe, expect, it } from 'vitest'
import { cellToValue, compileExpr, ExprError, truthy, valueToCell, type Value } from './tableExpr'

const FIELDS = { id: 'ID', area: 'Area', pct_imperv: '% impervious', outlet: 'Outlet', width: 'Width', slope: 'Slope' }
const row: Record<string, Value> = { id: 'P001', area: 0.5261, pct_imperv: 98.65, outlet: 'MH002', width: 119.9, slope: null }
const run = (src: string, r = row) => compileExpr(src, FIELDS).run((k) => r[k] ?? null)

describe('tableExpr', () => {
  it('does arithmetic with precedence', () => {
    expect(run('1 + 2 * 3')).toBe(7)
    expect(run('(1 + 2) * 3')).toBe(9)
    expect(run('2 ^ 3 ^ 2')).toBe(512)
    expect(run('-2 ^ 2')).toBe(-4)
    expect(run('10 % 4')).toBe(2)
  })
  it('reads fields by key or [label], any case', () => {
    expect(run('width * 2')).toBeCloseTo(239.8)
    expect(run('[% impervious] > 90')).toBe(true)
    expect(run('AREA < 1')).toBe(true)
  })
  it('compares text without case, numbers as numbers', () => {
    expect(run('outlet = "mh002"')).toBe(true)
    expect(run("id != 'P002'")).toBe(true)
    expect(run('pct_imperv >= 98.65')).toBe(true)
  })
  it('combines with and / or / not', () => {
    expect(run('area > 0.5 and pct_imperv < 50')).toBe(false)
    expect(run('area > 0.5 or pct_imperv < 50')).toBe(true)
    expect(run('not (area > 0.5)')).toBe(false)
    expect(run('area > 0.5 && !(width < 100)')).toBe(true)
  })
  it('treats blanks as null', () => {
    expect(run('isblank(slope)')).toBe(true)
    expect(run('slope > 0')).toBe(false)
    expect(run('coalesce(slope, 0.5)')).toBe(0.5)
  })
  it('has functions', () => {
    expect(run('round(area * 43560, 1)')).toBe(22916.9)
    expect(run('max(1, width, 3)')).toBe(119.9)
    expect(run('if(area > 1, "big", "small")')).toBe('small')
    expect(run('contains(outlet, "H0")')).toBe(true)
    expect(run('startswith(id, "p")')).toBe(true)
    expect(run('concat(outlet, "-", 1)')).toBe('MH002-1')
    expect(run('"RG" + 2')).toBe('RG2')
    expect(run('replace(outlet, "MH", "J")')).toBe('J002')
  })
  it('explains mistakes', () => {
    expect(() => compileExpr('area >', FIELDS)).toThrow(ExprError)
    expect(() => compileExpr('nope > 1', FIELDS)).toThrow(/No column called “nope”/)
    expect(() => compileExpr('foo(1)', FIELDS)).toThrow(/No function/)
    expect(() => compileExpr('round()', FIELDS)).toThrow(/takes/)
    expect(() => compileExpr('"abc', FIELDS)).toThrow(/quote/)
    expect(() => run('area / 0')).toThrow(/Division by zero/)
    expect(() => run('outlet * 2')).toThrow(/needs a number/)
  })
  it('lists the fields it reads', () => {
    expect(compileExpr('area * [Width] + 1', FIELDS).fields.sort()).toEqual(['area', 'width'])
  })
  it('converts cells and results', () => {
    expect(valueToCell(0.1 + 0.2)).toBe('0.3')
    expect(valueToCell(true)).toBe('YES')
    expect(valueToCell(null)).toBe('')
    expect(cellToValue(' 2.5 ', true)).toBe(2.5)
    expect(cellToValue('', true)).toBe(null)
    expect(cellToValue('MH1', false)).toBe('MH1')
    expect(truthy('NO')).toBe(false)
    expect(truthy(0)).toBe(false)
    expect(truthy('YES')).toBe(true)
  })
})
