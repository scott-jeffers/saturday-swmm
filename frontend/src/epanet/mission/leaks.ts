/** Level 7, hidden leaks: water escaping underground pulls the pressure down around it. Read the gauges and dig in the right place. */
import { byTries, draw, heldAt, oneTower, type Rules, type Run } from './rules'

/** Places a gauge can go: junctions, and the street each is on. */
export const SPOTS: Record<string, string> = {
  J304: 'Mary Street',
  J193: 'Manor Avenue',
  J27: 'Uwchlan Avenue',
  J90: 'Pennsylvania Avenue',
  J137: 'Washington Avenue',
  J261: 'Boot Road',
  J505: 'Glenside Road',
  J416: 'Skelp Level Road',
  J133: 'Horseshoe Pike',
  J88: 'Rock Raymond Road',
}
/** `gauges`: how many to place (all are in place when left out). `clock`: the player can switch between day and night. */
export const HUNTS: { spots: string[]; leaks: string[]; cfs: number; gauges?: number; digs: number; clock?: boolean }[] = [
  { spots: ['J304', 'J137', 'J27', 'J505', 'J133'], leaks: ['J505'], cfs: 2, digs: 2 },
  { spots: ['J304', 'J193', 'J27', 'J90', 'J137', 'J261', 'J505', 'J416'], leaks: ['J261'], cfs: 2, gauges: 3, digs: 2 },
  { spots: ['J304', 'J27', 'J90', 'J137', 'J261', 'J505', 'J416', 'J133'], leaks: ['J137', 'J416'], cfs: 1, digs: 3, clock: true },
]
export type Hunt = { gauges: string[]; dug: string[]; night: boolean; leaking: boolean }
/** Water level in the tower the town hangs on (ft), near enough for a dial. */
const TOP = 470
const PSI = 0.4331
/** How far the pressure at a spot has dropped on the way from the tower (psi). */
export const dropAt = (r: Run, spot: string) => (TOP - r.node(spot, 'head')) * PSI
export const found = (n: number, s: Hunt) => HUNTS[n].leaks.filter((x) => s.dug.includes(x))

const start = (n: number): Hunt => ({ gauges: HUNTS[n].gauges == null ? HUNTS[n].spots : [], dug: [], night: !HUNTS[n].clock, leaking: true })
let day = ''
export const leaks: Rules<Hunt> = {
  id: 'leaks',
  shows: 'nothing',
  stages: [
    { title: 'Dig at the lowest gauge!', before: { ...start(0), leaking: false }, start: start(0), hint: 4 },
    { title: 'Place 3 gauges, then dig!', before: { ...start(1), leaking: false }, start: start(1), hint: 14 },
    { title: 'Two leaks! Listen at night!', before: { ...start(2), leaking: false }, start: start(2), hint: 14 },
  ],
  prepare(text, m, d) {
    // 3 am, when hardly anyone uses water, and 8 am.
    day = oneTower(heldAt(text, m, d))
    return oneTower(heldAt(text, m, d, 27))
  },
  runs(base, n, s) {
    const h = HUNTS[n]
    // Found leaks are fixed.
    const left = s.leaking ? h.leaks.filter((x) => !s.dug.includes(x)) : []
    return [left.reduce((t, x) => draw(t, x, h.cfs), s.night ? base : day)]
  },
  key: (n, s) => [s.night, s.leaking, found(n, s)],
  status(n, s) {
    const h = HUNTS[n]
    const got = found(n, s).length
    const won = s.leaking && got === h.leaks.length
    return { meters: [{ icon: '💧', label: 'Leaks fixed', what: 'leaks fixed', share: s.leaking ? got / h.leaks.length : 1 }], won, lost: !won && s.dug.length >= h.digs ? 'dug' : undefined }
  },
  tap(n, s, key) {
    const h = HUNTS[n]
    if (key === 'night') return h.clock ? { ...s, night: !s.night } : null
    if (!h.spots.includes(key) || s.dug.includes(key)) return null
    if (!s.gauges.includes(key) && s.gauges.length < (h.gauges ?? 0)) return { ...s, gauges: [...s.gauges, key] }
    return s.dug.length < h.digs ? { ...s, dug: [...s.dug, key] } : null
  },
  hint(n, s) {
    const h = HUNTS[n]
    if (h.clock && !s.night) return 'night'
    if (h.gauges && s.gauges.length < h.gauges) return ['J416', 'J261', 'J137'].find((x) => !s.gauges.includes(x)) ?? null
    return h.leaks.find((x) => !s.dug.includes(x)) ?? null
  },
  tell(n, s) {
    const h = HUNTS[n]
    if (h.clock && !s.night) return 'leaks3'
    if (h.gauges && s.gauges.length < h.gauges) return 'leaks2'
    const last = s.dug.at(-1)
    if (last && !h.leaks.includes(last)) return 'leaksmiss'
    return n === 0 ? 'leaks1' : n === 1 ? 'leaks2dig' : last ? 'leaks3one' : 'leaks3dig'
  },
  stars: (n, s, tries) => Math.max(1, byTries(tries) - (s.dug.length - HUNTS[n].leaks.length)),
  /** It drills where nobody sees. */
  zaps: () => [],
}
