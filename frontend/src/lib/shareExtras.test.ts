import { describe, expect, it } from 'vitest'
import { applyLinkEdits, editsForLink, graphForLink, mergeGraphs, mergeProfiles } from './shareExtras'
import { decodeShare, encodeShare, sanitizeShare } from './shareLink'
import type { GraphDef } from './graphs'

const inp = ['[TITLE]', 'demo', '[JUNCTIONS]', 'J1 100 5', 'J2 99 5', '[CONDUITS]', 'C1 J1 J2 400 0.013'].join('\n')

describe('Share link extras (SWMM)', () => {
  it('carries edits as line changes that apply only to the same published model', async () => {
    const edited = inp.replace('J2 99 5', 'J2 98.5 6')
    const x = editsForLink(inp, edited)!
    expect(x.d).toEqual([[4, 1, 'J2 98.5 6']])
    const back = await decodeShare(await encodeShare({ m: { e: 'lid' }, x }))
    expect(applyLinkEdits(inp, back!.x!)).toBe(edited)
    expect(applyLinkEdits(inp + '\nmore', back!.x!)).toBeNull()
    expect(editsForLink(inp, inp)).toBeNull()
  })
  it('drops malformed extras and keeps an old link as it was', () => {
    const s = sanitizeShare({ m: { e: 'lid' }, x: { f: 'a', d: [[1, -2]] }, sg: 'nope', pl: 5 })
    expect(s).toEqual({ m: { e: 'lid' } })
    expect(sanitizeShare({ m: { e: 'lid' }, sg: [{ id: 'g1' }], sp: [], pl: '{"preset":"design"}' })).toEqual({ m: { e: 'lid' }, sg: [{ id: 'g1' }], sp: [], pl: '{"preset":"design"}' })
  })
  it('sends graphs without this browser’s run ids and merges them in without duplicates', () => {
    const g = { id: 'g1', name: 'Outfall', series: [], runs: ['r1'], baseline: 'r1', colors: { 'node:J1': '#ff0000', '@r1': '#00ff00' } } as unknown as GraphDef
    const sent = graphForLink(g)
    expect(sent.runs).toBeNull()
    expect(sent.baseline).toBeNull()
    expect(sent.colors).toEqual({ 'node:J1': '#ff0000' })
    expect(mergeGraphs([sent], [sent, { ...sent, id: 'g2' }]).map((x) => x.id)).toEqual(['g1', 'g2'])
    const p = { name: 'Main', start: 'J1', end: 'O1', via: [] }
    expect(mergeProfiles([p], [p, { ...p, end: 'O2' }]).length).toBe(2)
  })
})
