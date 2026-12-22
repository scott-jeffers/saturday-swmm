/**
 * US site data in Saturday-SWMM Online: the desktop app's Site data panel
 * (backend/app/services/site_data_service.py), done in the browser.
 *
 * * Elevation: USGS 3DEP ImageServer exportImage, a GeoTIFF in the model's CRS.
 * * Impervious cover: NLCD 2021 fractional impervious (MRLC WCS, EPSG:5070).
 * * Soils: SSURGO map units from USDA Soil Data Access (SQL over HTTPS).
 *
 * All three services send `Access-Control-Allow-Origin: *`, so the page fetches
 * them directly. Files are kept through {@link siteStore} under the same names
 * the desktop app uses, so a project download opens in the desktop app with them.
 * Changes to the model go through the in-browser Python editor (one edit each, so
 * Ctrl+Z undoes them).
 */
import proj4 from 'proj4'
import { area as turfArea, featureCollection, intersect as turfIntersect, polygon as turfPolygon } from '@turf/turf'
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson'
import type { GisLayer, SiteImpervious, SiteLandCover, SiteSoils } from '../api/client'
import { proj4For } from '../lib/gisSources'
import { callBackend, pushFiles } from './py/backend'
import { displayTriangles, ensureMesh, meshBytes, meshPlace, meshTextAt, parseMesh, writeMannings, type MeshText } from './meshFile'
import { addGisDemLayer, addGisVectorLayer, getProject, removeGisLayer } from './store'
import { siteStore } from './siteStore'
import { say, type SiteTask } from './siteProgress'

export const DEM_URL = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage'
export const NLCD_WCS = 'https://www.mrlc.gov/geoserver/ows'
export const NLCD_COVERAGE = 'mrlc_download__NLCD_2021_Impervious_L48'
const SDA_URL = 'https://sdmdataaccess.sc.egov.usda.gov/Tabular/post.rest'
const NLCD_FILE = 'site-data/nlcd_2021_impervious.tif'
export const NLCD_LAND_COVER = 'mrlc_download__NLCD_2021_Land_Cover_L48'
const LAND_COVER_FILE = 'site-data/nlcd_2021_land_cover.tif'
/** The desktop's undo file for roughness: every cell's n before the last apply. */
const ROUGHNESS_UNDO = 'site-data/roughness_before.json'
const SOILS_FILE = 'site-data/ssurgo_soils.geojson'
const SOILS_LAYER = 'SSURGO soils (hydrologic group)'
export const ALBERS = 'EPSG:5070'
proj4.defs(ALBERS, '+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs +type=crs')

/** Largest DEM a browser tab holds comfortably: 12 million cells (48 MB of 32-bit floats). */
export const DEM_MAX_CELLS = 12_000_000
/** 3DEP's own limit on one image. */
export const DEM_MAX_SIDE = 8000
/** Largest DEM file taken from the computer (it is kept in the browser with the model). */
export const DEM_UPLOAD_MAX_BYTES = 200 * 1024 * 1024
const PREVIEW_EDGE = 2048
export const DEM_RESOLUTIONS = [1, 2, 3, 5, 10, 30]

class SiteError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** fetch, reporting bytes received as the body arrives. */
export async function fetchBytes(task: SiteTask, label: string, url: string, init?: RequestInit): Promise<Uint8Array> {
  say(task, { label, done: 0, total: null })
  let r: Response | null = null
  // The federal services drop the odd request at their gateway (502/504): try twice more before giving up.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((res) => setTimeout(res, 2000 * attempt))
    try {
      r = await fetch(url, init)
    } catch {
      r = null
      continue
    }
    if (![502, 503, 504].includes(r.status)) break
  }
  if (!r) throw new SiteError(503, `Couldn’t reach ${new URL(url).host}. Check your connection, or the service may be down.`)
  if (!r.ok) throw new SiteError(502, `${new URL(url).host} answered with HTTP ${r.status}. It may be busy; try again in a minute.`)
  const total = Number(r.headers.get('Content-Length')) || null
  if (!r.body) return new Uint8Array(await r.arrayBuffer())
  const reader = r.body.getReader()
  const parts: Uint8Array[] = []
  let done = 0
  for (;;) {
    const { done: end, value } = await reader.read()
    if (end) break
    parts.push(value)
    done += value.byteLength
    say(task, { label, done, total })
  }
  const out = new Uint8Array(done)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.byteLength
  }
  return out
}

export const isTiff = (b: Uint8Array) => b.length > 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 42))
const snippet = (b: Uint8Array) => new TextDecoder().decode(b.slice(0, 300)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

// ------------------------------------------------------------ the model
type Ctx = { crs: string; mPerUnit: number; us: boolean }

async function context(): Promise<Ctx> {
  const p = getProject()
  if (!p) throw new SiteError(404, 'No project is open')
  if (!p.crs) throw new SiteError(400, 'Set the model’s coordinate system first (the map’s coordinate system button).')
  const def = p.proj4 || (await proj4For(p.crs))
  if (!def) throw new SiteError(400, `Unknown coordinate system ${p.crs}`)
  proj4.defs(p.crs, def)
  if (/\+proj=longlat/.test(def)) throw new SiteError(400, 'Set a projected coordinate system for the model first (map → coordinate system).')
  const toM = /\+to_meter=([\d.eE+-]+)/.exec(def)?.[1]
  const units = /\+units=([\w-]+)/.exec(def)?.[1]
  const mPerUnit = toM ? Number(toM) : units === 'us-ft' ? 1200 / 3937 : units === 'ft' ? 0.3048 : 1
  const us = ['CFS', 'GPM', 'MGD'].includes(String(p.model.options().FLOW_UNITS ?? 'CFS').toUpperCase())
  return { crs: p.crs, mPerUnit, us }
}

/** The model's area plus a margin, in its CRS: x0, y0, x1, y1. */
function extent(buffer = 0.15): [number, number, number, number] {
  const m = getProject()!.model
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const add = ([x, y]: [number, number]) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  m.coordinates.forEach(add)
  m.polygons.forEach((ring) => ring.forEach(add))
  m.vertices.forEach((pts) => pts.forEach(add))
  if (!Number.isFinite(x0)) throw new SiteError(400, 'The model has no coordinates to define an area.')
  const pad = Math.max(x1 - x0, y1 - y0) * buffer + 1
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad]
}

