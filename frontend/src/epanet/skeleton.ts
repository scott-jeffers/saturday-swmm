/**
 * Skeletonize: a smaller model that behaves the same.
 *
 * - Series merge: a junction with two pipes and no demand (or a demand that
 *   can go to a neighbour with the same pattern) goes away and its pipes
 *   become one, with the hydraulically equivalent diameter (Hazen-Williams:
 *   same total head loss for the same flow) and the bends kept.
 * - Branch trim: dead-end pipes at or under a size go, their demand moving
 *   to the junction they hang from; repeated until nothing changes.
 *
 * Nothing named by controls, rules, sources, valves, pumps, tanks or
 * reservoirs is removed. The text is rewritten in one pass.
 */
import { formatLine, sectionBody } from './edit'
import { tokens, type EpModel, type XY } from './inp'

export type SkelOptions = { series: boolean; sameSizeOnly: boolean; trimUpTo: number; maxLength: number }
export type SkelResult = { text: string; merged: number; trimmed: number; nodesBefore: number; nodesAfter: number; pipesBefore: number; pipesAfter: number }

type Pipe = { id: string; a: string; b: string; len: number; d: number; c: number; minor: number; verts: XY[]; status: string }

/** IDs named in controls, rules and other sections that must stay. */
function pinned(text: string, m: EpModel): Set<string> {
  const keep = new Set<string>()
  for (const sec of ['CONTROLS', 'RULES']) for (const t of sectionBody(text, sec).split('\n').map(tokens)) t.forEach((x) => keep.add(x))
  for (const sec of ['SOURCES', 'EMITTERS', 'DEMANDS', 'LEAKAGE', 'STATUS']) for (const t of sectionBody(text, sec).split('\n').map(tokens)) if (t[0]) keep.add(t[0])
  for (const l of m.links.values()) if (l.kind !== 'pipe') (keep.add(l.from), keep.add(l.to), keep.add(l.id))
  for (const n of m.nodes.values()) if (n.kind !== 'junction') keep.add(n.id)
  return keep
}

/** Equivalent Hazen-Williams diameter of pipes in series with roughness `c`. */
export function equivalentDiameter(parts: { len: number; d: number; c: number }[], c: number): number {
  const L = parts.reduce((s, p) => s + p.len, 0)
  const k = parts.reduce((s, p) => s + p.len / (Math.pow(p.c, 1.852) * Math.pow(p.d, 4.87)), 0)
  return Math.pow(L / (k * Math.pow(c, 1.852)), 1 / 4.87)
}

