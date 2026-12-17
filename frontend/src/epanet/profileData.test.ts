import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { callouts, pathVia, profileEnds, routeVia, segments } from './profileData'

const m = parseEpanet(`[JUNCTIONS]
 J1 100 0
 J2 100 0
 J3 100 0
 J4 100 0
[RESERVOIRS]
 R1 120
[PIPES]
 P1 R1 J1 100 8 100
 P2 J1 J2 200 8 100
 P3 J2 J3 300 6 100
 P4 J1 J4 50 6 100
 P5 J4 J3 50 6 100
[PUMPS]
 PU1 J3 J2 HEAD C1
[END]
`)

describe('Profile path', () => {
  it('goes through via nodes, adding up distance', () => {
    const direct = pathVia(m, ['R1', 'J3'])!
    expect(direct.map((s) => s.node)).toEqual(['R1', 'J1', 'J4', 'J3'])
    // Via J2 and back: the pump (no length) is the short way from J3 to J2.
    const via = pathVia(m, ['R1', 'J1', 'J2'])!
    expect(via.map((s) => s.node)).toEqual(['R1', 'J1', 'J4', 'J3', 'J2'])
    expect(via[via.length - 1].at).toBe(201) // pumps and valves count as 1
    expect(pathVia(m, ['R1'])).toBeNull()
  })
  it('lists the links with sizes and says what a pump does', () => {
    const segs = segments(m, pathVia(m, ['R1', 'J1'])!, null, 0)
    expect(segs).toMatchObject([{ link: 'P1', kind: 'pipe', from: 'R1', to: 'J1', x0: 0, x1: 100, diameter: 8 }])
    const c = callouts(m, [{ link: 'PU1', kind: 'pump', from: 'J3', to: 'J2', x0: 0, x1: 10, diameter: null, velocity: null, headloss: null, flow: null, gain: 120 }], true)
    expect(c[0].text).toBe('Pump PU1 lifts the grade 120.0 ft')
    // Off (closed, no flow): it adds nothing, whatever the grade on each side.
    const off = callouts(m, [{ link: 'PU1', kind: 'pump', from: 'J3', to: 'J2', x0: 0, x1: 10, diameter: null, velocity: null, headloss: null, flow: 0, gain: 120, status: 2 }], true)
    expect(off[0]).toMatchObject({ text: 'Pump PU1 is off', on: false })
  })
})

describe('routeVia', () => {
  // Flow and status per link at one time: P4 is closed, water runs R1 > J1 > J2 > J3.
  const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'PU1']
  const res = (flow: number[], status: number[]) => ({ out: { linkIds: ids, values: (_k: 'link', v: 'flow' | 'status') => (v === 'flow' ? flow : status) }, period: 0 })
  it('skips closed pipes and follows the flow', () => {
    const r = routeVia(m, ['R1', 'J3'], res([2, 1, 1, 0, 0, 0], [3, 3, 3, 2, 3, 2]))!
    expect(r.mode).toBe('flow')
    expect(r.path.map((s) => s.node)).toEqual(['R1', 'J1', 'J2', 'J3'])
  })
  it('takes the branch the water uses, and falls back to any link when all are closed', () => {
    // Water runs J3 > J2 > J1 in P2/P3, so the route takes P4 and P5, which carry it J1 > J4 > J3.
    const r = routeVia(m, ['R1', 'J3'], res([2, -1, -1, 0.5, 0.5, 0], [3, 3, 3, 3, 3, 2]), true)!
    expect(r.path.map((s) => s.node)).toEqual(['R1', 'J1', 'J4', 'J3'])
    expect(r.mode).toBe('flow')
    const closedAll = routeVia(m, ['R1', 'J3'], res([0, 0, 0, 0, 0, 0], [2, 2, 2, 2, 2, 2]))!
    expect(closedAll.mode).toBe('any')
    expect(routeVia(m, ['R1', 'J3'], null)!.mode).toBe('any')
  })
})

describe('profileEnds', () => {
  it('finds the source and the lowest pressure over the run', () => {
    const out = {
      nodeIds: ['J1', 'J2', 'J3', 'J4', 'R1'],
      periods: 2,
      values: (_k: 'node', _v: 'pressure', p: number) => (p === 0 ? [50, 40, 45, 60, 0] : [48, 42, 30, 55, 0]),
    }
    const e = profileEnds(m, out)
    expect(e.source).toBe('R1')
    expect(e.tank).toBeNull()
    // J3 is PU1's suction side, so J2 is the lowest.
    expect(e.lowest).toEqual({ id: 'J2', v: 40, period: 0 })
  })
  it('without results, picks the highest junction', () => {
    expect(profileEnds(m, null).lowest?.id).toBe('J1')
  })
})
