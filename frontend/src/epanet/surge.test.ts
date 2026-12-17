// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
<<<<<<< HEAD
import { chooseStep, joukowsky, valveTau, summarizeSurge, surgeAlong, surgeReport, pumpInertia, simulateSurge, steadyFrom, vapourHead, type Steady } from './surge'
=======
import { chooseStep, joukowsky, valveTau, pumpInertia, simulateSurge, steadyFrom, vapourHead, type Steady } from './surge'
>>>>>>> origin/main

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const run = async (t: string) => {
  const r = await runEpanetModule(await WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm'))), t)
  expect(r.exitCode, r.rptText.slice(-1500)).toBe(0)
  return new EpanetOut(r.outBuf!)
}

/** Reservoir (300 ft) → 3,000 ft of 12 in pipe → J1 → valve → reservoir (200 ft). */
const LINE = `[TITLE]
Valve at the end of a line
[JUNCTIONS]
J1 0 0
[RESERVOIRS]
R1 300
R2 200
[PIPES]
P1 R1 J1 3000 12 120 0 Open
[VALVES]
V1 J1 R2 12 TCV 50 0
[OPTIONS]
Units CFS
[END]
`
const line = parseEpanet(LINE)
// 2 cfs in a 1 ft pipe: 2.546 ft/s. A little friction (0.5 ft) so the steady line is real.
const lineSteady = (q = 2): Steady => ({
  head: new Map([
    ['R1', 300],
    ['J1', 299.5],
    ['R2', 200],
  ]),
  flow: new Map([
    ['P1', q],
    ['V1', q],
  ]),
  closed: new Set(),
})
const V0 = 2 / (Math.PI / 4)
const J1 = line ? [...line.nodes.keys()].indexOf('J1') : -1

describe('surge: textbook checks', () => {
  it('holds a steady state when nothing happens', () => {
    const r = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [], waveSpeed: 4000, duration: 5 })
    expect(Math.max(...r.hMax.map((h, i) => h - r.h0[i]))).toBeLessThan(1e-6)
    expect(Math.min(...r.hMin.map((h, i) => h - r.h0[i]))).toBeGreaterThan(-1e-6)
  })

  it('an instant closure lifts the head by Joukowsky’s a·V/g', () => {
    const r = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'V1', at: 0.1, over: 0 }], waveSpeed: 4000, duration: 4, dt: 0.0075 })
    const rise = r.hMax[J1] - r.h0[J1]
    const jk = joukowsky(4000, V0, true)
    expect(jk).toBeCloseTo(316.6, 0)
    // Friction recovery (line packing) adds a little on top.
    expect(rise).toBeGreaterThan(jk * 0.99)
    expect(rise).toBeLessThan(jk * 1.03)
    // The high pressure lasts 2L/a = 1.5 s, then the wave comes back negative.
    const fr = r.frameTimes
    const at = (t: number) => r.frames[fr.findIndex((x) => x >= t) * r.nodeIds.length + J1]
    expect(at(0.9) - 299.5).toBeGreaterThan(jk * 0.95)
    expect(at(2.0) - 299.5).toBeLessThan(-jk * 0.5)
  })

  it('a closure slower than 2L/a stays well under Joukowsky', () => {
    const r = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'V1', at: 0, over: 15, valve: 'ideal' }], waveSpeed: 4000, duration: 25 })
    const rise = r.hMax[J1] - r.h0[J1]
    expect(rise).toBeGreaterThan(10)
    // Michaud's 2LV/(gT) is the scale for a slow closure: 31.6 ft here.
    expect(rise).toBeLessThan(0.35 * joukowsky(4000, V0, true))
  })

  it('a gate valve does its work in the last few percent of its stroke, so the same 15 s is much worse', () => {
    const ideal = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'V1', at: 0, over: 15, valve: 'ideal' }], waveSpeed: 4000, duration: 25 })
    const gate = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'V1', at: 0, over: 15, valve: 'gate' }], waveSpeed: 4000, duration: 25 })
    expect(gate.hMax[J1] - gate.h0[J1]).toBeGreaterThan(2 * (ideal.hMax[J1] - ideal.h0[J1]))
    expect(valveTau('gate', 0)).toBe(1)
    expect(valveTau('gate', 0.5)).toBeCloseTo(Math.sqrt(0.2 / 5.6), 6)
    expect(valveTau('butterfly', 1)).toBe(0)
  })

  it('closing the pipe itself (a line valve) works like closing a valve', () => {
    const r = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'P1', at: 0.1, over: 0 }], waveSpeed: 4000, duration: 1, dt: 0.0075 })
    const pipe = r.pipes.get('P1')!
    // Upstream of the valve (the pipe's to-end), pressure head rises ~ Joukowsky.
    expect(pipe.pMax - 299.5).toBeGreaterThan(joukowsky(4000, V0, true) * 0.97)
  })

  it('the low-pressure side can’t go below vapour pressure, and a cavity is reported', () => {
    // Close at the upstream end: the water downstream pulls away from the valve.
    // 3 cfs: Joukowsky is 475 ft, more than the 300 ft of pressure there is to lose.
    const r = simulateSurge({ model: line, steady: lineSteady(3), us: true, events: [{ kind: 'close', link: 'P1', at: 0.1, over: 0, end: 'from' }], waveSpeed: 4000, duration: 6, dt: 0.0075 })
    const pipe = r.pipes.get('P1')!
    expect(pipe.pMin).toBeGreaterThanOrEqual(vapourHead(true) - 1e-6)
    expect(pipe.pMin).toBeLessThan(vapourHead(true) + 1)
    expect(r.cavities.pipes.has('P1')).toBe(true)
    expect(r.notes.join(' ')).toMatch(/vapour/)
  })

  it('picks a step that fits pipe lengths', () => {
    const dt = chooseStep([1000, 2000, 3000], [4000, 4000, 4000], 10, 1e9)
    expect(dt).toBeGreaterThan(0)
    for (const L of [1000, 2000, 3000]) {
      const n = Math.round(L / 4000 / dt)
      expect(Math.abs(L / (n * dt) / 4000 - 1)).toBeLessThan(0.02)
    }
  })
})

