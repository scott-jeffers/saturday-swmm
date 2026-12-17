import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { curvePoints, onSpans, peakOf, pumpCurve, systemFlows, windowStats } from './graphData'

describe('Graph data', () => {
  it('reads a curve and draws EPANET’s one-point pump curve', () => {
    const text = '[CURVES]\n;ID Flow Head\n C1 100 200 ;design\n C2 0 300\n C2 50 250\n C2 100 100\n'
    expect(curvePoints(text, 'C1')).toEqual([[100, 200]])
    const c = pumpCurve(curvePoints(text, 'C1'), 4)
    expect(c[0][1]).toBeCloseTo(266.67, 1)
    expect(c[2][0]).toBe(100)
    expect(c[2][1]).toBeCloseTo(200, 6)
    expect(c[4][1]).toBeCloseTo(0, 6)
    const c3 = pumpCurve(curvePoints(text, 'C2'), 10)
    expect(c3[0]).toEqual([0, 300])
    expect(c3[c3.length - 1][1]).toBeCloseTo(0, 4)
  })
  it('adds up demand and supply each time', () => {
    const m = parseEpanet('[JUNCTIONS]\n J1 0 1\n J2 0 1\n[RESERVOIRS]\n R1 100\n[TANKS]\n T1 0 1 0 2 10\n[PIPES]\n P1 R1 J1 1 1 1\n P2 J1 J2 1 1 1\n P3 J2 T1 1 1 1\n')
    const d = [Float32Array.from([1, 2, -2.5, -0.5])]
    const out = { nodeIds: ['J1', 'J2', 'R1', 'T1'], periods: 1, time: () => 3600, values: () => d[0] } as unknown as import('./out').EpanetOut
    expect(systemFlows(out, m)).toEqual([{ t: 1, demand: 3, reservoirs: 2.5, tanks: 0.5 }])
  })
  it('summarises a window and its volume', () => {
    const s = windowStats([0, 1, 2, 3], [1, 2, 3, 4], 1, 2, true)!
    expect(s.min).toBe(2)
    expect(s.max).toBe(3)
    expect([s.minAt, s.maxAt]).toEqual([1, 2])
    expect(s.volume).toBeCloseTo(2.5 * 3600)
    expect(windowStats([0], [1], 5, 6, false)).toBeNull()
  })
})

describe('Graph labels and strips', () => {
  const t = [0, 1, 2, 3, 4]
  it('labels the highest point, or the lowest for pressure, inside the window', () => {
    expect(peakOf(t, [1, 5, 3, 9, 2], 0, 4)).toEqual({ t: 3, v: 9 })
    expect(peakOf(t, [1, 5, 3, 9, 2], 0, 2)).toEqual({ t: 1, v: 5 })
    expect(peakOf(t, [4, 5, 3, 9, 2], 0, 3, true)).toEqual({ t: 2, v: 3 })
    expect(peakOf(t, [1, 2], 7, 9)).toBeNull()
  })
  it('turns on/off steps into spans', () => {
    expect(onSpans(t, [true, true, false, true, true])).toEqual([
      [0, 2],
      [3, 4],
    ])
    expect(onSpans(t, [false, false, false, false, false])).toEqual([])
  })
})
