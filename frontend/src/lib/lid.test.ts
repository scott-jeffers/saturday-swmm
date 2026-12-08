import { describe, expect, it } from 'vitest'
import { designIssues, designNote, newDesign, parseLidControls, parseLidControlsText, parseLidUsage, sectionBody, serializeLidControls, serializeLidControlsText, serializeLidUsage, shownParams } from './lid'

const rows = (lines: string[]) => lines.map((l) => ({ values: l.split(/\s+/), comment: '' }))

describe('LID controls', () => {
  const src = rows([
    'RainGarden RG',
    'RainGarden SURFACE 6 0.2 0.1 1 5',
    'RainGarden SOIL 18 0.5 0.2 0.1 0.5 10 3.5',
    'Porous PP',
    'Porous SURFACE 0 0 0.012 1 5',
    'Porous PAVEMENT 6 0.15 0 100 0',
    'Porous STORAGE 12 0.75 0.5 0',
    'Porous DRAIN 0 0.5 6 6',
    'Porous REMOVALS TSS 80 TP 40',
  ])

  it('round-trips designs and keeps removals', () => {
    const d = parseLidControls(src)
    expect(d.map((x) => [x.name, x.type])).toEqual([
      ['RainGarden', 'RG'],
      ['Porous', 'PP'],
    ])
    expect(d[1]!.layers.REMOVALS).toEqual(['TSS', '80', 'TP', '40'])
    expect(serializeLidControls(d).map((r) => r.values.join(' '))).toEqual(src.map((r) => r.values.join(' ')))
  })

  it('makes a new design with every layer its type needs', () => {
    const d = newDesign('BR1', 'BC', false)
    expect(Object.keys(d.layers)).toEqual(['SURFACE', 'SOIL', 'STORAGE', 'DRAIN'])
    expect(d.layers.SOIL![0]).toBe('304.8') // 12 in → mm
  })

  it('round-trips usage and drops empty optional tail', () => {
    const u = parseLidUsage(rows(['S1 RainGarden 4 50 0 0 25 1 * * 0', 'S2 Porous 1 300 0 0 100 0']))
    expect(u[0]!.number).toBe('4')
    const back = serializeLidUsage(u).map((r) => r.values.join(' '))
    expect(back).toEqual(['S1 RainGarden 4 50 0 0 25 1 * * 0', 'S2 Porous 1 300 0 0 100 0'])
  })
})

describe('LID controls section text', () => {
  const body = [
    ';;Name           Type/Layer Parameters',
    ';; Extensive green roof: 4 in growing medium over a drainage mat',
    'GreenRoof        GR',
    'GreenRoof        SURFACE    3          0          0.1        1.0        5',
    'GreenRoof        SOIL       4          0.5        0.2        0.1        1.0        10         3.5',
    'GreenRoof        DRAINMAT   1          0.5        0.1',
    ';; Porous pavement over 12 in of stone',
    'PermPave         PP',
    'PermPave         SURFACE    0.05       0          0.012      1.0        5',
    'PermPave         PAVEMENT   6          0.15       0          100        0',
    'PermPave         STORAGE    12         0.75       0.2        0',
    'PermPave         DRAIN      0.5        0.5        6          6',
    'PermPave         REMOVALS   TSS        80         TP         40',
  ].join('\n')

  it('keeps each design’s description and writes the section back unchanged', () => {
    const doc = parseLidControlsText(body)
    expect(doc.designs.map((d) => designNote(d))).toEqual(['Extensive green roof: 4 in growing medium over a drainage mat', 'Porous pavement over 12 in of stone'])
    expect(serializeLidControlsText(doc)).toBe(body)
  })

  it('finds the section in a whole file', () => {
    const inp = `[TITLE]\nx\n\n[LID_CONTROLS]\n${body}\n\n[LID_USAGE]\nS1 GreenRoof 1 100 0 0 0 0\n`
    expect(parseLidControlsText(sectionBody(inp, 'LID_CONTROLS')!).designs).toHaveLength(2)
  })

  it('shows only what EPA SWMM shows for each type', () => {
    expect(shownParams('RD', 'DRAIN').map((p) => p.label)).toEqual(['Flow capacity'])
    expect(shownParams('RB', 'STORAGE').map((p) => p.label)).toEqual(['Barrel height', 'Covered'])
    expect(shownParams('BC', 'SURFACE').some((p) => p.label === 'Swale side slope')).toBe(false)
    expect(shownParams('VS', 'SURFACE').some((p) => p.label === 'Swale side slope')).toBe(true)
  })

  it('flags soil moisture limits out of order', () => {
    const [d] = parseLidControlsText('B BC\nB SOIL 12 0.4 0.45 0.5 0.5 10 3.5').designs
    expect(designIssues(d!).SOIL).toEqual({ 2: 'Must be below the porosity', 3: 'Must be below the field capacity' })
  })
})
