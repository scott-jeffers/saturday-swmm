import { describe, expect, it } from 'vitest'
import type { RptSummary } from '../api/client'
import { dayText, minutesOf, runStory, summaryWorst } from './runStory'

const s: RptSummary = {
  available: true,
  tables: [
    {
      title: 'Node Flooding Summary',
      object: 'node',
      columns: ['Node', 'Hours Flooded', 'Max Rate', 'Days', 'Time of Max', 'Total Flood Volume', 'Max Ponded Depth'],
      units: ['', 'hrs', 'CFS', '', 'hr:min', '10^6 gal', 'Feet'],
      rows: [
        ['J1', 0.5, 3.2, 0, '12:10', 0.094, 0],
        ['J2', 1, 8, 0, '11:58', 0.01, 0],
      ],
    },
    {
      title: 'Node Surcharge Summary',
      object: 'node',
      columns: ['Node', 'Type', 'Hours Surcharged', 'Max Height Above Crown', 'Min Depth Below Rim'],
      units: [],
      rows: [
        ['J1', 'JUNCTION', 1, 3, 0],
        ['J3', 'JUNCTION', 2.5, 1, 1],
      ],
    },
    {
      title: 'Node Inflow Summary',
      object: 'node',
      columns: ['Node', 'Type', 'Max Lateral Inflow', 'Max Total Inflow', 'Days', 'Time of Max', 'Lateral Inflow Volume', 'Total Inflow Volume', 'Flow Balance Error'],
      units: ['', '', 'CFS', 'CFS'],
      rows: [['OF1', 'OUTFALL', 0, 120, 0, '12:30', 0, 1, 0]],
    },
    {
      title: 'Link Flow Summary',
      object: 'link',
      columns: ['Link', 'Type', 'Maximum Flow', 'Days', 'Time of Max', 'Maximum Velocity', 'Max/Full Flow', 'Max/Full Depth'],
      units: ['', '', 'CFS'],
      rows: [['C1', 'CONDUIT', 118, 0, '12:28', 6, 1, 1]],
    },
  ],
}

describe('runStory', () => {
  it('reads report times', () => {
    expect(minutesOf(1, '02:05')).toBe(1440 + 125)
    expect(dayText(1440 + 125)).toBe('Day 2, 2:05')
  })
  it('names the worst element behind each number', () => {
    const w = summaryWorst(s)
    expect(w.flooding?.id).toBe('J1')
    expect(w.floodWindow).toBe('peaks between Day 1, 11:58 and 12:10')
    expect(w.surchargedNode?.note).toBe('longest J3, 2.5 h')
  })
  it('lists moments in time order', () => {
    const e = runStory(s)
    expect(e.map((x) => x.when)).toEqual(['Day 1, 11:58', 'Day 1, 12:10', 'Day 1, 12:28', 'Day 1, 12:30'])
    expect(e[0].text).toBe('First flooding peak, at J2')
    expect(e.at(-1)!.text).toBe('Outfall OF1 peaks at 120 cfs')
  })
})
