/**
 * The alien mission's facts and model work, with no screen code: which hydrants
 * the UFO drinks from, how thirsty it is, and the .inp text for each moment of
 * the game. Every result on the screen is a real EPANET run of the Downingtown
 * example; shutting a valve is a `LINK … CLOSED AT TIME` control in that run.
 *
 * To change a scene, edit SCENES: any junction ID can be a hydrant (alien.test.ts checks
 * that every scene dries the town when left alone and can be won).
 */
import { appendLine, sectionBody, setAttr, setOption, setSectionBody } from '../edit'
import { freezeAt } from '../fireflow'
import { tokens, type EpLink, type EpModel, type XY } from '../inp'
import type { EpanetOut } from '../out'

/**
 * A scene. They get harder: more valves, a thirstier UFO, emptier towers, then rust,
 * two UFOs, one that moves, and a place that has to keep its water.
 */
export type Scene = {
  place: string
  /** Each UFO's hydrants in order: caught at one, it moves to the next. */
  ufos: string[][]
  /** The most each UFO's pump pulls (cfs), and the hours until it pulls that much. */
  peak: number
  ramp: number
  /** How many valves that aren't needed are shown too. */
  extra: number
  /** How far from the hydrant its valves are drawn (ft), 130 when left out. */
  reach?: number
  /** Valves rusted open: they won't turn, so the next ones out have to be shut. */
  rusty?: string[]
  /** A junction that must keep good pressure for the catch to count. */
  keep?: string
  /** How full the towers are at 8 am, 0 to 1 (as the model has them when left out). */
  towers?: number
  /** Three stars need the catch by this many hours. */
  quick: number
  /** Seconds before the hand points at the valves. */
  hint: number
}

export const SCENES: Scene[] = [
  { place: 'Kerr Park', ufos: [['HDNGTWN_62']], peak: 12, ramp: 8, extra: 0, quick: 5, hint: 3.5 },
  { place: 'Borough Hall', ufos: [['HDNGTWN_61']], peak: 13, ramp: 7, extra: 2, quick: 5, hint: 8 },
  { place: 'Washington Ave', ufos: [['HDNGTWN_89']], peak: 14, ramp: 6, extra: 3, quick: 5, hint: 10 },
  { place: 'Boot Road', ufos: [['HDNGTWN_74']], peak: 14, ramp: 6, extra: 1, rusty: ['P825'], towers: 0.55, quick: 5, hint: 12 },
  { place: 'Saint Joseph School', ufos: [['HDNGTWN_29'], ['HDNGTWN_23']], peak: 8, ramp: 5, extra: 3, keep: 'J193', towers: 0.5, quick: 4, hint: 12 },
  { place: 'Downing Ave', ufos: [['HDNGTWN_53', 'HDNGTWN_52']], peak: 15, ramp: 6, extra: 1, reach: 95, towers: 0.5, quick: 5, hint: 14 },
  { place: 'Beech Street', ufos: [['HDNGTWN_73'], ['HDNGTWN_75']], peak: 8, ramp: 5, extra: 2, towers: 0.5, quick: 5, hint: 16 },
  { place: 'Green Street', ufos: [['HDNGTWN_89'], ['HDNGTWN_92']], peak: 9, ramp: 5, extra: 1, rusty: ['P135'], towers: 0.45, quick: 5, hint: 18 },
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
  // Patterns by the quarter hour, so a UFO can arrive or leave between hours. Each hour's value is written four times.
  t = ok(setOption(t, 'TIMES', 'Pattern Timestep', `0:${60 / PER_HOUR}`))
  const rows = sectionBody(t, 'PATTERNS')
    .split('\n')
    .map(tokens)
    .filter((x) => x.length > 1)
    .map(([id, ...v]) => `${id} ${v.flatMap((x) => Array(PER_HOUR).fill(x)).join(' ')}`)
  return ok(setSectionBody(t, 'PATTERNS', rows.join('\n')))
}

/** The same morning with the towers `full` (0 to 1) between their lowest and highest levels. */
export function withTowers(text: string, model: EpModel, full: number | undefined): string {
  if (full == null) return text
  for (const n of model.nodes.values()) {
    if (n.kind !== 'tank') continue
    const lo = Number(n.attrs['Minimum level'])
    text = ok(setAttr(text, model, { kind: 'node', id: n.id }, 'Initial level', Number((lo + full * (Number(n.attrs['Maximum level']) - lo)).toFixed(2))))
  }
  return text
}

/** How hard the UFO pulls, 0 to 1, `h` hours after it lands. */
export const thirst = (s: Pick<Scene, 'ramp'>, h: number) => Math.min(1, 0.2 + (0.8 * h) / s.ramp)

/** A UFO drinking at a hydrant, from one hour of the attack until another (or the end). */
export type Drink = { hydrant: string; from: number; to?: number }
export const firstDrinks = (s: Scene): Drink[] => s.ufos.map((route) => ({ hydrant: route[0], from: 0 }))

/** A valve turned at `hour` after the UFO lands: shut, or opened again. */
export type Shut = { pipe: string; hour: number; open?: boolean }

/** Stars for a catch: 3 for quick and tidy (no homes lost water, no valve shut that didn't need to be), 2 if no home lost water, else 1. */
export const starsFor = (hour: number, quick: number, lowestHomes: number, extraShut: number) => (lowestHomes < 0.98 ? 1 : hour <= quick && extraShut === 0 ? 3 : 2)

