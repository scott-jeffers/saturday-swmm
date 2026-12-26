/** Level 3, pumps: fill the tower before breakfast, keep it between two lines all day, then do it on a hot day when daytime power costs more. */
import { setAttr, setOption, setSectionBody } from '../edit'
import { add, closed, homeMeter, homes, homesShare, ok, type Rules, type Run } from './rules'
import { withoutQuality } from './alien'

/** Each switch turned: which pumps, when (hours from midnight), on or off. */
export type Turn = { pump: number; hour: number; on: boolean }
export type Pumping = { turns: Turn[] }

export const TOWER = 'NORWOOD_TANK'
/** The tower's floor and brim (ft of water in it), as in the example. */
export const FLOOR = 67.1
export const BRIM = 95.1
export const PER_HOUR = 4
/** Night power (9 pm to 6 am) costs a third of day power. */
export const price = (h: number) => (h % 24 < 6 || h % 24 >= 21 ? 1 : 3)

/**
 * `gangs`: the real pumps behind each switch. `level`: water in the tower at midnight.
 * `low` and `high`: the lines. `demand`: how thirsty the day is. The tower is slimmer than the
 * real one, so its level moves fast enough to play.
 */
export const DAYS: { gangs: string[][]; level: number; low: number; high: number; demand: number; hours: number; coins?: number }[] = [
  { gangs: [['HSP1', 'HSP2']], level: 74, low: FLOOR + 0.5, high: BRIM + 1, demand: 1, hours: 8 },
  { gangs: [['HSP1', 'HSP2']], level: 82, low: 71, high: 93, demand: 1, hours: 24 },
  { gangs: [['HSP1'], ['HSP2']], level: 78, low: 69, high: BRIM + 1, demand: 1.25, hours: 24, coins: 90 },
]
const DIAMETER = 60
/** Easy: this full by breakfast. */
export const BREAKFAST = 88

const day = (n: number) => DAYS[n]
export const isOn = (s: Pumping, pump: number, h: number) => s.turns.filter((t) => t.pump === pump && t.hour <= h + 1e-6).at(-1)?.on ?? false
/** Coins spent on power by hour `h`. */
export function spentBy(n: number, s: Pumping, h: number): number {
  let sum = 0
  for (let i = 0; i < h * PER_HOUR - 1e-6; i++) day(n).gangs.forEach((g, k) => isOn(s, k, i / PER_HOUR) && (sum += (g.length * price(i / PER_HOUR)) / PER_HOUR))
  return sum
}
export const levelAt = (r: Run, h: number) => {
  const at = Math.max(0, Math.min(r.last, h * PER_HOUR))
  const i = Math.floor(at)
  const a = r.node(TOWER, 'head', i)
  const b = r.node(TOWER, 'head', Math.min(r.last, i + 1))
  return a + (b - a) * (at - i) - 384.9
}

let w = new Map<string, number>()
let model: Parameters<Rules<Pumping>['prepare']>[1]
export const pumps: Rules<Pumping> = {
  id: 'pumps',
  shows: 'pressure',
  stages: [
    { title: 'Fill the tower!', before: { turns: [{ pump: 0, hour: 0, on: true }] }, start: { turns: [] }, hint: 2, clock: { hours: 8, sec: 2.4 } },
    { title: 'Between the lines!', before: { turns: [{ pump: 0, hour: 0, on: true }] }, start: { turns: [] }, hint: 5, clock: { hours: 24, sec: 1.7 } },
    { title: 'Hot day! Night power is cheap!', before: { turns: [{ pump: 0, hour: 0, on: true }, { pump: 1, hour: 0, on: true }] }, start: { turns: [] }, hint: 5, clock: { hours: 24, sec: 1.9 } },
  ],
  prepare(text, m) {
    w = homes(text)
    model = m
    let t = withoutQuality(text)
    t = ok(setSectionBody(t, 'RULES', ''))
    for (const [k, v] of [['Hydraulic Timestep', '0:15'], ['Report Timestep', '0:15']]) t = ok(setOption(t, 'TIMES', k, v))
    t = ok(setAttr(t, m, { kind: 'node', id: TOWER }, 'Diameter', DIAMETER))
    return closed(t, 'BOOT_RD_TANK_RISER', 'HSP1', 'HSP2', 'HSP3')
  },
  runs(base, n, s) {
    const d = day(n)
    let t = ok(setSectionBody(base, 'CONTROLS', ''))
    t = ok(setOption(t, 'TIMES', 'Duration', `${d.hours}:00`))
    t = ok(setOption(t, 'OPTIONS', 'Demand Multiplier', String(d.demand)))
    t = ok(setAttr(t, model, { kind: 'node', id: TOWER }, 'Initial level', d.level))
    return [add(t, 'CONTROLS', ...s.turns.flatMap((x) => d.gangs[x.pump].map((id) => `LINK ${id} ${x.on ? 'OPEN' : 'CLOSED'} AT TIME ${x.hour.toFixed(2)}`)))]
  },
  status(n, s, [r], hour) {
    const d = day(n)
    const level = levelAt(r, hour)
    const done = hour >= d.hours - 1e-6
    const meters = [homeMeter(homesShare(w, r, Math.min(r.last, Math.floor(hour * PER_HOUR + 1e-6))))]
    const lost = level < d.low ? 'low' : level > d.high ? 'over' : d.coins != null && spentBy(n, s, hour) > d.coins ? 'coins' : done && n === 0 && level < BREAKFAST ? 'low' : undefined
    return { meters, won: done && !lost, lost }
  },
  tap(n, s, key, hour) {
    const pump = Number(key.split(':')[1])
    if (!day(n).gangs[pump]) return null
    const h = Math.ceil(hour * PER_HOUR - 1e-6) / PER_HOUR
    if (h >= day(n).hours) return null
    return { turns: [...s.turns.filter((t) => !(t.pump === pump && t.hour === h)), { pump, hour: h, on: !isOn(s, pump, h) }] }
  },
  hint(n, s, [r], hour) {
    const on = (k: number) => isOn(s, k, hour + 1 / PER_HOUR)
    const level = levelAt(r, hour)
    if (n === 0) return on(0) ? null : 'pump:0'
    if (n === 1) return level < 77 && !on(0) ? 'pump:0' : level > 89 && on(0) ? 'pump:0' : null
    // Both at night, one by day, and the second when the level sags.
    const night = price(hour) === 1
    if (!on(0)) return 'pump:0'
    const second = night ? level < 94 : level < (on(1) ? 77 : 74)
    return second !== on(1) ? 'pump:1' : null
  },
  tell(n, s, [r], hour) {
    const on = day(n).gangs.filter((_, k) => isOn(s, k, hour + 1 / PER_HOUR)).length
    const level = levelAt(r, hour)
    if (n === 0) return on ? 'pumps1on' : 'pumps1'
    if (n === 1) return !s.turns.length ? 'pumps2' : on ? (level > 88 ? 'pumps2high' : 'pumps2up') : level < 78 ? 'pumps2low' : 'pumps2down'
    if (price(hour) === 1) return on < 2 && level < 92 ? 'pumps3' : 'pumps3ok'
    return on < 2 && level < 75 ? 'pumps3low' : on === 2 && level > 77 ? 'pumps3day' : 'pumps3ok'
  },
  stars(n, s, tries) {
    const d = day(n)
    if (n === 0) return 3
    const base = d.coins == null ? (s.turns.length <= 8 ? 3 : 2) : spentBy(n, s, d.hours) <= d.coins - 4 ? 3 : 2
    return Math.max(1, Math.min(base, 5 - tries))
  },
  zaps: () => ['PLANT_DISCH'],
}
