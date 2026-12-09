import { describe, expect, it } from 'vitest'
import { insertNodeLayer, newDesign, newNodeLayer, nodeStackIssues, parseLidControls, parseLidControlsText, physicalLayers, serializeLidControls, serializeLidControlsText, stackHeights } from './lid'
import { parseLidNodeOutlets, parseLidNodes, parseLidTreatments, serializeLidNodeOutlets, serializeLidNodes, serializeLidTreatmentsText } from './lidNodes'

const rows = (lines: string[]) => lines.map((l) => ({ values: l.split(/\s+/), comment: '' }))

describe('storage-node (NODE) LID designs', () => {
  const src = [
    'Column NODE',
    'Column SURFACE 6 0.1',
    'Column MEDIA 12 0.45 0.20 0.08 2 10 3',
    'Column MEDIA 6 0.40 0.25 0.10 1 8 3',
    'Column AGGREGATE 6 0.40 100',
    'Column BOTTOM 0.5 0',
    'Garden RG',
    'Garden SURFACE 6 0.2 0.1 1 5',
  ]

  it('keeps repeated layers in order and round-trips', () => {
    const d = parseLidControls(rows(src))
    expect(d[0]!.type).toBe('NODE')
    expect(d[0]!.nodeLayers!.map((l) => l.kind)).toEqual(['SURFACE', 'MEDIA', 'MEDIA', 'AGGREGATE', 'BOTTOM'])
    expect(serializeLidControls(d).map((r) => r.values.join(' '))).toEqual(src)
  })

  it('survives a save through the text form, comments included', () => {
    const body = ['Column NODE', ';two media layers', 'Column SURFACE 6 0.1', 'Column MEDIA 12 0.45 0.20 0.08 2 10 3 ;sandy loam', 'Column AGGREGATE 6 0.40 100'].join('\n')
    const doc = parseLidControlsText(body)
    const back = parseLidControlsText(serializeLidControlsText(doc))
    expect(back.designs[0]!.nodeLayers).toEqual(doc.designs[0]!.nodeLayers)
    expect(serializeLidControlsText(doc)).toContain(';two media layers')
    expect(serializeLidControlsText(doc)).toMatch(/MEDIA\s+12 .* ;sandy loam/)
  })

  it('numbers physical layers from the top, without BOTTOM, and gives heights', () => {
    const d = parseLidControls(rows(src))[0]!
    expect(physicalLayers(d).map((p) => p.n)).toEqual([1, 2, 3, 4])
    const h = stackHeights(d, true)
    expect(h.total).toBeCloseTo(2.5)
    expect(h.layers[0]).toMatchObject({ n: 1, kind: 'SURFACE', bottom: 2, top: 2.5 })
    expect(h.layers[3]).toMatchObject({ n: 4, kind: 'AGGREGATE', bottom: 0, top: 0.5 })
  })

  it('makes a complete default stack, in mm for SI', () => {
    const d = newDesign('Cell1', 'NODE', false)
    expect(d.nodeLayers!.map((l) => l.kind)).toEqual(['SURFACE', 'MEDIA', 'AGGREGATE', 'BOTTOM'])
    expect(d.nodeLayers![1]!.values[0]).toBe('457.2')
    expect(nodeStackIssues(d).design).toEqual([])
    expect(Object.keys(nodeStackIssues(d).layers)).toEqual([])
  })

  it('puts new layers where OpenSWMM accepts them', () => {
    const d = newDesign('C', 'NODE', true)
    const more = insertNodeLayer(d.nodeLayers!, newNodeLayer('MEDIA', true))
    expect(more.map((l) => l.kind)).toEqual(['SURFACE', 'MEDIA', 'AGGREGATE', 'MEDIA', 'BOTTOM'])
    expect(insertNodeLayer(more, newNodeLayer('SURFACE', true))).toHaveLength(5)
    expect(insertNodeLayer(more, newNodeLayer('MEDIA', true), 0)[1]!.kind).toBe('MEDIA')
  })

  it('flags out-of-order and impossible layers', () => {
    const d = newDesign('C', 'NODE', true)
    d.nodeLayers = [d.nodeLayers![1]!, d.nodeLayers![0]!]
    d.nodeLayers[0] = { kind: 'MEDIA', values: ['12', '0.4', '0.5', '0.1', '1', '10', '3'] }
    const issues = nodeStackIssues(d)
    expect(issues.layers[1]![-1]).toMatch(/top layer/)
    expect(issues.layers[0]![2]).toMatch(/porosity/)
  })
})

describe('storage-node LID sections', () => {
  it('round-trips assignments with an optional bottom mode', () => {
    const n = parseLidNodes(rows(['S Column 10', 'T Column 0 BOTTOM SEALED']))
    expect(n.map((x) => x.bottom)).toEqual(['CURRENT', 'SEALED'])
    expect(serializeLidNodes(n).map((r) => r.values.join(' '))).toEqual(['S Column 10', 'T Column 0 BOTTOM SEALED'])
  })

  it('round-trips outlet anchors', () => {
    const o = parseLidNodeOutlets(rows(['Underdrain 4 BOTTOM', 'Overflow 1 top']))
    expect(o[1]!.position).toBe('TOP')
    expect(serializeLidNodeOutlets(o).map((r) => r.values.join(' '))).toEqual(['Underdrain 4 BOTTOM', 'Overflow 1 TOP'])
  })

  it('keeps treatment expressions unquoted', () => {
    const t = parseLidTreatments(rows(['Stack 1 TSS 25 1 R = 0.2', 'Stack 2 TSS 10 2 -']))
    expect(t[0]!.expression).toBe('R = 0.2')
    expect(t[1]!.expression).toBe('')
    const text = serializeLidTreatmentsText(t)
    expect(text).toMatch(/^Stack\s+1\s+TSS\s+25\s+1\s+R = 0\.2$/m)
    expect(text).toMatch(/^Stack\s+2\s+TSS\s+10\s+2\s+-$/m)
  })
})
