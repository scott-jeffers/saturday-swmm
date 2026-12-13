import { describe, expect, it } from 'vitest'
import { withoutEnd } from './run'

describe('withoutEnd', () => {
  it('drops the [END] line that EPA SWMM 5.2 rejects', () => {
    expect(withoutEnd('[TITLE]\nx\n\n[Polygons]\nS1 1 2\n\n[END]\n')).toBe('[TITLE]\nx\n\n[Polygons]\nS1 1 2\n\n')
    expect(withoutEnd('[JUNCTIONS]\r\nJ1 0 0\r\n  [end]  \r\n')).toBe('[JUNCTIONS]\r\nJ1 0 0\r\n')
  })
  it('leaves other text alone', () => {
    expect(withoutEnd('[TITLE]\nEND of the line\n[ENDPOINTS]\n')).toBe('[TITLE]\nEND of the line\n[ENDPOINTS]\n')
  })
})