/** Subcatchment outlines (at least three points), by id. */
function subcatchments(): Map<string, [number, number][]> {
  const m = getProject()!.model
  const out = new Map<string, [number, number][]>()
  for (const [id, ring] of m.polygons) if (m.subcatchments.has(id) && ring.length >= 3) out.set(id, ring as [number, number][])
  return out
}

const closed = (ring: Position[]) => {
  const a = ring[0]!, b = ring[ring.length - 1]!
  return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a]
}

// ------------------------------------------------------------ elevation
export type DemSize = { resolution_m: number; width: number; height: number; mb: number; ok: boolean }

/** How big the DEM would be at each cell size, and which sizes the browser can take. */
export async function demSizes(): Promise<{ sizes: DemSize[]; area_km2: number }> {
  const c = await context()
  const [x0, y0, x1, y1] = extent()
  const sizes = DEM_RESOLUTIONS.map((r) => {
    const res = r / c.mPerUnit
    const width = Math.ceil((x1 - x0) / res)
    const height = Math.ceil((y1 - y0) / res)
    return { resolution_m: r, width, height, mb: Math.round(((width * height * 4) / 1048576) * 10) / 10, ok: width * height <= DEM_MAX_CELLS && Math.max(width, height) <= DEM_MAX_SIDE }
  })
  const area_km2 = ((x1 - x0) * c.mPerUnit * (y1 - y0) * c.mPerUnit) / 1e6
  return { sizes, area_km2: Math.round(area_km2 * 100) / 100 }
}

export async function downloadDem(resolution_m: number) {
  const c = await context()
  const { sizes } = await demSizes()
  const s = sizes.find((x) => x.resolution_m === resolution_m) ?? (() => {
    const [x0, y0, x1, y1] = extent()
    const res = resolution_m / c.mPerUnit
    const width = Math.ceil((x1 - x0) / res), height = Math.ceil((y1 - y0) / res)
    return { resolution_m, width, height, mb: (width * height * 4) / 1048576, ok: width * height <= DEM_MAX_CELLS && Math.max(width, height) <= DEM_MAX_SIDE }
  })()
  if (!s.ok) {
    const fit = sizes.find((x) => x.ok)
    throw new SiteError(413, `At ${resolution_m} m the DEM for this model would be ${s.width.toLocaleString()} × ${s.height.toLocaleString()} cells, too big for the browser.${fit ? ` Try ${fit.resolution_m} m.` : ''}`)
  }
  const [x0, y0, x1, y1] = extent()
  const epsg = c.crs.split(':').pop()!
  const q = new URLSearchParams({
    bbox: `${x0},${y0},${x1},${y1}`,
    bboxSR: epsg,
    imageSR: epsg,
    size: `${s.width},${s.height}`,
    format: 'tiff',
    pixelType: 'F32',
    noData: '-9999',
    interpolation: 'RSP_BilinearInterpolation',
    f: 'image',
  })
  try {
    const raw = await fetchBytes('dem', `Downloading USGS 3DEP elevation (${s.width.toLocaleString()} × ${s.height.toLocaleString()} cells)`, `${DEM_URL}?${q}`)
    if (!isTiff(raw)) throw new SiteError(502, `USGS 3DEP did not return a GeoTIFF: ${snippet(raw)}`)
    // 3DEP is in metres; US models get feet, so inverts and the DEM agree (as on the desktop).
    let unit = 'm'
    if (c.us) unit = scaleFloatTiff(raw, 1 / 0.3048, -9999) ? 'ft' : 'm'
    say('dem', { label: 'Shading the DEM', done: 0, total: null })
    const layer = await addDem(`USGS 3DEP ${resolution_m} m`, raw, c.crs)
    return { layer, file: `gis/${layer.source_rel}`, width: s.width, height: s.height, vertical_unit: unit, note: null }
  } finally {
    say('dem', null)
  }
}

/** A DEM GeoTIFF from the computer, kept with the model and shown as a hillshade. */
export async function addDemFile(file: File): Promise<GisLayer> {
  if (file.size > DEM_UPLOAD_MAX_BYTES)
    throw new SiteError(413, `${file.name} is ${Math.round(file.size / 1048576)} MB; the browser takes DEMs up to ${DEM_UPLOAD_MAX_BYTES / 1048576} MB. Crop it to the model’s area or use a coarser cell size.`)
  say('upload', { label: `Reading ${file.name}`, done: 0, total: null })
  try {
    const raw = new Uint8Array(await file.arrayBuffer())
    if (!isTiff(raw)) throw new SiteError(400, `${file.name} isn’t a GeoTIFF.`)
    const { fromArrayBuffer } = await import('geotiff')
    const img = await (await fromArrayBuffer(raw.slice().buffer)).getImage()
    const keys = (img.getGeoKeys?.() ?? {}) as Record<string, number>
    const code = keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey
    let crs: string | null = code && code !== 32767 ? `EPSG:${code}` : null
    let warning: string | null = null
    if (crs && crs !== 'EPSG:4326') {
      const def = await proj4For(crs)
      if (def) proj4.defs(crs, def)
      else crs = null
    }
    if (!crs) {
      const p = getProject()
      if (!p?.crs) throw new SiteError(400, `${file.name} names no coordinate system Saturday-SWMM knows, and the model has none set. Set the model’s coordinate system first.`)
      await context()
      crs = p.crs
      warning = `No coordinate system in the file; read as the model’s (${crs}).`
    }
    return await addDem(file.name.replace(/\.(tiff?|geotiff)$/i, '') || 'DEM', raw, crs, warning)
  } finally {
    say('upload', null)
  }
}

