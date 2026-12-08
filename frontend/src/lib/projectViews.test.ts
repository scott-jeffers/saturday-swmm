import { beforeEach, describe, expect, it } from 'vitest'

const store = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  window: Object.assign(new EventTarget(), {}),
})
const { clearViews, takeViewSettings, viewSettings, viewPref } = await import('./projectViews')
const { setPref, getPref } = await import('./prefs')

describe('saved views in the project settings file', () => {
  beforeEach(() => store.clear())

  it('writes saved graphs and profiles under their settings keys', () => {
    setPref(viewPref('graphs', 'P'), JSON.stringify([{ id: 'g1', name: 'A', series: [] }]))
    expect(viewSettings('P')).toEqual({ saved_graphs: [{ id: 'g1', name: 'A', series: [] }] })
  })

  it('takes them back from a settings file, and none saved means none', () => {
    setPref(viewPref('profiles', 'P'), JSON.stringify([{ name: 'old', start: 'a', end: 'b' }]))
    takeViewSettings('P', { saved_graphs: [{ id: 'g2', name: 'B', series: ['node:J1'] }] })
    expect(JSON.parse(getPref(viewPref('graphs', 'P')))[0].id).toBe('g2')
    expect(getPref(viewPref('profiles', 'P'))).toBe('[]')
  })

  it('forgets them when another model opens', () => {
    setPref(viewPref('graphs', 'P'), JSON.stringify([{ id: 'g1', name: 'A', series: [] }]))
    clearViews('P')
    expect(viewSettings('P')).toEqual({})
  })
})
