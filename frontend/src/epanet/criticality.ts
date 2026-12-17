/**
 * Main breaks and criticality. EPANET files have no isolation valves, so a
 * break is isolated at the nearest tees: the broken pipe's segment is the run
 * of pipes joined end to end through junctions that meet only two links.
 * Closing a segment cuts water to the junctions along it and to anything that
 * then has no path to a tank or reservoir; the rest is solved by EPANET.
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'

export type Segment = { id: string; links: string[]; inner: string[] }

function adjacency(m: EpModel): Map<string, string[]> {
  const adj = new Map<string, string[]>()
  for (const id of m.nodes.keys()) adj.set(id, [])
  for (const l of m.links.values()) {
    adj.get(l.from)?.push(l.id)
    adj.get(l.to)?.push(l.id)
  }
  return adj
}

/** Every pipe's isolation segment (each pipe in exactly one). */
export function segments(m: EpModel): Segment[] {
  const adj = adjacency(m)
  const seen = new Set<string>()
  const out: Segment[] = []
  const through = (n: string) => m.nodes.get(n)?.kind === 'junction' && (adj.get(n)?.length ?? 0) === 2
  for (const p of m.links.values()) {
    if (p.kind !== 'pipe' || seen.has(p.id)) continue
    const links = [p.id]
    const inner: string[] = []
    seen.add(p.id)
    for (const start of [p.from, p.to]) {
      let node = start
      let prev = p.id
      while (through(node)) {
        const next = adj.get(node)!.find((l) => l !== prev)!
        const nl = m.links.get(next)!
        if (nl.kind !== 'pipe' || seen.has(next)) break
        inner.push(node)
        links.push(next)
        seen.add(next)
        prev = next
        node = nl.from === node ? nl.to : nl.from
      }
    }
    out.push({ id: p.id, links, inner })
  }
  return out
}

/** The segment holding a pipe. */
export function segmentOf(segs: Segment[], pipe: string): Segment | null {
  return segs.find((s) => s.links.includes(pipe)) ?? null
}

/** Nodes with no open path to a tank or reservoir once `closed` links are shut (and the segment's own junctions). */
export function outOfWater(m: EpModel, closed: Set<string>, inner: string[] = []): Set<string> {
  const adj = adjacency(m)
  const reach = new Set<string>()
  const queue = [...m.nodes.values()].filter((n) => n.kind !== 'junction').map((n) => n.id)
  for (const q of queue) reach.add(q)
  while (queue.length) {
    const n = queue.pop()!
    for (const lid of adj.get(n) ?? []) {
      if (closed.has(lid)) continue
      const l = m.links.get(lid)!
      if (l.kind === 'pipe' && String(l.attrs['Initial status']).toUpperCase() === 'CLOSED') continue
      const o = l.from === n ? l.to : l.from
      if (!reach.has(o)) {
        reach.add(o)
        queue.push(o)
      }
    }
  }
  const out = new Set(inner)
  for (const n of m.nodes.values()) if (n.kind === 'junction' && !reach.has(n.id)) out.add(n.id)
  return out
}

/** Close pipes: one pass over the text, setting each line's status column. */
export function closePipes(text: string, ids: Set<string>): string {
  let sec = ''
  return text
    .split(/\r?\n/)
    .map((line) => {
      const h = /^\s*\[([A-Za-z_]+)\]/.exec(line)
      if (h) {
        sec = h[1].toUpperCase()
        return line
      }
      if (sec !== 'PIPES') return line
      const body = line.split(';')[0]
      const t = body.trim().split(/\s+/)
      if (!t[0] || !ids.has(t[0])) return line
      while (t.length < 7) t.push('0')
      t[7] = 'Closed'
      return ` ${t.join('\t')}\t;`
    })
    .join('\n')
}

export type BreakImpact = {
  segment: Segment
  /** Junctions with no water (on the closed segment or cut off). */
  dry: string[]
  /** Junctions still connected but below the low-pressure limit (and not already below it). */
  low: string[]
  /** Demand of dry junctions plus low ones, at that hour (cfs for US models). */
  demand: number
  /** EPANET couldn't solve the rest. */
  failed: boolean
}

/** What a closed segment does, from the static solve (`base`) and the solve with it closed (`test`, or null if it failed). */
export function impact(m: EpModel, seg: Segment, base: EpanetOut, test: EpanetOut | null, lowLimit: number): BreakImpact {
  const dry = outOfWater(m, new Set(seg.links), seg.inner)
  const demand = base.values('node', 'demand', 0)
  const ps = base.values('node', 'pressure', 0)
  const pt = test?.values('node', 'pressure', 0)
  const low: string[] = []
  let d = 0
  base.nodeIds.forEach((id, i) => {
    if (m.nodes.get(id)?.kind !== 'junction') return
    if (dry.has(id)) d += Math.max(0, demand[i])
    else if (pt && pt[i] < lowLimit && ps[i] >= lowLimit) {
      low.push(id)
      d += Math.max(0, demand[i])
    }
  })
  return { segment: seg, dry: [...dry].filter((id) => m.nodes.get(id)?.kind === 'junction'), low, demand: d, failed: !test }
}