/**
 * Multiply the samples of an uncompressed 32-bit float TIFF in place (what 3DEP sends),
 * leaving no-data cells alone. Returns false, changing nothing, for any other layout.
 */
export function scaleFloatTiff(b: Uint8Array, factor: number, nodata: number): boolean {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const le = b[0] === 0x49
  const u16 = (o: number) => dv.getUint16(o, le)
  const u32 = (o: number) => dv.getUint32(o, le)
  const ifd = u32(4)
  const n = u16(ifd)
  const tags = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12
    const tag = u16(e), type = u16(e + 2), count = u32(e + 4)
    const size = type === 3 ? 2 : type === 4 ? 4 : 0
    if (!size) continue
    const at = count * size <= 4 ? e + 8 : u32(e + 8)
    const vals: number[] = []
    for (let k = 0; k < count; k++) vals.push(size === 2 ? u16(at + k * 2) : u32(at + k * 4))
    tags.set(tag, vals)
  }
  const one = (t: number, d: number) => tags.get(t)?.[0] ?? d
  if (one(259, 1) !== 1 || one(258, 0) !== 32 || one(339, 1) !== 3 || one(277, 1) !== 1) return false
  const offs = tags.get(273) ?? tags.get(324)
  const lens = tags.get(279) ?? tags.get(325)
  if (!offs || !lens || offs.length !== lens.length) return false
  for (let s = 0; s < offs.length; s++) {
    for (let o = offs[s]!; o + 4 <= offs[s]! + lens[s]!; o += 4) {
      const v = dv.getFloat32(o, le)
      if (v !== nodata && Number.isFinite(v) && v > -1e30) dv.setFloat32(o, v * factor, le)
    }
  }
  return true
}

const wgs = (crs: string) => (x: number, y: number) => proj4(crs, 'WGS84', [x, y]) as [number, number]

/** Store a DEM, draw its hillshade and add it to the background layers. */
async function addDem(name: string, raw: Uint8Array, crs: string, warning: string | null = null): Promise<GisLayer & { source_rel: string }> {
  const { fromArrayBuffer } = await import('geotiff')
  const img = await (await fromArrayBuffer(raw.slice().buffer)).getImage()
  const W = img.getWidth(), H = img.getHeight()
  const [bx0, by0, bx1, by1] = img.getBoundingBox()
  const nd = img.getGDALNoData()
  const scale = Math.max(1, Math.max(W, H) / PREVIEW_EDGE)
  const ow = Math.max(1, Math.round(W / scale)), oh = Math.max(1, Math.round(H / scale))
  const z = (await img.readRasters({ samples: [0], width: ow, height: oh, resampleMethod: 'nearest', interleave: true })) as unknown as ArrayLike<number>
  const toLL = wgs(crs)
  // Bounds in lon/lat: corners and edge points, as the desktop app does with rasterio.
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (let i = 0; i <= 8; i++) {
    const t = i / 8
    for (const [x, y] of [[bx0 + (bx1 - bx0) * t, by0], [bx0 + (bx1 - bx0) * t, by1], [bx0, by0 + (by1 - by0) * t], [bx1, by0 + (by1 - by0) * t]] as [number, number][]) {
      const [lo, la] = toLL(x, y)
      w = Math.min(w, lo); e = Math.max(e, lo); s = Math.min(s, la); n = Math.max(n, la)
    }
  }
  if (![w, s, e, n].every(Number.isFinite)) throw new SiteError(400, 'Couldn’t place the DEM on the map (its coordinates don’t convert to longitude/latitude).')
  let cx = (bx1 - bx0) / ow, cy = (by1 - by0) / oh
  if (/^EPSG:4326$/.test(crs)) {
    // Degrees to metres, so the shading isn't flat.
    const lat = ((s + n) / 2) * (Math.PI / 180)
    cx *= 111320 * Math.cos(lat)
    cy *= 110540
  }
  const png = await hillshadePng(z, ow, oh, cx, cy, nd)
  const fullCell = ((bx1 - bx0) / W + (by1 - by0) / H) / 2
  return addGisDemLayer(name, { tif: raw, png, bounds: { west: w, south: s, east: e, north: n }, crs, cellSize: fullCell, warning })
}

/** The desktop's hillshade (azimuth 315°, altitude 45°) as a PNG; no-data is see-through. */
async function hillshadePng(z: ArrayLike<number>, w: number, h: number, cx: number, cy: number, nodata: number | null): Promise<Uint8Array> {
  const bad = (v: number) => !Number.isFinite(v) || (nodata !== null && v === nodata) || v <= -9998 || v > 1e30
  const at = (r: number, c: number) => {
    const v = z[r * w + c]!
    return bad(v) ? NaN : v
  }
  const rgba = new Uint8ClampedArray(w * h * 4)
  const az = (315 * Math.PI) / 180, alt = (45 * Math.PI) / 180
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const v = at(r, c)
      const o = (r * w + c) * 4
      if (Number.isNaN(v)) continue
      const r0 = r > 0 ? r - 1 : r, r1 = r < h - 1 ? r + 1 : r
      const c0 = c > 0 ? c - 1 : c, c1 = c < w - 1 ? c + 1 : c
      let a = at(r0, c), b = at(r1, c)
      if (Number.isNaN(a)) a = v
      if (Number.isNaN(b)) b = v
      const gy = r1 > r0 ? (b - a) / ((r1 - r0) * cy) : 0
      a = at(r, c0); b = at(r, c1)
      if (Number.isNaN(a)) a = v
      if (Number.isNaN(b)) b = v
      const gx = c1 > c0 ? (b - a) / ((c1 - c0) * cx) : 0
      const slope = Math.PI / 2 - Math.atan(Math.hypot(gx, gy))
      const aspect = Math.atan2(-gx, gy)
      const sh = Math.max(0, Math.min(1, Math.sin(alt) * Math.sin(slope) + Math.cos(alt) * Math.cos(slope) * Math.cos(az - aspect)))
      const g = Math.round(sh * 255)
      rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255
    }
  }
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
  const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0)
  const blob = 'convertToBlob' in canvas ? await canvas.convertToBlob({ type: 'image/png' }) : await new Promise<Blob>((res, rej) => (canvas as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('PNG failed'))), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}

