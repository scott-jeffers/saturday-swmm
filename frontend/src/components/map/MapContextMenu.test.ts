import { describe, expect, it } from 'vitest'
import { placeMenu, tidyMenu, type MenuItem } from './MapContextMenu'

describe('placeMenu', () => {
  it('opens at the pointer when it fits', () => {
    expect(placeMenu(100, 100, 200, 300, 1000, 800)).toEqual({ x: 100, y: 100 })
  })
  it('flips left and up near the right and bottom edges', () => {
    expect(placeMenu(900, 700, 200, 300, 1000, 800)).toEqual({ x: 700, y: 400 })
  })
  it('stays on screen when taller than the space above too', () => {
    expect(placeMenu(50, 200, 200, 700, 1000, 800).y).toBe(94)
  })
})

describe('tidyMenu', () => {
  const a: MenuItem = { label: 'A', onSelect: () => undefined }
  it('drops leading, doubled and trailing separators and empty groups', () => {
    const out = tidyMenu([{ kind: 'separator' }, a, { kind: 'separator' }, { kind: 'separator' }, { kind: 'sub', label: 'Empty', items: [{ kind: 'separator' }] }, a, { kind: 'separator' }])
    expect(out.map((i) => i.kind ?? 'item')).toEqual(['item', 'separator', 'item'])
  })
})
