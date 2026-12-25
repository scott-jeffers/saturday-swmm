// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runEpanetModule } from '../engine/core'
import { parseEpanet } from '../inp'
import { EpanetOut } from '../out'
import { attack, feetBetween, homesOk, homeWeights, HOURS, houseNodes, morning, PER_HOUR, starsFor, STOPS, valvesNear, withoutQuality, type Shut, type Stop } from './alien'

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
const drink = (o: EpanetOut, s: Stop, h: number) => o.values('node', 'demand', h * PER_HOUR)[o.nodeIds.indexOf(s.hydrant)]

beforeAll(async () => {
  mod = await WebAssembly.compile(readFileSync(join(__dirname, '../engine/epanet.wasm')))
  const t = withoutQuality(text)
  start = morning(t, m, await solve(t))
})

describe('Save Downingtown', () => {
  it('without the alien, every home has water all day', async () => {
    const o = await solve(attack(start, null, []))
    for (let h = 0; h <= HOURS; h++) expect(homes(o, h)).toBeGreaterThan(0.99)
  })

  it.each(STOPS)('$place: left alone it dries the town; shutting the valves round it saves every home; all but one is not enough', async (s) => {
    const alone = await solve(attack(start, s, []))
    expect(homes(alone, 4)).toBeGreaterThan(0.99)
    expect(homes(alone, 11)).toBeLessThan(0.25)
    const keys = valvesNear(m, s.hydrant, s.extra).filter((v) => v.key)
    const shut = (n: number): Shut[] => keys.slice(0, n).map((v) => ({ pipe: v.pipe, hour: 4 }))
    const caught = await solve(attack(start, s, shut(keys.length)))
    expect(drink(caught, s, 5)).toBeLessThan(0.05)
    for (let h = 5; h <= HOURS; h++) expect(homes(caught, h)).toBeGreaterThan(0.98)
    expect(drink(await solve(attack(start, s, shut(keys.length - 1))), s, 5)).toBeGreaterThan(1)
    // Even after the towers run dry, shutting them brings the water back.
    const late = await solve(attack(start, s, keys.map((v) => ({ pipe: v.pipe, hour: 11 }))))
    expect(homes(late, 12)).toBeGreaterThan(0.98)
  })

  it('valves are far enough apart to tap, and each stop has some that do not trap it', () => {
    for (const s of STOPS) {
      const v = valvesNear(m, s.hydrant, s.extra)
      expect(v.filter((x) => !x.key).length, s.place).toBeGreaterThanOrEqual(s.extra)
      expect(v.filter((x) => x.key).length, s.place).toBeGreaterThanOrEqual(2)
      v.forEach((a, i) => v.slice(i + 1).forEach((b) => expect(feetBetween(a.at, b.at), `${s.place} ${a.pipe} ${b.pipe}`).toBeGreaterThan(90)))
    }
    expect(houseNodes(m, w, 16).length).toBeGreaterThan(18)
  })

  it('stars', () => {
    expect(starsFor(3, 1, 0)).toBe(3)
    expect(starsFor(3, 1, 1)).toBe(2)
    expect(starsFor(8, 1, 0)).toBe(2)
    expect(starsFor(11, 0.05, 0)).toBe(1)
  })
})
