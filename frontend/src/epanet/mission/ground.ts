import type { EpModel, XY } from '../inp'
import type { SiteId } from './towers'

/**
 * The real ground (ft) along a walk through town: the Norwood Road tank, Uwchlan Avenue, Kerr Park by
 * the river, the foot of Southwind Hill and its top. Read about every 400 ft from the Terrarium
 * elevation tiles (level 14, USGS data) that the map's hills use, so the side view and the map agree.
 */
const LEGS: { from: XY; to: XY; feet: number; ground: number[] }[] = [
  { from: [-75.703346, 40.0216028], to: [-75.70266, 40.02088], feet: 326, ground: [313, 384] },
  { from: [-75.70266, 40.02088], to: [-75.6941635, 40.0194101], feet: 2437, ground: [384, 395, 325, 326, 321, 304, 320] },
  { from: [-75.6941635, 40.0194101], to: [-75.704914, 40.0080373], feet: 5119, ground: [320, 284, 269, 264, 261, 259, 257, 251, 249, 250, 245, 242, 238, 239] },
  { from: [-75.704914, 40.0080373], to: [-75.6760417, 40.0047708], feet: 8165, ground: [239, 238, 244, 250, 253, 249, 241, 248, 262, 265, 266, 272, 263, 265, 275, 283, 295, 310, 342, 358, 376] },
  { from: [-75.6760417, 40.0047708], to: [-75.6844895, 39.9984023], feet: 3312, ground: [376, 392, 425, 431, 476, 474, 461, 497, 500] },
]

/** A place on the walk: feet along it, the ground there, and where it is on the map. */
export type Step = { feet: number; ground: number; at: XY }
export const WALK: Step[] = []
let gone = 0
for (const { from, to, feet, ground } of LEGS) {
  ground.forEach((g, i) => {
    const f = i / (ground.length - 1)
    if (i || !WALK.length) WALK.push({ feet: gone + f * feet, ground: g, at: [from[0] + f * (to[0] - from[0]), from[1] + f * (to[1] - from[1])] })
  })
  gone += feet
}
const ends = LEGS.map((_, i) => LEGS.slice(0, i + 1).reduce((a, l) => a + l.feet, 0))
/** Where the tower's places are along the walk (ft), then the foot of the hill and its top. */
export const ALONG: Record<SiteId | 'foot' | 'top', number> = { norwood: ends[0], uwchlan: ends[1], park: ends[2], foot: ends[3], top: ends[4] }

export function groundAlong(feet: number): number {
  const i = Math.max(1, WALK.findIndex((s) => s.feet >= feet))
  const [a, b] = [WALK[i - 1], WALK[i]]
  return a.ground + ((feet - a.feet) / (b.feet - a.feet)) * (b.ground - a.ground)
}

/** The junction nearest each of these places on the walk, about as high, and not already taken. */
export function junctionsAlong(m: EpModel, from: number, to: number, count: number, pick: (id: string) => boolean): { id: string; feet: number }[] {
  const out: { id: string; feet: number }[] = []
  for (let i = 0; i < count; i++) {
    const feet = from + ((i + 0.5) / count) * (to - from)
    const s = WALK.reduce((a, b) => (Math.abs(b.feet - feet) < Math.abs(a.feet - feet) ? b : a))
    let best: { id: string; d: number } | null = null
    for (const n of m.nodes.values()) {
      const c = m.coords.get(n.id)
      if (n.kind !== 'junction' || !c || !pick(n.id) || out.some((o) => o.id === n.id)) continue
      // Near the walk, and about as high as the ground drawn there.
      const d = Math.hypot((c[0] - s.at[0]) * 279770, (c[1] - s.at[1]) * 364320) + 20 * Math.abs(Number(n.attrs.Elevation) - s.ground)
      if (!best || d < best.d) best = { id: n.id, d }
    }
    if (best) out.push({ id: best.id, feet: s.feet })
  }
  return out
}