/** Reservoir 100 ft → pump → J1 → 5,000 ft of 12 in → reservoir 200 ft. */
const PUMPED = `[TITLE]
Pumped main
[JUNCTIONS]
J1 0 0
[RESERVOIRS]
R1 100
R2 200
[PIPES]
P1 J1 R2 5000 12 120 0 Open
[PUMPS]
PU R1 J1 HEAD C1
[CURVES]
C1 2 105
[OPTIONS]
Units CFS
[END]
`

describe('surge: pump trips', () => {
  it('a trip drops the head at the pump and the check valve shuts; an air vessel softens it', async () => {
    const text = PUMPED
    const m = parseEpanet(text)
    const out = await run(text)
    const st = steadyFrom(out, 0)
    expect(st.flow.get('PU')!).toBeGreaterThan(1)
    const j = [...m.nodes.keys()].indexOf('J1')
    const base = { model: m, steady: st, us: true, waveSpeed: 3300, duration: 30 } as const
    const r = simulateSurge({ ...base, events: [{ kind: 'trip', link: 'PU', at: 0.5, checkValve: true }] })
    const drop = r.h0[j] - r.hMin[j]
    expect(drop).toBeGreaterThan(40)
    const speed = r.pumpSpeed.get('PU')!
    expect(speed[0]).toBe(1)
    expect(speed[speed.length - 1]).toBeLessThan(0.3)
    // With a 200 ft³ air vessel at the pump outlet the drop is much smaller.
    const v = simulateSurge({ ...base, events: [{ kind: 'trip', link: 'PU', at: 0.5, checkValve: true }], vessels: [{ node: 'J1', volume: 200 }] })
    expect(v.h0[j] - v.hMin[j]).toBeLessThan(drop * 0.5)
    // A flywheel (10x inertia) helps too.
    const kw = (9.80665 * st.flow.get('PU')! * 0.0283168 * (r.h0[j] - 100) * 0.3048) / 0.75
    const f = simulateSurge({ ...base, events: [{ kind: 'trip', link: 'PU', at: 0.5, checkValve: true, inertia: 10 * pumpInertia(kw, true) }] })
    expect(f.h0[j] - f.hMin[j]).toBeLessThan(drop)
  })
})

