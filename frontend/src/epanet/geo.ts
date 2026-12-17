/**
 * EPANET coordinates have no coordinate system in the file. Longitude/latitude
 * is recognised; a projected one can be named by EPSG code; anything else is
 * drawn as a local plan on a blank background.
 */
import { ensureCrs, projectToWgs84, wgs84ToProject } from '../lib/projection'
import type { XY } from './inp'

export type Placement = { kind: 'lnglat' } | { kind: 'epsg'; code: string } | { kind: 'local' }
export type ToLngLat = (p: XY) => [number, number]
/** Map longitude/latitude back to the model's own coordinates (for drawing and moving). */
export type FromLngLat = (ll: [number, number]) => XY
export type Transform = { to: ToLngLat; from: FromLngLat }

export function looksLikeLngLat(b: [number, number, number, number] | null): boolean {
  if (!b) return false
  const [x0, y0, x1, y1] = b
  return x0 >= -180 && x1 <= 180 && y0 >= -90 && y1 <= 90 && x1 - x0 < 10 && y1 - y0 < 10 && (x1 - x0 > 0 || y1 - y0 > 0)
}

/** A local plan, centred on 0,0 and about 5 km across, so the map's zoom and panning work. */
export function localTransform(b: [number, number, number, number] | null): ToLngLat {
  if (!b) return (p) => p
  const [x0, y0, x1, y1] = b
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const k = 0.05 / Math.max(x1 - x0, y1 - y0, 1e-9)
  return ([x, y]) => [(x - cx) * k, (y - cy) * k]
}

function localInverse(b: [number, number, number, number] | null): FromLngLat {
  if (!b) return (p) => p
  const [x0, y0, x1, y1] = b
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const k = 0.05 / Math.max(x1 - x0, y1 - y0, 1e-9)
  return ([x, y]) => [x / k + cx, y / k + cy]
}

type CrsRow = [number, string, string, string]
let catalog: Promise<CrsRow[]> | null = null

/** Name and proj4 definition of an EPSG code, from the app's own catalog. */
export async function findCrs(code: string): Promise<{ code: string; name: string; proj4: string } | null> {
  const n = Number(code.trim().replace(/^EPSG:/i, ''))
  if (!Number.isInteger(n) || n <= 0) return null
  catalog ??= fetch(`${import.meta.env.BASE_URL}crs-epsg.json`).then((r) => (r.ok ? r.json() : []))
  const row = (await catalog.catch(() => [] as CrsRow[])).find((r) => r[0] === n)
  return row ? { code: `EPSG:${row[0]}`, name: row[1], proj4: row[3] } : null
}

/** Both ways between the model's coordinates and longitude/latitude. `b`: the bounds a local plan is centred on. */
export async function transformFor(p: Placement, b: [number, number, number, number] | null): Promise<Transform> {
  if (p.kind === 'lnglat') return { to: (xy) => xy, from: (ll) => ll }
  if (p.kind === 'epsg') {
    const c = await findCrs(p.code)
    if (c) {
      ensureCrs(c.code, c.proj4)
      return { to: ([x, y]) => projectToWgs84(x, y, c.code), from: ([lng, lat]) => wgs84ToProject(lng, lat, c.code) }
    }
  }
  return { to: localTransform(b), from: localInverse(b) }
}
