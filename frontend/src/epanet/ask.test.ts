// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { ask } from './ask'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')

describe('ask the model', async () => {
  const text = ex('Net1.inp')
  const model = parseEpanet(text)
  const r = await runEpanetModule(await WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm'))), text)
  const out = new EpanetOut(r.outBuf!)
  const c = { model, out, period: 0, us: true }
  const a = (q: string) => ask(q, c)

  it('answers about one element', () => {
    const x = a('tell me about 12')
    expect(x.text).toMatch(/12 is a (junction|pipe)/)
    expect(a('what is the pressure at 22?').text).toMatch(/pressure .* psi/)
    expect(a('what is the pressure at 22?').focus).toEqual({ kind: 'node', id: '22' })
  })

  it('finds lowest and highest', () => {
    const low = a('Where is the lowest pressure?')
    expect(low.text).toMatch(/^Lowest pressure over the run: [\d.]+ psi at \w+/)
    expect(low.focus?.kind).toBe('node')
    expect(a('biggest pipe').text).toMatch(/^Highest diameter: 18 in at 10/)
    expect(a('fastest pipe at 7 am').text).toMatch(/at 7:00/)
  })

  it('filters, counts and totals', () => {
    const f = a('which pipes are faster than 1 ft/s?')
    expect(f.text).toMatch(/of 12 pipes with velocity above 1 ft\/s/)
    expect(f.links.length).toBeGreaterThan(0)
    expect(a('how many junctions are below 200 psi over the run').text).toMatch(/^9 of 9 junctions/)
    expect(a('how many pumps').text).toBe('1 pump.')
    expect(a('how long are the pipes').text).toMatch(/12 pipes, [\d.]+ miles/)
    expect(a('total demand at noon').text).toMatch(/^Total demand at 12:00: [\d.]+ cfs/)
    expect(a('pipes between 8 and 12 in').links.length).toBeGreaterThan(0)
  })
})
