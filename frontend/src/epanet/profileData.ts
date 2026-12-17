/**
 * Profile data: a path through via nodes, the links along it (size, velocity, head
 * loss), what pumps and valves do to the grade, and the CSV.
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'
import { shortestPath, type PathStep, type ProfilePoint } from './analysis'
import { fmt } from './colors'

type Allow = (link: string, from: string, to: string) => boolean

/** The shortest path from the first stop through each via stop to the last; null if any leg isn't connected. */
export function pathVia(m: EpModel, stops: string[], allow?: Allow): PathStep[] | null {
  const s = stops.filter(Boolean)
  if (s.length < 2) return null
  let out: PathStep[] = []
  for (let i = 0; i + 1 < s.length; i++) {
    const leg = shortestPath(m, s[i], s[i + 1], allow)
    if (!leg) return null
    const base = out.length ? out[out.length - 1].at : 0
    const steps = leg.map((x) => ({ ...x, at: x.at + base }))
    out = out.length ? [...out, ...steps.slice(1)] : steps
  }
  return out
}

/** What a route needs from the results: each link's flow and status at a report time. */
export type LinkResults = { linkIds: string[]; values: (k: 'link', v: 'flow' | 'status', p: number) => ArrayLike<number> }

/** EPANET link status codes 0 to 2 are closed (see STATUS_TEXT in out.ts). */
export const isClosed = (status: number | null | undefined) => status != null && status <= 2
/** Flows smaller than this count as still water, so a route may cross the pipe either way. */
const STILL = 1e-5

/**
 * How a route was found: `flow` walks open links in the direction water moves at
 * that time, `open` walks open links either way, `any` is the plain shortest path.
 */
export type RouteMode = 'flow' | 'open' | 'any'

/**
 * The route for a profile. With results it follows the flow, so a path never runs
 * through a closed pipe or backwards through a PRV or pump; where no such route
 * exists it falls back to open links, then to any links.
 */
export function routeVia(m: EpModel, stops: string[], res: { out: LinkResults; period: number } | null, follow = true): { path: PathStep[]; mode: RouteMode } | null {
  if (res) {
    const idx = new Map(res.out.linkIds.map((id, i) => [id, i]))
    const q = res.out.values('link', 'flow', res.period)
    const st = res.out.values('link', 'status', res.period)
    const open: Allow = (id) => {
      const i = idx.get(id)
      return i == null || !isClosed(st[i])
    }
    const downstream: Allow = (id, a) => {
      const i = idx.get(id)
      const l = m.links.get(id)
      if (i == null || !l) return true
      if (isClosed(st[i])) return false
      const f = q[i]
      if (!Number.isFinite(f) || Math.abs(f) < STILL) return l.kind === 'pipe'
      return f > 0 ? a === l.from : a === l.to
    }
    if (follow) {
      const p = pathVia(m, stops, downstream)
      if (p) return { path: p, mode: 'flow' }
    }
    const p = pathVia(m, stops, open)
    if (p) return { path: p, mode: 'open' }
  }
  const p = pathVia(m, stops)
  return p ? { path: p, mode: 'any' } : null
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
  /** EPANET status code at that time (0 to 2 closed, 3 open, 4 active, ...). */
  status?: number | null
}

/** Each link along the path, in path order, with its results at a time. */
export function segments(m: EpModel, path: PathStep[], out: EpanetOut | null, period: number): Segment[] {
  const li = out ? new Map(out.linkIds.map((id, i) => [id, i])) : null
  const ni = out ? new Map(out.nodeIds.map((id, i) => [id, i])) : null
  const vel = out?.values('link', 'velocity', period)
  const hl = out?.values('link', 'headloss', period)
  const q = out?.values('link', 'flow', period)
  const head = out?.values('node', 'head', period)
  const st = out?.values('link', 'status', period)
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
      status: st && i >= 0 ? st[i] : null,
    })
  }
  return segs
}

export type Callout = { at: number; kind: 'pump' | 'valve'; link: string; text: string; detail: string; on: boolean; gain: number | null }

/** What each pump and valve on the path does to the grade, and its state, in words. */
export function callouts(m: EpModel, segs: Segment[], us: boolean, flowUnit = us ? 'cfs' : 'L/s'): Callout[] {
  const len = us ? 'ft' : 'm'
  const out: Callout[] = []
  for (const s of segs) {
    if (s.kind !== 'pump' && s.kind !== 'valve') continue
    const l = m.links.get(s.link)
    const g = s.gain
    const closed = isClosed(s.status)
    const still = s.flow != null && Math.abs(s.flow) < STILL
    const q = s.flow != null && !still ? `${fmt(Math.abs(s.flow))} ${flowUnit} through it` : ''
    if (s.kind === 'pump') {
      const off = closed || still
      out.push({
        at: (s.x0 + s.x1) / 2,
        kind: 'pump',
        link: s.link,
        on: !off,
        gain: g,
        // A pump that is off adds nothing: the grade on its far side comes from elsewhere (a tank, another pump).
        text: off ? `Pump ${s.link} is off` : g == null ? `Pump ${s.link}` : g >= 0 ? `Pump ${s.link} lifts the grade ${fmt(g)} ${len}` : `Pump ${s.link}: grade falls ${fmt(-g)} ${len}`,
        detail: off ? 'no flow through it now' : ['running', q].filter(Boolean).join(' · '),
      })
    } else {
      const type = String(l?.attrs.Type ?? 'Valve')
      const set = l?.attrs.Setting
      const unit = type === 'FCV' ? 'flow' : type === 'TCV' ? '' : us ? 'psi' : 'm'
      const setting = typeof set === 'number' ? `setting ${fmt(set)}${unit && unit !== 'flow' ? ` ${unit}` : ''}` : ''
      const state = closed ? 'closed' : s.status === 4 ? (type === 'PRV' ? `active · holds ${setting.replace('setting ', '')} downstream` : `active · ${setting}`) : `open${setting ? ` · ${setting}` : ''}`
      out.push({
        at: (s.x0 + s.x1) / 2,
        kind: 'valve',
        link: s.link,
        on: !closed,
        gain: g,
        text: g == null || Math.abs(g) < 0.05 ? `${type} ${s.link}` : g < 0 ? `${type} ${s.link} drops the grade ${fmt(-g)} ${len}` : `${type} ${s.link}: grade rises ${fmt(g)} ${len}`,
        detail: s.status == null ? setting : state,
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
