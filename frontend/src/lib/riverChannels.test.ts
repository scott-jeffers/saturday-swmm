import { describe, expect, it } from 'vitest'
import { banksOf, chainFlowlines, estimateWidth, fitChannel, meanWidth, ring, ringIsSimple, separateStreams, spacing, withoutHooks, type XY } from './riverChannels'

const meander = (n = 200): XY[] => Array.from({ length: n }, (_, i) => {
  const t = i / (n - 1)
  return [t * 600, 60 * Math.sin(t * 2 * Math.PI * 1.5) + 150] as XY
})

describe('river channels', () => {
  it('builds banks a width apart from a centerline', () => {
    const [l, r] = banksOf({ centerline: meander(), width: 40 })
    expect(meanWidth(l, r)).toBeGreaterThan(36)
    expect(meanWidth(l, r)).toBeLessThan(41)
    expect(ringIsSimple(ring(l, r))).toBe(true)
  })

  it('turns banks drawn in opposite directions', () => {
    const [l, r] = banksOf({ left: [[0, 10], [100, 10]], right: [[100, -10], [0, -10]] })
    expect(r[0]).toEqual([0, -10])
    expect(l[0]).toEqual([0, 10])
  })

  it('picks cells across and spacings as the desktop does', () => {
    const [l, r] = banksOf({ centerline: [[0, 0], [100, 0]], width: 20 })
    const s = spacing(l, r, 0, 5, 25)
    expect(s.across).toBe(4)
    expect(s.hAcross).toBeCloseTo(5)
    expect(s.hAlong).toBeCloseTo(10)
  })

  it('cuts a channel back to the area and runs its ends out to the edge', () => {
    const area: XY[] = [[0, 0], [400, 0], [400, 300], [0, 300]]
    const f = fitChannel({ centerline: [[-100, 150], [500, 150]], width: 30 }, area, [], 5, 25)!
    expect(f.cut).toBe(true)
    expect(f.left[0]![0]).toBeCloseTo(0, 6)
    expect(f.right[0]![0]).toBeCloseTo(0, 6)
    expect(f.left[f.left.length - 1]![0]).toBeCloseTo(400, 6)
    expect(f.left.length).toBe(f.right.length)
    expect(fitChannel({ centerline: [[500, 150], [600, 150]], width: 30 }, area, [], 5, 25)).toBeNull()
  })

  it('joins NHD pieces into streams', () => {
    const s = chainFlowlines(
      [
        { name: 'Creek', line: [[10, 0], [20, 0]] },
        { name: 'Creek', line: [[0, 0], [10, 0]] },
        { name: '', line: [[20, 0], [30, 5]] },
        { name: 'Run', line: [[50, 50], [60, 60]] },
      ],
      0.01,
    )
    expect(s).toHaveLength(2)
    expect(s[0]!.line).toEqual([[0, 0], [10, 0], [20, 0], [30, 5]])
    expect(s[0]!.name).toBe('Creek')
  })

  it('drops a hook at the end of a mapped line', () => {
    expect(withoutHooks([[0, 0], [400, 0], [380, 1]], 50)).toEqual([[0, 0], [400, 0]])
    expect(withoutHooks([[380, 1], [400, 0], [0, 0]], 50)).toEqual([[400, 0], [0, 0]])
    expect(withoutHooks([[0, 0], [400, 0], [440, 10]], 50)).toHaveLength(3)
  })

  it('ends a tributary in the river it joins', () => {
    const kept = separateStreams(
      [
        { name: 'River', line: [[0, 0], [1000, 0]], width: 40 },
        { name: 'Trib', line: [[500, 400], [500, 0]], width: 10 },
      ],
      30,
      5,
    )
    expect(kept.map((k) => k.name)).toEqual(['River', 'Trib'])
    const end = kept[1]!.line[kept[1]!.line.length - 1]!
    expect(end[1]).toBeLessThan(20)
    expect(end[1]).toBeGreaterThan(10)
  })

  it('stops a stream short of one it only runs beside', () => {
    const kept = separateStreams(
      [
        { name: 'River', line: [[0, 0], [1000, 0]], width: 40 },
        { name: 'Side', line: [[500, 400], [500, 26], [900, 26]], width: 10 },
      ],
      30,
      5,
    )
    const line = kept[1]!.line
    expect(line[line.length - 1]![1]).toBeGreaterThan(20 + 5 + 5 - 1e-6)
  })

  it('reads the width of a hydro-flattened river off a DEM', () => {
    // Valley sides at 1:10 with a flat water sheet 24 wide at z = 100.
    const z = ([x, y]: XY) => { void x; const d = Math.abs(y - 50); return d <= 12 ? 100 : 100 + (d - 12) * 0.1 + 0.2 }
    const w = estimateWidth([[0, 50], [400, 50]], (pts) => pts.map(z), { step: 40, cell: 1, maxWidth: 100, flatTol: 0.03 }) as number
    expect(w).toBeGreaterThanOrEqual(23)
    expect(w).toBeLessThanOrEqual(25)
    // Flat everywhere (a floodplain): no answer.
    expect(estimateWidth([[0, 50], [400, 50]], (pts) => pts.map(() => 5), { step: 40, cell: 1, maxWidth: 100, flatTol: 0.03 })).toBeNull()
  })
})
