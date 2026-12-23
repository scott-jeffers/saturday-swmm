/**
 * Roads on the 2D mesh, the page's part: the road list Settings → 2D meshing keeps, and
 * roads read from map layers (centerlines, and pavement outlines when there are any). Laying
 * them out as strips of quads is the backend's job in both apps (backend/app/services/roads.py;
 * Saturday-SWMM Online runs it in the page).
 */
import type { FeatureCollection, Position } from 'geojson'
import { distToLine, length, oriented, offset, pointInRing, pts, resample, ring, type XY } from './riverChannels'

/** A road as the API takes it (MeshGenerateRequest.roads): both pavement edges, or a centerline and a width. */
export interface RoadSpec {
  name?: string
  left?: number[][] | null
  right?: number[][] | null
  centerline?: number[][] | null
  width?: number | null
  mannings_n?: number
  across?: number
  /** Curb above the gutter, model length units; null = 0.5 ft (0.15 m), 0 = no curbs. */
  curb_height?: number | null
  /** Fall from the crown to the gutters; 0 keeps the DEM's cross-section. */
  cross_slope?: number
  grade?: number
}

/** What every road in the mesh shares. */
export type RoadSettings = { across: number; curbHeight: number | null; crossSlope: number; mannings: number }
export const DEFAULT_ROAD_SETTINGS: RoadSettings = { across: 4, curbHeight: null, crossSlope: 0.02, mannings: 0.016 }

/** Project units per foot, and the width a drawn centerline gets: 30 ft, or 9 m. */
export const roadUnits = (mPerUnit: number) => ({ ft: 0.3048 / mPerUnit, width: mPerUnit < 0.9 ? 30 : 9 })

/** The roads as the mesh request sends them. */
export const roadRequest = (roads: RoadSpec[], s: RoadSettings): RoadSpec[] =>
  roads.map((r) => ({ ...r, across: s.across, curb_height: s.curbHeight, cross_slope: s.crossSlope, mannings_n: s.mannings }))

function edgesOf(r: RoadSpec): [XY[], XY[]] | null {
  if (r.left && r.right && r.left.length >= 2 && r.right.length >= 2) return oriented(pts(r.left), pts(r.right))
  const c = pts(r.centerline ?? [])
  const w = Number(r.width ?? 0)
  return c.length >= 2 && w > 0 ? [offset(c, w / 2), offset(c, -w / 2)] : null
}

/** Outlines of the roads (project CRS), for the map. */
export function roadOutlines(roads: RoadSpec[]): { name: string; ring: XY[] }[] {
  return roads.flatMap((r, i) => {
    const e = edgesOf(r)
    return e ? [{ name: r.name || `Road ${i + 1}`, ring: ring(...e) }] : []
  })
}

/** A road's width for the list: as given, or the average between its edges. */
export function roadWidth(r: RoadSpec): number {
  const e = edgesOf(r)
  if (!r.left?.length) return Number(r.width ?? 0)
  if (!e) return 0
  const p = resample(e[0], 9)
  return p.reduce((s, q) => s + distToLine(q[0], q[1], e[1]), 0) / p.length
}

// ------------------------------------------------------------------ from map layers
export type RoadLine = { name: string; line: XY[] }

const heading = (line: XY[], end: 0 | 1): XY => {
  const l = end === 0 ? [...line].reverse() : line
  const a = l[l.length - 2]!, b = l[l.length - 1]!
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
}

/**
 * Centerline pieces joined into streets. Road layers break at every intersection and pieces
 * run either way; two that meet end to end join when they share a name and carry on roughly
 * straight (within 60 degrees), the straightest first.
 */
