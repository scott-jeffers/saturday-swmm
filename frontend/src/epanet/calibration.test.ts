// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { compare, factorMap, fitRoughness, misfit, parseReadings, pipeGroups, scaleRoughness, simulated, type Reading } from './calibration'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const wasm = WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const run = async (t: string) => {
  const r = await runEpanetModule(await wasm, t)
  return r.exitCode === 0 && r.outBuf ? new EpanetOut(r.outBuf) : null
}

describe('calibration', () => {
  const text = ex('Net1.inp')
  const model = parseEpanet(text)

  it('reads CSV and EPANET calibration files', () => {
    const csv = 'ID,Variable,Hours,Value\n10,pressure,1,90\n2,level,2:30,120.5\n110,flow,3,2.5\nNOPE,pressure,1,1\n'
    const a = parseReadings(csv, model)
    expect(a.readings).toEqual([
      { id: '10', variable: 'pressure', hours: 1, value: 90 },
      { id: '2', variable: 'level', hours: 2.5, value: 120.5 },
      { id: '110', variable: 'flow', hours: 3, value: 2.5 },
    ])
    expect(a.unknown).toEqual(['NOPE'])
    // EPANET's own layout: the ID once, then time value lines.
    const dat = ';Pressure readings\n10  0  89.5\n    6  88\n    12 87.2\n22  6  120\n'
    const b = parseReadings(dat, model, 'pressure')
    expect(b.readings.map((r) => `${r.id}@${r.hours}`)).toEqual(['10@0', '10@6', '10@12', '22@6'])
    // A tank reads as level, a link as flow.
    expect(parseReadings('2 1 100\n10 2 3', model).readings.map((r) => r.variable)).toEqual(['level', 'pressure'])
    expect(parseReadings('110 1 3', model).readings[0].variable).toBe('flow')
    expect(parseReadings('10 1 3', model, 'flow').readings[0].variable).toBe('flow')
  })

  it('compares readings with the run', async () => {
    const out = (await run(text))!
    const truth: Reading[] = ['10', '12', '22', '31'].flatMap((id) => [0, 4, 8, 12].map((h) => ({ id, variable: 'pressure' as const, hours: h, value: 0 })))
    truth.forEach((r) => (r.value = simulated(model, out, r) + 1))
    const c = compare(model, out, truth)
    expect(c.locations.length).toBe(4)
    expect(c.locations[0].meanError).toBeCloseTo(-1, 4)
    expect(c.rmse.pressure).toBeCloseTo(1, 4)
    expect(c.correlation).toBeGreaterThan(0.99)
  })

  it('finds roughness that was changed', async () => {
    const out = (await run(text))!
    const readings: Reading[] = ['10', '12', '13', '21', '22', '23', '31', '32', '2'].flatMap((id) =>
      [1, 4, 7, 10, 13, 16, 19, 22].map((h) => ({ id, variable: (id === '2' ? 'level' : 'pressure') as Reading['variable'], hours: h, value: 0 })),
    )
    readings.forEach((r) => (r.value = simulated(model, out, r)))
    // Make the pipes rougher (C x 0.8) and fit back.
    const groups = pipeGroups(model, true)
    expect(groups.length).toBeGreaterThan(1)
    const rough = scaleRoughness(text, factorMap(groups, { small: 0.8, mid: 0.8, large: 0.8 }))
    expect(parseEpanet(rough).links.get('10')!.attrs.Roughness).toBeCloseTo(80, 6)
    const roughModel = parseEpanet(rough)
    const fit = await fitRoughness(rough, roughModel, readings, groups, (ts) => Promise.all(ts.map(run)))
    expect(fit.after).toBeLessThan(fit.before / 50)
    // 1 / 0.8 = 1.25; the two small pipes barely move any pressure, so allow some slack.
    for (const g of groups) {
      expect(fit.factors[g.id]).toBeGreaterThanOrEqual(1.1)
      expect(fit.factors[g.id]).toBeLessThanOrEqual(1.4)
    }
    expect(misfit(roughModel, (await run(scaleRoughness(rough, factorMap(groups, fit.factors))))!, readings)).toBeCloseTo(fit.after, 9)
  }, 30000)
})
