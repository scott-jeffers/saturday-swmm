import { describe, expect, it } from 'vitest'
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { buildingPaint, DEFAULT_BUILDING_STYLE, parseBuildingStyle } from './buildings'

describe('parseBuildingStyle', () => {
  it('falls back to the defaults for missing or bad values', () => {
    expect(parseBuildingStyle('')).toEqual(DEFAULT_BUILDING_STYLE)
    expect(parseBuildingStyle('not json')).toEqual(DEFAULT_BUILDING_STYLE)
    expect(parseBuildingStyle('{"opacity":5,"distance":"moon","height":7}')).toEqual(DEFAULT_BUILDING_STYLE)
    expect(parseBuildingStyle('{"opacity":0.4,"distance":"far","colour":"glass","height":2}')).toEqual({ opacity: 0.4, distance: 'far', colour: 'glass', height: 2 })
  })
})

describe('buildingPaint', () => {
  it('is valid MapLibre paint for every colour', () => {
    for (const colour of ['plain', 'height', 'glass'] as const) {
      for (const light of [true, false]) {
        const errors = validateStyleMin({
          version: 8,
          sources: { ofm: { type: 'vector', url: 'https://example.com/tiles.json' } },
          layers: [{ id: 'b', type: 'fill-extrusion', source: 'ofm', 'source-layer': 'building', paint: buildingPaint({ ...DEFAULT_BUILDING_STYLE, colour }, light, false) }],
        })
        expect(errors.map((e) => e.message)).toEqual([])
      }
    }
  })
})
