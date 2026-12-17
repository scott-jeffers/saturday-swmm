/**
 * Build a network from lines on a map: pipes from a GIS file or from the
 * streets in view. Line ends, and vertices that two lines share, become
 * junctions (snapped within a tolerance, and onto the model's own nodes);
 * every other vertex stays a pipe bend. Lengths are measured on the ground
 * (geodesic), so they don't depend on the model's coordinate units.
 */
import { formatLine, metresBetween } from './edit'
import type { EpModel, XY } from './inp'

export type LngLat = [number, number]
export type GisLine = { coords: LngLat[]; props: Record<string, unknown> }

export type BuildOptions = {
  /** Snap distance in metres. */
  snapM: number
  us: boolean
  diameterField?: string
  /** What the diameter field is in. */
  diameterUnit?: 'in' | 'mm' | 'ft' | 'm'
  materialField?: string
  /** Defaults: inches (US) or mm. */
  diameter: number
  roughness: number
}

export type Built = {
  junctions: { id: string; at: LngLat }[]
  pipes: { id: string; from: string; to: string; bends: LngLat[]; length: number; diameter: number; roughness: number }[]
  /** Lines dropped: zero length after snapping, or fewer than two points. */
  skipped: number
}

/** Hazen-Williams C by material, for common names and codes. */
const C_BY_MATERIAL: [RegExp, number][] = [
  [/pvc|hdpe|pe\b|poly|plastic|c900|c905/i, 150],
  [/ductile|\bdi\b|\bdip\b/i, 130],
  [/cast|\bci\b|\bcip\b/i, 100],
  [/asbestos|\bac\b|transite/i, 140],
  [/steel|\bst\b|galv/i, 120],
  [/copper|\bcu\b/i, 140],
  [/concrete|\brcp\b|pccp|\bcpp\b/i, 120],
]

export function roughnessFor(material: unknown, fallback: number): number {
  const s = String(material ?? '').trim()
  if (!s) return fallback
  for (const [re, c] of C_BY_MATERIAL) if (re.test(s)) return c
  return fallback
}

/** Best guesses at which fields hold the diameter and material. */
export function guessFields(fields: string[]): { diameter?: string; material?: string } {
  const pick = (re: RegExp) => fields.find((f) => re.test(f))
  return { diameter: pick(/^(diam|diameter|dia|size|pipe_?size|nom_?dia|pipedia)/i) ?? pick(/diam|size/i), material: pick(/^(mat|material|pipe_?mat|matl)/i) ?? pick(/mat/i) }
}

/** The UTM zone (WGS 84) for a place: metres, good to well under 0.1% within the zone. */
export function utmFor([lng, lat]: LngLat): string {
  const zone = Math.min(60, Math.max(1, Math.floor((lng + 180) / 6) + 1))
  return `EPSG:${lat >= 0 ? 326 : 327}${String(zone).padStart(2, '0')}`
}

function toModelDiameter(v: number, unit: BuildOptions['diameterUnit'], us: boolean): number {
  const mm = unit === 'in' ? v * 25.4 : unit === 'ft' ? v * 304.8 : unit === 'm' ? v * 1000 : v
  return us ? Math.round((mm / 25.4) * 100) / 100 : Math.round(mm * 10) / 10
}

/**
 * Turn lines into junctions and pipes. `existing` gives the model's nodes in
 * longitude/latitude so new lines connect to them; their IDs are reused.
 */
