/**
 * The Graphs tab's chart: panes stacked on one time axis, drawn as one SVG so
 * the same drawing exports as a report figure. Rainfall hangs from the top of
 * its pane. Drag to zoom, Ctrl/⌘ + wheel to zoom about the pointer,
 * double-click to show everything; the crosshair reads every pane at once.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fmtClock, fmtDay, fmtElapsed, fmtNum, logTicks, niceTicks, timeTicks, type AxisFormat, type Marker, type RefLine, type TimeMark } from '../../../lib/graphs'

export type Step = 'line' | 'before' | 'after'
export type ChartLine = {
  id: string
  /** Series name ("OF1 total inflow"). */
  label: string
  /** Run name, when more than one run is drawn. */
  run?: string
  color: string
  dash: string
  xs: number[]
  ys: (number | null)[]
  step: Step
  /** Line width (default 1.8). */
  width?: number
  marker?: Marker
  /** Drawn as a line (default), a filled area, or bars. Rain panes default to area. */
  kind?: 'line' | 'area' | 'bar'
}
/** `user` reference lines are yours (drawn in their colour); the rest come from the model. */
export type ChartRef = RefLine & { user?: boolean; color?: string }
export type ChartPane = { key?: string; title: string; unit: string; rain: boolean; lines: ChartLine[]; refs: ChartRef[]; axis?: AxisFormat }
/** x is hours; `t0` (ms, UTC) is the clock time at x = 0 when the axis reads as dates. */
export type TimeMode = { kind: 'clock'; t0: number } | { kind: 'elapsed' }
export type XRange = [number, number]

export type Theme = {
  bg: string
  text: string
  muted: string
  grid: string
  axis: string
  ref: string
  rainFill: number
  font: string
  size: number
}
export const SCREEN_THEME: Theme = {
  bg: 'var(--color-elevated)',
  text: 'var(--color-fg-soft)',
  muted: 'var(--color-muted)',
  grid: 'var(--color-border)',
  axis: 'var(--color-border-strong)',
  ref: 'var(--color-muted)',
  rainFill: 0.55,
  font: "Inter, 'Segoe UI', system-ui, sans-serif",
  size: 10.5,
}
export const PRINT_THEME: Theme = {
  bg: '#ffffff',
  text: '#1a1a1a',
  muted: '#4d4d4d',
  grid: '#e2e5e9',
  axis: '#5c5c5c',
  ref: '#4d4d4d',
  rainFill: 0.45,
  font: "Inter, 'Segoe UI', Arial, Helvetica, sans-serif",
  size: 11,
}

export const MARGIN = { left: 58, right: 18, top: 22, bottom: 36 }
const PANE_GAP = 26
/** Margins grow with the text so bigger labels still fit. */
export function marginFor(size: number) {
  const k = Math.max(1, size / SCREEN_THEME.size)
  return { left: Math.round(MARGIN.left * k), right: MARGIN.right, top: Math.round(MARGIN.top * k), bottom: Math.round(MARGIN.bottom * k), gap: Math.round(PANE_GAP * k) }
}

type PaneBox = { top: number; height: number; pane: ChartPane; y: (v: number) => number; ticks: number[]; lo: number; hi: number }