/** Cubic feet in a full bathtub (about 40 US gallons). */
export const BATHTUB_FT3 = 5.35

/** An attack: the morning, each UFO's draw at its hydrants, and each valve turned so far. */
export function attack(morningText: string, s: Scene | null, drinks: Drink[], shuts: Shut[]): string {
  const lines = morningText.split(/\r?\n/)
  if (s)
    drinks.forEach((d, k) => {
      // Quarter-hour multipliers. The run's patterns start at 8 am on day 2, so the attack is padded to line up.
      const pat = Array.from({ length: (START_HOUR + HOURS + 1) * PER_HOUR }, (_, i) => {
        const h = i / PER_HOUR - START_HOUR
        return h >= d.from && (d.to == null || h < d.to) ? thirst(s, h) : 0
      })
      for (let i = 0; i < pat.length; i += 12) appendLine(lines, 'PATTERNS', `UFO${k}  ${pat.slice(i, i + 12).map((x) => x.toFixed(3)).join(' ')}`)
      appendLine(lines, 'DEMANDS', `${d.hydrant}  ${s.peak}  UFO${k}  ;The alien`)
    })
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

export type Valve = { pipe: string; at: XY; rusty: boolean }

function touching(m: EpModel): (n: string) => EpLink[] {
  const t = new Map<string, EpLink[]>()
  for (const l of m.links.values()) for (const n of [l.from, l.to]) t.set(n, [...(t.get(n) ?? []), l])
  return (n) => t.get(n) ?? []
}
const other = (l: EpLink, n: string) => (l.from === n ? l.to : l.from)

/**
 * The valves of a scene: one on every pipe that meets a UFO's hydrant, one on every pipe past
 * a rusty valve, and `extra` more on the next pipes out, far enough apart to tap.
 */
export function valvesOf(m: EpModel, s: Scene): Valve[] {
  const links = touching(m)
  const pipesAt = (n: string) => links(n).filter((l) => l.kind === 'pipe')
  const out: Valve[] = []
  const add = (l: EpLink, from: string, feet: number, share: number, roomy = false): boolean => {
    if (out.some((v) => v.pipe === l.id)) return false
    const at = along(m, l.id, from, Math.min(feet, (Number(l.attrs.Length) || 0) * share))
    if (roomy && [...hydrants.map((h) => m.coords.get(h)!), ...(s.keep ? [m.coords.get(s.keep)!] : []), ...out.map((v) => v.at)].some((p) => feetBetween(p, at) < 125)) return false
    out.push({ pipe: l.id, at, rusty: Boolean(s.rusty?.includes(l.id)) })
    return true
  }
  const hydrants = s.ufos.flat()
  for (const h of hydrants) for (const l of pipesAt(h)) add(l, h, s.reach ?? 130, hydrants.includes(other(l, h)) ? 0.5 : 0.85)
  for (const r of s.rusty ?? []) {
    const l = m.links.get(r)!
    const far = hydrants.includes(l.from) ? l.to : l.from
    for (const n of pipesAt(far)) add(n, far, 120, 0.6)
  }
  const shown = out.map((v) => m.links.get(v.pipe)!)
  let left = s.extra
  for (const l of shown)
    for (const far of [l.from, l.to])
      for (const n of pipesAt(far)) if (left > 0 && add(n, far, 150, 0.5, true)) left--
  return out
}

/**
 * The fewest valves round the UFOs that stop the water, given what can be turned: spread out from each
 * hydrant until every way on is behind a valve, then leave out dead ends. Null if water still gets through.
 */
export function trapFor(m: EpModel, valves: Valve[], hydrants: string[]): string[] | null {
  const links = touching(m)
  const can = new Set(valves.filter((v) => !v.rusty).map((v) => v.pipe))
  const inside = new Set(hydrants)
  const todo = [...hydrants]
  const edge = new Set<string>()
  while (todo.length) {
    const n = todo.pop()!
    if (m.nodes.get(n)?.kind !== 'junction') return null
    for (const l of links(n)) {
      if (can.has(l.id)) {
        edge.add(l.id)
        continue
      }
      const o = other(l, n)
      if (!inside.has(o)) (inside.add(o), todo.push(o))
    }
  }
  const fed = (start: string): boolean => {
    const been = new Set([...inside, start])
    const next = [start]
    while (next.length) {
      const n = next.pop()!
      if (m.nodes.get(n)?.kind !== 'junction') return true
      for (const l of links(n)) {
        const o = other(l, n)
        if (!been.has(o)) (been.add(o), next.push(o))
      }
    }
    return false
  }
  return [...edge].filter((id) => {
    const l = m.links.get(id)!
    const out = [l.from, l.to].filter((n) => !inside.has(n))
    return out.length > 0 && fed(out[0])
  })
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
  for (const hydrant of SCENES.flatMap((s) => s.ufos.flat())) {
    const c = m.coords.get(hydrant)!
    const near = all.filter((id) => id !== hydrant && feetBetween(c, m.coords.get(id)!) > 180 && feetBetween(c, m.coords.get(id)!) < 800).sort((a, b) => feetBetween(c, m.coords.get(a)!) - feetBetween(c, m.coords.get(b)!))
    for (const id of near) {
      if (picked.filter((x) => feetBetween(c, m.coords.get(x)!) < 800).length >= 4) break
      if (picked.every((x) => feetBetween(m.coords.get(x)!, m.coords.get(id)!) > 200)) picked.push(id)
    }
  }
  return picked
}
