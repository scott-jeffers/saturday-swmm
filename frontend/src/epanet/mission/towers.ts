/**
 * Level 2, water towers: the model work, with no screen code. The town is fed only by the
 * game's own towers, at 8 am on the Downingtown example's second day. A tower is a fixed
 * water level: the ground it stands on plus its legs. Every colour on the screen is a real
 * EPANET run, and a taller tower gives more pressure (about 1 psi for each 2.3 ft).
 *
 * To change a stage, edit STAGES: towers.test.ts plays every way through each one.
 */
import { appendLine } from '../edit'
import type { EpModel, XY } from '../inp'
import type { EpanetOut } from '../out'
import { homeWeights, WEAK_PSI } from './alien'
import { closed, ENOUGH, heldAt, homeMeter, PUMPS, type Meter, type Rules, type Run } from './rules'

/** A place a tower can stand: the ground (ft) and the junction its pipe joins. */
export type Site = { id: string; name: string; node: string; ground: number }
export const SITES = {
  park: { id: 'park', name: 'Kerr Park', node: 'HDNGTWN_62', ground: 239 },
  uwchlan: { id: 'uwchlan', name: 'Uwchlan Ave', node: 'J27', ground: 319 },
  norwood: { id: 'norwood', name: 'Norwood Road', node: 'J15', ground: 385 },
  southwind: { id: 'southwind', name: 'Southwind Hill', node: 'J429', ground: 500 },
} satisfies Record<string, Site>
export type SiteId = keyof typeof SITES

/** One piece of a tower's legs (ft). */
export const LEG_FT = 20
/** Too much push: a pipe bursts above this (psi). Real mains take more; this is the game's line. */
export const BURST_PSI = 120
/** The pipe up to Southwind Hill. In the game it has a valve where the real booster pump is. */
export const HILL_PIPE = 'HILL_PIPE'
export const HILL_VALVE_AT = 'SOUTHWIND_S'

/** The game so far: where each tower stands, its legs, and the valve on the hill's pipe. */
export type Build = { towers: { site: SiteId; legs: number }[]; shut: boolean }
export type Stage = {
  title: string
  /** Before the alien, and after. */
  before: Build
  start: Build
  /** The most legs a tower can have, and the pieces the player has (no limit when left out). */
  tallest: number
  pieces?: number
  /** Hills the tower can move to. Its legs stay behind, so a wrong hill costs pieces. */
  hills?: SiteId[]
  /** The hill has its own tower, and a valve on the pipe between. */
  hill?: boolean
  /** A way to win with the fewest pieces: what the hand points to. */
  best: Build
  /** Seconds before the hand points. */
  hint: number
}

const one = (site: SiteId, legs: number): Build => ({ towers: [{ site, legs }], shut: false })
const two = (town: number, hill: number, shut: boolean): Build => ({ towers: [{ site: 'norwood', legs: town }, { site: 'southwind', legs: hill }], shut })

export const STAGES: Stage[] = [
  { title: 'Make it tall!', before: one('park', 10), start: one('park', 3), tallest: 11, best: one('park', 10), hint: 3 },
  { title: 'Find the best hill!', before: one('norwood', 4), start: one('park', 0), tallest: 5, pieces: 5, hills: ['park', 'uwchlan', 'norwood'], best: one('norwood', 3), hint: 12 },
  { title: 'Two towers!', before: two(3, 5, true), start: two(0, 0, false), tallest: 9, pieces: 9, hill: true, best: two(3, 5, true), hint: 14 },
]

/** Junctions pumped up to Southwind Hill in the real system. */
export function hillNodes(text: string): Set<string> {
  return new Set([...text.matchAll(/^(\S+)\s.*;SOUTHWIND booster zone/gm)].map((x) => x[1]))
}

/** The town at 8 am with its own tanks and plant shut off, ready for the game's towers. */
export const towerless = (text: string, model: EpModel, day: EpanetOut) =>
  closed(heldAt(text, model, day), ...PUMPS, 'NORWOOD_TANK_RISER', 'BOOT_RD_TANK_RISER')

/** The town fed by the towers as built. */
export function withBuild(base: string, stage: Stage, b: Build): string {
  let lines = base.split('\n')
  if (stage.hill) {
    // A plain pipe with a valve in place of the hill's booster pumps.
    lines = lines.filter((l) => !/^\s*(Pump\s+)?SOUTHWIND_(PUMP|FIRE)\s/i.test(l))
    appendLine(lines, 'PIPES', `${HILL_PIPE} J258 J294 240 8 120 0 ${b.shut ? 'Closed' : 'Open'}`)
  }
  b.towers.forEach((t, i) => {
    const s = SITES[t.site]
    appendLine(lines, 'RESERVOIRS', `TOWER${i} ${s.ground + t.legs * LEG_FT}`)
    appendLine(lines, 'PIPES', `TOWER${i}_PIPE TOWER${i} ${s.node} 100 24 130 0 Open`)
  })
  return lines.join('\n')
}

/** Homes' weights in the town and on the hill. */
export function groupsOf(text: string, stage: Stage): Map<string, number>[] {
  const all = homeWeights(text)
  if (!stage.hill) return [all]
  const hill = hillNodes(text)
  return [new Map([...all].filter(([id]) => !hill.has(id))), new Map([...all].filter(([id]) => hill.has(id)))]
}

/** What a run means: the share of homes with good pressure in each group, and the homes where a pipe bursts. */
export type Verdict = { homes: number[]; burst: string[]; won: boolean }
export function judge(r: Run, groups: Map<string, number>[]): Verdict {
  const homes = groups.map((g) => {
    let good = 0
    let all = 0
    for (const [id, w] of g) {
      all += w
      if (r.node(id) >= WEAK_PSI) good += w
    }
    return good / all
  })
  const burst = groups.flatMap((g) => [...g.keys()]).filter((id) => r.node(id) > BURST_PSI)
  return { homes, burst, won: !burst.length && homes.every((x) => x >= ENOUGH) }
}

