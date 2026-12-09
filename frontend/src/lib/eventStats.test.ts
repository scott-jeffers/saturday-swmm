import { describe, expect, it } from 'vitest'
import { durationCurve, findEvents, linearFit, rankEvents, totalUnit } from './eventStats'

const H = 3600

describe('event statistics', () => {
  // Hourly: wet at 1-2 h, dry 3 h, wet at 6 h (gap 3 h), wet at 8 h (gap 1 h).
  const t = Array.from({ length: 10 }, (_, i) => i * H)
  const v = [0, 2, 4, 0, 0, 0, 1, 0, 3, 0]

  it('splits a series into events by the inter-event time', () => {
    const ev = findEvents(t, v, { threshold: 0, minGapHours: 2, stepSec: H })
    expect(ev.map((e) => [e.start / H, e.duration, e.peak])).toEqual([
      [1, 2, 4],
      [6, 3, 3],
    ])
    expect(ev[0].total).toBe(6 * H)
    expect(ev[0].mean).toBe(3)
    expect(ev[0].interevent).toBeNull()
    expect(ev[1].interevent).toBe(3)
    // A shorter inter-event time keeps the last two apart.
    expect(findEvents(t, v, { threshold: 0, minGapHours: 1, stepSec: H })).toHaveLength(3)
    // A threshold drops the small ones.
    expect(findEvents(t, v, { threshold: 1.5, minGapHours: 1, stepSec: H }).map((e) => e.peak)).toEqual([4, 3])
  })

  it('ranks events with Weibull frequencies and return periods for long records', () => {
    const ev = findEvents(t, v, { threshold: 0, minGapHours: 1, stepSec: H })
    const r = rankEvents(ev, 'peak', 2)
    expect(r.map((e) => e.value)).toEqual([4, 3, 1])
    expect(r[0].exceedancePct).toBe(25)
    expect(r[0].returnPeriodYears).toBe(3)
    expect(rankEvents(ev, 'peak', 0.1)[0].returnPeriodYears).toBeNull()
    expect(rankEvents(ev, 'interevent', 2)).toHaveLength(2)
  })

  it('makes a duration curve and a fit', () => {
    const c = durationCurve([1, 3, 2, 4])
    expect(c[0]).toEqual({ pct: 25, value: 4 })
    expect(c[c.length - 1]).toEqual({ pct: 100, value: 1 })
    const f = linearFit([0, 1, 2, 3], [1, 3, 5, 7])!
    expect(f.slope).toBeCloseTo(2)
    expect(f.intercept).toBeCloseTo(1)
    expect(f.r2).toBeCloseTo(1)
  })

  it('names totals by unit', () => {
    expect(totalUnit('in/hr')).toEqual({ unit: 'in', factor: 1 / 3600 })
    expect(totalUnit('CFS').unit).toBe('ft³')
    expect(totalUnit('MGD').unit).toBe('Mgal')
  })
})
