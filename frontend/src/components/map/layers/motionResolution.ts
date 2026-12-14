import type { Map as MapLibreMap } from 'maplibre-gl'

/**
 * Lower sharpness while the map moves or results play: on a high-DPI screen the map
 * draws at half its pixel ratio (never below 1) while the camera moves or the time
 * bar plays, which is a quarter of the pixels at 2×, and goes back to full
 * sharpness a moment after it stops. Screens at 1× are left alone, and so is a map
 * that is being recorded.
 *
 * The canvas is resized without Map.resize(), which would fire movestart / moveend
 * and make every layer that listens for them (terrain, colour relief, flow
 * particles) do its work again.
 */

/** How long after the camera stops before the map is sharp again. */
export const SHARPEN_MS = 250

/** The pixel ratio to draw at while moving, or null to leave this screen alone. */
export function movingPixelRatio(full: number): number | null {
  return full >= 1.25 ? Math.max(1, full / 2) : null
}

type Internals = {
  _overridePixelRatio?: number | null
  _containerDimensions?: () => [number, number]
  _getClampedPixelRatio?: (w: number, h: number) => number
  _resizeCanvas?: (w: number, h: number, pr: number) => void
  painter?: { resize?: (w: number, h: number, pr: number) => void }
}

type State = { low: boolean; moving: boolean; timer: ReturnType<typeof setTimeout> | null; full: number | null }

const attached = new Map<MapLibreMap, State>()
let playing = false
let sharpHolds = 0

/** Set the drawing pixel ratio (null: the screen's own) with no camera events. */
function drawAt(map: MapLibreMap, pr: number | null): boolean {
  const m = map as unknown as Internals
  if (!m._containerDimensions || !m._resizeCanvas || !m._getClampedPixelRatio || !m.painter?.resize) return false
  m._overridePixelRatio = pr
  const [w, h] = m._containerDimensions()
  const clamped = m._getClampedPixelRatio(w, h)
  m._resizeCanvas(w, h, clamped)
  m.painter.resize(w, h, clamped)
  map.triggerRepaint()
  return true
}

function apply(map: MapLibreMap, s: State) {
  const want = (s.moving || playing) && sharpHolds === 0
  if (want && !s.low) {
    const full = map.getPixelRatio()
    const low = movingPixelRatio(full)
    if (low == null) return
    // Keep the ratio the app set, if any, to put back afterwards.
    s.full = (map as unknown as Internals)._overridePixelRatio ?? null
    if (drawAt(map, low)) s.low = true
  } else if (!want && s.low) {
    s.low = false
    drawAt(map, s.full)
  }
}

function applyAll() {
  for (const [map, s] of attached) apply(map, s)
}

/** Watch a map's camera; returns the function that stops watching (and sharpens it). */
export function attachMotionResolution(map: MapLibreMap): () => void {
  const s: State = { low: false, moving: false, timer: null, full: null }
  attached.set(map, s)
  const onStart = () => {
    if (s.timer) clearTimeout(s.timer)
    s.timer = null
    s.moving = true
    apply(map, s)
  }
  const onEnd = () => {
    if (s.timer) clearTimeout(s.timer)
    s.timer = setTimeout(() => {
      s.timer = null
      s.moving = false
      apply(map, s)
    }, SHARPEN_MS)
  }
  map.on('movestart', onStart)
  map.on('moveend', onEnd)
  if (playing) apply(map, s)
  return () => {
    map.off('movestart', onStart)
    map.off('moveend', onEnd)
    if (s.timer) clearTimeout(s.timer)
    attached.delete(map)
  }
}

/** The time bar is playing (true) or stopped. */
export function setResultsPlaying(on: boolean) {
  if (playing === on) return
  playing = on
  applyAll()
}

/** Keep every map at full sharpness (while recording a video); call the result to let go. */
export function holdSharp(): () => void {
  sharpHolds++
  applyAll()
  let done = false
  return () => {
    if (done) return
    done = true
    sharpHolds--
    applyAll()
  }
}

/** For tests and diagnostics: whether a map is drawing at the lower ratio. */
export function isDrawingLow(map: MapLibreMap): boolean {
  return attached.get(map)?.low ?? false
}
