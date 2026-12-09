import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { envelope } from './router'
import { loadForTest } from './store'

const RPT = readFileSync(resolve(__dirname, '../../../backend/tests/fixtures/sample_report.txt'), 'utf8')

describe('worst case over runs', () => {
  it('takes each element’s largest value and names the run that gave it', () => {
    const bigger = RPT.replace(/(C1\s+CONDUIT\s+)3\.02/, '$19.50')
    loadForTest('model.inp', '[TITLE]\nm\n', [{ rptText: RPT }, { rptText: bigger }])
    const env = envelope(['r0', 'r1', 'gone'])
    expect(env.runs).toEqual(['r0', 'r1'])
    expect(env.missing).toEqual(['gone'])
    const links = env.tables.find((t) => t.title === 'Link Flow Summary')!
    const c1 = links.rows.find((r) => r.id === 'C1')!
    const flow = links.columns.indexOf('Max flow')
    expect(c1.values[flow]).toEqual({ value: 9.5, run: 'r1' })
    // Max/full flow is equal in both: the first run keeps it.
    expect(c1.values[links.columns.indexOf('Max/full flow')]).toEqual({ value: 0.2, run: 'r0' })
  })
})
