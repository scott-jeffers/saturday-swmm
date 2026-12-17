/**
 * Water quality depth: fit chlorine decay to field readings, and plan
 * hydrant flushing that scours the most main with the fewest flushes.
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'
import { simulated, type Reading } from './calibration'

/** Set the global bulk (1/day) and wall (ft/day or m/day) decay coefficients. */
export function setReactions(text: string, kb: number, kw: number): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  // Drop global rates from every [REACTIONS] section (files can have two).
  let sec = ''
  const lines = text.split(/\r?\n/).filter((l) => {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(l)
    if (h) sec = h[1].toUpperCase()
    return !(sec === 'REACTIONS' && /^\s*GLOBAL\s+(BULK|WALL)\b/i.test(l))
  })
  let at = lines.findIndex((l) => /^\s*\[REACTIONS\]/i.test(l))
  if (at < 0) {
    let end = lines.findIndex((l) => /^\s*\[END\]/i.test(l))
    if (end < 0) end = lines.length
    lines.splice(end, 0, '[REACTIONS]', '')
    at = end
  }
  const fmt = (v: number) => String(Number(v.toPrecision(4)))
  lines.splice(at + 1, 0, ` Global Bulk      \t${fmt(kb)}`, ` Global Wall      \t${fmt(kw)}`)
  return lines.join(eol)
}

export function readReactions(text: string): { kb: number; kw: number } {
  const g = (k: string) => {
    const m = new RegExp(`^\\s*GLOBAL\\s+${k}\\s+(-?[\\d.eE+-]+)`, 'im').exec(text)
    return m ? Number(m[1]) : 0
  }
  return { kb: g('BULK'), kw: g('WALL') }
}

/** True when the model traces a chemical (not age or a source trace). */
export function isChemical(m: EpModel): boolean {
  const q = (m.options.QUALITY ?? 'NONE').trim().toUpperCase()
  return !!q && !/^(NONE|AGE|TRACE)\b/.test(q)
}

export type DecayFit = { kb: number; kw: number; rmse: number; tried: { kb: number; kw: number; rmse: number }[] }

/**
 * Fit bulk (and optionally wall) decay to quality readings: a grid over both,
 * then a golden-section refinement of the bulk rate at the best wall rate.
 */
export async function fitDecay(o: {
  text: string
  model: EpModel
  readings: Reading[]
  fitWall: boolean
  us: boolean
  solve: (texts: string[]) => Promise<(EpanetOut | null)[]>
  progress?: (msg: string) => void
}): Promise<DecayFit> {
  const qr = o.readings.filter((r) => r.variable === 'quality')
  if (!qr.length) throw new Error('No water quality readings.')
  // Root mean square error in the quality's own units (mg/L).
  const score = (out: EpanetOut | null) => {
    if (!out) return Infinity
    let s = 0
    let n = 0
    for (const r of qr) {
      const v = simulated(o.model, out, r)
      if (Number.isFinite(v)) ((s += (v - r.value) ** 2), n++)
    }
    return n ? Math.sqrt(s / n) : Infinity
  }
  const KB = [0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.8, 1.2, 2, 3.5, 6].map((x) => -x)
  const KW = o.fitWall ? [0, -0.05, -0.1, -0.2, -0.4, -0.8].map((x) => (o.us ? x : x * 0.3048)) : [readReactions(o.text).kw]
  const grid = KB.flatMap((kb) => KW.map((kw) => ({ kb, kw })))
  o.progress?.(`Trying ${grid.length} decay rates…`)
  const outs = await o.solve(grid.map((g) => setReactions(o.text, g.kb, g.kw)))
  const tried = grid.map((g, i) => ({ ...g, rmse: score(outs[i]) }))
  let best = tried.reduce((a, b) => (b.rmse < a.rmse ? b : a))
  // Refine the bulk rate between its grid neighbours (golden section on log scale).
  const k = KB.indexOf(best.kb)
  let lo = Math.log(-KB[Math.max(0, k - 1)])
  let hi = Math.log(-KB[Math.min(KB.length - 1, k + 1)])
  const g = (Math.sqrt(5) - 1) / 2
  const at = async (x: number) => {
    const [r] = await o.solve([setReactions(o.text, -Math.exp(x), best.kw)])
    const t = { kb: -Math.exp(x), kw: best.kw, rmse: score(r) }
    tried.push(t)
    return t.rmse
  }
  let c = hi - g * (hi - lo)
  let d = lo + g * (hi - lo)
  let fc = await at(c)
  let fd = await at(d)
  for (let i = 0; i < 8; i++) {
    o.progress?.(`Refining: step ${i + 1} of 8`)
    if (fc < fd) {
      hi = d
      d = c
      fd = fc
      c = hi - g * (hi - lo)
      fc = await at(c)
    } else {
      lo = c
      c = d
      fc = fd
      d = lo + g * (hi - lo)
      fd = await at(d)
    }
  }
  best = tried.reduce((a, b) => (b.rmse < a.rmse ? b : a))
  return { kb: best.kb, kw: best.kw, rmse: best.rmse, tried }
}

