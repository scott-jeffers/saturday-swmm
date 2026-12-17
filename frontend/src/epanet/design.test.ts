// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { setOption } from './edit'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { freezeAt } from './fireflow'
import { check, nextSize, optimise, parseCosts, peakPeriod, phase, planCsv, setDiameters, unitCost, US_COSTS } from './design'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const wasm = WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const solve1 = async (t: string) => {
  const r = await runEpanetModule(await wasm, t)
  return r.exitCode === 0 && r.outBuf ? new EpanetOut(r.outBuf) : null
}
const solve = (ts: string[]) => Promise.all(ts.map(solve1))

describe('design optimisation', () => {
  it('reads cost tables and steps sizes', () => {
    const c = parseCosts('8, $300\n6 250\n\nbad\n12\t420')
    expect(c.map((r) => r.d)).toEqual([6, 8, 12])
    expect(nextSize(c, 8)?.d).toBe(12)
    expect(nextSize(c, 12)).toBeNull()
    expect(unitCost(c, 10)).toBe(420)
  })

  it('rewrites diameters', () => {
    const t = ex('Net1.inp')
    const m = parseEpanet(setDiameters(t, new Map([['10', 24]])))
    expect(m.links.get('10')!.attrs.Diameter).toBe(24)
    expect(m.links.get('11')!.attrs.Diameter).toBe(parseEpanet(t).links.get('11')!.attrs.Diameter)
  })

  it('finds upsizes that meet a pressure goal under growth, and phases them', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const full = (await solve1(text))!
    let frozen = freezeAt(text, m, full, peakPeriod(m, full))
    const r0 = setOption(frozen, 'OPTIONS', 'Demand Multiplier', '3')
    if ('error' in r0) throw new Error(r0.error)
    frozen = r0.text
    const base = (await solve1(frozen))!
    const goal = { minP: 0, maxV: 0 }
    const b = check(m, base, goal)
    goal.minP = Math.round(b.worstP + 15)
    expect(check(m, base, goal).penalty).toBeGreaterThan(0)
    const costs = [...US_COSTS, { d: 42, cost: 1600 }, { d: 48, cost: 1900 }]
    const res = await optimise({ frozen, model: m, goal, costs, solve })
    expect(res.met).toBe(true)
    expect(res.changes.length).toBeGreaterThan(0)
    for (const c of res.changes) expect(c.to).toBeGreaterThan(c.from)
    const after = (await solve1(setDiameters(frozen, res.sizes)))!
    expect(check(m, after, goal).penalty).toBe(0)
    const plan = phase(res.changes, res.changes[0].cost, 2027)
    expect(plan[0].year).toBe(2027)
    expect(plan[plan.length - 1].year).toBeGreaterThanOrEqual(2027)
    expect(planCsv(plan, true).split('\n')[0]).toBe('priority,year,pipe,from_in,to_in,length_ft,cost_usd')
  }, 60000)
})
