import { describe, expect, it } from 'vitest'
import {
  assignTransect,
  badRows,
  extent,
  flipTransect,
  guessBanks,
  hydraulicsAt,
  irregularLinks,
  newTransect,
  parseTransects,
  renameInXsections,
  serializeTransects,
  shapeOf,
  transectProblems,
  waterPolygons,
} from './transects'

const row = (s: string) => ({ values: s.split(/\s+/), comment: '' })

// As EPA SWMM writes it, with a description and NC carried over to the second transect.
const TEXT = `;;Transect Data in HEC-2 format
;Main channel at the bridge
NC 0.08 0.07 0.04
X1 XS1 6 10 40 0.0 0.0 0.0 0.0 0.0 0.5
GR 10 0 6 10 2 20 2 30 6 40
GR 10 50

X1 XS2 3 0 0 0.0 0.0 0.0 1.2 1.5
GR 5 0 0 10 5 20`

describe('transects', () => {
  it('reads NC, X1 and GR, carrying Manning’s n over to the next transect', () => {
    const { header, list } = parseTransects(TEXT)
    expect(header).toEqual([';;Transect Data in HEC-2 format'])
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ name: 'XS1', desc: 'Main channel at the bridge', nLeft: '0.08', nRight: '0.07', nChannel: '0.04', xLeft: '10', xRight: '40', eOffset: '0.5' })
    expect(list[0]!.points).toEqual([['0', '10'], ['10', '6'], ['20', '2'], ['30', '2'], ['40', '6'], ['50', '10']])
    expect(list[1]).toMatchObject({ name: 'XS2', nChannel: '0.04', lFactor: '1.2', wFactor: '1.5', eOffset: '0' })
  })

  it('writes the section back so it reads the same', () => {
    const { header, list } = parseTransects(TEXT)
    const text = serializeTransects(list, header)
    expect(text).toContain('X1 XS1 6 10 40 0.0 0.0 0.0 0.0 0.0 0.5')
    expect(text.split('\n').filter((l) => l.startsWith('GR')).length).toBe(3)
    expect(parseTransects(text).list).toEqual(list)
  })

  it('writes unedited transects back exactly, and repeats NC when an edit changes the one they inherit', () => {
    const { header, list } = parseTransects(TEXT)
    expect(serializeTransects(list, header)).toBe(TEXT)
    const edited = [{ ...list[0]!, nChannel: '0.05' }, list[1]!]
    const text = serializeTransects(edited, header)
    expect(text).toContain('NC 0.08 0.07 0.05')
    // XS2 still has its own n: an NC line goes back in above its unchanged lines.
    expect(text).toContain('NC 0.08 0.07 0.04\nX1 XS2 3 0 0 0.0 0.0 0.0 1.2 1.5')
    expect(parseTransects(text).list[1]).toMatchObject({ nChannel: '0.04' })
  })

  it('applies the station and elevation modifiers like SWMM', () => {
    const t = { ...newTransect('T'), wFactor: '2', eOffset: '1', points: [['0', '5'], ['10', '0'], ['20', '5']] as [string, string][] }
    expect(shapeOf(t)).toEqual([{ x: 0, y: 6 }, { x: 20, y: 1 }, { x: 40, y: 6 }])
    expect(extent(shapeOf(t))).toMatchObject({ min: 1, max: 6, depth: 5, width: 40 })
  })

  it('computes area, top width and wetted perimeter of a rectangle and a V', () => {
    const rect = [{ x: 0, y: 2 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }]
    const h = hydraulicsAt(rect, 1)
    expect(h.area).toBeCloseTo(4)
    expect(h.width).toBeCloseTo(4)
    expect(h.perimeter).toBeCloseTo(6)
    const v = [{ x: 0, y: 2 }, { x: 2, y: 0 }, { x: 4, y: 2 }]
    const hv = hydraulicsAt(v, 1)
    expect(hv.area).toBeCloseTo(1)
    expect(hv.width).toBeCloseTo(2)
    expect(hv.perimeter).toBeCloseTo(2 * Math.SQRT2)
    // Above the ends the walls are vertical.
    expect(hydraulicsAt(v, 3).area).toBeCloseTo(4 + 4)
  })

  it('draws the water as one polygon per wetted stretch', () => {
    const twoPools = [{ x: 0, y: 3 }, { x: 1, y: 0 }, { x: 2, y: 3 }, { x: 3, y: 0 }, { x: 4, y: 3 }]
    expect(waterPolygons(twoPools, 1.5)).toHaveLength(2)
    expect(waterPolygons(twoPools, 3.5)).toHaveLength(1)
  })

  it('flags stations that go back and other problems', () => {
    const t = { ...newTransect('T'), points: [['0', '5'], ['10', '0'], ['5', '5']] as [string, string][], xLeft: '3' }
    expect([...badRows(t)]).toEqual([2])
    const p = transectProblems(t).map((x) => x.text)
    expect(p.some((x) => x.includes('increase'))).toBe(true)
    expect(p.some((x) => x.includes('left bank'))).toBe(true)
    expect(transectProblems(parseTransects(TEXT).list[0]!).filter((x) => x.level === 'error')).toEqual([])
  })

  it('flips a section and its banks', () => {
    const t = parseTransects(TEXT).list[0]!
    const f = flipTransect(t)
    expect(f.points[0]).toEqual(['0', '10'])
    expect(f.points[1]).toEqual(['10', '6'])
    expect(f).toMatchObject({ xLeft: '10', xRight: '40', nLeft: '0.07', nRight: '0.08' })
    expect(flipTransect(f).points).toEqual(t.points)
  })

  it('guesses banks where the ground levels off', () => {
    const pts = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => ({ x: x * 10, y: [5.2, 5.1, 5, 5, 3, 0, 3, 5, 5, 5.1, 5.2][x]! }))
    expect(guessBanks(pts)).toEqual({ left: 30, right: 70 })
  })

  it('finds, assigns and renames transects in [XSECTIONS]', () => {
    const xs = [row('C1 IRREGULAR XS1 0 0 0 1'), row('C2 CIRCULAR 1.5 0 0 0 2'), row('C3 IRREGULAR xs1 0 0 0 1')]
    expect(irregularLinks(xs).get('XS1')).toEqual(['C1', 'C3'])
    const next = assignTransect(xs, ['C2', 'C9'], 'XS2')
    expect(next[1]!.values).toEqual(['C2', 'IRREGULAR', 'XS2', '0', '0', '0', '2'])
    expect(next[3]!.values).toEqual(['C9', 'IRREGULAR', 'XS2', '0', '0', '0', '1'])
    expect(renameInXsections(xs, 'XS1', 'Bridge').map((r) => r.values[2])).toEqual(['Bridge', '1.5', 'Bridge'])
  })
})
