import { describe, expect, it } from 'vitest'
import { buildSegments, buildSlots, geometryKey, minRatioAt, MAX_SLOTS } from './PipeFlowLayer'
import { encodeField, screenSpeed } from './SurfaceFlowLayer'
import type { FeatureCollection } from 'geojson'

const pipes: FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { flow_ratio: 0.9, link_kind: 'conduit' }, geometry: { type: 'LineString', coordinates: [[-75.17, 39.95], [-75.16, 39.95], [-75.16, 39.96]] } },
    { type: 'Feature', properties: { flow_ratio: 0.1, link_kind: 'weir' }, geometry: { type: 'LineString', coordinates: [[-75.15, 39.95], [-75.14, 39.95]] } },
  ],
}

describe('pipe flow slots', () => {
  const segs = buildSegments(pipes, 0.29, 0.38)
  const flows = new Float32Array([0.9, 0.1])
  it('cuts pipes into segments with running distance', () => {
    expect(segs.count).toBe(3)
    expect(segs.s0[0]).toBe(0)
    expect(segs.s0[1]).toBeCloseTo(segs.len[0]!, 12)
    expect(segs.kinds).toEqual(['conduit', 'weir'])
  })
  it('covers every spacing step along each segment, once per slot index', () => {
    const spacing = segs.len[0]! / 10
    const s = buildSlots(segs, flows, spacing, 0, null, () => true, null)
    // pipe 1: 10 steps on segment 0 (+1 at the seam), its second segment adds its own; pipe 2 likewise
    expect(s.count).toBeGreaterThan(20)
    expect(s.spacing).toBe(spacing)
    // every slot's droplet window [k, k+1) × spacing overlaps its segment
    for (let i = 0; i < s.count; i++) {
      const s0 = s.data[i * 8 + 4]!, len = s.data[i * 8 + 5]!, k = s.data[i * 8 + 6]!
      expect((k + 1) * spacing).toBeGreaterThan(s0 - 1e-9)
      expect(k * spacing).toBeLessThanOrEqual(s0 + len + 1e-9)
    }
  })
  it('keeps backwards flow signed, and skips pipes with no flow', () => {
    const spacing = segs.len[0]! / 4
    const back = buildSlots(segs, new Float32Array([-0.9, 0]), spacing, 0, null, () => true, null)
    expect(back.count).toBeGreaterThan(0)
    for (let i = 0; i < back.count; i++) expect(back.data[i * 8 + 7]).toBeCloseTo(-0.9)
  })
  it('fingerprints geometry, not flows', () => {
    const moved = structuredClone(pipes)
    ;(moved.features[1]!.geometry as { coordinates: number[][] }).coordinates[1]![0] = -75.13
    expect(geometryKey(structuredClone(pipes))).toBe(geometryKey(pipes))
    expect(geometryKey(moved)).not.toBe(geometryKey(pipes))
  })
  it('drops quiet pipes, hidden kinds and pipes outside the view', () => {
    const spacing = segs.len[0]! / 4
    const all = buildSlots(segs, flows, spacing, 0, null, () => true, null).count
    expect(buildSlots(segs, flows, spacing, 0.5, null, () => true, null).count).toBeLessThan(all)
    expect(buildSlots(segs, flows, spacing, 0, null, (k) => k === 0, null).count).toBeLessThan(all)
    expect(buildSlots(segs, flows, spacing, 0, [10, 10, 11, 11], () => true, null).count).toBe(0)
  })
  it('widens the spacing until the slots fit the cap', () => {
    const s = buildSlots(segs, flows, segs.len[0]! / 1e6, 0, null, () => true, null)
    expect(s.count).toBeLessThanOrEqual(MAX_SLOTS)
    expect(s.spacing).toBeGreaterThan(segs.len[0]! / 1e6)
  })
  it('shows only busy pipes zoomed out', () => {
    expect(minRatioAt(16)).toBe(0)
    expect(minRatioAt(11.5)).toBeGreaterThan(0)
    expect(minRatioAt(8)).toBeLessThanOrEqual(0.3)
  })
})

describe('surface velocity field', () => {
  it('encodes direction and speed per corner, and blanks dry or still cells', () => {
    const b = encodeField({ vx: new Float32Array([1, 0, 0.5]), vy: new Float32Array([0, -2, 0]), depth: new Float32Array([0.5, 0.3, 0.001]) })
    expect(b.length).toBe(36)
    expect([...b.slice(0, 4)]).toEqual([255, 128, Math.round((screenSpeed(1) / 100) * 255), 255])
    expect([...b.slice(8, 12)]).toEqual([...b.slice(0, 4)])
    expect(b[12 + 1]).toBe(0) // flowing south
    expect([...b.slice(24, 36)].every((x) => x === 0)).toBe(true)
  })
})
