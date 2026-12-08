import { describe, expect, it } from 'vitest'
import { addRunResult, getProject, loadForTest } from './store'

const INP = '[TITLE]\nm\n'

describe('runs made in the browser', () => {
  it('keep one run per scenario and storm, named for both, apart from imported files', async () => {
    loadForTest('model.inp', INP, [{ rptText: 'x', name: 'imported' }])
    getProject()!.results[0]!.imported = true
    const p = getProject()!
    p.scenario = { id: 'base', name: 'With LID' }
    p.storm = { id: 'st-100', name: '100-yr 24-hr' }
    await addRunResult('rpt 1', null, '')
    await addRunResult('rpt 2', null, '')
    p.storm = { id: 'model', name: 'Model rainfall' }
    await addRunResult('rpt 3', null, '')
    const runs = getProject()!.results.filter((r) => !r.imported)
    expect(runs.map((r) => [r.scenarioId, r.stormId, r.rptText])).toEqual([
      ['base', 'model', 'rpt 3'],
      ['base', 'st-100', 'rpt 2'],
    ])
    expect(runs[1]!.scenarioName).toBe('With LID')
    expect(runs[1]!.stormName).toBe('100-yr 24-hr')
    expect(getProject()!.results.filter((r) => r.imported)).toHaveLength(1)
  })
})
