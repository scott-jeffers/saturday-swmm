/** Points along a drawn lng/lat line: its length and evenly spaced samples. */

const R = 6371008.8

export function metresBetween(a: [number, number], b: [number, number]): number {
  const k = Math.PI / 180
  const s = Math.sin(((b[1] - a[1]) * k) / 2) ** 2 + Math.cos(a[1] * k) * Math.cos(b[1] * k) * Math.sin(((b[0] - a[0]) * k) / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

export function lineMetres(coords: [number, number][]): number {
  let t = 0
  for (let i = 1; i < coords.length; i++) t += metresBetween(coords[i - 1], coords[i])
  return t
}

/** The point a fraction (0–1) of the way along the line. */
export function pointAlong(coords: [number, number][], frac: number, total = lineMetres(coords)): [number, number] {
  if (coords.length < 2 || !(total > 0)) return coords[0] ?? [NaN, NaN]
  let left = Math.min(Math.max(frac, 0), 1) * total
  for (let i = 1; i < coords.length; i++) {
    const seg = metresBetween(coords[i - 1], coords[i])
    if (left <= seg || i === coords.length - 1) {
      const f = seg > 0 ? Math.min(left / seg, 1) : 0
      const [a, b] = [coords[i - 1], coords[i]]
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
    }
    left -= seg
  }
  return coords[coords.length - 1]
}