export function buildNetwork(lines: GisLine[], opt: BuildOptions, existing: { id: string; at: LngLat }[] = [], taken: Set<string> = new Set()): Built {
  // Snap points on a grid of cells one snap distance wide (in degrees near the data).
  const first = lines.find((l) => l.coords.length)?.coords[0] ?? existing[0]?.at ?? [0, 0]
  const mPerDegLat = 111320
  const mPerDegLng = 111320 * Math.cos((first[1] * Math.PI) / 180)
  const snap = Math.max(opt.snapM, 0.01)
  const cell = (p: LngLat) => [Math.floor((p[0] * mPerDegLng) / snap), Math.floor((p[1] * mPerDegLat) / snap)]
  const grid = new Map<string, number[]>()
  const pts: { at: LngLat; id?: string; uses: number; end: boolean }[] = []
  const near = (p: LngLat): number => {
    const [cx, cy] = cell(p)
    let best = -1
    let bd = snap
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const k of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          const d = metresBetween(p, pts[k].at)
          if (d <= bd) {
            bd = d
            best = k
          }
        }
    return best
  }
  const add = (p: LngLat, id?: string): number => {
    const k = pts.length
    pts.push({ at: p, id, uses: 0, end: false })
    const [cx, cy] = cell(p)
    const key = `${cx},${cy}`
    grid.set(key, [...(grid.get(key) ?? []), k])
    return k
  }
  for (const e of existing) add(e.at, e.id)
  const nExisting = pts.length

  // Each line as point indices; a vertex counts once per line that uses it.
  const clean = lines.filter((l) => l.coords.length >= 2)
  const idx = clean.map((l) =>
    l.coords.map((c, i) => {
      let k = near(c)
      if (k < 0) k = add(c)
      if (i === 0 || i === l.coords.length - 1) pts[k].end = true
      return k
    }),
  )
  idx.forEach((ks) => new Set(ks).forEach((k) => pts[k].uses++))
  // A ring (a loop street) needs a node part way round, or it would be a pipe from a node to itself.
  idx.forEach((ks) => ks.length > 3 && ks[0] === ks[ks.length - 1] && (pts[ks[Math.floor(ks.length / 2)]].end = true))

  const isNode = (k: number) => k < nExisting || pts[k].end || pts[k].uses > 1
  const ids = new Set([...taken, ...existing.map((e) => e.id)])
  let jn = 1
  let pn = 1
  const nextJ = () => {
    while (ids.has(`J${jn}`)) jn++
    ids.add(`J${jn}`)
    return `J${jn}`
  }
  const nextP = () => {
    while (ids.has(`P${pn}`)) pn++
    ids.add(`P${pn}`)
    return `P${pn}`
  }
  const built: Built = { junctions: [], pipes: [], skipped: lines.length - clean.length }
  const nodeId = (k: number) => {
    if (!pts[k].id) {
      pts[k].id = nextJ()
      built.junctions.push({ id: pts[k].id!, at: pts[k].at })
    }
    return pts[k].id!
  }
  const seen = new Set<string>()
  clean.forEach((l, li) => {
    const ks = idx[li]
    const raw = opt.diameterField ? Number(l.props[opt.diameterField]) : NaN
    const diameter = Number.isFinite(raw) && raw > 0 ? toModelDiameter(raw, opt.diameterUnit, opt.us) : opt.diameter
    const roughness = opt.materialField ? roughnessFor(l.props[opt.materialField], opt.roughness) : opt.roughness
    let start = 0
    for (let i = 1; i < ks.length; i++) {
      if (!isNode(ks[i]) && i < ks.length - 1) continue
      const run = ks.slice(start, i + 1).filter((k, j, a) => j === 0 || k !== a[j - 1])
      start = i
      if (run.length < 2 || run[0] === run[run.length - 1]) {
        built.skipped++
        continue
      }
      const a = nodeId(run[0])
      const b = nodeId(run[run.length - 1])
      // The same two nodes joined along the same path twice (duplicate lines).
      const key = `${run.join(',')}`
      const rev = `${[...run].reverse().join(',')}`
      if (seen.has(key) || seen.has(rev)) continue
      seen.add(key)
      let m = 0
      for (let j = 1; j < run.length; j++) m += metresBetween(pts[run[j - 1]].at, pts[run[j]].at)
      built.pipes.push({
        id: nextP(),
        from: a,
        to: b,
        bends: run.slice(1, -1).map((k) => pts[k].at),
        length: Math.max(0.1, Math.round((opt.us ? m * 3.28084 : m) * 10) / 10),
        diameter,
        roughness,
      })
    }
  })
  return built
}

const SEC = /^\s*\[([A-Za-z_]+)\]/

/** Add many lines to sections at once (in one pass, unlike appendLine per line). */
function appendBlocks(text: string, blocks: Record<string, string[]>): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  for (const [sec, add] of Object.entries(blocks)) {
    if (!add.length) continue
    let start = -1
    for (let i = 0; i < lines.length; i++) if (SEC.exec(lines[i])?.[1].toUpperCase() === sec) start = i
    if (start < 0) {
      let end = lines.findIndex((l) => SEC.exec(l)?.[1].toUpperCase() === 'END')
      if (end < 0) end = lines.length
      lines.splice(end, 0, `[${sec}]`, ...add, '')
      continue
    }
    let i = start + 1
    while (i < lines.length && !SEC.test(lines[i])) i++
    while (i > start + 1 && !lines[i - 1].trim()) i--
    lines.splice(i, 0, ...add)
  }
  return lines.join(eol)
}

const num = (v: number) => String(Number(v.toPrecision(8)))
const coord = (v: number) => v.toFixed(Math.abs(v) < 400 ? 7 : 3)