// ------------------------------------------------------------ impervious
type Raster = { data: ArrayLike<number>; w: number; h: number; ox: number; oy: number; rx: number; ry: number }
const rasterCache = new WeakMap<Uint8Array, Promise<Raster>>()
function readRaster(bytes: Uint8Array): Promise<Raster> {
  let r = rasterCache.get(bytes)
  if (!r) {
    r = (async () => {
      const { fromArrayBuffer } = await import('geotiff')
      const img = await (await fromArrayBuffer(bytes.slice().buffer)).getImage()
      // From the bounding box, north up: MRLC's files give the y resolution with the wrong sign.
      const [x0, y0, x1, y1] = img.getBoundingBox()
      const w = img.getWidth(), h = img.getHeight()
      const data = (await img.readRasters({ samples: [0], interleave: true })) as unknown as ArrayLike<number>
      return { data, w, h, ox: x0!, oy: y1!, rx: (x1! - x0!) / w, ry: -(y1! - y0!) / h }
    })()
    rasterCache.set(bytes, r)
  }
  return r
}

function inRing(x: number, y: number, ring: [number, number][]) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Mean of 0-100 values with cell centres inside the ring (or, for a ring too small to
 *  hold one, the cells it touches), and how many cells that was. Like the desktop's nlcd_mean. */
export function rasterMean(r: Raster, ring: [number, number][]): { mean: number; cells: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const col = (x: number) => (x - r.ox) / r.rx
  const row = (y: number) => (y - r.oy) / r.ry
  const ca = Math.max(0, Math.floor(Math.min(col(x0), col(x1))) - 1), cb = Math.min(r.w, Math.ceil(Math.max(col(x0), col(x1))) + 1)
  const ra = Math.max(0, Math.floor(Math.min(row(y0), row(y1))) - 1), rb = Math.min(r.h, Math.ceil(Math.max(row(y0), row(y1))) + 1)
  if (cb <= ca || rb <= ra) return null
  for (const touched of [false, true]) {
    let sum = 0, cnt = 0
    for (let rr = ra; rr < rb; rr++) {
      for (let cc = ca; cc < cb; cc++) {
        const x = r.ox + (cc + 0.5) * r.rx, y = r.oy + (rr + 0.5) * r.ry
        let hit = inRing(x, y, ring)
        if (!hit && touched) {
          // the cell's box overlaps the ring's box and holds one of its corners or the ring holds a corner of it
          const hx = Math.abs(r.rx) / 2, hy = Math.abs(r.ry) / 2
          hit = ring.some(([px, py]) => Math.abs(px - x) <= hx && Math.abs(py - y) <= hy) ||
            [[x - hx, y - hy], [x + hx, y - hy], [x - hx, y + hy], [x + hx, y + hy]].some(([px, py]) => inRing(px!, py!, ring))
        }
        if (!hit) continue
        const v = r.data[rr * r.w + cc]!
        if (v >= 0 && v <= 100) { sum += v; cnt++ }
      }
    }
    if (cnt) return { mean: sum / cnt, cells: cnt }
  }
  return null
}

export async function downloadImpervious(): Promise<SiteImpervious> {
  const c = await context()
  const [x0, y0, x1, y1] = extent()
  const corners = ([[x0, y0], [x0, y1], [x1, y0], [x1, y1]] as [number, number][]).map(([x, y]) => proj4(c.crs, ALBERS, [x, y]) as [number, number])
  const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1])
  const q =
    `service=WCS&version=2.0.1&request=GetCoverage&coverageId=${NLCD_COVERAGE}` +
    `&subset=X(${(Math.min(...xs) - 60).toFixed(0)},${(Math.max(...xs) + 60).toFixed(0)})&subset=Y(${(Math.min(...ys) - 60).toFixed(0)},${(Math.max(...ys) + 60).toFixed(0)})&format=image/geotiff`
  try {
    const raw = await fetchBytes('imp', 'Downloading NLCD 2021 impervious cover', `${NLCD_WCS}?${q}`)
    if (!isTiff(raw)) throw new SiteError(502, 'MRLC did not return impervious data here. NLCD 2021 covers the lower 48 states only.')
    await siteStore.write(NLCD_FILE, raw)
    return { file: NLCD_FILE, ...(await imperviousSummary()) } as SiteImpervious
  } finally {
    say('imp', null)
  }
}

export async function imperviousSummary(): Promise<SiteImpervious | { available: false; source: ''; subcatchments: [] }> {
  const bytes = siteStore.read(NLCD_FILE)
  if (!bytes) return { available: false, source: '', subcatchments: [] }
  const c = await context()
  const r = await readRaster(bytes)
  const model = getProject()!.model
  const rows: SiteImpervious['subcatchments'] = []
  for (const [id, ring] of subcatchments()) {
    const m = rasterMean(r, ring.map(([x, y]) => proj4(c.crs, ALBERS, [x, y]) as [number, number]))
    if (!m) continue
    const cur = model.subcatchments.get(id)?.pct_imperv
    rows.push({ id, current: typeof cur === 'number' ? cur : cur == null ? null : Number(cur), nlcd: Math.round(m.mean * 10) / 10, cells: m.cells })
  }
  return { source: 'NLCD 2021 fractional impervious surface, 30 m (MRLC)', subcatchments: rows }
}

async function patch(section: 'SUBCATCHMENTS' | 'INFILTRATION', values: Record<string, Record<number, string>>, label: string, width = 0): Promise<{ changed: string[] }> {
  const r = await callBackend('POST', '/api/model/site-values', '', { section, values, label, width })
  if (r.status >= 400) throw new SiteError(r.status, (r.json as { detail?: string })?.detail ?? 'Couldn’t update the model')
  return r.json as { changed: string[] }
}

