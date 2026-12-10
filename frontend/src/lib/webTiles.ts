/**
 * How MapLibre should fetch a web background layer, fast.
 *
 * Many ArcGIS services (county aerial photos, the USGS hillshade) keep a
 * ready-made tile cache. Asking such a service to draw every tile on demand
 * (export / exportImage) is several times slower and sends PNGs several times
 * larger than its cached JPEG tiles. So the service's description is read once
 * (…?f=json) and the layer is drawn from:
 *
 *  - the cache (…/tile/{z}/{y}/{x}) when there is a web-mercator one and the
 *    address asks for nothing the cache can't give (a sublayer, a rendering rule);
 *  - otherwise images drawn on demand, 512 px at a time (a quarter of the
 *    requests), as JPEG where the picture is opaque (photos) for an image service.
 *
 * Either way the layer only asks for tiles inside the service's extent, and
 * stops at the cache's deepest level (MapLibre enlarges those past it) instead
 * of asking for tiles that don't exist.
 */

import type { GisWebSource } from '../api/client'
import { tileTemplate } from './gisSources'

export type WebTileSource = {
  tiles: string
  tileSize: number
  minzoom?: number
  maxzoom?: number
  /** Lon/lat box the service covers; no tiles are asked for outside it. */
  bounds?: [number, number, number, number]
}

/** Parts of an ArcGIS service description this reads. */
export type ArcgisServiceInfo = {
  singleFusedMapCache?: boolean
  tileInfo?: { rows?: number; cols?: number; spatialReference?: { wkid?: number; latestWkid?: number }; lods?: { level: number; resolution: number; scale: number }[] }
  fullExtent?: Extent
  extent?: Extent
  maxScale?: number
}
type Extent = { xmin: number; ymin: number; xmax: number; ymax: number; spatialReference?: { wkid?: number; latestWkid?: number } }

const MERCATOR = new Set([3857, 102100, 102113, 900913])
const LONLAT = new Set([4326, 4269, 4258, 4283, 4617])
/** Metres per pixel of a 256 px web-mercator tile at zoom 0. */
const Z0_RES = 156543.03392804097

const wkid = (sr?: { wkid?: number; latestWkid?: number }) => sr?.latestWkid ?? sr?.wkid

/** Address parameters an ArcGIS tile cache can't honour (it holds one fixed picture). */
const DYNAMIC_PARAMS = /^(layers|layerdefs|dynamiclayers|renderingrule|mosaicrule|time|gdbversion|bandids|interpolation|compressionquality|dpi)$/i

/** The ArcGIS service a web layer points at, if any: its base address and extra parameters. */
export function arcgisService(web: GisWebSource): { base: string; params: URLSearchParams; cachedTiles: boolean } | null {
  const url = web.url.trim()
  if (web.kind === 'arcgis') {
    const base = url.replace(/\?.*$/, '').replace(/\/+$/, '')
    if (!/\/(MapServer|ImageServer)$/i.test(base)) return null
    return { base, params: new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : ''), cachedTiles: false }
  }
  if (web.kind === 'xyz') {
    // An ArcGIS tile cache given as a template: …/MapServer/tile/{z}/{y}/{x}
    const m = /^(.*\/(?:MapServer|ImageServer))\/tile\/\{z\}\/\{y\}\/\{x\}/i.exec(url)
    if (m) return { base: m[1]!, params: new URLSearchParams(), cachedTiles: true }
  }
  return null
}

function toLonLat(x: number, y: number): [number, number] {
  const lng = (x / 20037508.342789244) * 180
  const lat = (Math.atan(Math.exp((y / 20037508.342789244) * Math.PI)) * 360) / Math.PI - 90
  return [lng, lat]
}

/** The lon/lat box a service covers, or undefined when it can't be read. */
export function serviceBounds(info: ArcgisServiceInfo): [number, number, number, number] | undefined {
  const e = info.fullExtent ?? info.extent
  if (!e || ![e.xmin, e.ymin, e.xmax, e.ymax].every(Number.isFinite)) return undefined
  const sr = wkid(e.spatialReference)
  let box: [number, number, number, number] | undefined
  if (sr != null && MERCATOR.has(sr)) {
    const [w, s] = toLonLat(e.xmin, e.ymin)
    const [east, n] = toLonLat(e.xmax, e.ymax)
    box = [w, s, east, n]
  } else if (sr != null && LONLAT.has(sr)) {
    box = [e.xmin, e.ymin, e.xmax, e.ymax]
  }
  if (!box) return undefined
  // A world-wide extent (or one past it) limits nothing.
  const [w, s, east, n] = [Math.max(-180, box[0]), Math.max(-85.0511, box[1]), Math.min(180, box[2]), Math.min(85.0511, box[3])]
  if (!(east > w && n > s)) return undefined
  if (east - w >= 350 && n - s >= 150) return undefined
  return [w, s, east, n]
}

