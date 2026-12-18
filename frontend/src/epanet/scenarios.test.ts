// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { setAttr, setOption, type EditResult } from './edit'
import { differenceRange, differences, inputChanges, summarize } from './scenarios'

const net1 = readFileSync(join(__dirname, 'examples', 'Net1.inp'), 'utf8')
const mod = () => WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const ok = (r: EditResult) => {
  if ('error' in r) throw new Error(r.error)
  return r.text
}
const run = async (t: string) => new EpanetOut((await runEpanetModule(await mod(), t)).outBuf!)

describe('scenarios', () => {
  it('says what changed in the inputs', () => {
    const a = parseEpanet(net1)
    let t = net1
    for (const id of ['11', '12', '13']) t = ok(setAttr(t, a, { kind: 'node', id }, 'Base demand', Number(a.nodes.get(id)!.attrs['Base demand']) * 1.25))
    t = ok(setAttr(t, a, { kind: 'link', id: '111' }, 'Initial status', 'Closed'))
    t = ok(setOption(t, 'TIMES', 'Duration', '48:00'))
    const c = inputChanges(a, parseEpanet(t))
    expect(c.lines).toContain('Base demand ×1.25 at 3 junctions')
    expect(c.lines).toContain('Pipe 111: initial status Open → Closed')
    expect(c.lines).toContain('Duration: 24:00 → 48:00')
    expect(c.count).toBe(5)
    expect(inputChanges(a, a).count).toBe(0)
  })

  it('compares results: summaries and per-node differences', async () => {
    const a = parseEpanet(net1)
    const t = ok(setAttr(net1, a, { kind: 'link', id: '110' }, 'Diameter', 10))
    const [oa, ob] = [await run(net1), await run(t)]
    const sa = summarize(a, oa, 35)
    expect(sa.lowest!.value).toBeGreaterThan(0)
    expect(sa.peakDemand).toBeGreaterThan(0)
    const d = differences(ob, oa, 'node', 'pressure', 0)
    expect(d.length).toBe(ob.nNodes)
    expect([...d].every(Number.isFinite)).toBe(true)
    const [lo, hi] = differenceRange(ob, oa, 'node', 'pressure')
    expect(lo).toBeLessThanOrEqual(0)
    expect(hi - lo).toBeGreaterThan(0.1)
    expect([...differences(oa, oa, 'node', 'pressure', 3)].every((x) => x === 0)).toBe(true)
  })
})

describe('inputChanges: sections that are not elements', () => {
  it('names status, controls and demands changes', () => {
    const a = parseEpanet('[JUNCTIONS]\nJ1 10 1\n[PUMPS]\nPU1 R1 J1 HEAD C1\n[DEMANDS]\nJ1 1 P1\n[CONTROLS]\nLINK PU1 OPEN AT TIME 1\n')
    const b = parseEpanet('[JUNCTIONS]\nJ1 10 1\n[PUMPS]\nPU1 R1 J1 HEAD C1\n[DEMANDS]\nJ1 1 P1\nJ1 3 FIRE\n[STATUS]\nPU1 Closed\n[CONTROLS]\n')
    const c = inputChanges(a, b)
    expect(c.lines).toEqual(['Initial status: PU1 closed', 'Controls changed', 'Demands: J1'])
    expect(c.count).toBe(3)
  })
})
