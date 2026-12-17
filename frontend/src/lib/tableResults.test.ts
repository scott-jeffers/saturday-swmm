import { describe, expect, it } from 'vitest'
import type { Feature } from 'geojson'
import type { RptTable } from '../api/client'
import { extraColumns } from './tableResults'

const node = (id: string, kind: string, elevation: number, max_depth: number): Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [0, 0] },
  properties: { id, object_type: 'node', node_kind: kind, elevation, max_depth },
})
const link = (id: string, from: string, to: string, length: number): Feature => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
  properties: { id, object_type: 'link', link_kind: 'conduit', from_node: from, to_node: to, length, diameter: 1, in_offset: 0, out_offset: 0 },
})
const features = [node('J1', 'junction', 100, 6), node('J2', 'junction', 99, 5), node('O1', 'outfall', 98, 0), link('C1', 'J1', 'J2', 200), link('C2', 'J2', 'O1', 100)]

const tables: RptTable[] = [
  {
    title: 'Node Depth Summary',
    object: 'node',
    columns: ['Node', 'Type', 'Average Depth', 'Maximum Depth', 'Maximum HGL', 'Days', 'Time of Max', 'Reported Max Depth'],
    units: ['', '', 'Feet', 'Feet', 'Feet', '', '', 'Feet'],
    rows: [
      ['J1', 'JUNCTION', 0.1, 0.5, 100.5, 0, '12:30', 0.5],
      ['J2', 'JUNCTION', 0.2, 1.5, 100.5, 1, '02:15', 1.5],
      ['O1', 'OUTFALL', 0.2, 0.4, 98.4, 0, '12:31', 0.4],
    ],
  },
  { title: 'Node Flooding Summary', object: 'node', columns: ['Node', 'Hours Flooded', 'Max Rate'], units: ['', '', 'CFS'], rows: [['J2', 0.25, 1.2]] },
  {
    title: 'Link Flow Summary',
    object: 'link',
    columns: ['Link', 'Type', 'Maximum Flow', 'Days', 'Time of Max', 'Maximum Velocity', 'Max/Full Flow', 'Max/Full Depth'],
    units: ['', '', 'CFS', '', '', 'ft/sec', '', ''],
    rows: [['C1', 'CONDUIT', 3.2, 0, '12:30', 4.1, 0.8, 0.7]],
  },
]

describe('extraColumns', () => {
  it('adds rim elevation and the node report columns, only for this tab’s elements', () => {
    const x = extraColumns('junctions', features, tables, true)
    expect(x.values.get('J1')).toMatchObject({ rim_elev: '106', res_maximum_depth: '0.5', res_maximum_hgl: '100.5' })
    expect(x.values.has('O1')).toBe(false)
    const maxDepth = x.cols.find((c) => c.key === 'res_maximum_depth')!
    expect(maxDepth).toMatchObject({ label: 'Max depth', readOnly: true, num: true, unitText: 'ft', source: 'result', optional: false })
    // Less used columns start hidden.
    expect(x.cols.find((c) => c.key === 'res_average_depth')?.optional).toBe(true)
    // "Type" and "Days" aren't columns of their own.
    expect(x.cols.some((c) => c.label === 'Type' || c.label === 'Days')).toBe(false)
  })
  it('joins the day to the time of the maximum', () => {
    const x = extraColumns('junctions', features, tables, true)
    expect(x.values.get('J1')?.res_time_of_max).toBe('12:30')
    expect(x.values.get('J2')?.res_time_of_max).toBe('1 d 02:15')
    expect(x.cols.find((c) => c.key === 'res_time_of_max')?.num).toBe(false)
  })
  it('reads elements missing from the flooding table as not flooded', () => {
    const x = extraColumns('junctions', features, tables, true)
    expect(x.values.get('J1')?.res_hours_flooded).toBe('0')
    expect(x.values.get('J2')?.res_hours_flooded).toBe('0.25')
    expect(x.cols.find((c) => c.key === 'res_max_rate')?.unitText).toBe('cfs')
  })
  it('adds conduit slope and the link flow results', () => {
    const x = extraColumns('conduits', features, tables, true)
    expect(x.values.get('C1')).toMatchObject({ calc_slope: '0.5', res_maximum_flow: '3.2', res_maximum_velocity: '4.1' })
    expect(x.cols.find((c) => c.key === 'res_maximum_velocity')?.unitText).toBe('ft/s')
    expect(new Set(x.cols.map((c) => c.key)).size).toBe(x.cols.length)
  })
  it('has no results columns without a run', () => {
    const x = extraColumns('conduits', features, undefined, true)
    expect(x.cols.every((c) => c.source === 'derived')).toBe(true)
  })
})

describe('extraColumns volumes', () => {
  it('shows report volumes in Mgal or 1000 ft³ as ft³', () => {
    const t: RptTable[] = [
      { title: 'Node Flooding Summary', object: 'node', columns: ['Node', 'Hours Flooded', 'Total Flood Volume'], units: ['', '', '10^6 gal'], rows: [['J2', 0.25, 0.094]] },
    ]
    const { cols, values } = extraColumns('junctions', features, t, true)
    const col = cols.find((c) => c.label.toLowerCase().includes('flood volume'))!
    expect(col.unitText).toBe('ft³')
    expect(values.get('J2')?.[col.key]).toBe('12566')
  })
})
