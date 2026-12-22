/**
 * The starter folder for an AI model request (lib/aiRequest): the request, the
 * builder kit, rain files, the person's own files, and the public data this page
 * can fetch itself. Chat assistants often can't reach GIS servers from their
 * sandbox, so the more of it travels with the request the better.
 *
 * A download that fails doesn't stop the rest: it is listed in data/README.md,
 * and the AI is told to look for it.
 */
import proj4 from 'proj4'
import type { Feature, FeatureCollection } from 'geojson'
import { areaKm2, LAYERS, requestText, slug, stormFiles, type AiRequest, type Box, type LayerId } from '../lib/aiRequest/request'
import { makeZipCompressed } from '../lib/zip'
import { ALBERS, DEM_MAX_CELLS, DEM_MAX_SIDE, DEM_RESOLUTIONS, DEM_URL, fetchBytes, isTiff, NLCD_COVERAGE, NLCD_LAND_COVER, NLCD_WCS, soilPolygons } from './siteData'
import { say } from './siteProgress'

const KIT = import.meta.glob('../../../ai-kit/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
export const kitFiles = () => Object.entries(KIT).map(([p, text]) => ({ path: p.split('/').pop()!, data: text }))

/** Above this, OpenStreetMap's public server is too slow to ask from a page. */
export const OSM_MAX_KM2 = 25
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']

export type StarterItem = { label: string; ok: boolean; file?: string; note: string }

/** NAD83 UTM zone for a box in the US, in metres. */
export function utmNad83(b: Box): { epsg: number; def: string } {
  const zone = Math.min(23, Math.max(1, Math.floor(((b.west + b.east) / 2 + 180) / 6) + 1))
  return { epsg: 26900 + zone, def: `+proj=utm +zone=${zone} +datum=NAD83 +units=m +no_defs` }
}

/** The box in another coordinate system: corners and edge points, so a tilted edge isn't cut off. */
function project(b: Box, to: string): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i <= 8; i++) {
    const lon = b.west + ((b.east - b.west) * i) / 8
    const lat = b.south + ((b.north - b.south) * i) / 8
    for (const p of [[lon, b.south], [lon, b.north], [b.west, lat], [b.east, lat]]) {
      const [x, y] = proj4('WGS84', to, p) as [number, number]
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
  }
  return [x0, y0, x1, y1]
}

/** The finest terrain the browser can hold for a box, and the size of that image. */
export function terrainSize(b: Box): { res: number; width: number; height: number; bbox: [number, number, number, number] } | null {
  const bbox = project(b, utmNad83(b).def)
  for (const res of DEM_RESOLUTIONS) {
    const width = Math.ceil((bbox[2] - bbox[0]) / res)
    const height = Math.ceil((bbox[3] - bbox[1]) / res)
    if (width * height <= DEM_MAX_CELLS && Math.max(width, height) <= DEM_MAX_SIDE) return { res, width, height, bbox }
  }
  return null
}

async function terrain(b: Box): Promise<{ data: Uint8Array; note: string }> {
  const s = terrainSize(b)
  if (!s) throw new Error('The area is too large to download here.')
  const { epsg } = utmNad83(b)
  const q = new URLSearchParams({
    bbox: s.bbox.join(','), bboxSR: String(epsg), imageSR: String(epsg), size: `${s.width},${s.height}`,
    format: 'tiff', pixelType: 'F32', noData: '-9999', interpolation: 'RSP_BilinearInterpolation', f: 'image',
  })
  const data = await fetchBytes('starter', `Terrain from USGS (${s.res} m cells)`, `${DEM_URL}?${q}`)
  if (!isTiff(data)) throw new Error('USGS didn’t return terrain here.')
  return { data, note: `USGS 3DEP bare-earth elevation, ${s.res} m cells, EPSG:${epsg}. Heights in METRES, NAVD88. No data is -9999. The source under it may be coarser than the cells.` }
}

