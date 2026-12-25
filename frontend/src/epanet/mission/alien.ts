/**
 * The alien mission's facts and model work, with no screen code: which hydrants
 * the UFO drinks from, how thirsty it is, and the .inp text for each moment of
 * the game. Every result on the screen is a real EPANET run of the Downingtown
 * example; shutting a valve is a `LINK … CLOSED AT TIME` control in that run.
 *
 * To move the UFO, change a stop's `hydrant` (any junction ID) and `place`.
 */
import { appendLine, sectionBody, setOption } from '../edit'
import { freezeAt } from '../fireflow'
import { tokens, type EpLink, type EpModel, type XY } from '../inp'
import type { EpanetOut } from '../out'

/** `peak`: the most the UFO's pump pulls (cfs). `ramp`: hours until it pulls that much. */
/** `extra`: how many valves that don't trap it are shown too. */
export type Stop = { hydrant: string; place: string; peak: number; ramp: number; extra: number }

export const STOPS: Stop[] = [
  { hydrant: 'HDNGTWN_62', place: 'Kerr Park', peak: 12, ramp: 8, extra: 0 },
  { hydrant: 'HDNGTWN_61', place: 'Borough Hall', peak: 13, ramp: 7, extra: 2 },
  { hydrant: 'HDNGTWN_89', place: 'Washington Ave', peak: 14, ramp: 6, extra: 3 },
]

/** The attack starts at 8 am on day 2 of the model and lasts this many hours. */
export const START_HOUR = 32
export const HOURS = 14
/** Report periods per hour. */
export const PER_HOUR = 4
/** A tap runs properly at 20 psi or more (the usual lowest allowed main pressure), and is weak below 30. */
export const GOOD_PSI = 20
export const WEAK_PSI = 30

const ok = (r: { text: string } | { error: string }) => {
  if ('error' in r) throw new Error(r.error)
  return r.text
}

/** The model without its chlorine, which the game doesn't show and which slows each run. */
export const withoutQuality = (text: string) => ok(setOption(text, 'OPTIONS', 'Quality', 'NONE'))

/** The day's start: the model at 8 am with that hour's tank levels, set to run for the length of an attack. */
export function morning(text: string, model: EpModel, day: EpanetOut): string {
  let t = freezeAt(text, model, day, START_HOUR)
  t = ok(setOption(t, 'TIMES', 'Duration', `${HOURS}:00`))
  t = ok(setOption(t, 'TIMES', 'Hydraulic Timestep', '0:15'))
  t = ok(setOption(t, 'TIMES', 'Report Timestep', `0:${60 / PER_HOUR}`))
  // Taps slow down as pressure falls, as real ones do.
  t = ok(setOption(t, 'OPTIONS', 'Demand Model', 'PDA'))
  t = ok(setOption(t, 'OPTIONS', 'Required Pressure', String(GOOD_PSI)))
  return t
}

/** How hard the UFO pulls, 0 to 1, `h` hours after it lands. */
export const thirst = (s: Stop, h: number) => Math.min(1, 0.2 + (0.8 * h) / s.ramp)

/** A valve turned at `hour` after the UFO lands: shut, or opened again. */
export type Shut = { pipe: string; hour: number; open?: boolean }

/** Stars for a catch: 3 for quick and tidy (no homes cut off, no valve shut that didn't need to be), 2 if no home lost water, else 1. */
export const starsFor = (hour: number, lowestHomes: number, extraShut: number) => (lowestHomes < 0.98 ? 1 : hour <= 5 && extraShut === 0 ? 3 : 2)

/** Cubic feet in a full bathtub (about 40 US gallons). */
export const BATHTUB_FT3 = 5.35

/** An attack: the morning, the UFO's draw at the hydrant, and each valve turned so far. */
export function attack(morningText: string, s: Stop | null, shuts: Shut[]): string {
  const lines = morningText.split(/\r?\n/)
  if (s) {
    // Hourly multipliers from 8 am: the pattern starts at START_HOUR, so it is padded to line up.
    const pat = Array.from({ length: START_HOUR + HOURS + 1 }, (_, h) => (h < START_HOUR ? 0 : thirst(s, h - START_HOUR)))
    for (let i = 0; i < pat.length; i += 12) appendLine(lines, 'PATTERNS', `UFO  ${pat.slice(i, i + 12).map((x) => x.toFixed(3)).join(' ')}`)
    appendLine(lines, 'DEMANDS', `${s.hydrant}  ${s.peak}  UFO  ;The alien`)
  }
  for (const c of shuts) appendLine(lines, 'CONTROLS', `LINK ${c.pipe} ${c.open ? 'OPEN' : 'CLOSED'} AT TIME ${c.hour.toFixed(2)}`)
  return lines.join('\n')
}

/** Homes' share of the town's water use at each junction (adds to 1). */
export function homeWeights(text: string): Map<string, number> {
  const w = new Map<string, number>()
  let total = 0
  for (const line of sectionBody(text, 'DEMANDS').split('\n')) {
    const t = tokens(line)
    if (t[2] !== 'RES') continue
    const q = Number(t[1]) || 0
    w.set(t[0], (w.get(t[0]) ?? 0) + q)
    total += q
  }
  for (const [k, v] of w) w.set(k, v / (total || 1))
  return w
}

