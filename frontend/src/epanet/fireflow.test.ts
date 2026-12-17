// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { availableFlow, freezeAt, withFire } from './fireflow'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const mod = () => WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const run = async (t: string) => {
  const r = await runEpanetModule(await mod(), t)
  expect(r.exitCode, r.rptText.slice(-1500)).toBe(0)
  return new EpanetOut(r.outBuf!)
}

describe('fire flow', () => {
  it('freezes Net1 at 18:00 and a fire adds exactly its flow at the hydrant', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const full = await run(text)
    const p = 18
    const frozen = freezeAt(text, m, full, p)
    const fs = await run(frozen)
    expect(fs.periods).toBe(1)
    // Same demands as the full run at 18:00 (patterns shifted there).
    const i = full.nodeIds.indexOf('12')
    expect(fs.values('node', 'demand', 0)[i]).toBeCloseTo(full.values('node', 'demand', p)[i], 4)
    // A 1,000 gpm fire at 12 (model in GPM): its demand rises by 1,000 gpm (2.228 cfs).
    const ft = await run(withFire(frozen, m, '12', 1000))
    expect(ft.values('node', 'demand', 0)[i] - fs.values('node', 'demand', 0)[i]).toBeCloseTo(1000 / 448.831, 3)
    // Pressure at the hydrant drops; the available flow at 20 psi is finite and positive.
    const ps = fs.values('node', 'pressure', 0)
    const pt = ft.values('node', 'pressure', 0)
    expect(pt[i]).toBeLessThan(ps[i])
    const junction = fs.nodeIds.map((id) => m.nodes.get(id)?.kind === 'junction')
    const r = availableFlow('12', i, fs.nodeIds, junction, ps, pt, 1000 / 448.831, 20, 500)
    expect(r.available).toBeGreaterThan(1)
    expect(r.capped).toBe(false)
    expect(r.limiting).not.toBeNull()
  })

  it('a node that already has [DEMANDS] lines keeps them', async () => {
    const text = ex('Net2.inp')
    const m = parseEpanet(text)
    const full = await run(text)
    const frozen = freezeAt(text, m, full, 0)
    const id = [...m.nodes.values()].find((n) => n.kind === 'junction')!.id
    const fs = await run(frozen)
    const ft = await run(withFire(frozen, m, id, 500))
    const i = fs.nodeIds.indexOf(id)
    expect(ft.values('node', 'demand', 0)[i] - fs.values('node', 'demand', 0)[i]).toBeCloseTo(500 / 448.831, 3)
  })
})
