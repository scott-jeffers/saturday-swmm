/**
 * SWMM [TRANSECTS] (irregular channel cross-sections, HEC-2 style) as plain
 * objects and back, the hydraulics of one at a given depth, and the conduits
 * that use each one through [XSECTIONS] (shape IRREGULAR).
 *
 * The section is read as text:
 *   NC  Nleft Nright Nchannel                  Manning's n; carries over to later transects
 *   X1  Name Nsta Xleft Xright 0 0 0 Lfactor Wfactor Eoffset
 *   GR  Elev Station Elev Station …            five pairs to a line
 * `;` lines above a transect are its description.
 *
 * Values stay as strings while editing so a half-typed number isn't lost.
 */
import type { Row } from './seriesData'

export type Transect = {
  name: string
  desc?: string
  /** Manning's n of the left overbank, right overbank and main channel. */
  nLeft: string
  nRight: string
  nChannel: string
  /** Stations that end the left and right overbanks ("0" = no overbank). */
  xLeft: string
  xRight: string
  /** Meander modifier: main channel length ÷ conduit length ("0" = not used). */
  lFactor: string
  /** Station spacing multiplier ("0" or "1" = as given). */
  wFactor: string
  /** Added to every elevation. */
  eOffset: string
  /** [station, elevation], left to right looking downstream. */
  points: [string, string][]
}

/** SWMM stops with more stations than this. */
export const MAX_STATIONS = 1500
export const DEFAULT_HEADER = ';;Transect Data in HEC-2 format'

const num = (s: string | undefined) => {
  const v = Number(String(s ?? '').trim())
  return String(s ?? '').trim() !== '' && Number.isFinite(v) ? v : null
}
const up = (s: string) => s.toUpperCase()
const unq = (v: string) => v.replace(/^"(.*)"$/, '$1')

export function newTransect(name: string, nOf: Pick<Transect, 'nLeft' | 'nRight' | 'nChannel'> = { nLeft: '0.08', nRight: '0.08', nChannel: '0.04' }): Transect {
  return { name, ...nOf, xLeft: '0', xRight: '0', lFactor: '0', wFactor: '0', eOffset: '0', points: [] }
}

/** How a transect was written in the file, so an unedited one is written back the same. */
type Source = { lines: string[]; ownNc: boolean; key: string }
const sources = new WeakMap<Transect, Source>()
const keyOf = (t: Transect) => JSON.stringify([t.name, t.desc ?? '', t.nLeft, t.nRight, t.nChannel, t.xLeft, t.xRight, t.lFactor, t.wFactor, t.eOffset, t.points])

/** The section's text (as get_section returns it) → its header lines and transects. */
export function parseTransects(text: string): { header: string[]; list: Transect[] } {
  const header: string[] = []
  const list: Transect[] = []
  let n = { nLeft: '0', nRight: '0', nChannel: '0' }
  let cur: Transect | null = null
  let curLines: string[] = []
  let pending: string[] = []
  let pendingRaw: string[] = []
  let pendingNc = false
  let seenData = false
  const done: { t: Transect; lines: string[]; ownNc: boolean }[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith(';')) {
      if (line.startsWith(';;') && !seenData) header.push(raw.trimEnd())
      else if (!line.startsWith(';;')) {
        pending.push(line.slice(1).trim())
        pendingRaw.push(raw.trimEnd())
      }
      continue
    }
    seenData = true
    const body = line.split(';')[0]!.trim()
    const t = body.split(/\s+/).map(unq)
    const kw = up(t[0] ?? '')
    if (kw === 'NC') {
      n = { nLeft: t[1] ?? '0', nRight: t[2] ?? '0', nChannel: t[3] ?? '0' }
      pendingRaw.push(raw.trimEnd())
      pendingNc = true
      cur = null
    } else if (kw === 'X1' && t[1]) {
      cur = {
        name: t[1],
        ...n,
        xLeft: t[3] ?? '0',
        xRight: t[4] ?? '0',
        lFactor: t[8] ?? '0',
        wFactor: t[9] ?? '0',
        eOffset: t[10] ?? '0',
        points: [],
        ...(pending.length ? { desc: pending.join('\n') } : {}),
      }
      curLines = [...pendingRaw, raw.trimEnd()]
      done.push({ t: cur, lines: curLines, ownNc: pendingNc })
      pending = []
      pendingRaw = []
      pendingNc = false
      list.push(cur)
    } else if (kw === 'GR' && cur) {
      for (let i = 1; i + 1 < t.length; i += 2) cur.points.push([t[i + 1]!, t[i]!])
      curLines.push(raw.trimEnd())
    }
  }
  for (const d of done) sources.set(d.t, { lines: d.lines, ownNc: d.ownNc, key: keyOf(d.t) })
  return { header, list }
}

