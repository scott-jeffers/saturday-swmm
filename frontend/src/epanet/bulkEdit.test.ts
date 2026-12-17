import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { bendIndex, copyElements, joinPipes, reverseLinks, setMany, setVertices, spreadOf } from './bulkEdit'

const INP = `[JUNCTIONS]
 J1 100 0 ;first
 J2 110 0
 J3 120 1.5
[RESERVOIRS]
 R1 200
[PIPES]
 P1 R1 J1 100 8 100 0 Open ;main
 P2 J1 J2 200 8 120 0 Open
 P3 J2 J3 300 6 130 0 Open
[COORDINATES]
 R1 0 0
 J1 10 0
 J2 20 0
 J3 30 0
[VERTICES]
 P2 12 1
 P2 18 1
[END]
`
const m = parseEpanet(INP)
const txt = (r: { text?: string; error?: string }) => {
  if ('error' in r && r.error) throw new Error(r.error)
  return (r as { text: string }).text
}

describe('Many at once', () => {
  it('sets one value or a function of the old one, keeping comments', () => {
    const t = txt(setMany(INP, m, ['link:P1', 'link:P2'], 'Roughness', (old) => Number(old) + 5))
    const m2 = parseEpanet(t)
    expect(m2.links.get('P1')!.attrs.Roughness).toBe(105)
    expect(m2.links.get('P2')!.attrs.Roughness).toBe(125)
    expect(t).toContain(';main')
  })
  it('reports a spread', () => {
    expect(spreadOf(m, ['link:P1', 'link:P2', 'link:P3'], 'Roughness')).toEqual({ same: null, min: 100, max: 130, n: 3 })
    expect(spreadOf(m, ['link:P1', 'link:P2'], 'Diameter').same).toBe(8)
  })
})

describe('Bends and direction', () => {
  it('replaces bends in place and finds the nearest segment', () => {
    const m2 = parseEpanet(txt(setVertices(INP, 'P2', [[15, 2]])))
    expect(m2.vertices.get('P2')).toEqual([[15, 2]])
    expect(
      bendIndex(
        [
          [0, 0],
          [10, 0],
          [10, 10],
        ],
        [11, 5],
      ),
    ).toBe(1)
  })
  it('reverses links and their bends', () => {
    const m2 = parseEpanet(txt(reverseLinks(INP, m, ['P2'])))
    expect(m2.links.get('P2')).toMatchObject({ from: 'J2', to: 'J1' })
    expect(m2.vertices.get('P2')).toEqual([
      [18, 1],
      [12, 1],
    ])
  })
})

describe('Copy and join', () => {
  it('copies a link with its end nodes, offset', () => {
    const r = copyElements(INP, m, ['link:P2'], [0, 50])
    const m2 = parseEpanet(txt(r))
    expect(r.keys).toEqual(['node:J1_c', 'node:J2_c', 'link:P2_c'])
    expect(m2.links.get('P2_c')).toMatchObject({ from: 'J1_c', to: 'J2_c' })
    expect(m2.links.get('P2_c')!.attrs.Roughness).toBe(120)
    expect(m2.coords.get('J1_c')).toEqual([10, 50])
    expect(m2.vertices.get('P2_c')).toEqual([
      [12, 51],
      [18, 51],
    ])
  })
  it('joins two same-size pipes at a junction without demand', () => {
    const r = joinPipes(INP, m, 'J1')
    const m2 = parseEpanet(txt(r))
    expect(m2.nodes.has('J1')).toBe(false)
    expect(m2.links.get('P1')).toMatchObject({ from: 'R1', to: 'J2' })
    expect(m2.links.get('P1')!.attrs.Length).toBe(300)
    expect(m2.vertices.get('P1')).toEqual([
      [10, 0],
      [12, 1],
      [18, 1],
    ])
    expect('error' in joinPipes(INP, m, 'J2')).toBe(true)
  })
})
