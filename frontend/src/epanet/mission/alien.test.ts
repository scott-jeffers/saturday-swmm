// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runEpanetModule } from '../engine/core'
import { parseEpanet } from '../inp'
import { EpanetOut } from '../out'
import { attack, feetBetween, firstDrinks, GOOD_PSI, homesOk, homeWeights, HOURS, houseNodes, morning, PER_HOUR, SCENES, starsFor, trapFor, valvesOf, withoutQuality, withTowers, type Drink, type Shut } from './alien'
import { frameSpots, project } from './camera'
import { LINES } from './lines'
import { nextScene, withStars } from './progress'

const text = readFileSync(join(__dirname, '../examples/Downingtown.inp'), 'utf8')
const m = parseEpanet(text)
const w = homeWeights(text)
let mod: WebAssembly.Module
let start = ''
const solve = async (t: string) => {
  const r = await runEpanetModule(mod, t)
  expect(r.exitCode).toBe(0)
  return new EpanetOut(r.outBuf!)
}
const homes = (o: EpanetOut, h: number) => homesOk(o.nodeIds, o.values('node', 'pressure', h * PER_HOUR), w)
const psi = (o: EpanetOut, node: string, h: number) => o.values('node', 'pressure', h * PER_HOUR)[o.nodeIds.indexOf(node)]
/** What all the UFOs drink at that hour (cfs). */
const drink = (o: EpanetOut, d: Drink[], h: number) => d.reduce((sum, x) => sum + o.values('node', 'demand', h * PER_HOUR)[o.nodeIds.indexOf(x.hydrant)], 0)

beforeAll(async () => {
  mod = await WebAssembly.compile(readFileSync(join(__dirname, '../engine/epanet.wasm')))
  const t = withoutQuality(text)
  start = morning(t, m, await solve(t))
})

