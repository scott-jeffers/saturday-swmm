import { describe, expect, it } from 'vitest'
import { TwoDPackage, TwoDPackageError } from './twod'

function build(): ArrayBuffer {
  const header = {
    crs: 'EPSG:25832', vertex_count: 4, triangle_count: 2, period_count: 3,
    times: ['00:00:00', '00:15:00', '00:30:00'], times_sec: [0, 900, 1800], report_step_sec: 900,
    dry_depth: 0.0001, depth_scale: 0.001, unit: 'm', period_max: [0, 0.25, 0.1], peak_depth_max: 0.25,
  }
  const hb = new TextEncoder().encode(JSON.stringify(header))
  let off = 12 + hb.length
  off = Math.ceil(off / 8) * 8
  const size = off + 4 * 16 + 2 * 12 + 2 * 4 + 3 * 2 * 2
  const buf = new ArrayBuffer(size)
  const dv = new DataView(buf)
  ;[...'SS2D'].forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)))
  dv.setUint32(4, 1, true)
  dv.setUint32(8, hb.length, true)
  new Uint8Array(buf, 12, hb.length).set(hb)
  new Float64Array(buf, off, 8).set([0, 0, 10, 0, 10, 10, 0, 10])
  new Uint32Array(buf, off + 64, 6).set([0, 1, 2, 0, 2, 3])
  new Float32Array(buf, off + 88, 2).set([0.25, 0.05])
  new Uint16Array(buf, off + 96, 6).set([0, 0, 250, 50, 100, 0])
  return buf
}

describe('2D package', () => {
  const pkg = new TwoDPackage(build())
  it('reads the mesh', () => {
    const m = pkg.mesh()
    expect(m.counts).toEqual({ vertices: 4, triangles: 2, quads: 0 })
    expect(m.triangles[1]).toEqual([0, 2, 3])
    expect(m.bounds).toEqual({ minx: 0, miny: 0, maxx: 10, maxy: 10 })
  })
  it('decodes depths per period and per cell', () => {
    expect(Array.from(pkg.period(1)).map((v) => +v.toFixed(3))).toEqual([0.25, 0.05])
    expect(pkg.faceSeries(0).map((v) => +v.toFixed(3))).toEqual([0, 0.25, 0.1])
    expect(Array.from(pkg.envelope)).toEqual([0.25, Math.fround(0.05)])
  })
  it('finds the flood peak: the period with the most ground deeper than 0.15 m', () => {
    const p = pkg.periods()
    expect(p.peak_period).toBe(1)
    expect(p.peak_time).toBe('00:15:00')
    expect(p.peak_flooded_area).toBe(50)
  })
  it('rejects other files', () => {
    expect(() => new TwoDPackage(new ArrayBuffer(16))).toThrow(TwoDPackageError)
  })
  it('reads extra surface variables (version 3), padded after an odd-length block', () => {
    // One triangle, three periods: depths and velocities end 2 bytes off a 4-byte boundary.
    const header = {
      crs: 'EPSG:2272', vertex_count: 3, triangle_count: 1, period_count: 3,
      times: ['a', 'b', 'c'], times_sec: [0, 60, 120], report_step_sec: 60, dry_depth: 0.0001, depth_scale: 0.001,
      velocity_scale: 0.01, unit: 'm', period_max: [0, 0, 0], peak_depth_max: 0, extra: [{ id: 'gw_depth', label: 'Depth to water table', unit: 'ft' }],
    }
    const hb = new TextEncoder().encode(JSON.stringify(header))
    const off = Math.ceil((12 + hb.length) / 8) * 8
    const ex = off + 48 + 12 + 4 + 6 + 12 + 2
    const buf = new ArrayBuffer(ex + 4 + 12)
    const dv = new DataView(buf)
    ;[...'SS2D'].forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)))
    dv.setUint32(4, 3, true)
    dv.setUint32(8, hb.length, true)
    new Uint8Array(buf, 12, hb.length).set(hb)
    new Float32Array(buf, ex, 4).set([0.5, 3, 1.5, 0.5])
    const p3 = new TwoDPackage(buf)
    expect(p3.extra('gw_depth')?.unit).toBe('ft')
    expect(p3.extra('gw_rise')).toBeNull()
    expect(Array.from(p3.extraValues('gw_depth', null))).toEqual([0.5])
    expect(Array.from(p3.extraValues('gw_depth', 1))).toEqual([1.5])
    expect(p3.faceSeriesResponse(0, 'gw_depth').values).toEqual([3, 1.5, 0.5])
    expect(p3.metadata('x').variables.map((v) => v.id)).toEqual(['depth', 'vx', 'vy', 'gw_depth', 'speed', 'dv', 'hazard'])
  })
})

describe('2D hazard classes', () => {
  it('follow the AIDR curves, as the desktop app does', async () => {
    const { hazardClass } = await import('./twod')
    const d = [0.2, 0.4, 1.0, 0.25, 1.5, 3.0, 5.0]
    const v = [1.0, 1.0, 0.3, 2.5, 0.6, 1.0, 0.0]
    expect(d.map((x, i) => hazardClass(x, v[i]))).toEqual([1, 2, 3, 5, 4, 5, 6])
  })
})
