import { describe, expect, it } from 'vitest'
import type { ProfileResponse } from '../api/client'
import { buildTracks, parseTracks, tracksHeight, TRACK_H, TRACK_GAP } from './profileTracks'

const profile = {
  start: 'A', end: 'C', total_length: 200, flow_unit: 'CFS', length_unit: 'ft',
  path_node_ids: ['A', 'B', 'C'], path_link_ids: ['P1', 'P2'],
  nodes: [
    { id: 'A', distance: 0, elevation: 10, hgl: 12, max_hgl: 13 },
    { id: 'B', distance: 100, elevation: 9, hgl: 9.5, max_hgl: 11 },
    { id: 'C', distance: 200, elevation: 8, hgl: null, max_hgl: null },
  ],
  links: [
    { id: 'P1', from_node: 'A', to_node: 'B', length: 100, start_distance: 0, end_distance: 100, invert_us: 10, invert_ds: 9, flow: -3, max_flow: 7, velocity: 2, capacity: 0.4, max_capacity: 1.2 },
    { id: 'P2', from_node: 'B', to_node: 'C', length: 100, start_distance: 100, end_distance: 200, invert_us: 9, invert_ds: 8, flow: 4, max_flow: 5, velocity: 3, capacity: 0.5, max_capacity: 0.8 },
  ],
} as ProfileResponse

const opts = { x0: 0, x1: 200, sx: (d: number) => d, top: 100, lengthUnit: 'ft', flowUnit: 'CFS' }

describe('profile strips', () => {
  it('keeps known kinds in order and drops junk', () => {
    expect(parseTracks('flow, junk,depth')).toEqual(['flow', 'depth'])
    expect(tracksHeight(0)).toBe(0)
    expect(tracksHeight(2)).toBe(2 * (TRACK_H + TRACK_GAP) + 4)
  })

  it('draws one flat step per pipe, absolute flow, nice top', () => {
    const [flow, full] = buildTracks(profile, ['flow', 'capacity'], opts)
    expect(flow.max).toBe(8)
    expect(flow.top).toBe(100)
    expect(full.top).toBe(100 + TRACK_H + TRACK_GAP)
    expect(flow.now.match(/M/g)).toHaveLength(2)
    expect(flow.at(50)).toEqual({ now: 3, peak: 7 })
    // Over 100 % full the scale grows past 100.
    expect(full.max).toBeGreaterThanOrEqual(120)
    expect(full.at(150)).toEqual({ now: 50, peak: 80 })
  })

  it('draws depth through the nodes and breaks where there is none', () => {
    const [depth] = buildTracks(profile, ['depth'], opts)
    expect(depth.at(90)).toEqual({ now: 0.5, peak: 2 })
    expect(depth.now.match(/M/g)).toHaveLength(1)
    expect(depth.unit).toBe('ft')
  })
})
