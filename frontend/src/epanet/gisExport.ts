/**
 * GIS export: nodes and pipes (with their inputs and result summaries) as
 * GeoJSON or as zipped shapefiles. Coordinates are WGS84 when the model is
 * placed on the earth, otherwise the model's own coordinates.
 */
import type { EpModel, XY } from './inp'
import type { EpanetOut } from './out'

type Val = string | number
export type Layer = { name: string; geom: 'point' | 'line'; features: { coords: XY[]; props: Record<string, Val> }[] }

/** Min, mean and max of a variable over all report periods, per element. */
function stats(out: EpanetOut, kind: 'node' | 'link', v: 'pressure' | 'flow' | 'velocity' | 'head' | 'demand' | 'quality') {
  const n = kind === 'node' ? out.nodeIds.length : out.linkIds.length
  const lo = new Float64Array(n).fill(Infinity)
  const hi = new Float64Array(n).fill(-Infinity)
  const sum = new Float64Array(n)
  for (let p = 0; p < out.periods; p++) {
    const a = out.values(kind, v, p)
    for (let i = 0; i < n; i++) {
      const x = v === 'flow' || v === 'velocity' ? Math.abs(a[i]) : a[i]
      lo[i] = Math.min(lo[i], x)
      hi[i] = Math.max(hi[i], x)
      sum[i] += x
    }
  }
  return { lo, hi, mean: sum.map((s) => s / Math.max(1, out.periods)) }
}

const r3 = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(4)) : '')

export function buildLayers(m: EpModel, out: EpanetOut | null, toLngLat: ((xy: XY) => [number, number]) | null): Layer[] {
  const tr = (xy: XY): XY => (toLngLat ? toLngLat(xy) : xy)
  const nodes: Layer = { name: 'nodes', geom: 'point', features: [] }
  const links: Layer = { name: 'pipes', geom: 'line', features: [] }
  const ni = new Map(out?.nodeIds.map((id, i) => [id, i]) ?? [])
  const li = new Map(out?.linkIds.map((id, i) => [id, i]) ?? [])
  const press = out ? stats(out, 'node', 'pressure') : null
  const dem = out ? stats(out, 'node', 'demand') : null
  const flow = out ? stats(out, 'link', 'flow') : null
  const vel = out ? stats(out, 'link', 'velocity') : null
  for (const n of m.nodes.values()) {
    const xy = m.coords.get(n.id)
    if (!xy) continue
    const p: Record<string, Val> = { id: n.id, type: n.kind, elev: Number(n.attrs.Elevation ?? n.attrs.Head ?? 0) || 0 }
    if (n.kind === 'junction') ((p.base_dem = Number(n.attrs['Base demand']) || 0), (p.pattern = String(n.attrs['Demand pattern'] ?? '')))
    const i = ni.get(n.id)
    if (press && dem && i != null) {
      p.p_min = r3(press.lo[i])
      p.p_mean = r3(press.mean[i])
      p.p_max = r3(press.hi[i])
      p.dem_max = r3(dem.hi[i])
    }
    nodes.features.push({ coords: [tr(xy)], props: p })
  }
  for (const l of m.links.values()) {
    const a = m.coords.get(l.from)
    const b = m.coords.get(l.to)
    if (!a || !b) continue
    const p: Record<string, Val> = { id: l.id, type: l.kind, from: l.from, to: l.to }
    if (l.kind === 'pipe') {
      p.length = Number(l.attrs.Length) || 0
      p.diameter = Number(l.attrs.Diameter) || 0
      p.rough = Number(l.attrs.Roughness) || 0
      p.status = String(l.attrs['Initial status'] ?? '')
    } else if (l.kind === 'valve') {
      p.vtype = String(l.attrs.Type ?? '')
      p.setting = String(l.attrs.Setting ?? '')
    }
    const i = li.get(l.id)
    if (flow && vel && i != null) {
      p.q_max = r3(flow.hi[i])
      p.q_mean = r3(flow.mean[i])
      p.v_max = r3(vel.hi[i])
    }
    links.features.push({ coords: [a, ...(m.vertices.get(l.id) ?? []), b].map(tr), props: p })
  }
  return [nodes, links]
}

export function toGeoJSON(layer: Layer): string {
  return JSON.stringify({
    type: 'FeatureCollection',
    name: layer.name,
    features: layer.features.map((f) => ({
      type: 'Feature',
      properties: f.props,
      geometry: layer.geom === 'point' ? { type: 'Point', coordinates: f.coords[0] } : { type: 'LineString', coordinates: f.coords },
    })),
  })
}

export const WGS84_PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]'

