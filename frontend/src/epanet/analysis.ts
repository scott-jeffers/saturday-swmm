/**
 * Network questions the EPANET viewer's tools answer: the pipe path between two
 * nodes (for the Profile), what lies downstream of a node at a moment (Trace),
 * and where pressures and velocities are out of the usual design range (Problems).
 * Pure functions of the parsed model and the results, so they're easy to test.
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'

type Edge = { link: string; to: string; len: number }

function adjacency(m: EpModel): Map<string, Edge[]> {
  const adj = new Map<string, Edge[]>()
  const add = (a: string, e: Edge) => {
    const list = adj.get(a)
    if (list) list.push(e)
    else adj.set(a, [e])
  }
  for (const l of m.links.values()) {
    const raw = Number(l.attrs.Length)
    // Pumps and valves have no length; a tiny one keeps the path through them sensible.
    const len = l.kind === 'pipe' && Number.isFinite(raw) && raw > 0 ? raw : 1
    add(l.from, { link: l.id, to: l.to, len })
    add(l.to, { link: l.id, to: l.from, len })
  }
  return adj
}

export type PathStep = { node: string; link: string | null; at: number }

/**
 * The shortest path by pipe length between two nodes (Dijkstra), as nodes with their distance along it; null if not connected.
 * `allow` can rule out a step along a link from one node to the next (a closed pipe, or against the flow).
 */
export function shortestPath(m: EpModel, from: string, to: string, allow?: (link: string, from: string, to: string) => boolean): PathStep[] | null {
  if (!m.nodes.has(from) || !m.nodes.has(to)) return null
  if (from === to) return [{ node: from, link: null, at: 0 }]
  const adj = adjacency(m)
  const dist = new Map<string, number>([[from, 0]])
  const prev = new Map<string, { node: string; link: string }>()
  const done = new Set<string>()
  // A binary heap would be faster; networks here are thousands of nodes, so a plain scan of the frontier is fine.
  const frontier = new Set<string>([from])
  while (frontier.size) {
    let u = ''
    let best = Infinity
    for (const n of frontier) {
      const d = dist.get(n)!
      if (d < best) {
        best = d
        u = n
      }
    }
    frontier.delete(u)
    if (u === to) break
    done.add(u)
    for (const e of adj.get(u) ?? []) {
      if (done.has(e.to) || (allow && !allow(e.link, u, e.to))) continue
      const nd = best + e.len
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd)
        prev.set(e.to, { node: u, link: e.link })
        frontier.add(e.to)
      }
    }
  }
  if (!dist.has(to)) return null
  const steps: PathStep[] = []
  let cur = to
  while (cur !== from) {
    const p = prev.get(cur)!
    steps.push({ node: cur, link: p.link, at: dist.get(cur)! })
    cur = p.node
  }
  steps.push({ node: from, link: null, at: 0 })
  return steps.reverse()
}

/** Ground (or tank bottom / reservoir head) of a node, in model length units. */
export function groundOf(m: EpModel, id: string): number | null {
  const n = m.nodes.get(id)
  if (!n) return null
  const v = n.attrs.Elevation ?? n.attrs['Total head']
  return typeof v === 'number' ? v : null
}

export type ProfilePoint = { at: number; node: string; ground: number | null; head: number | null; minHead: number | null; maxHead: number | null }

/** Ground, hydraulic grade at a report time and its lowest and highest over the run, along a path. */
export function profile(m: EpModel, path: PathStep[], out: EpanetOut | null, period: number): ProfilePoint[] {
  const idx = out ? new Map(out.nodeIds.map((id, i) => [id, i])) : null
  const now = out ? out.values('node', 'head', period) : null
  return path.map((s) => {
    const i = idx?.get(s.node) ?? -1
    let lo: number | null = null
    let hi: number | null = null
    if (out && i >= 0) {
      const series = out.series('node', 'head', i)
      lo = Math.min(...series)
      hi = Math.max(...series)
    }
    return { at: s.at, node: s.node, ground: groundOf(m, s.node), head: now && i >= 0 ? now[i] : null, minHead: lo, maxHead: hi }
  })
}

