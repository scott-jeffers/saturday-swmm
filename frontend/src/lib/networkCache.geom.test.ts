import { describe, expect, it } from 'vitest'
import type { ModelNetwork } from '../api/client'
import { applyGeometryEdit } from './networkCache'

const net = {
  crs: '',
  geojson: {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { object_type: 'node', id: 'A', x: 0, y: 0 } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [10, 0] }, properties: { object_type: 'node', id: 'B', x: 10, y: 0 } },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [5, 5], [10, 0]] }, properties: { object_type: 'link', id: 'L', from_node: 'A', to_node: 'B' } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, properties: { object_type: 'subcatchment', id: 'S' } },
    ],
  },
} as unknown as ModelNetwork

describe('applyGeometryEdit', () => {
  it('moves a node and carries its link end, keeping bends', () => {
    const out = applyGeometryEdit(net, { nodes: { A: [2, 3] } })
    const [a, , l] = out.geojson.features
    expect(a.geometry).toEqual({ type: 'Point', coordinates: [2, 3] })
    expect(a.properties).toMatchObject({ x: 2, y: 3 })
    expect((l.geometry as GeoJSON.LineString).coordinates).toEqual([[2, 3], [5, 5], [10, 0]])
  })
  it('replaces bends and outlines', () => {
    const out = applyGeometryEdit(net, { vertices: { L: [] }, polygons: { S: [[0, 0], [2, 0], [2, 2]] } })
    expect((out.geojson.features[2].geometry as GeoJSON.LineString).coordinates).toEqual([[0, 0], [10, 0]])
    expect((out.geojson.features[3].geometry as GeoJSON.Polygon).coordinates[0]).toEqual([[0, 0], [2, 0], [2, 2], [0, 0]])
  })
})
