// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { curveTypes, sectionNames, suggestionsFor } from './referenceNames'

const rows = (...r: string[][]) => ({ name: 'X', kind: 'table' as const, rows: r.map((values) => ({ values, comment: '' })) })

describe('inspector reference suggestions', () => {
  const sections = {
    JUNCTIONS: rows(['J1', '100'], ['J2', '99']),
    OUTFALLS: rows(['Out1', '90']),
    STORAGE: rows(),
    DIVIDERS: null, // section absent from the model
    SUBCATCHMENTS: rows(['S1', 'RG1', 'J1']),
    CURVES: rows(['P1', 'Pump2', '0', '1'], ['P1', '5', '2'], ['Pond', 'Storage', '0', '100'], ['Weir1', 'Rating', '0', '0'], ['Tide', 'Tidal', '0', '1']),
    TIMESERIES: rows(['TS1', '0:00', '1'], ['TS1', '1:00', '2']),
  }

  it('lists every node with its kind, and skips a missing section', () => {
    expect(suggestionsFor('node', sections)).toEqual([
      { value: 'J1', detail: 'junction' },
      { value: 'J2', detail: 'junction' },
      { value: 'Out1', detail: 'outfall' },
    ])
    expect(suggestionsFor('node-or-subcatchment', sections)?.map((x) => x.value)).toEqual(['J1', 'J2', 'Out1', 'S1'])
  })

  it('offers only curves of the right type', () => {
    expect(suggestionsFor('pump-curve', sections)?.map((x) => x.value)).toEqual(['P1'])
    expect(suggestionsFor('storage-curve', sections)?.map((x) => x.value)).toEqual(['Pond'])
    expect(suggestionsFor('rating-curve', sections)?.map((x) => x.value)).toEqual(['Weir1'])
    expect(suggestionsFor('outfall-stage', sections)?.map((x) => x.value)).toEqual(['Tide', 'TS1'])
  })

  it('waits for sections that have not loaded, and has fixed lists', () => {
    expect(suggestionsFor('raingage', sections)).toBeNull()
    expect(suggestionsFor('subarea-route', {})?.map((x) => x.value)).toEqual(['OUTLET', 'IMPERVIOUS', 'PERVIOUS'])
  })

  it('reads names and curve types', () => {
    expect(sectionNames(sections.TIMESERIES.rows)).toEqual(['TS1'])
    expect(curveTypes(sections.CURVES.rows).get('P1')).toBe('Pump2')
  })
})