/**
 * Links and nodes downstream of a node at one report time: follow each link in
 * the direction its water flows then (closed and near-zero-flow links stop the trace).
 */
export function traceDownstream(m: EpModel, out: EpanetOut, period: number, start: string): { nodes: Set<string>; links: Set<string> } {
  const flows = out.values('link', 'flow', period)
  const linkIdx = new Map(out.linkIds.map((id, i) => [id, i]))
  const downOf = new Map<string, { link: string; to: string }[]>()
  for (const l of m.links.values()) {
    const q = flows[linkIdx.get(l.id) ?? -1] ?? 0
    if (Math.abs(q) < 1e-6) continue
    const [a, b] = q > 0 ? [l.from, l.to] : [l.to, l.from]
    const list = downOf.get(a)
    if (list) list.push({ link: l.id, to: b })
    else downOf.set(a, [{ link: l.id, to: b }])
  }
  const nodes = new Set<string>([start])
  const links = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const n = stack.pop()!
    for (const e of downOf.get(n) ?? []) {
      links.add(e.link)
      if (!nodes.has(e.to)) {
        nodes.add(e.to)
        stack.push(e.to)
      }
    }
  }
  return { nodes, links }
}

export type Limits = { lowPressure: number; highPressure: number; highVelocity: number }
/** Usual design checks: US in psi and ft/s, metric in m of head and m/s. */
export const DEFAULT_LIMITS = (us: boolean): Limits => (us ? { lowPressure: 35, highPressure: 100, highVelocity: 5 } : { lowPressure: 25, highPressure: 70, highVelocity: 1.5 })

export type Problem = {
  kind: 'node' | 'link'
  id: string
  issue: 'negative' | 'low' | 'high' | 'fast'
  /** The worst value over the run. */
  worst: number
  /** Report period of the worst value. */
  period: number
  /** How many report times are out of range. */
  count: number
}

/** Junctions with negative, low or high pressure and pipes with fast water, over every report time. */
export function findProblems(m: EpModel, out: EpanetOut, limits: Limits): Problem[] {
  const found: Problem[] = []
  out.nodeIds.forEach((id, i) => {
    if (m.nodes.get(id)?.kind !== 'junction') return
    const s = out.series('node', 'pressure', i)
    let min = Infinity
    let minAt = 0
    let max = -Infinity
    let maxAt = 0
    let neg = 0
    let low = 0
    let high = 0
    s.forEach((v, p) => {
      if (v < min) [min, minAt] = [v, p]
      if (v > max) [max, maxAt] = [v, p]
      if (v < 0) neg++
      else if (v < limits.lowPressure) low++
      if (v > limits.highPressure) high++
    })
    if (neg) found.push({ kind: 'node', id, issue: 'negative', worst: min, period: minAt, count: neg })
    else if (low) found.push({ kind: 'node', id, issue: 'low', worst: min, period: minAt, count: low })
    if (high) found.push({ kind: 'node', id, issue: 'high', worst: max, period: maxAt, count: high })
  })
  out.linkIds.forEach((id, i) => {
    if (m.links.get(id)?.kind !== 'pipe') return
    const s = out.series('link', 'velocity', i)
    let max = -Infinity
    let at = 0
    let n = 0
    s.forEach((v, p) => {
      const a = Math.abs(v)
      if (a > max) [max, at] = [a, p]
      if (a > limits.highVelocity) n++
    })
    if (n) found.push({ kind: 'link', id, issue: 'fast', worst: max, period: at, count: n })
  })
  const rank = { negative: 0, low: 1, high: 2, fast: 3 }
  return found.sort((a, b) => rank[a.issue] - rank[b.issue] || (a.issue === 'low' || a.issue === 'negative' ? a.worst - b.worst : b.worst - a.worst))
}

/** Rows as CSV text (quoted where needed). */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v == null) return ''
    const s = typeof v === 'number' ? (Number.isFinite(v) ? String(Number(v.toPrecision(6))) : '') : v
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n'
}

/** Save text as a file. */
export function download(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
