import { describe, expect, it } from 'vitest'
import { contourBands, describeSelection, extent, inPolygon, showLabel, showValues, splitKey } from './mapShow'
import { parseEpanet } from './inp'

const series = [
  [40, 10],
  [30, -12],
  [50, 5],
]
const fake = (q: 'none' | 'chemical' | 'age' = 'none') =>
  ({ nNodes: 2, nLinks: 2, periods: 3, qualityKind: q, values: (_k: string, _v: string, p: number) => Float32Array.from(series[p]) }) as unknown as import('./out').EpanetOut

describe('Show over the run', () => {
  it('takes the lowest pressure, the biggest flow either way, and the swing', () => {
    expect([...showValues(fake(), 'node', 'pressure', 'worst')!]).toEqual([30, -12])
    expect([...showValues(fake(), 'link', 'flow', 'worst')!]).toEqual([50, 12])
    expect([...showValues(fake(), 'link', 'velocity', 'range')!]).toEqual([20, 22])
    expect(showValues(fake(), 'node', 'pressure', 'now')).toBeNull()
  })
  it('chlorine is worst when low, water age when high', () => {
    expect([...showValues(fake('chemical'), 'node', 'quality', 'worst')!]).toEqual([30, -12])
    expect([...showValues(fake('age'), 'node', 'quality', 'worst')!]).toEqual([50, 10])
  })
  it('says what is shown', () => {
    expect(showLabel(fake(), 'node', 'pressure', 'worst', 'Pressure')).toBe('Lowest pressure over the run')
    expect(showLabel(fake(), 'link', 'flow', 'worst', 'Flow')).toBe('Highest flow over the run, either way')
    expect(showLabel(fake(), 'node', 'pressure', 'range', 'Pressure')).toMatch(/swing/)
  })
  it('finds the extent, skipping blanks', () => {
    expect(extent([3, NaN, -1, 7])).toEqual([-1, 7])
  })
})

describe('Contours', () => {
  it('makes bands near the points and none far away', () => {
    const pts = []
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) pts.push({ x: -75 + i * 0.001, y: 40 + j * 0.001, v: i * 10 })
    const fc = contourBands(pts, 0, 90, 40)
    expect(fc.features.length).toBeGreaterThan(3)
    const f = fc.features[0]
    expect(f.properties!.color).toMatch(/^#/)
    // Every vertex is within the network's box plus its padding.
    const xs = fc.features.flatMap((f) => (f.geometry as GeoJSON.MultiPolygon).coordinates.flat(2).map((c) => c[0]))
    expect(Math.min(...xs)).toBeGreaterThan(-75.01)
    expect(Math.max(...xs)).toBeLessThan(-74.98)
  })
  it('gives nothing for flat values or too few points', () => {
    expect(contourBands([{ x: 0, y: 0, v: 1 }], 0, 1).features).toEqual([])
    expect(
      contourBands(
        [
          { x: 0, y: 0, v: 1 },
          { x: 1, y: 0, v: 1 },
          { x: 0, y: 1, v: 1 },
        ],
        1,
        1,
      ).features,
    ).toEqual([])
  })
})

describe('Selection helpers', () => {
  it('tests points against a lasso', () => {
    const sq: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]
    expect(inPolygon([5, 5], sq)).toBe(true)
    expect(inPolygon([15, 5], sq)).toBe(false)
  })
  it('counts a selection by kind', () => {
    const m = parseEpanet('[JUNCTIONS]\nJ1 10 0\nJ2 10 0\n[RESERVOIRS]\nR1 100\n[PIPES]\nP1 R1 J1 100 8 100\nP2 J1 J2 100 8 100\n')
    expect(describeSelection(m, ['link:P1', 'link:P2', 'node:J1'])).toBe('2 pipes, 1 junction')
    expect(splitKey('node:A:B')).toEqual({ kind: 'node', id: 'A:B' })
  })
})
