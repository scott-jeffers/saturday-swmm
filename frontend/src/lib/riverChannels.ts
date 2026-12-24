/**
 * River channels on the 2D mesh: the geometry both apps share in the page.
 *
 * A channel is two banks drawn in the same direction (or a centerline and a width). The
 * desktop meshes it in Python (backend/app/services/river_channels.py); Saturday-SWMM Online
 * meshes it here with MeshKit's WebAssembly build, so the station pairing, clipping to the
 * 2D area and spacings below follow the Python code step for step. Also here: USGS NHD
 * flowlines to channels, and a channel's width read off a hydro-flattened DEM.
 */

export type XY = [number, number]

export type ChannelShape = 'parabolic' | 'trapezoid' | 'flat'
export const CHANNEL_SHAPES: { id: ChannelShape; label: string }[] = [
  { id: 'parabolic', label: 'Rounded (parabola)' },
  { id: 'trapezoid', label: 'Trapezoid' },
  { id: 'flat', label: 'Flat bottom' },
]
/** Manning's n for a natural channel (Chow: clean, winding, some pools). */
export const DEFAULT_CHANNEL_N = 0.035
/** Features closer than this many smallest cells are kept apart (the desktop's CLEARANCE). */
export const CLEARANCE = 0.75

/** A channel as the API takes it (MeshGenerateRequest.channels, POST /api/model/2d-mesh). */
export interface RiverChannelSpec {
  name?: string
  left?: number[][] | null
  right?: number[][] | null
  centerline?: number[][] | null
  width?: number | null
  mannings_n?: number
  depth?: number
  shape?: ChannelShape
  across?: number
  start_full?: boolean
  /** Run its quads into those of the channel its first / last point ends in or near (default
   *  yes); false keeps the two apart (a levee, a gate between them). */
  join_start?: boolean
  join_end?: boolean
  /** Set by the mesher where it joins another channel: its last own row, and its cells from there. */
  mouths?: { row: number[][]; ring: number[][] }[]
}

// ------------------------------------------------------------------ polylines
export function pts(line: ArrayLike<ArrayLike<number>>): XY[] {
  const out: XY[] = []
  for (let i = 0; i < line.length; i++) {
    const q: XY = [Number(line[i]![0]), Number(line[i]![1])]
    const l = out[out.length - 1]
    if (!l || (q[0] - l[0]) ** 2 + (q[1] - l[1]) ** 2 > 1e-18) out.push(q)
  }
  return out
}

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])

export function length(line: XY[]): number {
  let s = 0
  for (let i = 1; i < line.length; i++) s += dist(line[i - 1]!, line[i]!)
  return s
}

/** `n` points spaced evenly along `line` (both ends kept). */
export function resample(line0: XY[], n: number): XY[] {
  const line = pts(line0)
  if (n < 2 || line.length < 2) return line
  const cum = [0]
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1]! + dist(line[i - 1]!, line[i]!))
  const total = cum[cum.length - 1]!
  const out: XY[] = []
  let k = 0
  for (let j = 0; j < n; j++) {
    const s = (total * j) / (n - 1)
    while (k < line.length - 2 && cum[k + 1]! < s) k++
    const seg = cum[k + 1]! - cum[k]!
    const f = Math.min(1, Math.max(0, seg > 0 ? (s - cum[k]!) / seg : 0))
    out.push([line[k]![0] + f * (line[k + 1]![0] - line[k]![0]), line[k]![1] + f * (line[k + 1]![1] - line[k]![1])])
  }
  return out
}

/** `center` moved `d` to its left (negative: right). */
export function offset(center: XY[], d: number): XY[] {
  const c = pts(center)
  if (c.length < 2) throw new Error('A centerline needs two points.')
  return c.map((p, i) => {
    const a = c[Math.max(i - 1, 0)]!, b = c[Math.min(i + 1, c.length - 1)]!
    const tx = b[0] - a[0], ty = b[1] - a[1]
    const L = Math.hypot(tx, ty) || 1
    return [p[0] - (ty / L) * d, p[1] + (tx / L) * d] as XY
  })
}

/** Banks drawn in opposite directions are turned to run the same way. */
export function oriented(left0: XY[], right0: XY[]): [XY[], XY[]] {
  const left = pts(left0)
  let right = pts(right0)
  if (left.length >= 2 && right.length >= 2) {
    const same = dist(left[0]!, right[0]!) + dist(left[left.length - 1]!, right[right.length - 1]!)
    const flip = dist(left[0]!, right[right.length - 1]!) + dist(left[left.length - 1]!, right[0]!)
    if (flip < same) right = [...right].reverse()
  }
  return [left, right]
}

/** `center` without a short last leg that turns sharply at either end: mapped lines snapped to
 *  one another often end in one, and it folds the banks over (as river_channels.without_hooks). */
