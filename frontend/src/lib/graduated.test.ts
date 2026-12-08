import { describe, expect, it } from 'vitest'
import { gradColor, gradExpression, gradLegend, gradScale, defaultGraduated } from './graduated'

describe('graduated colours', () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  it('splits into classes with one colour each', () => {
    const s = gradScale(values, { ...defaultGraduated('x'), method: 'equal', classes: 5 })!
    expect(s.mode).toBe('classes')
    expect(s.colors).toHaveLength(5)
    expect(s.edges).toHaveLength(6)
    expect(gradLegend(s)).toHaveLength(5)
    expect(gradColor(1, s)).toBe(s.colors[0])
    expect(gradColor(10, s)).toBe(s.colors[4])
  })
  it('makes a smooth gradient between the ends', () => {
    const s = gradScale(values, { ...defaultGraduated('x'), mode: 'continuous' })!
    expect(s.edges).toEqual([1, 10])
    expect(gradColor(1, s)).toBe(s.colors[0])
    expect(gradColor(10, s)).toBe(s.colors[s.colors.length - 1])
    expect(gradColor(5.5, s)).toMatch(/^#[0-9a-f]{6}$/)
  })
  it('returns nothing without values', () => {
    expect(gradScale([], defaultGraduated('x'))).toBeNull()
  })
  it('builds a MapLibre expression with a fallback', () => {
    const s = gradScale(values, defaultGraduated('x'))!
    const e = gradExpression('x', s, '#123456') as unknown[]
    expect(e[0]).toBe('case')
    expect(e[e.length - 1]).toBe('#123456')
  })
})
