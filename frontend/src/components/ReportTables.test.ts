import { describe, expect, it } from 'vitest'
import { volumesInFt3 } from './ReportTables'

describe('volumesInFt3', () => {
  it('shows Mgal and thousands of ft³ in ft³ and drops an all-zero Days column', () => {
    const t = volumesInFt3({
      title: 'Node Flooding Summary',
      object: 'node',
      columns: ['Node', 'Hours Flooded', 'Days', 'Total Flood Volume', 'Stored'],
      units: ['', 'hours', '', '10^6 gal', '1000 ft3'],
      rows: [['J1', 0.5, 0, 0.01, 2.5]],
    })
    expect(t.columns).toEqual(['Node', 'Hours Flooded', 'Total Flood Volume', 'Stored'])
    expect(t.units).toEqual(['', 'hours', 'ft³', 'ft³'])
    expect(t.rows[0]).toEqual(['J1', 0.5, 1337, 2500])
  })
})
