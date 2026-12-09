/**
 * Pipe sizes that fix a capacity check: full-pipe flow grows with D^(8/3) (Manning, same slope
 * and roughness), so a pipe running at r × its full flow needs D × (r / target)^(3/8). That is
 * rounded up to the next standard size. A first answer, to re-run and check, not a design.
 */

/** Common circular pipe sizes: inches (US) and millimetres (SI). */
const US_IN = [8, 10, 12, 15, 18, 21, 24, 27, 30, 33, 36, 42, 48, 54, 60, 66, 72, 78, 84, 90, 96, 102, 108, 114, 120, 132, 144]
const SI_MM = [150, 200, 225, 250, 300, 375, 450, 525, 600, 675, 750, 825, 900, 975, 1050, 1200, 1350, 1500, 1650, 1800, 2100, 2400, 2700, 3000]

/** Standard sizes in model length units (ft or m). */
export function standardSizes(us: boolean): number[] {
  return us ? US_IN.map((i) => i / 12) : SI_MM.map((mm) => mm / 1000)
}

/** A size in the unit pipes are named in: 18 in, 450 mm. */
export function sizeLabel(d: number, us: boolean): string {
  return us ? `${Math.round(d * 12 * 10) / 10} in` : `${Math.round(d * 1000)} mm`
}

/** The smallest standard size above `d` that brings max/full flow `ratio` down to `target`. */
export function suggestDiameter(d: number, ratio: number, target: number, us: boolean): { size: number; expected: number } | null {
  if (!(d > 0) || !(ratio > 0) || !(target > 0)) return null
  const need = d * Math.pow(ratio / target, 3 / 8)
  const size = standardSizes(us).find((s) => s >= need - 1e-9 && s > d + 1e-9)
  if (size == null) return null
  return { size, expected: ratio * Math.pow(d / size, 8 / 3) }
}