/** Transects → section text, as EPA SWMM writes it. Transects not edited since they were read keep their lines. */
export function serializeTransects(list: Transect[], header?: string[]): string {
  // A section that had no header keeps none; a new one gets EPA SWMM's.
  const out: string[] = [...(header ?? [DEFAULT_HEADER])]
  const z = (s: string) => (s.trim() === '' ? '0' : s.trim())
  let lastNc: string | null = null
  list.forEach((t, k) => {
    if (k > 0) out.push('')
    const nc = `${z(t.nLeft)} ${z(t.nRight)} ${z(t.nChannel)}`
    const src = sources.get(t)
    if (src && src.key === keyOf(t)) {
      // Its Manning's n came from an earlier NC line: repeat it if that one changed.
      if (!src.ownNc && lastNc !== nc) out.push(`NC ${nc}`)
      out.push(...src.lines)
      lastNc = nc
      return
    }
    for (const ln of (t.desc ?? '').split(/\r?\n/).filter((x) => x.trim())) out.push(`;${ln}`)
    const pts = cleanPoints(t.points)
    out.push(`NC ${nc}`)
    lastNc = nc
    out.push(`X1 ${t.name} ${pts.length} ${z(t.xLeft)} ${z(t.xRight)} 0.0 0.0 0.0 ${z(t.lFactor)} ${z(t.wFactor)} ${z(t.eOffset)}`)
    for (let i = 0; i < pts.length; i += 5) out.push(`GR ${pts.slice(i, i + 5).map(([s, e]) => `${e} ${s}`).join(' ')}`)
  })
  return out.join('\n')
}

/** Rows with both a station and an elevation. */
export const cleanPoints = (pts: [string, string][]) => pts.map(([s, e]) => [s.trim(), e.trim()] as [string, string]).filter(([s, e]) => s !== '' && e !== '')

// ---------------------------------------------------------------- geometry

export type Pt = { x: number; y: number }

