import { describe, expect, it } from 'vitest'
import { elementVerdict, type VerdictInput } from './verdict'

const base = (elKind: string, s: Record<string, number[]>, extra: Partial<VerdictInput> = {}): VerdictInput => ({
  elKind,
  times: [0, 3600, 7200, 10800],
  series: (v) => s[v] ?? [0, 0, 0, 0],
  unit: (v) => ({ pressure: 'psi', demand: 'cfs', flow: 'cfs', velocity: 'ft/s', head: 'ft' })[v] ?? '',
  limits: { low: 35, high: 100, fast: 5 },
  len: 'ft',
  ...extra,
})

describe('elementVerdict', () => {
  it('junction: low pressure says when', () => {
    const v = elementVerdict(base('junction', { pressure: [50, 40, 30, 45], demand: [0.1, 0.2, 0.3, 0.1] }))!
    expect(v.tone).toBe('warn')
    expect(v.text).toBe('Drops to 30 psi at Day 1, 2:00, under 35')
    expect(v.stats[0]).toMatchObject({ label: 'Lowest pressure', note: 'Day 1, 2:00' })
  })
  it('junction: fine', () => {
    expect(elementVerdict(base('junction', { pressure: [50, 60, 55, 52] }))!.tone).toBe('ok')
  })
  it('junction: negative is bad', () => {
    expect(elementVerdict(base('junction', { pressure: [5, -2, 5, 5] }))!.tone).toBe('bad')
  })
  it('tank: drains', () => {
    const v = elementVerdict(base('tank', { head: [120, 115, 110, 105] }, { elevation: 100 }))!
    expect(v.text).toBe('Ends 15 ft lower than it starts')
  })
  it('pump: hours running', () => {
    expect(elementVerdict(base('pump', { flow: [1, 1, 0, 0] }))!.text).toBe('Runs 2 of 4 h')
  })
  it('pipe: fast water', () => {
    const v = elementVerdict(base('pipe', { flow: [1, -3, 2, 1], velocity: [1, 6, 2, 1], status: [3, 3, 3, 3] }))!
    expect(v.tone).toBe('warn')
    expect(v.stats[0].value).toBe('3')
  })
  it('pipe: closed', () => {
    expect(elementVerdict(base('pipe', { status: [2, 2, 2, 2] }))!.text).toBe('Closed the whole run')
  })
})
