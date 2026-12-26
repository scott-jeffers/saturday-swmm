/** Level 6, firefighting: send the truck to a hydrant that can feed it, then keep the town's taps running too. */
import { setAttr } from '../edit'
import { add, byTries, draw, heldAt, homeMeter, homes, homesShare, ok, PUMPS, type Rules, type Run } from './rules'
import type { EpModel } from '../inp'

export type Fire = { id: string; name: string; node: string; hydrants: string[] }
export const FIRES: Record<string, Fire> = {
  east: { id: 'east', name: 'Washington Avenue', node: 'J137', hydrants: ['HDNGTWN_123', 'HDNGTWN_121', 'HDNGTWN_122'] },
  school: { id: 'school', name: 'the school', node: 'J193', hydrants: ['HDNGTWN_42', 'HDNGTWN_23', 'HDNGTWN_29'] },
}
/** The water a truck asks for, and what puts a fire out (cfs). */
const ASKS = 7
export const NEEDS = 6.5
/** This share of homes with good pressure counts as everyone, a hair stricter than elsewhere: low towers show up here first. */
const ENOUGH = 0.985
/** `towers`: how full they are, 0 to 1. `pumps`: how many can be switched on. */
export const CALLS: { fires: string[]; towers: number; pumps: number; best: string[] }[] = [
  { fires: ['east'], towers: 0.6, pumps: 0, best: ['HDNGTWN_122'] },
  { fires: ['school'], towers: 0.1, pumps: 2, best: ['HDNGTWN_29', 'pump:0'] },
  { fires: ['school', 'east'], towers: 0.2, pumps: 3, best: ['HDNGTWN_29', 'HDNGTWN_122', 'pump:0', 'pump:1', 'pump:2'] },
]
/** `trucks`: each fire's hydrant. `on`: pumps running. `lit` is false before the alien comes. */
export type Fighting = { trucks: Record<string, string>; on: number[]; lit: boolean }
export const flowAt = (s: Fighting, fire: string, r: Run) => (s.trucks[fire] ? Math.max(0, r.node(s.trucks[fire], 'demand')) : 0)

let model: EpModel
let w = new Map<string, number>()
const calm: Fighting = { trucks: {}, on: [], lit: false }
const lit: Fighting = { ...calm, lit: true }
export const fire: Rules<Fighting> = {
  id: 'fire',
  shows: 'pressure',
  stages: [
    { title: 'Find the strongest hydrant!', before: calm, start: lit, hint: 4 },
    { title: 'Save the school!', before: calm, start: lit, hint: 9, clock: { hours: 40, sec: 1 } },
    { title: 'Two fires!', before: calm, start: lit, hint: 11, clock: { hours: 60, sec: 1 } },
  ],
  prepare(text, m, day) {
    model = m
    w = homes(text)
    return heldAt(text, m, day)
  },
  runs(base, n, s) {
    const c = CALLS[n]
    let t = base
    for (const id of ['NORWOOD_TANK', 'BOOT_RD_TANK']) {
      const a = model.nodes.get(id)!.attrs
      const lo = Number(a['Minimum level'])
      t = ok(setAttr(t, model, { kind: 'node', id }, 'Initial level', Number((lo + c.towers * (Number(a['Maximum level']) - lo)).toFixed(2))))
    }
    t = add(t, 'STATUS', ...PUMPS.map((id, i) => `${id} ${s.on.includes(i) ? 'OPEN' : 'CLOSED'}`))
    for (const h of Object.values(s.trucks)) t = draw(t, h, ASKS)
    return [t]
  },
  status(n, s, [r], hour) {
    const c = CALLS[n]
    const share = homesShare(w, r)
    const hoses = c.fires.map((f) => Math.min(1, flowAt(s, f, r) / NEEDS))
    const won = s.lit && share >= ENOUGH && hoses.every((x) => x >= 1)
    const end = fire.stages[n].clock?.hours
    return {
      // 98% on the bar is everyone, as in the other levels.
      meters: [homeMeter(Math.min(1, share - (ENOUGH - 0.98))), ...hoses.map((x, i) => ({ icon: '🚒', label: c.fires[i] === 'school' ? 'School hose' : 'House hose', what: `the water needed at ${FIRES[c.fires[i]].name}`, share: x }))],
      won,
      lost: !won && end != null && hour >= end - 1e-6 ? 'late' : undefined,
    }
  },
  tap(n, s, key) {
    const c = CALLS[n]
    if (key.startsWith('pump:')) {
      const i = Number(key.slice(5))
      if (i >= c.pumps) return null
      return { ...s, on: s.on.includes(i) ? s.on.filter((x) => x !== i) : [...s.on, i].sort() }
    }
    const f = c.fires.find((x) => FIRES[x].hydrants.includes(key))
    return f && s.trucks[f] !== key ? { ...s, trucks: { ...s.trucks, [f]: key } } : null
  },
  hint: (n, s) => CALLS[n].best.find((k) => (k.startsWith('pump:') ? !s.on.includes(Number(k.slice(5))) : !Object.values(s.trucks).includes(k))) ?? null,
  tell(n, s, [r]) {
    const { fires } = CALLS[n]
    if (fires.some((f) => s.trucks[f] && flowAt(s, f, r) < NEEDS)) return 'fireweak'
    const sent = fires.filter((f) => s.trucks[f]).length
    if (sent < fires.length) return sent ? 'fireother' : `fire${(n + 1) as 1 | 2 | 3}`
    return CALLS[n].pumps ? 'firepump' : 'fireweak'
  },
  stars: (_, _s, tries) => byTries(tries),
  zaps: (n) => CALLS[n].fires.map((f) => FIRES[f].node),
}
