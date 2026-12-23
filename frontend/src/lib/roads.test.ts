import { describe, expect, it } from 'vitest'
import { chainRoads, clipLine, edgesFromPavement, kindFields, nameField, pavement, pavementKind, roadOutlines, roadRequest, roadsFromLayers, roadWidth, DEFAULT_ROAD_SETTINGS } from './roads'
import { length, type XY } from './riverChannels'

const AREA: XY[] = [[0, 0], [1000, 0], [1000, 600], [0, 600]]
const rect = (x0: number, y0: number, x1: number, y1: number) => pavement([[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]])

describe('roads', () => {
  it('joins a street broken at its intersections, whichever way its pieces run', () => {
    const s = chainRoads(
      [
        { name: 'Main', line: [[200, 0], [100, 0]] },
        { name: 'Oak', line: [[200, 0], [200, 100]] },
        { name: 'Main', line: [[0, 0], [100, 0]] },
        { name: 'Main', line: [[200, 0], [300, 10]] },
      ],
      0.5,
    )
    expect(s).toHaveLength(2)
    expect(length(s.find((q) => q.name === 'Main')!.line)).toBeCloseTo(300.5, 0)
  })

  it('does not join pieces that turn a corner', () => {
    expect(chainRoads([{ name: '', line: [[0, 0], [100, 0]] }, { name: '', line: [[100, 0], [100, 100]] }], 0.5)).toHaveLength(2)
  })

  it('cuts a line at the area', () => {
    const r = clipLine([[-100, 300], [1100, 300]], AREA, 10)
    expect(r).toHaveLength(1)
    expect(length(r[0]!)).toBeGreaterThan(985)
  })

  it('reads pavement edges off centre, joining pavement mapped in pieces', () => {
    // 30 wide, 4 off the centerline, in two abutting halves along its length and across it.
    const p = [rect(0, 89, 1000, 100), rect(0, 100, 480, 119), rect(480, 100, 1000, 119)]
    const e = edgesFromPavement([[0, 100], [1000, 100]], p, 1)
    expect(e).toHaveLength(1)
    expect(e[0]!.left.every((q) => Math.abs(q[1] - 119) < 1e-6)).toBe(true)
    expect(e[0]!.right.every((q) => Math.abs(q[1] - 89) < 1e-6)).toBe(true)
  })

  it('leaves out flares and crossings, and splits where the width changes', () => {
    const p = [rect(0, 85, 500, 115), rect(500, 80, 1000, 120), rect(200, 0, 230, 600)]
    const e = edgesFromPavement([[0, 100], [1000, 100]], p, 1)
    expect(e).toHaveLength(3)
    for (const { left } of e) for (const [x] of left) expect(x <= 200 || x >= 230).toBe(true)
  })

  it('carries a street through the flare where another meets it, and only there', () => {
    const p = [rect(0, 85, 1000, 115), rect(190, 0, 240, 600), rect(600, 60, 650, 140)]
    const e = edgesFromPavement([[0, 100], [1000, 100]], p, 1, [[[215, 0], [215, 600]]])
    expect(e).toHaveLength(2)
    expect(length(e[0]!.left)).toBeGreaterThan(550)
    expect(e.every(({ left, right }) => left.every((q) => Math.abs(q[1] - 115) < 1e-6) && right.every((q) => Math.abs(q[1] - 85) < 1e-6))).toBe(true)
  })

  it('runs a side street on to the street it ends at', () => {
    const p = [rect(0, 85, 1000, 115), rect(485, 100, 515, 600), rect(460, 115, 540, 135)]
    const side: XY[] = [[500, 100], [500, 600]]
    expect(Math.min(...edgesFromPavement(side, p, 1)[0]!.left.map((q) => q[1]))).toBeGreaterThan(130)
    const [e] = edgesFromPavement(side, p, 1, [[[0, 100], [1000, 100]]])
    expect(Math.min(...e!.left.map((q) => q[1]))).toBeCloseTo(100, 3)
    expect(roadWidth({ left: e!.left, right: e!.right })).toBeCloseTo(30, 1)
  })

  it('builds roads from layers, with a width or with the pavement', () => {
    const lines = [{ name: 'Main', line: [[0, 100], [500, 100]] as XY[] }, { name: 'Main', line: [[500, 100], [1000, 100]] as XY[] }, { name: 'Far', line: [[0, 900], [900, 900]] as XY[] }]
    const a = roadsFromLayers({ area: AREA, lines, pavements: null, width: 28, ft: 1 })
    expect(a.roads.map((r) => r.name)).toEqual(['Main'])
    expect(a.roads[0]!.width).toBe(28)
    const b = roadsFromLayers({ area: AREA, lines, pavements: [rect(0, 85, 1000, 115)], width: 28, ft: 1 })
    expect(b.roads).toHaveLength(1)
    expect(roadWidth(b.roads[0]!)).toBeCloseTo(30)
    expect(roadsFromLayers({ area: AREA, lines: lines.slice(2), pavements: null, width: 28, ft: 1 }).roads).toHaveLength(0)
    expect(roadsFromLayers({ area: AREA, lines, pavements: [], width: 28, ft: 1 }).notes.join(' ')).toMatch(/1 of 1 streets/)
  })

  it('works the same in metres', () => {
    const m = 0.3048
    const e = edgesFromPavement([[0, 100 * m], [1000 * m, 100 * m]], [rect(0, 85 * m, 1000 * m, 115 * m)], m)
    expect(e).toHaveLength(1)
  })

  it('guesses the name field and the pavement class', () => {
    const f = (properties: Record<string, unknown>) => ({ type: 'Feature' as const, properties, geometry: { type: 'Point' as const, coordinates: [0, 0] } })
    const fc = { type: 'FeatureCollection' as const, features: [f({ CLASS: 'Building', ROAD_NAME: 'A' }), f({ CLASS: 'Road', ROAD_NAME: 'B' })] }
    expect(nameField(fc)).toBe('ROAD_NAME')
    expect(pavementKind(kindFields(fc))).toEqual({ field: 'CLASS', value: 'Road' })
  })

  it('sends the shared settings with every road', () => {
    const r = roadRequest([{ name: 'A', centerline: [[0, 0], [1, 0]], width: 30 }], { ...DEFAULT_ROAD_SETTINGS, across: 2, curbHeight: 0 })
    expect(r[0]).toMatchObject({ name: 'A', width: 30, across: 2, curb_height: 0, cross_slope: 0.02, mannings_n: 0.016 })
    expect(roadOutlines(r)[0]!.ring).toHaveLength(4)
    expect(roadOutlines([{ name: 'half drawn' }])).toHaveLength(0)
  })
})
