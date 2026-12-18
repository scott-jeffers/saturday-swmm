// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { bounds, isEpanetText, nodeCounts, parseEpanet } from './inp'
import { EpanetOut, clock } from './out'
import { applyPatch } from './scenarioTree'
import type { ShareExtras } from './share'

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

  it('Philadelphia showcase: runs clean, every element kind, its tour scenarios all run', async () => {
    const text = ex('Philly.inp')
    const m = parseEpanet(text)
    const n = nodeCounts(m)
    expect(n.junction).toBeGreaterThan(500)
    expect(n.tank).toBe(2)
    expect(n.reservoir).toBe(2)
    expect(n.pump).toBe(5)
    const types = new Set([...m.links.values()].filter((l) => l.kind === 'valve').map((l) => String(l.attrs.Type)))
    expect([...types].sort()).toEqual(['FCV', 'GPV', 'PBV', 'PRV', 'PSV', 'TCV'])
    for (const sec of ['DEMANDS', 'EMITTERS', 'LEAKAGE', 'SOURCES', 'MIXING', 'RULES', 'CONTROLS', 'ENERGY', 'TAGS', 'LABELS', 'STATUS']) expect(text, sec).toMatch(new RegExp(`^\\[${sec}\\]`, 'm'))
    const mod0 = await mod()
    const r = await runEpanetModule(mod0, text)
    expect(r.exitCode).toBe(0)
    expect(r.rptText).not.toMatch(/WARNING/)
    const out = new EpanetOut(r.outBuf!)
    let lo = Infinity
    for (let p = 0; p < out.periods; p++) out.values('node', 'pressure', p).forEach((v, i) => /^J\d+$/.test(out.nodeIds[i]) && (lo = Math.min(lo, v)))
    expect(lo).toBeGreaterThan(25)
    const tour = JSON.parse(readFileSync(join(__dirname, 'examples', 'Philly.showcase.json'), 'utf8')) as ShareExtras
    expect(tour.scenarios!.items.length).toBe(7)
    for (const it of tour.scenarios!.items.slice(1)) {
      const s = await runEpanetModule(mod0, applyPatch(text, it.patch))
      expect(s.exitCode, it.name).toBe(0)
    }
  }, 60_000)

  it('Drexel showcase: runs clean, every element kind, its tour scenarios all run', async () => {
    const text = ex('Drexel.inp')
    const m = parseEpanet(text)
    const n = nodeCounts(m)
    expect(n.junction).toBeGreaterThan(200)
    expect(n.tank).toBe(2)
    expect(n.reservoir).toBe(2)
    expect(n.pump).toBe(5)
    const types = new Set([...m.links.values()].filter((l) => l.kind === 'valve').map((l) => String(l.attrs.Type)))
    expect([...types].sort()).toEqual(['FCV', 'GPV', 'PBV', 'PRV', 'PSV', 'TCV'])
    for (const sec of ['DEMANDS', 'EMITTERS', 'LEAKAGE', 'SOURCES', 'MIXING', 'RULES', 'CONTROLS', 'ENERGY', 'TAGS', 'LABELS', 'STATUS']) expect(text, sec).toMatch(new RegExp(`^\\[${sec}\\]`, 'm'))
    const mod0 = await mod()
    const r = await runEpanetModule(mod0, text)
    expect(r.exitCode).toBe(0)
    expect(r.rptText).not.toMatch(/WARNING/)
    const out = new EpanetOut(r.outBuf!)
    let lo = Infinity
    for (let p = 0; p < out.periods; p++) out.values('node', 'pressure', p).forEach((v, i) => /^J\d+$/.test(out.nodeIds[i]) && (lo = Math.min(lo, v)))
    expect(lo).toBeGreaterThan(25)
    const tour = JSON.parse(readFileSync(join(__dirname, 'examples', 'Drexel.showcase.json'), 'utf8')) as ShareExtras
    expect(tour.scenarios!.items.length).toBe(7)
    for (const it of tour.scenarios!.items.slice(1)) {
      const s = await runEpanetModule(mod0, applyPatch(text, it.patch))
      expect(s.exitCode, it.name).toBe(0)
    }
  }, 60_000)

  it('Downingtown: real hydrants as junctions, runs clean, pressures sane, its tour scenarios all run', async () => {
    const text = ex('Downingtown.inp')
    const m = parseEpanet(text)
    expect(m.options.UNITS).toBe('CFS')
    const n = nodeCounts(m)
    expect(n.junction).toBeGreaterThan(700)
    expect(n.tank).toBe(2)
    expect([...m.nodes.keys()].filter((id) => /^H/.test(id)).length).toBeGreaterThan(200)
    const mod0 = await mod()
    const r = await runEpanetModule(mod0, text)
    expect(r.exitCode).toBe(0)
    expect(r.rptText).not.toMatch(/WARNING/)
    const out = new EpanetOut(r.outBuf!)
    let lo = Infinity
    let hi = -Infinity
    for (let p = 0; p < out.periods; p++)
      out.values('node', 'pressure', p).forEach((v, i) => {
        if (!/^(J\d+|H.+)$/.test(out.nodeIds[i])) return
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      })
    expect(lo).toBeGreaterThan(20)
    expect(hi).toBeLessThan(130)
    const tour = JSON.parse(readFileSync(join(__dirname, 'examples', 'Downingtown.showcase.json'), 'utf8')) as ShareExtras
    expect(tour.scenarios!.items.length).toBe(7)
    expect(tour.layers!.layers.length).toBe(2)
    for (const it of tour.scenarios!.items.slice(1)) {
      const s = await runEpanetModule(mod0, applyPatch(text, it.patch))
      expect(s.exitCode, it.name).toBe(0)
    }
  }, 60_000)

  it('Gwinnett: county mains, both plants and nine tanks, runs 3 days clean, pressures sane, its tour scenarios all start', async () => {
    const text = ex('Gwinnett.inp')
    const m = parseEpanet(text)
    expect(m.options.UNITS).toBe('CFS')
    const n = nodeCounts(m)
    expect(n.junction).toBeGreaterThan(9000)
    expect(n.tank).toBe(9)
    expect(n.reservoir).toBe(2)
    const mod0 = await mod()
    const r = await runEpanetModule(mod0, text)
    expect(r.exitCode).toBe(0)
    expect(r.rptText).not.toMatch(/WARNING/)
    const out = new EpanetOut(r.outBuf!)
    let lo = Infinity
    let hi = -Infinity
    for (let p = 0; p < out.periods; p++)
      out.values('node', 'pressure', p).forEach((v, i) => {
        if (!/^J\d+$/.test(out.nodeIds[i])) return
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      })
    expect(lo).toBeGreaterThan(10)
    expect(hi).toBeLessThan(220)
    const tour = JSON.parse(readFileSync(join(__dirname, 'examples', 'Gwinnett.showcase.json'), 'utf8')) as ShareExtras
    expect(tour.scenarios!.items.length).toBe(7)
    expect(tour.layers!.layers.length).toBe(2)
    // A 3-day run of this model takes about 20 s, so the tour scenarios get one steady-state hour here (EPANET_SLOW=1 runs them in full).
    const slow = !!process.env.EPANET_SLOW
    for (const it of tour.scenarios!.items.slice(1)) {
      const t = applyPatch(text, it.patch)
      const s = await runEpanetModule(mod0, slow ? t : t.replace(/^(\s*Duration\s+)\S+/im, '$10:00'))
      expect(s.exitCode, it.name).toBe(0)
      if (slow) expect(s.rptText, it.name).not.toMatch(/WARNING/)
    }
  }, 600_000)

  it('reports a broken model instead of crashing', async () => {
    const r = await runEpanetModule(await mod(), '[JUNCTIONS]\nJ1 10\n[PIPES]\nP1 J1 J2 100 12 100\n[END]\n')
    expect(r.exitCode).not.toBe(0)
  })
})