/** residual = pressure at the open hydrant while it flows. */
export type Flush = { hydrant: string; cleans: string[]; length: number; residual: number }
export type FlushPlan = { flushes: Flush[]; covered: number; total: number; tested: number; failed: number }

/**
 * A flushing plan: from one frozen-hour solve per candidate hydrant with the
 * flush flow added, the pipes it scours (velocity at or above `vTarget`), and
 * whether every junction stays above `minP`. Then a greedy cover: the flush
 * that scours the most new main first, until nothing more is gained.
 */
export function planFlushing(m: EpModel, base: EpanetOut | null, tests: { hydrant: string; out: EpanetOut | null }[], vTarget: number, minP: number, maxDia: number): FlushPlan {
  // A junction already under minP without flushing (a pump suction, a high spot) may not drop more than 1 unit.
  const floor = new Map<string, number>()
  if (base) {
    const bp = base.values('node', 'pressure', 0)
    base.nodeIds.forEach((id, i) => floor.set(id, Math.min(minP, bp[i] - 1)))
  }
  const pipes = [...m.links.values()].filter((l) => l.kind === 'pipe' && (maxDia <= 0 || Number(l.attrs.Diameter) <= maxDia))
  const len = new Map(pipes.map((l) => [l.id, Number(l.attrs.Length) || 0]))
  const total = [...len.values()].reduce((s, x) => s + x, 0)
  const opts: Flush[] = []
  let failed = 0
  for (const t of tests) {
    if (!t.out) {
      failed++
      continue
    }
    const v = t.out.values('link', 'velocity', 0)
    const p = t.out.values('node', 'pressure', 0)
    let bad = false
    t.out.nodeIds.forEach((id, i) => {
      if (m.nodes.get(id)?.kind === 'junction' && p[i] < (floor.get(id) ?? minP)) bad = true
    })
    const residual = p[t.out.nodeIds.indexOf(t.hydrant)]
    if (bad) continue
    const cleans = t.out.linkIds.filter((id, i) => len.has(id) && Math.abs(v[i]) >= vTarget)
    if (cleans.length) opts.push({ hydrant: t.hydrant, cleans, length: 0, residual })
  }
  const done = new Set<string>()
  const flushes: Flush[] = []
  for (;;) {
    let best: Flush | null = null
    let gain = 0
    for (const f of opts) {
      const g = f.cleans.reduce((s, id) => s + (done.has(id) ? 0 : len.get(id)!), 0)
      if (g > gain) [best, gain] = [f, g]
    }
    // Stop when a flush adds less than half a percent of the main.
    if (!best || gain <= 0.005 * total) break
    const fresh = best.cleans.filter((id) => !done.has(id))
    fresh.forEach((id) => done.add(id))
    flushes.push({ ...best, cleans: fresh, length: gain })
  }
  return { flushes, covered: [...done].reduce((s, id) => s + len.get(id)!, 0), total, tested: tests.length, failed }
}

/** Dead ends first: junctions with one link are the usual hydrant spots. */
export function hydrantOrder(m: EpModel): string[] {
  const deg = new Map<string, number>()
  for (const l of m.links.values()) for (const n of [l.from, l.to]) deg.set(n, (deg.get(n) ?? 0) + 1)
  return [...m.nodes.values()]
    .filter((n) => n.kind === 'junction')
    .map((n) => n.id)
    .sort((a, b) => (deg.get(a) ?? 0) - (deg.get(b) ?? 0))
}
