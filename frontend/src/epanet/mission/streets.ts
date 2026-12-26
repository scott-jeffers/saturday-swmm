import type { EpModel } from '../inp'

/** The pipes on the shortest walk between two junctions, for drawing a street. */
export function pipesAlong(m: EpModel, from: string, to: string): string[] {
  const came = new Map<string, { node: string; pipe: string } | null>([[from, null]])
  for (const n of came.keys()) {
    if (n === to) break
    for (const [id, l] of m.links) for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) if (a === n && !came.has(b)) came.set(b, { node: n, pipe: id })
  }
  const out: string[] = []
  for (let at = came.get(to); at; at = came.get(at.node)) out.push(at.pipe)
  return out
}
