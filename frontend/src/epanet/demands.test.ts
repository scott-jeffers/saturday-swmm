// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { allocate, applyDemands, cfsToModel, loadPoints, RESIDENTIAL, toCfs } from './demands'

const NET = `[JUNCTIONS]
A 0 0.5 ;first
B 0 0
C 0 0
[RESERVOIRS]
R 100
[PIPES]
P1 A B 100 8 130
P2 B C 100 8 130
P3 R A 100 8 130
[COORDINATES]
A 0 0
B 100 0
C 200 0
R -100 0
[OPTIONS]
Units GPM
[END]
`
const to = (xy: [number, number]): [number, number] => [-75 + xy[0] / 85000, 40 + xy[1] / 111000]

describe('demands from customer data', () => {
  it('converts units', () => {
    expect(toCfs(86400, 'ft3/d')).toBeCloseTo(1, 9)
    expect(toCfs(646317, 'gal/d')).toBeCloseTo(1, 4)
    expect(cfsToModel(1, 'GPM')).toBeCloseTo(448.83, 1)
    expect(cfsToModel(1, 'CFS')).toBe(1)
    expect(cfsToModel(1, 'LPS')).toBeCloseTo(28.317, 2)
    expect(RESIDENTIAL.reduce((a, b) => a + b, 0) / 24).toBeCloseTo(1, 1)
  })

  it('assigns to the nearest junction or splits along the nearest pipe', () => {
    const m = parseEpanet(NET)
    const pts = [
      { at: to([10, 5]), usage: 1 },
      { at: to([175, 3]), usage: 2 },
      { at: to([5000, 0]), usage: 9 },
    ]
    const n = allocate(m, pts, to, 'node', 50)
    expect(n.byNode.get('A')).toBe(1)
    expect(n.byNode.get('C')).toBe(2)
    expect(n.missed).toBe(1)
    expect(n.total).toBe(3)
    const p = allocate(m, pts, to, 'pipe', 50)
    // 175 is 75% along B–C: a quarter to B, three quarters to C.
    expect(p.byNode.get('B')!).toBeCloseTo(0.5 + 0.1, 1)
    expect(p.byNode.get('C')!).toBeCloseTo(1.5, 1)
    // Near the reservoir pipe: all to its junction end.
    const r = allocate(m, [{ at: to([-50, 2]), usage: 1 }], to, 'pipe', 50)
    expect(r.byNode.get('A')).toBe(1)
  })

  it('writes base demands, patterns and keeps comments', () => {
    const m = parseEpanet(NET)
    const a = { byNode: new Map([['A', 1 / 448.831169], ['C', 2 / 448.831169]]), assigned: 2, missed: 0, total: 0 }
    const add = applyDemands(NET, m, a, { replace: false, growth: 1, pattern: '', units: 'GPM' })
    const m2 = parseEpanet(add)
    expect(m2.nodes.get('A')!.attrs['Base demand']).toBeCloseTo(1.5, 4)
    expect(m2.nodes.get('C')!.attrs['Base demand']).toBeCloseTo(2, 4)
    expect(add).toContain(';first')
    const rep = applyDemands(NET, m, a, { replace: true, growth: 1.2, pattern: 'RES', units: 'GPM', addPattern: { id: 'RES', values: RESIDENTIAL } })
    const m3 = parseEpanet(rep)
    expect(m3.nodes.get('A')!.attrs['Base demand']).toBeCloseTo(1.2, 4)
    expect(m3.nodes.get('B')!.attrs['Base demand']).toBe(0)
    expect(m3.nodes.get('A')!.attrs['Demand pattern']).toBe('RES')
    expect(m3.nodes.get('B')!.attrs['Demand pattern']).toBe('')
    expect(rep).toMatch(/\[PATTERNS\]\n RES\t0.5/)
  })

  it('reads points and parcel centroids', () => {
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { USE: 172800 }, geometry: { type: 'Point', coordinates: [1, 2] } },
        { type: 'Feature', properties: { USE: 0 }, geometry: { type: 'Point', coordinates: [1, 2] } },
        { type: 'Feature', properties: { USE: 86400 }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] } },
      ],
    }
    const p = loadPoints(fc, 'USE', 'ft3/d', 0)
    expect(p.length).toBe(2)
    expect(p[0].usage).toBeCloseTo(2, 9)
    expect(p[1].at).toEqual([1, 1])
    expect(loadPoints(fc, '', 'ft3/d', 43200).map((x) => x.usage)).toEqual([0.5, 0.5, 0.5])
  })
})
