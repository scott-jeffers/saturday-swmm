import { describe, expect, it } from 'vitest'
import { lineMetres, pointAlong } from './lineSamples'

describe('line samples', () => {
  const line: [number, number][] = [[0, 0], [0, 0.01], [0.01, 0.01]]
  it('measures and walks a bent line', () => {
    expect(lineMetres(line)).toBeCloseTo(2 * 1111.95, 0)
    expect(pointAlong(line, 0.5)[1]).toBeCloseTo(0.01, 5)
    expect(pointAlong(line, 0.75)[0]).toBeCloseTo(0.005, 4)
    expect(pointAlong(line, 1)).toEqual([0.01, 0.01])
  })
})
