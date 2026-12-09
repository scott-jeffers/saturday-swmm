import { describe, expect, it } from 'vitest'
import { mixRgba8 } from './Mesh2DCustomLayer'

describe('mixRgba8', () => {
  it('fades a dry cell into water without darkening the colour', () => {
    const prev = new Uint8Array([0, 0, 0, 0])
    const cur = new Uint8Array([40, 120, 220, 200])
    mixRgba8(prev, cur, 0.5)
    expect(Array.from(prev)).toEqual([40, 120, 220, 100])
  })

  it('blends two wet colours and keeps the ends exact', () => {
    const a = new Uint8Array([0, 100, 200, 255])
    const b = new Uint8Array([200, 100, 0, 255])
    const half = a.slice()
    mixRgba8(half, b, 0.5)
    expect(Array.from(half)).toEqual([100, 100, 100, 255])
    const end = a.slice()
    mixRgba8(end, b, 1)
    expect(Array.from(end)).toEqual(Array.from(b))
  })

  it('leaves a cell that stays dry fully transparent', () => {
    const prev = new Uint8Array([9, 9, 9, 0])
    mixRgba8(prev, new Uint8Array([0, 0, 0, 0]), 0.3)
    expect(Array.from(prev)).toEqual([0, 0, 0, 0])
  })
})
