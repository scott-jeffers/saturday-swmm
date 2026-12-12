import { describe, expect, it } from 'vitest'
import type { OutAverages } from '../api/client'
import { flowShare, fmtMinutes } from './flowShare'

// A ─AC→ C ─CD→ D(outfall), B ─BC→ C. 600 ft pipes at 1 ft/s: 10 min each.
function net(over: Partial<OutAverages> = {}, flows = [2, 3, 5]) {
  const averages: OutAverages = {
    link_ids: ['AC', 'BC', 'CD'],
    node_ids: ['A', 'B', 'C', 'D'],
    link_mean_flow: flows,
    link_mean_abs_flow: flows.map(Math.abs),
    link_mean_speed: [1, 1, 1],
    link_reversed_share: [0, 0, 0],
    node_mean_lateral: [2, 3, 0, 0],
    node_mean_overflow: [0, 0, 0, 0],
    node_mean_volume: [0, 0, 0, 0],
    duration_hours: 24,
    period_count: 97,
    flow_units: 'CFS',
    ...over,
  }
  return {
    linkEnds: new Map<string, [string, string]>([
      ['AC', ['A', 'C']],
      ['BC', ['B', 'C']],
      ['CD', ['C', 'D']],
    ]),
    lengths: new Map([
      ['AC', 600],
      ['BC', 600],
      ['CD', 600],
    ]),
    nodeKind: new Map([
      ['A', 'junction'],
      ['B', 'junction'],
      ['C', 'junction'],
      ['D', 'outfall'],
    ]),
    averages,
  }
}

describe('flowShare', () => {
  it('splits the flow at an outfall between the branches that feed it, and times them', () => {
    const r = flowShare(net(), 'D', 'up')
    expect(r.total).toBeCloseTo(5)
    expect(r.links.get('CD')!.share).toBeCloseTo(1)
    expect(r.links.get('AC')!.share).toBeCloseTo(0.4)
    expect(r.links.get('BC')!.flow).toBeCloseTo(3)
    expect(r.nodes.get('A')!.minutes).toBeCloseTo(20)
    expect(r.links.get('AC')!.minutes).toBeCloseTo(20)
    expect(r.ends.map((e) => e.node)).toEqual(['B', 'A'])
    expect(r.ends[0]!.share).toBeCloseTo(0.6)
    expect(r.timeCoverage).toBeCloseTo(1)
  })

  it('follows flow downstream to the outfall and to flooding', () => {
    const r = flowShare(net({ node_mean_overflow: [0, 0, 1, 0] }, [2, 3, 4]), 'A', 'down')
    expect(r.links.get('AC')!.share).toBeCloseTo(1)
    expect(r.links.get('CD')!.share).toBeCloseTo(0.8)
    const flood = r.ends.find((e) => e.kind === 'flooding')!
    expect(flood.node).toBe('C')
    expect(flood.share).toBeCloseTo(0.2)
    expect(r.ends.find((e) => e.kind === 'outfall')!.share).toBeCloseTo(0.8)
    expect(r.nodes.get('D')!.minutes).toBeCloseTo(20)
    expect(r.links.has('BC')).toBe(false)
  })

  it('uses the direction the water ran, not the drawn one', () => {
    // CD drawn C→D but ran D→C on average: nothing reaches D from upstream.
    const r = flowShare(net({}, [2, 3, -5]), 'D', 'up')
    expect(r.links.size).toBe(0)
    expect(flowShare(net({}, [2, 3, -5]), 'D', 'down').links.get('CD')!.share).toBeCloseTo(1)
  })

  it('leaves a time unknown where a pipe never flowed fast enough to time', () => {
    const r = flowShare(net({ link_mean_speed: [0, 1, 1] }), 'D', 'up')
    expect(r.nodes.get('A')!.minutes).toBeNull()
    expect(r.timeCoverage).toBeLessThan(1)
  })

  it('formats minutes', () => {
    expect(fmtMinutes(0.5)).toBe('30 s')
    expect(fmtMinutes(12.4)).toBe('12 min')
    expect(fmtMinutes(200)).toBe('3.3 h')
    expect(fmtMinutes(null)).toBe('–')
  })
})