/** Share of homes (0 to 1) with good pressure, from pressures by node order. */
export function homesOk(ids: string[], pressure: ArrayLike<number>, w: Map<string, number>): number {
  let s = 0
  for (let i = 0; i < ids.length; i++) if (pressure[i] >= GOOD_PSI) s += w.get(ids[i]) ?? 0
  return s
}

/** A point `feet` along a pipe from node `from` (the model's coordinates are longitude and latitude). */
function along(m: EpModel, pipe: string, from: string, feet: number): XY {
  const l = m.links.get(pipe)!
  let pts = [m.coords.get(l.from)!, ...(m.vertices.get(pipe) ?? []), m.coords.get(l.to)!]
  if (l.from !== from) pts = pts.reverse()
  let left = feet
  for (let i = 1; i < pts.length; i++) {
    const d = feetBetween(pts[i - 1], pts[i])
    if (left <= d || i === pts.length - 1) {
      const f = d ? Math.min(1, left / d) : 0
      return [pts[i - 1][0] + f * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + f * (pts[i][1] - pts[i - 1][1])]
    }
    left -= d
  }
  return pts[0]
}
export const feetBetween = (a: XY, b: XY) => Math.hypot((b[0] - a[0]) * 365220 * Math.cos((a[1] * Math.PI) / 180), (b[1] - a[1]) * 364320)

/** `key`: one of the valves that trap the UFO. The others are on dead ends or the next pipes out. */
export type Valve = { pipe: string; at: XY; key: boolean }

/** The valves to show at a stop: one on every pipe that meets the hydrant, and up to `extra` further out, far enough apart to tap. */
export function valvesNear(m: EpModel, hydrant: string, extra: number): Valve[] {
  const touching = new Map<string, EpLink[]>()
  for (const l of m.links.values()) for (const n of [l.from, l.to]) touching.set(n, [...(touching.get(n) ?? []), l])
  const pipesAt = (n: string) => (touching.get(n) ?? []).filter((l) => l.kind === 'pipe')
  const length = (id: string) => Number(m.links.get(id)!.attrs.Length) || 0
  const inner = pipesAt(hydrant)
  /** Can water get to `node` from a tank or reservoir without passing the hydrant? A dead-end street can't feed the UFO. */
  const fed = (node: string): boolean => {
    const been = new Set([hydrant, node])
    const todo = [node]
    while (todo.length) {
      const n = todo.pop()!
      if (m.nodes.get(n)?.kind !== 'junction') return true
      for (const l of touching.get(n) ?? []) {
        const o = l.from === n ? l.to : l.from
        if (!been.has(o)) (been.add(o), todo.push(o))
      }
    }
    return false
  }
  const out: Valve[] = inner.map((l) => ({ pipe: l.id, key: fed(l.from === hydrant ? l.to : l.from), at: along(m, l.id, hydrant, Math.min(130, length(l.id) * 0.85)) }))
  const seen = new Set(inner.map((l) => l.id))
  for (const l of inner) {
    const far = l.from === hydrant ? l.to : l.from
    for (const n of pipesAt(far)) {
      if (out.length >= inner.length + extra) return out
      if (seen.has(n.id)) continue
      seen.add(n.id)
      const at = along(m, n.id, far, Math.min(150, length(n.id) / 2))
      if ([m.coords.get(hydrant)!, ...out.map((v) => v.at)].every((p) => feetBetween(p, at) > 95) && feetBetween(m.coords.get(hydrant)!, at) < 340) out.push({ pipe: n.id, at, key: false })
    }
  }
  return out
}

/** Junctions to draw a house at: spread over the town, plus the nearest few to each stop. */
export function houseNodes(m: EpModel, w: Map<string, number>, spread: number): string[] {
  const all = [...w.keys()].filter((id) => m.coords.has(id))
  const picked: string[] = []
  const gap = new Map(all.map((id) => [id, Infinity]))
  let next = all[0]
  while (picked.length < spread && next) {
    picked.push(next)
    const at = m.coords.get(next)!
    for (const id of all) gap.set(id, Math.min(gap.get(id)!, feetBetween(at, m.coords.get(id)!)))
    next = all.reduce((a, b) => (gap.get(b)! > gap.get(a)! ? b : a))
  }
  for (const s of STOPS) {
    const c = m.coords.get(s.hydrant)!
    const near = all.filter((id) => id !== s.hydrant && feetBetween(c, m.coords.get(id)!) > 180 && feetBetween(c, m.coords.get(id)!) < 800).sort((a, b) => feetBetween(c, m.coords.get(a)!) - feetBetween(c, m.coords.get(b)!))
    for (const id of near) {
      if (picked.filter((x) => feetBetween(c, m.coords.get(x)!) < 800).length >= 4) break
      if (picked.every((x) => feetBetween(m.coords.get(x)!, m.coords.get(id)!) > 200)) picked.push(id)
    }
  }
  return picked
}
