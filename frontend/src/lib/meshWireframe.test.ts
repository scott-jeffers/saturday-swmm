import { describe, expect, it } from 'vitest'
import { MercatorCoordinate } from 'maplibre-gl'
import { buildMeshEdgeLinePositions, buildMeshEdges, meshEdgeKey } from './meshWireframe'

describe('meshWireframe', () => {
  it('deduplicates shared triangle edges', () => {
    const positions = buildMeshEdgeLinePositions({
      vertices: [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ],
      triangles: [
        [0, 1, 2],
        [1, 3, 2],
      ],
    })
    // Two triangles sharing edge 1–2 → 5 unique edges → 5 segments × 2 verts × 2 floats
    expect(positions.length).toBe(5 * 2 * 2)
  })

  it('gives each edge end in Mercator and as the vertex longitude/latitude', () => {
    const vertices = [[-75.2, 39.9], [-75.1, 39.9], [-75.2, 40.0]]
    const { pos, lngLat } = buildMeshEdges({ vertices, triangles: [[0, 1, 2]] })
    expect(pos.length).toBe(3 * 4)
    expect(Array.from(lngLat.slice(0, 4))).toEqual([-75.2, 39.9, -75.1, 39.9])
    const mc = MercatorCoordinate.fromLngLat({ lng: -75.1, lat: 39.9 }, 0)
    expect(pos[2]).toBeCloseTo(mc.x, 6)
    expect(pos[3]).toBeCloseTo(mc.y, 6)
  })

  it('meshEdgeKey is injective for lo < hi', () => {
    const n = 100
    const keys = new Set<number>()
    for (let lo = 0; lo < n; lo++) {
      for (let hi = lo + 1; hi < n; hi++) {
        const k = meshEdgeKey(lo, hi, n)
        expect(keys.has(k)).toBe(false)
        keys.add(k)
      }
    }
  })
})
