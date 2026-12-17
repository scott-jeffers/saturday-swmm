/**
 * Calibration: compare the run with field readings, and fit pipe roughness.
 *
 * Readings come as CSV or as an EPANET calibration file: `ID time value`
 * lines, where a line with only `time value` continues the ID above (EPANET's
 * own .dat layout). Times are hours (2.5) or h:mm (2:30). Values are in the
 * units the viewer shows: psi, cfs, ft, mg/L.
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'

export type CalVar = 'pressure' | 'head' | 'level' | 'flow' | 'quality'
export const CAL_VARS: { id: CalVar; label: string }[] = [
  { id: 'pressure', label: 'Pressure' },
  { id: 'head', label: 'Head' },
  { id: 'level', label: 'Tank level' },
  { id: 'flow', label: 'Flow' },
  { id: 'quality', label: 'Water quality' },
]

export type Reading = { id: string; variable: CalVar; hours: number; value: number }

function hoursOf(s: string): number {
  const m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s)
  if (m) return Number(m[1]) + Number(m[2]) / 60 + Number(m[3] ?? 0) / 3600
  return Number(s)
}

const VAR_WORDS: [RegExp, CalVar][] = [
  [/^press/i, 'pressure'],
  [/^head/i, 'head'],
  [/^(level|tank)/i, 'level'],
  [/^flow/i, 'flow'],
  [/^(qual|chlor|cl|age|conc)/i, 'quality'],
]
const varOf = (s: string): CalVar | null => VAR_WORDS.find(([re]) => re.test(s))?.[1] ?? null

/**
 * Read field readings. `fallback` is the variable for lines that don't name
 * one; a link ID reads as flow and a tank ID as level unless named.
 */
export function parseReadings(text: string, model: EpModel, fallback: CalVar = 'pressure'): { readings: Reading[]; unknown: string[] } {
  const readings: Reading[] = []
  const unknown = new Set<string>()
  let last = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim()
    if (!line) continue
    const t = line.split(/\s*[,\t]\s*|\s+/).filter(Boolean)
    let id: string
    let rest: string[]
    if (t.length === 2 && last) {
      id = last
      rest = t
    } else {
      id = t[0]
      rest = t.slice(1)
    }
    // A named variable anywhere after the ID.
    const named = rest.map(varOf).find((v) => v) ?? null
    const nums = rest.filter((x) => !varOf(x))
    if (nums.length < 2) continue
    const hours = hoursOf(nums[0])
    const value = Number(nums[1])
    if (!Number.isFinite(hours) || !Number.isFinite(value)) continue // a header row
    last = id
    const node = model.nodes.get(id)
    const link = model.links.get(id)
    if (!node && !link) {
      unknown.add(id)
      continue
    }
    // Node and link IDs can clash (Net1 has junction 10 and pipe 10): a node wins unless flow is asked for.
    const variable = named ?? (node && !(fallback === 'flow' && link) ? (node.kind === 'tank' && fallback === 'pressure' ? 'level' : fallback) : 'flow')
    readings.push({ id, variable, hours, value })
  }
  return { readings, unknown: [...unknown] }
}

/** The run's value of a reading's variable at its time (linear between report times). */
export function simulated(model: EpModel, out: EpanetOut, r: Reading): number {
  const isLink = r.variable === 'flow'
  const ids = isLink ? out.linkIds : out.nodeIds
  const i = ids.indexOf(r.id)
  if (i < 0) return NaN
  const v = r.variable === 'level' ? 'head' : r.variable
  const s = out.series(isLink ? 'link' : 'node', v as 'flow', i)
  const p = (r.hours * 3600 - out.reportStart) / out.reportStep
  if (p < 0 || p > out.periods - 1) return NaN
  const a = Math.floor(p)
  const b = Math.min(out.periods - 1, a + 1)
  let x = s[a] + (s[b] - s[a]) * (p - a)
  if (r.variable === 'level') x -= Number(model.nodes.get(r.id)?.attrs.Elevation ?? 0)
  // Flow readings rarely know the pipe's direction.
  if (isLink && r.value >= 0 && x < 0) x = -x
  return x
}

