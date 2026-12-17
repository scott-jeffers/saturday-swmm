/**
 * Demands from customer data: meter, parcel or billing points with a usage
 * (or a rate per connection) are summed onto junctions, either at the nearest
 * junction or split between the two ends of the nearest pipe (by how close
 * the point is to each end, as LoadBuilder-style tools do). Results go into
 * each junction's base demand and pattern in the model's own flow units.
 */
import type { EpModel } from './inp'
import { TO_CFS } from './labels'

export type UsageUnit = 'ft3/d' | 'cfs' | 'gal/d' | 'gal/mo' | 'm3/d' | 'L/s'
export const USAGE_UNITS: { id: UsageUnit; label: string }[] = [
  { id: 'ft3/d', label: 'ft³ per day' },
  { id: 'cfs', label: 'cfs' },
  { id: 'gal/d', label: 'gallons per day (billing)' },
  { id: 'gal/mo', label: 'gallons per month (billing)' },
  { id: 'm3/d', label: 'm³ per day' },
  { id: 'L/s', label: 'L/s' },
]

/** A usage in cfs. */
export function toCfs(v: number, u: UsageUnit): number {
  switch (u) {
    case 'cfs':
      return v
    case 'ft3/d':
      return v / 86400
    case 'gal/d':
      return v / 7.48052 / 86400
    case 'gal/mo':
      return v / 7.48052 / (86400 * 30.4375)
    case 'm3/d':
      return (v * 35.3147) / 86400
    case 'L/s':
      return v * 0.0353147
  }
}

/** cfs → the model's flow units. */
const SI_PER_CFS: Record<string, number> = { LPS: 28.3168, LPM: 1699.01, MLD: 2.44657, CMH: 101.941, CMD: 2446.58, CMS: 0.0283168 }
export function cfsToModel(q: number, units: string): number {
  const u = units.toUpperCase()
  if (TO_CFS[u]) return q / TO_CFS[u]
  return q * (SI_PER_CFS[u] ?? 1)
}

export type LoadPoint = { at: [number, number]; usage: number }
export type Allocation = { byNode: Map<string, number>; assigned: number; missed: number; total: number }

type Seg = { pipe: string; a: string; b: string; ll: [number, number][] }

function project(p: [number, number], lat0: number): [number, number] {
  return [p[0] * 111320 * Math.cos((lat0 * Math.PI) / 180), p[1] * 110540]
}

/**
 * Sum points onto junctions. Points farther than `maxM` metres from any
 * junction (or pipe) are left out and counted. Usage is in cfs.
 */