export function chainRoads(pieces: RoadLine[], tol: number): RoadLine[] {
  const left = pieces.filter((p) => p.line.length >= 2).map((p) => ({ ...p, line: [...p.line] }))
  const out: RoadLine[] = []
  const near = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol
  while (left.length) {
    const cur = left.shift()!
    for (const end of [1, 0] as const) {
      for (;;) {
        const tip = end ? cur.line[cur.line.length - 1]! : cur.line[0]!
        const h = heading(cur.line, end)
        let best = -1, bestDot = 0.5, flip = false
        left.forEach((o, i) => {
          if (o.name !== cur.name) return
          for (const e of [0, 1] as const) {
            if (!near(tip, e ? o.line[o.line.length - 1]! : o.line[0]!)) continue
            const v = heading(o.line, e)
            const dot = -(h[0] * v[0] + h[1] * v[1])
            if (dot > bestDot) {
              best = i
              bestDot = dot
              flip = e === end
            }
          }
        })
        if (best < 0) break
        const o = left.splice(best, 1)[0]!
        const l = flip ? [...o.line].reverse() : o.line
        cur.line = end ? [...cur.line, ...l.slice(1)] : [...l.slice(0, -1), ...cur.line]
      }
    }
    out.push(cur)
  }
  return out
}

/** The parts of a line inside a ring (points added so none is further than `step` apart). */
export function clipLine(line: XY[], area: XY[], step: number): XY[][] {
  const out: XY[][] = []
  let run: XY[] = []
  const flush = () => {
    if (run.length >= 2) out.push(run)
    run = []
  }
  const add = (p: XY) => (pointInRing(p[0], p[1], area) ? run.push(p) : flush())
  line.forEach((b, i) => {
    if (i) {
      const a = line[i - 1]!
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
      for (let k = 1; k < n; k++) add([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
    }
    add(b)
  })
  flush()
  return out
}

/** A pavement polygon: its rings and bounding box. */
export type Pavement = { rings: XY[][]; box: [number, number, number, number] }

export function pavement(rings: XY[][]): Pavement {
  const b: Pavement['box'] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of rings[0] ?? []) {
    b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y)
  }
  return { rings, box: b }
}

/** The stretch of pavement across a road at `p`: how far it runs along `n` each way, or null. */
function acrossPavement(p: XY, n: XY, reach: number, joint: number, off: number, polys: Pavement[]): [number, number] | null {
  const spans: [number, number][] = []
  for (const { rings, box } of polys) {
    if (p[0] + reach < box[0] || p[0] - reach > box[2] || p[1] + reach < box[1] || p[1] - reach > box[3]) continue
    const hits: number[] = []
    for (const r of rings)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const a = r[j]!, b = r[i]!
        const da = (a[0] - p[0]) * n[1] - (a[1] - p[1]) * n[0], db = (b[0] - p[0]) * n[1] - (b[1] - p[1]) * n[0]
        if (da > 0 === db > 0) continue
        const f = da / (da - db)
        hits.push((a[0] + f * (b[0] - a[0]) - p[0]) * n[0] + (a[1] + f * (b[1] - a[1]) - p[1]) * n[1])
      }
    hits.sort((x, y) => x - y)
    for (let i = 0; i + 1 < hits.length; i += 2) spans.push([hits[i]!, hits[i + 1]!])
  }
  // Pavement mapped in pieces: spans that touch are one.
  spans.sort((x, y) => x[0] - y[0])
  const merged: [number, number][] = []
  for (const s of spans) {
    const l = merged[merged.length - 1]
    if (l && s[0] <= l[1] + joint) l[1] = Math.max(l[1], s[1])
    else merged.push([s[0], s[1]])
  }
  const s = merged.find(([a, b]) => a <= off && b >= -off)
  // Pavement running on past the reach is a parking lot or a road crossing, not this road's width.
  return s && s[0] > -reach && s[1] < reach ? s : null
}

const smooth = (v: number[], half: number) =>
  v.map((_, i) => {
    const h = Math.min(half, i, v.length - 1 - i)
    let s = 0
    for (let k = i - h; k <= i + h; k++) s += v[k]!
    return s / (2 * h + 1)
  })

/**
 * A road's pavement edges, read square across its centerline every 10 ft. Stretches where the
 * pavement flares (turn lanes, bulbs) are left out, and a lasting change of width starts a new
 * stretch. Where one of the `others` (streets' centerlines) meets the road it runs on through
 * the flare, up to 120 ft each side, so the mesher can draw the corner. `ft` is project units
 * per foot.
 */
