import { describe, expect, it } from 'vitest'
import type { RunCell, RunMatrix } from '../../api/client'
import { scenarioTree, shortVs } from '../../lib/scenariosPanel'
import { compareAfterStorm } from './useSwitchStorm'

const cell = (scenario: string, storm: string, has_results = true): RunCell => ({ id: `${scenario}~${storm}`, scenario, storm, has_results, stale: false, finished: null, summary: null })
const matrix = {
  active: { scenario: 'base', storm: 'model' },
  scenarios: [],
  storms: [],
  cells: [cell('base', 'model'), cell('base', '100yr'), cell('green', 'model'), cell('green', '100yr'), cell('blue', 'model'), cell('blue', '100yr', false)],
} as unknown as RunMatrix

describe('compareAfterStorm', () => {
  it('moves the other scenario to the new storm', () => expect(compareAfterStorm(matrix, 'green~model', '100yr')).toBe('green~100yr'))
  it('stops comparing when the other scenario has not run it', () => expect(compareAfterStorm(matrix, 'blue~model', '100yr')).toBeNull())
  it('leaves a comparison across storms or with a file alone', () => {
    expect(compareAfterStorm(matrix, 'green~100yr', '100yr')).toBe('green~100yr')
    expect(compareAfterStorm(matrix, 'imported-1', '100yr')).toBe('imported-1')
  })
})

describe('scenario names and order', () => {
  it('lists copies under the scenario they came from, and orphans at the end', () => {
    const t = scenarioTree([{ id: 'b2', parent: 'b' }, { id: 'base', parent: null }, { id: 'lost', parent: 'gone' }, { id: 'b', parent: 'base' }])
    expect(t.map((x) => [x.s.id, x.depth])).toEqual([['base', 0], ['b', 1], ['b2', 2], ['lost', 0]])
  })
  it('shows only what differs', () => {
    expect(shortVs('Green · 100-yr', 'Base · 100-yr')).toBe('Green')
    expect(shortVs('Base · 10-yr', 'Base · 100-yr')).toBe('Base · 10-yr')
  })
})
