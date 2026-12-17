// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { autoPlace, countValves, readValves, valveMarkers, valveSegments, valvesFromPoints, valvesToClose, writeValves } from './valves'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
// R1 - A - B (tee) - C ; B - D ; with coords on a line.
const NET = `[JUNCTIONS]
A 0 1
B 0 1
C 0 1
D 0 1
[RESERVOIRS]
R1 100
[PIPES]
P0 R1 A 100 12 130
P1 A B 100 12 130
P2 B C 100 8 130
P3 B D 100 6 130
[TAGS]
LINK P3 Lateral
[COORDINATES]
R1 0 0
A 100 0
B 200 0
C 300 0
D 200 100
[END]
`

describe('isolation valves', () => {
  it('round-trips through [TAGS], keeping other tags', () => {
    const v = new Map([['P2', new Set(['B'])], ['P3', new Set(['B', 'D'])]])
    const t = writeValves(NET, v)
    expect(t).toContain('Lateral~ISOV:B|D')
    expect(readValves(t)).toEqual(v)
    expect(countValves(readValves(t))).toBe(3)
    // Clearing keeps the other tag and EPANET still reads the file.
    const cleared = writeValves(t, new Map())
    expect(readValves(cleared).size).toBe(0)
    expect(cleared).toMatch(/LINK\s+\tP3\s+\tLateral/)
    expect(parseEpanet(cleared).links.size).toBe(4)
  })

  it('places valves at tees and finds the valves to close', () => {
    const m = parseEpanet(NET)
    const all = autoPlace(m, 'all')
    expect([...all.get('P1')!]).toEqual(['B'])
    expect(all.get('P0')!.has('R1')).toBe(true)
    // n-1 leaves the largest leg (P1, 12 in) without one.
    const n1 = autoPlace(m, 'n-1')
    expect(n1.get('P1')).toBeUndefined()
    expect([...n1.get('P2')!]).toEqual(['B'])
    const segs = valveSegments(m, all)
    const s2 = segs.find((s) => s.links.includes('P2'))!
    expect(s2.links).toEqual(['P2'])
    expect(s2.inner).toEqual(['C'])
    expect(valvesToClose(m, all, s2)).toEqual([{ pipe: 'P2', node: 'B' }])
    // With n-1, P0 and P1 share a segment through A (no valve at A), closed at R1 and on P2/P3 at B.
    const s1 = valveSegments(m, n1).find((s) => s.links.includes('P1'))!
    expect(s1.links.sort()).toEqual(['P0', 'P1'])
    expect(s1.inner.sort()).toEqual(['A', 'B'])
    expect(valvesToClose(m, n1, s1).map((x) => x.pipe).sort()).toEqual(['P0', 'P2', 'P3'])
  })

  it('draws markers and snaps GIS points to pipes', () => {
    const m = parseEpanet(NET)
    const to = (xy: [number, number]): [number, number] => [-75 + xy[0] / 100000, 40 + xy[1] / 100000]
    const mk = valveMarkers(m, new Map([['P2', new Set(['B'])]]), to)
    expect(mk[0].at[0]).toBeCloseTo(to([212, 0])[0], 8)
    // A point 1 m off P2, near B; one far away.
    const r = valvesFromPoints(m, [to([210, 1]), to([5000, 5000])], to, 10)
    expect(r.placed).toBe(1)
    expect(r.missed).toBe(1)
    expect([...r.valves.get('P2')!]).toEqual(['B'])
  })

  it('auto-places on Exton', () => {
    const m = parseEpanet(ex('Exton.inp'))
    const v = autoPlace(m, 'n-1')
    const segs = valveSegments(m, v)
    expect(countValves(v)).toBeGreaterThan(50)
    expect(segs.length).toBeGreaterThan(50)
    expect(segs.reduce((n, s) => n + s.links.length, 0)).toBe([...m.links.values()].filter((l) => l.kind === 'pipe').length)
  })
})
