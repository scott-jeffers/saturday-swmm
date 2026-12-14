import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { attachMotionResolution, holdSharp, isDrawingLow, movingPixelRatio, setResultsPlaying, SHARPEN_MS } from './motionResolution'

function fakeMap(dpr: number) {
  const handlers: Record<string, (() => void)[]> = {}
  const canvasRatios: number[] = []
  const m = {
    _overridePixelRatio: null as number | null,
    getPixelRatio: () => m._overridePixelRatio ?? dpr,
    _containerDimensions: () => [800, 600] as [number, number],
    _getClampedPixelRatio: () => m._overridePixelRatio ?? dpr,
    _resizeCanvas: (_w: number, _h: number, pr: number) => canvasRatios.push(pr),
    painter: { resize: () => {} },
    triggerRepaint: vi.fn(),
    on: (e: string, f: () => void) => (handlers[e] ??= []).push(f),
    off: (e: string, f: () => void) => (handlers[e] = (handlers[e] ?? []).filter((g) => g !== f)),
    fire: (e: string) => (handlers[e] ?? []).forEach((f) => f()),
    canvasRatios,
  }
  return m
}

describe('motionResolution', () => {
  afterEach(() => {
    setResultsPlaying(false)
    vi.useRealTimers()
  })

  it('halves high-DPI ratios and leaves 1× alone', () => {
    expect(movingPixelRatio(2)).toBe(1)
    expect(movingPixelRatio(3)).toBe(1.5)
    expect(movingPixelRatio(1.5)).toBe(1)
    expect(movingPixelRatio(1)).toBeNull()
  })

  it('draws at the lower ratio while the camera moves, sharp again after it stops', () => {
    vi.useFakeTimers()
    const m = fakeMap(2)
    const map = m as unknown as MapLibreMap
    const detach = attachMotionResolution(map)
    m.fire('movestart')
    expect(isDrawingLow(map)).toBe(true)
    expect(m.getPixelRatio()).toBe(1)
    m.fire('moveend')
    vi.advanceTimersByTime(SHARPEN_MS - 10)
    expect(isDrawingLow(map)).toBe(true)
    // Moving again before it sharpened keeps it low.
    m.fire('movestart')
    vi.advanceTimersByTime(SHARPEN_MS * 2)
    expect(isDrawingLow(map)).toBe(true)
    m.fire('moveend')
    vi.advanceTimersByTime(SHARPEN_MS + 1)
    expect(isDrawingLow(map)).toBe(false)
    expect(m.getPixelRatio()).toBe(2)
    expect(m.canvasRatios).toEqual([1, 2])
    detach()
  })

  it('stays low while playing, and sharp while recording', () => {
    const m = fakeMap(2)
    const map = m as unknown as MapLibreMap
    const detach = attachMotionResolution(map)
    setResultsPlaying(true)
    expect(isDrawingLow(map)).toBe(true)
    const release = holdSharp()
    expect(isDrawingLow(map)).toBe(false)
    release()
    expect(isDrawingLow(map)).toBe(true)
    setResultsPlaying(false)
    expect(isDrawingLow(map)).toBe(false)
    detach()
  })

  it('never touches a 1× screen', () => {
    const m = fakeMap(1)
    const map = m as unknown as MapLibreMap
    const detach = attachMotionResolution(map)
    m.fire('movestart')
    setResultsPlaying(true)
    expect(isDrawingLow(map)).toBe(false)
    expect(m.canvasRatios).toEqual([])
    detach()
  })
})
