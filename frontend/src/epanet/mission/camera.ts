import type { XY } from '../inp'

/** MapLibre's camera stands this many screen heights back from the middle of the map. */
const BACK = 1.5
const mercator = ([lng, lat]: XY): XY => [(lng + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2]
const lngLat = ([x, y]: XY): XY => [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI]

/** `up`: how much sky the spot needs above it, for a UFO (px). */
export type Spot = { at: XY; up: number }
export type Frame = { width: number; height: number; pad: { top: number; bottom: number; left: number; right: number }; pitch: number; maxZoom: number }

/** Where a place lands on the screen (px from the top left) for a north-up camera. */
export function project(at: XY, center: XY, zoom: number, f: Pick<Frame, 'width' | 'height' | 'pitch'>): XY {
  const world = 512 * 2 ** zoom
  const [x, y] = mercator(at)
  const [cx, cy] = mercator(center)
  const tilt = (f.pitch * Math.PI) / 180
  const south = (y - cy) * world
  const near = (BACK * f.height) / (BACK * f.height - south * Math.sin(tilt))
  return [f.width / 2 + (x - cx) * world * near, f.height / 2 + south * Math.cos(tilt) * near]
}

/** The closest camera that keeps every spot inside the padding, with the spots in the middle of what's left. */
export function frameSpots(spots: Spot[], f: Frame): { center: XY; zoom: number } {
  const w = f.width - f.pad.left - f.pad.right
  const h = f.height - f.pad.top - f.pad.bottom
  const mean = (k: 0 | 1) => spots.reduce((a, s) => a + s.at[k], 0) / spots.length
  let center: XY = [mean(0), mean(1)]
  for (let zoom = f.maxZoom; ; zoom -= 0.05) {
    let size: XY = [0, 0]
    // Slide the map until the spots sit in the middle; a few turns settle the tilt.
    for (let i = 0; i < 8; i++) {
      const on = spots.map((s) => ({ p: project(s.at, center, zoom, f), up: s.up }))
      const left = Math.min(...on.map((o) => o.p[0]))
      const right = Math.max(...on.map((o) => o.p[0]))
      const top = Math.min(...on.map((o) => o.p[1] - o.up))
      const bottom = Math.max(...on.map((o) => o.p[1]))
      size = [right - left, bottom - top]
      const world = 512 * 2 ** zoom
      const [cx, cy] = mercator(center)
      center = lngLat([cx + ((left + right) / 2 - (f.pad.left + w / 2)) / world, cy + ((top + bottom) / 2 - (f.pad.top + h / 2)) / world])
    }
    if ((size[0] <= w && size[1] <= h) || zoom < 13) return { center, zoom }
  }
}
