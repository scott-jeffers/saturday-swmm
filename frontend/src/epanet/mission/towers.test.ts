// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runEpanetModule } from '../engine/core'
import { parseEpanet } from '../inp'
import { EpanetOut } from '../out'
import { withoutQuality } from './alien'
import { Run } from './rules'
import { groupsOf, hintFor, judge, MOST_POWER, play, SITES, SPOT_IDS, spent, STAGES, startOf, towerless, towerStars, withBuild, type Build, type Move, type Stage } from './towers'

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
      const v = await look(easy, { site: 'park', legs })
      expect(v.homes[0]).toBeGreaterThanOrEqual(was)
      expect(v.burst).toEqual([])
      was = v.homes[0]
    }
  })

  it('stage 3 starts where stage 2 was won', () => {
    expect(hard.start).toEqual(medium.best)
    // The first tower stands on flat ground.
    expect(SITES[easy.start.site].ground).toBeLessThan(250)
  })

  it('medium: only the high hill works, even with every piece', async () => {
    for (const site of medium.hills!) expect((await look(medium, { site, legs: medium.pieces! })).won, site).toBe(site === 'norwood')
    // Pieces left behind on wrong hills run out.
    let p = startOf(medium)
    for (const mv of [...Array<Move>(3).fill({ do: 'up' }), { do: 'hill', site: 'norwood' }, { do: 'up' }, { do: 'up' }] as Move[]) p = play(medium, p, mv)!
    expect(spent(medium, p)).toBe(true)
    expect((await look(medium, p.build)).won).toBe(false)
    expect(play(medium, p, { do: 'up' })).toBeNull()
  })

  it('hard: no tower reaches the hill homes without bursting pipes, and only a pump at the hill does', async () => {
    let burst = false
    for (let legs = hard.start.legs; legs <= hard.tallest; legs++) {
      const v = await look(hard, { site: 'norwood', legs })
      expect(v.won).toBe(false)
      if (v.burst.length) burst = true
    }
    expect(burst).toBe(true)
    const wins: string[] = []
    for (const at of SPOT_IDS)
      for (let power = 1; power <= MOST_POWER; power++) {
        const v = await look(hard, { ...hard.start, pump: { at, power } })
        if (v.won) wins.push(`${at} ${power}`)
        // Too weak leaves the hill dry; too strong bursts a pipe.
        if (at === 'hill') expect(v.burst.length > 0).toBe(power === MOST_POWER)
      }
    expect(wins).toEqual(['hill 3', 'hill 4'])
  })
})