export function allocate(m: EpModel, pts: LoadPoint[], to: (xy: [number, number]) => [number, number], method: 'node' | 'pipe', maxM: number): Allocation {
  const byNode = new Map<string, number>()
  const junctions = [...m.nodes.values()].filter((n) => n.kind === 'junction' && m.coords.has(n.id))
  if (!junctions.length || !pts.length) return { byNode, assigned: 0, missed: pts.length, total: 0 }
  const lat0 = to(m.coords.get(junctions[0].id)!)[1]
  const P = (xy: [number, number]) => project(to(xy), lat0)
  const jxy = new Map(junctions.map((n) => [n.id, P(m.coords.get(n.id)!)]))
  // A grid for nearest searches (cells of maxM).
  const cell = Math.max(maxM, 1)
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`
  const add = (id: string, q: number) => byNode.set(id, (byNode.get(id) ?? 0) + q)
  let assigned = 0
  let missed = 0
  let total = 0

  if (method === 'node') {
    const grid = new Map<string, string[]>()
    for (const [id, [x, y]] of jxy) grid.set(key(x, y), [...(grid.get(key(x, y)) ?? []), id])
    for (const p of pts) {
      const [x, y] = project(p.at, lat0)
      let best: string | null = null
      let bd = maxM
      const cx = Math.floor(x / cell)
      const cy = Math.floor(y / cell)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const id of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
            const q = jxy.get(id)!
            const d = Math.hypot(q[0] - x, q[1] - y)
            if (d <= bd) {
              bd = d
              best = id
            }
          }
      if (!best) {
        missed++
        continue
      }
      add(best, p.usage)
      assigned++
      total += p.usage
    }
    return { byNode, assigned, missed, total }
  }

  // Nearest pipe: the point's usage splits between the pipe's junction ends, more to the nearer.
  const segs: { s: Seg; xy: [number, number][]; box: [number, number, number, number] }[] = []
  for (const l of m.links.values()) {
    if (l.kind !== 'pipe') continue
    const a = m.coords.get(l.from)
    const b = m.coords.get(l.to)
    if (!a || !b) continue
    const xy = [a, ...(m.vertices.get(l.id) ?? []), b].map((c) => P(c as [number, number]))
    const xs = xy.map((q) => q[0])
    const ys = xy.map((q) => q[1])
    segs.push({ s: { pipe: l.id, a: l.from, b: l.to, ll: [] }, xy, box: [Math.min(...xs) - maxM, Math.min(...ys) - maxM, Math.max(...xs) + maxM, Math.max(...ys) + maxM] })
  }
  const grid = new Map<string, number[]>()
  segs.forEach((g, i) => {
    for (let gx = Math.floor(g.box[0] / cell); gx <= Math.floor(g.box[2] / cell); gx++)
      for (let gy = Math.floor(g.box[1] / cell); gy <= Math.floor(g.box[3] / cell); gy++) grid.set(`${gx},${gy}`, [...(grid.get(`${gx},${gy}`) ?? []), i])
  })
  for (const p of pts) {
    const [x, y] = project(p.at, lat0)
    let best: { i: number; d: number; f: number } | null = null
    for (const i of grid.get(key(x, y)) ?? []) {
      const g = segs[i]
      let run = 0
      let total2 = 0
      const lens: number[] = []
      for (let k = 1; k < g.xy.length; k++) {
        lens.push(Math.hypot(g.xy[k][0] - g.xy[k - 1][0], g.xy[k][1] - g.xy[k - 1][1]))
        total2 += lens[k - 1]
      }
      for (let k = 1; k < g.xy.length; k++) {
        const [ax, ay] = g.xy[k - 1]
        const [bx, by] = g.xy[k]
        const dx = bx - ax
        const dy = by - ay
        const L2 = dx * dx + dy * dy
        const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0
        const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy))
        if (d <= maxM && (!best || d < best.d)) best = { i, d, f: total2 ? (run + t * lens[k - 1]) / total2 : 0.5 }
        run += lens[k - 1]
      }
    }
    if (!best) {
      missed++
      continue
    }
    const s = segs[best.i].s
    const ja = m.nodes.get(s.a)?.kind === 'junction'
    const jb = m.nodes.get(s.b)?.kind === 'junction'
    if (ja && jb) {
      add(s.a, p.usage * (1 - best.f))
      add(s.b, p.usage * best.f)
    } else if (ja || jb) add(ja ? s.a : s.b, p.usage)
    else {
      missed++
      continue
    }
    assigned++
    total += p.usage
  }
  return { byNode, assigned, missed, total }
}

/** A typical residential day (24 hourly multipliers averaging 1). */
export const RESIDENTIAL = [0.5, 0.45, 0.42, 0.42, 0.5, 0.75, 1.15, 1.45, 1.35, 1.15, 1.05, 1.0, 1.0, 0.95, 0.92, 0.95, 1.05, 1.25, 1.45, 1.4, 1.25, 1.05, 0.8, 0.62]

/**
 * Write the allocation into [JUNCTIONS]: base demand (in model units, cfs
 * converted) times `growth`, replacing or adding to what's there, and the
 * pattern when given. Adds the pattern to [PATTERNS] if it's RESIDENTIAL's name
 * and missing.
 */
export function applyDemands(text: string, m: EpModel, a: Allocation, opt: { replace: boolean; growth: number; pattern: string; units: string; addPattern?: { id: string; values: number[] } }): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  let sec = ''
  let patternsAt = -1
  let hasPattern = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(line)
    if (h) {
      sec = h[1].toUpperCase()
      if (sec === 'PATTERNS') patternsAt = i
      continue
    }
    if (sec === 'PATTERNS' && opt.addPattern && line.split(';')[0].trim().split(/\s+/)[0] === opt.addPattern.id) hasPattern = true
    if (sec !== 'JUNCTIONS') continue
    const semi = line.indexOf(';')
    const body = semi >= 0 ? line.slice(0, semi) : line
    const t = body.trim().split(/\s+/)
    if (!t[0] || !m.nodes.has(t[0])) continue
    const q = a.byNode.get(t[0])
    if (q == null && !opt.replace) continue
    const old = Number(t[2] ?? 0) || 0
    const add = cfsToModel((q ?? 0) * opt.growth, opt.units)
    const v = opt.replace ? add : old + add
    while (t.length < 3) t.push('0')
    t[2] = String(Number(v.toPrecision(6)))
    if (opt.pattern && q != null) {
      while (t.length < 4) t.push('')
      t[3] = opt.pattern
    }
    lines[i] = ` ${t.join('\t')}\t${semi >= 0 ? line.slice(semi) : ';'}`
  }
  if (opt.addPattern && !hasPattern) {
    const rows: string[] = []
    const v = opt.addPattern.values
    for (let i = 0; i < v.length; i += 6) rows.push(` ${opt.addPattern.id}\t${v.slice(i, i + 6).join('\t')}`)
    if (patternsAt >= 0) {
      let i = patternsAt + 1
      while (i < lines.length && !/^\s*\[/.test(lines[i])) i++
      while (i > patternsAt + 1 && !lines[i - 1].trim()) i--
      lines.splice(i, 0, ...rows)
    } else {
      let end = lines.findIndex((l) => /^\s*\[END\]/i.test(l))
      if (end < 0) end = lines.length
      lines.splice(end, 0, '[PATTERNS]', ...rows, '')
    }
  }
  return lines.join(eol)
}

/** Points (and polygon centroids) from GeoJSON, with a usage field or a rate per point. */
export function loadPoints(fc: GeoJSON.FeatureCollection, field: string, unit: UsageUnit, perPoint: number): LoadPoint[] {
  const out: LoadPoint[] = []
  for (const f of fc.features) {
    const g = f.geometry
    let at: [number, number] | null = null
    if (g?.type === 'Point') at = [g.coordinates[0], g.coordinates[1]]
    else if (g?.type === 'Polygon' || g?.type === 'MultiPolygon') {
      const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0]
      const n = ring.length - 1 || 1
      let x = 0
      let y = 0
      for (let i = 0; i < n; i++) {
        x += ring[i][0]
        y += ring[i][1]
      }
      at = [x / n, y / n]
    }
    if (!at) continue
    const raw = field ? Number((f.properties ?? {})[field]) : NaN
    const usage = field ? (Number.isFinite(raw) && raw > 0 ? toCfs(raw, unit) : 0) : toCfs(perPoint, unit)
    if (usage > 0) out.push({ at, usage })
  }
  return out
}
