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
/**
 * The water look's ripples drift under 2 px a second at any zoom (waterSurface.ts),
 * so 10 frames a second shows the same motion as 30 for a third of the redraws.
 * Each redraw is the whole map (461,669 mesh cells and 3D buildings on Philly).
 */
export const WATER_FPS = 10
export const ANIMATION_IDLE_MS = 30_000

type Pace = {
  lastActivity: number
  lastAsk: number
  timer: ReturnType<typeof setTimeout> | null
  /** When the pending timer fires (performance.now() time). */
  due: number
  frozen: boolean
}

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
    const pace: Pace = { lastActivity: performance.now(), lastAsk: 0, timer: null, due: 0, frozen: false }
    p = pace
    paces.set(map, pace)
    hookPage()
    const wake = () => noteMapActivity(map)
    for (const e of MAP_EVENTS) map.on(e, wake)
  }
  return p
}

/**
 * The map stays mounted (hidden) while Table, Results, Graphs or Profile is open, and
 * it would carry on animating there unseen. It also holds still in a background tab.
 */
function offScreen(map: MapLibreMap) {
  if (typeof document !== 'undefined' && document.hidden) return true
  const el = (map as { getContainer?: () => HTMLElement }).getContainer?.()
  return Boolean(el?.closest?.('[data-map-hidden]'))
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

/**
 * Call from an animated layer's render() instead of map.triggerRepaint(). `fps` is
 * the most that layer needs; with several animated layers on, the fastest one sets
 * the pace (a slower layer's pending frame is brought forward, never pushed back).
 */
export function requestAnimationRepaint(map: MapLibreMap | null | undefined, fps: number = ANIMATION_FPS) {
  if (!map) return
  const p = paceOf(map)
  const now = performance.now()
  if (now - Math.max(p.lastActivity, lastPageActivity) > ANIMATION_IDLE_MS || offScreen(map)) {
    p.frozen = true
    return
  }
  const due = Math.max(now, p.lastAsk + 1000 / Math.max(1, Math.min(fps, ANIMATION_FPS)))
  if (p.timer) {
    if (p.due <= due) return
    clearTimeout(p.timer)
  }
  p.due = due
  p.timer = setTimeout(() => {
    p.timer = null
    p.lastAsk = performance.now()
    map.triggerRepaint()
  }, due - now)
}
