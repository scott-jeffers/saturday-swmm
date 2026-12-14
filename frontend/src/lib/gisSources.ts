/**
 * Background GIS layers from the web and from files read in the browser.
 *
 * Web layers: XYZ tile templates, WMS (any server that speaks EPSG:3857) and
 * ArcGIS REST services. An ArcGIS map service is drawn as images; a feature
 * service layer (…/FeatureServer/0, …/MapServer/3) is queried for its features.
 *
 * Files (browser viewer): GeoJSON, zipped shapefiles and KML/KMZ. GeoJSON with a
 * named projected CRS is reprojected; everything else is taken as lon/lat.
 */

import type { Feature, FeatureCollection, Geometry, Position } from 'geojson'
import type { GisWebSource } from '../api/client'
import proj4 from 'proj4'
import { ensureCrs, projectToWgs84 } from './projection'

export const LABEL_FONT = ['Noto Sans Regular']
export const GLYPHS_URL = 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf'

/** Colours offered for vector layers (readable on light and dark maps). */
export const LAYER_COLORS = ['#e4572e', '#f0a202', '#2a9d8f', '#3a86ff', '#8338ec', '#ff006e', '#6b7280', '#14b8a6']

export function defaultLayerColor(index: number) {
  return LAYER_COLORS[index % LAYER_COLORS.length]!
}

/** An ArcGIS layer that holds features (…/FeatureServer/N or …/MapServer/N). */
export function isArcgisFeatureLayer(url: string) {
  return /\/(FeatureServer|MapServer)\/\d+\/?(\?.*)?$/i.test(url.trim())
}

