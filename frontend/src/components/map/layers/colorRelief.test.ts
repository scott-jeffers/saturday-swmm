import { describe, expect, it } from 'vitest'
import { colourByHeight, heightRange, isReliefFit, isReliefRamp, rampCssGradient, rampTable, RELIEF_RAMPS, terrariumHeights } from './colorRelief'
import { formatHeight } from '../ReliefScale'

/** One Terrarium pixel for a height in metres. */
function px(h: number): number[] {
  const v = h + 32768
  return [Math.floor(v / 256), Math.floor(v) % 256, Math.round((v % 1) * 256), 255]
}

describe('colour relief', () => {
  it('reads Terrarium heights', () => {
    const h = terrariumHeights(new Uint8ClampedArray([...px(0), ...px(612.5), ...px(-10)]))
    expect(Array.from(h)).toEqual([0, 612.5, -10])
  })

  it('runs a ramp from its first colour to its last', () => {
    const t = rampTable(['#000000', '#ff8000'])
    expect(Array.from(t.slice(0, 3))).toEqual([0, 0, 0])
    expect(Array.from(t.slice(255 * 3))).toEqual([255, 128, 0])
  })

  it('colours by height, clamped at the ends of the range', () => {
    const data = new Uint8ClampedArray([...px(500), ...px(800), ...px(1200)])
    colourByHeight(data, rampTable(['#000000', '#ffffff']), 600, 1000)
    expect(Array.from(data)).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255])
  })

  it('stretches over the 2nd to 98th percentile, and at least 10 m', () => {
    const v = Array.from({ length: 1000 }, (_, i) => 600 + i)
    v[0] = -32768 // no-data
    v[1] = 5000 // a spike
    expect(heightRange(v)).toEqual([621, 1581])
    expect(heightRange([3, 3, 4])).toEqual([-1, 9])
    expect(heightRange([])).toBeNull()
  })

  it('offers grey first, as the default', () => {
    expect(RELIEF_RAMPS[0]!.id).toBe('grey')
    expect(isReliefRamp('terrain')).toBe(true)
    expect(isReliefRamp('rainbow')).toBe(false)
  })
})

describe('terrain colour scale', () => {
  it('knows its fit modes', () => {
    expect(isReliefFit('model')).toBe(true)
    expect(isReliefFit('view')).toBe(true)
    expect(isReliefFit('screen')).toBe(false)
  })

  it('draws a ramp as a CSS gradient for the legend', () => {
    expect(rampCssGradient('viridis')).toBe('linear-gradient(to right, #440154, #3b528b, #21918c, #5ec962, #fde725)')
    expect(rampCssGradient('grey')).toBe('transparent')
  })

  it('labels heights in the model units', () => {
    expect(formatHeight(609.6, true)).toBe('2,000 ft')
    expect(formatHeight(612.4, false)).toBe('612 m')
  })
})