export function skeletonize(text: string, m: EpModel, o: SkelOptions): SkelResult {
  const keep = pinned(text, m)
  const pipes = new Map<string, Pipe>()
  for (const l of m.links.values()) {
    if (l.kind !== 'pipe') continue
    pipes.set(l.id, {
      id: l.id,
      a: l.from,
      b: l.to,
      len: Number(l.attrs.Length) || 0,
      d: Number(l.attrs.Diameter) || 0,
      c: Number(l.attrs.Roughness) || 100,
      minor: Number(l.attrs['Minor loss']) || 0,
      verts: m.vertices.get(l.id) ?? [],
      status: String(l.attrs['Initial status'] ?? l.attrs.Status ?? 'Open'),
    })
  }
  const at = new Map<string, Set<string>>()
  for (const id of m.nodes.keys()) at.set(id, new Set())
  for (const l of m.links.values()) (at.get(l.from)?.add(l.id), at.get(l.to)?.add(l.id))
  const demand = new Map<string, number>()
  const pattern = new Map<string, string>()
  for (const n of m.nodes.values())
    if (n.kind === 'junction') {
      demand.set(n.id, Number(n.attrs['Base demand']) || 0)
      pattern.set(n.id, String(n.attrs['Demand pattern'] ?? ''))
    }
  const goneNodes = new Set<string>()
  const gonePipes = new Set<string>()
  const changed = new Set<string>()
  const hw = !/^(D-W|C-M)/i.test(m.options.HEADLOSS ?? 'H-W')
  const open = (p: Pipe) => /^open$/i.test(p.status)
  // Give node n's demand to node to (only when patterns match or one side has none).
  const canTake = (n: string, to: string) => !demand.get(n) || !demand.get(to) || pattern.get(n) === pattern.get(to)
  const give = (n: string, to: string) => {
    const q = demand.get(n) ?? 0
    if (!q) return
    if (!demand.get(to)) pattern.set(to, pattern.get(n) ?? '')
    demand.set(to, (demand.get(to) ?? 0) + q)
    demand.set(n, 0)
    changed.add(to)
  }
  let merged = 0
  let trimmed = 0
  let newId = 0
  const nextId = () => {
    let id
    do id = `SK${++newId}`
    while (m.links.has(id) || pipes.has(id))
    return id
  }

  for (let pass = 0; pass < 50; pass++) {
    let did = false
    if (o.trimUpTo > 0)
      for (const [n, ls] of at) {
        if (goneNodes.has(n) || keep.has(n) || ls.size !== 1 || m.nodes.get(n)?.kind !== 'junction') continue
        const p = pipes.get([...ls][0])
        if (!p || p.d > o.trimUpTo + 1e-9 || keep.has(p.id)) continue
        const other = p.a === n ? p.b : p.a
        if (m.nodes.get(other)?.kind !== 'junction' || !canTake(n, other)) continue
        give(n, other)
        goneNodes.add(n)
        gonePipes.add(p.id)
        pipes.delete(p.id)
        at.get(other)!.delete(p.id)
        at.delete(n)
        trimmed++
        did = true
      }
    if (o.series)
      for (const [n, ls] of at) {
        if (goneNodes.has(n) || keep.has(n) || ls.size !== 2 || m.nodes.get(n)?.kind !== 'junction') continue
        const [p, q] = [...ls].map((id) => pipes.get(id))
        if (!p || !q || !open(p) || !open(q) || keep.has(p.id) || keep.has(q.id)) continue
        if (o.sameSizeOnly && (Math.abs(p.d - q.d) > 1e-9 || Math.abs(p.c - q.c) > 1e-9)) continue
        if (!hw && (Math.abs(p.d - q.d) > 1e-9 || Math.abs(p.c - q.c) > 1e-9)) continue
        if (o.maxLength > 0 && p.len + q.len > o.maxLength) continue
        const a = p.a === n ? p.b : p.a
        const b = q.a === n ? q.b : q.a
        if (a === b) continue
        // Demand goes to the nearer end.
        if (demand.get(n)) {
          const to = p.len <= q.len ? a : b
          if (m.nodes.get(to)?.kind !== 'junction' || !canTake(n, to)) continue
          give(n, to)
        }
        // Bends from a, through n, to b.
        const pv = p.a === n ? [...p.verts].reverse() : p.verts
        const qv = q.a === n ? q.verts : [...q.verts].reverse()
        const xy = m.coords.get(n)
        const len = p.len + q.len
        const c = (p.c * p.len + q.c * q.len) / (len || 1)
        const d = Math.abs(p.d - q.d) < 1e-9 && Math.abs(p.c - q.c) < 1e-9 ? p.d : Number(equivalentDiameter([p, q], c).toPrecision(5))
        const id = nextId()
        const np: Pipe = { id, a, b, len, d, c: Number(c.toPrecision(5)), minor: p.minor + q.minor, verts: [...pv, ...(xy ? [xy] : []), ...qv], status: 'Open' }
        pipes.delete(p.id)
        pipes.delete(q.id)
        if (m.links.has(p.id)) gonePipes.add(p.id)
        if (m.links.has(q.id)) gonePipes.add(q.id)
        pipes.set(id, np)
        at.get(a)!.delete(p.id)
        at.get(a)!.add(id)
        at.get(b)!.delete(q.id)
        at.get(b)!.add(id)
        at.delete(n)
        goneNodes.add(n)
        merged++
        did = true
      }
    if (!did) break
  }

  // Rewrite in one pass.
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const out: string[] = []
  const added = [...pipes.values()].filter((p) => !m.links.has(p.id))
  let sec = ''
  const flush = (s: string) => {
    if (s === 'PIPES') for (const p of added) out.push(formatLine([p.id, p.a, p.b, String(Number(p.len.toFixed(2))), String(p.d), String(p.c), String(p.minor), 'Open']))
    if (s === 'VERTICES') for (const p of added) for (const v of p.verts) out.push(formatLine([p.id, String(v[0]), String(v[1])]))
  }
  let sawVertices = false
  for (let i = 0; i < lines.length; i++) {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(lines[i])
    if (h) {
      flush(sec)
      sec = h[1].toUpperCase()
      if (sec === 'VERTICES') sawVertices = true
      if (sec === 'END' && !sawVertices && added.some((p) => p.verts.length)) {
        out.push('[VERTICES]')
        flush('VERTICES')
        out.push('')
      }
      out.push(lines[i])
      continue
    }
    const t = tokens(lines[i])
    if (!t.length) {
      out.push(lines[i])
      continue
    }
    if ((sec === 'JUNCTIONS' || sec === 'COORDINATES' || sec === 'MIXING' || sec === 'QUALITY') && goneNodes.has(t[0])) continue
    if ((sec === 'PIPES' || sec === 'VERTICES' || sec === 'STATUS') && gonePipes.has(t[0])) continue
    if (sec === 'TAGS' && ((/^NODE$/i.test(t[0]) && goneNodes.has(t[1])) || (/^LINK$/i.test(t[0]) && gonePipes.has(t[1])))) continue
    if (sec === 'REACTIONS' && /^(BULK|WALL)$/i.test(t[0]) && gonePipes.has(t[1])) continue
    if (sec === 'LABELS' && t.length > 3 && goneNodes.has(t[3])) continue
    if (sec === 'JUNCTIONS' && changed.has(t[0])) {
      const semi = lines[i].indexOf(';')
      while (t.length < 4) t.push('')
      t[2] = String(Number((demand.get(t[0]) ?? 0).toPrecision(6)))
      t[3] = pattern.get(t[0]) ?? ''
      out.push(formatLine(t[3] ? t : t.slice(0, 3), semi >= 0 ? lines[i].slice(semi) : ';'))
      continue
    }
    out.push(lines[i])
  }
  flush(sec)
  const nodesAfter = m.nodes.size - goneNodes.size
  const pipesBefore = [...m.links.values()].filter((l) => l.kind === 'pipe').length
  return { text: out.join(eol), merged, trimmed, nodesBefore: m.nodes.size, nodesAfter, pipesBefore, pipesAfter: pipes.size }
}