/** Where each pane sits, and its y scale, for the x range shown. */
export function layoutPanes(panes: ChartPane[], view: XRange, height: number, size = SCREEN_THEME.size): PaneBox[] {
  const M = marginFor(size)
  const inner = height - M.top - M.bottom - M.gap * Math.max(0, panes.length - 1)
  const others = panes.filter((p) => !p.rain).length
  const rainH = others ? Math.max(64, Math.min(150, inner * 0.2)) : inner
  const rest = others ? (inner - rainH * panes.filter((p) => p.rain).length) / others : 0
  let top = M.top
  return panes.map((pane) => {
    const h = Math.max(40, pane.rain ? rainH : rest)
    let lo = Infinity, hi = -Infinity
    for (const l of pane.lines) {
      for (let i = 0; i < l.xs.length; i++) {
        const x = l.xs[i]!, v = l.ys[i]
        if (v == null || !Number.isFinite(v) || x < view[0] || x > view[1]) continue
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
    }
    const ax = pane.axis ?? {}
    const t = top
    let box: PaneBox
    if (ax.log && !pane.rain) {
      // Log: from the smallest positive value (or yours) to the largest.
      let pos = Infinity
      for (const l of pane.lines) for (let i = 0; i < l.xs.length; i++) {
        const v = l.ys[i]
        if (v != null && v > 0 && l.xs[i]! >= view[0] && l.xs[i]! <= view[1] && v < pos) pos = v
      }
      let a = ax.min != null && ax.min > 0 ? ax.min : Number.isFinite(pos) ? Math.pow(10, Math.floor(Math.log10(pos))) : 0.01
      let b = ax.max != null && ax.max > a ? ax.max : Number.isFinite(hi) && hi > a ? Math.pow(10, Math.ceil(Math.log10(hi))) : a * 100
      if (b <= a) b = a * 10
      const ticks = logTicks(a, b).filter((v) => v >= a * 0.999 && v <= b * 1.001)
      if (ax.min == null) a = Math.min(a, ticks[0] ?? a)
      const la = Math.log10(a), lb = Math.log10(b)
      const y = (v: number) => t + h - ((Math.log10(Math.max(v, a * 1e-3)) - la) / (lb - la || 1)) * h
      box = { top, height: h, pane, y, ticks, lo: a, hi: b }
    } else {
      if (!Number.isFinite(lo)) [lo, hi] = [0, 1]
      // Flows and depths read from zero; levels far above it (head, elevation) don't.
      if (lo > 0 && (pane.rain || lo < hi * 0.4)) lo = 0
      else if (lo > 0) lo -= (hi - lo) * 0.15 || 1
      // Reference lines widen the scale only when they sit near the data.
      for (const r of pane.refs) if (r.value <= Math.max(hi, 1e-9) * 2.5 && r.value > hi) hi = r.value
      if (hi <= lo) hi = lo + 1
      const fixedLo = ax.min != null && Number.isFinite(ax.min), fixedHi = ax.max != null && Number.isFinite(ax.max)
      if (fixedLo) lo = ax.min!
      if (fixedHi) hi = ax.max!
      if (hi <= lo) hi = lo + 1
      let ticks = niceTicks(lo, fixedHi ? hi : hi * 1.04, h > 130 ? 4 : 2)
      let a = ticks[0]!, b = ticks[ticks.length - 1]!
      // A range you set is kept exactly; the ticks are those inside it.
      if (fixedLo) a = lo
      if (fixedHi) b = hi
      if (fixedLo || fixedHi) ticks = ticks.filter((v) => v >= a - 1e-9 && v <= b + 1e-9)
      // Rain hangs down from the top: zero at the top edge.
      const y = pane.rain ? (v: number) => t + ((v - a) / (b - a || 1)) * h : (v: number) => t + h - ((v - a) / (b - a || 1)) * h
      box = { top, height: h, pane, y, ticks, lo: a, hi: b }
    }
    top += h + M.gap
    return box
  })
}

/** Index of the last x ≤ t (binary search; xs ascending). */
export function indexAt(xs: number[], t: number): number {
  let lo = 0, hi = xs.length - 1
  if (hi < 0 || t < xs[0]!) return -1
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1
    if (xs[m]! <= t) lo = m
    else hi = m - 1
  }
  return lo
}

