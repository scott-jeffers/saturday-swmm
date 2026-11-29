import { describe, expect, it } from 'vitest'
import type { ProfileResponse } from '../api/client'
import { profileWindowGeo, sliceLine } from './profileWindow'

const link = (id: string, s: number, e: number, reversed = false) => ({
  id, from_node: '', to_node: '', length: e - s, start_distance: s, end_distance: e, invert_us: 0, invert_ds: 0, reversed,
})
const profile = {
  start: 'A', end: 'C', total_length: 200, path_node_ids: ['A', 'B', 'C'], path_link_ids: ['L1', 'L2'],
  nodes: [{ id: 'A', distance: 0 }, { id: 'B', distance: 100 }, { id: 'C', distance: 200 }],
  links: [link('L1', 0, 100), link('L2', 100, 200, true)],
} as unknown as ProfileResponse
const feats = new Map([
  ['L1', { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [10, 0]] } }],
  // drawn C → B (the path runs against it)
  ['L2', { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString', coordinates: [[20, 0], [10, 0]] } }],
])

describe('sliceLine', () => {
  it('cuts a polyline by length fractions', () => {
    expect(sliceLine([[0, 0], [5, 0], [10, 0]], 0.25, 0.75, false)).toEqual([[2.5, 0], [5, 0], [7.5, 0]])
    expect(sliceLine([[0, 0], [10, 0]], 0, 1, false)).toEqual([[0, 0], [10, 0]])
  })
})

describe('profileWindowGeo', () => {
  it('returns nothing when not zoomed', () => {
    expect(profileWindowGeo(profile, null, feats)).toBeNull()
  })
  it('trims the pipes the window edges cut, honouring reversed links', () => {
    const g = profileWindowGeo(profile, [50, 150], feats, false)!
    expect(g.nodeIds).toEqual(['B'])
    const [a, b] = g.geojson.features
    expect(a.geometry.coordinates).toEqual([[5, 0], [10, 0]])
    // first half of the path along L2 is the far (to-node) half of its line
    expect(b.geometry.coordinates).toEqual([[15, 0], [10, 0]])
  })
  it('skips pipes outside the window', () => {
    const g = profileWindowGeo(profile, [120, 180], feats, false)!
    expect(g.geojson.features.map((f) => f.properties.id)).toEqual(['L2'])
  })
})
