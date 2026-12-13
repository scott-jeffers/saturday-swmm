/**
 * Strips under the profile ("attribute tracks"), sharing its distance axis:
 * flow, velocity and how full each pipe is, one flat step per link (a link has one
 * value along its length, so nothing is drawn between nodes that would invent
 * data), and depth as a line through the nodes. Each strip can show the highest
 * value of the run as a dashed envelope. After the OpenSWMM GUI's (SWMMVis)
 * profile attribute tracks.
 */

import type { ProfileResponse } from '../api/client'

export type TrackKind = 'flow' | 'velocity' | 'capacity' | 'depth'

export const TRACK_KINDS: { kind: TrackKind; label: string }[] = [
  { kind: 'flow', label: 'Flow' },
  { kind: 'velocity', label: 'Velocity' },
  { kind: 'capacity', label: 'Full' },
  { kind: 'depth', label: 'Depth' },
]

export const TRACK_H = 46
export const TRACK_GAP = 8

/** Height the strips take below the profile, gaps included. */
export const tracksHeight = (n: number) => (n ? n * (TRACK_H + TRACK_GAP) + 4 : 0)

export function parseTracks(raw: string): TrackKind[] {
  const ok = new Set(TRACK_KINDS.map((t) => t.kind))
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is TrackKind => ok.has(s as TrackKind))
}

export type Track = {
  kind: TrackKind
  label: string
  unit: string
  top: number
  /** Top of the scale (the strip runs 0 → max). */
  max: number
  /** Flat steps (links) or a polyline (depth), for now and for the run's highest. */
  now: string
  peak: string | null
  /** Values for a readout at a distance. */
  at: (d: number) => { now: number | null; peak: number | null }
}

const nice = (v: number) => {
  if (!(v > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * p >= v) ?? 10) * p
}

export function buildTracks(
  profile: ProfileResponse,
  kinds: TrackKind[],
  opts: { x0: number; x1: number; sx: (d: number) => number; top: number; lengthUnit: string; flowUnit: string },
): Track[] {
  const { x0, x1, sx, top } = opts
  const vis = (a: number, b: number) => b >= x0 - 1e-6 && a <= x1 + 1e-6
  return kinds.map((kind, k) => {
    const t = top + k * (TRACK_H + TRACK_GAP)
    const label = TRACK_KINDS.find((x) => x.kind === kind)!.label
    if (kind === 'depth') {
      const now = profile.nodes.map((n) => (n.hgl != null ? Math.max(n.hgl - n.elevation, 0) : null))
      const peak = profile.nodes.map((n) => (n.max_hgl != null ? Math.max(n.max_hgl - n.elevation, 0) : null))
      const vals = profile.nodes.flatMap((n, i) => (vis(n.distance, n.distance) ? [now[i], peak[i]] : [])).filter((v): v is number => v != null)
      const max = nice(Math.max(0, ...vals))
      const y = (v: number) => t + TRACK_H - (Math.min(v, max) / max) * TRACK_H
      const line = (arr: (number | null)[]) => {
        let d = ''
        let pen = false
        profile.nodes.forEach((n, i) => {
          const v = arr[i]
          if (v == null) return void (pen = false)
          d += `${pen ? 'L' : 'M'}${sx(n.distance).toFixed(1)} ${y(v).toFixed(1)}`
          pen = true
        })
        return d
      }
      const at = (d: number) => {
        let best = 0
        profile.nodes.forEach((n, i) => {
          if (Math.abs(n.distance - d) < Math.abs(profile.nodes[best]!.distance - d)) best = i
        })
        return { now: now[best] ?? null, peak: peak[best] ?? null }
      }
      return { kind, label, unit: opts.lengthUnit, top: t, max, now: line(now), peak: peak.some((v) => v != null) ? line(peak) : null, at }
    }
    const pick = (l: (typeof profile.links)[number]): [number | null, number | null] => {
      if (kind === 'flow') return [l.flow != null ? Math.abs(l.flow) : null, l.max_flow != null ? Math.abs(l.max_flow) : null]
      if (kind === 'capacity') return [l.capacity != null ? l.capacity * 100 : null, l.max_capacity != null ? l.max_capacity * 100 : null]
      return [l.velocity != null ? Math.abs(l.velocity) : null, null]
    }
    const vals = profile.links.flatMap((l) => (vis(l.start_distance, l.end_distance) ? pick(l) : [])).filter((v): v is number => v != null)
    const max = kind === 'capacity' ? Math.max(100, nice(Math.max(0, ...vals))) : nice(Math.max(0, ...vals))
    const y = (v: number) => t + TRACK_H - (Math.min(v, max) / max) * TRACK_H
    const steps = (which: 0 | 1) =>
      profile.links
        .map((l) => {
          const v = pick(l)[which]
          if (v == null) return ''
          return `M${sx(l.start_distance).toFixed(1)} ${y(v).toFixed(1)}H${sx(l.end_distance).toFixed(1)}`
        })
        .join('')
    const at = (d: number) => {
      const l = profile.links.find((x) => d >= x.start_distance - 1e-9 && d <= x.end_distance + 1e-9)
      if (!l) return { now: null, peak: null }
      const [a, b] = pick(l)
      return { now: a, peak: b }
    }
    const unit = kind === 'flow' ? opts.flowUnit : kind === 'capacity' ? '%' : `${opts.lengthUnit}/s`
    const peak = steps(1)
    return { kind, label, unit, top: t, max, now: steps(0), peak: peak || null, at }
  })
}