/** Tile URL template MapLibre can draw, for a web layer. */
export function tileTemplate(web: GisWebSource): string {
  const url = web.url.trim()
  if (web.kind === 'xyz') return url
  if (web.kind === 'wms') {
    const base = url.split('?')[0]!
    const q = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '')
    const keep = [...q.entries()].filter(([k]) => !/^(service|request|version|layers|styles|format|transparent|width|height|bbox|srs|crs)$/i.test(k))
    const params = [
      'SERVICE=WMS',
      'REQUEST=GetMap',
      'VERSION=1.1.1',
      `LAYERS=${encodeURIComponent(web.wms_layers || q.get('layers') || q.get('LAYERS') || '')}`,
      'STYLES=',
      'FORMAT=image/png',
      'TRANSPARENT=true',
      'SRS=EPSG:3857',
      'WIDTH=256',
      'HEIGHT=256',
      ...keep.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`),
    ]
    return `${base}?${params.join('&')}&BBOX={bbox-epsg-3857}`
  }
  // ArcGIS map or image service: export images in web mercator. Extra parameters
  // in the address (layers=show:11, renderingRule, layerDefs…) are kept.
  const base = url.replace(/\?.*$/, '').replace(/\/+$/, '')
  const op = /\/ImageServer$/i.test(base) ? 'exportImage' : 'export'
  const q = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '')
  const extra = [...q.entries()]
    .filter(([k]) => !/^(bbox|bboxsr|imagesr|size|format|transparent|f)$/i.test(k))
    .map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('')
  return `${base}/${op}?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image${extra}`
}

/** Guess the kind of a pasted web address. */
export function guessWebKind(url: string): GisWebSource['kind'] {
  if (/\{z\}|\{x\}|\{y\}/i.test(url)) return 'xyz'
  if (/service=wms|\/wms\b/i.test(url)) return 'wms'
  if (/arcgis|\/(MapServer|ImageServer|FeatureServer)/i.test(url)) return 'arcgis'
  return 'xyz'
}

export function layerNameFromUrl(url: string) {
  const m = /services\/(.+?)\/(MapServer|FeatureServer|ImageServer)/i.exec(url)
  if (m) return m[1]!.split('/').pop()!.replace(/_/g, ' ')
  try {
    return new URL(url.replace(/\{.*?\}/g, '0')).hostname.replace(/^www\./, '')
  } catch {
    return 'Web layer'
  }
}

/**
 * Features of an ArcGIS feature layer, in lon/lat, optionally within a
 * lon/lat box. Pages through the service up to `max` features.
 *
 * Coordinates come rounded to 6 decimals (about 10 cm). Some services (FEMA's
 * flood zones) fail with a server error when a page of detailed polygons is
 * too big: then pages get smaller and the shapes are simplified to about a
 * metre, which is plenty for a background layer.
 */
export async function fetchArcgisFeatures(
  url: string,
  bbox?: [number, number, number, number],
  max = 10000,
  fetchFn: typeof fetch = (...a) => fetch(...a),
): Promise<{ fc: FeatureCollection; truncated: boolean; simplified: boolean }> {
  const base = url.trim().replace(/\?.*$/, '').replace(/\/+$/, '')
  const features: Feature[] = []
  let offset = 0
  let truncated = false
  let simplified = false
  let pageSize = 2000
  for (;;) {
    const q = new URLSearchParams({
      where: '1=1',
      outFields: '*',
      outSR: '4326',
      f: 'geojson',
      geometryPrecision: '6',
      resultOffset: String(offset),
      resultRecordCount: String(pageSize),
    })
    if (simplified) q.set('maxAllowableOffset', '0.00001')
    if (bbox) {
      q.set('geometry', bbox.join(','))
      q.set('geometryType', 'esriGeometryEnvelope')
      q.set('inSR', '4326')
      q.set('spatialRel', 'esriSpatialRelIntersects')
    }
    const r = await fetchFn(`${base}/query?${q}`)
    let j: (FeatureCollection & { error?: { code?: number; message?: string }; properties?: { exceededTransferLimit?: boolean }; exceededTransferLimit?: boolean }) | null = null
    if (r.ok) {
      try {
        j = await r.json()
      } catch {
        j = null
      }
    }
    const failed = !r.ok || !j || (j.error && (j.error.code == null || j.error.code >= 500))
    if (failed && (!simplified || pageSize > 100)) {
      // Too much at once for the server: simplify, then ask for fewer at a time.
      if (!simplified) simplified = true
      else pageSize = Math.max(100, Math.floor(pageSize / 4))
      continue
    }
    if (!r.ok) throw new Error(`The service answered ${r.status}`)
    if (!j) throw new Error('The service didn’t send features (is this a feature layer address?)')
    if (j.error) throw new Error(j.error.message || 'The service returned an error')
    const page = (j.features ?? []).filter((f) => f.geometry)
    features.push(...page)
    const more = j.exceededTransferLimit || j.properties?.exceededTransferLimit
    if (!more || !page.length) break
    if (features.length >= max) {
      truncated = true
      break
    }
    offset += page.length
  }
  return { fc: { type: 'FeatureCollection', features }, truncated, simplified }
}

/**
 * Whether an ArcGIS map or image service answers at this address. A service
 * that says it doesn't exist (or isn't a map/image service) gets a message;
 * a service that can't be asked (blocked from the browser) is given the benefit
 * of the doubt, since its images may still load.
 */
export async function checkArcgisService(url: string, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<string | null> {
  const base = url.trim().replace(/\?.*$/, '').replace(/\/+$/, '')
  if (!/\/(MapServer|ImageServer)$/i.test(base)) {
    if (/\/FeatureServer$/i.test(base)) return 'Add a layer of the feature service: end the address with /FeatureServer/0 (or another layer number)'
    return 'An ArcGIS address should end in /MapServer, /ImageServer or a feature layer such as /FeatureServer/0'
  }
  let j: { error?: { code?: number; message?: string; details?: string[] } } | null
  try {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 8000)
    const r = await fetchFn(`${base}?f=json`, { signal: ctl.signal }).finally(() => clearTimeout(timer))
    if (r.status === 404) return 'No service at this address (the server answered 404)'
    if (!r.ok) return null
    j = await r.json()
  } catch {
    return null
  }
  if (j?.error) {
    const why = [j.error.message, ...(j.error.details ?? [])].filter(Boolean).join(' ')
    return /not found|does not exist/i.test(why) ? 'No service at this address: check the folder and service name' : `The service answered: ${why || 'an error'}`
  }
  return null
}

/** Layer names a WMS server offers, from its GetCapabilities document (named layers only). */
export function wmsLayersFromCapabilities(xml: string): { name: string; title: string }[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const out: { name: string; title: string }[] = []
  for (const layer of Array.from(doc.getElementsByTagName('*')).filter((e) => e.localName === 'Layer')) {
    const own = (tag: string) => Array.from(layer.children).find((c) => c.localName === tag)?.textContent?.trim() ?? ''
    const name = own('Name')
    if (name) out.push({ name, title: own('Title') || name })
  }
  return out
}

/** Ask a WMS server which layers it has. Null when it can't be asked from the browser. */
export async function fetchWmsLayers(url: string, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<{ name: string; title: string }[] | null> {
  const base = url.trim().split('?')[0]!
  const q = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '')
  const keep = [...q.entries()].filter(([k]) => !/^(service|request|version|layers|styles|format|transparent|width|height|bbox|srs|crs)$/i.test(k))
  const params = new URLSearchParams([...keep, ['SERVICE', 'WMS'], ['REQUEST', 'GetCapabilities']])
  try {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 10000)
    const r = await fetchFn(`${base}?${params}`, { signal: ctl.signal }).finally(() => clearTimeout(timer))
    if (!r.ok) return null
    const layers = wmsLayersFromCapabilities(await r.text())
    return layers.length ? layers : null
  } catch {
    return null
  }
}

// --------------------------------------------------------------------- files

const CRS_RE = /EPSG:{1,2}(\d+)|EPSG\/0\/(\d+)|CRS84/i

function mapCoords(g: Geometry, f: (p: Position) => Position): Geometry {
  switch (g.type) {
    case 'Point':
      return { ...g, coordinates: f(g.coordinates) }
    case 'MultiPoint':
    case 'LineString':
      return { ...g, coordinates: g.coordinates.map(f) }
    case 'MultiLineString':
    case 'Polygon':
      return { ...g, coordinates: g.coordinates.map((r) => r.map(f)) }
    case 'MultiPolygon':
      return { ...g, coordinates: g.coordinates.map((p) => p.map((r) => r.map(f))) }
    case 'GeometryCollection':
      return { ...g, geometries: g.geometries.map((x) => mapCoords(x, f)) }
  }
}

function firstCoord(g: Geometry | null): Position | null {
  if (!g) return null
  if (g.type === 'GeometryCollection') return firstCoord(g.geometries[0] ?? null)
  let c: unknown = g.coordinates
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0]
  return Array.isArray(c) && typeof c[0] === 'number' ? (c as Position) : null
}

type CrsRow = [number, string, string, string]
let catalog: Promise<CrsRow[]> | null = null

/** proj4 definition of an EPSG code, from the app's coordinate system list. */
export async function proj4For(code: string): Promise<string | null> {
  const n = Number(code.replace(/^EPSG:/i, ''))
  if (!Number.isInteger(n)) return null
  catalog ??= fetch(`${import.meta.env.BASE_URL}crs-epsg.json`).then((r) => (r.ok ? (r.json() as Promise<CrsRow[]>) : []))
  return (await catalog).find((r) => r[0] === n)?.[3] ?? null
}

/**
 * GeoJSON to lon/lat: a named CRS (old-style "crs" member) is reprojected;
 * coordinates that can't be lon/lat are taken to be in `fallbackCrs`.
 */
export async function toLonLat(
  fc: FeatureCollection,
  fallbackCrs?: string | null,
  resolve: (code: string) => Promise<string | null> = proj4For,
): Promise<{ fc: FeatureCollection; note?: string }> {
  const named = (fc as { crs?: { properties?: { name?: string } } }).crs?.properties?.name ?? ''
  const m = CRS_RE.exec(named)
  let crs: string | null = m && !/CRS84/i.test(m[0]) && (m[1] ?? m[2]) !== '4326' ? `EPSG:${m[1] ?? m[2]}` : null
  let note: string | undefined
  if (!crs) {
    const c = fc.features.map((f) => firstCoord(f.geometry)).find(Boolean)
    if (c && (Math.abs(c[0]!) > 180 || Math.abs(c[1]!) > 90)) {
      if (!fallbackCrs) throw new Error('These coordinates aren’t longitude/latitude and the file names no coordinate system')
      crs = fallbackCrs
      note = `No coordinate system in the file; read as the model's (${fallbackCrs}).`
    }
  }
  if (!crs) return { fc }
  let known = false
  try {
    known = Boolean(proj4.defs(crs))
  } catch {
    known = false
  }
  if (!known) {
    const def = await resolve(crs)
    if (!def) throw new Error(`Unknown coordinate system ${crs}`)
    ensureCrs(crs, def)
  }
  const f = (p: Position): Position => {
    const [lon, lat] = projectToWgs84(p[0]!, p[1]!, crs!)
    return [lon, lat]
  }
  return {
    fc: { type: 'FeatureCollection', features: fc.features.filter((x) => x.geometry).map((x) => ({ ...x, geometry: mapCoords(x.geometry, f) })) },
    note,
  }
}