export function edgesFromPavement(line: XY[], polys: Pavement[], ft: number, others: XY[][] = []): { left: XY[]; right: XY[] }[] {
  const step = 10 * ft
  const n = Math.floor(length(line) / step) + 1
  if (n < 6) return []
  const raw = resample(line, n)
  const cx = smooth(raw.map((p) => p[0]), 2), cy = smooth(raw.map((p) => p[1]), 2)
  const c = raw.map((_, i) => [cx[i]!, cy[i]!] as XY)
  const normal = c.map((_, i) => {
    const a = c[Math.max(0, i - 1)]!, b = c[Math.min(n - 1, i + 1)]!
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d] as XY
  })
  const span = c.map((p, i) => acrossPavement(p, normal[i]!, 70 * ft, 0.5 * ft, 4 * ft, polys))
  const width = span.map((s) => (s ? s[1] - s[0] : NaN))
  const known = width.filter(Number.isFinite).sort((a, b) => a - b)
  if (known.length < 4) return []
  // The road proper is its narrower third: flares only ever widen it.
  const usual = known[Math.floor(0.35 * (known.length - 1))]!
  const good = width.map((w) => w > 10 * ft && w < 1.35 * usual)
  // Steady stretches: first and last station, and how far the pavement runs left and right.
  const runs: { k: number; e: number; hi: number[]; lo: number[] }[] = []
  for (let k = 0; k < n; k++) {
    if (!good[k]) continue
    let e = k
    while (e + 1 < n && good[e + 1] && Math.abs(width[e + 1]! - width[e]!) < 6 * ft) e++
    if ((e - k) * step >= 40 * ft) {
      const at = Array.from({ length: e - k + 1 }, (_, i) => k + i)
      runs.push({ k, e, hi: smooth(at.map((i) => span[i]![1]), 3), lo: smooth(at.map((i) => span[i]![0]), 3) })
    }
    k = e
  }
  const [bx0, by0, bx1, by1] = pavement([c]).box
  const pad = 10 * ft
  const cross = others.filter((l) => {
    const b = pavement([l]).box
    return b[0] < bx1 + pad && b[2] > bx0 - pad && b[1] < by1 + pad && b[3] > by0 - pad
  })
  /** The stations from `a` to `b` where another street meets this one. */
  const meets = (a: number, b: number) => {
    const at: number[] = []
    for (let i = Math.max(0, a); i <= Math.min(n - 1, b); i++) if (cross.some((l) => distToLine(c[i]![0], c[i]![1], l) < pad)) at.push(i)
    return at
  }
  const far = Math.round((120 * ft) / step)
  const joined: typeof runs = []
  for (const r of runs) {
    const p = joined[joined.length - 1]
    const at = p ? meets(p.e, r.k) : []
    if (p && at.length && at[0]! - p.e <= far && r.k - at[at.length - 1]! <= far) {
      for (const d of ['hi', 'lo'] as const) {
        const a = p[d][p[d].length - 1]!, b = r[d][0]!
        for (let i = p.e + 1; i < r.k; i++) p[d].push(a + ((b - a) * (i - p.e)) / (r.k - p.e))
        p[d].push(...r[d])
      }
      p.e = r.e
    } else joined.push(r)
  }
  // A street that ends on another runs on to it.
  const first = joined[0], last = joined[joined.length - 1]
  if (first && first.k <= far && meets(0, 1).length) {
    for (const d of ['hi', 'lo'] as const) first[d].unshift(...Array<number>(first.k).fill(first[d][0]!))
    first.k = 0
  }
  if (last && n - 1 - last.e <= far && meets(n - 2, n - 1).length) {
    for (const d of ['hi', 'lo'] as const) last[d].push(...Array<number>(n - 1 - last.e).fill(last[d][last[d].length - 1]!))
    last.e = n - 1
  }
  return joined.map((r) => {
    const edge = (d: number[]) => d.map((v, j) => [c[r.k + j]![0] + normal[r.k + j]![0] * v, c[r.k + j]![1] + normal[r.k + j]![1] * v] as XY)
    return { left: edge(r.hi), right: edge(r.lo) }
  })
}

/** The field that most looks like a street name, from a layer's features. */
export function nameField(fc: FeatureCollection): string | null {
  const keys = new Set(fc.features.slice(0, 200).flatMap((f) => Object.keys(f.properties ?? {})))
  for (const re of [/^(full_?name|road_?name|street_?name|st_?name|rd_?name|name)$/i, /(road|street|st|full).*name/i, /name/i])
    for (const k of keys) if (re.test(k)) return k
  return null
}