/** Stations and elevations as SWMM uses them: × station modifier, + elevation offset. */
export function shapeOf(t: Transect): Pt[] {
  const w = num(t.wFactor) || 1
  const e = num(t.eOffset) ?? 0
  return cleanPoints(t.points)
    .map(([s, z]) => ({ x: Number(s) * w, y: Number(z) + e }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
}

/** Row indexes whose station isn't a number or goes back from the row above. */
export function badRows(t: Transect): Set<number> {
  const bad = new Set<number>()
  let last = -Infinity
  t.points.forEach(([s, e], i) => {
    if (s.trim() === '' && e.trim() === '') return
    const x = num(s)
    if (x == null || num(e) == null || x < last) bad.add(i)
    if (x != null) last = Math.max(last, x)
  })
  return bad
}

export type Problem = { level: 'error' | 'warn'; text: string }

/** What SWMM would refuse (errors) or what is probably a mistake (warnings). */
export function transectProblems(t: Transect): Problem[] {
  const out: Problem[] = []
  const pts = shapeOf(t)
  const bad = badRows(t)
  if (pts.length < 2) out.push({ level: 'error', text: 'Needs at least two stations.' })
  if (pts.length > MAX_STATIONS) out.push({ level: 'error', text: `SWMM takes at most ${MAX_STATIONS.toLocaleString()} stations.` })
  if (bad.size) out.push({ level: 'error', text: `Stations must increase down the table (${bad.size} row${bad.size === 1 ? '' : 's'}).` })
  for (const [k, label] of [['nChannel', 'channel'], ['nLeft', 'left overbank'], ['nRight', 'right overbank']] as const) {
    const v = num(t[k])
    if (v == null || v < 0) out.push({ level: 'error', text: `Manning's n for the ${label} must be a number.` })
    else if (k === 'nChannel' && v === 0) out.push({ level: 'error', text: "The channel's Manning's n can't be 0." })
  }
  if (pts.length >= 2) {
    const ys = pts.map((p) => p.y)
    if (Math.max(...ys) <= Math.min(...ys)) out.push({ level: 'error', text: 'The section is flat: it has no depth.' })
    const stations = new Set(cleanPoints(t.points).map(([s]) => Number(s)))
    for (const [k, label] of [['xLeft', 'left'], ['xRight', 'right']] as const) {
      const v = num(t[k])
      if (v == null) out.push({ level: 'error', text: `The ${label} bank station must be a number.` })
      else if (v !== 0 && !stations.has(v)) out.push({ level: 'warn', text: `The ${label} bank station (${t[k]}) isn't one of the stations.` })
    }
    const l = num(t.xLeft) ?? 0
    const r = num(t.xRight) ?? 0
    if (l && r && l > r) out.push({ level: 'error', text: 'The left bank station is right of the right bank station.' })
  }
  return out
}

export type Hydraulics = { depth: number; area: number; width: number; perimeter: number; radius: number }

/** The section's lowest point, its full depth (SWMM: highest − lowest elevation) and width. */
export function extent(pts: Pt[]) {
  if (pts.length < 2) return null
  const ys = pts.map((p) => p.y)
  const min = Math.min(...ys)
  const max = Math.max(...ys)
  return { min, max, depth: max - min, width: pts[pts.length - 1]!.x - pts[0]!.x, left: pts[0]!.x, right: pts[pts.length - 1]!.x }
}

/**
 * Flow area, top width and wetted perimeter at a depth above the lowest point.
 * Like SWMM, the ends are vertical walls, so water above an end station stops there.
 */
export function hydraulicsAt(pts: Pt[], depth: number): Hydraulics {
  const ex = extent(pts)
  if (!ex || depth <= 0) return { depth: Math.max(0, depth), area: 0, width: 0, perimeter: 0, radius: 0 }
  const wl = ex.min + depth
  let area = 0
  let width = 0
  let perimeter = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    const dx = b.x - a.x
    if (dx < 0) continue
    const da = wl - a.y
    const db = wl - b.y
    if (da <= 0 && db <= 0) continue
    if (da >= 0 && db >= 0) {
      area += ((da + db) / 2) * dx
      width += dx
      perimeter += Math.hypot(dx, b.y - a.y)
    } else {
      // The water line crosses this segment.
      const f = da / (da - db)
      const wet = da > 0 ? f : 1 - f
      const h = da > 0 ? da : db
      area += (h * wet * dx) / 2
      width += wet * dx
      perimeter += wet * Math.hypot(dx, b.y - a.y)
    }
  }
  // Vertical walls at the ends.
  perimeter += Math.max(0, wl - pts[0]!.y) + Math.max(0, wl - pts[pts.length - 1]!.y)
  return { depth, area, width, perimeter, radius: perimeter > 0 ? area / perimeter : 0 }
}

/**
 * The water surface across the section as polygons (one per wetted stretch),
 * for drawing. Each is the ground under the water closed along the water line.
 */
export function waterPolygons(pts: Pt[], wl: number): Pt[][] {
  const out: Pt[][] = []
  let cur: Pt[] = []
  const close = () => {
    if (cur.length >= 2) out.push([...cur, { x: cur[cur.length - 1]!.x, y: wl }, { x: cur[0]!.x, y: wl }])
    cur = []
  }
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!
    const prev = pts[i - 1]
    if (prev && (prev.y < wl) !== (p.y < wl) && prev.y !== p.y) {
      const f = (wl - prev.y) / (p.y - prev.y)
      const x = prev.x + f * (p.x - prev.x)
      if (p.y < wl) cur = [{ x, y: wl }]
      else {
        cur.push({ x, y: wl })
        close()
      }
    }
    if (p.y < wl) {
      if (!cur.length) cur.push({ x: p.x, y: wl })
      cur.push(p)
    }
  }
  if (cur.length) {
    cur.push({ x: pts[pts.length - 1]!.x, y: wl })
    close()
  }
  return out
}

