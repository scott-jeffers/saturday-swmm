/** The best stars for each scene, kept in this browser so a player can pick up where they stopped. */
const KEY = 'epanet-mission-stars'
/** Where a level's stars are kept. The alien game keeps the first key, so stars won before there were levels still count. */
export const starsKey = (level: string) => `${KEY}-${level}`

export function readStars(scenes: number, key = KEY): number[] {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(x) ? x.slice(0, scenes).map((n) => Math.max(0, Math.min(3, Math.round(Number(n)) || 0))) : []
  } catch {
    return []
  }
}

export function keepStars(stars: number[], key = KEY) {
  try {
    localStorage.setItem(key, JSON.stringify(stars))
  } catch {
    /* storage blocked: this visit only */
  }
}

/** The best so far, with `got` stars for scene `i`. */
export const withStars = (stars: number[], i: number, got: number): number[] =>
  Array.from({ length: Math.max(stars.length, i + 1) }, (_, k) => (k === i ? Math.max(stars[k] ?? 0, got) : (stars[k] ?? 0)))

/** The first scene not yet won. A scene can be played once every one before it is won. */
export const nextScene = (stars: number[], scenes: number) => {
  const i = Array.from({ length: scenes }, (_, k) => stars[k] ?? 0).indexOf(0)
  return i < 0 ? scenes : i
}
