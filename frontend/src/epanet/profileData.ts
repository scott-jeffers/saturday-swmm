/**
 * Profile data: a path through via nodes, the links along it (size, velocity, head
 * loss), what pumps and valves do to the grade, and the CSV.
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'
import { shortestPath, type PathStep, type ProfilePoint } from './analysis'
import { fmt } from './colors'

/** The shortest path from the first stop through each via stop to the last; null if any leg isn't connected. */
export function pathVia(m: EpModel, stops: string[]): PathStep[] | null {
  const s = stops.filter(Boolean)
  if (s.length < 2) return null
  let out: PathStep[] = []
  for (let i = 0; i + 1 < s.length; i++) {
    const leg = shortestPath(m, s[i], s[i + 1])
    if (!leg) return null
    const base = out.length ? out[out.length - 1].at : 0
    const steps = leg.map((x) => ({ ...x, at: x.at + base }))
    out = out.length ? [...out, ...steps.slice(1)] : steps
  }
  return out
}

export type Segment = {
  link: string
  kind: string
  from: string
  to: string
  x0: number
  x1: number
  diameter: number | null
  velocity: number | null
  /** Head loss per 1,000 (pipes), or the head change across a pump or valve. */
  headloss: number | null
  flow: number | null
  /** Grade at the far end minus grade at the near end (along the path). */
  gain: number | null
}

/** Each link along the path, in path order, with its results at a time. */
export function segments(m: EpModel, path: PathStep[], out: EpanetOut | null, period: number): Segment[] {
  const li = out ? new Map(out.linkIds.map((id, i) => [id, i])) : null
  const ni = out ? new Map(out.nodeIds.map((id, i) => [id, i])) : null
  const vel = out?.values('link', 'velocity', period)
  const hl = out?.values('link', 'headloss', period)
  const q = out?.values('link', 'flow', period)
  const head = out?.values('node', 'head', period)
  const segs: Segment[] = []
  for (let k = 1; k < path.length; k++) {
    const id = path[k].link
    if (!id) continue
    const l = m.links.get(id)
    const i = li?.get(id) ?? -1
    const a = ni?.get(path[k - 1].node) ?? -1
    const b = ni?.get(path[k].node) ?? -1
    const d = l?.attrs.Diameter
    segs.push({
      link: id,
      kind: l?.kind ?? 'pipe',
      from: path[k - 1].node,
      to: path[k].node,
      x0: path[k - 1].at,
      x1: path[k].at,
      diameter: typeof d === 'number' ? d : null,
      velocity: vel && i >= 0 ? vel[i] : null,
      headloss: hl && i >= 0 ? Math.abs(hl[i]) : null,
      flow: q && i >= 0 ? q[i] : null,
      gain: head && a >= 0 && b >= 0 ? head[b] - head[a] : null,
    })
  }
  return segs
}

export type Callout = { at: number; kind: 'pump' | 'valve'; text: string }

/** What each pump and valve on the path does to the grade, in words. */
export function callouts(m: EpModel, segs: Segment[], us: boolean): Callout[] {
  const len = us ? 'ft' : 'm'
  const out: Callout[] = []
  for (const s of segs) {
    if (s.kind !== 'pump' && s.kind !== 'valve') continue
    const l = m.links.get(s.link)
    const g = s.gain
    if (s.kind === 'pump') {
      out.push({
        at: (s.x0 + s.x1) / 2,
        kind: 'pump',
        text: g == null ? `Pump ${s.link}` : g >= 0 ? `Pump ${s.link} adds ${fmt(g)} ${len}` : `Pump ${s.link}: grade falls ${fmt(-g)} ${len} (against the flow)`,
      })
    } else {
      const type = String(l?.attrs.Type ?? 'Valve')
      const set = l?.attrs.Setting
      const unit = type === 'FCV' ? 'flow' : type === 'TCV' ? '' : us ? 'psi' : 'm'
      const setting = typeof set === 'number' ? ` (setting ${fmt(set)}${unit && unit !== 'flow' ? ` ${unit}` : ''})` : ''
      out.push({
        at: (s.x0 + s.x1) / 2,
        kind: 'valve',
        text: g == null ? `${type} ${s.link}${setting}` : g <= 0 ? `${type} ${s.link} drops ${fmt(-g)} ${len}${setting}` : `${type} ${s.link}: grade rises ${fmt(g)} ${len}${setting}`,
      })
    }
  }
  return out
}

/** The profile as CSV rows: one per node, with the link that reaches it. */
export function profileRows(points: ProfilePoint[], segs: Segment[], pressure: (node: string) => number | null): (string | number | null)[][] {
  const byTo = new Map(segs.map((s) => [s.to, s]))
  return points.map((p, i) => {
    const s = i > 0 ? byTo.get(p.node) : undefined
    return [
      p.node,
      round(p.at),
      round(p.ground),
      round(p.head),
      round(p.minHead),
      round(p.maxHead),
      round(pressure(p.node)),
      s?.link ?? '',
      s?.kind ?? '',
      s ? round(s.diameter) : null,
      s ? round(s.velocity) : null,
      s ? round(s.headloss) : null,
    ]
  })
}
const round = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(6)))

/** Ends worth opening the Profile on: a source, a tank, and the junction with the lowest pressure over the run. */
export type ProfileEnds = { source: string | null; tank: string | null; lowest: { id: string; v: number; period: number } | null }

/**
 * The source is the first reservoir (else the first tank). The lowest junction is
 * the lowest pressure at any report time (not pump suction); without results, the highest junction.
 */
export function profileEnds(m: EpModel, out: { nodeIds: string[]; periods: number; values: (k: 'node', v: 'pressure', p: number) => ArrayLike<number> } | null): ProfileEnds {
  let source: string | null = null
  let tank: string | null = null
  for (const n of m.nodes.values()) {
    if (n.kind === 'reservoir' && !source) source = n.id
    if (n.kind === 'tank' && !tank) tank = n.id
  }
  source ??= tank
  let lowest: ProfileEnds['lowest'] = null
  if (out) {
    // Pump suction pressure comes from the supply level, so it is left out (as in the Report and the scenario compare).
    const suction = new Set([...m.links.values()].filter((l) => l.kind === 'pump').map((l) => l.from))
    const junction = out.nodeIds.map((id) => m.nodes.get(id)?.kind === 'junction' && !suction.has(id))
    for (let p = 0; p < out.periods; p++) {
      const v = out.values('node', 'pressure', p)
      for (let i = 0; i < junction.length; i++) if (junction[i] && Number.isFinite(v[i]) && (!lowest || v[i] < lowest.v)) lowest = { id: out.nodeIds[i], v: v[i], period: p }
    }
  } else {
    let hi = -Infinity
    for (const n of m.nodes.values()) {
      const e = Number(n.attrs.Elevation)
      if (n.kind === 'junction' && Number.isFinite(e) && e > hi) {
        hi = e
        lowest = { id: n.id, v: NaN, period: 0 }
      }
    }
  }
  return { source, tank, lowest }
}