export type LocationFit = { id: string; variable: CalVar; n: number; meanObs: number; meanSim: number; meanError: number; rmse: number; points: { hours: number; obs: number; sim: number }[] }
export type FitSummary = { locations: LocationFit[]; rmse: Partial<Record<CalVar, number>>; correlation: number; n: number }

export function compare(model: EpModel, out: EpanetOut, readings: Reading[]): FitSummary {
  const by = new Map<string, LocationFit>()
  const sq: Partial<Record<CalVar, { s: number; n: number }>> = {}
  for (const r of readings) {
    const sim = simulated(model, out, r)
    if (!Number.isFinite(sim)) continue
    const k = `${r.variable}:${r.id}`
    const loc = by.get(k) ?? { id: r.id, variable: r.variable, n: 0, meanObs: 0, meanSim: 0, meanError: 0, rmse: 0, points: [] }
    loc.points.push({ hours: r.hours, obs: r.value, sim })
    by.set(k, loc)
    const q = (sq[r.variable] ??= { s: 0, n: 0 })
    q.s += (sim - r.value) ** 2
    q.n++
  }
  const locations = [...by.values()].map((l) => {
    l.points.sort((a, b) => a.hours - b.hours)
    l.n = l.points.length
    l.meanObs = l.points.reduce((s, p) => s + p.obs, 0) / l.n
    l.meanSim = l.points.reduce((s, p) => s + p.sim, 0) / l.n
    l.meanError = l.meanSim - l.meanObs
    l.rmse = Math.sqrt(l.points.reduce((s, p) => s + (p.sim - p.obs) ** 2, 0) / l.n)
    return l
  })
  const rmse: Partial<Record<CalVar, number>> = {}
  for (const [k, v] of Object.entries(sq)) rmse[k as CalVar] = Math.sqrt(v!.s / v!.n)
  // Correlation between location means (as in EPANET's calibration report).
  const xs = locations.map((l) => l.meanObs)
  const ys = locations.map((l) => l.meanSim)
  return { locations, rmse, correlation: pearson(xs, ys), n: locations.reduce((s, l) => s + l.n, 0) }
}

function pearson(x: number[], y: number[]): number {
  const n = x.length
  if (n < 2) return NaN
  const mx = x.reduce((a, b) => a + b, 0) / n
  const my = y.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my)
    sxx += (x[i] - mx) ** 2
    syy += (y[i] - my) ** 2
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN
}

/** One number to make small: each variable's mean squared error over the spread of its readings. */
export function misfit(model: EpModel, out: EpanetOut, readings: Reading[]): number {
  const spread = new Map<CalVar, number>()
  for (const v of new Set(readings.map((r) => r.variable))) {
    const xs = readings.filter((r) => r.variable === v).map((r) => r.value)
    const m = xs.reduce((a, b) => a + b, 0) / xs.length
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length)
    spread.set(v, Math.max(sd, Math.abs(m) * 0.05, 1e-6))
  }
  let s = 0
  let n = 0
  for (const r of readings) {
    const sim = simulated(model, out, r)
    if (!Number.isFinite(sim)) continue
    s += ((sim - r.value) / spread.get(r.variable)!) ** 2
    n++
  }
  return n ? s / n : Infinity
}

/** Pipe groups by size: roughness is fitted for each. */
export type PipeGroup = { id: string; label: string; pipes: string[] }

