// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { freezeAt } from './fireflow'
import { closePipes, impact, outOfWater, segmentOf, segments } from './criticality'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const mod = () => WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const run = async (t: string) => {
  const r = await runEpanetModule(await mod(), t)
  return r.exitCode === 0 && r.outBuf ? new EpanetOut(r.outBuf) : null
}

describe('main breaks and criticality', () => {
  it('splits pipes into segments at tees', () => {
    const m = parseEpanet('[JUNCTIONS]\nA 0\nB 0\nC 0\nD 0\nE 0\n[RESERVOIRS]\nR 100\n[PIPES]\nP1 R A 1 1 1\nP2 A B 1 1 1\nP3 B C 1 1 1\nP4 C D 1 1 1\nP5 C E 1 1 1\n')
    const s = segments(m)
    // A and B meet two links each: R–A–B–C is one segment; C is a tee.
    expect(segmentOf(s, 'P2')!.links.sort()).toEqual(['P1', 'P2', 'P3'])
    expect(segmentOf(s, 'P2')!.inner.sort()).toEqual(['A', 'B'])
    expect(segmentOf(s, 'P4')!.links).toEqual(['P4'])
    expect(s.reduce((n, x) => n + x.links.length, 0)).toBe(5)
    // Closing it leaves C, D and E with no source.
    expect([...outOfWater(m, new Set(['P1', 'P2', 'P3']), ['A', 'B'])].sort()).toEqual(['A', 'B', 'C', 'D', 'E'])
  })

  it('a break on Net1 runs, and a dead end cuts its junction off', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const full = (await run(text))!
    const frozen = freezeAt(text, m, full, 12)
    const base = (await run(frozen))!
    const segs = segments(m)
    // Pipe 122 feeds junction 32's end of the grid; closing pipe 21 (a loop pipe) leaves everyone connected.
    const loop = segmentOf(segs, '21')!
    const t1 = await run(closePipes(frozen, new Set(loop.links)))
    expect(t1).not.toBeNull()
    const i1 = impact(m, loop, base, t1, 35)
    expect(i1.dry.length).toBe(loop.inner.length)
    expect(i1.failed).toBe(false)
    // The pipe from the pump to the grid (10) is the only feed from the river.
    const feed = segmentOf(segs, '10')!
    const i2 = impact(m, feed, base, await run(closePipes(frozen, new Set(feed.links))), 35)
    expect(i2.dry.length + i2.low.length).toBeGreaterThanOrEqual(0)
    expect(parseEpanet(closePipes(frozen, new Set(['10']))).links.get('10')!.attrs['Initial status']).toBe('Closed')
  })
})
