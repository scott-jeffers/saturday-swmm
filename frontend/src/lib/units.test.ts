import { describe, expect, it } from 'vitest'
import { converter } from './units'

describe('display units', () => {
  it('converts US report units to SI', () => {
    expect(converter('Feet', 'si').unit).toBe('m')
    expect(converter('CFS', 'si').f(1)).toBeCloseTo(0.0283168)
    expect(converter('10^6 gal', 'si').f(1)).toBeCloseTo(3.78541)
  })
  it('converts SI to US and leaves unknown or model units alone', () => {
    expect(converter('CMS', 'us').f(0.0283168)).toBeCloseTo(1)
    expect(converter('Percent', 'si').unit).toBe('Percent')
    expect(converter('Feet', 'model').f(3)).toBe(3)
  })
})

import { formatVolume } from './units'
describe('formatVolume', () => {
  it('reads like people speak', () => {
    expect(formatVolume(0.008, '10^6 gal')).toBe('≈1,070 ft³')
    expect(formatVolume(0.0084, '10^6 gal')).toBe('1,120 ft³')
    expect(formatVolume(0, '10^6 gal', { nonZero: true })).toBe('< 70 ft³')
    expect(formatVolume(1.23, '10^6 gal')).toBe('164,000 ft³')
    expect(formatVolume(7.86, '10^6 gal')).toBe('1.05 million ft³')
    expect(formatVolume(0.0004, '10^6 ltr')).toBe('400 L')
    expect(formatVolume(0, '10^6 gal')).toBe('0 ft³')
    expect(formatVolume(3, 'acre-ft')).toBe('3 acre-ft')
  })
})

import { showUnit, sig3 } from './units'
describe('unit text', () => {
  it('uses the short lower-case forms', () => {
    expect(showUnit('CFS')).toBe('cfs')
    expect(showUnit('Feet')).toBe('ft')
    expect(showUnit('ft/sec')).toBe('ft/s')
    expect(showUnit('in/hr')).toBe('in/hr')
    expect(showUnit('widgets')).toBe('widgets')
  })
  it('rounds to three significant figures', () => {
    expect(sig3(157.88)).toBe('158')
    expect(sig3(2.989)).toBe('2.99')
    expect(sig3(164427)).toBe('164,000')
  })
})
