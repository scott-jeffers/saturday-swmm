import { describe, expect, it } from 'vitest'
import { aquiferProblems, groundwaterProblems, lateralFlow, newAquifer, newGroundwater, parseAquifers, parseGroundwater, renameAquiferIn, serializeAquifers, serializeGroundwater } from './aquifers'

const row = (s: string) => ({ values: s.split(/\s+/), comment: '' })

describe('aquifers and groundwater', () => {
  it('round-trips aquifers, with and without an evaporation pattern', () => {
    const a = parseAquifers([row('A1 0.5 0.15 0.30 5.0 10 15 0.35 14 0.002 0 10 0.30'), row('A2 0.46 0.12 0.23 0.13 10 15 0.35 14 0 -5 3 0.25 Monthly')])
    expect(a[0]).toMatchObject({ name: 'A1', porosity: '0.5', ksat: '5.0', pattern: '' })
    expect(a[1]).toMatchObject({ bottom: '-5', pattern: 'Monthly' })
    expect(serializeAquifers(a)[0]!.values).toHaveLength(13)
    expect(serializeAquifers(a)[1]!.values).toHaveLength(14)
    expect(parseAquifers(serializeAquifers(a))).toEqual(a)
  })

  it('round-trips groundwater rows and leaves trailing blanks off', () => {
    const g = parseGroundwater([row('S1 A1 J1 20 0.001 2 0 0 0 0'), row('S2 A1 J2 22 0.001 2 0 0 0 0 * 4 15'), row('S3 A1 J3 25 0.1 1 0 0 0 0 12')])
    expect(g[0]).toMatchObject({ sub: 'S1', threshold: '', bottom: '' })
    expect(g[1]).toMatchObject({ threshold: '', bottom: '4', waterTable: '15', moisture: '' })
    const rows = serializeGroundwater(g)
    expect(rows[0]!.values).toHaveLength(10)
    expect(rows[1]!.values).toEqual(['S2', 'A1', 'J2', '22', '0.001', '2', '0', '0', '0', '0', '*', '4', '15'])
    expect(rows[2]!.values.slice(10)).toEqual(['12'])
    expect(parseGroundwater(rows)).toEqual(g)
  })

  it('checks soil fractions in order', () => {
    expect(aquiferProblems(newAquifer('A', true))).toEqual([])
    expect(aquiferProblems({ ...newAquifer('A', true), fieldCapacity: '0.6' }).map((p) => p.field)).toContain('fieldCapacity')
    expect(aquiferProblems({ ...newAquifer('A', true), waterTable: '-1' }).map((p) => p.field)).toContain('waterTable')
  })

  it('checks a groundwater row against the model', () => {
    const aquifers = new Map([['A1', newAquifer('A1', true)]])
    const nodes = new Set(['J1'])
    expect(groundwaterProblems(newGroundwater('S1', 'A1', 'J1', '20'), { aquifers, nodes })).toEqual([])
    expect(groundwaterProblems(newGroundwater('S1', 'B', 'J9', '5'), { aquifers, nodes })).toEqual(['No aquifer named B', 'No node named J9'])
    expect(groundwaterProblems(newGroundwater('S1', 'A1', 'J1', '5'), { aquifers, nodes })).toContain('The surface is below the water table')
  })

  it('renames an aquifer where it is used', () => {
    const g = [newGroundwater('S1', 'A1', 'J1', '20'), newGroundwater('S2', 'a1', 'J1', '20'), newGroundwater('S3', 'B', 'J1', '20')]
    expect(renameAquiferIn(g, 'A1', 'Sand').map((x) => x.aquifer)).toEqual(['Sand', 'Sand', 'B'])
  })

  it('follows SWMM’s lateral flow equation', () => {
    expect(lateralFlow({ a1: 0.001, b1: 2, a2: 0, b2: 0, a3: 0 }, 5, 0, 2)).toBeCloseTo(0.009)
    expect(lateralFlow({ a1: 0.001, b1: 2, a2: 0, b2: 0, a3: 0 }, 1, 0, 2)).toBe(0)
  })
})
