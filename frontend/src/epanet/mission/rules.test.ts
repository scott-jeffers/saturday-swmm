// @vitest-environment node
/** Plays every stage of every level: fine before the alien, broken after it, won by following the hand, and losable. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runEpanetModule } from '../engine/core'
import { parseEpanet } from '../inp'
import { EpanetOut } from '../out'
import { withoutQuality } from './alien'
import { CALLS, fire, FIRES } from './fire'
import { ageAt, ends, fresh, hydrants, STALE } from './fresh'
import { dropAt, HUNTS, leaks, type Hunt } from './leaks'
import { loops, TOWNS } from './loops'
import { JOBS, pipes } from './pipes'
import { DAYS, isOn, pumps, spentBy, type Pumping } from './pumps'
import { picks, Run, type Picks, type Rules, type Status } from './rules'
import { towers } from './towers'

const text = readFileSync(join(__dirname, '../examples/Downingtown.inp'), 'utf8')
const m = parseEpanet(text)
let mod: WebAssembly.Module
let day: EpanetOut
const bases = new Map<string, string>()
const solve = async (t: string) => {
  const r = await runEpanetModule(mod, t)
  expect(r.exitCode, r.console + r.rptText.slice(0, 1500)).toBe(0)
  return new EpanetOut(r.outBuf!)
}
type Any = Rules<unknown>
const ALL = [towers, pumps, pipes, loops, fire, leaks, fresh] as unknown as Any[]
const runsOf = async <S,>(l: Rules<S>, n: number, s: S) => {
  if (!bases.has(l.id)) bases.set(l.id, l.prepare(text, m, day))
  return Promise.all(l.runs(bases.get(l.id)!, n, s).map(async (t) => new Run(await solve(t))))
}
const look = async <S,>(l: Rules<S>, n: number, s: S, hour = 0): Promise<Status> => l.status(n, s, await runsOf(l, n, s), hour)
const combos = (a: string[], k: number): string[][] => (k === 0 ? [[]] : a.flatMap((x, i) => combos(a.slice(i + 1), k - 1).map((r) => [x, ...r])))
const stagesOf = (l: Any) => l.stages.map((s, n) => [l.id, n + 1, s.title] as const)

beforeAll(async () => {
  mod = await WebAssembly.compile(readFileSync(join(__dirname, '../engine/epanet.wasm')))
  day = await solve(withoutQuality(text))
})

/** Follows the hand to the end, a quarter hour at a time where there's a clock. */
async function follow(l: Any, n: number): Promise<{ status: Status; s: unknown; taps: number }> {
  const st = l.stages[n]
  let s = st.start
  let runs = await runsOf(l, n, s)
  let taps = 0
  const end = st.clock?.hours ?? 0
  const step = l.id === 'pumps' ? 0.25 : 1
  for (let h = 0; ; h += end ? step : 0) {
    const now = l.status(n, s, runs, Math.min(h, end))
    if (now.won || now.lost) return { status: now, s, taps }
    const key = l.hint(n, s, runs, h)
    if (key) {
      const next = l.tap(n, s, key, h)
      expect(next, `${l.id} ${n + 1} ${key}`).not.toBeNull()
      s = next!
      runs = await runsOf(l, n, s)
      taps++
    } else expect(end, `${l.id} ${n + 1} is stuck`).toBeGreaterThan(0)
    expect(taps).toBeLessThan(40)
  }
}

describe('Every level', () => {
  it.each(ALL.flatMap(stagesOf))('%s %i, %s: the alien breaks it and the hand shows how to win with three stars', async (id, k) => {
    const l = ALL.find((x) => x.id === id)!
    const n = k - 1
    const st = l.stages[n]
    const before = await look(l, n, st.before)
    if (l.id !== 'fire' && l.id !== 'leaks' && l.id !== 'pumps') expect(before.meters.every((x) => x.share >= 0.98)).toBe(true)
    const hit = await look(l, n, st.start)
    expect(hit.won).toBe(false)
    expect(hit.lost).toBeUndefined()
    const r = await follow(l, n)
    expect(r.status.lost).toBeUndefined()
    expect(r.status.won).toBe(true)
    expect(l.stars(n, r.s, 1)).toBe(3)
    expect(l.stars(n, r.s, 9)).toBeGreaterThanOrEqual(1)
  }, 60_000)
})