/** The value a line shows at time t, as drawn (steps hold, lines join). */
export function valueAt(l: ChartLine, t: number): number | null {
  const n = l.xs.length
  if (!n) return null
  const i = indexAt(l.xs, t)
  if (l.step === 'before') {
    // Each value covers the step that ends at it.
    if (i >= 0 && l.xs[i] === t) return l.ys[i] ?? null
    const j = i + 1
    if (j >= n) return null
    if (j === 0) return t >= l.xs[0]! - (n > 1 ? l.xs[1]! - l.xs[0]! : 0) ? (l.ys[0] ?? null) : null
    return l.ys[j] ?? null
  }
  if (i < 0) return null
  if (l.step === 'after') return l.ys[i] ?? null
  if (i === n - 1) return t - l.xs[i]! < 1e-9 ? (l.ys[i] ?? null) : null
  const a = l.ys[i], b = l.ys[i + 1]
  if (a == null || b == null) return a ?? null
  const x0 = l.xs[i]!, x1 = l.xs[i + 1]!
  return a + ((b - a) * (t - x0)) / (x1 - x0 || 1)
}

function linePath(l: ChartLine, sx: (x: number) => number, sy: (v: number) => number, view: XRange, px: number): string {
  const n = l.xs.length
  // Find the points in view (with one either side so lines reach the edges).
  let a = Math.max(0, indexAt(l.xs, view[0]))
  let b = Math.min(n - 1, indexAt(l.xs, view[1]) + 1)
  if (l.step === 'before' && a > 0) a--
  const span = b - a + 1
  // Many more points than pixels: keep each pixel column's low and high.
  const bucket = span > px * 3 ? Math.ceil(span / (px * 1.5)) : 1
  let d = ''
  let pen = false
  const move = (x: number, y: number) => {
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
    pen = true
  }
  for (let i = a; i <= b; i += bucket) {
    if (bucket > 1) {
      let lo = Infinity, hi = -Infinity, loI = i, hiI = i
      for (let k = i; k < Math.min(i + bucket, b + 1); k++) {
        const v = l.ys[k]
        if (v == null || !Number.isFinite(v)) continue
        if (v < lo) [lo, loI] = [v, k]
        if (v > hi) [hi, hiI] = [v, k]
      }
      if (!Number.isFinite(lo)) {
        pen = false
        continue
      }
      const [f, s] = loI < hiI ? [[loI, lo], [hiI, hi]] : [[hiI, hi], [loI, lo]]
      move(sx(l.xs[f[0]!]!), sy(f[1]!))
      move(sx(l.xs[s[0]!]!), sy(s[1]!))
      continue
    }
    const v = l.ys[i]
    if (v == null || !Number.isFinite(v)) {
      pen = false
      continue
    }
    const x = sx(l.xs[i]!)
    if (l.step === 'before') {
      // Each value covers the step that ends at it.
      const x0 = i > 0 ? sx(l.xs[i - 1]!) : x - (n > 1 ? sx(l.xs[1]!) - sx(l.xs[0]!) : 0)
      if (!pen) move(x0, sy(v))
      else d += `L${x0.toFixed(1)} ${sy(v).toFixed(1)}`
      d += `L${x.toFixed(1)} ${sy(v).toFixed(1)}`
    } else if (l.step === 'after') {
      if (pen) d += `L${x.toFixed(1)} ${sy(l.ys[i - 1] ?? v).toFixed(1)}`
      move(x, sy(v))
    } else move(x, sy(v))
  }
  return d
}

/** Close a rainfall path back to the pane's zero line so it fills as bars. */
function areaPath(d: string, zeroY: number): string {
  if (!d) return ''
  return d
    .split('M')
    .filter(Boolean)
    .map((seg) => {
      const pts = seg.split('L')
      const first = pts[0]!.split(' ')[0]
      const last = pts[pts.length - 1]!.split(' ')[0]
      return `M${first} ${zeroY.toFixed(1)}L${seg}L${last} ${zeroY.toFixed(1)}Z`
    })
    .join('')
}

/** Bars at each point in view, from the base line: each covers the step that ends at
 *  its time for rain-style ("before") series, else it is centred on its time. */
