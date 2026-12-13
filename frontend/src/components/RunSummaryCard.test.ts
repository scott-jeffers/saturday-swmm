import { describe, expect, it } from 'vitest'
import { spilledTo2d } from './RunSummaryCard'

describe('spilledTo2d', () => {
  it('reads the 2D coupling outflow from the routing continuity', () => {
    const s = {
      available: true,
      continuity: [{ title: 'Flow Routing Continuity', columns: ['', ''], units: ['acre-feet', '10^6 gal'], rows: [['External Outflow', 61.4, 20.009], ['2D Coupling Outflow', 155.77, 50.76]] }],
    }
    expect(spilledTo2d(s as never)).toEqual({ v: 50.76, units: '10^6 gal' })
  })
  it('is nothing on a 1D model', () => {
    expect(spilledTo2d({ available: true, continuity: [{ title: 'Flow Routing Continuity', columns: [], units: ['acre-feet', '10^6 gal'], rows: [['External Outflow', 1, 2]] }] } as never)).toBeNull()
  })
})