/** A shapefile's .shp, .shx and .dbf for one layer (field names cut to 10 characters). */
export function toShapefile(layer: Layer): { shp: Uint8Array; shx: Uint8Array; dbf: Uint8Array } {
  const point = layer.geom === 'point'
  const recs = layer.features.map((f) => {
    if (point) return 20
    return 44 + 4 + 16 * f.coords.length
  })
  const shpLen = 100 + recs.reduce((s, r) => s + 8 + r, 0)
  const shp = new DataView(new ArrayBuffer(shpLen))
  const shx = new DataView(new ArrayBuffer(100 + 8 * recs.length))
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const f of layer.features) for (const [x, y] of f.coords) ((x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y)))
  if (!layer.features.length) x0 = y0 = x1 = y1 = 0
  const header = (v: DataView, bytes: number) => {
    v.setInt32(0, 9994)
    v.setInt32(24, bytes / 2)
    v.setInt32(28, 1000, true)
    v.setInt32(32, point ? 1 : 3, true)
    v.setFloat64(36, x0, true)
    v.setFloat64(44, y0, true)
    v.setFloat64(52, x1, true)
    v.setFloat64(60, y1, true)
  }
  header(shp, shpLen)
  header(shx, 100 + 8 * recs.length)
  let o = 100
  layer.features.forEach((f, k) => {
    shx.setInt32(100 + 8 * k, o / 2)
    shx.setInt32(104 + 8 * k, recs[k] / 2)
    shp.setInt32(o, k + 1)
    shp.setInt32(o + 4, recs[k] / 2)
    o += 8
    if (point) {
      shp.setInt32(o, 1, true)
      shp.setFloat64(o + 4, f.coords[0][0], true)
      shp.setFloat64(o + 12, f.coords[0][1], true)
      o += 20
      return
    }
    const xs = f.coords.map((c) => c[0])
    const ys = f.coords.map((c) => c[1])
    shp.setInt32(o, 3, true)
    shp.setFloat64(o + 4, Math.min(...xs), true)
    shp.setFloat64(o + 12, Math.min(...ys), true)
    shp.setFloat64(o + 20, Math.max(...xs), true)
    shp.setFloat64(o + 28, Math.max(...ys), true)
    shp.setInt32(o + 36, 1, true)
    shp.setInt32(o + 40, f.coords.length, true)
    shp.setInt32(o + 44, 0, true)
    o += 48
    for (const [x, y] of f.coords) {
      shp.setFloat64(o, x, true)
      shp.setFloat64(o + 8, y, true)
      o += 16
    }
  })

  // dBASE III table.
  const names: string[] = []
  for (const f of layer.features) for (const k of Object.keys(f.props)) if (!names.includes(k)) names.push(k)
  const numeric = names.map((k) => layer.features.every((f) => f.props[k] == null || f.props[k] === '' || typeof f.props[k] === 'number'))
  const width = names.map((k, i) => (numeric[i] ? 19 : Math.min(254, Math.max(1, ...layer.features.map((f) => new TextEncoder().encode(String(f.props[k] ?? '')).length)))))
  const recLen = 1 + width.reduce((s, w) => s + w, 0)
  const headLen = 32 + 32 * names.length + 1
  const dbf = new Uint8Array(headLen + recLen * layer.features.length + 1)
  const dv = new DataView(dbf.buffer)
  const now = new Date()
  dbf[0] = 3
  dbf[1] = now.getFullYear() - 1900
  dbf[2] = now.getMonth() + 1
  dbf[3] = now.getDate()
  dv.setUint32(4, layer.features.length, true)
  dv.setUint16(8, headLen, true)
  dv.setUint16(10, recLen, true)
  const enc = new TextEncoder()
  names.forEach((k, i) => {
    const at = 32 + 32 * i
    dbf.set(enc.encode(k.slice(0, 10)), at)
    dbf[at + 11] = numeric[i] ? 78 /* N */ : 67 /* C */
    dbf[at + 16] = width[i]
    dbf[at + 17] = numeric[i] ? 6 : 0
  })
  dbf[headLen - 1] = 0x0d
  layer.features.forEach((f, r) => {
    let at = headLen + r * recLen
    dbf[at++] = 0x20
    names.forEach((k, i) => {
      const v = f.props[k]
      let s = v == null ? '' : numeric[i] && v !== '' ? (v as number).toFixed(6) : String(v)
      const b = enc.encode(s)
      if (numeric[i]) {
        s = s.slice(0, width[i]).padStart(width[i], ' ')
        dbf.set(enc.encode(s), at)
      } else {
        dbf.fill(0x20, at, at + width[i])
        dbf.set(b.slice(0, width[i]), at)
      }
      at += width[i]
    })
  })
  dbf[dbf.length - 1] = 0x1a
  return { shp: new Uint8Array(shp.buffer), shx: new Uint8Array(shx.buffer), dbf }
}
