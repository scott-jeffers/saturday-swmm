/** Level 5, loops: a main breaks and streets run dry. Join them up another way, until no single break can dry the town. */
import type { EpModel } from '../inp'
import { feetBetween } from './alien'
import { add, byTries, closed, ENOUGH, heldAt, homeMeter, homes, homesShare, nextPick, oneTower, pick, picks, type Picks, type Rules } from './rules'

/** A pipe that could be laid: the two junctions it joins, by key. */
export const LINKS: Record<string, [string, string]> = {
  boot: ['J239', 'J319'],
  wallace: ['J89', 'J139'],
  creek: ['J48', 'J63'],
  sunset: ['J89', 'HDNGTWN_82'],
  north: ['J23', 'J21'],
  whiteland: ['J137', 'J132'],
  manor: ['HDNGTWN_62', 'J199'],
  east: ['J191', 'HDNGTWN_137'],
  washington: ['J155', 'J178'],
  pennsylvania: ['J304', 'J193'],
}
/** `breaks`: mains the alien breaks, one at a time. `width`: the new pipes (in). */
export const TOWNS: { links: string[]; coins: number; best: string[]; breaks: string[]; width: number }[] = [
  { links: ['boot'], coins: 1, best: ['boot'], breaks: ['P792'], width: 12 },
  { links: ['wallace', 'creek', 'sunset', 'north'], coins: 1, best: ['wallace'], breaks: ['P651'], width: 16 },
  { links: ['boot', 'whiteland', 'manor', 'east', 'washington', 'pennsylvania'], coins: 3, best: ['boot', 'whiteland', 'manor'], breaks: ['P792', 'P436', 'P326'], width: 12 },
]
let model: EpModel
let w = new Map<string, number>()
const share = (r: Parameters<typeof homesShare>[1]) => homesShare(w, r)
/** Which breaks the town rides out. */
export const holds = (runs: Parameters<typeof share>[0][]) => runs.map((r) => share(r) >= ENOUGH)

export const loops: Rules<Picks> = {
  id: 'loops',
  shows: 'pressure',
  stages: [
    { title: 'Find another way round!', before: picks('whole'), start: picks(), hint: 3 },
    { title: 'Which new pipe helps most?', before: picks('whole'), start: picks(), hint: 14 },
    { title: 'Three breaks! Add 3 pipes!', before: picks('whole'), start: picks(), hint: 18 },
  ],
  prepare(text, m, day) {
    model = m
    w = homes(text)
    return oneTower(heldAt(text, m, day))
  },
  runs(base, n, s) {
    if (s.picked[0] === 'whole') return [base]
    const town = TOWNS[n]
    const rows = s.picked.map((k) => {
      const [a, b] = LINKS[k]
      return `NEW_${k} ${a} ${b} ${feetBetween(model.coords.get(a)!, model.coords.get(b)!).toFixed(0)} ${town.width} 130 0 Open`
    })
    const t = rows.length ? add(base, 'PIPES', ...rows) : base
    return town.breaks.map((p) => closed(t, p))
  },
  status(n, s, runs) {
    const worst = Math.min(...runs.map(share))
    const won = s.picked[0] !== 'whole' && worst >= ENOUGH
    return { meters: [homeMeter(worst)], won, lost: !won && s.picked.length >= TOWNS[n].coins ? 'spent' : undefined }
  },
  tap: (n, s, key) => pick(TOWNS[n].links, TOWNS[n].coins, s, key),
  hint: (n, s) => nextPick(TOWNS[n].best, s),
  tell: (n, s) => (n === 0 ? 'loops1' : n === 1 ? 'loops2' : s.picked.length ? 'loops3more' : 'loops3'),
  stars: (_, _s, tries) => byTries(tries),
  /** The map shows the first break the town can't ride out. */
  shown: (_, runs) => Math.max(0, holds(runs).indexOf(false)),
  zaps: (n) => TOWNS[n].breaks.map((p) => model.links.get(p)!.from),
}
