import { describe, expect, it } from 'vitest'
import { embedParamOf, embedSnippet, withEmbed } from './embed'

describe('embed', () => {
  it('reads the flag from the hash route', () => {
    expect(embedParamOf('#/map?share=1zabc&embed=1')).toBe(true)
    expect(embedParamOf('#/map?share=1zabc')).toBe(false)
    expect(embedParamOf('#/map')).toBe(false)
  })
  it('adds and removes it', () => {
    const l = 'https://x.com/app/#/map?share=1zabc'
    expect(withEmbed(l, true)).toBe(`${l}&embed=1`)
    expect(withEmbed(`${l}&embed=1`, false)).toBe(l)
    expect(embedSnippet(l)).toContain(`src="${l}&embed=1"`)
  })
})
