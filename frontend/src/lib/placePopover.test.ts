import { describe, expect, it } from 'vitest'
import { placePopover } from './placePopover'

const btn = (left: number, top: number, w = 120, h = 28) => ({ left, top, right: left + w, bottom: top + h })

describe('placePopover', () => {
  it('opens below the button when there is room', () => {
    expect(placePopover(btn(20, 100), 224, 180, 1280, 800)).toEqual({ x: 20, y: 132, side: 'below' })
  })
  it('flips above when the button is near the bottom of the screen', () => {
    const p = placePopover(btn(20, 700), 224, 180, 1280, 800)
    expect(p.side).toBe('above')
    expect(p.y + 180).toBeLessThanOrEqual(700)
  })
  it('goes beside the button when neither above nor below fits', () => {
    const p = placePopover(btn(20, 150), 224, 300, 1280, 420)
    expect(p.side).toBe('right')
    expect(p.x).toBe(144)
    expect(p.y + 300).toBeLessThanOrEqual(412)
  })
  it('stays inside the right edge when aligned to the end', () => {
    const p = placePopover(btn(1200, 100, 60), 224, 180, 1280, 800, { align: 'end' })
    expect(p.x).toBe(1260 - 224)
  })
  it('scrolls inside when the screen is too short for the whole menu', () => {
    const p = placePopover(btn(20, 50), 224, 600, 400, 300)
    expect(p.maxHeight).toBeDefined()
    expect(p.y + (p.maxHeight ?? 0)).toBeLessThanOrEqual(292)
  })
})
