import { describe, expect, it } from 'vitest'
import { nextSpeed } from './TimeSlider'

describe('playback speed button', () => {
  it('steps up through ½×, 1×, 2×, 4× and wraps round', () => {
    expect([0.5, 1, 2, 4].map((s) => nextSpeed(s))).toEqual([1, 2, 4, 0.5])
  })
  it('steps down with Shift', () => {
    expect([0.5, 1, 2, 4].map((s) => nextSpeed(s, true))).toEqual([4, 0.5, 1, 2])
  })
  it('treats an unknown speed as the first one', () => {
    expect(nextSpeed(3)).toBe(1)
  })
})
