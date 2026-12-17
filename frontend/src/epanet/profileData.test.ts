import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { callouts, pathVia, segments } from './profileData'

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
    expect(c[0].text).toBe('Pump PU1 adds 120.0 ft')
  })
})