describe('surge: real networks', () => {
  it('Net1 stays steady with no event, and closing pipe 12 sends a wave', async () => {
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const out = await run(text)
    const st = steadyFrom(out, 6)
    const calm = simulateSurge({ model: m, steady: st, us: true, events: [], waveSpeed: 4000, duration: 10 })
    for (let i = 0; i < calm.nodeIds.length; i++) {
      // Tanks drift a hair with their net flow; everything else holds.
      expect(Math.abs(calm.hMax[i] - calm.h0[i])).toBeLessThan(0.05)
      expect(Math.abs(calm.hMin[i] - calm.h0[i])).toBeLessThan(0.05)
    }
    const q = st.flow.get('12')!
    const r = simulateSurge({ model: m, steady: st, us: true, events: [{ kind: 'close', link: '12', at: 0.2, over: 0.5 }], waveSpeed: 4000, duration: 20 })
    const v = Math.abs(q) / ((Math.PI / 4) * (10 / 12) ** 2)
    const rise = Math.max(...r.nodeIds.map((_, i) => r.hMax[i] - r.h0[i]))
    // Junctions split the wave, so a network sees less than a single line.
    expect(rise).toBeGreaterThan(0.2 * joukowsky(4000, v, true))
    expect(rise).toBeLessThan(1.1 * joukowsky(4000, v, true))
  })

  it('Exton: a pump trip runs in a few seconds', async () => {
    const text = ex('Exton.inp')
    const m = parseEpanet(text)
    const out = await run(text)
    const p = out.periods - 1
    const st = steadyFrom(out, p)
    const pump = st.flow.get('PUMP1')! > 0.01 ? 'PUMP1' : 'BOOST1'
    const t0 = Date.now()
    const r = simulateSurge({ model: m, steady: st, us: true, events: [{ kind: 'trip', link: pump, at: 1, checkValve: true }], waveSpeed: 4000, duration: 60 })
    expect(Date.now() - t0).toBeLessThan(20000)
    expect(r.steps).toBeGreaterThan(100)
    const worstDrop = Math.max(...r.nodeIds.map((_, i) => r.h0[i] - r.hMin[i]))
    expect(worstDrop).toBeGreaterThan(5)
  }, 60000)
})
<<<<<<< HEAD

describe('surge: profile envelope and report', () => {
  it('runs along a path through every pipe point, either way round', () => {
    const r = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'V1', at: 0.1, over: 0 }], waveSpeed: 4000, duration: 2, dt: 0.0075 })
    const fwd = surgeAlong(
      line,
      [
        { node: 'R1', link: null, at: 0 },
        { node: 'J1', link: 'P1', at: 3000 },
      ],
      r,
    )
    // Reservoir left out; 99 interior points of the 100 reaches, then J1.
    expect(fwd.length).toBe(r.pipes.get('P1')!.reaches)
    expect(fwd[fwd.length - 1].at).toBe(3000)
    expect(fwd[fwd.length - 1].hMax).toBeCloseTo(r.hMax[J1], 6)
    const back = surgeAlong(
      line,
      [
        { node: 'J1', link: null, at: 0 },
        { node: 'R1', link: 'P1', at: 3000 },
      ],
      r,
    )
    expect(back[0].hMax).toBeCloseTo(r.hMax[J1], 6)
    // Highest near the valve, falling towards the reservoir.
    expect(back[1].hMax).toBeGreaterThan(back[back.length - 1].hMax)
  })

  it('writes the Report rows and a fixes table', () => {
    const base = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'V1', at: 0, over: 1, valve: 'ideal' }], waveSpeed: 4000, duration: 10 })
    const slow = simulateSurge({ model: line, steady: lineSteady(), us: true, events: [{ kind: 'close', link: 'V1', at: 0, over: 8, valve: 'ideal' }], waveSpeed: 4000, duration: 15 })
    const s0 = summarizeSurge(base, line, 150)
    const s1 = summarizeSurge(slow, line, 150)
    expect(s1.highest!.p).toBeLessThan(s0.highest!.p)
    const rep = surgeReport('Valve closes: V1', 'EPANET at 0:00 h', base, s0, 150, [{ label: 'Over 8 s', sum: s1 }])
    expect(rep.rows[0]).toEqual(['Event', 'Valve closes: V1'])
    expect(rep.rows.find((r) => r[0] === 'Highest pressure')![1]).toMatch(/psi at J1/)
    expect(rep.fixes!.rows.map((r) => r[0])).toEqual(['As set up', 'Over 8 s'])
  })
})
=======
>>>>>>> origin/main
