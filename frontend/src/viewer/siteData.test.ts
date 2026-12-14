import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import proj4 from 'proj4'
import { fromArrayBuffer, writeArrayBuffer } from 'geotiff'
import { getProject, loadForTest } from './store'
import { hsgLetter, imperviousSummary, infiltrationParams, rasterMean, scaleFloatTiff, soilsSummary, wktPolygons } from './siteData'
import { isSiteFile } from './siteStore'

const SAMPLE = readFileSync(new URL('../../../examples/sample.inp', import.meta.url), 'utf8')
const PA_SOUTH = '+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 +lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs +type=crs'

function openSample() {
  loadForTest('model.inp', SAMPLE, [])
  const p = getProject()!
  p.crs = 'EPSG:2272'
  p.proj4 = PA_SOUTH
  p.projectFiles = {}
  return p
}

describe('site data in the browser', () => {
  it('matches the desktop soil rules', () => {
    expect(hsgLetter('B/D')).toBe('D')
    expect(hsgLetter('a')).toBe('A')
    expect(hsgLetter(null)).toBeNull()
    const p = infiltrationParams('B', 1.0, 'GREEN_AMPT', false)
    expect(p.suction).toBeCloseTo(3.5 * 25.4)
    expect(p.ksat).toBeCloseTo(25.4)
    expect(infiltrationParams('C', null, 'CURVE_NUMBER', true).cn).toBe(74)
  })

  it('reads SQL Server polygons', () => {
    expect(wktPolygons('POLYGON ((0 0, 1 0, 1 1, 0 0))')).toEqual([[[[0, 0], [1, 0], [1, 1], [0, 0]]]])
    const m = wktPolygons('MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)), ((5 5, 6 5, 6 6, 5 5), (5.1 5.1, 5.2 5.1, 5.2 5.2, 5.1 5.1)))')
    expect(m).toHaveLength(2)
    expect(m[1]).toHaveLength(2)
    expect(wktPolygons('GEOMETRYCOLLECTION (POLYGON ((0 0, 1 0, 1 1, 0 0)), LINESTRING (0 0, 1 1))')).toHaveLength(1)
  })

  it('area-weights SSURGO groups into infiltration, as the desktop test does', async () => {
    const p = openSample()
    // Group C over the west half of the model, group A over the east half (backend/tests/test_site_data.py).
    const ll = (x: number, y: number) => proj4(PA_SOUTH, 'WGS84', [x, y]) as [number, number]
    const ring = (x0: number, x1: number) => [ll(x0, 236000), ll(x1, 236000), ll(x1, 238000), ll(x0, 238000), ll(x0, 236000)]
    const fc = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(2689000, 2690800)] }, properties: { mukey: '1', hsg: 'C', ksat_um_s: 2.0 } },
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(2690800, 2693000)] }, properties: { mukey: '2', hsg: 'A', ksat_um_s: null } },
      ],
    }
    p.projectFiles!['site-data/ssurgo_soils.geojson'] = new TextEncoder().encode(JSON.stringify(fc))
    const s = await soilsSummary()
    expect(s.method).toBe('HORTON')
    const s1 = s.subcatchments.find((r) => r.id === 'S1')!
    expect(s1.hsg).toBe('C')
    expect(s1.covered_pct).toBeGreaterThan(99)
    expect(s1.params.max_rate).toBeCloseTo(3.0)
    expect(s.units).toBe('in, in/hr')
  })

  it('averages NLCD impervious over each subcatchment, counting 0 % cells', async () => {
    const p = openSample()
    // A 30 m raster in Albers covering the model: 40 % everywhere, with a band of 0 % cells.
    const alb = '+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs'
    const xs: number[] = [], ys: number[] = []
    for (const ring of p.model.polygons.values()) for (const [x, y] of ring) {
      const [ax, ay] = proj4(PA_SOUTH, alb, [x, y])
      xs.push(ax!); ys.push(ay!)
    }
    const x0 = Math.floor(Math.min(...xs) / 30) * 30 - 300, y1 = Math.ceil(Math.max(...ys) / 30) * 30 + 300
    const w = Math.ceil((Math.max(...xs) - x0) / 30) + 20, h = Math.ceil((y1 - Math.min(...ys)) / 30) + 20
    const data = new Uint8Array(w * h).fill(40)
    const buf = writeArrayBuffer(data, {
      width: w, height: h, BitsPerSample: [8], SampleFormat: [1],
      ModelPixelScale: [30, 30, 0], ModelTiepoint: [0, 0, 0, x0, y1, 0],
      GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: 5070,
    })
    p.projectFiles!['site-data/nlcd_2021_impervious.tif'] = new Uint8Array(buf)
    const s = await imperviousSummary()
    expect(s.subcatchments.length).toBeGreaterThan(0)
    for (const r of s.subcatchments) expect(r.nlcd).toBe(40)

    const r = { data: new Uint8Array([0, 0, 100, 100]), w: 2, h: 2, ox: 0, oy: 2, rx: 1, ry: -1 }
    expect(rasterMean(r, [[0, 0], [2, 0], [2, 2], [0, 2]])).toEqual({ mean: 50, cells: 4 })
    // too small to hold a cell centre: the cells it touches
    expect(rasterMean(r, [[0.1, 1.1], [0.2, 1.1], [0.2, 1.2]])?.cells).toBe(1)
  })

  it('turns a 3DEP float TIFF from metres into feet in place, leaving no-data alone', async () => {
    // An 8 × 8 export from the 3DEP ImageServer, as the panel asks for it.
    const raw = new Uint8Array(readFileSync(new URL('../lib/__fixtures__/3dep-8x8.tif', import.meta.url)))
    const read = async (b: Uint8Array) => (await (await fromArrayBuffer(b.slice().buffer)).getImage()).readRasters({ interleave: true }) as unknown as Promise<Float32Array>
    const before = await read(raw)
    const ft = raw.slice()
    expect(scaleFloatTiff(ft, 1 / 0.3048, -9999)).toBe(true)
    const after = await read(ft)
    expect(after.length).toBe(64)
    for (let i = 0; i < 64; i++) expect(after[i]).toBeCloseTo(before[i]! / 0.3048, 2)
    // anything but an uncompressed float TIFF is left as it is
    const ints = new Uint8Array(writeArrayBuffer(new Uint8Array([1, 2, 3, 4]), { width: 2, height: 2 }))
    expect(scaleFloatTiff(ints, 2, -9999)).toBe(false)
  })

  it('keeps site data and DEMs out of the editor’s copy of the folder', () => {
    expect(isSiteFile('site-data/nlcd_2021_impervious.tif')).toBe(true)
    expect(isSiteFile('gis/source/dem-x.tif')).toBe(true)
    expect(isSiteFile('scenarios.json')).toBe(false)
  })
})