/** Parse an XML file (KML, GPX), saying so plainly when it isn't one. */
function parseXml(text: string, what: 'KML' | 'GPX'): Document {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const root = doc.documentElement?.localName?.toLowerCase()
  if (!text.trim() || doc.getElementsByTagName('parsererror').length || root !== what.toLowerCase()) {
    throw new Error(`This isn’t a ${what} file${root && root !== 'parsererror' && root !== what.toLowerCase() ? ` (it’s ${root === 'html' ? 'a web page' : `<${root}>`})` : ''}`)
  }
  return doc
}

async function kmlToGeoJson(text: string): Promise<FeatureCollection> {
  const { kml } = await import('@tmcw/togeojson')
  return kml(parseXml(text, 'KML')) as FeatureCollection
}

function parseGeoJson(text: string): FeatureCollection {
  let j: { type?: unknown; features?: unknown }
  try {
    j = JSON.parse(text.replace(/^\uFEFF/, '')) as { type?: unknown; features?: unknown }
  } catch (e) {
    const cut = /unexpected end|unterminated/i.test((e as Error).message)
    throw new Error(cut ? 'This GeoJSON file is cut off (it ends part-way through): download or export it again' : 'This isn’t a GeoJSON file (it isn’t valid JSON)')
  }
  if (!j || typeof j !== 'object') throw new Error('This isn’t a GeoJSON file')
  if (j.type === 'FeatureCollection') return { ...(j as FeatureCollection), features: Array.isArray(j.features) ? (j.features as Feature[]) : [] }
  if (j.type === 'Feature') return { type: 'FeatureCollection', features: [j as Feature] }
  if (typeof j.type === 'string' && 'coordinates' in j) return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: j as unknown as Geometry }] }
  throw new Error('This JSON file isn’t GeoJSON (no features in it)')
}

