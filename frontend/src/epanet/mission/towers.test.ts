// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runEpanetModule } from '../engine/core'
import { parseEpanet } from '../inp'
import { EpanetOut } from '../out'
import { withoutQuality } from './alien'
import { Run } from './rules'
import { groupsOf, hintFor, judge, play, SITES, spent, STAGES, startOf, towerless, towerStars, withBuild, type Build, type Move, type Stage } from './towers'

const text = readFileSync(join(__dirname, '../examples/Downingtown.inp'), 'utf8')
const m = parseEpanet(text)
let mod: WebAssembly.Module
let base = ''
const solve = async (t: string) => {
  const r = await runEpanetModule(mod, t)
  expect(r.exitCode, r.console).toBe(0)
  return new EpanetOut(r.outBuf!)
}
const [easy, medium, hard] = STAGES
const look = async (s: Stage, b: Build) => {
  const o = await solve(withBuild(base, s, b))
  return judge(new Run(o), groupsOf(text, s))
}

beforeAll(async () => {
  mod = await WebAssembly.compile(readFileSync(join(__dirname, '../engine/epanet.wasm')))
  base = towerless(text, m, await solve(withoutQuality(text)))
})

describe('Water towers', () => {
  it.each(STAGES)('$title fine before the alien, dry after it, and following the hand wins without a burst', async (s) => {
    expect((await look(s, s.before)).won).toBe(true)
    const hit = await look(s, s.start)
    expect(hit.won).toBe(false)
    expect(Math.min(...hit.homes)).toBeLessThan(0.5)
    let p = startOf(s)
    let last = hit
    for (let mv = hintFor(s, p); mv; mv = hintFor(s, p)) {
      expect(last.won).toBe(false)
      p = play(s, p, mv)!
      last = await look(s, p.build)
      expect(last.burst).toEqual([])
    }
    expect(last.won).toBe(true)
    expect(p.left).toBeGreaterThanOrEqual(0)
    expect(towerStars(s, p)).toBe(3)
  })

  it('easy: every leg helps, and no height bursts a pipe', async () => {
    let was = -1
    for (let legs = 0; legs <= easy.tallest; legs++) {
      const v = await look(easy, { towers: [{ site: 'park', legs }], shut: false })
      expect(v.homes[0]).toBeGreaterThanOrEqual(was)
      expect(v.burst).toEqual([])
      was = v.homes[0]
    }
  })

  it('each stage starts with the towers where the last one left them', () => {
    const [town, hill] = hard.start.towers
    expect(medium.start.towers).toEqual(easy.best.towers)
    expect(medium.best.towers.map((t) => t.site)).toEqual([town.site, hill.site])
    // The town's tower stands on flat ground, so only the hill's is drawn on a hill.
    expect(SITES[town.site].ground).toBeLessThan(250)
  })

  it('medium: only the high hill works, even with every piece', async () => {
    for (const site of medium.hills!) {
      const v = await look(medium, { towers: [...medium.start.towers, { site, legs: medium.pieces! }], shut: false })
      expect(v.won, site).toBe(site === 'southwind')
      expect(v.burst).toEqual([])
    }
    // Pieces left behind on wrong hills run out.
    let p = startOf(medium)
    for (const mv of [{ do: 'hill', site: 'west' }, ...Array<Move>(3).fill({ do: 'up', tower: 1 }), { do: 'hill', site: 'southwind' }, ...Array<Move>(4).fill({ do: 'up', tower: 1 })] as Move[]) p = play(medium, p, mv)!
    expect(spent(medium, p)).toBe(true)
    expect((await look(medium, p.build)).won).toBe(false)
    expect(play(medium, p, { do: 'up', tower: 1 })).toBeNull()
  })

  it('hard: only two towers with the valve shut win; one very tall tower bursts pipes', async () => {
    let wins = 0
    let bursts = 0
    const all = hard.pieces! + hard.start.towers.reduce((a, t) => a + t.legs, 0)
    for (const shut of [true, false])
      for (let town = 5; town <= hard.tallest; town++)
        for (let hill = 0; town + hill <= all; hill++) {
          const v = await look(hard, { towers: [{ site: 'park', legs: town }, { site: 'southwind', legs: hill }], shut })
          if (v.won) {
            wins++
            expect(shut).toBe(true)
            expect(town + hill).toBeGreaterThanOrEqual(hard.best.towers[0].legs + hard.best.towers[1].legs)
          }
          if (v.burst.length) bursts++
        }
    expect(wins).toBeGreaterThan(0)
    expect(wins).toBeLessThan(8)
    expect(bursts).toBeGreaterThan(3)
  }, 30_000)
})
