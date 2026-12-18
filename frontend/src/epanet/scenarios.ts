/**
 * Scenarios: named versions of one model's .inp text (the first is the base),
 * what changed between two of them, and how their results compare.
 */
import { OTHER_SECTIONS, type EpModel } from './inp'
import type { EpanetOut } from './out'
import { KIND_NAME, KIND_PLURAL } from './labels'

export type Scenario = { id: string; name: string; text: string }
export type ScenarioSet = { items: Scenario[]; active: string; compare: string | null }

export function newScenarioId(set: ScenarioSet): string {
  for (let i = 1; ; i++) if (!set.items.some((s) => s.id === `s${i}`)) return `s${i}`
}

const same = (a: unknown, b: unknown) => a === b || (a ?? '') === (b ?? '') || String(a ?? '').toUpperCase() === String(b ?? '').toUpperCase()

type Change = { what: string; attr: string; id: string; from: unknown; to: unknown }

const fmtV = (v: unknown) => (v === '' || v == null ? 'none' : typeof v === 'number' ? String(Number(v.toPrecision(5))) : String(v))

const OTHER_NAME: Record<string, string> = {
  STATUS: 'Initial status',
  CONTROLS: 'Controls',
  RULES: 'Rules',
  DEMANDS: 'Demands',
  PATTERNS: 'Patterns',
  CURVES: 'Curves',
  ENERGY: 'Energy settings',
  EMITTERS: 'Emitters',
  LEAKAGE: 'Leakage',
  SOURCES: 'Quality sources',
  REACTIONS: 'Reactions',
  MIXING: 'Tank mixing',
  QUALITY: 'Initial quality',
}

/** What changed in the inputs from `a` (the base) to `b`, as short lines a person reads. */
export function inputChanges(a: EpModel, b: EpModel, max = 8): { lines: string[]; count: number } {
  const lines: string[] = []
  let count = 0
  const changes: Change[] = []
  for (const [list, other] of [
    [a.nodes, b.nodes],
    [a.links, b.links],
  ] as const) {
    const added = [...other.keys()].filter((id) => !list.has(id))
    const removed = [...list.keys()].filter((id) => !other.has(id))
    for (const [ids, verb] of [
      [added, 'added'],
      [removed, 'removed'],
    ] as const) {
      if (!ids.length) continue
      count += ids.length
      const el = (id: string) => (verb === 'added' ? other.get(id)! : list.get(id)!)
      if (ids.length <= 2) for (const id of ids) lines.push(`${KIND_NAME[el(id).kind]} ${id} ${verb}`)
      else lines.push(`${ids.length} ${list === a.nodes ? 'nodes' : 'links'} ${verb}`)
    }
    for (const [id, x] of list) {
      const y = other.get(id)
      if (!y) continue
      for (const k of new Set([...Object.keys(x.attrs), ...Object.keys(y.attrs)])) {
        if (!same(x.attrs[k], y.attrs[k])) changes.push({ what: `${KIND_NAME[x.kind]} ${id}`, attr: k, id, from: x.attrs[k], to: y.attrs[k] })
      }
    }
  }
  // One change: say it. Many of the same attribute: count them (with the factor if it's the same for all).
  const byAttr = new Map<string, Change[]>()
  for (const c of changes) {
    const key = `${c.what.split(' ')[0]}|${c.attr}`
    byAttr.set(key, [...(byAttr.get(key) ?? []), c])
  }
  for (const [key, cs] of byAttr) {
    count += cs.length
    const [kind, attr] = key.split('|')
    if (cs.length === 1) {
      const c = cs[0]
      lines.push(`${c.what}: ${attr.toLowerCase()} ${fmtV(c.from)} → ${fmtV(c.to)}`)
      continue
    }
    const ratios = cs.map((c) => (typeof c.from === 'number' && typeof c.to === 'number' && c.from ? c.to / c.from : NaN))
    const r = ratios[0]
    const factor = Number.isFinite(r) && ratios.every((x) => Math.abs(x - r) < 1e-6) ? ` ×${Number(r.toPrecision(3))}` : ''
    lines.push(`${attr}${factor} at ${cs.length} ${KIND_PLURAL[kind.toLowerCase()].toLowerCase()}`)
  }
  for (const [x, y] of [
    [a.options, b.options],
    [a.times, b.times],
  ] as const) {
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (same(x[k], y[k])) continue
      count++
      lines.push(`${cap(k.toLowerCase())}: ${fmtV(x[k])} → ${fmtV(y[k])}`)
    }
  }
  // Controls, rules, status, demands, patterns and the like: which section, and for keyed lines which IDs.
  for (const sec of OTHER_SECTIONS) {
    const x = a.other?.[sec] ?? []
    const y = b.other?.[sec] ?? []
    if (x.join('\n') === y.join('\n')) continue
    count++
    const name = OTHER_NAME[sec]
    if (sec === 'CONTROLS' || sec === 'RULES' || sec === 'ENERGY' || sec === 'REACTIONS') {
      lines.push(`${name} changed`)
      continue
    }
    const byId = (l: string[]) => {
      const g = new Map<string, string[]>()
      for (const s of l) {
        const id = s.split(' ')[0]
        g.set(id, [...(g.get(id) ?? []), s])
      }
      return g
    }
    const gx = byId(x)
    const gy = byId(y)
    const ids = [...new Set([...gx.keys(), ...gy.keys()])].filter((id) => (gx.get(id) ?? []).join('\n') !== (gy.get(id) ?? []).join('\n'))
    if (sec === 'STATUS' && ids.length <= 3) lines.push(`${name}: ${ids.map((id) => `${id} ${(gy.get(id)?.[0].split(' ')[1] ?? 'default').toLowerCase()}`).join(', ')}`)
    else lines.push(`${name}: ${ids.length <= 3 ? ids.join(', ') : `${ids.length} changed`}`)
  }
  if (lines.length > max) return { lines: [...lines.slice(0, max - 1), `and ${lines.length - max + 1} more changes`], count }
  return { lines, count }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export type ResultSummary = {
  /** Junctions below the low-pressure limit at any time. */
  lowCount: number
  /** Lowest junction pressure over the run, where and when. */
  lowest: { value: number; id: string; period: number } | null
  /** The first time any tank is at its minimum level (empty), or null. */
  tankEmpty: { id: string; period: number } | null
  /** Peak total demand (cfs or the model's units). */
  peakDemand: number
  /** Junctions with negative pressure at any time. */
  negative: number
}

