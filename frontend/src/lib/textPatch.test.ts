import { describe, expect, it } from 'vitest'
import { applyPatch, cleanPatch, makePatch } from './textPatch'

const base = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')

describe('Line patches for share links', () => {
  it('round-trips scattered edits with small hunks', () => {
    const b = base.split('\n')
    b[3] = 'changed 3'
    b.splice(100, 2)
    b.splice(150, 0, 'new a', 'new b')
    b.push('tail')
    const edited = b.join('\n')
    const p = makePatch(base, edited)
    expect(p.length).toBe(4)
    expect(JSON.stringify(p).length).toBeLessThan(200)
    expect(applyPatch(base, p)).toBe(edited)
  })
  it('is empty for no change, and refuses a base it does not fit', () => {
    expect(makePatch(base, base)).toEqual([])
    expect(applyPatch('a\nb', [[5, 1, 'x']])).toBeNull()
  })
  it('falls back to one hunk past the edit limit and still applies', () => {
    const edited = base.replace(/line (\d+)/g, (_, n) => `L${n}`)
    const p = makePatch(base, edited, 3)
    expect(p.length).toBe(1)
    expect(applyPatch(base, p)).toBe(edited)
  })
  it('handles a whole new text, and CR line ends as text', () => {
    expect(applyPatch('a', makePatch('a', 'x\ny'))).toBe('x\ny')
    expect(applyPatch('a\r\nb', makePatch('a\r\nb', 'a\r\nc'))).toBe('a\r\nc')
  })
  it('checks hunks read from a link', () => {
    expect(cleanPatch([[1, 0, 'x']])).toEqual([[1, 0, 'x']])
    expect(cleanPatch([[1, -1]])).toBeNull()
    expect(cleanPatch([[1, 0, 5]])).toBeNull()
    expect(cleanPatch('x')).toBeNull()
  })
})