export function withoutHooks(center: XY[], width: number): XY[] {
  const c = pts(center)
  for (let end = 0; end < 2; end++) {
    while (c.length > 2) {
      const [d, b, a] = c.slice(-3) as [XY, XY, XY]
      const leg = dist(a, b)
      const along = ((a[0] - b[0]) * (b[0] - d[0]) + (a[1] - b[1]) * (b[1] - d[1])) / (leg * dist(b, d))
      if (leg >= width || along > 0.5) break
      c.pop()
    }
    c.reverse()
  }
  return c
}

/** A channel's two banks (from its banks, or its centerline and width), running the same way. */
export function banksOf(ch: RiverChannelSpec): [XY[], XY[]] {
  if (ch.left && ch.right && ch.left.length >= 2 && ch.right.length >= 2) return oriented(pts(ch.left), pts(ch.right))
  const w = Number(ch.width ?? 0)
  const c = withoutHooks(pts(ch.centerline ?? []), w)
  if (c.length < 2) throw new Error(`${ch.name || 'A channel'} needs two banks, or a centerline and a width.`)
  if (!(w > 0)) throw new Error(`${ch.name || 'A channel'} needs a width.`)
  return [offset(c, w / 2), offset(c, -w / 2)]
}

export const ring = (left: XY[], right: XY[]): XY[] => [...left, ...[...right].reverse()]

export function distToLine(x: number, y: number, line: XY[]): number {
  let best = Infinity
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i]!, [bx, by] = line[i + 1]!
    const dx = bx - ax, dy = by - ay
    const L2 = dx * dx + dy * dy
    const t = L2 <= 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2))
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)))
  }
  return best
}

/** Average distance from points along the left bank to the right bank. */
export function meanWidth(left: XY[], right: XY[]): number {
  if (left.length < 2 || right.length < 2) return 0
  const p = resample(left, 17).slice(1, -1)
  return p.reduce((s, q) => s + distToLine(q[0], q[1], right), 0) / p.length
}

/** Both banks resampled to the same number of stations, about `along` apart (station j the
 *  same share of the way down each bank, as river_channels.stations). */
export function stations(left0: XY[], right0: XY[], along: number): [XY[], XY[]] {
  const [left, right] = oriented(left0, right0)
  const span = Math.max(length(left), length(right))
  const n = Math.max(2, Math.ceil(span / Math.max(along, 1e-9)) + 1)
  return [resample(left, n), resample(right, n)]
}

/** Cells across and the spacings, as river_channels.quad_regions picks them. */
export function spacing(left: XY[], right: XY[], across: number | undefined, minSize: number, maxSize: number) {
  const w = meanWidth(left, right)
  if (!(w > 0)) throw new Error("The channel's banks are on top of each other.")
  const n = across && across > 0 ? Math.round(across) : Math.max(2, Math.min(12, Math.round(w / Math.max(minSize, 1e-9))))
  const hAcross = w / n
  const hAlong = Math.min(Math.max(2 * hAcross, minSize), maxSize)
  return { width: w, across: n, hAcross, hAlong }
}

export function pointInRing(x: number, y: number, r: XY[]): boolean {
  let inside = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!, [xj, yj] = r[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-300) + xi) inside = !inside
  }
  return inside
}

function orient(p: XY, q: XY, s: XY) {
  return (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0])
}
function segCross(a: XY, b: XY, c: XY, d: XY) {
  const d1 = orient(c, d, a), d2 = orient(c, d, b), d3 = orient(a, b, c), d4 = orient(a, b, d)
  return d1 * d2 < 0 && d3 * d4 < 0
}

/** No two non-adjacent edges of the closed ring cross. */
export function ringIsSimple(r: XY[]): boolean {
  const n = r.length
  for (let i = 0; i < n; i++) {
    const a = r[i]!, b = r[(i + 1) % n]!
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (segCross(a, b, r[j]!, r[(j + 1) % n]!)) return false
    }
  }
  return true
}

/** Where segment a-b first meets any of the rings (closest to a), or null. */
function hitRings(a: XY, b: XY, rings: XY[][]): XY | null {
  let best: XY | null = null, bestT = Infinity
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const c = r[i]!, d = r[(i + 1) % r.length]!
      const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1]
      const den = rx * sy - ry * sx
      if (Math.abs(den) < 1e-300) continue
      const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den
      const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && t < bestT) {
        bestT = t
        best = [a[0] + t * rx, a[1] + t * ry]
      }
    }
  }
  return best
}

export type Fitted = { left: XY[]; right: XY[]; across: number; hAlong: number; hAcross: number; cut: boolean }

