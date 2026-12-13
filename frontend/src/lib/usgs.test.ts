import { describe, expect, it } from 'vitest'
import { ivToText, parseSites } from './usgs'

const rdb = `# comment
agency_cd\tsite_no\tstation_nm\tsite_tp_cd\tdec_lat_va\tdec_long_va
5s\t15s\t50s\t7s\t16s\t16s
USGS\t01480887\tValley Creek near Downingtown\tST\t39.998719\t-75.664106
USGS\t01480878\tUnn Trib at Exton\tST\t40.0264954\t-75.6360443
`

const iv = {
  value: {
    timeSeries: [
      {
        variable: { variableCode: [{ value: '00060' }], noDataValue: -999999 },
        values: [{ value: [
          { value: '106', dateTime: '2026-12-11T18:45:00.000-05:00' },
          { value: '-999999', dateTime: '2026-12-11T19:00:00.000-05:00' },
          { value: '100', dateTime: '2026-12-11T18:30:00.000-05:00' },
        ] }],
      },
      { variable: { variableCode: [{ value: '00065' }], noDataValue: -999999 }, values: [{ value: [{ value: '3.32', dateTime: '2026-12-11T18:30:00.000-05:00' }] }] },
    ],
  },
}

describe('USGS gauges', () => {
  it('lists the nearest gauge first', () => {
    const s = parseSites(rdb, 40.02, -75.63)
    expect(s.map((x) => x.id)).toEqual(['01480878', '01480887'])
    expect(s[0].km).toBeLessThan(1)
  })
  it('keeps the gauge clock, drops no-data and converts units', () => {
    expect(ivToText(iv, '00060', 'CFS')).toEqual({ text: '2026-12-11 18:30, 100\n2026-12-11 18:45, 106', count: 2, unit: 'CFS' })
    expect(ivToText(iv, '00060', 'CMS').text.split('\n')[0]).toBe('2026-12-11 18:30, 2.83168')
    expect(ivToText(iv, '00065', 'LPS')).toMatchObject({ text: '2026-12-11 18:30, 1.01194', unit: 'm' })
  })
})
