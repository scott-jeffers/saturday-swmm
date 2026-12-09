import { describe, expect, it } from 'vitest'
import { insertNodeLayer, newNodeLayer, parseLidControls, type LidDesign } from './lid'
import { deleteRichards, disableRichards, drainedMoisture, enableRichards, followStack, parseRichards, renameRichards, richardsIssues, serializeRichards, usesRichards } from './lidRichards'

const rows = (lines: string[]) => lines.map((l) => ({ values: l.split(/\s+/), comment: '' }))
const roof = (): LidDesign =>
  parseLidControls(rows(['Roof NODE', 'Roof SURFACE 25 0.8', 'Roof MEDIA 100 0.45 0.30 0.10 150 10 60', 'Roof AGGREGATE 25 0.40 2000', 'Roof BOTTOM 0 0']))[0]!

describe('[LID_RICHARDS]', () => {
  const src = ['Roof OPTIONS 8 1e-7 1e-5 30', 'Roof 2 0.05 12 2.0 0.5 1e-4', 'Roof 3 0.02 30 2.5 0.5 1e-4']

  it('round-trips', () => {
    const all = parseRichards(rows(src))
    expect(usesRichards(all, 'Roof')).toBe(true)
    expect(serializeRichards(all).map((r) => r.values.join(' '))).toEqual(src)
  })

  it('switches on with typical values for each porous layer, and off keeping them', () => {
    const on = enableRichards(new Map(), roof())
    expect(on.get('Roof')!.options!.cells).toBe('8')
    expect(on.get('Roof')!.materials.map((m) => m.layer)).toEqual(['2', '3'])
    expect(richardsIssues(roof(), on.get('Roof'))).toEqual([])
    const off = disableRichards(on, 'Roof')
    expect(usesRichards(off, 'Roof')).toBe(false)
    expect(serializeRichards(off).map((r) => r.values[1])).toEqual(['2', '3'])
  })

  it('checks what the engine refuses', () => {
    const all = parseRichards(rows(['Roof OPTIONS 0 1e-7 1e-5 30', 'Roof 2 0.2 12 1.0 0.5 1e-4', 'Roof 1 0.05 12 2 0.5 1e-4']))
    const text = richardsIssues(roof(), all.get('Roof')).map((i) => i.text)
    expect(text).toContain('Cells per layer must be a whole number from 1 to 256.')
    expect(text.some((t) => t.includes('below the wilting point'))).toBe(true)
    expect(text.some((t) => t.includes('n must be greater than 1'))).toBe(true)
    expect(text.some((t) => t.includes('Layer 3 (aggregate) needs retention values'))).toBe(true)
    expect(text.some((t) => t.includes("Layer 1 isn't a media or aggregate layer"))).toBe(true)
  })

  it('follows renames, deletes and layer inserts', () => {
    const all = parseRichards(rows(src))
    expect([...renameRichards(all, 'Roof', 'Green').keys()]).toEqual(['Green'])
    expect(deleteRichards(all, 'Roof').size).toBe(0)
    const before = roof()
    const after: LidDesign = { ...before, nodeLayers: insertNodeLayer(before.nodeLayers!, newNodeLayer('MEDIA', false), 2) }
    const moved = followStack(all, before, after).get('Roof')!.materials.map((m) => m.layer)
    expect(moved).toEqual(['2', '4'])
    // A value edit doesn't move anything.
    const edited: LidDesign = { ...before, nodeLayers: before.nodeLayers!.map((l, i) => (i === 1 ? { ...l, values: ['120', ...l.values.slice(1)] } : l)) }
    expect(followStack(all, before, edited)).toBe(all)
  })

  it('shows how wet a thin layer stays', () => {
    // α 4 /m keeps a 100 mm layer close to saturated; α 25 /m drains it to about 0.31.
    expect(drainedMoisture(0.1, 0.05, 0.45, 4, 1.6)).toBeGreaterThan(0.42)
    expect(drainedMoisture(0.1, 0.05, 0.45, 25, 2)).toBeCloseTo(0.314, 2)
  })
})