describe('Kylie Saves Downingtown', () => {
  it('without the alien, every home has water all day, even with the towers as low as any scene starts them', async () => {
    const low = Math.min(...SCENES.map((s) => s.towers ?? 1))
    const o = await solve(attack(withTowers(start, m, low), null, [], []))
    for (let h = 0; h <= HOURS; h++) expect(homes(o, h)).toBeGreaterThan(0.98)
  })

  it.each(SCENES)('$place: left alone it dries the town; shutting the right valves saves every home; all but one is not enough', async (s) => {
    const day = withTowers(start, m, s.towers)
    const valves = valvesOf(m, s)
    const run = (d: Drink[], shuts: Shut[]) => solve(attack(day, s, d, shuts))
    const first = firstDrinks(s)
    const alone = await run(first, [])
    expect(homes(alone, 4)).toBeGreaterThan(0.98)
    expect(Math.min(...[10, 11, 12, 13, 14].map((h) => homes(alone, h)))).toBeLessThan(0.5)

    const trap = trapFor(m, valves, first.map((d) => d.hydrant))!
    expect(trap.some((p) => s.rusty?.includes(p))).toBe(false)
    const shut = trap.map((pipe) => ({ pipe, hour: 3 }))
    const caught = await run(first, shut)
    expect(drink(caught, first, 4)).toBeLessThan(0.05)
    for (let h = 4; h <= HOURS; h++) {
      expect(homes(caught, h)).toBeGreaterThan(0.98)
      if (s.keep) expect(psi(caught, s.keep, h)).toBeGreaterThan(GOOD_PSI)
    }
    for (const left of trap) expect(drink(await run(first, shut.filter((x) => x.pipe !== left)), first, 4), left).toBeGreaterThan(0.5)

    // A UFO that moves on can be caught at its next hydrant, and isn't already caught there.
    if (s.ufos.some((u) => u.length > 1)) {
      const next = s.ufos.map((u) => u[1] ?? u[0])
      const moved = [...first.map((d) => ({ ...d, to: 3.25 })), ...next.map((hydrant) => ({ hydrant, from: 3.25 }))]
      expect(drink(await run(moved, shut), moved, 4)).toBeGreaterThan(1)
      const again = trapFor(m, valves, next)!.map((pipe) => ({ pipe, hour: 4 }))
      const got = await run(moved, [...shut, ...again])
      expect(drink(got, moved, 5)).toBeLessThan(0.05)
      for (let h = 5; h <= HOURS; h++) expect(homes(got, h)).toBeGreaterThan(0.98)
    }
  }, 30_000)

  it('they get harder: more valves by the end, and the hint comes later', () => {
    const work = SCENES.map((s) => {
      const v = valvesOf(m, s)
      const legs = Math.max(...s.ufos.map((u) => u.length))
      return new Set(Array.from({ length: legs }, (_, leg) => trapFor(m, v, s.ufos.map((u) => u[leg] ?? u.at(-1)!))!).flat()).size
    })
    expect(work[0]).toBe(2)
    expect(work.at(-1)).toBe(Math.max(...work))
    expect(SCENES.every((s, i) => i === 0 || s.hint >= SCENES[i - 1].hint)).toBe(true)
  })

  it('shutting every valve by the school cuts it off', async () => {
    const s = SCENES.find((x) => x.keep)!
    const o = await solve(attack(withTowers(start, m, s.towers), s, firstDrinks(s), valvesOf(m, s).map((v) => ({ pipe: v.pipe, hour: 3 }))))
    expect(psi(o, s.keep!, 4)).toBeLessThan(GOOD_PSI)
  })

  it('valves are far enough apart to tap', () => {
    for (const s of SCENES) {
      const v = valvesOf(m, s)
      v.forEach((a, i) => v.slice(i + 1).forEach((b) => expect(feetBetween(a.at, b.at), `${s.place} ${a.pipe} ${b.pipe}`).toBeGreaterThan(90)))
    }
    expect(houseNodes(m, w, 16).length).toBeGreaterThan(18)
  })

  it.each([[390, 664], [390, 780], [820, 1180], [1280, 760], [1920, 1000]])('on a %i x %i screen every scene fits, with room between the valves', (width, height) => {
    const pad = { top: 80, bottom: 150, left: 34, right: 34 }
    for (const s of SCENES) {
      const v = valvesOf(m, s)
      const f = { width, height, pitch: 30, pad, maxZoom: 17.2 }
      const { center, zoom } = frameSpots([...v.map((x) => ({ at: x.at, up: 0 })), ...s.ufos.flat().map((n) => ({ at: m.coords.get(n)!, up: s.ufos.flat().length > 1 ? 170 : 260 }))], f)
      const on = v.map((x) => project(x.at, center, zoom, f))
      for (const [x, y] of on) expect(x > 30 && x < width - 30 && y > 75 && y < height - 145, `${s.place} ${x.toFixed()} ${y.toFixed()}`).toBe(true)
      on.forEach((a, i) => on.slice(i + 1).forEach((b) => expect(Math.hypot(a[0] - b[0], a[1] - b[1]), s.place).toBeGreaterThan(30)))
    }
  })

  it('stars, and picking up where you stopped', () => {
    expect(starsFor(3, 5, 1, 0)).toBe(3)
    expect(starsFor(3, 5, 1, 1)).toBe(2)
    expect(starsFor(8, 5, 1, 0)).toBe(2)
    expect(starsFor(11, 5, 0.05, 0)).toBe(1)
    expect(withStars([3, 2], 1, 1)).toEqual([3, 2])
    expect(withStars([], 0, 2)).toEqual([2])
    expect(nextScene([3, 1], 8)).toBe(2)
    expect(nextScene([1, 1, 1], 3)).toBe(3)
  })

  it('there is a line for every scene, and a recording of every line', () => {
    SCENES.forEach((_, i) => expect(LINES).toHaveProperty(`scene${i + 1}`))
    expect(readdirSync(join(__dirname, 'voice')).sort()).toEqual(Object.keys(LINES).map((k) => `${k}.mp3`).sort())
  })
})