/**
 * A channel fitted into the 2D area (outer ring, holes), as the desktop's prepare_channels
 * does: banks paired into stations, cut back to the longest run of stations inside the area,
 * and the cut ends run back out to the area's edge (so no sliver of tiny triangles sits
 * between the channel and the boundary). Null when it is outside the area.
 */
export function fitChannel(ch: RiverChannelSpec, outer: XY[], holes: XY[][], minSize: number, maxSize: number): Fitted | null {
  const [l0, r0] = banksOf(ch)
  const sp = spacing(l0, r0, ch.across, minSize, maxSize)
  const [fl, fr] = stations(l0, r0, sp.hAlong)
  const inside = (p: XY) => pointInRing(p[0], p[1], outer) && !holes.some((h) => pointInRing(p[0], p[1], h))
  let best: [number, number] = [0, -1]
  let start: number | null = null
  for (let i = 0; i <= fl.length; i++) {
    const ok = i < fl.length && inside(fl[i]!) && inside(fr[i]!)
    if (ok && start === null) start = i
    if (!ok && start !== null) {
      if (i - start > best[1] - best[0] + 1) best = [start, i - 1]
      start = null
    }
  }
  const [a, b] = best
  if (b - a < 1) return null
  let left = fl.slice(a, b + 1), right = fr.slice(a, b + 1)
  const cut = a > 0 || b < fl.length - 1
  const rings = [outer, ...holes]
  const outToEdge = (bank: XY[], k: number, step: number): XY[] => {
    const out: XY[] = []
    for (let j = k; j + step >= 0 && j + step < bank.length; j += step) {
      const hit = hitRings(bank[j]!, bank[j + step]!, rings)
      if (hit) {
        if (dist(hit, bank[j]!) > 1e-9) out.push(hit)
        return out
      }
      out.push(bank[j + step]!)
    }
    return []
  }
  if (a > 0) {
    const el = outToEdge(fl, a, -1), er = outToEdge(fr, a, -1)
    if (el.length && er.length) {
      left = [...el.reverse(), ...left]
      right = [...er.reverse(), ...right]
    }
  }
  if (b < fl.length - 1) {
    const el = outToEdge(fl, b, 1), er = outToEdge(fr, b, 1)
    if (el.length && er.length) {
      left = [...left, ...el]
      right = [...right, ...er]
    }
  }
  // Same stations again over the fitted banks (the run-outs are uneven).
  const [L, R] = stations(left, right, sp.hAlong)
  return { left: L, right: R, across: sp.across, hAlong: sp.hAlong, hAcross: sp.hAcross, cut }
}

/** Do two simple rings overlap (an edge crossing, or one inside the other)? */
export function ringsOverlap(a: XY[], b: XY[]): boolean {
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) if (segCross(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!)) return true
  const ca = centroid(a), cb = centroid(b)
  return pointInRing(ca[0], ca[1], b) || pointInRing(cb[0], cb[1], a)
}

function centroid(r: XY[]): XY {
  let x = 0, y = 0
  for (const p of r) {
    x += p[0]
    y += p[1]
  }
  return [x / r.length, y / r.length]
}

/** Outlines of the channels (project CRS), for the map. Channels that can't be built are left out. */
export function channelOutlines(channels: RiverChannelSpec[]): { name: string; ring: XY[] }[] {
  const out: { name: string; ring: XY[] }[] = []
  channels.forEach((ch, i) => {
    try {
      const [l, r] = banksOf(ch)
      out.push({ name: ch.name || `Channel ${i + 1}`, ring: ring(l, r) })
    } catch {
      /* not drawable yet */
    }
  })
  return out
}

// ------------------------------------------------------------------ width from a DEM
/**
 * A channel's width read off a hydro-flattened DEM: lidar DEMs replace the river with a flat
 * sheet at the water surface, so across the stream the ground stays level (within `flatTol`)
 * from the centerline out to each bank. Samples cross sections every `step` along the
 * centerline and returns the median width, or null when no section shows a flat sheet.
 */