describe('Pumps', () => {
  const always = (n: number): Pumping => ({ turns: DAYS[n].gangs.map((_, pump) => ({ pump, hour: 0, on: true })) })
  const firstLoss = async (n: number, s: Pumping) => {
    const runs = await runsOf(pumps, n, s)
    for (let h = 0; h <= DAYS[n].hours; h += 0.25) {
      const x = pumps.status(n, s, runs, h)
      if (x.lost) return x.lost
    }
    return null
  }
  it('doing nothing runs the tower low; never stopping spills it or runs out of coins', async () => {
    for (const n of [0, 1, 2]) expect(await firstLoss(n, { turns: [] })).toBe('low')
    expect(await firstLoss(0, always(0))).toBeNull()
    expect(await firstLoss(1, always(1))).toBe('over')
    expect(await firstLoss(2, always(2))).toBe('coins')
    // One pump alone can't carry a hot day.
    expect(await firstLoss(2, { turns: [{ pump: 0, hour: 0, on: true }] })).toBe('low')
  }, 30_000)
  it('a switch turns on and off from the next quarter hour, and night power is cheaper', () => {
    const on = pumps.tap(1, { turns: [] }, 'pump:0', 1.1)!
    expect(isOn(on, 0, 1)).toBe(false)
    expect(isOn(on, 0, 1.25)).toBe(true)
    expect(isOn(pumps.tap(1, on, 'pump:0', 5)!, 0, 5)).toBe(false)
    const one = { turns: [{ pump: 0, hour: 0, on: true }] }
    expect(spentBy(2, one, 6)).toBe(6)
    expect(spentBy(2, one, 7)).toBe(9)
  })
})

describe('Levels where the player picks', () => {
  const wins = async (l: Rules<Picks>, n: number, options: string[], k: number) => {
    const out: string[][] = []
    for (const c of combos(options, k)) {
      const x = await look(l, n, picks(...c))
      expect(x.won || x.lost === 'spent').toBe(true)
      if (x.won) out.push(c)
    }
    return out
  }
  it('pipe size: only the squeezed mains that feed the town matter; new homes need Boot Road and a bigger main to it', async () => {
    expect(await wins(pipes, 1, JOBS[1].mains, 3)).toEqual([['norwood', 'wallace', 'boot']])
    const w = await wins(pipes, 2, JOBS[2].mains, 2)
    expect(w).toContainEqual(['norwood', 'boot'])
    expect(w.every((c) => c.includes('boot'))).toBe(true)
    expect(w.length).toBeLessThan(5)
  }, 30_000)
  it('loops: one pipe saves the town; for three breaks some sets work and most do not', async () => {
    expect(await wins(loops, 1, TOWNS[1].links, 1)).toEqual([['across']])
    const w = await wins(loops, 2, TOWNS[2].links, 3)
    expect(w).toContainEqual(['boot', 'west', 'manor'])
    expect(w.length).toBeGreaterThan(1)
    expect(w.length).toBeLessThan(5)
  }, 60_000)
  it('fresh water: a hydrant partway along leaves the end stale', async () => {
    for (const n of [1, 2]) {
      const middles = hydrants(n).filter((x) => !ends(n).includes(x))
      const s = picks(...middles)
      const runs = await runsOf(fresh, n, s)
      for (const e of ends(n)) expect(ageAt(runs[0], e), e).toBeGreaterThan(STALE)
    }
    // In a quiet week the middles are stale too, so the ends don't stand out.
    const quiet = (await runsOf(fresh, 2, picks()))[0]
    expect(hydrants(2).filter((x) => ageAt(quiet, x) > STALE).length).toBeGreaterThan(6)
  }, 30_000)
})

describe('Firefighting', () => {
  it('only the strongest hydrant is enough, and low towers need the pumps', async () => {
    for (const h of FIRES.east.hydrants) expect((await look(fire, 0, { trucks: { east: h }, on: [], lit: true })).won, h).toBe(h === CALLS[0].best[0])
    for (const n of [1, 2]) {
      const trucks = Object.fromEntries(CALLS[n].fires.map((f) => [f, CALLS[n].best.find((b) => FIRES[f].hydrants.includes(b))!]))
      expect((await look(fire, n, { trucks, on: [], lit: true })).won).toBe(false)
      expect((await look(fire, n, { trucks, on: [], lit: true }, 99)).lost).toBe('late')
    }
  }, 20_000)
})

describe('Hidden leaks', () => {
  const top = async (n: number, s: Hunt) => {
    const [r] = await runsOf(leaks, n, s)
    return [...HUNTS[n].spots].sort((a, b) => dropAt(r, b) - dropAt(r, a))
  }
  it('the biggest drops are at the leaks, by day only a busy street stands out', async () => {
    for (const n of [0, 1]) expect((await top(n, leaks.stages[n].start))[0]).toBe(HUNTS[n].leaks[0])
    const s = leaks.stages[2].start
    expect((await top(2, { ...s, night: true })).slice(0, 2).sort()).toEqual([...HUNTS[2].leaks].sort())
    expect((await top(2, s))[0]).toBe('J90')
  }, 20_000)
  it('digging in the wrong places runs out of digs', async () => {
    let s = leaks.stages[0].start
    for (const k of ['J304', 'J137']) s = leaks.tap(0, s, k, 0)!
    expect((await look(leaks, 0, s)).lost).toBe('dug')
    expect(leaks.tap(0, s, 'J505', 0)).toBeNull()
  })
})
