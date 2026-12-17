// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { countBy, engineWarnings, findAll, hint, hintContext, presetLimits } from './problems'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
async function run(text: string) {
  const r = await runEpanetModule(await WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm'))), text)
  expect(r.exitCode).toBe(0)
  return { out: new EpanetOut(r.outBuf!), rpt: r.rptText }
}

describe('Problems checks', () => {
  it('finds every check on Exton with typical limits, each with a hint', async () => {
    const text = ex('Exton.inp')
    const m = parseEpanet(text)
    const { out, rpt } = await run(text)
    const f = findAll(m, out, presetLimits('typical', true), { rpt })
    const c = countBy(f)
    expect(c.low).toBeGreaterThan(0)
    expect(c.high).toBeGreaterThan(0)
    expect(c.negative).toBe(0)
    const ctx = hintContext(m, true)
    for (const x of f) expect(hint(x, m, out, ctx).length).toBeGreaterThan(10)
    // Lowest first for low pressure.
    const low = f.filter((x) => x.check === 'low')
    for (let i = 1; i < low.length; i++) expect(low[i].worst).toBeGreaterThanOrEqual(low[i - 1].worst)
    // Stricter limits find at least as much.
    const strict = countBy(findAll(m, out, presetLimits('design', true)))
    expect(strict.low).toBeGreaterThanOrEqual(c.low)
    expect(strict.headloss).toBeGreaterThanOrEqual(c.headloss)
  })

  it('flags a tank that empties and a fire flow that falls short', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const { out } = await run(text)
    const f = findAll(m, out, presetLimits('typical', true), {
      fire: {
        required: 10,
        results: new Map([
          ['11', { available: 2, capped: false }],
          ['12', { available: 20, capped: false }],
        ]),
      },
    })
    expect(f.filter((x) => x.check === 'fire').map((x) => x.id)).toEqual(['11'])
    const tanks = m.nodes.get('2')!
    // Force the tank's range so it sits at its top and bottom.
    tanks.attrs['Minimum level'] = 1e6
    const g = findAll(m, out, presetLimits('typical', true))
    expect(g.some((x) => x.check === 'tank' && x.id === '2' && x.note === 'empties')).toBe(true)
  })

  it('reads warnings from a report and ties them to elements', () => {
    const m = parseEpanet(ex('Net1.inp'))
    const w = engineWarnings(
      '  Page 1\n  5:00:00: WARNING: Node 22 disconnected at 5:00:00 hrs\n  6:00:00: WARNING: Node 22 disconnected at 6:00:00 hrs\nWARNING: Pump 9 open but exceeds maximum flow.\nWARNING: Node XX something',
      m,
    )
    expect(w.map((x) => [x.kind, x.id])).toEqual([
      ['node', '22'],
      ['link', '9'],
      ['none', ''],
    ])
  })
})
