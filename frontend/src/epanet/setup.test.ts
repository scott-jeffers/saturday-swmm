// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { sectionBody, setSectionBody } from './edit'
import {
  checkControls,
  convertFlowUnits,
  curveProblems,
  describeControl,
  formatControl,
  parseControl,
  parseNumbers,
  patternFromReadings,
  patternUse,
  readCurves,
  readPatterns,
  scaleToAverage,
  writeCurves,
  writePatterns,
} from './setup'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')

describe('Model setup logic', () => {
  it('reads and writes patterns, and counts who uses them', () => {
    const text = ex('Net1.inp')
    const ps = readPatterns(text)
    expect(ps.map((p) => [p.id, p.values.length])).toEqual([['1', 12]])
    const back = setSectionBody(text, 'PATTERNS', writePatterns([...ps, { id: 'NIGHT', values: [0.5, 0.5, 2], note: 'Night use' }]))
    if ('error' in back) throw new Error(back.error)
    const again = readPatterns(back.text)
    expect(again[0].values).toEqual(ps[0].values)
    expect(again[1]).toEqual({ id: 'NIGHT', values: [0.5, 0.5, 2], note: 'Night use' })
    const use = patternUse(parseEpanet(text), text)
    expect(use.defaultId).toBe('1')
    expect(use.counts.get('1')).toBeGreaterThan(5)
    expect(scaleToAverage([1, 3])).toEqual([0.5, 1.5])
    expect(parseNumbers('1.2\n0,8\t3')).toEqual([1.2, 0, 8, 3])
  })

  it('makes a daily pattern from readings', () => {
    const csv = ['time,flow', ...Array.from({ length: 48 }, (_, i) => `${i % 24}:00,${i % 24 < 12 ? 1 : 3}`)].join('\n')
    const p = patternFromReadings(csv)!
    expect(p.length).toBe(24)
    expect(p[0]).toBeCloseTo(0.5)
    expect(p[13]).toBeCloseTo(1.5)
    expect(patternFromReadings('nothing here')).toBeNull()
  })

  it('reads curves with their type and checks them', () => {
    const text = ex('Net1.inp')
    const cs = readCurves(text, parseEpanet(text))
    expect(cs[0].id).toBe('1')
    expect(cs[0].type).toBe('PUMP')
    const w = setSectionBody(text, 'CURVES', writeCurves(cs))
    const back = readCurves('text' in w ? w.text : '')
    expect(back[0]).toMatchObject({ id: '1', type: 'PUMP' })
    expect(
      curveProblems({
        id: 'x',
        type: 'PUMP',
        pts: [
          [0, 10],
          [5, 8],
        ],
        note: '',
      }),
    ).toContain('A pump curve needs 1, 3 or more points (2 is not allowed).')
    expect(
      curveProblems({
        id: 'x',
        type: 'VOLUME',
        pts: [
          [0, 0],
          [0, 8],
        ],
        note: '',
      })[0],
    ).toMatch(/go up/)
  })

  it('parses, formats and checks simple controls and rules', () => {
    const c = parseControl(' LINK 9 OPEN IF NODE 2 BELOW 110')!
    expect(c).toEqual({ link: '9', action: 'OPEN', kind: 'node', node: '2', rel: 'BELOW', value: 110 })
    expect(formatControl(c)).toBe('LINK 9 OPEN IF NODE 2 BELOW 110')
    expect(parseControl('LINK 9 CLOSED AT CLOCKTIME 6 AM')).toMatchObject({ kind: 'clock', time: '6 AM' })
    expect(parseControl('LINK 9 1.2 AT TIME 5')).toMatchObject({ kind: 'time', action: '1.2', time: '5' })
    expect(describeControl(c, { node: () => 'ft' })).toBe('Open 9 when 2 is below 110 ft')
    const m = parseEpanet(ex('Net1.inp'))
    expect(checkControls(m, sectionBody(ex('Net1.inp'), 'CONTROLS'), '')).toEqual([])
    const bad = checkControls(m, 'LINK 99 OPEN IF NODE 2 BELOW 1\nLINK 9 OPEN IF NODE ZZ ABOVE 3', 'RULE 1\nIF TANK 2 LEVEL BELOW 5\nRULE 2\nIF TANK 2 LEVEL ABOVE 5\nTHEN PUMP 77 STATUS IS OPEN')
    expect(bad).toEqual(['Control line 1: there is no link 99.', 'Control line 2: there is no node ZZ.', 'Rule 1: needs both an IF and a THEN line.', 'Rule 2: there is no link 77.'])
  })

  it('converts flow units and every flow with them', () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    expect(m.options.UNITS).toBe('GPM')
    const r = convertFlowUnits(text, m, 'CFS')
    if ('error' in r) throw new Error(r.error)
    const c = parseEpanet(r.text)
    expect(c.options.UNITS).toBe('CFS')
    expect(Number(c.nodes.get('11')!.attrs['Base demand'])).toBeCloseTo(150 / 448.831169, 5)
    expect(readCurves(r.text)[0].pts[0][0]).toBeCloseTo(1500 / 448.831169, 4)
    // Heads and lengths stay.
    expect(readCurves(r.text)[0].pts[0][1]).toBe(250)
    expect(c.links.get('10')!.attrs.Length).toBe(10530)
    expect(convertFlowUnits(text, m, 'LPS')).toHaveProperty('error')
  })
})
