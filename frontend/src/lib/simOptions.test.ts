import { describe, expect, it } from 'vitest'
import { applyReport, fromLocalInput, reportState, seconds, toLocalInput } from './simOptions'

describe('simulation options helpers', () => {
  it('reads time steps as seconds', () => {
    expect(seconds('0:00:05')).toBe(5)
    expect(seconds('01:00:00')).toBe(3600)
    expect(seconds('30')).toBe(30)
    expect(seconds('1:2:3:4')).toBeNaN()
    expect(seconds('abc')).toBeNaN()
  })

  it('round-trips SWMM dates through datetime-local', () => {
    const v = toLocalInput('06/01/2024', '06:30:00')
    expect(v).toBe('2024-06-01T06:30')
    expect(fromLocalInput(v)).toEqual({ date: '06/01/2024', time: '06:30:00' })
  })

  it('edits [REPORT] without losing other rows', () => {
    const rows = [
      { values: ['SUBCATCHMENTS', 'ALL'] },
      { values: ['NODES', 'J1', 'J2'] },
      { values: ['NODES', 'J3'] },
      { values: ['LID', 'GR1', 'S1', 'gr.txt'] },
    ]
    expect(reportState(rows)).toMatchObject({ SUBCATCHMENTS: 'ALL', NODES: '3' })
    const out = applyReport(rows, { NODES: 'ALL', INPUT: 'YES', SUBCATCHMENTS: '' })
    expect(out).toEqual([{ values: ['LID', 'GR1', 'S1', 'gr.txt'] }, { values: ['NODES', 'ALL'] }, { values: ['INPUT', 'YES'] }])
  })
})
