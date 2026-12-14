import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { ANIMATION_FPS, ANIMATION_IDLE_MS, requestAnimationRepaint, WATER_FPS } from './animationPacer'

function fakeMap(hidden = false) {
  let repaints = 0
  const container = { closest: (sel: string) => (hidden && sel === '[data-map-hidden]' ? {} : null) }
  const map = { on: () => map, triggerRepaint: () => repaints++, getContainer: () => container }
  return { map: map as unknown as MapLibreMap, repaints: () => repaints }
}

describe('animation pacer', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }))
  afterEach(() => vi.useRealTimers())

  // Each repaint renders the layers again, which ask for the next frame.
  function run(map: MapLibreMap, fpsOf: () => number[], ms: number) {
    const ask = () => fpsOf().forEach((f) => requestAnimationRepaint(map, f))
    ;(map as unknown as { triggerRepaint: () => void }).triggerRepaint = ((orig) => () => {
      orig()
      ask()
    })((map as unknown as { triggerRepaint: () => void }).triggerRepaint)
    ask()
    vi.advanceTimersByTime(ms)
  }

  it('paces water at its own, slower rate', () => {
    const f = fakeMap()
    run(f.map, () => [WATER_FPS], 1000)
    expect(f.repaints()).toBeGreaterThanOrEqual(WATER_FPS - 1)
    expect(f.repaints()).toBeLessThanOrEqual(WATER_FPS + 1)
  })

  it('lets the fastest animated layer set the pace', () => {
    const f = fakeMap()
    run(f.map, () => [WATER_FPS, ANIMATION_FPS], 1000)
    expect(f.repaints()).toBeGreaterThanOrEqual(ANIMATION_FPS - 2)
    expect(f.repaints()).toBeLessThanOrEqual(ANIMATION_FPS + 1)
  })

  it('holds still once nobody is looking', () => {
    const f = fakeMap()
    run(f.map, () => [WATER_FPS], ANIMATION_IDLE_MS + 5000)
    const n = f.repaints()
    vi.advanceTimersByTime(10_000)
    expect(f.repaints()).toBe(n)
    expect(n).toBeLessThanOrEqual((ANIMATION_IDLE_MS / 1000) * WATER_FPS + 2)
  })

  it('does not animate a map hidden behind another page', () => {
    const f = fakeMap(true)
    run(f.map, () => [WATER_FPS, ANIMATION_FPS], 2000)
    expect(f.repaints()).toBe(0)
  })
})
