// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runEpanetModule, runMsxModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { noFlow, msxSpecies, nodeSeries, readMsxOut, starterMsx, concUnits } from './msx'

const here = (p: string) => join(__dirname, p)
const msxWasm = () => WebAssembly.compile(readFileSync(here('./engine/epanetmsx.wasm')))

describe('EPANET-MSX', () => {
  it('reads species from a .msx file', () => {
    const sp = msxSpecies('[SPECIES]\n BULK AS3 UG ;x\n WALL AS5s ug\n[COEFFICIENTS]\n CONSTANT Ka 1')
    expect(sp).toEqual([
      { kind: 'bulk', id: 'AS3', units: 'UG' },
      { kind: 'wall', id: 'AS5s', units: 'UG' },
    ])
    expect(concUnits('UG')).toBe('µg/L')
    expect(concUnits('MG', 'wall', 'M2')).toBe('mg/m²')
  })

  it('runs the starter chemistry on Net1 and reads the output', async () => {
    const inp = readFileSync(here('examples/Net1.inp'), 'utf8')
    const m = parseEpanet(inp)
    const msx = starterMsx(m, inp)
    expect(msxSpecies(msx).map((s) => s.id)).toEqual(['CL2', 'TOC', 'THM'])
    const r = await runMsxModule(await msxWasm(), inp, msx)
    expect(r.exitCode, r.console).toBe(0)
    const res = readMsxOut(r.outBuf!)
    expect(res.species.map((s) => s.id)).toEqual(['CL2', 'TOC', 'THM'])
    expect(res.error).toBe(0)
    expect(res.nNodes).toBe(m.nodes.size)
    const e = await runEpanetModule(await WebAssembly.compile(readFileSync(here('./engine/epanet.wasm'))), inp)
    const out = new EpanetOut(e.outBuf!)
    expect(res.nPeriods).toBe(out.periods)
    const last = res.nPeriods - 1
    const src = out.nodeIds.indexOf('9')
    expect(res.node(0, src, last)).toBeCloseTo(1, 3)
    // Chlorine falls and THM rises away from the source.
    const far = out.nodeIds.indexOf('32')
    expect(res.node(0, far, last)).toBeLessThan(1.1)
    expect(res.node(2, far, last)).toBeGreaterThan(1)
    // Net1 traces chlorine: its starting values and the source carry over.
    expect(msx).toMatch(/NODE +9 +CL2 +1\b/)
    expect(starterMsx({ ...m, options: { ...m.options, QUALITY: 'None' } }, inp)).toMatch(/GLOBAL +CL2 +0\.6/)
    expect(nodeSeries(res, 2, out.nodeIds)[0].length).toBe(res.nPeriods + 1)
  })

  it('finds junctions with no water moving (Exton)', async () => {
    const inp = readFileSync(here('examples/Exton.inp'), 'utf8')
    const e = await runEpanetModule(await WebAssembly.compile(readFileSync(here('./engine/epanet.wasm'))), inp)
    const still = noFlow(parseEpanet(inp), new EpanetOut(e.outBuf!))
    expect(still.nodes.has('J1')).toBe(true)
    expect(still.nodes.has('J100')).toBe(false)
    expect(still.links.has('P53')).toBe(true)
  })

  it('runs the arsenic example from EPA', async () => {
    const r = await runMsxModule(await msxWasm(), ARS_INP, ARS_MSX)
    expect(r.exitCode, r.console).toBe(0)
    const res = readMsxOut(r.outBuf!)
    expect(res.species.map((s) => s.id)).toEqual(['AS3', 'AS5', 'AStot', 'AS5s', 'NH2CL'])
    expect(res.node(0, 4, 0)).toBeCloseTo(10, 3)
    expect(res.node(0, 3, res.nPeriods - 1)).toBeLessThan(10)
  })
})

const ARS_INP = `[TITLE]
EPANET-MSX Example Network
[JUNCTIONS]
 A 0 4.1
 B 0 3.4
 C 0 5.5
 D 0 2.3
[RESERVOIRS]
 Source 100
[PIPES]
 1 Source A 1000 200 100
 2 A B 800 150 100
 3 A C 1200 200 100
 4 B C 1000 150 100
 5 C D 2000 150 100
[TIMES]
 Duration 48
 Hydraulic Timestep 1:00
 Quality Timestep 0:05
 Report Timestep 2
 Report Start 0
[OPTIONS]
 Units CMH
 Headloss H-W
 Quality NONE
[END]
`
const ARS_MSX = `[OPTIONS]
  AREA_UNITS M2
  RATE_UNITS HR
  SOLVER     RK5
  TIMESTEP   360
[SPECIES]
  BULK AS3   UG
  BULK AS5   UG
  BULK AStot UG
  WALL AS5s  UG
  BULK NH2CL MG
[COEFFICIENTS]
  CONSTANT Ka   10.0
  CONSTANT Kb   0.1
  CONSTANT K1   5.0
  CONSTANT K2   1.0
  CONSTANT Smax 50
[TERMS]
  Ks       K1/K2
[PIPES]
  RATE    AS3    -Ka*AS3*NH2CL
  RATE    AS5    Ka*AS3*NH2CL - Av*(K1*(Smax-AS5s)*AS5 - K2*AS5s)
  RATE    NH2CL  -Kb*NH2CL
  EQUIL   AS5s   Ks*Smax*AS5/(1+Ks*AS5) - AS5s
  FORMULA AStot  AS3 + AS5
[TANKS]
  RATE    AS3    -Ka*AS3*NH2CL
  RATE    AS5    Ka*AS3*NH2CL
  RATE    NH2CL  -Kb*NH2CL
  FORMULA AStot  AS3 + AS5
[QUALITY]
  NODE    Source AS3   10.0
  NODE    Source NH2CL 2.5
`
