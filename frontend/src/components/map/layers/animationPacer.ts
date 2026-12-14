/**
 * Paces the map's animated layers (water ripples, flow lines). Each frame they
 * ask for the next one, and every repaint redraws the whole map (mesh, network,
 * buildings), so asking at the screen's 60 fps keeps the GPU and CPU busy for as
 * long as the map is open. Here a frame is asked for at most ANIMATION_FPS times
 * a second, and none once nobody has touched the map or the page for
 * ANIMATION_IDLE_MS: the animation holds still and carries on at the next
 * move, hover, click, key or time step.
 */
import type { Map as MapLibreMap } from 'maplibre-gl'

export const ANIMATION_FPS = 30
export const ANIMATION_IDLE_MS = 30_000

type Pace = { lastActivity: number; lastAsk: number; timer: ReturnType<typeof setTimeout> | null; frozen: boolean }

const paces = new WeakMap<MapLibreMap, Pace>()
let lastPageActivity = 0
let pageHooked = false

const MAP_EVENTS = ['move', 'mousemove', 'mousedown', 'wheel', 'touchstart'] as const

function hookPage() {
  if (pageHooked || typeof window === 'undefined') return
  pageHooked = true
  const mark = () => {
    lastPageActivity = performance.now()
  }
  for (const e of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(e, mark, { passive: true, capture: true })
}

function paceOf(map: MapLibreMap): Pace {
  let p = paces.get(map)
  if (!p) {
    const pace: Pace = { lastActivity: performance.now(), lastAsk: 0, timer: null, frozen: false }
    p = pace
    paces.set(map, pace)
    hookPage()
    const wake = () => noteMapActivity(map)
    for (const e of MAP_EVENTS) map.on(e, wake)
  }
  return p
}

/** Something changed (the user, or a new time step): animated layers carry on, from a held still frame too. */
export function noteMapActivity(map: MapLibreMap | null | undefined) {
  if (!map) return
  const p = paceOf(map)
  p.lastActivity = performance.now()
  if (p.frozen) {
    p.frozen = false
    map.triggerRepaint()
  }
}

/** Call from an animated layer's render() instead of map.triggerRepaint(). */
export function requestAnimationRepaint(map: MapLibreMap | null | undefined) {
  if (!map) return
  const p = paceOf(map)
  const now = performance.now()
  if (now - Math.max(p.lastActivity, lastPageActivity) > ANIMATION_IDLE_MS) {
    p.frozen = true
    return
  }
  if (p.timer) return
  const wait = Math.max(0, 1000 / ANIMATION_FPS - (now - p.lastAsk))
  p.timer = setTimeout(() => {
    p.timer = null
    p.lastAsk = performance.now()
    map.triggerRepaint()
  }, wait)
}
