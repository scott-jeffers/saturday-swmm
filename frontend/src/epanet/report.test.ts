// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { excelXml, extremes, pumpStarts, reportTables, statusEvents, summarizeRun } from './report'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')

describe('Report', () => {
  it('summarizes Exton and lists what happened when', async () => {
    const text = ex('Exton.inp')
    const m = parseEpanet(text)
    const r = await runEpanetModule(await WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm'))), text)
    const out = new EpanetOut(r.outBuf!)
    const s = summarizeRun(m, out)
    expect(s.lowest!.id).not.toBe('PS_IN') // pump suction is left out
    expect(s.highest!.value).toBeGreaterThan(100)
    expect(s.tanks[0].id).toBe('EXTON_TANK')
    expect(s.tanks[0].hi).toBeGreaterThan(s.tanks[0].lo)
    const pump = s.pumps.find((p) => p.id === 'PUMP1')!
    expect(pump.on).toBeGreaterThan(0.3)
    expect(pump.starts).toBeGreaterThan(0)
    // Supply = use + what went into storage, within the report-step rounding.
    const { supplied, used, stored } = s.balance
    expect(Math.abs(supplied - used - stored) / used).toBeLessThan(0.1)
    const ev = statusEvents(r.rptText)
    expect(ev[0].t).toBe(0)
    expect(ev.some((e) => /PUMP1 off/.test(e.text) && /EXTON_TANK control/.test(e.text))).toBe(true)
    expect(ev.some((e) => /Balanced/.test(e.text))).toBe(false)
    const low = extremes(m, out, 'node', 'pressure', 'low', 5, 'junction')
    expect(low[0].id).toBe('PS_IN')
    const tables = reportTables(m, out)
    expect(tables.map((t) => t.name)).toEqual(['Junctions', 'Tanks', 'Reservoirs', 'Pipes', 'Pumps', 'Valves'])
    expect(tables[0].rows.length).toBe(296)
    const x = excelXml(tables)
    expect(x).toContain('<Worksheet ss:Name="Pipes">')
    expect(x.match(/<Worksheet /g)!.length).toBe(6)
  })

  it('counts pump starts and reads status lines', () => {
    expect(pumpStarts([0, 1, 1, 0, 0, 2, 0, 3])).toBe(3)
    const ev = statusEvents('  1:00:00: Balanced after 3 trials\n  2:30:00: Pump P1 changed by timer control\n  2:30:00: Pump P1 changed from closed to open\n  3:00:00: WARNING: Node J9 disconnected')
    expect(ev).toEqual([
      { t: 2.5, text: 'P1 on (a timer control)' },
      { t: 3, text: 'Warning: Node J9 disconnected' },
    ])
  })
})