/** The numbers the compare panel shows, for one run. */
export function summarize(m: EpModel, out: EpanetOut, lowLimit: number): ResultSummary {
  const junction = out.nodeIds.map((id) => m.nodes.get(id)?.kind === 'junction')
  const low = new Set<number>()
  const neg = new Set<number>()
  let lowest: ResultSummary['lowest'] = null
  let tankEmpty: ResultSummary['tankEmpty'] = null
  let peakDemand = 0
  const tanks = out.nodeIds.map((id, i) => ({ id, i, n: m.nodes.get(id) })).filter((t) => t.n?.kind === 'tank')
  for (let p = 0; p < out.periods; p++) {
    const pr = out.values('node', 'pressure', p)
    const dem = out.values('node', 'demand', p)
    const head = tanks.length ? out.values('node', 'head', p) : null
    let total = 0
    for (let i = 0; i < pr.length; i++) {
      if (!junction[i]) continue
      total += dem[i]
      if (pr[i] < lowLimit) low.add(i)
      if (pr[i] < 0) neg.add(i)
      if (!lowest || pr[i] < lowest.value) lowest = { value: pr[i], id: out.nodeIds[i], period: p }
    }
    peakDemand = Math.max(peakDemand, total)
    if (!tankEmpty && head)
      for (const t of tanks) {
        const floor = Number(t.n!.attrs.Elevation) + Number(t.n!.attrs['Minimum level'])
        if (Number.isFinite(floor) && head[t.i] <= floor + 0.01) {
          tankEmpty = { id: t.id, period: p }
          break
        }
      }
  }
  return { lowCount: low.size, lowest, tankEmpty, peakDemand, negative: neg.size }
}

/**
 * Per-feature differences (this run minus the other), matched by ID, in this
 * run's order. NaN where the other run has no such element.
 */
export function differences(out: EpanetOut, other: EpanetOut, kind: 'node' | 'link', v: Parameters<EpanetOut['values']>[1], period: number, abs = false): Float32Array {
  const a = out.values(kind, v, period)
  const p2 = Math.min(period, other.periods - 1)
  const b = other.values(kind, v, p2)
  const ids = kind === 'node' ? out.nodeIds : out.linkIds
  const idx = new Map((kind === 'node' ? other.nodeIds : other.linkIds).map((id, i) => [id, i]))
  const d = new Float32Array(a.length)
  for (let i = 0; i < a.length; i++) {
    const j = idx.get(ids[i])
    d[i] = j == null ? NaN : abs ? Math.abs(a[i]) - Math.abs(b[j]) : a[i] - b[j]
  }
  return d
}

/** Largest change either way over the whole run (for a steady legend). */
export function differenceRange(out: EpanetOut, other: EpanetOut, kind: 'node' | 'link', v: Parameters<EpanetOut['values']>[1], abs = false): [number, number] {
  let lo = 0
  let hi = 0
  const step = Math.max(1, Math.ceil(out.periods / 60))
  for (let p = 0; p < out.periods; p += step) {
    for (const x of differences(out, other, kind, v, p, abs)) {
      if (!Number.isFinite(x)) continue
      if (x < lo) lo = x
      if (x > hi) hi = x
    }
  }
  return [lo, hi]
}
