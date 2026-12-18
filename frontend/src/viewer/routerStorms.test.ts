import { describe, expect, it } from 'vitest'
import { localStorms } from './router'

const lib = {
  version: 1,
  storms: [
    { id: '100yr', name: '100-year, 24-hour', kind: 'design', file: '100yr.dat', total: 8.46, return_period: 100, duration_hr: 24 },
    { id: '2019', name: 'July 8, 2019', kind: 'record', file: '2019.dat', total: 3.44 },
    { id: 'Bad ID', name: 'skipped' },
  ],
}
const files = { 'storms/storms.json': new TextEncoder().encode(JSON.stringify(lib)) }

describe('the storm library without starting the editor', () => {
  it('lists the model rainfall, then each storm in storms.json', () => {
    const r = localStorms({ projectFiles: files })!
    expect(r.storms.map((s) => s.id)).toEqual(['model', '100yr', '2019'])
    expect(r.storms[1]).toMatchObject({ name: '100-year, 24-hour', total: 8.46, return_period: 100 })
    expect(r.active).toBe('model')
  })
  it('marks the active storm when the library has it', () => {
    expect(localStorms({ projectFiles: files, storm: { id: '2019' } })!.active).toBe('2019')
    expect(localStorms({ projectFiles: files, storm: { id: 'gone' } })!.active).toBe('model')
  })
  it('offers only the finished runs in a locked project', () => {
    const r = localStorms({ projectFiles: files, locked: { title: 'x' } })!
    expect(r.storms.map((s) => s.id)).toEqual(['100yr', '2019'])
    expect(r.active).toBe('100yr')
  })
  it('leaves a project with no library to the editor', () => {
    expect(localStorms({ projectFiles: {} })).toBeNull()
    expect(localStorms({ projectFiles: { 'storms/storms.json': new TextEncoder().encode('not json') } })).toBeNull()
  })
})