async function nlcd(b: Box, coverage: string, label: string): Promise<Uint8Array> {
  const [x0, y0, x1, y1] = project(b, ALBERS)
  const q = `service=WCS&version=2.0.1&request=GetCoverage&coverageId=${coverage}&subset=X(${(x0 - 60).toFixed(0)},${(x1 + 60).toFixed(0)})&subset=Y(${(y0 - 60).toFixed(0)},${(y1 + 60).toFixed(0)})&format=image/geotiff`
  const data = await fetchBytes('starter', label, `${NLCD_WCS}?${q}`)
  if (!isTiff(data)) throw new Error('NLCD covers the lower 48 states only.')
  return data
}

type OsmElement = { type: string; id: number; geometry?: { lat: number; lon: number }[]; tags?: Record<string, string> }

/** OpenStreetMap ways as GeoJSON, split into the layers they belong to. */
export function osmLayers(elements: OsmElement[]): Record<'roads' | 'buildings' | 'channels' | 'culverts', Feature[]> {
  const out: Record<'roads' | 'buildings' | 'channels' | 'culverts', Feature[]> = { roads: [], buildings: [], channels: [], culverts: [] }
  for (const e of elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue
    const t = e.tags ?? {}
    const pts = e.geometry.map((g) => [g.lon, g.lat])
    const properties = { osm_id: e.id, ...t }
    const line: Feature = { type: 'Feature', geometry: { type: 'LineString', coordinates: pts }, properties }
    if (t.building) {
      const a = pts[0]!, z = pts[pts.length - 1]!
      if (pts.length >= 4 && a[0] === z[0] && a[1] === z[1]) out.buildings.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties })
    } else if (t.waterway) out[t.tunnel ? 'culverts' : 'channels'].push(line)
    else if (t.highway) out[t.bridge && t.bridge !== 'no' ? 'culverts' : 'roads'].push(line)
  }
  return out
}

async function osm(b: Box, want: Set<LayerId>): Promise<ReturnType<typeof osmLayers>> {
  const box = `(${b.south},${b.west},${b.north},${b.east})`
  const parts: string[] = []
  if (want.has('roads') || want.has('culverts')) parts.push(`way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$"]${box};`)
  if (want.has('channels') || want.has('culverts')) parts.push(`way["waterway"]${box};`)
  if (want.has('buildings')) parts.push(`way["building"]${box};`)
  const body = new URLSearchParams({ data: `[out:json][timeout:40];(${parts.join('')});out geom;` })
  let last: unknown
  for (const url of OVERPASS) {
    try {
      const raw = await fetchBytes('starter', 'Roads, creeks and buildings from OpenStreetMap', url, { method: 'POST', body })
      return osmLayers((JSON.parse(new TextDecoder().decode(raw)) as { elements: OsmElement[] }).elements)
    } catch (e) {
      last = e
    }
  }
  throw last instanceof Error ? last : new Error('OpenStreetMap didn’t answer.')
}

