import { describe, expect, it } from 'vitest'
import { planPaste, type PasteColumn } from './tablePaste'

const COLS: PasteColumn[] = [
  { key: 'id', label: 'ID', editable: false },
  { key: 'outlet', label: 'Outlet', editable: true },
  { key: 'area', label: 'Area', editable: true },
  { key: 'pct_imperv', label: '% impervious', editable: true },
  { key: 'width', label: 'Width', editable: true },
]
const ALL = new Set(['P1', 'P2', 'P3'])

describe('planPaste', () => {
  it('matches rows by ID with a header row (labels, units ignored, any order)', () => {
    const p = planPaste('Name\tWidth (ft)\t% Impervious\nP3\t10\t50\nP1\t20\t60\nP9\t1\t1\n', COLS, ['P1', 'P2', 'P3'], ALL)!
    expect(p.mode).toBe('by-id')
    expect(p.edits).toEqual([
      { id: 'P3', key: 'width', value: '10' },
      { id: 'P3', key: 'pct_imperv', value: '50' },
      { id: 'P1', key: 'width', value: '20' },
      { id: 'P1', key: 'pct_imperv', value: '60' },
    ])
    expect(p.unknownIds).toEqual(['P9'])
  })
  it('fills rows in order with a header but no IDs', () => {
    const p = planPaste('area\twidth\n1\t2\n3\t4', COLS, ['P2', 'P3'], ALL)!
    expect(p.mode).toBe('by-position')
    expect(p.rowIds).toEqual(['P2', 'P3'])
    expect(p.columns).toEqual(['area', 'width'])
  })
  it('without a header, starts at the chosen column and moves right', () => {
    const p = planPaste('0.5\t40\n0.6\t41\n0.7\t42', COLS, ['P1', 'P2'], ALL, 'area')!
    expect(p.edits).toEqual([
      { id: 'P1', key: 'area', value: '0.5' },
      { id: 'P1', key: 'pct_imperv', value: '40' },
      { id: 'P2', key: 'area', value: '0.6' },
      { id: 'P2', key: 'pct_imperv', value: '41' },
    ])
    expect(p.extraRows).toBe(1)
  })
  it('reports header columns it cannot edit', () => {
    const p = planPaste('ID\tX\tArea\nP1\t5\t1', COLS, [], ALL)!
    expect(p.ignored).toEqual(['X'])
    expect(p.edits).toEqual([{ id: 'P1', key: 'area', value: '1' }])
  })
  it('takes a single value as a one-cell paste', () => {
    expect(planPaste('MH1', COLS, ['P1'], ALL, 'outlet')!.edits).toEqual([{ id: 'P1', key: 'outlet', value: 'MH1' }])
    expect(planPaste('   ', COLS, ['P1'], ALL)).toBeNull()
  })
})