/** Write the built junctions and pipes into the model's text. `elevation(at)` gives each junction's ground. */
export function applyBuilt(text: string, b: Built, toXY: (ll: LngLat) => XY, elevation: (at: LngLat) => number): string {
  const J: string[] = []
  const C: string[] = []
  const P: string[] = []
  const V: string[] = []
  for (const j of b.junctions) {
    const z = elevation(j.at)
    J.push(formatLine([j.id, num(Number.isFinite(z) ? Math.round(z * 100) / 100 : 0), '0']))
    const xy = toXY(j.at)
    C.push(formatLine([j.id, coord(xy[0]), coord(xy[1])], ''))
  }
  for (const p of b.pipes) {
    P.push(formatLine([p.id, p.from, p.to, num(p.length), num(p.diameter), num(p.roughness), '0', 'Open']))
    for (const at of p.bends) {
      const xy = toXY(at)
      V.push(formatLine([p.id, coord(xy[0]), coord(xy[1])], ''))
    }
  }
  return appendBlocks(text, { JUNCTIONS: J, PIPES: P, COORDINATES: C, VERTICES: V })
}

/** An empty model to build into: Hazen-Williams, cfs (US) or L/s, a 24-hour run. */
export function blankModel(title: string, us: boolean): string {
  return [
    '[TITLE]',
    title,
    '',
    '[JUNCTIONS]',
    ';ID              \tElev        \tDemand      \tPattern',
    '',
    '[RESERVOIRS]',
    ';ID              \tHead        \tPattern',
    '',
    '[TANKS]',
    ';ID              \tElevation   \tInitLevel   \tMinLevel    \tMaxLevel    \tDiameter    \tMinVol      \tVolCurve',
    '',
    '[PIPES]',
    ';ID              \tNode1       \tNode2       \tLength      \tDiameter    \tRoughness   \tMinorLoss   \tStatus',
    '',
    '[PUMPS]',
    '',
    '[VALVES]',
    '',
    '[PATTERNS]',
    '',
    '[CURVES]',
    '',
    '[TIMES]',
    ' Duration           \t24:00',
    ' Hydraulic Timestep \t1:00',
    ' Quality Timestep   \t0:05',
    ' Pattern Timestep   \t1:00',
    ' Report Timestep    \t1:00',
    ' Report Start       \t0:00',
    ' Start ClockTime    \t12 am',
    '',
    '[OPTIONS]',
    ` Units              \t${us ? 'CFS' : 'LPS'}`,
    ' Headloss           \tH-W',
    ' Trials             \t40',
    ' Accuracy           \t0.001',
    ' Quality            \tNONE',
    '',
    '[COORDINATES]',
    '',
    '[VERTICES]',
    '',
    '[END]',
    '',
  ].join('\n')
}

/** Model nodes in longitude/latitude (for snapping new lines onto them). */
export function nodesLngLat(model: EpModel, to: (xy: XY) => LngLat): { id: string; at: LngLat }[] {
  return [...model.coords.entries()].map(([id, xy]) => ({ id, at: to(xy) }))
}

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']

/** Streets in a box from OpenStreetMap (Overpass), as lines. Driveways, paths and motorways are left out. */
export async function fetchStreets(box: { west: number; south: number; east: number; north: number }, signal?: AbortSignal): Promise<GisLine[]> {
  const q = `[out:json][timeout:25];way["highway"~"^(residential|tertiary|secondary|primary|unclassified|living_street|trunk|tertiary_link|secondary_link|primary_link)$"](${box.south},${box.west},${box.north},${box.east});out geom;`
  let r: Response | null = null
  let why = ''
  // The main Overpass server, then a public mirror if it's busy.
  for (const url of OVERPASS) {
    try {
      r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal })
      if (r.ok) break
      why = String(r.status)
    } catch (e) {
      if (signal?.aborted) throw e
      why = (e as Error).message
    }
    r = null
  }
  if (!r) throw new Error(`OpenStreetMap didn’t answer (${why}). Try again in a minute.`)
  const j = (await r.json()) as { elements: { type: string; geometry?: { lat: number; lon: number }[]; tags?: Record<string, string> }[] }
  return j.elements.filter((e) => e.type === 'way' && e.geometry && e.geometry.length >= 2).map((e) => ({ coords: e.geometry!.map((g) => [g.lon, g.lat] as LngLat), props: { name: e.tags?.name ?? '', highway: e.tags?.highway ?? '' } }))
}

/** Lines from GeoJSON features (LineString and MultiLineString). */
export function linesFrom(fc: GeoJSON.FeatureCollection): GisLine[] {
  const out: GisLine[] = []
  for (const f of fc.features) {
    const g = f.geometry
    const props = (f.properties ?? {}) as Record<string, unknown>
    if (g?.type === 'LineString') out.push({ coords: g.coordinates.map((c) => [c[0], c[1]] as LngLat), props })
    else if (g?.type === 'MultiLineString') for (const part of g.coordinates) out.push({ coords: part.map((c) => [c[0], c[1]] as LngLat), props })
  }
  return out
}