export async function buildStarter(r: AiRequest, own: Partial<Record<LayerId, File[]>>, fetchData = true): Promise<{ name: string; blob: Blob; items: StarterItem[] }> {
  const files: { path: string; data: Uint8Array | string }[] = []
  const items: StarterItem[] = []
  const root = `${slug(r.name)}-request`
  const add = (path: string, data: Uint8Array | string) => files.push({ path: `${root}/${path}`, data })
  const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const find = (id: LayerId) => r.layers[id].choice === 'find'
  try {
    if (r.area && fetchData) {
      const b = r.area
      const jobs: { label: string; file: string; on: boolean; run: () => Promise<{ data: Uint8Array | string; note: string }> }[] = [
        { label: 'Terrain', file: 'terrain_3dep.tif', on: find('terrain'), run: () => terrain(b) },
        { label: 'Paved area', file: 'nlcd_2021_impervious.tif', on: find('landcover'), run: async () => ({ data: await nlcd(b, NLCD_COVERAGE, 'Paved area from NLCD'), note: 'NLCD 2021 percent impervious, 30 m cells, EPSG:5070. Values above 100 are no data.' }) },
        { label: 'Land cover', file: 'nlcd_2021_land_cover.tif', on: find('landcover'), run: async () => ({ data: await nlcd(b, NLCD_LAND_COVER, 'Land cover from NLCD'), note: 'NLCD 2021 land cover classes, 30 m cells, EPSG:5070.' }) },
        {
          label: 'Soils', file: 'ssurgo_soils.geojson', on: find('soils'), run: async () => {
            const ring = [[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north], [b.west, b.south]] as [number, number][]
            say('starter', { label: 'Soils from USDA', done: 0, total: null })
            const { features } = await soilPolygons(ring)
            return { data: JSON.stringify({ type: 'FeatureCollection', features } satisfies FeatureCollection), note: 'USDA SSURGO map units, longitude/latitude. hsg is the hydrologic soil group, ksat_um_s the surface saturated conductivity in micrometres per second.' }
          },
        },
      ]
      for (const j of jobs) {
        if (!j.on) continue
        try {
          const { data, note } = await j.run()
          add(`data/${j.file}`, data)
          items.push({ label: j.label, ok: true, file: j.file, note })
        } catch (e) {
          items.push({ label: j.label, ok: false, note: reason(e) })
        }
      }
      const want = new Set((['roads', 'channels', 'culverts', 'buildings'] as LayerId[]).filter(find))
      const names: Record<string, string> = { roads: 'Roads', channels: 'Creeks', culverts: 'Culverts and bridges', buildings: 'Buildings' }
      if (want.size) {
        try {
          if (areaKm2(b) > OSM_MAX_KM2) throw new Error('The area is too large to ask OpenStreetMap from a page.')
          const got = await osm(b, want)
          for (const id of want) {
            const features = got[id as keyof typeof got]
            const file = `osm_${id}.geojson`
            if (features.length) {
              add(`data/${file}`, JSON.stringify({ type: 'FeatureCollection', features }))
              items.push({ label: names[id]!, ok: true, file, note: `${features.length.toLocaleString('en-US')} features from OpenStreetMap, longitude/latitude, with their tags. © OpenStreetMap contributors.` })
            } else items.push({ label: names[id]!, ok: false, note: 'OpenStreetMap has none mapped here. That doesn’t mean there are none.' })
          }
        } catch (e) {
          for (const id of want) items.push({ label: names[id]!, ok: false, note: reason(e) })
        }
      }
    }
    for (const l of LAYERS) if (r.layers[l.id].choice === 'file') for (const f of own[l.id] ?? []) add(`my-files/${l.id}/${f.name}`, new Uint8Array(await f.arrayBuffer()))
    for (const s of stormFiles(r)) add(`storms/${s.name}`, s.text)
    add('REQUEST.md', requestText(r, { starter: true }))
    add('request.json', JSON.stringify(r, null, 2))
    const lead = 'This folder is a Saturday-SWMM model request. Read REQUEST.md, then kit/INSTRUCTIONS.md, and follow them.\n'
    // The names Codex and Claude Code read by themselves when the folder is opened.
    add('AGENTS.md', lead)
    add('CLAUDE.md', lead)
    add(
      'data/README.md',
      [
        '# Data Saturday-SWMM downloaded',
        '',
        `Downloaded ${new Date().toISOString().slice(0, 10)} for the study area in REQUEST.md.`,
        '',
        ...items.filter((i) => i.ok).map((i) => `- \`${i.file}\`: ${i.note}`),
        ...(items.some((i) => !i.ok) ? ['', '## Not here: look for these yourself', '', ...items.filter((i) => !i.ok).map((i) => `- ${i.label}: ${i.note}`)] : []),
        '',
        'Anything else in the request marked "find online" still has to be found. See kit/DATA-SOURCES.md.',
        '',
      ].join('\n'),
    )
    for (const k of kitFiles()) add(`kit/${k.path}`, k.data)
    say('starter', { label: 'Packing the folder', done: 0, total: null })
    return { name: `${root}.zip`, blob: await makeZipCompressed(files), items }
  } finally {
    say('starter', null)
    say('soils', null)
  }
}
