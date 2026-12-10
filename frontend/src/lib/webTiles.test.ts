import { describe, expect, it } from 'vitest'
import { cacheMaxZoom, serviceBounds, webTileSource, type ArcgisServiceInfo } from './webTiles'

const lods = Array.from({ length: 21 }, (_, level) => ({ level, resolution: 156543.033928 / 2 ** level, scale: 591657527.591555 / 2 ** level }))
const merc = { wkid: 102100, latestWkid: 3857 }
// Buncombe County's 2024 aerial photo service, as it describes itself (trimmed).
const photo: ArcgisServiceInfo = {
  singleFusedMapCache: true,
  maxScale: 1062.9427374786096,
  fullExtent: { xmin: -9228300.9, ymin: 4218750.08, xmax: -9146249.39, ymax: 4278190.3, spatialReference: merc },
  tileInfo: { rows: 256, cols: 256, spatialReference: merc, lods },
}

describe('webTileSource', () => {
  it('draws a cached ArcGIS image service from its tiles, inside its extent, down to its deepest level', () => {
    const s = webTileSource({ kind: 'arcgis', url: 'https://gis.example.gov/arcgis/rest/services/Photo/ImageServer' }, photo)
    expect(s.tiles).toBe('https://gis.example.gov/arcgis/rest/services/Photo/ImageServer/tile/{z}/{y}/{x}')
    expect(s.tileSize).toBe(256)
    expect(s.maxzoom).toBe(19)
    const [w, so, e, n] = s.bounds!
    expect(w).toBeCloseTo(-82.899, 2)
    expect(e).toBeCloseTo(-82.162, 2)
    expect(so).toBeCloseTo(35.44, 1)
    expect(n).toBeCloseTo(35.87, 1)
  })

  it('keeps drawing on demand (512 px) when the address picks a sublayer or the service has no cache', () => {
    const one = webTileSource({ kind: 'arcgis', url: 'https://x.gov/arcgis/rest/services/A/MapServer?layers=show:28' }, photo)
    expect(one.tiles).toMatch(/MapServer\/export\?bbox=\{bbox-epsg-3857\}.*size=512,512&format=png32.*&layers=show%3A28$/)
    expect(one.tileSize).toBe(512)
    const live = webTileSource({ kind: 'arcgis', url: 'https://x.gov/arcgis/rest/services/A/ImageServer' }, { ...photo, singleFusedMapCache: false })
    expect(live.tiles).toContain('/exportImage?')
    expect(live.tiles).toContain('format=jpgpng')
    expect(live.maxzoom).toBeUndefined()
  })

  it('stops a USGS-style tile template at the cache maxScale', () => {
    const usgs: ArcgisServiceInfo = { singleFusedMapCache: true, maxScale: 9027.977411, tileInfo: { rows: 256, cols: 256, spatialReference: merc, lods } }
    const url = 'https://basemap.example.gov/arcgis/rest/services/ShadedRelief/MapServer/tile/{z}/{y}/{x}'
    const s = webTileSource({ kind: 'xyz', url }, usgs)
    expect(s).toEqual({ tiles: url, tileSize: 256, maxzoom: 16 })
  })

  it('leaves other layers, and services it could not read, as they were', () => {
    expect(webTileSource({ kind: 'xyz', url: 'https://t.example.com/{z}/{x}/{y}.png' }, null)).toEqual({ tiles: 'https://t.example.com/{z}/{x}/{y}.png', tileSize: 256 })
    expect(webTileSource({ kind: 'arcgis', url: 'https://x.gov/arcgis/rest/services/A/MapServer' }, null).tiles).toContain('size=256,256')
  })

  it('ignores non-standard caches and world-wide extents', () => {
    expect(cacheMaxZoom({ ...photo, tileInfo: { ...photo.tileInfo, rows: 512, cols: 512 } })).toBeUndefined()
    expect(cacheMaxZoom({ ...photo, tileInfo: { ...photo.tileInfo, spatialReference: { wkid: 2264 } } })).toBeUndefined()
    expect(serviceBounds({ fullExtent: { xmin: -20037507, ymin: -26712934, xmax: 20037750, ymax: 18807066, spatialReference: merc } })).toBeUndefined()
    expect(serviceBounds({ fullExtent: { xmin: -80, ymin: 39, xmax: -75, ymax: 41, spatialReference: { wkid: 4269 } } })).toEqual([-80, 39, -75, 41])
  })
})