function barsPath(l: ChartLine, sx: (x: number) => number, sy: (v: number) => number, base: number, view: XRange): string {
  const n = l.xs.length
  const a = Math.max(0, indexAt(l.xs, view[0]))
  const b = Math.min(n - 1, indexAt(l.xs, view[1]) + 1)
  if (b - a > 6000) return ''
  let d = ''
  for (let i = a; i <= b; i++) {
    const v = l.ys[i]
    if (v == null || !Number.isFinite(v)) continue
    const x = sx(l.xs[i]!)
    const dx = i > 0 ? x - sx(l.xs[i - 1]!) : n > 1 ? sx(l.xs[1]!) - sx(l.xs[0]!) : 6
    const w = Math.max(0.6, dx * 0.82)
    const left = l.step === 'before' ? x - dx + (dx - w) / 2 : x - w / 2
    const y = sy(v)
    d += `M${left.toFixed(1)} ${base.toFixed(1)}V${y.toFixed(1)}H${(left + w).toFixed(1)}V${base.toFixed(1)}Z`
  }
  return d
}

/** A marker's outline at (x, y), size r. */
function markerPath(m: Marker, x: number, y: number, r: number): string {
  if (m === 'square') return `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}Z`
  if (m === 'triangle') return `M${x} ${y - r * 1.15}L${x + r * 1.1} ${y + r * 0.8}L${x - r * 1.1} ${y + r * 0.8}Z`
  if (m === 'diamond') return `M${x} ${y - r * 1.3}L${x + r * 1.1} ${y}L${x} ${y + r * 1.3}L${x - r * 1.1} ${y}Z`
  return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
}

/** Markers on the points in view, thinned to about one every 12 px. */
function markersPath(l: ChartLine, sx: (x: number) => number, sy: (v: number) => number, view: XRange, r: number): string {
  if (!l.marker || l.marker === 'none') return ''
  const a = Math.max(0, indexAt(l.xs, view[0]))
  const b = Math.min(l.xs.length - 1, indexAt(l.xs, view[1]))
  const span = Math.max(1, sx(view[1]) - sx(view[0]))
  const every = Math.max(1, Math.ceil((b - a + 1) / (span / 16)))
  let d = ''
  for (let i = a; i <= b; i += every) {
    const v = l.ys[i]
    if (v == null || !Number.isFinite(v)) continue
    d += markerPath(l.marker, sx(l.xs[i]!), sy(v), r)
  }
  return d
}

export type ChartSvgProps = {
  panes: ChartPane[]
  view: XRange
  width: number
  height: number
  time: TimeMode
  theme: Theme
  /** Crosshair time (hours). */
  hoverX?: number | null
  drag?: XRange | null
  /** Extra content drawn on top (export title, legend). */
  children?: ReactNode
  /** Shift the whole chart down (room for an export header). */
  offsetY?: number
  peaks?: boolean
  /** Gridlines: across at the value ticks ('y', the default), also down at the time ticks, or none. */
  grid?: 'both' | 'y' | 'none'
  /** Your vertical lines at times. */
  marks?: TimeMark[]
  /** The time axis title, in place of the automatic one. */
  xLabel?: string
}

