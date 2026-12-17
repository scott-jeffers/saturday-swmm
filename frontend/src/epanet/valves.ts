/**
 * Isolation valves. EPANET has no element for them, so they're kept in the
 * .inp's [TAGS] section, which EPANET and its GUI carry along untouched:
 * `LINK P12 ISOV:J1|J7` means pipe P12 has a valve at its J1 end and at its
 * J7 end. A pipe's other tag, if it has one, is kept in front of it
 * (`LINK P12 Main~ISOV:J1`).
 *
 * With valves, a segment is what a crew can shut off: the pipes and nodes
 * still joined once every valve is closed. Breaking a pipe shuts its segment,
 * and the valves to close are the ones on that segment's edge.
 */
import type { EpModel } from './inp'
import type { Segment } from './criticality'

/** Pipe → the nodes at whose end it has a valve. */
export type Valves = Map<string, Set<string>>

const ISOV = /(?:^|~)ISOV:([^~\s]*)/

export function readValves(text: string): Valves {
  const v: Valves = new Map()
  let sec = ''
  for (const line of text.split(/\r?\n/)) {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(line)
    if (h) {
      sec = h[1].toUpperCase()
      continue
    }
    if (sec !== 'TAGS') continue
    const t = line.split(';')[0].trim().split(/\s+/)
    if (t.length < 3 || !/^LINK$/i.test(t[0])) continue
    const m = ISOV.exec(t[2])
    if (m) v.set(t[1], new Set(m[1].split('|').filter(Boolean)))
  }
  return v
}

export function countValves(v: Valves): number {
  let n = 0
  for (const s of v.values()) n += s.size
  return n
}

/** The model's text with these valves in [TAGS] (replacing the old ones). */
export function writeValves(text: string, v: Valves): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const other = new Map<string, string>()
  let sec = ''
  let tagsAt = -1
  const keep: string[] = []
  for (const line of lines) {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(line)
    if (h) sec = h[1].toUpperCase()
    if (sec === 'TAGS' && !h) {
      const t = line.split(';')[0].trim().split(/\s+/)
      if (t.length >= 3 && /^LINK$/i.test(t[0])) {
        const rest = t[2].replace(ISOV, '').replace(/~$/, '')
        if (rest) other.set(t[1], rest)
        continue
      }
    }
    if (h && sec === 'TAGS') tagsAt = keep.length
    keep.push(line)
  }
  const add: string[] = []
  const ids = new Set([...other.keys(), ...v.keys()])
  for (const id of ids) {
    const ends = v.get(id)
    const iso = ends && ends.size ? `ISOV:${[...ends].join('|')}` : ''
    const tag = [other.get(id), iso].filter(Boolean).join('~')
    if (tag) add.push(` LINK \t${id.padEnd(16)}\t${tag}`)
  }
  if (tagsAt < 0) {
    if (!add.length) return keep.join(eol)
    let end = keep.findIndex((l) => /^\s*\[END\]/i.test(l))
    if (end < 0) end = keep.length
    keep.splice(end, 0, '[TAGS]', ...add, '')
    return keep.join(eol)
  }
  let i = tagsAt + 1
  while (i < keep.length && !/^\s*\[/.test(keep[i])) i++
  while (i > tagsAt + 1 && !keep[i - 1].trim()) i--
  keep.splice(i, 0, ...add)
  return keep.join(eol)
}

function pipesAt(m: EpModel): Map<string, string[]> {
  const at = new Map<string, string[]>()
  for (const l of m.links.values()) {
    if (l.kind !== 'pipe') continue
    for (const n of [l.from, l.to]) at.set(n, [...(at.get(n) ?? []), l.id])
  }
  return at
}

/**
 * Valves where a utility would usually have them: at every junction where
 * three or more pipes meet, on every leg ('all') or every leg but the largest
 * ('n-1', the common rule that saves a valve per tee). Tanks and reservoirs
 * get one on each pipe. Keeps valves that are already there.
 */
export function autoPlace(m: EpModel, rule: 'all' | 'n-1', have: Valves = new Map()): Valves {
  const v: Valves = new Map([...have].map(([k, s]) => [k, new Set(s)]))
  const put = (pipe: string, node: string) => v.set(pipe, (v.get(pipe) ?? new Set()).add(node))
  for (const [node, ps] of pipesAt(m)) {
    const kind = m.nodes.get(node)?.kind
    if (kind !== 'junction') {
      ps.forEach((p) => put(p, node))
      continue
    }
    if (ps.length < 3) continue
    const legs = rule === 'all' ? ps : [...ps].sort((a, b) => Number(m.links.get(b)!.attrs.Diameter) - Number(m.links.get(a)!.attrs.Diameter)).slice(1)
    legs.forEach((p) => put(p, node))
  }
  return v
}

/**
 * Segments bounded by valves: pipes and nodes stay together unless a valve
 * sits between them. Pumps and control valves join their two nodes (a crew
 * can't isolate through them). Each segment's `inner` is its junctions.
 */
