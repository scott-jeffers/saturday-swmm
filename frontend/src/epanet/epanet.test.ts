// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { bounds, isEpanetText, nodeCounts, parseEpanet } from './inp'
import { EpanetOut, clock } from './out'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const mod = () => WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))

describe('EPANET .inp', () => {
  it('tells EPANET from SWMM', () => {
    expect(isEpanetText(ex('Net1.inp'))).toBe(true)
    expect(isEpanetText(readFileSync(join(__dirname, '../../../examples/sample.inp'), 'utf8'))).toBe(false)
    expect(isEpanetText('[JUNCTIONS]\nJ1 10\n')).toBe(false)
  })

  it('reads Net3: every node, link and coordinate', () => {
    const m = parseEpanet(ex('Net3.inp'))
    expect(nodeCounts(m)).toEqual({ junction: 92, reservoir: 2, tank: 3, pipe: 117, pump: 2, valve: 0 })
    expect(m.coords.size).toBe(97)
    expect(m.links.get('10')).toMatchObject({ kind: 'pump', from: 'Lake', to: '10' })
    expect(m.options.UNITS).toBe('GPM')
    expect(m.options.QUALITY).toBe('Trace Lake')
    expect(m.times['HYDRAULIC TIMESTEP']).toBe('1:00')
    expect(bounds(m)).not.toBeNull()
  })

  it('reads two-word options and valves', () => {
    const m = parseEpanet('[VALVES]\nV1 A B 12 PRV 50 0\n[OPTIONS]\nDemand Multiplier 1.5\nUnits CFS\n')
    expect(m.links.get('V1')?.attrs).toMatchObject({ Type: 'PRV', Setting: 50 })
    expect(m.options['DEMAND MULTIPLIER']).toBe('1.5')
    expect(m.options.UNITS).toBe('CFS')
  })
})

describe('EPANET 2.3 compiled to WebAssembly', () => {
  it('runs Net1 and the results read back, flows in cfs', async () => {
    const r = await runEpanetModule(await mod(), ex('Net1.inp'))
    expect(r.exitCode).toBe(0)
    expect(r.rptText).toMatch(/Version 2\.3/)
    const out = new EpanetOut(r.outBuf!)
    expect(out.nNodes).toBe(11)
    expect(out.nLinks).toBe(13)
    expect(out.nodeIds).toContain('9')
    expect(out.periods).toBe(25)
    expect(out.flowUnits).toBe('GPM')
    expect(out.flowUnit).toBe('cfs')
    expect(out.pressureUnit).toBe('psi')
    expect(clock(out.time(24))).toBe('24:00')
    // Pump 9 lifts from Reservoir 9; its flow at time 0 is ~1,866 gpm in EPANET's own report.
    const pump = out.linkIds.indexOf('9')
    const q = out.series('link', 'flow', pump)[0]
    expect(q).toBeGreaterThan(1800 / 448.831)
    expect(q).toBeLessThan(1950 / 448.831)
    const p = out.values('node', 'pressure', 0)
    expect(Math.max(...p)).toBeGreaterThan(100)
    expect(out.qualityKind).toBe('chemical')
  })

  it('runs Net2 and Net3', async () => {
    const m = await mod()
    for (const n of ['Net2.inp', 'Net3.inp', 'Exton.inp']) {
      const r = await runEpanetModule(m, ex(n))
      expect(r.exitCode, n).toBe(0)
      const out = new EpanetOut(r.outBuf!)
      expect(out.periods, n).toBeGreaterThan(10)
    }
  })

  it('Exton: lon/lat coordinates, cfs, pressures in a sane range', async () => {
    const m = parseEpanet(ex('Exton.inp'))
    expect(m.options.UNITS).toBe('CFS')
    const r = await runEpanetModule(await mod(), ex('Exton.inp'))
    expect(r.exitCode).toBe(0)
    expect(r.rptText).not.toMatch(/disconnected|Negative pressures/)
    const out = new EpanetOut(r.outBuf!)
    let lo = Infinity
    let hi = -Infinity
    for (let p = 0; p < out.periods; p++) {
      out.values('node', 'pressure', p).forEach((v, i) => {
        if (!/^J\d+$/.test(out.nodeIds[i])) return
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      })
    }
    expect(lo).toBeGreaterThan(20)
    expect(hi).toBeLessThan(130)
  })

  it('reports a broken model instead of crashing', async () => {
    const r = await runEpanetModule(await mod(), '[JUNCTIONS]\nJ1 10\n[PIPES]\nP1 J1 J2 100 12 100\n[END]\n')
    expect(r.exitCode).not.toBe(0)
  })
})