/** Mirror the section: stations run the other way, and the banks and overbank n swap. */
export function flipTransect(t: Transect): Transect {
  const pts = cleanPoints(t.points)
  if (!pts.length) return t
  const xs = pts.map(([s]) => Number(s))
  const lo = Math.min(...xs)
  const hi = Math.max(...xs)
  const m = (v: string) => {
    const x = num(v)
    return x == null || x === 0 ? v : trim(lo + hi - x)
  }
  return {
    ...t,
    nLeft: t.nRight,
    nRight: t.nLeft,
    xLeft: m(t.xRight),
    xRight: m(t.xLeft),
    points: [...pts].reverse().map(([s, e]) => [trim(lo + hi - Number(s)), e]),
  }
}

/** Round to a sensible number of decimals for the file. */
export function trim(v: number, dp = 3): string {
  if (!Number.isFinite(v)) return ''
  return Number(v.toFixed(dp)).toString()
}

/**
 * Bank stations for a section from the DEM: walk out from the lowest point
 * while the ground keeps rising, and stop where it levels off (a slope under
 * a fifth of the steepest bank slope seen) or at the end.
 */
export function guessBanks(pts: Pt[]): { left: number; right: number } | null {
  const ex = extent(pts)
  if (!ex || pts.length < 5) return null
  const lowest = pts.findIndex((p) => p.y === ex.min)
  const walk = (dir: 1 | -1) => {
    let steepest = 0
    let i = lowest
    while (i + dir >= 0 && i + dir < pts.length) {
      const a = pts[i]!
      const b = pts[i + dir]!
      const s = (b.y - a.y) / Math.abs(b.x - a.x || 1)
      steepest = Math.max(steepest, s)
      if (steepest > 0 && s < steepest * 0.2 && b.y - ex.min > ex.depth * 0.15) return i
      i += dir
    }
    return i
  }
  const l = walk(-1)
  const r = walk(1)
  if (l <= 0 && r >= pts.length - 1) return null
  return { left: pts[Math.max(0, l)]!.x, right: pts[Math.min(pts.length - 1, r)]!.x }
}

// ---------------------------------------------------------------- conduits

export type XsRow = { link: string; shape: string; values: string[]; comment?: string }

/** [XSECTIONS] rows that use a transect (shape IRREGULAR). */
export function irregularLinks(xsections: Row[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const r of xsections) {
    const v = r.values.map(unq)
    if (up(v[1] ?? '') !== 'IRREGULAR' || !v[2]) continue
    const k = up(v[2])
    out.set(k, [...(out.get(k) ?? []), v[0] ?? ''])
  }
  return out
}

/** Give these links the transect `name` (shape IRREGULAR), keeping barrels and culvert code. */
export function assignTransect(xsections: Row[], links: string[], name: string): Row[] {
  const want = new Set(links.map(up))
  const seen = new Set<string>()
  const next = xsections.map((r) => {
    const id = unq(r.values[0] ?? '')
    if (!want.has(up(id))) return r
    seen.add(up(id))
    const barrels = r.values[6]?.trim() || '1'
    const rest = r.values.slice(7)
    return { ...r, values: [id, 'IRREGULAR', name, '0', '0', '0', barrels, ...rest] }
  })
  for (const l of links) if (!seen.has(up(l))) next.push({ values: [l, 'IRREGULAR', name, '0', '0', '0', '1'] })
  return next
}

/** Rename a transect in [XSECTIONS]. */
export function renameInXsections(xsections: Row[], from: string, to: string): Row[] {
  return xsections.map((r) => {
    const v = r.values
    if (up(unq(v[1] ?? '')) !== 'IRREGULAR' || up(unq(v[2] ?? '')) !== up(from)) return r
    return { ...r, values: [v[0]!, v[1]!, to, ...v.slice(3)] }
  })
}
