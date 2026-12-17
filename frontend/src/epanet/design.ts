/**
 * Design optimisation: the cheapest set of pipe upsizes that brings every
 * junction to a minimum pressure (and every pipe under a top velocity) at the
 * busiest hour, optionally with growth and a fire flow on top.
 *
 * Method (a greedy heuristic, like the "most benefit per dollar" passes in
 * commercial tools): freeze the network at its peak hour, then repeatedly try
 * the next size up on the pipes with the steepest head loss, keep the one that
 * cuts the shortfall most per dollar, and stop when the goal is met. A last
 * pass steps each upsized pipe back down where the goal still holds. The order
 * the pipes were chosen in is their priority for a capital plan.
 */
import { formatLine } from './edit'
import { tokens, type EpModel } from './inp'
import type { EpanetOut } from './out'

export type CostRow = { d: number; cost: number }

/** Rough installed cost of new ductile iron main, $ per ft by inch size (2025, urban street, before markups). */
export const US_COSTS: CostRow[] = [
  { d: 6, cost: 250 },
  { d: 8, cost: 300 },
  { d: 10, cost: 360 },
  { d: 12, cost: 420 },
  { d: 16, cost: 560 },
  { d: 20, cost: 700 },
  { d: 24, cost: 850 },
  { d: 30, cost: 1100 },
  { d: 36, cost: 1350 },
]
/** The same per metre by mm size. */
export const SI_COSTS: CostRow[] = [
  { d: 150, cost: 820 },
  { d: 200, cost: 980 },
  { d: 250, cost: 1180 },
  { d: 300, cost: 1380 },
  { d: 400, cost: 1840 },
  { d: 500, cost: 2300 },
  { d: 600, cost: 2790 },
  { d: 750, cost: 3610 },
  { d: 900, cost: 4430 },
]

/** "size cost" per line (commas, tabs or spaces), sorted by size. */
export function parseCosts(s: string): CostRow[] {
  const rows: CostRow[] = []
  for (const line of s.split(/\r?\n/)) {
    const t = line.replace(/[$,]/g, ' ').trim().split(/\s+/).map(Number)
    if (t.length >= 2 && t[0] > 0 && t[1] > 0) rows.push({ d: t[0], cost: t[1] })
  }
  return rows.sort((a, b) => a.d - b.d)
}
export const formatCosts = (rows: CostRow[]) => rows.map((r) => `${r.d}\t${r.cost}`).join('\n')

/** The smallest listed size above `d`, or null. */
export function nextSize(costs: CostRow[], d: number): CostRow | null {
  return costs.find((r) => r.d > d + 1e-9) ?? null
}
/** Cost per length of a size (the next listed size up when it isn't listed). */
export function unitCost(costs: CostRow[], d: number): number {
  const r = costs.find((c) => c.d >= d - 1e-9) ?? costs[costs.length - 1]
  return r ? r.cost : 0
}

/** The report period with the most junction demand. */
export function peakPeriod(model: EpModel, out: EpanetOut): number {
  let best = -1
  let at = 0
  for (let p = 0; p < out.periods; p++) {
    const d = out.values('node', 'demand', p)
    let s = 0
    out.nodeIds.forEach((id, i) => model.nodes.get(id)?.kind === 'junction' && (s += Math.max(0, d[i])))
    if (s > best) {
      best = s
      at = p
    }
  }
  return at
}

/** Rewrite pipe diameters in one pass over [PIPES]. */
export function setDiameters(text: string, sizes: Map<string, number>): string {
  if (!sizes.size) return text
  const lines = text.split(/\r?\n/)
  let sec = ''
  for (let i = 0; i < lines.length; i++) {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(lines[i])
    if (h) {
      sec = h[1].toUpperCase()
      continue
    }
    if (sec !== 'PIPES') continue
    const semi = lines[i].indexOf(';')
    const t = tokens(semi >= 0 ? lines[i].slice(0, semi) : lines[i])
    const d = t.length >= 5 ? sizes.get(t[0]) : undefined
    if (d == null) continue
    t[4] = String(d)
    lines[i] = formatLine(t, semi >= 0 ? lines[i].slice(semi) : ';')
  }
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n')
}