/** Something the player can tap: a leg more or less on a tower, a hill to move to, or the valve. */
export type Move = { do: 'up' | 'down'; tower: number } | { do: 'hill'; site: SiteId } | { do: 'valve' }

export type Play = { build: Build; /** Pieces left. */ left: number; taps: number; /** Hills the tower left. */ moved: number }
export const startOf = (s: Stage): Play => ({ build: s.start, left: s.pieces ?? Infinity, taps: 0, moved: 0 })

/** The game after a tap, or null when it can't be done. */
export function play(s: Stage, p: Play, m: Move): Play | null {
  const { towers, shut } = p.build
  const next = (build: Build, left = p.left, moved = p.moved): Play => ({ build, left, moved, taps: p.taps + 1 })
  if (m.do === 'valve') return s.hill ? next({ towers, shut: !shut }) : null
  if (m.do === 'hill') return s.hills?.includes(m.site) && towers[0].site !== m.site ? next({ towers: [{ site: m.site, legs: 0 }], shut }, p.left, p.moved + 1) : null
  const t = towers[m.tower]
  if (!t || (m.do === 'up' ? t.legs >= s.tallest || p.left < 1 : t.legs < 1 || Boolean(s.hills))) return null
  const by = m.do === 'up' ? 1 : -1
  return next({ towers: towers.map((x, i) => (i === m.tower ? { ...x, legs: x.legs + by } : x)), shut }, p.left - by)
}

/** Out of pieces with no way to get one back. */
export const spent = (s: Stage, p: Play) => Boolean(s.hills) && p.left < 1

/** What the hand points to: the next tap towards `best`. */
export function hintFor(s: Stage, p: Play): Move | null {
  const { towers, shut } = p.build
  for (const [i, goal] of s.best.towers.entries()) {
    if (towers[i].site !== goal.site) return { do: 'hill', site: goal.site }
    if (i > 0 && shut !== s.best.shut) return { do: 'valve' }
    if (towers[i].legs < goal.legs) return { do: 'up', tower: i }
    if (towers[i].legs > goal.legs) return { do: 'down', tower: i }
  }
  return shut !== s.best.shut ? { do: 'valve' } : null
}

/** 3 stars for going almost straight there, 2 for a detour, 1 for getting there. */
export function towerStars(s: Stage, p: Play): number {
  if (s.pieces == null) return 3
  if (s.hills) return Math.max(1, 4 - p.moved)
  let q = startOf(s)
  for (let m = hintFor(s, q); m; m = hintFor(s, q)) q = play(s, q, m)!
  return p.taps <= q.taps + 2 ? 3 : p.taps <= q.taps + 8 ? 2 : 1
}

export const siteAt = (m: EpModel, id: SiteId): XY => m.coords.get(SITES[id].node)!

const moveOf = (key: string): Move => {
  const [what, x] = key.split(':')
  return what === 'valve' ? { do: 'valve' } : what === 'hill' ? { do: 'hill', site: x as SiteId } : { do: what as 'up' | 'down', tower: Number(x) }
}
export const keyOf = (m: Move) => (m.do === 'valve' ? 'valve' : m.do === 'hill' ? `hill:${m.site}` : `${m.do}:${m.tower}`)

let groups: Map<string, number>[][] = []
const HOMES: Omit<Meter, 'share'>[] = [{ icon: '🏠', label: 'Town homes', what: 'town homes' }, { icon: '⛰️', label: 'Hill homes', what: 'hill homes' }]
export const verdictOf = (stage: number, r: Run) => judge(r, groups[stage])
export const towers: Rules<Play> = {
  id: 'towers',
  shows: 'pressure',
  stages: STAGES.map((s) => ({ title: s.title, before: { ...startOf(s), build: s.before }, start: startOf(s), hint: s.hint })),
  prepare(text, model, day) {
    groups = STAGES.map((s) => groupsOf(text, s))
    return towerless(text, model, day)
  },
  runs: (base, n, s) => [withBuild(base, STAGES[n], s.build)],
  key: (_, s) => s.build,
  status(n, s, [r]) {
    const v = verdictOf(n, r)
    return {
      meters: v.homes.map((share, i) => (v.homes.length > 1 ? { ...HOMES[i], share } : homeMeter(share))),
      won: v.won,
      lost: v.burst.length ? 'burst' : !v.won && spent(STAGES[n], s) ? 'spent' : undefined,
    }
  },
  tap: (n, s, key) => play(STAGES[n], s, moveOf(key)),
  hint(n, s) {
    const m = hintFor(STAGES[n], s)
    return m && keyOf(m)
  },
  tell(n, s, [r]) {
    const { towers: [town, hill], shut } = s.build
    if (n === 0) return 'towers1'
    if (n === 1) return town.site === STAGES[1].best.towers[0].site ? 'towers2best' : s.taps ? 'towers2more' : 'towers2'
    if (!s.taps) return 'towers3'
    const [inTown, onHill] = verdictOf(n, r).homes
    if (inTown < ENOUGH) return s.left > 0 ? 'towers3town' : hill.legs ? 'towers3takeHill' : 'towers3town'
    if (!shut) return 'towers3shut'
    return onHill < ENOUGH && s.left < 1 ? 'towers3takeTown' : 'towers3hill'
  },
  stars: (n, s) => towerStars(STAGES[n], s),
  zaps: (n) => STAGES[n].start.towers.map((t) => SITES[t.site].node),
}
