/**
 * Flow share and travel time on the 1D network, from run-averaged hydraulics.
 *
 * The idea comes from the OpenSWMM GUI's (SWMMVis, Caleb Buahin, GPL-3.0-or-later)
 * "Flow Balance / Travel Time Upstream/Downstream": over the whole run, how much of
 * the flow at a node came through each pipe upstream of it (or where the flow
 * leaving a node goes), and how long the water takes to get there. Written here
 * from its description, not ported.
 *
 * - Each link carries its mean net flow, in the direction that flow ran.
 * - Upstream of a target: a link's share is the share of its downstream node times
 *   the link's part of that node's inflow (pipes plus local inflow). Shares add
 *   at confluences, so widths drawn in proportion add up like the flow does.
 * - Downstream of a source: a link's share is its upstream node's share times the
 *   link's part of what leaves that node (pipes, flooding, an outfall).
 * - Travel time through a conduit is its length over its flow-weighted mean speed;
 *   a storage unit adds its mean volume over its mean outflow. Paths are averaged
 *   by the flow they carry. Pumps, orifices, weirs and outlets add no time.
 *
 * These are averages over the run, not a particle trace: on pipes that reverse
 * (tides) or loop, read them as a rough guide.
 */

import type { OutAverages } from '../api/client'

export type FlowShareDir = 'up' | 'down'

export type FlowShareInput = {
  /** link id → [from node, to node] as drawn. */
  linkEnds: Map<string, [string, string]>
  /** link id → conduit length (ft or m); missing or 0 for non-conduits. */
  lengths: Map<string, number>
  /** node id → kind (junction, outfall, storage, divider). */
  nodeKind: Map<string, string>
  averages: OutAverages
}

export type FlowShareLink = {
  /** Share of the target's inflow (up) or of the source's outflow (down) that runs through this link. */
  share: number
  /** That share as a flow (model flow units). */
  flow: number
  /** Expected minutes from this link's upstream end to the target (up), or from the source to this link's downstream end (down). */
  minutes: number | null
  /** Reversed for a fair part of the run (over 10%). */
  reverses: boolean
}

export type FlowShareNode = { share: number; minutes: number | null; flow: number }

export type FlowShareEnd = { node: string; share: number; flow: number; kind: 'local inflow' | 'outfall' | 'flooding' }

export type FlowShareResult = {
  dir: FlowShareDir
  node: string
  /** Mean flow into the target (up) or out of the source (down). */
  total: number
  links: Map<string, FlowShareLink>
  nodes: Map<string, FlowShareNode>
  /** Where the water comes in (up: local inflow at each node) or goes out (down: outfalls and flooding), largest first. */
  ends: FlowShareEnd[]
  /** Share of the flow whose travel time is known (conduits with a length and some speed). */
  timeCoverage: number
  /** Longest expected travel time found, in minutes. */
  maxMinutes: number
  /** Top of the colour scale: the time 95% of the flow (by share) gets there within, so a few still, dry tips don't wash the colours out. */
  scaleMinutes: number
  /** Links in the result that ran backwards for more than 10% of the run. */
  reversing: number
  durationHours: number
}

const EPS = 1e-9

