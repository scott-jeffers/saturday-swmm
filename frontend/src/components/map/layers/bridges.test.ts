import { describe, expect, it } from 'vitest'
import { bridgeLinesFromFeatures, bridgeMinZoom, bridgePaint, buildBridges, effectiveBridgeStyle, groupBridges, linesKey, parseBridgeStyle, withDrawnGround, type BridgeLine } from './bridges'
import { DEFAULT_BUILDING_STYLE, type BuildingStyle } from './buildings'
import { decodeTerrarium } from './demSampler'

// A 200 m bridge running east over a valley: ground 20 m at both ends, 5 m in the middle.
const LAT = 40
const mLng = 1 / (111320 * Math.cos((LAT * Math.PI) / 180))
const x = (m: number) => -75 + m * mLng
const valley = (lng: number) => {
  const m = (lng + 75) / mLng
  return m <= 20 || m >= 180 ? 20 : 5
}
const road = (from: number, to: number, cls = 'secondary'): BridgeLine => ({ coords: [[x(from), LAT], [x(to), LAT]], cls, layer: 1 })

describe('bridges', () => {
  it('reads bridge lines from tile features and skips the rest', () => {
    const lines = bridgeLinesFromFeatures([
      { geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: { brunnel: 'bridge', class: 'primary', layer: 2 } },
      { geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: { brunnel: 'tunnel', class: 'primary' } },
      { geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] }, properties: { brunnel: 'bridge', class: 'rail' } },
    ])
    expect(lines.map((l) => [l.cls, l.layer])).toEqual([['primary', 2], ['rail', 1], ['rail', 1]])
  })

  it('joins pieces of one bridge cut at tile edges, but not other roads', () => {
    const groups = groupBridges([road(0, 110), road(105, 200), road(0, 200, 'rail')])
    expect(groups.map((g) => g.length).sort()).toEqual([1, 2])
  })

  it('raises the deck to the approach ground, with water room under it', () => {
    const fc = buildBridges([road(0, 110), road(105, 200)], (lng) => valley(lng))
    const decks = fc.features.filter((f) => f.properties.kind === 'deck')
    expect(decks.length).toBeGreaterThan(5)
    for (const d of decks) {
      expect(d.properties.hi).toBeCloseTo(20, 0)
      expect(d.properties.model).toBe(false)
    }
    // Over the valley the underside is well above the ground.
    const mid = decks.find((d) => d.properties.g === 5)!
    expect(mid.properties.lo - mid.properties.g).toBeGreaterThan(10)
    expect(fc.features.some((f) => f.properties.kind === 'pier')).toBe(true)
  })

  it('keeps a deck clear of the ground even on a flat floodplain', () => {
    const fc = buildBridges([road(0, 100)], () => 10)
    for (const d of fc.features.filter((f) => f.properties.kind === 'deck')) expect(d.properties.lo - d.properties.g).toBeGreaterThanOrEqual(3.5)
  })

  it('uses a roadway weir crest for the deck when the model has one', () => {
    const fc = buildBridges([road(0, 200)], (lng) => valley(lng), [{ id: 'RD', lng: x(100), lat: LAT + 0.0001, elev: 24 }])
    const decks = fc.features.filter((f) => f.properties.kind === 'deck')
    expect(decks.every((d) => d.properties.hi === 24 && d.properties.model)).toBe(true)
  })

  it('skips bridges with no ground yet', () => {
    expect(buildBridges([road(0, 100)], () => NaN).features).toEqual([])
  })

  it('stands decks on the ground as drawn: our ground flat, the map terrain in 3D', () => {
    const fc = buildBridges([road(0, 100)], () => 10)
    expect(withDrawnGround(fc, 1.5).features[0].properties.gd).toBe(10)
    expect(withDrawnGround(fc, 1.5, () => 16).features[0].properties.gd).toBe(16)
    // A terrain tile not loaded yet reads 0: fall back to ours, exaggerated.
    expect(withDrawnGround(fc, 1.5, () => 0).features[0].properties.gd).toBe(15)
  })

  it('fingerprints line sets', () => {
    expect(linesKey([road(0, 100)])).toBe(linesKey([road(0, 100)]))
    expect(linesKey([road(0, 100)])).not.toBe(linesKey([road(0, 101)]))
  })

  it('decodes Terrarium pixels', () => {
    // 128*256 + 10 + 128/256 - 32768 = 10.5
    expect(decodeTerrarium(new Uint8ClampedArray([128, 10, 128, 255]))[0]).toBeCloseTo(10.5)
  })
})

describe('bridge look', () => {
  const buildings: BuildingStyle = { opacity: 0.9, distance: 'far', colour: 'glass', height: 2 }

  it('is linked to the 3D buildings by default', () => {
    const s = parseBridgeStyle('')
    expect(s.link).toBe(true)
    expect(effectiveBridgeStyle(s, buildings)).toEqual(buildings)
    expect(parseBridgeStyle('not json').link).toBe(true)
  })

  it('keeps its own look when unlinked', () => {
    const s = parseBridgeStyle(JSON.stringify({ link: false, opacity: 0.5, distance: 'near', colour: 'height', height: 1.5 }))
    expect(effectiveBridgeStyle(s, buildings)).toEqual({ opacity: 0.5, distance: 'near', colour: 'height', height: 1.5 })
  })

  it('maps draw distance to the zoom bridges start at', () => {
    expect(bridgeMinZoom({ ...DEFAULT_BUILDING_STYLE, distance: 'near' })).toBe(14.5)
    expect(bridgeMinZoom({ ...DEFAULT_BUILDING_STYLE, distance: 'medium' })).toBe(13)
    expect(bridgeMinZoom({ ...DEFAULT_BUILDING_STYLE, distance: 'far' })).toBe(12)
  })

  it('stretches deck heights by the multiplier and caps glass opacity', () => {
    const one = bridgePaint(true, 1, DEFAULT_BUILDING_STYLE)
    const two = bridgePaint(true, 1, buildings)
    expect(two['fill-extrusion-height']).toEqual(['*', 2, one['fill-extrusion-height']])
    const op = two['fill-extrusion-opacity'] as unknown[]
    expect(op[op.length - 1]).toBe(0.45)
    expect(two['fill-extrusion-color']).toBe('#dbe7ef')
  })
})
