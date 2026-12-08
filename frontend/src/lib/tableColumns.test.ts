import { describe, expect, it } from 'vitest'
import { cellProblem, columnsFor, type TabKind } from './tableColumns'

const TABS: TabKind[] = ['junctions', 'outfalls', 'storage', 'conduits', 'pumps', 'orifices', 'weirs', 'outlets', 'subcatchments']

describe('tableColumns', () => {
  it('starts every tab with a read-only ID and has unique keys', () => {
    for (const t of TABS) {
      const cols = columnsFor(t)
      expect(cols[0]).toMatchObject({ key: 'id', readOnly: true })
      expect(new Set(cols.map((c) => c.key)).size).toBe(cols.length)
    }
  })
  it('shows every SWMM subcatchment input, including subareas and infiltration', () => {
    const keys = columnsFor('subcatchments').map((c) => c.key)
    for (const k of ['raingage', 'outlet', 'area', 'pct_imperv', 'width', 'slope', 'curb_len', 'snow_pack', 'n_imperv', 'n_perv', 's_imperv', 's_perv', 'pct_zero', 'subarea_route_to', 'pct_routed', 'infil_p1', 'infil_p5'])
      expect(keys).toContain(k)
  })
  it('shows conduit flows and the full cross-section', () => {
    const keys = columnsFor('conduits').map((c) => c.key)
    for (const k of ['init_flow', 'max_flow', 'shape', 'diameter', 'geom2', 'geom3', 'geom4', 'barrels']) expect(keys).toContain(k)
  })
  it('names infiltration parameters after the model’s method', () => {
    expect(columnsFor('subcatchments', 'HORTON').find((c) => c.key === 'infil_p1')?.label).toBe('Max. infil. rate')
    expect(columnsFor('subcatchments', 'GREEN_AMPT').find((c) => c.key === 'infil_p1')?.label).toBe('Suction head')
    expect(columnsFor('subcatchments', 'CURVE_NUMBER').find((c) => c.key === 'infil_p1')?.label).toBe('Curve number')
    expect(columnsFor('subcatchments').find((c) => c.key === 'infil_p1')?.label).toBe('Infil. param 1')
  })
  it('flags values SWMM rejects', () => {
    const col = (t: TabKind, k: string) => columnsFor(t).find((c) => c.key === k)!
    expect(cellProblem(col('subcatchments', 'pct_routed'), '120', new Set())).toMatch(/100/)
    expect(cellProblem(col('conduits', 'barrels'), '1.5', new Set())).toMatch(/whole/)
    expect(cellProblem(col('conduits', 'from_node'), 'J9', new Set(['J1']))).toMatch(/No node/)
    expect(cellProblem(col('outfalls', 'gated'), 'maybe', new Set())).toMatch(/Not one of/)
    expect(cellProblem(col('outfalls', 'gated'), 'yes', new Set())).toBeNull()
    expect(cellProblem(col('subcatchments', 'area'), '0.5', new Set())).toBeNull()
  })
})