export function flowShare(input: FlowShareInput, node: string, dir: FlowShareDir): FlowShareResult {
  const { linkEnds, lengths, nodeKind, averages: a } = input
  const nodeIdx = new Map(a.node_ids.map((id, i) => [id, i]))
  // Effective direction and mean flow of each link.
  type E = { id: string; from: string; to: string; F: number; tt: number | null; rev: boolean }
  const outOf = new Map<string, E[]>()
  const into = new Map<string, E[]>()
  const edge = new Map<string, E>()
  a.link_ids.forEach((id, i) => {
    const ends = linkEnds.get(id)
    if (!ends) return
    const q = a.link_mean_flow[i] ?? 0
    const F = Math.abs(q)
    if (F <= EPS) return
    const [from, to] = q >= 0 ? ends : [ends[1], ends[0]]
    const L = lengths.get(id) ?? 0
    const v = a.link_mean_speed[i] ?? 0
    const tt = L > 0 ? (v > EPS ? L / v / 60 : null) : 0
    const e: E = { id, from, to, F, tt, rev: (a.link_reversed_share[i] ?? 0) > 0.1 && (a.link_reversed_share[i] ?? 0) < 0.9 }
    edge.set(id, e)
    if (!outOf.has(from)) outOf.set(from, [])
    if (!into.has(to)) into.set(to, [])
    outOf.get(from)!.push(e)
    into.get(to)!.push(e)
  })
  const nodeVal = (arr: number[], n: string) => {
    const i = nodeIdx.get(n)
    return i == null ? 0 : (arr[i] ?? 0)
  }
  const lateral = (n: string) => Math.max(0, nodeVal(a.node_mean_lateral, n))
  const overflow = (n: string) => Math.max(0, nodeVal(a.node_mean_overflow, n))
  const inflow = (n: string) => (into.get(n) ?? []).reduce((s, e) => s + e.F, 0) + lateral(n)
  const pipesOut = (n: string) => (outOf.get(n) ?? []).reduce((s, e) => s + e.F, 0)
  const isOutfall = (n: string) => nodeKind.get(n) === 'outfall'
  // What leaves a node: its pipes, its flooding, and (outfalls) the outfall itself.
  const leaving = (n: string) => Math.max(pipesOut(n) + overflow(n), isOutfall(n) ? inflow(n) : 0, inflow(n), EPS)
  // Residence in a storage unit: mean volume over mean outflow (minutes).
  const residence = (n: string) => {
    if (nodeKind.get(n) !== 'storage') return 0
    const out = pipesOut(n) + overflow(n)
    const v = nodeVal(a.node_mean_volume, n)
    return out > EPS && v > 0 ? v / out / 60 : 0
  }

  // The part of the network reached from the start, in the direction asked.
  const next = (n: string) => (dir === 'up' ? (into.get(n) ?? []).map((e) => e.from) : (outOf.get(n) ?? []).map((e) => e.to))
  const reached = new Set([node])
  const stack = [node]
  while (stack.length) {
    const n = stack.pop()!
    for (const m of next(n)) if (!reached.has(m)) (reached.add(m), stack.push(m))
  }
  // Order so a node comes after every node it gets its share from (Kahn); loops go last.
  const feeders = (n: string) => (dir === 'up' ? (outOf.get(n) ?? []).map((e) => e.to) : (into.get(n) ?? []).map((e) => e.from)).filter((m) => reached.has(m))
  const pending = new Map<string, number>()
  for (const n of reached) pending.set(n, n === node ? 0 : feeders(n).length)
  const order: string[] = []
  const queue = [node]
  const done = new Set<string>()
  while (queue.length) {
    const n = queue.shift()!
    if (done.has(n)) continue
    done.add(n)
    order.push(n)
    for (const m of next(n)) {
      if (!reached.has(m) || m === node) continue
      const k = (pending.get(m) ?? 1) - 1
      pending.set(m, k)
      if (k <= 0) queue.push(m)
    }
  }
  const looped = [...reached].filter((n) => !done.has(n))

  const share = new Map<string, number>([[node, 1]])
  const minutes = new Map<string, number | null>([[node, 0]])
  const links = new Map<string, FlowShareLink>()
  const total = dir === 'up' ? inflow(node) : leaving(node)

  const solve = (n: string) => {
    if (n === node) return
    // Every link between n and a node already solved, on the way to the start.
    const via = dir === 'up' ? (outOf.get(n) ?? []).filter((e) => reached.has(e.to)) : (into.get(n) ?? []).filter((e) => reached.has(e.from))
    let s = 0
    let tSum = 0
    let tW = 0
    let unknown = false
    for (const e of via) {
      const other = dir === 'up' ? e.to : e.from
      const so = share.get(other) ?? 0
      const ls = dir === 'up' ? (so * e.F) / Math.max(inflow(other), EPS) : (so * e.F) / leaving(other)
      s += ls
      const tm = minutes.get(other)
      if (e.tt == null || tm == null) unknown = true
      else {
        const t = tm + e.tt + (other === node ? 0 : residence(other))
        tSum += ls * t
        tW += ls
      }
      links.set(e.id, { share: ls, flow: ls * total, minutes: null, reverses: e.rev })
    }
    share.set(n, s)
    // Paths of unknown time are left out of the average; with none known, the time is unknown.
    minutes.set(n, tW > EPS ? tSum / tW : unknown ? null : 0)
  }
  for (const n of order) solve(n)
  // Loops: a few passes settle the shares well enough for a picture.
  for (let pass = 0; pass < 30 && looped.length; pass++) for (const n of looped) solve(n)

  // Each link's time: up = from its upstream end to the target; down = from the source to its downstream end.
  for (const [id, l] of links) {
    const e = edge.get(id)
    if (!e) continue
    l.minutes = dir === 'up' ? (minutes.get(e.from) ?? null) : (minutes.get(e.to) ?? null)
  }

  const nodes = new Map<string, FlowShareNode>()
  for (const n of reached) nodes.set(n, { share: share.get(n) ?? 0, minutes: minutes.get(n) ?? null, flow: (share.get(n) ?? 0) * total })

  const ends: FlowShareEnd[] = []
  for (const n of reached) {
    const s = share.get(n) ?? 0
    if (s <= EPS) continue
    if (dir === 'up') {
      const lat = lateral(n)
      const inn = Math.max(inflow(n), EPS)
      if (lat > EPS) ends.push({ node: n, share: (s * lat) / inn, flow: (s * lat * total) / inn, kind: 'local inflow' })
    } else {
      const lv = leaving(n)
      const ov = overflow(n)
      if (ov > EPS) ends.push({ node: n, share: (s * ov) / lv, flow: (s * ov * total) / lv, kind: 'flooding' })
      if (isOutfall(n)) {
        const outShare = (s * Math.max(lv - ov - pipesOut(n), 0)) / lv
        if (outShare > EPS) ends.push({ node: n, share: outShare, flow: outShare * total, kind: 'outfall' })
      }
    }
  }
  ends.sort((x, y) => y.share - x.share)

  let known = 0
  let all = 0
  let maxMinutes = 0
  let reversing = 0
  for (const l of links.values()) {
    all += l.share
    if (l.minutes != null) {
      known += l.share
      maxMinutes = Math.max(maxMinutes, l.minutes)
    }
    if (l.reverses) reversing++
  }
  for (const nd of nodes.values()) if (nd.minutes != null) maxMinutes = Math.max(maxMinutes, nd.minutes)
  const timed = [...links.values()].filter((l) => l.minutes != null).sort((x, y) => x.minutes! - y.minutes!)
  let scaleMinutes = maxMinutes
  const wTot = timed.reduce((t, l) => t + l.share, 0)
  for (let i = 0, acc = 0; i < timed.length; i++) {
    acc += timed[i]!.share
    if (acc >= 0.95 * wTot) {
      scaleMinutes = timed[i]!.minutes!
      break
    }
  }

  return {
    dir,
    node,
    total,
    links,
    nodes,
    ends,
    timeCoverage: all > EPS ? known / all : 1,
    maxMinutes,
    scaleMinutes: Math.max(scaleMinutes, 1e-3),
    reversing,
    durationHours: a.duration_hours,
  }
}

/** Short readable duration: "45 s", "12 min", "3.4 h". */
export function fmtMinutes(m: number | null | undefined): string {
  if (m == null || !Number.isFinite(m)) return '–'
  if (m < 1) return `${Math.round(m * 60)} s`
  if (m < 90) return `${m < 10 ? m.toFixed(1) : Math.round(m)} min`
  return `${(m / 60).toFixed(m < 600 ? 1 : 0)} h`
}

/** Line features for the map: the drawn links (map coordinates) that carry the flow, with share, flow and minutes. */
export function flowShareFeatures(values: Map<string, FlowShareLink>, links: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = []
  for (const f of links.features) {
    const id = String(f.properties?.id ?? '')
    const l = values.get(id)
    if (!l || !f.geometry || l.share <= 1e-6) continue
    features.push({ type: 'Feature', geometry: f.geometry, properties: { id, share: l.share, flow: l.flow, minutes: l.minutes ?? -1, reverses: l.reverses ? 1 : 0 } })
  }
  return { type: 'FeatureCollection', features }
}
