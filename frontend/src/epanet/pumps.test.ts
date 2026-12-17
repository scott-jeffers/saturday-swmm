// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { controlledPumps, DEFAULT_TARIFF, judge, oneDay, optimisePumps, scheduleText, startClock, starts } from './pumps'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const wasm = WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const solve1 = async (t: string) => {
  const r = await runEpanetModule(await wasm, t)
  return r.exitCode === 0 && r.outBuf ? new EpanetOut(r.outBuf) : null
}
const solve = (ts: string[]) => Promise.all(ts.map(solve1))

describe('pump schedules', () => {
  it('reads clock times and counts starts', () => {
    const m = parseEpanet(ex('Net1.inp'))
    expect(startClock(m)).toBe(0)
    expect(startClock({ ...m, times: { 'START CLOCKTIME': '6:30 PM' } })).toBe(18.5 * 3600)
    expect(startClock({ ...m, times: { 'START CLOCKTIME': '12 am' } })).toBe(0)
    expect(starts(new Array(24).fill(true))).toBe(0)
    expect(starts(Array.from({ length: 24 }, (_, h) => h < 6 || h > 20))).toBe(1)
  })

  it('writes a schedule EPANET follows', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    expect([...controlledPumps(text, m)]).toEqual(['9'])
    const on = Array.from({ length: 24 }, (_, h) => h < 6)
    const t = scheduleText(oneDay(text), m, new Map([['9', on]]))
    expect(t).toContain('LINK 9 OPEN AT CLOCKTIME 0:00')
    expect(t).toContain('LINK 9 CLOSED AT CLOCKTIME 6:00')
    expect(t).not.toMatch(/LINK 9 OPEN IF NODE 2 BELOW/)
    const out = (await solve1(t))!
    const i = out.linkIds.indexOf('9')
    const st = Array.from({ length: out.periods }, (_, p) => Math.round(out.values('link', 'status', p)[i]) >= 3)
    expect(st.slice(0, 6).every(Boolean)).toBe(true)
    expect(st.slice(7, 24).some(Boolean)).toBe(false)
    const j = judge(m, out, DEFAULT_TARIFF, { minP: 0, tankMargin: 0, endBack: 1 })
    expect(j.kwh).toBeGreaterThan(0)
    expect(j.perPumpHour.get('9')![12]).toBe(0)
  })

  it('finds a cheaper schedule that keeps the tank and pressures', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const limits = { minP: 20, tankMargin: 0.05, endBack: 0.02 }
    const plan = await optimisePumps({ text, model: m, pumps: ['9'], tariff: DEFAULT_TARIFF, limits, maxStarts: 3, solve })
    expect(plan.after.ok).toBe(true)
    expect(plan.after.cost).toBeLessThan(plan.before.cost)
    // Cheapest hours kept; the peak mostly off.
    const on = plan.schedule.get('9')!
    expect(on.slice(13, 19).filter(Boolean).length).toBeLessThan(on.slice(0, 7).filter(Boolean).length + 1)
    expect(plan.startsAfter.get('9')!).toBeLessThanOrEqual(3)
    console.log('PUMP', plan.before.cost.toFixed(2), plan.after.cost.toFixed(2), on.map((x) => (x ? 1 : 0)).join(''), plan.runs)
  }, 60000)
})