export async function applyImpervious(ids?: string[] | null) {
  const s = await imperviousSummary()
  const rows = s.subcatchments.filter((r) => !ids?.length || ids.includes(r.id))
  return patch('SUBCATCHMENTS', Object.fromEntries(rows.map((r) => [r.id, { 4: String(r.nlcd) }])), `Set % impervious from NLCD for ${rows.length} subcatchments`)
}

// ------------------------------------------------------------ soils
const HSG_US: Record<string, Record<string, number>> = {
  A: { suction: 1.95, ksat: 0.45, imd: 0.4, max_rate: 5.0, min_rate: 0.45, cn: 39 },
  B: { suction: 3.5, ksat: 0.25, imd: 0.33, max_rate: 4.0, min_rate: 0.25, cn: 61 },
  C: { suction: 6.57, ksat: 0.1, imd: 0.3, max_rate: 3.0, min_rate: 0.1, cn: 74 },
  D: { suction: 8.22, ksat: 0.03, imd: 0.25, max_rate: 2.0, min_rate: 0.03, cn: 80 },
}
const UMS_TO_IN_HR = 0.141732

/** 'A', 'B/D' → the undrained group (D) for dual groups, conservatively. */
export function hsgLetter(code: unknown): string | null {
  if (!code) return null
  let c = String(code).trim().toUpperCase()
  if (c.includes('/')) c = c.split('/').pop()!
  return c[0] && c[0] in HSG_US ? c[0] : null
}

/** SWMM [INFILTRATION] values for one soil, in the model's units (site_data_service.infiltration_params). */
export function infiltrationParams(hsg: string, ksatInHr: number | null, method: string, us: boolean): Record<string, number> {
  const t = HSG_US[hsg]!
  let k = ksatInHr && ksatInHr > 0 ? ksatInHr : t.ksat!
  k = Math.min(k, 10)
  const f = us ? 1 : 25.4
  const m = method.toUpperCase()
  if (m === 'GREEN_AMPT' || m === 'MODIFIED_GREEN_AMPT') return { suction: t.suction! * f, ksat: k * f, imd: t.imd! }
  if (m === 'CURVE_NUMBER') return { cn: t.cn!, ksat: k * f, dry_time: 7 }
  return { max_rate: t.max_rate! * f, min_rate: Math.min(t.min_rate!, k) * f, decay: 4, dry_time: 7, max_infil: 0 }
}

const infilMethod = () => String(getProject()!.model.options().INFILTRATION ?? 'HORTON').toUpperCase()

/** Polygons from SQL Server's STAsText: POLYGON, MULTIPOLYGON, or a GEOMETRYCOLLECTION of them. */
export function wktPolygons(wkt: string): Position[][][] {
  const out: Position[][][] = []
  const body = (s: string) => s.slice(s.indexOf('(')).trim()
  const ringsOf = (s: string): Position[][] =>
    [...s.matchAll(/\(([^()]+)\)/g)].map((m) => m[1]!.split(',').map((p) => p.trim().split(/\s+/).map(Number).slice(0, 2)))
  const up = wkt.trim().toUpperCase()
  if (up.startsWith('GEOMETRYCOLLECTION')) {
    for (const m of wkt.matchAll(/(MULTIPOLYGON|POLYGON)\s*(\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))/gi)) out.push(...wktPolygons(`${m[1]} ${m[2]}`))
    return out
  }
  if (up.startsWith('MULTIPOLYGON')) {
    const b = body(wkt).slice(1, -1)
    // split into polygons at the top level: "((...),(...)),((...))"
    let depth = 0, start = 0
    for (let i = 0; i < b.length; i++) {
      if (b[i] === '(') { if (depth === 0) start = i; depth++ }
      else if (b[i] === ')') { depth--; if (depth === 0) out.push(ringsOf(b.slice(start, i + 1))) }
    }
    return out
  }
  if (up.startsWith('POLYGON')) out.push(ringsOf(body(wkt)))
  return out
}

async function sda(sql: string): Promise<Record<string, unknown>[]> {
  const raw = await fetchBytes('soils', 'Asking USDA Soil Data Access', SDA_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: sql, format: 'JSON+COLUMNNAME' }) })
  const text = new TextDecoder().decode(raw)
  let j: { Table?: unknown[][] }
  try {
    j = JSON.parse(text || '{}')
  } catch {
    throw new SiteError(502, `Soil Data Access returned something unexpected: ${text.slice(0, 200)}`)
  }
  const t = j.Table ?? []
  if (!t.length) return []
  const cols = t[0] as string[]
  return t.slice(1).map((row) => Object.fromEntries(cols.map((c, i) => [c, row[i]])))
}

/** SSURGO map units inside a closed ring of longitude/latitude points, with their hydrologic group and surface Ksat. */
export async function soilPolygons(ring: [number, number][]): Promise<{ features: Feature<Polygon | MultiPolygon>[]; mapUnits: number }> {
  const aoi = `POLYGON ((${ring.map(([x, y]) => `${x.toFixed(7)} ${y.toFixed(7)}`).join(', ')}))`
  const polys = await sda(
    `SELECT P.mukey, P.mupolygongeo.STIntersection(geometry::STGeomFromText('${aoi}', 4326)).STAsText() AS wkt FROM mupolygon P WHERE P.mupolygongeo.STIntersects(geometry::STGeomFromText('${aoi}', 4326)) = 1`,
  )
  if (!polys.length) throw new SiteError(404, 'Soil Data Access has no SSURGO map units here (SSURGO covers the US).')
  const keys = [...new Set(polys.map((p) => String(p.mukey)))].filter((k) => /^\d+$/.test(k)).sort()
  const attrs = new Map(
    (
      await sda(
        'SELECT m.mukey, m.musym, m.muname, a.hydgrpdcd, a.drclassdcd, ' +
          '(SELECT SUM(c.comppct_r * h.ksat_r) / NULLIF(SUM(c.comppct_r), 0) FROM component c ' +
          'INNER JOIN chorizon h ON h.cokey = c.cokey WHERE c.mukey = m.mukey AND h.hzdept_r = 0 AND h.ksat_r IS NOT NULL) AS ksat_surface ' +
          `FROM mapunit m LEFT JOIN muaggatt a ON a.mukey = m.mukey WHERE m.mukey IN (${keys.join(',')})`,
      )
    ).map((r) => [String(r.mukey), r]),
  )
  const features: Feature<Polygon | MultiPolygon>[] = []
  for (const p of polys) {
    const parts = wktPolygons(String(p.wkt ?? '')).filter((rings) => rings.length && rings[0]!.length >= 4)
    if (!parts.length) continue
    const a = (attrs.get(String(p.mukey)) ?? {}) as Record<string, unknown>
    const ks = a.ksat_surface
    features.push({
      type: 'Feature',
      geometry: parts.length === 1 ? { type: 'Polygon', coordinates: parts[0]! } : { type: 'MultiPolygon', coordinates: parts },
      properties: {
        mukey: String(p.mukey),
        musym: a.musym ?? null,
        muname: a.muname ?? null,
        hsg: a.hydgrpdcd ?? null,
        drainage: a.drclassdcd ?? null,
        ksat_um_s: ks === null || ks === undefined || ks === '' ? null : Number(ks),
      },
    })
  }
  return { features, mapUnits: keys.length }
}

