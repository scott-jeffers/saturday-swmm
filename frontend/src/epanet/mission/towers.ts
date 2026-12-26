/**
 * Level 2, the water tower: the model work, with no screen code. The town is fed only by the
 * game's own tower, at 8 am on the Downingtown example's second day. A tower is a fixed
 * water level: the ground it stands on plus its legs. Every colour on the screen is a real
 * EPANET run, and a taller tower gives more pressure (about 1 psi for each 2.3 ft).
 *
 * The three stages are one story: a tower on flat ground, the tower on a hill, and then
 * homes too high for that tower, which need a pump.
 *
 * To change a stage, edit STAGES: towers.test.ts plays every way through each one.
 */
import { appendLine } from '../edit'
import type { EpModel, XY } from '../inp'
import type { EpanetOut } from '../out'
import { homeWeights, WEAK_PSI } from './alien'
import { closed, ENOUGH, heldAt, homeMeter, PUMPS, type Meter, type Rules, type Run } from './rules'

/** A place a tower can stand: the ground (ft), the junction its pipe joins, and where it's drawn when that's not at the junction. */
export type Site = { id: string; name: string; node: string; ground: number; at?: string }
export const SITES = {
  park: { id: 'park', name: 'Kerr Park', node: 'HDNGTWN_62', ground: 239 },
  uwchlan: { id: 'uwchlan', name: 'Uwchlan Ave', node: 'J27', ground: 319 },
  norwood: { id: 'norwood', name: 'Norwood Road', node: 'J15', ground: 385, at: 'NORWOOD_TANK' },
} satisfies Record<string, Site>
export type SiteId = keyof typeof SITES

/** Places a pump can go: on the pipe up to Southwind Hill, where the real one is, or on the tower's own pipe, where it pushes the whole town. */
export const SPOTS = {
  hill: { name: 'the foot of Southwind Hill', node: 'SOUTHWIND_S', design: 1.2 },
  tower: { name: 'the tower', node: 'J15', design: 12 },
} as const
export type SpotId = keyof typeof SPOTS
export const SPOT_IDS = Object.keys(SPOTS) as SpotId[]

/** One piece of a tower's legs, and one step of the pump's power: how much higher it lifts the water (ft). */
export const LEG_FT = 20
export const LIFT_FT = 40
export const MOST_POWER = 5
/** Too much push: a pipe bursts above this (psi). Real mains take more; this is the game's line. */
export const BURST_PSI = 120
/** The game's pump, or a plain pipe in its place, at the foot of Southwind Hill. */
export const HILL_LINK = 'HILL_LINK'

/** The game so far: where the tower stands, its legs, and the pump. */
export type Build = { site: SiteId; legs: number; pump?: { at: SpotId; power: number } }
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
  /** The homes on Southwind Hill count on their own, and the player has a pump for them. */
  pump?: boolean
  /** A way to win with the fewest taps: what the hand points to. */
  best: Build
  /** Seconds before the hand points. */
  hint: number
}

const at = (site: SiteId, legs: number, power?: number): Build => ({ site, legs, ...(power ? { pump: { at: 'hill', power } } : {}) })

export const STAGES: Stage[] = [
  { title: 'Make it tall!', before: at('park', 10), start: at('park', 3), tallest: 11, best: at('park', 10), hint: 3 },
  { title: 'Find the best hill!', before: at('norwood', 4), start: at('park', 0), tallest: 5, pieces: 5, hills: ['park', 'uwchlan', 'norwood'], best: at('norwood', 3), hint: 12 },
  // The tower stands where stage 2 left it.
  { title: 'Pump it up!', before: at('norwood', 3, 3), start: at('norwood', 3), tallest: 8, pump: true, best: at('norwood', 3, 3), hint: 12 },
]

/** Junctions pumped up to Southwind Hill in the real system. */
export function hillNodes(text: string): Set<string> {
  return new Set([...text.matchAll(/^(\S+)\s.*;SOUTHWIND booster zone/gm)].map((x) => x[1]))
}

/** The town at 8 am with its own tanks and plant shut off, ready for the game's tower. */
export const towerless = (text: string, model: EpModel, day: EpanetOut) =>
  closed(heldAt(text, model, day), ...PUMPS, 'NORWOOD_TANK_RISER', 'BOOT_RD_TANK_RISER')

/** The town fed by the tower as built. */
export function withBuild(base: string, stage: Stage, b: Build): string {
  let lines = base.split('\n')
  const pump = (id: string, from: string, to: string) => {
    appendLine(lines, 'PUMPS', `${id} ${from} ${to} HEAD GAME_CURVE`)
    appendLine(lines, 'CURVES', `GAME_CURVE ${SPOTS[b.pump!.at].design} ${b.pump!.power * LIFT_FT}`)
  }
  if (stage.pump) {
    // The player's pump, or nothing but pipe, in place of the hill's own booster pumps.
    lines = lines.filter((l) => !/^\s*(Pump\s+)?SOUTHWIND_(PUMP|FIRE)\s/i.test(l))
    if (b.pump?.at === 'hill') pump(HILL_LINK, 'SOUTHWIND_S', 'SOUTHWIND_D')
    else appendLine(lines, 'PIPES', `${HILL_LINK} SOUTHWIND_S SOUTHWIND_D 40 8 120 0 Open`)
  }
  const { ground, node } = SITES[b.site]
  appendLine(lines, 'RESERVOIRS', `TOWER ${ground + b.legs * LEG_FT}`)
  if (b.pump?.at === 'tower') {
    appendLine(lines, 'JUNCTIONS', `TOWER_FOOT ${ground} 0`)
    pump('TOWER_PUMP', 'TOWER_FOOT', node)
  }
  appendLine(lines, 'PIPES', `TOWER_PIPE TOWER ${b.pump?.at === 'tower' ? 'TOWER_FOOT' : node} 100 24 130 0 Open`)
  return lines.join('\n')
}

