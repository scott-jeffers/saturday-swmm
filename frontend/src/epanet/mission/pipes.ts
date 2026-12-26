/** Level 4, pipe size: the alien squeezed the pipes. Swap one, then the right three of five, then pick two to grow for a new neighborhood. */
import type { EpModel } from '../inp'
import { byTries, draw, ENOUGH, heldAt, homeMeter, homes, homesShare, nextPick, oneTower, pick, picks, withDiameter, type Picks, type Rules } from './rules'
import { WEAK_PSI } from './alien'

/** Streets whose main can be swapped, by the street in the example's pipe notes. `wide`: a bigger pipe than today's (in). */
export const MAINS = {
  norwood: { name: 'Norwood Road', street: 'Norwood Rd (Norwood', wide: 24 },
  wallace: { name: 'Wallace Avenue', street: 'Wallace Av (Norwood', wide: 24 },
  penn: { name: 'Pennsylvania Avenue', street: 'Pennsylvania Av (Norwood', wide: 24 },
  boot: { name: 'Boot Road', street: 'Boot Rd (Boot', wide: 16 },
  lancaster: { name: 'Lancaster Avenue', street: 'Lancaster Av (Boot', wide: 16 },
  lincoln: { name: 'Lincoln Avenue', street: 'Lincoln Av', wide: 16 },
  uwchlan: { name: 'Uwchlan Avenue', street: 'Uwchlan Av', wide: 16 },
} as const
export type Main = keyof typeof MAINS
/** What the alien squeezed them to (in). */
const SKINNY = 4
/** The new neighborhood on Boot Road, and the water it needs (cfs). */
export const NEW_HOMES = 'HDNGTWN_137'
const NEW_CFS = 3

export const JOBS: { mains: Main[]; coins: number; best: Main[]; grow?: boolean }[] = [
  { mains: ['norwood'], coins: 1, best: ['norwood'] },
  { mains: ['norwood', 'wallace', 'boot', 'lancaster', 'uwchlan'], coins: 3, best: ['norwood', 'wallace', 'boot'] },
  { mains: ['norwood', 'wallace', 'penn', 'boot', 'lancaster', 'lincoln'], coins: 2, best: ['boot', 'norwood'], grow: true },
]
let of = {} as Record<Main, string[]>
let model: EpModel
let w = new Map<string, number>()
export const pipesOf = (main: Main) => of[main]
/** The pipes of each main, found by the street names in the example. */
export function findMains(text: string): Record<Main, string[]> {
  const pipes = text.slice(text.indexOf('[PIPES]'), text.indexOf('[PUMPS]')).split(/\r?\n/)
  return Object.fromEntries(Object.entries(MAINS).map(([k, v]) => [k, pipes.filter((l) => l.split(';')[1]?.trim().startsWith(v.street)).map((l) => l.trim().split(/\s+/)[0])])) as Record<Main, string[]>
}

export const pipes: Rules<Picks> = {
  id: 'pipes',
  shows: 'pressure',
  stages: [
    { title: 'Swap the skinny pipe!', before: picks('norwood'), start: picks(), hint: 3 },
    { title: 'Pick 3 to swap!', before: picks('norwood', 'wallace', 'boot', 'lancaster', 'uwchlan'), start: picks(), hint: 14 },
    { title: 'New homes! Grow 2 pipes!', before: picks('old'), start: picks(), hint: 18 },
  ],
  prepare(text, m, day) {
    of = findMains(text)
    model = m
    w = homes(text)
    return oneTower(heldAt(text, m, day))
  },
  runs(base, n, s) {
    const job = JOBS[n]
    let t = base
    if (job.grow) {
      // Before the new neighborhood was built.
      if (s.picked[0] === 'old') return [t]
      t = draw(t, NEW_HOMES, NEW_CFS)
    }
    for (const k of job.mains) {
      const did = s.picked.includes(k)
      if (job.grow ? did : !did) t = withDiameter(t, model, of[k], job.grow ? MAINS[k].wide : SKINNY)
    }
    return [t]
  },
  status(n, s, [r]) {
    const share = homesShare(w, r)
    const fine = r.node(NEW_HOMES) >= WEAK_PSI
    const meters = [homeMeter(share)]
    if (JOBS[n].grow) meters.push({ icon: '🏘️', label: 'New homes', what: 'new homes', share: Math.min(1, r.node(NEW_HOMES) / WEAK_PSI) })
    const won = share >= ENOUGH && (!JOBS[n].grow || fine)
    return { meters, won, lost: !won && s.picked.length >= JOBS[n].coins ? 'spent' : undefined }
  },
  tap: (n, s, key) => pick(JOBS[n].mains, JOBS[n].coins, s, key),
  hint: (n, s) => nextPick(JOBS[n].best, s),
  tell: (n, s) => (n === 0 ? 'pipes1' : n === 1 ? (s.picked.length ? 'pipes2more' : 'pipes2') : s.picked.length ? 'pipes3more' : 'pipes3'),
  stars: (_, _s, tries) => byTries(tries),
  zaps: (n) => (n === 2 ? [NEW_HOMES] : ['J59']),
}
