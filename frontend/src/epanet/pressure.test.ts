// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { fitLeakArea, leakShare, lowerPressure, readBalance, readDemandModel, readLeakArea, setDemandModel, setLeakage, balanceCfs } from './pressure'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const wasm = WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const balance = async (t: string) => {
  const r = await runEpanetModule(await wasm, t)
  return r.exitCode === 0 ? readBalance(r.rptText ?? '') : null
}

describe('pressure-driven demand and leakage', () => {
  const text = ex('Net1.inp')
  const m = parseEpanet(text)

  it('reads the flow balance and converts it', async () => {
    const b = (await balance(text))!
    expect(b.consumer).toBeCloseTo(1100, 0)
    expect(b.leakage).toBe(0)
    expect(balanceCfs(b, 'GPM').consumer).toBeCloseTo(1100 / 448.83, 3)
  })

  it('sets the demand model and leakage', async () => {
    const t = setDemandModel(text, { pda: true, min: 0, req: 20, exp: 0.5 })
    expect(readDemandModel(parseEpanet(t))).toEqual({
      pda: true,
      min: 0,
      req: 20,
      exp: 0.5,
    })
    const l = setLeakage(t, m, 2)
    expect(readLeakArea(l)).toBe(2)
    const b = (await balance(l))!
    expect(b.leakage).toBeGreaterThan(10)
    expect(readLeakArea(setLeakage(l, m, 0))).toBe(0)
    expect(setLeakage(l, m, 0)).not.toContain('[LEAKAGE]')
  })

  it('fits a leak area to a target share and lowers pressure', async () => {
    const fit = await fitLeakArea(text, m, 0.15, balance)
    expect(fit.share).toBeGreaterThan(0.14)
    expect(fit.share).toBeLessThan(0.16)
    const leaky = setLeakage(text, m, fit.area)
    const low = lowerPressure(leaky, m, 10, true)
    expect(low.changed).toMatch(/reservoir head/)
    const b0 = (await balance(leaky))!
    const b1 = (await balance(low.text))!
    expect(leakShare(b1)).toBeLessThan(leakShare(b0))
  }, 30000)
})