export type Goal = { minP: number; maxV: number }
export type Check = { penalty: number; low: number; fast: number; worstP: number; worstNode: string; maxV: number }

/** How far a solved (frozen) network is from the goal. Penalty 0 = met. */
export function check(m: EpModel, out: EpanetOut, goal: Goal, period = 0, skip?: Set<string>): Check {
  const p = out.values('node', 'pressure', period)
  const v = out.values('link', 'velocity', period)
  let pen = 0
  let low = 0
  let fast = 0
  let worstP = Infinity
  let worstNode = ''
  let maxV = 0
  out.nodeIds.forEach((id, i) => {
    if (m.nodes.get(id)?.kind !== 'junction' || skip?.has(id)) return
    if (p[i] < worstP) [worstP, worstNode] = [p[i], id]
    if (p[i] < goal.minP - 1e-6) {
      low++
      pen += goal.minP - p[i]
    }
  })
  out.linkIds.forEach((id, i) => {
    if (m.links.get(id)?.kind !== 'pipe') return
    const a = Math.abs(v[i])
    maxV = Math.max(maxV, a)
    if (goal.maxV > 0 && a > goal.maxV + 1e-6) {
      fast++
      // A velocity unit over counts like 2 pressure units under.
      pen += 2 * (a - goal.maxV)
    }
  })
  return { penalty: pen, low, fast, worstP, worstNode, maxV }
}

export type Change = { pipe: string; from: number; to: number; length: number; cost: number; rank: number }
export type DesignResult = { changes: Change[]; before: Check; after: Check; met: boolean; cost: number; runs: number; sizes: Map<string, number>; tooHigh: string[] }

export type DesignInput = {
  frozen: string
  model: EpModel
  goal: Goal
  costs: CostRow[]
  /** Pipes that may be upsized (default all pipes). */
  allowed?: Set<string>
  /** Candidates tried per round. */
  perRound?: number
  maxRounds?: number
  /** Solve several texts (in any order, in parallel), null for a failed run. */
  solve: (texts: string[]) => Promise<(EpanetOut | null)[]>
  progress?: (msg: string) => void
  signal?: AbortSignal
}