export async function downloadSoils(): Promise<SiteSoils> {
  const c = await context()
  const [x0, y0, x1, y1] = extent(0.05)
  const toLL = wgs(c.crs)
  const ring: [number, number][] = []
  const steps = 8
  const edge = (ax: number, ay: number, bx: number, by: number) => {
    for (let i = 0; i < steps; i++) ring.push(toLL(ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps))
  }
  edge(x0, y0, x1, y0); edge(x1, y0, x1, y1); edge(x1, y1, x0, y1); edge(x0, y1, x0, y0)
  ring.push(ring[0]!)
  try {
    const { features, mapUnits } = await soilPolygons(ring)
    say('soils', { label: 'Working out each subcatchment’s soils', done: 0, total: null })
    const fc: FeatureCollection = { type: 'FeatureCollection', features }
    await siteStore.write(SOILS_FILE, JSON.stringify(fc))
    // One soils layer on the map: a new download replaces the last.
    for (const l of getProject()?.gisLayers ?? []) if (l.name === SOILS_LAYER) await removeGisLayer(l.id)
    let layer: GisLayer | null = null
    try {
      layer = await addGisVectorLayer(SOILS_LAYER, { type: 'FeatureCollection', features: features.map((f) => ({ ...f, properties: { mukey: f.properties!.mukey, musym: f.properties!.musym, hsg: f.properties!.hsg } })) }, { style: { label_field: 'hsg' } })
    } catch {
      layer = null
    }
    return { file: SOILS_FILE, map_units: mapUnits, polygons: features.length, layer, ...(await soilsSummary()) } as unknown as SiteSoils
  } finally {
    say('soils', null)
  }
}

export async function soilsSummary(): Promise<SiteSoils | { available: false; method: ''; units: ''; subcatchments: [] }> {
  const text = siteStore.readText(SOILS_FILE)
  if (!text) return { available: false, method: '', units: '', subcatchments: [] }
  const c = await context()
  const method = infilMethod()
  const toLL = wgs(c.crs)
  const soils: { f: Feature<Polygon | MultiPolygon>; bb: [number, number, number, number] }[] = []
  for (const f of (JSON.parse(text) as FeatureCollection<Polygon | MultiPolygon>).features) {
    if (!hsgLetter(f.properties?.hsg)) continue
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    for (const p of polys) for (const [x, y] of p[0] ?? []) { w = Math.min(w, x!); e = Math.max(e, x!); s = Math.min(s, y!); n = Math.max(n, y!) }
    soils.push({ f, bb: [w, s, e, n] })
  }
  const rows: SiteSoils['subcatchments'] = []
  for (const [id, ring] of subcatchments()) {
    const ll = closed(ring.map(([x, y]) => toLL(x, y)))
    if (ll.length < 4) continue
    let sub: Feature<Polygon>
    try {
      sub = turfPolygon([ll])
    } catch {
      continue
    }
    const subArea = turfArea(sub)
    if (!(subArea > 0)) continue
    const xs = ll.map((p) => p[0]!), ys = ll.map((p) => p[1]!)
    const bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    const weights: Record<string, number> = {}
    const params: Record<string, number> = {}
    let tot = 0
    for (const { f, bb: sb } of soils) {
      if (sb[0] > bb[2]! || sb[2] < bb[0]! || sb[1] > bb[3]! || sb[3] < bb[1]!) continue
      let a = 0
      try {
        const x = turfIntersect(featureCollection([sub, f as Feature<Polygon | MultiPolygon>]))
        a = x ? turfArea(x) : 0
      } catch {
        a = 0
      }
      if (a <= 0) continue
      const hsg = hsgLetter(f.properties?.hsg)!
      const k = f.properties?.ksat_um_s as number | null
      const pr = infiltrationParams(hsg, k ? k * UMS_TO_IN_HR : null, method, c.us)
      for (const [kk, v] of Object.entries(pr)) params[kk] = (params[kk] ?? 0) + v * a
      weights[hsg] = (weights[hsg] ?? 0) + a
      tot += a
    }
    if (tot <= 0) continue
    const share = Object.fromEntries(Object.keys(weights).sort().map((k) => [k, Math.round((1000 * weights[k]!) / tot) / 10]))
    rows.push({
      id,
      hsg: Object.keys(weights).reduce((a, b) => (weights[b]! > weights[a]! ? b : a)),
      hsg_share: share,
      covered_pct: Math.round((1000 * Math.min(tot, subArea)) / subArea) / 10,
      params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, Math.round((v / tot) * 1e4) / 1e4])),
    })
  }
  return { method, units: c.us ? 'in, in/hr' : 'mm, mm/hr', subcatchments: rows }
}

const g4 = (v: number) => String(Number(v.toPrecision(4)))

