import { describe, expect, it } from 'vitest'
import type { RptSummary } from '../api/client'
import { reportIsUs, swmmChecks, swmmPresetLimits } from './swmmProblems'

const s: RptSummary = {
  available: true,
  runoff_continuity_pct: -0.2,
  routing_continuity_pct: 2.5,
  warnings: ['WARNING 04: minimum elevation drop used for Conduit C9'],
  tables: [
    {
      title: 'Node Flooding Summary',
      object: 'node',
      columns: ['Node', 'Hours Flooded', 'Max Rate', 'Days', 'Time of Max', 'Total Flood Volume', 'Max Ponded Depth'],
      units: ['', 'hrs', 'CFS', '', 'hr:min', '10^6 gal', 'Feet'],
      rows: [['J1', 0.5, 3.2, 0, '01:12', 0.094, 0]],
    },
    {
      title: 'Node Surcharge Summary',
      object: 'node',
      columns: ['Node', 'Type', 'Hours Surcharged', 'Max Height Above Crown', 'Min Depth Below Rim'],
      units: ['', '', 'hrs', 'Feet', 'Feet'],
      rows: [
        ['J1', 'JUNCTION', 1, 3, 0],
        ['J2', 'JUNCTION', 0.4, 1, 0.6],
        ['J3', 'JUNCTION', 0.1, 0.2, 3],
      ],
    },
    {
      title: 'Conduit Surcharge Summary',
      object: 'link',
      columns: ['Conduit', 'Hours Full Both Ends', 'Hours Full Upstream', 'Hours Full Dnstream', 'Hours Above Full Normal Flow', 'Hours Capacity Limited'],
      units: [],
      rows: [
        ['C1', 0.5, 0.5, 0.5, 0.4, 0.4],
        ['C2', 0.01, 0.01, 0.01, 0.01, 0.01],
        ['FM', 5, 5, 5, 5, 5],
      ],
    },
    {
      title: 'Link Flow Summary',
      object: 'link',
      columns: ['Link', 'Type', 'Maximum Flow', 'Days', 'Time of Max', 'Maximum Velocity', 'Max/Full Flow', 'Max/Full Depth'],
      units: ['', '', 'CFS', '', 'hr:min', 'ft/sec', '', ''],
      rows: [
        ['C1', 'CONDUIT', 10, 0, '01:05', 12.4, 1.2, 1],
        ['C2', 'CONDUIT', 1, 0, '01:00', 1.1, 0.2, 0.3],
        ['W1', 'WEIR', 1, 0, '01:00', 0.5, 0, 0],
      ],
    },
  ],
}

describe('swmmChecks', () => {
  const lim = swmmPresetLimits('typical', true)
  const by = Object.fromEntries(swmmChecks(s, lim, new Set(['FM'])).map((c) => [c.id, c]))
  it('flags flooding in ft³ with when', () => {
    expect(by.flooding.findings.map((f) => f.id)).toEqual(['J1'])
    expect(by.flooding.findings[0].value).toMatch(/ft³/)
    expect(by.flooding.findings[0].when).toBe('Day 1, 01:12')
  })
  it('flags low freeboard but not the flooded node', () => {
    expect(by.freeboard.findings.map((f) => f.id)).toEqual(['J2'])
  })
  it('skips brief and pressurized pipes', () => {
    expect(by.capacity.findings.map((f) => f.id)).toEqual(['C1'])
  })
  it('checks velocity on conduits only', () => {
    expect(by.fast.findings.map((f) => f.id)).toEqual(['C1'])
    expect(by.slow.findings.map((f) => f.id)).toEqual(['C2'])
  })
  it('flags continuity and warnings', () => {
    expect(by.continuity.findings.map((f) => f.id)).toEqual(['Flow routing'])
    expect(by.warnings.findings).toHaveLength(1)
  })
  it('limits change what is flagged', () => {
    const strict = Object.fromEntries(swmmChecks(s, swmmPresetLimits('design', true)).map((c) => [c.id, c]))
    expect(strict.capacity.findings.map((f) => f.id).sort()).toEqual(['C1', 'C2', 'FM'])
    expect(strict.continuity.findings).toHaveLength(1)
  })
  it('reads the unit system', () => {
    expect(reportIsUs(s)).toBe(true)
  })
})