export async function optimise(o: DesignInput): Promise<DesignResult> {
  const { model, goal, costs } = o
  const perRound = o.perRound ?? 16
  const maxRounds = o.maxRounds ?? 80
  const pipes = [...model.links.values()].filter((l) => l.kind === 'pipe' && (!o.allowed || o.allowed.has(l.id)))
  const orig = new Map(pipes.map((l) => [l.id, Number(l.attrs.Diameter) || 0]))
  const len = new Map(pipes.map((l) => [l.id, Number(l.attrs.Length) || 0]))
  const sizes = new Map<string, number>()
  const cur = (id: string) => sizes.get(id) ?? orig.get(id)!
  let runs = 0
  const solve = async (texts: string[]) => {
    runs += texts.length
    return o.solve(texts)
  }
  const [base] = await solve([o.frozen])
  if (!base) throw new Error('The model wouldn’t run at its peak hour.')
  // Junctions that miss the goal even with every pipe three times as big
  // (next to no head loss): no pipe fixes those. They sit too high for their
  // tank, reservoir or valve setting and need a booster or a zone change.
  const huge = new Map(pipes.map((l) => [l.id, Math.max(orig.get(l.id)! * 3, costs[costs.length - 1]?.d ?? 0)]))
  const [ideal] = await solve([setDiameters(o.frozen, huge)])
  const tooHigh = new Set<string>()
  if (ideal) {
    const p = ideal.values('node', 'pressure', 0)
    ideal.nodeIds.forEach((id, i) => model.nodes.get(id)?.kind === 'junction' && p[i] < goal.minP - 1e-6 && tooHigh.add(id))
  }
  const ck = (r: EpanetOut) => check(model, r, goal, 0, tooHigh)
  const before = ck(base)
  let now = before
  let out = base
  const rank: string[] = []
  const stepCost = (id: string, to: number) => len.get(id)! * (unitCost(costs, to) - (sizes.has(id) ? unitCost(costs, cur(id)) : 0))

  for (let round = 0; round < maxRounds && now.penalty > 1e-6; round++) {
    if (o.signal?.aborted) break
    o.progress?.(`Round ${round + 1}: worst ${now.worstP.toFixed(1)} at ${now.worstNode}, ${now.low} low, ${now.fast} fast`)
    // Steepest head loss first: those pipes are where the pressure goes.
    const hl = out.values('link', 'headloss', 0)
    const vel = out.values('link', 'velocity', 0)
    const idx = new Map(out.linkIds.map((id, i) => [id, i]))
    const cands = pipes
      .filter((l) => nextSize(costs, cur(l.id)))
      .map((l) => {
        const i = idx.get(l.id)
        const slope = i == null ? 0 : Math.abs(hl[i])
        const fast = i != null && goal.maxV > 0 && Math.abs(vel[i]) > goal.maxV ? 1e6 : 0
        return { id: l.id, score: fast + slope * Math.log1p(len.get(l.id)!) }
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, perRound)
    if (!cands.length) break
    const trial = cands.map((c) => ({ id: c.id, to: nextSize(costs, cur(c.id))!.d }))
    const res = await solve(trial.map((t) => setDiameters(o.frozen, new Map([...sizes, [t.id, t.to]]))))
    let best = -1
    let bestScore = 0
    let bestCheck: Check | null = null
    res.forEach((r, i) => {
      if (!r) return
      const c = ck(r)
      const gain = now.penalty - c.penalty
      const s = gain / Math.max(1, stepCost(trial[i].id, trial[i].to))
      if (gain > 1e-6 && s > bestScore) [best, bestScore, bestCheck] = [i, s, c]
    })
    if (best < 0) break
    const t = trial[best]
    sizes.set(t.id, t.to)
    if (!rank.includes(t.id)) rank.push(t.id)
    now = bestCheck!
    out = res[best]!
  }

  // Step back down where the goal still holds (largest cost saving first).
  if (now.penalty <= 1e-6) {
    const order = [...sizes.keys()].sort((a, b) => len.get(b)! * unitCost(costs, cur(b)) - len.get(a)! * unitCost(costs, cur(a)))
    for (const id of order) {
      if (o.signal?.aborted) break
      const prev = [...costs].reverse().find((r) => r.d < cur(id) - 1e-9 && r.d > orig.get(id)! + 1e-9)?.d ?? orig.get(id)!
      const trialSizes = new Map(sizes)
      if (prev === orig.get(id)) trialSizes.delete(id)
      else trialSizes.set(id, prev)
      const [r] = await solve([setDiameters(o.frozen, trialSizes)])
      if (r && ck(r).penalty <= 1e-6) {
        sizes.clear()
        trialSizes.forEach((v, k) => sizes.set(k, v))
        now = ck(r)
      }
    }
  }

  const changes: Change[] = rank
    .filter((id) => sizes.has(id))
    .map((id, i) => ({ pipe: id, from: orig.get(id)!, to: sizes.get(id)!, length: len.get(id)!, cost: len.get(id)! * unitCost(costs, sizes.get(id)!), rank: i + 1 }))
  return { changes, before, after: now, met: now.penalty <= 1e-6, cost: changes.reduce((s, c) => s + c.cost, 0), runs, sizes, tooHigh: [...tooHigh] }
}

/** Spread changes over years by budget, in priority order (a pipe never splits across years). */
export function phase(changes: Change[], budget: number, startYear: number): (Change & { year: number })[] {
  let year = startYear
  let spent = 0
  return changes.map((c) => {
    if (budget > 0 && spent > 0 && spent + c.cost > budget) {
      year++
      spent = 0
    }
    spent += c.cost
    return { ...c, year }
  })
}

export function planCsv(rows: (Change & { year: number })[], us: boolean): string {
  const lu = us ? 'ft' : 'm'
  const du = us ? 'in' : 'mm'
  return [`priority,year,pipe,from_${du},to_${du},length_${lu},cost_usd`, ...rows.map((r) => [r.rank, r.year, r.pipe, r.from, r.to, r.length.toFixed(0), Math.round(r.cost)].join(','))].join('\n')
}
