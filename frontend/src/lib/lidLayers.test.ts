import { describe, expect, it } from 'vitest'
import { cellFill, heldSeries, readLidLayers, stepTime } from './lidLayers'

const doc = {
  version: 1,
  units: 'ft',
  start: '2025-06-01T00:00:00',
  step_sec: 300,
  count: 2,
  nodes: {
    R1: {
      control: 'Roof',
      layers: [
        { layer: 1, kind: 'SURFACE', thickness: 2, porosity: 1 },
        { layer: 2, kind: 'MEDIA', thickness: 4, porosity: 0.45 },
        { layer: 3, kind: 'AGGREGATE', thickness: 4, porosity: 0.95 },
      ],
      cells: [
        { layer: 1, bottom: 0.6667, top: 0.8333 },
        { layer: 2, bottom: 0.3333, top: 0.6667 },
        { layer: 3, bottom: 0, top: 0.3333 },
      ],
      moisture: [
        [0, 0.2, 0.1],
        [0.5, 0.45, 0.95],
      ],
    },
  },
}

describe('storage-node LID layers', () => {
  it('lists the nodes, or gives one node’s record', () => {
    const text = JSON.stringify(doc)
    expect(readLidLayers(text, null)).toMatchObject({ available: true, nodes: ['R1'], step_sec: 300 })
    const r = readLidLayers(text, 'R1')
    expect(r.control).toBe('Roof')
    expect(r.moisture).toHaveLength(2)
    expect(readLidLayers(text, 'nope').available).toBe(false)
    expect(readLidLayers(undefined, 'R1').available).toBe(false)
    expect(readLidLayers('{not json', 'R1').available).toBe(false)
  })

  it('adds up the water the stack holds at each step', () => {
    const r = readLidLayers(JSON.stringify(doc), 'R1')
    const held = heldSeries(r)
    expect(held[0]).toBeCloseTo(0.2 * 0.3334 + 0.1 * 0.3333, 4)
    // full: half the ponding, saturated media and crates
    expect(held[1]).toBeCloseTo(0.5 * 0.1666 + 0.45 * 0.3334 + 0.95 * 0.3333, 4)
  })

  it('reads fill against porosity and times as UTC', () => {
    expect(cellFill({ layer: 2, kind: 'MEDIA', thickness: 4, porosity: 0.45 }, 0.45)).toBe(1)
    expect(cellFill({ layer: 1, kind: 'SURFACE', thickness: 2, porosity: 1 }, 0.25)).toBe(0.25)
    const r = readLidLayers(JSON.stringify(doc), 'R1')
    expect(stepTime(r, 2)?.toISOString()).toBe('2025-06-01T00:10:00.000Z')
  })
})