/** The drawing alone: used on screen and, with PRINT_THEME, for export. */
export function ChartSvg({ panes, view, width, height, time, theme, hoverX, drag, children, offsetY = 0, peaks = true, grid = 'y', marks = [], xLabel }: ChartSvgProps) {
  const M = marginFor(theme.size)
  const x0 = M.left, x1 = width - M.right
  const sx = (x: number) => x0 + ((x - view[0]) / (view[1] - view[0] || 1)) * (x1 - x0)
  const boxes = layoutPanes(panes, view, height, theme.size)
  const bottom = boxes.length ? boxes[boxes.length - 1]!.top + boxes[boxes.length - 1]!.height : height - M.bottom
  const offset = time.kind === 'clock' ? ((time.t0 / 3_600_000) % 24 + 24) % 24 : 0
  const xt = timeTicks(view[0], view[1], Math.max(2, Math.floor((x1 - x0) / (84 * Math.max(1, theme.size / SCREEN_THEME.size)))), offset)
  const label = (x: number) => (time.kind === 'clock' ? fmtClock(time.t0 + x * 3_600_000) : fmtElapsed(x))
  // Dates under the clock: at the first tick and wherever a day starts.
  const dayAt = (x: number, i: number) => {
    if (time.kind !== 'clock') return null
    const ms = time.t0 + x * 3_600_000
    const d = new Date(ms)
    return i === 0 || (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) ? fmtDay(ms) : null
  }
  const fs = theme.size
  return (
    <g transform={offsetY ? `translate(0 ${offsetY})` : undefined} fontFamily={theme.font}>
      {boxes.map((b, pi) => {
        const clip = `pane-clip-${pi}-${Math.round(b.top)}`
        return (
          <g key={pi}>
            <defs>
              <clipPath id={clip}>
                <rect x={x0} y={b.top - 1} width={x1 - x0} height={b.height + 2} />
              </clipPath>
            </defs>
            {b.ticks.map((t) => (
              <g key={t}>
                {(grid !== 'none' || t === 0) && <line x1={x0} x2={x1} y1={b.y(t)} y2={b.y(t)} stroke={theme.grid} strokeWidth={1} strokeDasharray={t === 0 ? undefined : '2 4'} />}
                <text x={x0 - 7} y={b.y(t) + fs * 0.35} fontSize={fs} fill={theme.muted} textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fmtNum(t)}
                </text>
              </g>
            ))}
            <line x1={x0} x2={x0} y1={b.top} y2={b.top + b.height} stroke={theme.axis} strokeWidth={1} />
            <line x1={x0} x2={x1} y1={b.pane.rain ? b.top : b.top + b.height} y2={b.pane.rain ? b.top : b.top + b.height} stroke={theme.axis} strokeWidth={1} />
            <text x={x0} y={b.top - 8} fontSize={fs + 0.5} fontWeight={600} fill={theme.text}>
              {b.pane.axis?.label || b.pane.title}
              {b.pane.axis?.log ? <tspan fontWeight={400} fill={theme.muted}> · log scale</tspan> : null}
            </text>
            {grid === 'both' &&
              xt.map((t) => <line key={`vg-${t}`} x1={sx(t)} x2={sx(t)} y1={b.top} y2={b.top + b.height} stroke={theme.grid} strokeWidth={1} strokeDasharray="2 4" />)}
            <g clipPath={`url(#${clip})`}>
              {b.pane.lines.map((l) => {
                const kind = l.kind ?? (b.pane.rain ? 'area' : 'line')
                // Areas and bars stand on zero (rain hangs from the top edge).
                const base = b.pane.rain ? b.top : b.y(Math.min(Math.max(0, b.lo), b.hi))
                const w = l.width ?? (b.pane.rain ? 1 : 1.8)
                const fillOp = b.pane.rain ? (b.pane.lines.length > 1 ? theme.rainFill * 0.6 : theme.rainFill) : 0.22
                if (kind === 'bar')
                  return <path key={l.id} d={barsPath(l, sx, b.y, base, view)} fill={l.color} fillOpacity={b.pane.rain ? fillOp : 0.75} stroke="none" />
                const d = linePath(l, sx, b.y, view, x1 - x0)
                const mk = markersPath(l, sx, b.y, view, Math.max(2.4, Math.min(4.5, w * 1.15)))
                return (
                  <g key={l.id}>
                    {kind === 'area' && <path d={areaPath(d, base)} fill={l.color} fillOpacity={fillOp} stroke="none" />}
                    <path d={d} fill="none" stroke={l.color} strokeWidth={w} strokeDasharray={l.dash || undefined} strokeLinejoin="round" />
                    {mk && <path d={mk} fill={l.color} stroke={theme.bg} strokeWidth={1} />}
                  </g>
                )
              })}
              {b.pane.refs.map((r, ri) =>
                r.value >= b.lo && r.value <= b.hi ? (
                  <g key={`${r.label}-${ri}`}>
                    <line x1={x0} x2={x1} y1={b.y(r.value)} y2={b.y(r.value)} stroke={r.color ?? theme.ref} strokeWidth={1.2} strokeDasharray={r.user ? '8 3' : '6 4'} />
                    <text x={x1 - 4} y={b.y(r.value) - 4} fontSize={fs} fill={r.user && r.color ? r.color : theme.muted} textAnchor="end" stroke={theme.bg} strokeWidth={3} paintOrder="stroke">
                      {r.label === 'Full' ? r.label : r.label ? `${r.label} ${fmtNum(r.value)}` : fmtNum(r.value)}
                    </text>
                  </g>
                ) : null,
              )}
              {(() => {
                // Name each series at the right end of its line, so the eye needn't go to the key.
                // Only when a pane holds a few different series; one label per series (its first run).
                if (b.pane.rain) return null
                const seen = new Set<string>()
                const first = b.pane.lines.filter((l) => !seen.has(l.label) && seen.add(l.label))
                if (first.length < 2 || first.length > 6) return null
                const ends = first
                  .map((l) => {
                    for (let i = l.xs.length - 1; i >= 0; i--) {
                      const v = l.ys[i]
                      if (v != null && l.xs[i]! <= view[1]) return { l, y: b.y(v) - 7 }
                    }
                    return null
                  })
                  .filter((e): e is { l: ChartLine; y: number } => e != null)
                  .sort((p1, p2) => p1.y - p2.y)
                for (let i = 1; i < ends.length; i++) ends[i]!.y = Math.max(ends[i]!.y, ends[i - 1]!.y + fs + 2)
                return ends.map(({ l, y }) => (
                  <text key={`end-${l.id}`} x={x1 - 4} y={Math.max(b.top + fs, Math.min(y, b.top + b.height - 3))} fontSize={fs} fontWeight={600} fill={l.color} textAnchor="end" stroke={theme.bg} strokeWidth={3} paintOrder="stroke">
                    {l.label.replace(/^System\s+/, '')}
                  </text>
                ))
              })()}
              {peaks && !b.pane.rain && b.pane.lines.length <= 4 &&
                b.pane.lines.map((l) => {
                  let pi2 = -1
                  for (let i = 0; i < l.xs.length; i++) {
                    const v = l.ys[i]
                    if (v == null || l.xs[i]! < view[0] || l.xs[i]! > view[1]) continue
                    if (pi2 < 0 || v > (l.ys[pi2] as number)) pi2 = i
                  }
                  if (pi2 < 0) return null
                  const px = sx(l.xs[pi2]!), py = b.y(l.ys[pi2]!)
                  return (
                    <g key={`pk-${l.id}`}>
                      <circle cx={px} cy={py} r={3.5} fill={l.color} stroke={theme.bg} strokeWidth={1.5} />
                      {b.pane.lines.length <= 2 && (
                        // Near the right edge the number goes left of the dot and below the line, clear of the line's name.
                        <text x={px > x1 - 90 ? px - 7 : px + 7} y={px > x1 - 90 ? py + fs + 4 : py + 3} textAnchor={px > x1 - 90 ? 'end' : 'start'} fontSize={fs} fill={theme.text} stroke={theme.bg} strokeWidth={3} paintOrder="stroke">
                          {fmtNum(l.ys[pi2]!)}
                        </text>
                      )}
                    </g>
                  )
                })}
            </g>
          </g>
        )
      })}
      {xt.map((t, i) => {
        const x = sx(t)
        const day = dayAt(t, i)
        return (
          <g key={t}>
            <line x1={x} x2={x} y1={bottom} y2={bottom + 4} stroke={theme.axis} />
            <text x={x} y={bottom + 4 + fs + 2} fontSize={fs} fill={theme.muted} textAnchor="middle" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {label(t)}
            </text>
            {day && (
              <text x={x} y={bottom + 4 + 2 * fs + 6} fontSize={fs} fontWeight={600} fill={theme.text} textAnchor="middle">
                {day}
              </text>
            )}
          </g>
        )
      })}
      {(xLabel || time.kind === 'elapsed') && (
        <text x={x1} y={bottom + 4 + 2 * fs + 6} fontSize={fs} fill={theme.muted} textAnchor="end">
          {xLabel || 'Hours since the run started'}
        </text>
      )}
      {marks.map((m) =>
        m.x >= view[0] && m.x <= view[1] ? (
          <g key={m.id} pointerEvents="none">
            <line x1={sx(m.x)} x2={sx(m.x)} y1={M.top - 4} y2={bottom} stroke={theme.text} strokeOpacity={0.7} strokeWidth={1.2} strokeDasharray="4 3" />
            {m.label && (
              <text x={sx(m.x) + 4} y={M.top + fs * 0.4} fontSize={fs} fill={theme.text} stroke={theme.bg} strokeWidth={3} paintOrder="stroke">
                {m.label}
              </text>
            )}
          </g>
        ) : null,
      )}
      {hoverX != null && hoverX >= view[0] && hoverX <= view[1] && (
        <g pointerEvents="none">
          <line x1={sx(hoverX)} x2={sx(hoverX)} y1={M.top} y2={bottom} stroke={theme.text} strokeOpacity={0.45} />
          {boxes.map((b) =>
            b.pane.rain
              ? null
              : b.pane.lines.map((l) => {
                  const v = valueAt(l, hoverX)
                  return v == null ? null : <circle key={l.id} cx={sx(hoverX)} cy={b.y(v)} r={3} fill={l.color} />
                }),
          )}
        </g>
      )}
      {drag && <rect x={sx(Math.min(...drag))} y={M.top} width={Math.abs(sx(drag[1]) - sx(drag[0]))} height={bottom - M.top} fill="var(--color-accent)" fillOpacity={0.12} />}
      {children}
    </g>
  )
}

