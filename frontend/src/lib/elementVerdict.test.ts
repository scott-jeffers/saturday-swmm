import { describe, expect, it } from 'vitest'
import { elementVerdict } from './elementVerdict'

const tables = [
  { title: 'Node Depth Summary', columns: ['Node', 'Type', 'Average Depth', 'Maximum Depth', 'Maximum HGL'], units: ['', '', 'Feet', 'Feet', 'Feet'], rows: [['J1', 'JUNCTION', 1, 6, 306.5], ['J2', 'JUNCTION', 1, 2, 300]] },
  { title: 'Node Inflow Summary', columns: ['Node', 'Type', 'Max Lateral Inflow', 'Max Total Inflow', 'Days', 'Time of Max', 'Lateral Inflow Volume', 'Total Inflow Volume'], units: ['', '', 'CFS', 'CFS', '', '', '10^6 gal', '10^6 gal'], rows: [['J1', 'JUNCTION', 1, 12.4, 0, '01:00', 0.1, 1.2], ['J2', 'JUNCTION', 1, 3, 0, '01:00', 0.1, 0.2]] },
  { title: 'Node Flooding Summary', columns: ['Node', 'Hours Flooded', 'Max Rate', 'Days', 'Time of Max', 'Total Flood Volume', 'Max Ponded Depth'], units: ['', 'hours', 'CFS', '', '', '10^6 gal', 'Feet'], rows: [['J1', 0.5, 4, 0, '01:00', 0.006, 0]] },
  { title: 'Link Flow Summary', columns: ['Link', 'Type', 'Maximum Flow', 'Days', 'Time of Max', 'Maximum Velocity', 'Max/Full Flow', 'Max/Full Depth'], units: ['', '', 'CFS', '', '', 'ft/sec', '', ''], rows: [['C1', 'CONDUIT', 20, 0, '01:00', 5.2, 0.6, 0.7]] },
]

describe('elementVerdict', () => {
  it('leads a flooded manhole with its flood volume, time and peak', () => {
    const v = elementVerdict(tables, 'node', 'J1', 6)!
    expect(v.tone).toBe('bad')
    expect(v.text).toBe('Floods ≈802 ft³, for 0.50 h, peak 4 cfs')
    expect(v.metrics[0]).toEqual({ label: 'Max depth', value: '6 ft', note: 'of 6 ft (100%)' })
    expect(v.metrics.find((m) => m.label === 'Inflow volume')?.value).toBe('160,000 ft³')
  })
  it('says how full a manhole got when it does not flood', () => {
    const v = elementVerdict(tables, 'node', 'J2', 8)!
    expect(v.tone).toBe('ok')
    expect(v.text).toBe('Stays below the rim (25% of its depth at most)')
  })
  it('reads a pipe from the link flow summary', () => {
    const v = elementVerdict(tables, 'link', 'C1')!
    expect(v.text).toBe('Flows at most 70% full')
    expect(v.metrics.map((m) => m.value)).toEqual(['20 cfs', '5.2 ft/s', '60%', '70%'])
  })
  it('returns nothing for an element the report does not list', () => {
    expect(elementVerdict(tables, 'node', 'nope')).toBeNull()
  })
})
