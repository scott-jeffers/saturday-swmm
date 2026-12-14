import { describe, expect, it } from 'vitest'
import type { FeatureCollection } from 'geojson'
import { checkArcgisService, fetchArcgisFeatures, fieldNames, guessWebKind, isArcgisFeatureLayer, layerNameFromUrl, lonLatBounds, readVectorFile, tileTemplate, toLonLat } from './gisSources'

describe('gisSources', () => {
  it('builds tile templates for each kind of web layer', () => {
    expect(tileTemplate({ kind: 'xyz', url: 'https://t.example.com/{z}/{x}/{y}.png' })).toBe('https://t.example.com/{z}/{x}/{y}.png')
    const wms = tileTemplate({ kind: 'wms', url: 'https://maps.example.com/wms?map=a&LAYERS=old', wms_layers: 'roads,parcels' })
    expect(wms).toContain('LAYERS=roads%2Cparcels')
    expect(wms).toContain('map=a')
    expect(wms).toContain('BBOX={bbox-epsg-3857}')
    expect(wms).not.toContain('LAYERS=old')
    expect(tileTemplate({ kind: 'arcgis', url: 'https://x.com/arcgis/rest/services/A/MapServer/' })).toMatch(/MapServer\/export\?bbox=\{bbox-epsg-3857\}/)
    expect(tileTemplate({ kind: 'arcgis', url: 'https://x.com/arcgis/rest/services/A/ImageServer' })).toContain('/exportImage?')
    const one = tileTemplate({ kind: 'arcgis', url: 'https://x.com/arcgis/rest/services/A/MapServer?layers=show:11&f=json' })
    expect(one).toContain('/MapServer/export?')
    expect(one).toContain('&layers=show%3A11')
    expect(one).not.toContain('f=json')
  })

  it('recognises addresses', () => {
    expect(guessWebKind('https://a/{z}/{x}/{y}.png')).toBe('xyz')
    expect(guessWebKind('https://a/geoserver/wms?service=WMS')).toBe('wms')
    expect(guessWebKind('https://a/arcgis/rest/services/B/MapServer')).toBe('arcgis')
    expect(isArcgisFeatureLayer('https://a/rest/services/B/FeatureServer/0')).toBe(true)
    expect(isArcgisFeatureLayer('https://a/rest/services/B/MapServer')).toBe(false)
    expect(layerNameFromUrl('https://a/arcgis/rest/services/PWD_PARCELS/FeatureServer/0')).toBe('PWD PARCELS')
  })

  it('reprojects GeoJSON that names a projected CRS, and falls back to the model CRS', async () => {
    const named = {
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2272' } },
      features: [{ type: 'Feature', properties: { a: 1 }, geometry: { type: 'Point', coordinates: [2690000, 236000] } }],
    } as FeatureCollection
    const resolve = async () => '+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 +lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs'
    const out = (await toLonLat(named, null, resolve)).fc
    const [lon, lat] = (out.features[0]!.geometry as { coordinates: number[] }).coordinates
    expect(lon).toBeGreaterThan(-75.3)
    expect(lon).toBeLessThan(-75.0)
    expect(lat).toBeGreaterThan(39.8)
    expect(lat).toBeLessThan(40.1)

    const bare = { ...named, crs: undefined } as unknown as FeatureCollection
    await expect(toLonLat(bare)).rejects.toThrow(/longitude/)
    expect((await toLonLat(bare, 'EPSG:2272', resolve)).note).toMatch(/EPSG:2272/)

    const wgs = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { b: 2 }, geometry: { type: 'Point', coordinates: [-75.19, 39.95] } }] } as FeatureCollection
    expect((await toLonLat(wgs)).fc).toBe(wgs)
    expect(fieldNames({ ...wgs, features: [...wgs.features, ...out.features] })).toEqual(['b', 'a'])
    expect(lonLatBounds(wgs)).toEqual({ west: -75.19, south: 39.95, east: -75.19, north: 39.95 })
  })

  it('says plainly when a GeoJSON file is cut off or not GeoJSON, and reads BOMs and bare geometries', async () => {
    const fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { n: 1 }, geometry: { type: 'Point', coordinates: [-82.55, 35.59] } }] }
    const file = (name: string, text: string) => new File([text], name)
    await expect(readVectorFile(file('cut.geojson', JSON.stringify(fc).slice(0, 60)))).rejects.toThrow(/cut off/)
    await expect(readVectorFile(file('table.geojson', 'id,x,y\n1,2,3\n'))).rejects.toThrow(/isn’t a GeoJSON file/)
    await expect(readVectorFile(file('other.json', '{"name":"package"}'))).rejects.toThrow(/isn’t GeoJSON/)
    expect((await readVectorFile(file('bom.geojson', '\uFEFF' + JSON.stringify(fc))))[0]!.fc.features).toHaveLength(1)
    const bare = await readVectorFile(file('pt.json', JSON.stringify({ type: 'Point', coordinates: [-82.55, 35.59] })))
    expect(bare[0]!.fc.features[0]!.geometry).toEqual({ type: 'Point', coordinates: [-82.55, 35.59] })
    await expect(readVectorFile(new File([new Uint8Array([80, 75, 3, 4, 1, 2, 3])], 'broken.zip'))).rejects.toThrow(/readable zip/)
  })

  it('asks ArcGIS for smaller, simplified pages when a big page fails', async () => {
    const asked: URLSearchParams[] = []
    const feature = (i: number) => ({ type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: [-82.5, 35.5] } })
    const fake = (async (input: RequestInfo | URL) => {
      const q = new URL(String(input)).searchParams
      asked.push(q)
      // Full detail is too much for this server (like FEMA's flood zones).
      if (!q.get('maxAllowableOffset')) return new Response('<html>Error performing query operation</html>', { status: 500 })
      const offset = Number(q.get('resultOffset'))
      const n = offset === 0 ? 2 : 1
      return Response.json({ type: 'FeatureCollection', features: Array.from({ length: n }, (_, i) => feature(offset + i)), properties: { exceededTransferLimit: offset === 0 } })
    }) as typeof fetch
    const out = await fetchArcgisFeatures('https://x.example/arcgis/rest/services/NFHL/MapServer/28', [-83, 35, -82, 36], 10000, fake)
    expect(out.simplified).toBe(true)
    expect(out.truncated).toBe(false)
    expect(out.fc.features).toHaveLength(3)
    expect(asked[0]!.get('geometryPrecision')).toBe('6')
    expect(asked[1]!.get('maxAllowableOffset')).toBe('0.00001')
    expect(asked.at(-1)!.get('resultOffset')).toBe('2')

    // A server that keeps failing ends with its answer, after a few smaller tries.
    const down = (async () => new Response('nope', { status: 500 })) as typeof fetch
    await expect(fetchArcgisFeatures('https://x.example/rest/services/A/FeatureServer/0', undefined, 10000, down)).rejects.toThrow(/answered 500/)
    // A real error message from the service is passed on.
    const bad = (async () => Response.json({ error: { code: 400, message: 'Invalid or missing input parameters.' } })) as typeof fetch
    await expect(fetchArcgisFeatures('https://x.example/rest/services/A/MapServer/999', undefined, 10000, bad)).rejects.toThrow(/Invalid or missing/)
  })

  it('checks that an ArcGIS map or image service exists before adding it', async () => {
    const missing = (async () => Response.json({ error: { code: 500, message: 'Service DoesNotExist/MapServer not found' } })) as typeof fetch
    expect(await checkArcgisService('https://gis.example/arcgis/rest/services/DoesNotExist/MapServer', missing)).toMatch(/No service at this address/)
    const fine = (async () => Response.json({ currentVersion: 11, layers: [] })) as typeof fetch
    expect(await checkArcgisService('https://gis.example/arcgis/rest/services/NFHL/MapServer?layers=show:28', fine)).toBeNull()
    // Blocked from the browser (no CORS): can't tell, so don't stop the user.
    const blocked = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    expect(await checkArcgisService('https://gis.example/arcgis/rest/services/A/ImageServer', blocked)).toBeNull()
    expect(await checkArcgisService('https://gis.example/arcgis/rest/services/A/FeatureServer', fine)).toMatch(/FeatureServer\/0/)
  })
})