export async function applySoils(ids?: string[] | null) {
  const s = await soilsSummary()
  const m = s.method.toUpperCase()
  const order = m.includes('GREEN') ? ['suction', 'ksat', 'imd'] : m === 'CURVE_NUMBER' ? ['cn', 'ksat', 'dry_time'] : ['max_rate', 'min_rate', 'decay', 'dry_time', 'max_infil']
  const rows = s.subcatchments.filter((r) => !ids?.length || ids.includes(r.id))
  const values = Object.fromEntries(rows.map((r) => [r.id, Object.fromEntries(order.map((k, i) => [i + 1, g4(r.params[k] ?? 0)]))]))
  return patch('INFILTRATION', values, `Set infiltration from SSURGO for ${rows.length} subcatchments`, order.length + 1)
}

// ------------------------------------------------------------ 2D roughness (land cover)

/** NLCD 2021 classes: name and a starting Manning's n for overland flow on a 2D surface
 *  (the desktop's NLCD_CLASSES). Developed classes count buildings and walls as roughness. */
export const NLCD_CLASSES: Record<number, [string, number]> = {
  11: ['Open water', 0.035],
  12: ['Ice and snow', 0.035],
  21: ['Developed, open space', 0.04],
  22: ['Developed, low intensity', 0.05],
  23: ['Developed, medium intensity', 0.06],
  24: ['Developed, high intensity', 0.08],
  31: ['Barren land', 0.035],
  41: ['Deciduous forest', 0.12],
  42: ['Evergreen forest', 0.12],
  43: ['Mixed forest', 0.12],
  51: ['Dwarf scrub', 0.07],
  52: ['Shrub', 0.07],
  71: ['Grassland', 0.045],
  72: ['Sedge', 0.045],
  81: ['Pasture and hay', 0.04],
  82: ['Cultivated crops', 0.04],
  90: ['Woody wetlands', 0.1],
  95: ['Herbaceous wetlands', 0.06],
}

type Cells = { mesh: MeshText; cx: Float64Array; cy: Float64Array; area: Float64Array }
const cellCache = new Map<string, { key: string; cells: Cells }>()

/** The mesh's cells: centre x, y and area, read from wherever the mesh is kept. */
function meshCells(text: string): Cells {
  const hit = cellCache.get('mesh')
  if (hit && hit.key === text) return hit.cells
  const mesh = parseMesh(text)
  if (!mesh) throw new SiteError(400, 'This model has no 2D mesh. Make one in the desktop app (Settings → 2D surface).')
  const { vertices: v, triangles: t, quads: q } = mesh
  const T = t.length / 3
  const Q = q.length / 4
  const cx = new Float64Array(T + Q), cy = new Float64Array(T + Q), area = new Float64Array(T + Q)
  const V = v.length / 2
  for (let i = 0; i < T + Q; i++) {
    const vs = i < T ? [t[3 * i]!, t[3 * i + 1]!, t[3 * i + 2]!] : [q[4 * (i - T)]!, q[4 * (i - T) + 1]!, q[4 * (i - T) + 2]!, q[4 * (i - T) + 3]!]
    if (vs.some((k) => k >= V)) throw new SiteError(422, `Cell ${i} of the 2D mesh names a vertex that isn’t there.`)
    let sx = 0, sy = 0, a2 = 0
    for (let k = 0; k < vs.length; k++) {
      const p = vs[k]!, r = vs[(k + 1) % vs.length]!
      sx += v[2 * p]!
      sy += v[2 * p + 1]!
      a2 += v[2 * p]! * v[2 * r + 1]! - v[2 * r]! * v[2 * p + 1]!
    }
    cx[i] = sx / vs.length
    cy[i] = sy / vs.length
    area[i] = Math.abs(a2) / 2
  }
  const cells = { mesh, cx, cy, area }
  cellCache.set('mesh', { key: text, cells })
  return cells
}

const classCache = new WeakMap<Uint8Array, { cells: Cells; crs: string; cls: Int32Array }>()
/** NLCD class under each cell centre (0 outside the raster). */
async function cellClasses(c: Ctx, cells: Cells): Promise<Int32Array> {
  const bytes = siteStore.read(LAND_COVER_FILE)!
  const hit = classCache.get(bytes)
  if (hit && hit.cells === cells && hit.crs === c.crs) return hit.cls
  const r = await readRaster(bytes)
  const tr = proj4(c.crs, ALBERS)
  const n = cells.cx.length
  const cls = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const [x, y] = tr.forward([cells.cx[i]!, cells.cy[i]!]) as [number, number]
    const col = Math.floor((x - r.ox) / r.rx), row = Math.floor((y - r.oy) / r.ry)
    if (row >= 0 && row < r.h && col >= 0 && col < r.w) cls[i] = r.data[row * r.w + col]!
  }
  classCache.set(bytes, { cells, crs: c.crs, cls })
  return cls
}

/** The mesh as it is now: where it lives, its text and its cells. Fetches an example's mesh file. */
async function openMesh() {
  let place
  try {
    place = await ensureMesh()
  } catch (e) {
    throw new SiteError(400, (e as Error).message)
  }
  const text = meshTextAt(place)
  return { place, text, cells: meshCells(text) }
}

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export async function downloadLandCover(): Promise<SiteLandCover> {
  const c = await context()
  try {
    say('lc', { label: 'Reading the 2D mesh', done: 0, total: null })
    const { cells } = await openMesh()
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < cells.cx.length; i++) {
      x0 = Math.min(x0, cells.cx[i]!); x1 = Math.max(x1, cells.cx[i]!)
      y0 = Math.min(y0, cells.cy[i]!); y1 = Math.max(y1, cells.cy[i]!)
    }
    const pad = Math.max(x1 - x0, y1 - y0) * 0.02 + 1
    const corners = ([[x0 - pad, y0 - pad], [x0 - pad, y1 + pad], [x1 + pad, y0 - pad], [x1 + pad, y1 + pad]] as [number, number][]).map(([x, y]) => proj4(c.crs, ALBERS, [x, y]) as [number, number])
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1])
    const q =
      `service=WCS&version=2.0.1&request=GetCoverage&coverageId=${NLCD_LAND_COVER}` +
      `&subset=X(${(Math.min(...xs) - 60).toFixed(0)},${(Math.max(...xs) + 60).toFixed(0)})&subset=Y(${(Math.min(...ys) - 60).toFixed(0)},${(Math.max(...ys) + 60).toFixed(0)})&format=image/geotiff`
    const raw = await fetchBytes('lc', 'Downloading NLCD 2021 land cover', `${NLCD_WCS}?${q}`)
    if (!isTiff(raw)) throw new SiteError(502, 'MRLC did not return land cover here. NLCD 2021 covers the lower 48 states only.')
    await siteStore.write(LAND_COVER_FILE, raw)
    return { file: LAND_COVER_FILE, ...(await landCoverSummary()) }
  } finally {
    say('lc', null)
  }
}

