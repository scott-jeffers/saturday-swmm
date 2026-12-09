/**
 * "Haze and depth blur" for tilted views: distance fog toward the horizon and a
 * soft tilt-shift blur at the far (top) and near (bottom) edges of the screen,
 * so a tilted map reads like a model on a table and the eye goes to the middle.
 *
 * The fog is MapLibre's own sky/fog (one uniform in the terrain shader). The blur
 * is two CSS backdrop-filter bands over the canvas, faded in with the pitch, so
 * nothing extra is rendered in WebGL. Both are off until turned on, and the blur
 * only shows once the map is tilted.
 */

import type { Map as MapLibreMap, SkySpecification } from 'maplibre-gl'

/** Fog colours that melt into the paper of light basemaps, or the dark ones. */
export function hazeSky(light: boolean): SkySpecification {
  return light
    ? {
        'sky-color': '#e8edf0',
        'horizon-color': '#f1eee7',
        'fog-color': '#efece5',
        'sky-horizon-blend': 0.7,
        'horizon-fog-blend': 0.6,
        'fog-ground-blend': 0.35,
        'atmosphere-blend': 0,
      }
    : {
        'sky-color': '#0d1420',
        'horizon-color': '#1b2433',
        'fog-color': '#161e2b',
        'sky-horizon-blend': 0.7,
        'horizon-fog-blend': 0.6,
        'fog-ground-blend': 0.35,
        'atmosphere-blend': 0,
      }
}

/** No fog: the ground blends into fog only at the very horizon, and the sky is plain. */
const CLEAR_SKY: SkySpecification = { 'fog-ground-blend': 1, 'horizon-fog-blend': 1, 'sky-horizon-blend': 1, 'atmosphere-blend': 0 }

export function syncHaze(map: MapLibreMap, on: boolean, light: boolean) {
  const m = map as unknown as { setSky?: (s: SkySpecification) => void }
  if (!m.setSky) return
  m.setSky(on ? hazeSky(light) : CLEAR_SKY)
}

/** 0 flat, rising to 1 by a 55° tilt. */
export function tiltAmount(pitch: number): number {
  const t = Math.min(1, Math.max(0, (pitch - 20) / 35))
  return t * t * (3 - 2 * t)
}

/**
 * Keep the blur bands' opacity in step with the map's tilt. Returns a detach.
 * `el` holds the two bands; it is hidden entirely when the map is flat, so a
 * flat map pays nothing for the backdrop filter.
 */
export function followTilt(map: MapLibreMap, el: HTMLElement): () => void {
  const apply = () => {
    const a = tiltAmount(map.getPitch())
    el.style.opacity = String(a)
    el.style.display = a > 0.01 ? '' : 'none'
  }
  apply()
  map.on('pitch', apply)
  return () => map.off('pitch', apply)
}