/** Homes' weights in the town and on the hill. */
export function groupsOf(text: string, stage: Stage): Map<string, number>[] {
  const all = homeWeights(text)
  if (!stage.pump) return [all]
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

/** Something the player can tap: a leg more or less on the tower, a hill to move it to, a place for the pump, or its power. */
export type Move = { do: 'up' | 'down' | 'more' | 'less' } | { do: 'hill'; site: SiteId } | { do: 'pump'; at: SpotId }

export type Play = { build: Build; /** Pieces left. */ left: number; taps: number; /** Hills the tower left. */ moved: number }
export const startOf = (s: Stage): Play => ({ build: s.start, left: s.pieces ?? Infinity, taps: 0, moved: 0 })

/** The game after a tap, or null when it can't be done. */
export function play(s: Stage, p: Play, m: Move): Play | null {
  const { build: b, left, moved } = p
  const next = (build: Build, more: Partial<Play> = {}): Play => ({ build, left, moved, taps: p.taps + 1, ...more })
  switch (m.do) {
    case 'hill':
      return s.hills?.includes(m.site) && b.site !== m.site ? next({ site: m.site, legs: 0 }, { moved: moved + 1 }) : null
    case 'up':
      return b.legs < s.tallest && left > 0 ? next({ ...b, legs: b.legs + 1 }, { left: left - 1 }) : null
    case 'down':
      // With a pump to find, the tower never goes lower than stage 2 left it: the town needs that.
      return !s.hills && b.legs > (s.pump ? s.start.legs : 0) ? next({ ...b, legs: b.legs - 1 }, { left: left + 1 }) : null
    case 'pump':
      return s.pump && b.pump?.at !== m.at ? next({ ...b, pump: { at: m.at, power: 1 } }) : null
    default: {
      const power = (b.pump?.power ?? 0) + (m.do === 'more' ? 1 : -1)
      return b.pump && power >= 1 && power <= MOST_POWER ? next({ ...b, pump: { ...b.pump, power } }) : null
    }
  }
}

/** Out of pieces with no way to get one back. */
export const spent = (s: Stage, p: Play) => Boolean(s.hills) && p.left < 1

/** What the hand points to: the next tap towards `best`. */
export function hintFor(s: Stage, { build: b }: Play): Move | null {
  const { site, legs, pump } = s.best
  if (b.site !== site) return { do: 'hill', site }
  if (b.legs !== legs) return { do: b.legs < legs ? 'up' : 'down' }
  if (!pump) return null
  if (b.pump?.at !== pump.at) return { do: 'pump', at: pump.at }
  return b.pump.power === pump.power ? null : { do: b.pump.power < pump.power ? 'more' : 'less' }
}

/** 3 stars for going almost straight there, 2 for a detour, 1 for getting there. */
export function towerStars(s: Stage, p: Play): number {
  if (s.hills) return Math.max(1, 4 - p.moved)
  if (!s.pump) return 3
  let q = startOf(s)
  for (let m = hintFor(s, q); m; m = hintFor(s, q)) q = play(s, q, m)!
  return p.taps <= q.taps + 1 ? 3 : p.taps <= q.taps + 4 ? 2 : 1
}

export const siteAt = (m: EpModel, id: SiteId): XY => m.coords.get((SITES[id] as Site).at ?? SITES[id].node)!

const moveOf = (key: string): Move => {
  const [what, x] = key.split(':')
  return what === 'hill' ? { do: 'hill', site: x as SiteId } : what === 'pump' ? { do: 'pump', at: x as SpotId } : { do: what as 'up' | 'down' | 'more' | 'less' }
}
export const keyOf = (m: Move) => (m.do === 'hill' ? `hill:${m.site}` : m.do === 'pump' ? `pump:${m.at}` : m.do)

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
  tell(n, s) {
    const { site, legs, pump } = s.build
    if (n === 0) return 'towers1'
    if (n === 1) return site === STAGES[1].best.site ? 'towers2best' : s.taps ? 'towers2more' : 'towers2'
    if (pump) return pump.at === 'hill' ? 'towers3more' : 'towers3move'
    return legs > STAGES[2].start.legs ? 'towers3tall' : 'towers3'
  },
  stars: (n, s) => towerStars(STAGES[n], s),
  // In the last stage only the pump goes.
  zaps: (n) => [STAGES[n].pump ? SPOTS.hill.node : SITES[STAGES[n].start.site].node],
}