/** Per land-cover class: cells, share of the mesh area, their median n now and a starting n. */
export async function landCoverSummary(): Promise<SiteLandCover & { has_mesh: boolean }> {
  const place = meshPlace()
  const has_mesh = place !== null
  if (!has_mesh || !siteStore.read(LAND_COVER_FILE)) return { available: false, classes: [], has_mesh }
  const c = await context()
  const { cells } = await openMesh()
  const cls = await cellClasses(c, cells)
  const by = new Map<number, { cells: number; area: number; n: number[] }>()
  let total = 0
  for (let i = 0; i < cls.length; i++) {
    const k = cls[i]!
    let g = by.get(k)
    if (!g) by.set(k, (g = { cells: 0, area: 0, n: [] }))
    g.cells++
    g.area += cells.area[i]!
    g.n.push(cells.mesh.n[i]!)
    total += cells.area[i]!
  }
  total ||= 1
  const classes = [...by.entries()]
    .map(([code, g]) => ({
      code,
      name: NLCD_CLASSES[code]?.[0] ?? (code === 0 ? 'Outside the land cover' : `Class ${code}`),
      cells: g.cells,
      area_pct: Math.round((1000 * g.area) / total) / 10,
      current_n: Math.round(median(g.n) * 1e4) / 1e4,
      suggested_n: NLCD_CLASSES[code]?.[1] ?? null,
    }))
    .sort((a, b) => b.area_pct - a.area_pct)
  return { available: true, source: 'NLCD 2021 land cover, 30 m (MRLC)', cells: cls.length, classes, can_undo: Boolean(siteStore.read(ROUGHNESS_UNDO)), has_mesh }
}

/** For the preview map: the mesh, each cell's land-cover class and its n now. */
export async function landCoverCells(): Promise<{ vertices: Float64Array; triangles: Uint32Array; cls: Int32Array; n: Float64Array } | null> {
  if (!meshPlace() || !siteStore.read(LAND_COVER_FILE)) return null
  const c = await context()
  const { cells } = await openMesh()
  const cls = await cellClasses(c, cells)
  // Quads (river channels) are drawn as two triangles, each with its cell's class and n.
  const { triangles, cellOf } = displayTriangles(cells.mesh)
  if (!cellOf) return { vertices: cells.mesh.vertices, triangles, cls, n: cells.mesh.n }
  return { vertices: cells.mesh.vertices, triangles, cls: Int32Array.from(cellOf, (k) => cls[k]!), n: Float64Array.from(cellOf, (k) => cells.mesh.n[k]!) }
}

/** Write every cell's n where the mesh lives (the .inp or the mesh file), and into the editor. */
async function storeMannings(place: Awaited<ReturnType<typeof openMesh>>['place'], text: string, values: ArrayLike<number>) {
  const next = writeMannings(text, values)
  if (place.kind === 'file') {
    const bytes = meshBytes(next)
    await siteStore.write(place.path, bytes)
    await pushFiles([{ path: place.path, data: bytes }])
  } else {
    const { setModelFiles } = await import('./store')
    await pushFiles([], next)
    await setModelFiles(next)
  }
}

/** Set each cell's n from its land cover class (all cells, or the given ones), like the desktop's apply_roughness. */
export async function applyLandCover(table: Record<string, number>, only?: number[] | null): Promise<{ changed: number; cells: number }> {
  if (!siteStore.read(LAND_COVER_FILE)) throw new SiteError(400, 'Download the land cover first.')
  for (const [code, v] of Object.entries(table)) if (!(Number(v) >= 0.001 && Number(v) <= 1)) throw new SiteError(422, `Manning’s n for class ${code} must be between 0.001 and 1.`)
  const c = await context()
  const { place, text, cells } = await openMesh()
  const cls = await cellClasses(c, cells)
  const n = cells.mesh.n
  const pick = new Uint8Array(n.length)
  if (only?.length) {
    for (const i of only) if (i >= 0 && i < n.length) pick[i] = 1
  } else pick.fill(1)
  const next = Float64Array.from(n)
  const tbl = new Map(Object.entries(table).map(([k, v]) => [Number(k), Number(v)]))
  let changed = 0, picked = 0
  for (let i = 0; i < n.length; i++) {
    if (!pick[i]) continue
    picked++
    const v = tbl.get(cls[i]!)
    if (v === undefined) continue
    next[i] = v
    if (Math.abs(v - n[i]!) > 1e-9) changed++
  }
  if (changed) {
    await siteStore.write(ROUGHNESS_UNDO, JSON.stringify({ n: Array.from(n) }))
    await storeMannings(place, text, next)
  }
  return { changed, cells: picked }
}

/** Put back every cell's n from before the last apply. */
export async function undoLandCover(): Promise<{ restored: number }> {
  const saved = siteStore.readText(ROUGHNESS_UNDO)
  if (!saved) throw new SiteError(404, 'Nothing to put back.')
  const before = (JSON.parse(saved) as { n: number[] }).n
  const { place, text } = await openMesh()
  try {
    await storeMannings(place, text, before)
  } catch (e) {
    throw new SiteError(409, (e as Error).message)
  }
  await siteStore.remove(ROUGHNESS_UNDO)
  return { restored: before.length }
}

export { SiteError }