/** On screen: the drawing, sized to its box, with hover, zoom and a readout. */
export function GraphChart({
  panes,
  full,
  view,
  onView,
  time,
  height,
  timeTitle,
  textScale = 1,
  peaks = true,
  grid = 'y',
  marks,
  xLabel,
}: {
  panes: ChartPane[]
  full: XRange
  view: XRange
  onView: (v: XRange | null) => void
  time: TimeMode
  height: number
  /** The readout's heading for a time. */
  timeTitle: (x: number) => string
  /** Text size, 1 = the usual. */
  textScale?: number
  peaks?: boolean
  grid?: 'both' | 'y' | 'none'
  marks?: TimeMark[]
  xLabel?: string
}) {
  const theme = useMemo(() => ({ ...SCREEN_THEME, size: SCREEN_THEME.size * textScale }), [textScale])
  const M = marginFor(theme.size)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const [hover, setHover] = useState<{ x: number; px: number; py: number } | null>(null)
  const [drag, setDrag] = useState<XRange | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.max(320, el.clientWidth)))
    ro.observe(el)
    setWidth(Math.max(320, el.clientWidth))
    return () => ro.disconnect()
  }, [])
  const toX = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    const f = (clientX - r.left - M.left) / Math.max(1, r.width - M.left - M.right)
    return view[0] + Math.min(1, Math.max(0, f)) * (view[1] - view[0])
  }
  const clamp = (lo: number, hi: number): XRange | null => {
    const span = full[1] - full[0]
    const min = span / 400
    if (hi - lo < min) [lo, hi] = [(lo + hi) / 2 - min / 2, (lo + hi) / 2 + min / 2]
    if (lo < full[0]) [lo, hi] = [full[0], full[0] + (hi - lo)]
    if (hi > full[1]) [lo, hi] = [full[1] - (hi - lo), full[1]]
    lo = Math.max(full[0], lo)
    hi = Math.min(full[1], hi)
    return hi - lo >= span * 0.999 ? null : [lo, hi]
  }
  const clampRef = useRef(clamp)
  clampRef.current = clamp
  const viewRef = useRef(view)
  viewRef.current = view
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const v = viewRef.current
      const f = Math.min(1, Math.max(0, (e.clientX - r.left - M.left) / Math.max(1, r.width - M.left - M.right)))
      const c = v[0] + f * (v[1] - v[0])
      const k = e.deltaY < 0 ? 0.8 : 1.25
      onView(clampRef.current(c - (c - v[0]) * k, c + (v[1] - c) * k))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onView, M.left])

  const readout = useMemo(() => {
    if (!hover) return null
    return panes.map((p) => ({
      title: p.title,
      rows: p.lines.map((l) => ({ l, v: valueAt(l, hover.x) })).filter((r) => r.v != null),
    }))
  }, [hover, panes])
  const rows = readout?.reduce((n, p) => n + p.rows.length + 1, 0) ?? 0

  return (
    <div
      ref={ref}
      className="relative select-none"
      style={{ height }}
      onMouseMove={(e) => {
        const x = toX(e.clientX)
        const r = ref.current!.getBoundingClientRect()
        setHover({ x, px: e.clientX - r.left, py: e.clientY - r.top })
        if (drag) setDrag([drag[0], x])
      }}
      onMouseLeave={() => {
        setHover(null)
        setDrag(null)
      }}
      onMouseDown={(e) => {
        if (e.button !== 0) return
        const x = toX(e.clientX)
        setDrag([x, x])
      }}
      onMouseUp={() => {
        if (drag && Math.abs(drag[1] - drag[0]) > (view[1] - view[0]) / 200) onView(clamp(Math.min(...drag), Math.max(...drag)))
        setDrag(null)
      }}
      onDoubleClick={() => onView(null)}
    >
      <svg width={width} height={height} role="img" aria-label={panes.map((p) => p.title).join(', ')} style={{ display: 'block', overflow: 'visible' }}>
        <ChartSvg panes={panes} view={view} width={width} height={height} time={time} theme={theme} peaks={peaks} grid={grid} marks={marks} xLabel={xLabel} hoverX={drag ? null : (hover?.x ?? null)} drag={drag} />
      </svg>
      {hover && !drag && readout && rows > 0 && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-border bg-elevated px-2.5 py-1.5 text-[11px] shadow-lg"
          style={{
            left: hover.px > width * 0.62 ? undefined : hover.px + 14,
            right: hover.px > width * 0.62 ? width - hover.px + 14 : undefined,
            top: Math.max(4, Math.min(height - 24 - rows * 17, hover.py - 20)),
            maxWidth: 320,
          }}
        >
          <div className="mb-1 font-medium text-fg">{timeTitle(hover.x)}</div>
          {readout.map((p) =>
            p.rows.length ? (
              <div key={p.title} className="mb-0.5">
                <div className="text-muted">{p.title}</div>
                <table className="border-collapse tabular-nums">
                  <tbody>
                    {p.rows.slice(0, 8).map(({ l, v }) => (
                      <tr key={l.id}>
                        <td className="pr-3">
                          <svg width="14" height="4" aria-hidden className="mr-1.5 inline-block align-middle">
                            <line x1="0" y1="2" x2="14" y2="2" stroke={l.color} strokeWidth="2.5" strokeDasharray={l.dash ? '3 2' : undefined} />
                          </svg>
                          <span className="text-fg-soft">
                            {l.label}
                            {l.run ? <span className="text-muted"> · {l.run}</span> : null}
                          </span>
                        </td>
                        <td className="text-right text-fg">{fmtNum(v!)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {p.rows.length > 8 && <div className="text-muted">+{p.rows.length - 8} more</div>}
              </div>
            ) : null,
          )}
        </div>
      )}
    </div>
  )
}