export function estimateWidth(
  center: XY[],
  sample: (pts: XY[]) => (number | null)[] | Promise<(number | null)[]>,
  opts: { step: number; cell: number; maxWidth: number; flatTol: number },
): Promise<number | null> | number | null {
  const c = pts(center)
  if (c.length < 2) return null
  const L = length(c)
  const n = Math.max(3, Math.min(40, Math.round(L / opts.step)))
  const st = resample(c, n + 2).slice(1, -1)
  const half = Math.ceil(opts.maxWidth / 2 / opts.cell)
  const all: XY[] = []
  const dirs: XY[] = []
  st.forEach((p, i) => {
    const a = st[Math.max(0, i - 1)]!, b = st[Math.min(st.length - 1, i + 1)]!
    const tx = b[0] - a[0], ty = b[1] - a[1]
    const l = Math.hypot(tx, ty) || 1
    const nx = -ty / l, ny = tx / l
    dirs.push([nx, ny])
    for (let k = -half; k <= half; k++) all.push([p[0] + nx * k * opts.cell, p[1] + ny * k * opts.cell])
  })
  const finish = (z: (number | null)[]) => {
    const widths: number[] = []
    const per = 2 * half + 1
    for (let s = 0; s < st.length; s++) {
      const row = z.slice(s * per, (s + 1) * per)
      // The low point near the middle is the water surface.
      let mid = half, low = Infinity
      for (let k = half - 2; k <= half + 2; k++) {
        const v = row[k]
        if (v != null && v < low) {
          low = v
          mid = k
        }
      }
      if (!Number.isFinite(low)) continue
      let a = mid, b = mid
      while (a > 0 && row[a - 1] != null && Math.abs(row[a - 1]! - low) <= opts.flatTol) a--
      while (b < per - 1 && row[b + 1] != null && Math.abs(row[b + 1]! - low) <= opts.flatTol) b++
      // Flat all the way out is a floodplain or a lake, not a river: no answer from this one.
      if (a === 0 || b === per - 1) continue
      if (b - a >= 2) widths.push((b - a) * opts.cell)
    }
    if (widths.length < Math.max(2, st.length / 4)) return null
    widths.sort((x, y) => x - y)
    return widths[Math.floor(widths.length / 2)]!
  }
  const z = sample(all)
  return z instanceof Promise ? z.then(finish) : finish(z)
}

// ------------------------------------------------------------------ USGS NHD flowlines
export const NHD_FLOWLINES = 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/6/query'

export type Flowline = { name: string; line: XY[] }

/**
 * NHD flowline pieces joined into whole streams: pieces that meet end to start (and share a
 * name, or have none) are chained. Lines are in whatever coordinates they came in.
 */
export function chainFlowlines(pieces: Flowline[], tol: number): Flowline[] {
  const left = pieces.filter((p) => p.line.length >= 2).map((p) => ({ ...p, line: [...p.line] }))
  const out: Flowline[] = []
  const near = (a: XY, b: XY) => dist(a, b) <= tol
  while (left.length) {
    const cur = left.shift()!
    let grew = true
    while (grew) {
      grew = false
      for (let i = 0; i < left.length; i++) {
        const o = left[i]!
        if (o.name && cur.name && o.name !== cur.name) continue
        if (near(cur.line[cur.line.length - 1]!, o.line[0]!)) cur.line.push(...o.line.slice(1))
        else if (near(o.line[o.line.length - 1]!, cur.line[0]!)) cur.line.unshift(...o.line.slice(0, -1))
        else continue
        cur.name ||= o.name
        left.splice(i, 1)
        grew = true
        break
      }
    }
    out.push(cur)
  }
  return out
}

/**
 * Streams as channels that don't run along one another: the longest first; each later stream
 * loses the part within `gap(kept, this)` of a kept one, except where it runs on into that
 * one's bank (a tributary ends at the river it joins, for the mesher to join their quads),
 * and pieces shorter than `minLength` go.
 */
export function separateStreams(streams: (Flowline & { width: number })[], minLength: number, minSize: number): (Flowline & { width: number })[] {
  const sorted = [...streams].sort((a, b) => length(b.line) - length(a.line))
  const kept: (Flowline & { width: number })[] = []
  for (const s of sorted) {
    const step = Math.max(minSize / 2, s.width / 4)
    const dense = resample(s.line, Math.max(2, Math.ceil(length(s.line) / step) + 1))
    const clear = dense.map((p) => kept.every((k) => distToLine(p[0], p[1], k.line) > k.width / 2 + s.width / 2 + minSize))
    // From the last clear point `i`, on (`way` 1 or -1) to just inside the stream it comes up to;
    // nothing when it runs along it, or ends first.
    const others = [...kept]
    const runOn = (i: number, way: 1 | -1): XY[] => {
      const out: XY[] = []
      for (let j = i + way; j >= 0 && j < dense.length; j += way) {
        const p = dense[j]!
        out.push(p)
        if (length([dense[i]!, ...out]) > 3 * (minSize + s.width)) break
        if (others.some((k) => distToLine(p[0], p[1], k.line) < k.width / 2)) return out
      }
      return []
    }
    for (let a = 0; a < dense.length; a++) {
      if (!clear[a]) continue
      let b = a
      while (b + 1 < dense.length && clear[b + 1]) b++
      const run = dense.slice(a, b + 1)
      if (run.length >= 2 && length(run) >= minLength) kept.push({ ...s, line: [...runOn(a, -1).reverse(), ...run, ...runOn(b, 1)] })
      a = b
    }
  }
  return kept
}