/** Read a vector file in the browser. Returns one or more named layers in lon/lat. */
export async function readVectorFile(file: File, fallbackCrs?: string | null): Promise<{ name: string; fc: FeatureCollection; note?: string }[]> {
  const stem = file.name.replace(/\.[^.]+$/, '')
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  if (ext === 'geojson' || ext === 'json') {
    return [{ name: stem, ...(await toLonLat(parseGeoJson(await file.text()), fallbackCrs)) }]
  }
  if (ext === 'kml') return [{ name: stem, fc: await kmlToGeoJson(await file.text()) }]
  if (ext === 'gpx') {
    const { gpx } = await import('@tmcw/togeojson')
    return [{ name: stem, fc: gpx(parseXml(await file.text(), 'GPX')) as FeatureCollection }]
  }
  if (ext === 'dxf') {
    // CAD drawings carry no coordinate system: they are read as the project's.
    const { parseDxf } = await import('./dxf')
    const { fc, skipped } = parseDxf(await file.text())
    if (!fc.features.length) throw new Error('No lines, polylines, points or text found in the drawing')
    const left = Object.entries(skipped).map(([t, n]) => `${n} ${t.toLowerCase()}`)
    const r = await toLonLat(fc, fallbackCrs)
    const note = [r.note, left.length ? `Skipped ${left.join(', ')} (blocks and hatches aren't read).` : ''].filter(Boolean).join(' ')
    return [{ name: stem, fc: r.fc, ...(note ? { note } : {}) }]
  }
  if (ext === 'kmz' || ext === 'zip') {
    const buf = await file.arrayBuffer()
    const { unzip } = await import('./unzip')
    const files = await unzip(buf).catch((e: Error) => {
      throw new Error(`This isn’t a readable zip file (${e.message.toLowerCase()})`)
    })
    const entries = Object.fromEntries(files.map((f) => [f.name, f.data]))
    const strFromU8 = (u: Uint8Array) => new TextDecoder().decode(u)
    const names = Object.keys(entries).filter((n) => !n.startsWith('__MACOSX') && !/(^|\/)\./.test(n))
    const kmlName = names.find((n) => n.toLowerCase().endsWith('.kml'))
    if (kmlName) return [{ name: stem, fc: await kmlToGeoJson(strFromU8(entries[kmlName]!)) }]
    const gj = names.find((n) => /\.(geo)?json$/i.test(n))
    if (gj && !names.some((n) => n.toLowerCase().endsWith('.shp'))) {
      return [{ name: stem, ...(await toLonLat(parseGeoJson(strFromU8(entries[gj]!)), fallbackCrs)) }]
    }
    if (names.some((n) => n.toLowerCase().endsWith('.shp'))) {
      const shp = (await import('shpjs')).default
      const out = await shp(buf)
      const list = Array.isArray(out) ? out : [out]
      const hasPrj = names.some((n) => n.toLowerCase().endsWith('.prj'))
      return Promise.all(
        list.map(async (fc, i) => {
          const name = (fc as { fileName?: string }).fileName?.split('/').pop() || (list.length > 1 ? `${stem} ${i + 1}` : stem)
          // Without a .prj shpjs leaves coordinates as they are.
          return hasPrj ? { name, fc } : { name, ...(await toLonLat(fc, fallbackCrs)) }
        }),
      )
    }
    throw new Error('The archive has no shapefile, GeoJSON or KML in it')
  }
  if (ext === 'shp') throw new Error('Zip the shapefile with its .dbf, .shx and .prj and add the .zip')
  if (ext === 'gpkg') throw new Error('GeoPackages open in the desktop app; in the browser, use GeoJSON, a zipped shapefile, KML, GPX or DXF')
  if (ext === 'dwg') throw new Error('DWG drawings can’t be read directly: save the drawing as DXF in your CAD program and add that')
  throw new Error(`Can’t read .${ext} files here`)
}

/** Field names in first-seen order. */
export function fieldNames(fc: FeatureCollection, limit = 200) {
  const seen = new Set<string>()
  for (const f of fc.features.slice(0, limit)) for (const k of Object.keys(f.properties ?? {})) seen.add(k)
  return [...seen]
}

/** Lon/lat bounds of a collection. */
export function lonLatBounds(fc: FeatureCollection) {
  let w = Infinity
  let s = Infinity
  let e = -Infinity
  let n = -Infinity
  const visit = (p: Position) => {
    w = Math.min(w, p[0]!)
    e = Math.max(e, p[0]!)
    s = Math.min(s, p[1]!)
    n = Math.max(n, p[1]!)
    return p
  }
  for (const f of fc.features) if (f.geometry) mapCoords(f.geometry, visit)
  return Number.isFinite(w) ? { west: w, south: s, east: e, north: n } : null
}

export function geometryTypes(fc: FeatureCollection) {
  return [...new Set(fc.features.map((f) => f.geometry?.type).filter(Boolean) as string[])].sort()
}
