// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { DEFAULT_LIMITS, findProblems, profile, shortestPath, toCsv, traceDownstream } from './analysis'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
async function run(n: string) {
  const r = await runEpanetModule(await WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm'))), ex(n))
  expect(r.exitCode).toBe(0)
  return new EpanetOut(r.outBuf!)
}

describe('EPANET viewer tools', () => {
  it('finds the shortest pipe path and its profile on Net1', async () => {
    const m = parseEpanet(ex('Net1.inp'))
    const path = shortestPath(m, '10', '22')!
    expect(path.map((s) => s.node)).toEqual(['10', '11', '12', '22'])
    // Pump 9 has no length; the pipes 10, 11 and 12 add up.
    expect(path.at(-1)!.at).toBe(10530 + 5280 + 5280)
    expect(shortestPath(m, '10', 'nope')).toBeNull()
    const out = await run('Net1.inp')
    const pts = profile(m, path, out, 0)
    expect(pts[0].ground).toBe(710)
    for (const p of pts) {
      expect(p.head!).toBeGreaterThanOrEqual(p.minHead!)
      expect(p.head!).toBeLessThanOrEqual(p.maxHead!)
    }
  })

  it('traces downstream along the flow at a report time', async () => {
    const m = parseEpanet(ex('Net1.inp'))
    const out = await run('Net1.inp')
    const t = traceDownstream(m, out, 0, '9')
    // From the source reservoir the pump feeds the whole network.
    expect(t.links.has('9')).toBe(true)
    expect(t.nodes.size).toBeGreaterThan(5)
    const end = traceDownstream(m, out, 0, '32')
    expect(end.nodes.has('9')).toBe(false)
  })

  it('flags pressures and velocities out of range', async () => {
    const m = parseEpanet(ex('Exton.inp'))
    const out = await run('Exton.inp')
    const loose = findProblems(m, out, { lowPressure: 0, highPressure: 1e9, highVelocity: 1e9 })
    expect(loose.filter((p) => p.issue === 'negative')).toEqual([])
    const strict = findProblems(m, out, { lowPressure: 1e9, highPressure: -1e9, highVelocity: -1 })
    expect(strict.some((p) => p.issue === 'low')).toBe(true)
    expect(strict.some((p) => p.issue === 'high')).toBe(true)
    expect(strict.some((p) => p.issue === 'fast')).toBe(true)
    expect(DEFAULT_LIMITS(true)).toEqual({ lowPressure: 35, highPressure: 100, highVelocity: 5 })
  })

  it('writes CSV with quotes where needed', () => {
    expect(toCsv([['a', 'b,c'], [1.23456789, null], ['say "hi"', 2]])).toBe('a,"b,c"\n1.23457,\n"say ""hi""",2\n')
  })
})

describe('dayClock', () => {
  it('names the day and the time of day', async () => {
    const { dayClock } = await import('./out')
    expect(dayClock(0)).toBe('Day 1, 0:00')
    expect(dayClock(62 * 3600)).toBe('Day 3, 14:00')
  })
})
