import { describe, expect, it } from 'vitest'
import { parseSavedProfiles } from './savedProfiles'

describe('parseSavedProfiles', () => {
  it('keeps routes with a start and end, filling in name and via', () => {
    expect(parseSavedProfiles('[{"start":"J1","end":"OF1"},{"name":"x"},null,{"name":"A","start":"J2","end":"J9","via":["J5",3]}]')).toEqual([
      { name: 'J1 → OF1', start: 'J1', end: 'OF1', via: [] },
      { name: 'A', start: 'J2', end: 'J9', via: ['J5'] },
    ])
  })
  it('gives an empty list for anything else', () => {
    expect(parseSavedProfiles('not json')).toEqual([])
    expect(parseSavedProfiles({ profiles: [] })).toEqual([])
  })
})