/** Deepest web-mercator zoom of a service's tile cache, or undefined when it has no standard one. */
export function cacheMaxZoom(info: ArcgisServiceInfo): number | undefined {
  const ti = info.tileInfo
  const sr = wkid(ti?.spatialReference)
  if (!info.singleFusedMapCache || !ti?.lods?.length || sr == null || !MERCATOR.has(sr)) return undefined
  if ((ti.rows ?? 256) !== 256 || (ti.cols ?? 256) !== 256) return undefined
  // Every level must be the standard web-mercator level of the same number.
  for (const l of ti.lods) {
    const want = Z0_RES / 2 ** l.level
    if (Math.abs(l.resolution - want) / want > 0.001) return undefined
  }
  // A service's maxScale can stop short of its listed levels: those tiles were never made.
  const maxScale = info.maxScale && info.maxScale > 0 ? info.maxScale : 0
  const usable = ti.lods.filter((l) => l.scale >= maxScale * 0.999)
  return Math.max(...(usable.length ? usable : ti.lods).map((l) => l.level))
}

/** Images drawn on demand, 512 px at a time; JPEG where opaque for an image service (photos). */
function exportTemplate(base: string, params: URLSearchParams): string {
  const image = /\/ImageServer$/i.test(base)
  const extra = [...params.entries()]
    .filter(([k]) => !/^(bbox|bboxsr|imagesr|size|format|transparent|f)$/i.test(k))
    .map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('')
  return `${base}/${image ? 'exportImage' : 'export'}?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=${image ? 'jpgpng' : 'png32'}&transparent=true&f=image${extra}`
}

/** How to fetch a layer once its service's description is known (null: no description). */
export function webTileSource(web: GisWebSource, info: ArcgisServiceInfo | null): WebTileSource {
  const plain: WebTileSource = { tiles: tileTemplate(web), tileSize: 256 }
  const svc = arcgisService(web)
  if (!svc || !info) return plain
  const bounds = serviceBounds(info)
  const maxzoom = cacheMaxZoom(info)
  const withBounds = (s: WebTileSource): WebTileSource => (bounds ? { ...s, bounds } : s)
  if (svc.cachedTiles) return withBounds(maxzoom != null ? { ...plain, maxzoom } : plain)
  const dynamic = [...svc.params.keys()].some((k) => DYNAMIC_PARAMS.test(k))
  if (maxzoom != null && !dynamic) return withBounds({ tiles: `${svc.base}/tile/{z}/{y}/{x}`, tileSize: 256, maxzoom })
  return withBounds({ tiles: exportTemplate(svc.base, svc.params), tileSize: 512 })
}

// ------------------------------------------------------------- the lookups

const known = new Map<string, ArcgisServiceInfo | null>()
const pending = new Map<string, Promise<ArcgisServiceInfo | null>>()

async function fetchInfo(base: string): Promise<ArcgisServiceInfo | null> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 6000)
  try {
    const r = await fetch(`${base}?f=json`, { signal: ctl.signal })
    if (!r.ok) return null
    const j = (await r.json()) as ArcgisServiceInfo & { error?: unknown }
    return j && !j.error ? j : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The layer's tile source if its service has been read (or needs no reading),
 * else undefined: then the service is read and `onReady` runs when it has been.
 */
export function cachedWebTileSource(web: GisWebSource, onReady: () => void): WebTileSource | undefined {
  const svc = arcgisService(web)
  if (!svc) return webTileSource(web, null)
  if (known.has(svc.base)) return webTileSource(web, known.get(svc.base)!)
  let p = pending.get(svc.base)
  if (!p) {
    p = fetchInfo(svc.base).then((info) => {
      known.set(svc.base, info)
      pending.delete(svc.base)
      return info
    })
    pending.set(svc.base, p)
  }
  void p.then(onReady)
  return undefined
}