/** Fields that sort features into a few kinds, with their values (for "only where CLASS is Road"). */
export function kindFields(fc: FeatureCollection): { field: string; values: string[] }[] {
  const seen = new Map<string, Set<string>>()
  for (const f of fc.features)
    for (const [k, v] of Object.entries(f.properties ?? {}))
      if (typeof v === 'string' && v) {
        const s = seen.get(k) ?? seen.set(k, new Set()).get(k)!
        if (s.size <= 40) s.add(v)
      }
  return [...seen].filter(([, s]) => s.size >= 2 && s.size <= 40).map(([field, s]) => ({ field, values: [...s].sort() }))
}

/** The kind that means pavement, when a layer has one (an impervious-surface layer's CLASS = Road). */
export function pavementKind(kinds: { field: string; values: string[] }[]): { field: string; value: string } | null {
  for (const k of kinds) {
    const v = k.values.find((x) => /^(paved )?(roads?|roadways?|streets?)\b/i.test(x))
    if (v) return { field: k.field, value: v }
  }
  return null
}

export const linesOf = (fc: FeatureCollection, name: string | null): RoadLine[] =>
  fc.features.flatMap((f) => {
    const g = f.geometry
    const ls: Position[][] = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : []
    const v = name ? f.properties?.[name] : null
    return ls.map((l) => ({ name: v == null ? '' : String(v).trim(), line: pts(l) }))
  })

export const pavementsOf = (fc: FeatureCollection, only: { field: string; value: string } | null): Pavement[] =>
  fc.features.flatMap((f) => {
    if (only && String(f.properties?.[only.field] ?? '') !== only.value) return []
    const g = f.geometry
    const ps: Position[][][] = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []
    return ps.map((p) => pavement(p.map((r) => pts(r))))
  })

/**
 * Roads for the mesh from a centerline layer, inside the 2D area: with their pavement's own
 * edges when a pavement layer is given, else a set width. Layers come in the project's CRS.
 */
export function roadsFromLayers(o: {
  area: XY[]
  lines: RoadLine[]
  pavements: Pavement[] | null
  width: number
  ft: number
}): { roads: RoadSpec[]; notes: string[] } {
  const { area, ft } = o
  const streets = chainRoads(o.lines, 0.5 * ft).flatMap((s) => clipLine(s.line, area, 10 * ft).map((line) => ({ name: s.name, line })))
  const found = streets.filter((s) => length(s.line) >= 40 * ft)
  if (!found.length) return { roads: [], notes: ['That layer has no road lines in the 2D area.'] }
  const roads: RoadSpec[] = []
  const count = new Map<string, number>()
  const add = (name: string, r: RoadSpec) => {
    const base = name || 'Road'
    const i = (count.get(base) ?? 0) + 1
    count.set(base, i)
    roads.push({ name: i > 1 || !name ? `${base} ${i}` : base, ...r })
  }
  const round = (l: XY[]) => l.map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)])
  let bare = 0
  const near = o.pavements ? inBox(o.pavements, area, 70 * ft) : null
  for (const s of found) {
    if (!near) {
      add(s.name, { centerline: round(s.line), width: o.width })
      continue
    }
    const parts = edgesFromPavement(s.line, near, ft, found.filter((q) => q !== s).map((q) => q.line))
    if (!parts.length) bare++
    for (const p of parts) add(s.name, { left: round(p.left), right: round(p.right) })
  }
  const notes = near ? ['Turn lanes and cul-de-sac bulbs stay ordinary mesh.'] : []
  if (bare) notes.push(`${bare} of ${found.length} streets show no steady stretch of pavement in that layer and were left out.`)
  return { roads, notes }
}

function inBox(polys: Pavement[], area: XY[], pad: number): Pavement[] {
  const a = pavement([area]).box
  return polys.filter(({ box: b }) => b[0] <= a[2] + pad && b[2] >= a[0] - pad && b[1] <= a[3] + pad && b[3] >= a[1] - pad)
}
