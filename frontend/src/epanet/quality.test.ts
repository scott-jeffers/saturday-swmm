// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { simulated, type Reading } from './calibration'
import { fitDecay, hydrantOrder, isChemical, planFlushing, readReactions, setReactions } from './quality'
import { freezeAt, withFire } from './fireflow'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const wasm = WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const solve1 = async (t: string) => {
  const r = await runEpanetModule(await wasm, t)
  return r.exitCode === 0 && r.outBuf ? new EpanetOut(r.outBuf) : null
}
const solve = (ts: string[]) => Promise.all(ts.map(solve1))

describe('water quality', () => {
  it('sets decay rates even with two [REACTIONS] sections', () => {
    const t = setReactions(ex('Net1.inp'), -0.8, -0.3)
    expect(readReactions(t)).toEqual({ kb: -0.8, kw: -0.3 })
    expect(t.match(/Global Bulk/gi)!.length).toBe(1)
    expect(isChemical(parseEpanet(t))).toBe(true)
  })

  it('fits a bulk decay rate to readings made with a known one', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const truth = (await solve1(setReactions(text, -0.8, -1)))!
    const readings: Reading[] = []
    for (const id of ['11', '21', '31', '22', '32']) for (const h of [6, 12, 18, 24, 36, 48]) readings.push({ id, variable: 'quality', hours: h, value: 0 })
    for (const r of readings) r.value = simulated(m, truth, r)
    const fit = await fitDecay({ text, model: m, readings, fitWall: false, us: true, solve })
    expect(fit.kw).toBe(-1)
    expect(fit.kb).toBeGreaterThan(-0.9)
    expect(fit.kb).toBeLessThan(-0.7)
    expect(fit.rmse).toBeLessThan(0.02)
  }, 60000)

  it('plans flushes that cover pipes without dropping pressure', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const full = (await solve1(text))!
    const frozen = freezeAt(text, m, full, 0)
    const hyd = hydrantOrder(m)
    const outs = await solve(hyd.map((h) => withFire(frozen, m, h, 1000)))
    const [base] = await solve([frozen])
    const plan = planFlushing(
      m,
      base,
      hyd.map((h, i) => ({ hydrant: h, out: outs[i] })),
      2.5,
      20,
      0,
    )
    expect(plan.flushes.length).toBeGreaterThan(0)
    expect(plan.covered).toBeGreaterThan(0)
    const all = plan.flushes.flatMap((f) => f.cleans)
    expect(new Set(all).size).toBe(all.length)
    for (const f of plan.flushes) expect(f.residual).toBeGreaterThanOrEqual(20)
  }, 60000)
})
