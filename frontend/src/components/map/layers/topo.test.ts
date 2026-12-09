import { describe, expect, it } from 'vitest'
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { topoLayers } from './topo'

describe('topoLayers', () => {
  it('is a valid MapLibre style, in feet and metres', () => {
    for (const feet of [true, false]) {
      const errors = validateStyleMin({
        version: 8,
        glyphs: 'https://example.com/{fontstack}/{range}.pbf',
        sources: {
          'topo-omt': { type: 'vector', url: 'https://example.com/tiles.json' },
          'topo-contour-src': { type: 'vector', tiles: ['https://example.com/{z}/{x}/{y}'] },
        },
        layers: topoLayers(feet),
      })
      expect(errors.map((e) => e.message)).toEqual([])
    }
  })

  it('keeps base layers first, so the shading can sit between them and the names', () => {
    const ids = topoLayers(true).map((l) => l.id)
    const lastBase = ids.reduce((at, id, i) => (id.startsWith('topo-base-') ? i : at), -1)
    const firstOver = ids.findIndex((id) => !id.startsWith('topo-base-'))
    expect(lastBase).toBeLessThan(firstOver)
  })
})
