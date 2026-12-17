// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { lastDayMean, pumpStats, qualityText, tankStats } from './ops'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const mod = () => WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const run = async (t: string) => {
  const r = await runEpanetModule(await mod(), t)
  if (r.exitCode !== 0 || !r.outBuf) throw new Error('run failed')
  return new EpanetOut(r.outBuf)
}

describe('tanks, pumps and water age', () => {
  it('reads Net1 tank levels and pump energy', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const out = await run(text)
    const [t] = tankStats(m, out)
    expect(t.id).toBe('2')
    expect(t.levels[0]).toBeCloseTo(120, 0)
    expect(t.turnover).toBeGreaterThan(0.1)
    expect(t.volume).toBeGreaterThan(0)
    const [p] = pumpStats(out)
    expect(p.id).toBe('9')
    expect(p.hoursOn).toBeGreaterThan(0)
    expect(p.utilization).toBeGreaterThan(0)
    expect(p.kwhPerDay).toBeGreaterThan(0)
    expect(p.efficiency).toBe(75) // Net1's [ENERGY] Global Efficiency
    expect(p.kwhPerDay).toBeCloseTo((p.avgKw * p.utilization * 24) / 100, 6)
  })

  it('runs water age and a source trace', async () => {
    const text = ex('Net1.inp')
    const age = await run(qualityText(text, { kind: 'age' }, 3))
    expect(age.qualityKind).toBe('age')
    expect(age.duration).toBe(72 * 3600)
    const a = lastDayMean(age)
    expect(a.get('2')!).toBeGreaterThan(a.get('10')!) // the tank holds older water
    expect(a.get('32')!).toBeGreaterThan(a.get('10')!)
    const tr = await run(qualityText(text, { kind: 'trace', source: '9' }, 3))
    expect(tr.qualityKind).toBe('trace')
    expect(lastDayMean(tr).get('10')).toBeGreaterThan(99)
  })
})
