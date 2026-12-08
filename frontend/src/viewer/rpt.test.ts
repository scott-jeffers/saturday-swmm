import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseReport } from './rpt'

// The same report backend/tests/test_rpt_summary.py reads: water quality and groundwater.
const WQ = readFileSync(join(__dirname, '../../../backend/tests/fixtures/wq_gw_report.txt'), 'utf8')

it('reads pollutant columns, groundwater and flow classification like the backend', () => {
  const t = Object.fromEntries(parseReport(WQ).tables.map((x) => [x.title, x]))
  expect(t['Outfall Loading Summary'].columns.slice(-2)).toEqual(['TSS', 'Lead'])
  expect(t['Outfall Loading Summary'].units.slice(-3)).toEqual(['10^6 gal', 'lbs', 'lbs'])
  expect(t['Subcatchment Washoff Summary'].columns).toEqual(['Subcatchment', 'TSS', 'Lead'])
  expect(t['Groundwater Summary'].units[5]).toBe('CFS')
  expect(t['Subcatchment Runoff Summary'].units.slice(8, 10)).toEqual(['10^6 gal', 'CFS'])
})

it('reads every continuity block and the routing notes', () => {
  const d = parseReport(WQ)
  expect(d.continuity.map((c) => c.title)).toEqual([
    'Runoff Quantity Continuity', 'Runoff Quality Continuity', 'Groundwater Continuity', 'Flow Routing Continuity', 'Quality Routing Continuity',
  ])
  expect(d.continuity[0].rows.at(-1)).toEqual(['Continuity Error (%)', -0.032])
  expect(d.diagnostics.map((n) => n.title)).toContain('Routing Time Step Summary')
})
