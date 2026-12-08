import { describe, expect, it } from 'vitest'
import type { ModelNetwork } from '../api/client'
import { profileRoute } from './networkTrace'

const node = (id: string, x: number, y: number) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [x, y] }, properties: { object_type: 'node', id } })
const link = (id: string, a: string, b: string, length?: number) => ({ type: 'Feature', geometry: null, properties: { object_type: 'link', id, from_node: a, to_node: b, length } })

// A → B → D is short; A → C → D is long. E is off on its own.
const net = {
  geojson: {
    type: 'FeatureCollection',
    features: [node('A', 0, 0), node('B', 1, 0), node('C', 0, 5), node('D', 2, 0), node('E', 9, 9), link('L1', 'A', 'B', 10), link('L2', 'B', 'D', 10), link('L3', 'A', 'C', 50), link('L4', 'D', 'C', 50)],
  },
} as unknown as ModelNetwork

describe('profileRoute', () => {
  it('takes the shortest route by length, in either link direction', () => {
    expect(profileRoute(net, 'A', 'D')).toEqual({ nodes: ['A', 'B', 'D'], links: ['L1', 'L2'] })
    expect(profileRoute(net, 'D', 'A')).toEqual({ nodes: ['D', 'B', 'A'], links: ['L2', 'L1'] })
  })
  it('goes through via nodes', () => {
    expect(profileRoute(net, 'A', 'D', ['C'])).toEqual({ nodes: ['A', 'C', 'D'], links: ['L3', 'L4'] })
  })
  it('is null when there is no route', () => {
    expect(profileRoute(net, 'A', 'E')).toBeNull()
  })
})
