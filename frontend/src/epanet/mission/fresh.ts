/** Level 8, fresh water: water that sits in a dead-end pipe goes stale. Flush it from the hydrant at the very end. */
import { sectionBody, setOption, setSectionBody } from '../edit'
import { add, byTries, nextPick, ok, pick, picks, type Picks, type Rules, type Run } from './rules'

/** Dead-end streets: the hydrant at the end, and one partway along that doesn't help. */
export const STREETS: Record<string, { name: string; end: string; middle: string }> = {
  glenside: { name: 'Glenside Road', end: 'J505', middle: 'J460' },
  bowman: { name: 'Bowman Court', end: 'HEBRAND', middle: 'J30' },
  uwchlan: { name: 'Uwchlan Avenue', end: 'J27', middle: 'J55' },
  horseshoe: { name: 'Horseshoe Pike', end: 'J133', middle: 'J149' },
}
export const WEEKS: { streets: string[]; middles: boolean; use: number }[] = [
  { streets: ['glenside'], middles: false, use: 0.6 },
  { streets: ['glenside', 'bowman', 'uwchlan'], middles: true, use: 0.6 },
  { streets: ['glenside', 'bowman', 'uwchlan', 'horseshoe'], middles: true, use: 0.4 },
]
/** Water older than this is stale (hours). */
export const STALE = 48
export const TIRED = 30
/** Each hydrant is opened from 2 to 4 am every night, at this rate (cfs). */
const FLUSH_CFS = 1
export const ends = (n: number) => WEEKS[n].streets.map((k) => STREETS[k].end)
export const hydrants = (n: number) => WEEKS[n].streets.flatMap((k) => (WEEKS[n].middles ? [STREETS[k].end, STREETS[k].middle] : [STREETS[k].end]))
export const ageAt = (r: Run, node: string) => r.node(node, 'quality', r.last)

export const fresh: Rules<Picks> = {
  id: 'fresh',
  shows: 'age',
  stages: [
    { title: 'Flush out the old water!', before: picks(...ends(0)), start: picks(), hint: 3 },
    { title: 'Three stale streets!', before: picks(...ends(1)), start: picks(), hint: 14 },
    { title: 'A quiet week! Everything is stale!', before: picks(...ends(2)), start: picks(), hint: 18 },
  ],
  prepare(text) {
    let sec = ''
    let t = text
      .split(/\r?\n/)
      .filter((l) => {
        const head = /^\[(\w+)\]/.exec(l)
        if (head) sec = head[1]
        return head || !['QUALITY', 'REACTIONS'].includes(sec)
      })
      .join('\n')
    t = ok(setOption(t, 'OPTIONS', 'Quality', 'AGE'))
    for (const [k, v] of [['Duration', '72:00'], ['Quality Timestep', '0:15'], ['Report Timestep', '12:00']]) t = ok(setOption(t, 'TIMES', k, v))
    return ok(setSectionBody(t, 'PATTERNS', `${sectionBody(t, 'PATTERNS')}\n FLUSH ${Array.from({ length: 24 }, (_, h) => (h === 2 || h === 3 ? 1 : 0)).join(' ')}`))
  },
  runs(base, n, s) {
    const t = ok(setOption(base, 'OPTIONS', 'Demand Multiplier', String(WEEKS[n].use)))
    // The multiplier scales every demand, so it's taken back out of the flushing.
    return [add(t, 'DEMANDS', ...s.picked.map((id) => `${id} ${FLUSH_CFS / WEEKS[n].use} FLUSH`))]
  },
  status(n, s, [r]) {
    const good = ends(n).filter((id) => ageAt(r, id) < STALE).length
    const all = ends(n).length
    return { meters: [{ icon: '🚰', label: 'Fresh streets', what: 'streets with fresh water', share: good / all }], won: good === all, lost: good < all && s.picked.length >= all ? 'spent' : undefined }
  },
  tap: (n, s, key) => pick(hydrants(n), ends(n).length, s, key),
  hint: (n, s) => nextPick(ends(n), s),
  tell(n, s) {
    const last = s.picked.at(-1)
    return !last ? `fresh${(n + 1) as 1 | 2 | 3}` : ends(n).includes(last) ? 'freshmore' : 'freshmiddle'
  },
  stars: (_, _s, tries) => byTries(tries),
  zaps: (n) => ends(n),
}