export function pipeGroups(model: EpModel, us: boolean): PipeGroup[] {
  const [a, b] = us ? [8, 12] : [200, 300]
  const u = us ? 'in' : 'mm'
  const g: PipeGroup[] = [
    { id: 'small', label: `Under ${a} ${u}`, pipes: [] },
    { id: 'mid', label: `${a} to ${b} ${u}`, pipes: [] },
    { id: 'large', label: `Over ${b} ${u}`, pipes: [] },
  ]
  for (const l of model.links.values()) {
    if (l.kind !== 'pipe') continue
    const d = Number(l.attrs.Diameter)
    g[d < a ? 0 : d <= b ? 1 : 2].pipes.push(l.id)
  }
  return g.filter((x) => x.pipes.length)
}

/** The model with each pipe's roughness multiplied by its group's factor. */
export function scaleRoughness(text: string, factor: Map<string, number>): string {
  let sec = ''
  return text
    .split(/\r?\n/)
    .map((line) => {
      const h = /^\s*\[([A-Za-z_]+)\]/.exec(line)
      if (h) {
        sec = h[1].toUpperCase()
        return line
      }
      if (sec !== 'PIPES') return line
      const semi = line.indexOf(';')
      const body = semi >= 0 ? line.slice(0, semi) : line
      const t = body.trim().split(/\s+/)
      const f = t[0] ? factor.get(t[0]) : undefined
      if (f == null || f === 1 || t.length < 6) return line
      t[5] = String(Number((Number(t[5]) * f).toPrecision(6)))
      return ` ${t.join('\t')}\t${semi >= 0 ? line.slice(semi) : ';'}`
    })
    .join('\n')
}

export const FACTORS = [0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.3, 1.4, 1.6]

/** Pipe → factor, from group → factor. */
export function factorMap(groups: PipeGroup[], f: Record<string, number>): Map<string, number> {
  const m = new Map<string, number>()
  for (const g of groups) for (const p of g.pipes) m.set(p, f[g.id] ?? 1)
  return m
}

/** Readings in EPANET's calibration file layout, for the sample download. */
export function readingsCsv(rs: Reading[]): string {
  return ['ID,Variable,Hours,Value', ...rs.map((r) => `${r.id},${r.variable},${Number(r.hours.toFixed(3))},${Number(r.value.toPrecision(5))}`)].join('\n')
}

/**
 * Fit roughness: one factor for every pipe first, then group by group (two
 * passes), trying each factor with the others held and keeping the best. `solve` runs many variants at once.
 */
export async function fitRoughness(
  text: string,
  model: EpModel,
  readings: Reading[],
  groups: PipeGroup[],
  solve: (texts: string[]) => Promise<(EpanetOut | null)[]>,
  progress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ factors: Record<string, number>; before: number; after: number }> {
  const f: Record<string, number> = Object.fromEntries(groups.map((g) => [g.id, 1]))
  const [base] = await solve([text])
  const before = base ? misfit(model, base, readings) : Infinity
  let best = before
  const total = (groups.length * 2 + 1) * FACTORS.length
  let done = 0
  // First all groups together (groups pull on the same pressures, so one at a time can wander), then each.
  {
    const outs = await solve(FACTORS.map((x) => scaleRoughness(text, factorMap(groups, Object.fromEntries(groups.map((g) => [g.id, x]))))))
    done += FACTORS.length
    progress?.(done, total)
    outs.forEach((o, i) => {
      if (!o) return
      const m = misfit(model, o, readings)
      if (m < best - 1e-12) {
        best = m
        for (const g of groups) f[g.id] = FACTORS[i]
      }
    })
  }
  for (let pass = 0; pass < 2; pass++)
    for (const g of groups) {
      if (signal?.aborted) return { factors: f, before, after: best }
      const texts = FACTORS.map((x) => scaleRoughness(text, factorMap(groups, { ...f, [g.id]: x })))
      const outs = await solve(texts)
      done += FACTORS.length
      progress?.(done, total)
      outs.forEach((o, i) => {
        if (!o) return
        const m = misfit(model, o, readings)
        if (m < best - 1e-12) {
          best = m
          f[g.id] = FACTORS[i]
        }
      })
    }
  return { factors: f, before, after: best }
}