export function valveSegments(m: EpModel, v: Valves): Segment[] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    let y = x
    while (parent.get(y) !== r) {
      const n = parent.get(y)!
      parent.set(y, r)
      y = n
    }
    return r
  }
  const union = (a: string, b: string) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  for (const id of m.nodes.keys()) parent.set(`n:${id}`, `n:${id}`)
  for (const l of m.links.values()) {
    parent.set(`l:${l.id}`, `l:${l.id}`)
    for (const n of [l.from, l.to]) {
      if (!parent.has(`n:${n}`)) continue
      if (l.kind === 'pipe' && v.get(l.id)?.has(n)) continue
      union(`l:${l.id}`, `n:${n}`)
    }
  }
  const groups = new Map<string, { links: string[]; inner: string[] }>()
  for (const l of m.links.values()) {
    if (l.kind !== 'pipe') continue
    const r = find(`l:${l.id}`)
    const g = groups.get(r) ?? { links: [], inner: [] }
    g.links.push(l.id)
    groups.set(r, g)
  }
  for (const n of m.nodes.values()) {
    if (n.kind !== 'junction') continue
    const g = groups.get(find(`n:${n.id}`))
    if (g) g.inner.push(n.id)
  }
  return [...groups.values()].map((g) => ({ id: g.links[0], links: g.links, inner: g.inner }))
}

/** The valves to close to shut a segment: those with the segment on one side only. */
export function valvesToClose(m: EpModel, v: Valves, seg: Segment): { pipe: string; node: string }[] {
  const links = new Set(seg.links)
  const nodes = new Set(seg.inner)
  // A segment's own tanks or reservoirs aren't in `inner`; treat every end node it reaches without a valve as inside.
  for (const id of seg.links) {
    const l = m.links.get(id)!
    for (const n of [l.from, l.to]) if (!v.get(id)?.has(n)) nodes.add(n)
  }
  const out: { pipe: string; node: string }[] = []
  for (const [pipe, ends] of v) for (const node of ends) if (links.has(pipe) !== nodes.has(node)) out.push({ pipe, node })
  return out
}

/** Where to draw a valve: a little way along the pipe from its node (12% of the first stretch, at most). */
export function valveMarkers(m: EpModel, v: Valves, to: (xy: [number, number]) => [number, number]): { pipe: string; node: string; at: [number, number] }[] {
  const out: { pipe: string; node: string; at: [number, number] }[] = []
  for (const [pipe, ends] of v) {
    const l = m.links.get(pipe)
    if (!l) continue
    const verts = m.vertices.get(pipe) ?? []
    for (const node of ends) {
      const a = m.coords.get(node)
      const path = node === l.from ? [a, ...verts, m.coords.get(l.to)] : [a, ...[...verts].reverse(), m.coords.get(l.from)]
      const b = path[1]
      if (!a || !b) continue
      const t = 0.12
      out.push({ pipe, node, at: to([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) })
    }
  }
  return out
}

/** Distance in metres from a point to a polyline (all longitude/latitude), and the fraction along it. */
function toPolyline(p: [number, number], line: [number, number][]): { d: number; f: number } {
  const k = Math.cos((p[1] * Math.PI) / 180)
  const xy = (q: [number, number]) => [q[0] * 111320 * k, q[1] * 110540]
  const P = xy(p)
  let best = { d: Infinity, f: 0 }
  let total = 0
  const lens: number[] = []
  for (let i = 1; i < line.length; i++) {
    const A = xy(line[i - 1])
    const B = xy(line[i])
    lens.push(Math.hypot(B[0] - A[0], B[1] - A[1]))
    total += lens[i - 1]
  }
  let run = 0
  for (let i = 1; i < line.length; i++) {
    const A = xy(line[i - 1])
    const B = xy(line[i])
    const dx = B[0] - A[0]
    const dy = B[1] - A[1]
    const L2 = dx * dx + dy * dy
    const t = L2 ? Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / L2)) : 0
    const d = Math.hypot(P[0] - (A[0] + t * dx), P[1] - (A[1] + t * dy))
    if (d < best.d) best = { d, f: total ? (run + t * lens[i - 1]) / total : 0 }
    run += lens[i - 1]
  }
  return best
}

/**
 * Valves from GIS points: each point goes on the nearest pipe within `tolM`
 * metres, at whichever end it's nearer. Returns the valves and how many
 * points found no pipe.
 */
export function valvesFromPoints(m: EpModel, points: [number, number][], to: (xy: [number, number]) => [number, number], tolM: number, have: Valves = new Map()): { valves: Valves; placed: number; missed: number } {
  const v: Valves = new Map([...have].map(([k, s]) => [k, new Set(s)]))
  const lines: { id: string; from: string; to: string; ll: [number, number][] }[] = []
  for (const l of m.links.values()) {
    if (l.kind !== 'pipe') continue
    const a = m.coords.get(l.from)
    const b = m.coords.get(l.to)
    if (!a || !b) continue
    lines.push({ id: l.id, from: l.from, to: l.to, ll: [a, ...(m.vertices.get(l.id) ?? []), b].map((x) => to(x as [number, number])) })
  }
  let placed = 0
  let missed = 0
  for (const p of points) {
    let best: { id: string; node: string; d: number } | null = null
    for (const l of lines) {
      // Quick reject on a box around the pipe.
      const pad = tolM / 80000
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -Infinity
      let y1 = -Infinity
      for (const q of l.ll) {
        x0 = Math.min(x0, q[0])
        y0 = Math.min(y0, q[1])
        x1 = Math.max(x1, q[0])
        y1 = Math.max(y1, q[1])
      }
      if (p[0] < x0 - pad || p[0] > x1 + pad || p[1] < y0 - pad || p[1] > y1 + pad) continue
      const r = toPolyline(p, l.ll)
      if (r.d <= tolM && (!best || r.d < best.d)) best = { id: l.id, node: r.f <= 0.5 ? l.from : l.to, d: r.d }
    }
    if (!best) {
      missed++
      continue
    }
    v.set(best.id, (v.get(best.id) ?? new Set()).add(best.node))
    placed++
  }
  return { valves: v, placed, missed }
}
