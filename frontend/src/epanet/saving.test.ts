// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { baseName, PROJECT_FORMAT, readProject, whenText } from './saving'

describe('Saving', () => {
  it('reads a project file and refuses others', () => {
    const p = { format: PROJECT_FORMAT, version: 1, name: 'Exton.inp', inp: '[JUNCTIONS]\n', crs: null, scenarios: null, extras: null, kv: { graphs: [] }, savedAt: '' }
    expect(readProject(JSON.stringify(p))).toMatchObject({ name: 'Exton.inp' })
    expect(readProject('{"format":"other"}')).toHaveProperty('error')
    expect(readProject('not json')).toHaveProperty('error')
    expect(readProject(JSON.stringify({ ...p, version: 2 }))).toEqual({ error: 'This project is from a newer Saturday-SWMM.' })
    expect(readProject(JSON.stringify({ ...p, inp: undefined }))).toHaveProperty('error')
  })
  it('names files and times', () => {
    expect(baseName('Exton.inp')).toBe('Exton')
    expect(baseName('Exton.epanet.json')).toBe('Exton')
    const now = new Date(2026, 11, 17, 15, 0).getTime()
    expect(whenText(now - 20e3, now)).toBe('just now')
    expect(whenText(now - 5 * 60e3, now)).toBe('5 min ago')
    expect(whenText(now - 3 * 3600e3, now)).toMatch(/^today /)
    expect(whenText(now - 24 * 3600e3, now)).toMatch(/^yesterday /)
  })
})
