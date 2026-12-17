/**
 * The Profile drawing: ground with soil under it, pipes drawn by size, the water
 * column between the pipe and the hydraulic grade (that height is the pressure),
 * the low and high pressure limits as dashed lines with what crosses them shaded,
 * the grade's range over the run, pumps and valves with their state, node labels
 * along the top, a hover readout, and a band of numbers under it. One SVG, so the
 * picture export is what you see.
 */
import { useMemo, useState } from 'react'
import type { EpModel } from './inp'
import type { ProfilePoint } from './analysis'
import type { Callout, Segment } from './profileData'
import { fmt } from './colors'
import type { EnvelopePoint } from './surge'

export type BandRow = 'pressure' | 'grade' | 'size' | 'velocity' | 'headloss'
export const BAND_ROWS: [BandRow, string][] = [
  ['pressure', 'Pressure'],
  ['grade', 'Grade'],
  ['size', 'Pipe size'],
  ['velocity', 'Velocity'],
  ['headloss', 'Head loss'],
]

/** Length of water column per pressure unit, in the model's length unit. */
export function headPerPressure(unit: string): number {
  if (unit === 'psi') return 2.3067
  if (unit === 'kPa') return 0.10197
  return 1
}

const C = {
  soil: 'var(--ep-soil, #F1ECE2)',
  soilLine: 'var(--ep-soil-line, #E2D9C8)',
  ground: '#8B6B4A',
  pipe: '#46525A',
  water: '#4A90D2',
  hgl: 'var(--ep-hgl, #0B4F8A)',
  range: '#7D8B94',
  low: '#d2690f',
  high: '#7c3aed',
  ok: '#1e8a55',
  pump: '#c2410c',
  valve: '#15803d',
  grid: 'var(--color-border)',
  text: 'var(--color-fg)',
  muted: 'var(--color-muted)',
  bg: 'var(--color-elevated)',
}

/** Surge envelope colour (matches the Surge panel). */
const SURGE = '#ff4f00'

type Props = {
  model: EpModel
  points: ProfilePoint[]
  segs: Segment[]
  notes: Callout[]
  pressure: (node: string) => number | null
  width: number
  height: number
  us: boolean
  pressureUnit: string
  limits: { lowPressure: number; highPressure: number; highVelocity: number }
  timeLabel: string | null
  rows: BandRow[]
  hasResults: boolean
  /** A surge run's highest and lowest grade along the path (ft or m), and the vapour line. */
  surge?: { points: EnvelopePoint[]; label: string; vapour: number } | null
}

const ROW_H = 17
const LEFT = 118
const RIGHT = 18
const LABEL_ROWS = 2

export function ProfileChart(p: Props) {
  const { points, segs, notes, width: W, us, limits } = p
  const len = us ? 'ft' : 'm'
  const k = headPerPressure(p.pressureUnit)
  const bandH = p.rows.length ? p.rows.length * ROW_H + 10 : 0
  const top = 14 + LABEL_ROWS * 13 + 8
  const bottom = Math.max(top + 120, p.height - bandH - 40)
  const L = LEFT
  const R = Math.max(L + 50, W - RIGHT)
  const total = points.length ? points[points.length - 1].at || 1 : 1
  const sx = (at: number) => L + (at / total) * (R - L)

  // Vertical extent: ground, grade, range and the limit lines, padded a little.
  const yr = useMemo(() => {
    let lo = Infinity
    let hi = -Infinity
    for (const pt of points) {
      for (const v of [pt.ground, pt.head, pt.minHead, pt.maxHead]) if (v != null && Number.isFinite(v)) {
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      }
    }
    for (const e of p.surge?.points ?? []) {
      lo = Math.min(lo, e.hMin)
      hi = Math.max(hi, e.hMax)
    }
    if (!Number.isFinite(lo)) return [0, 1] as const
    const pad = Math.max(2, (hi - lo) * 0.06)
    return [lo - pad * 1.5, hi + pad] as const
  }, [points, p.surge])
  const sy = (v: number) => bottom - ((v - yr[0]) / (yr[1] - yr[0] || 1)) * (bottom - top)
  const step = niceStep(yr[1] - yr[0])
  const xStep = niceStep(total, Math.max(3, Math.floor((R - L) / 110)))

  const [hover, setHover] = useState<number | null>(null)
  const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v)
  const line = (get: (pt: ProfilePoint) => number | null | undefined) =>
    points
      .filter((pt) => ok(get(pt)))
      .map((pt) => `${sx(pt.at).toFixed(1)},${sy(get(pt)!).toFixed(1)}`)
      .join(' ')
  const withG = points.filter((pt) => ok(pt.ground))
  const withH = points.filter((pt) => ok(pt.ground) && ok(pt.head))
  const pClass = (v: number | null) => (v == null ? C.muted : v < limits.lowPressure ? C.low : v > limits.highPressure ? C.high : C.ok)

  // Where the grade crosses a limit line, the gap between them is shaded.
  const crossing = (limit: number, above: boolean) => {
    const polys: string[] = []
    for (let i = 0; i + 1 < withH.length; i++) {
      const a = withH[i]
      const b = withH[i + 1]
      if (a.at === b.at) continue
      const la = a.ground! + limit * k
      const lb = b.ground! + limit * k
      const da = above ? a.head! - la : la - a.head!
      const db = above ? b.head! - lb : lb - b.head!
      if (da <= 0 && db <= 0) continue
      let pts: [number, number][]
      if (da > 0 && db > 0) pts = [[a.at, a.head!], [b.at, b.head!], [b.at, lb], [a.at, la]]
      else {
        const t = da / (da - db)
        const xc = a.at + t * (b.at - a.at)
        const yc = la + t * (lb - la)
        pts = da > 0 ? [[a.at, a.head!], [xc, yc], [a.at, la]] : [[xc, yc], [b.at, b.head!], [b.at, lb]]
      }
      polys.push(pts.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(' '))
    }
    return polys
  }
  const overHigh = p.hasResults ? crossing(limits.highPressure, true) : []
  const underLow = p.hasResults ? crossing(limits.lowPressure, false) : []

  // Node labels along the top, in two rows, each in the first row where it fits.
  const labels = useMemo(() => {
    const ends = [-Infinity, -Infinity]
    const out: { x: number; row: number; id: string }[] = []
    const order = points.map((pt, i) => ({ pt, i })).sort((a, b) => (a.i === 0 || a.i === points.length - 1 ? -1 : 0) - (b.i === 0 || b.i === points.length - 1 ? -1 : 0))
    const placed = new Set<number>()
    for (const { pt, i } of order) {
      const x = sx(pt.at)
      const w = pt.node.length * 6.1 + 8
      for (let r = 0; r < LABEL_ROWS; r++) {
        if (x - w / 2 > ends[r] || (i === 0 && r === 0)) {
          ends[r] = x + w / 2
          out.push({ x, row: r, id: pt.node })
          placed.add(i)
          break
        }
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, W, total])

  const hp = hover != null ? points[hover] : null
  const hpPress = hp ? p.pressure(hp.node) : null
  const pick = (clientX: number, rect: DOMRect) => {
    const x = clientX - rect.left
    if (x < L - 8 || x > R + 8 || !points.length) return setHover(null)
    let best = 0
    for (let i = 1; i < points.length; i++) if (Math.abs(sx(points[i].at) - x) < Math.abs(sx(points[best].at) - x)) best = i
    setHover(best)
  }

  // Pump and valve chips sit above the grade, alternating sides so neighbours don't overlap.
  const chips = notes.map((n, i) => {
    const x = sx(n.at)
    const w = Math.max(n.text.length, n.detail.length) * 6.2 + 20
    const left = x + w + 14 > R ? x - w - 12 : x + 12
    const y = top + 36 + (i % 3) * 44
    return { n, x, w, left, y }
  })

  const bandTop = bottom + 40
  const rowY = (r: BandRow) => bandTop + p.rows.indexOf(r) * ROW_H
  const bandNodes = useMemo(() => {
    let last = -Infinity
    return points.filter((pt) => {
      const x = sx(pt.at)
      if (x - last < 30 || x - 14 < L) return false
      last = x
      return true
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, W, total])
  const bandSegs = segs.filter((s) => sx(s.x1) - sx(s.x0) >= 22)
  const vMax = Math.max(limits.highVelocity, ...segs.map((s) => s.velocity ?? 0))
  const hlLimit = 10

  const nodeKind = (id: string) => p.model.nodes.get(id)?.kind
  const pipeW = (d: number | null) => Math.max(2, Math.min(9, (d ?? (us ? 8 : 200)) / (us ? 2.4 : 60)))

  return (
    <svg
      width={W}
      height={p.height}
      className="block select-none"
      data-testid="epanet-profile-chart"
      fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
      onMouseMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
      onMouseLeave={() => setHover(null)}
      role="img"
      aria-label={points.length ? `Profile from ${points[0].node} to ${points[points.length - 1].node}` : 'Profile'}
    >
      <defs>
        <pattern id="ep-soil" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="9" height="9" fill={C.soil} />
          <line x1="0" y1="0" x2="0" y2="9" stroke={C.soilLine} strokeWidth="2" />
        </pattern>
        <pattern id="ep-high" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill={C.high} fillOpacity=".1" />
          <line x1="0" y1="0" x2="0" y2="6" stroke={C.high} strokeOpacity=".35" strokeWidth="1.4" />
        </pattern>
        <pattern id="ep-low" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill={C.low} fillOpacity=".12" />
          <line x1="0" y1="0" x2="0" y2="6" stroke={C.low} strokeOpacity=".45" strokeWidth="1.4" />
        </pattern>
        <linearGradient id="ep-wcol" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.water} stopOpacity=".30" />
          <stop offset="1" stopColor={C.water} stopOpacity=".10" />
        </linearGradient>
        <clipPath id="ep-plot">
          <rect x={L} y={top} width={R - L} height={bottom - top} />
        </clipPath>
      </defs>
      <rect x={L} y={top} width={R - L} height={bottom - top} fill={C.bg} />
      {ticks(yr[0], yr[1], step).map((v) => (
        <g key={`y${v}`}>
          <line x1={L} x2={R} y1={sy(v)} y2={sy(v)} stroke={C.grid} strokeWidth=".8" />
          <text x={L - 7} y={sy(v) + 3.5} textAnchor="end" fontSize="10.5" fill={C.muted}>
            {tickText(v, step)}
          </text>
        </g>
      ))}
      {ticks(0, total, xStep).map((v) => (
        <text key={`x${v}`} x={sx(v)} y={bottom + 15} textAnchor="middle" fontSize="10.5" fill={C.muted}>
          {tickText(v, xStep)}
        </text>
      ))}
      <text x={(L + R) / 2} y={bottom + 31} textAnchor="middle" fontSize="11" fill={C.muted}>
        Distance along the path ({len})
      </text>
      <text x={16} y={(top + bottom) / 2} transform={`rotate(-90 16 ${(top + bottom) / 2})`} textAnchor="middle" fontSize="11" fill={C.muted}>
        Elevation and grade ({len})
      </text>
      <g clipPath="url(#ep-plot)">
        {withG.length > 1 && <polygon points={`${line((pt) => pt.ground)} ${sx(withG[withG.length - 1].at)},${bottom} ${sx(withG[0].at)},${bottom}`} fill="url(#ep-soil)" />}
        {p.hasResults && points.some((pt) => ok(pt.maxHead)) && (
          <>
            <polygon points={`${line((pt) => pt.maxHead)} ${[...points].reverse().filter((pt) => ok(pt.minHead)).map((pt) => `${sx(pt.at).toFixed(1)},${sy(pt.minHead!).toFixed(1)}`).join(' ')}`} fill={C.hgl} fillOpacity=".07" data-part="range" />
            <polyline points={line((pt) => pt.maxHead)} fill="none" stroke={C.range} strokeWidth="1" strokeDasharray="5 3" />
            <polyline points={line((pt) => pt.minHead)} fill="none" stroke={C.range} strokeWidth="1" strokeDasharray="2 3" />
          </>
        )}
        {withH.length > 1 && (
          <polygon
            points={`${withH.map((pt) => `${sx(pt.at).toFixed(1)},${sy(pt.head!).toFixed(1)}`).join(' ')} ${[...withH].reverse().map((pt) => `${sx(pt.at).toFixed(1)},${sy(pt.ground!).toFixed(1)}`).join(' ')}`}
            fill="url(#ep-wcol)"
            data-part="water-column"
          />
        )}
        {overHigh.map((pts, i) => (
          <polygon key={`h${i}`} points={pts} fill="url(#ep-high)" data-part="over-high" />
        ))}
        {underLow.map((pts, i) => (
          <polygon key={`l${i}`} points={pts} fill="url(#ep-low)" data-part="under-low" />
        ))}
        {p.hasResults && withG.length > 1 && (
          <>
            <polyline points={line((pt) => (ok(pt.ground) ? pt.ground + limits.highPressure * k : null))} fill="none" stroke={C.high} strokeWidth="1.1" strokeDasharray="6 4" opacity=".8" />
            <polyline points={line((pt) => (ok(pt.ground) ? pt.ground + limits.lowPressure * k : null))} fill="none" stroke={C.low} strokeWidth="1.1" strokeDasharray="6 4" opacity=".85" />
          </>
        )}
        {segs.map((s) => {
          if (s.kind !== 'pipe' || s.x0 === s.x1) return null
          const a = points.find((pt) => pt.node === s.from)?.ground
          const b = points.find((pt) => pt.node === s.to)?.ground
          if (!ok(a) || !ok(b)) return null
          const w = pipeW(s.diameter)
          return <line key={`p${s.link}`} x1={sx(s.x0)} y1={sy(a) + w / 2 + 1} x2={sx(s.x1)} y2={sy(b) + w / 2 + 1} stroke={C.pipe} strokeWidth={w} strokeOpacity=".5" />
        })}
        {withG.length > 1 && <polyline points={line((pt) => pt.ground)} fill="none" stroke={C.ground} strokeWidth="1.6" strokeLinejoin="round" />}
        {withH.map((pt) => {
          const v = p.pressure(pt.node)
          return <line key={`s${pt.node}${pt.at}`} x1={sx(pt.at)} x2={sx(pt.at)} y1={sy(pt.ground!)} y2={sy(pt.head!)} stroke={pClass(v)} strokeOpacity=".22" />
        })}
        {p.surge && p.surge.points.length > 1 && (
          <g data-part="surge">
            <polygon
              points={`${p.surge.points.map((e) => `${sx(e.at).toFixed(1)},${sy(e.hMax).toFixed(1)}`).join(' ')} ${[...p.surge.points].reverse().map((e) => `${sx(e.at).toFixed(1)},${sy(e.hMin).toFixed(1)}`).join(' ')}`}
              fill={SURGE}
              fillOpacity=".08"
            />
            <polyline points={p.surge.points.map((e) => `${sx(e.at).toFixed(1)},${sy(e.hMax).toFixed(1)}`).join(' ')} fill="none" stroke={SURGE} strokeWidth="1.4" />
            <polyline points={p.surge.points.map((e) => `${sx(e.at).toFixed(1)},${sy(e.hMin).toFixed(1)}`).join(' ')} fill="none" stroke={SURGE} strokeWidth="1.4" />
            <polyline points={p.surge.points.map((e) => `${sx(e.at).toFixed(1)},${sy(e.ground + p.surge!.vapour).toFixed(1)}`).join(' ')} fill="none" stroke={C.low} strokeWidth="1" strokeDasharray="1 3" />
            <text x={R - 4} y={top + 12} textAnchor="end" fontSize="11" fill={SURGE}>
              Surge envelope: {p.surge.label}
            </text>
          </g>
        )}
        {points.some((pt) => ok(pt.head)) && <polyline points={line((pt) => pt.head)} fill="none" stroke={C.hgl} strokeWidth="2.6" strokeLinejoin="round" data-part="hgl" />}
        {points.map((pt) => ok(pt.head) && <circle key={`d${pt.node}${pt.at}`} cx={sx(pt.at)} cy={sy(pt.head)} r="2.4" fill={C.bg} stroke={C.hgl} strokeWidth="1.3" />)}
      </g>
      {points.map((pt) => {
        const kind = nodeKind(pt.node)
        if ((kind !== 'tank' && kind !== 'reservoir') || !ok(pt.ground)) return null
        const x = sx(pt.at)
        const yTop = sy(ok(pt.head) ? pt.head : pt.ground)
        const yBot = sy(pt.ground)
        return (
          <g key={`t${pt.node}`} data-part={kind}>
            <rect x={x - 8} y={Math.min(yTop, yBot - 10)} width="16" height={Math.max(10, yBot - yTop)} fill={C.water} fillOpacity=".35" stroke={C.hgl} strokeWidth="1.2" />
          </g>
        )
      })}
      {chips.map(({ n, x, w, left, y }) => {
        const color = n.kind === 'pump' ? C.pump : C.valve
        const seg = segs.find((s) => s.link === n.link)
        const a = seg ? points.find((pt) => pt.node === seg.from) : null
        const gy = a && ok(a.ground) ? sy(a.ground) - 8 : bottom - 10
        return (
          <g key={`c${n.link}`} data-part={`callout-${n.kind}`}>
            {n.kind === 'pump' ? (
              <g transform={`translate(${x},${gy})`}>
                <circle r="8" fill={C.bg} stroke={color} strokeWidth="1.6" strokeDasharray={n.on ? undefined : '2 2'} />
                <path d="M-3.5 3 L4.5 0 L-3.5 -3 Z" fill={n.on ? color : C.muted} />
              </g>
            ) : (
              <path transform={`translate(${x},${gy})`} d="M-7 -5 L0 0 L-7 5 Z M7 -5 L0 0 L7 5 Z" fill={n.on ? color : C.bg} stroke={color} strokeLinejoin="round" />
            )}
            <line x1={x} x2={x} y1={y + 6} y2={gy - 9} stroke={color} strokeWidth="1" strokeDasharray="3 3" opacity=".6" />
            <rect x={left} y={y - 14} width={w} height="34" rx="6" fill={C.bg} stroke={color} strokeOpacity=".55" />
            <text x={left + 9} y={y} fontSize="11.5" fontWeight="600" fill={color}>
              {n.text}
            </text>
            <text x={left + 9} y={y + 13} fontSize="10.5" fill={C.muted}>
              {n.detail}
            </text>
          </g>
        )
      })}
      {labels.map((lb) => (
        <g key={`n${lb.id}${lb.x}`}>
          <text x={lb.x} y={14 + lb.row * 13} textAnchor="middle" fontSize="10" fill={C.text} fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
            {lb.id}
          </text>
          <line x1={lb.x} x2={lb.x} y1={18 + lb.row * 13} y2={top} stroke={C.grid} />
        </g>
      ))}
      {p.timeLabel && (
        <text x={L + 8} y={bottom - 8} fontSize="11.5" fontWeight="600" fill={C.muted}>
          {p.timeLabel}
        </text>
      )}
      {p.hasResults && withG.length > 1 && (
        <>
          <text x={R - 6} y={sy(withG[withG.length - 1].ground! + limits.highPressure * k) - 5} textAnchor="end" fontSize="10.5" fill={C.high}>
            {limits.highPressure} {p.pressureUnit}
          </text>
          <text x={R - 6} y={sy(withG[withG.length - 1].ground! + limits.lowPressure * k) - 5} textAnchor="end" fontSize="10.5" fill={C.low}>
            {limits.lowPressure} {p.pressureUnit}
          </text>
        </>
      )}
      <rect x={L} y={top} width={R - L} height={bottom - top} fill="none" stroke={C.grid} />
      {hp && (
        <g pointerEvents="none" data-part="hover">
          <line x1={sx(hp.at)} x2={sx(hp.at)} y1={top} y2={bottom} stroke={C.hgl} strokeDasharray="3 3" />
          {ok(hp.head) && <circle cx={sx(hp.at)} cy={sy(hp.head)} r="4.5" fill={C.hgl} />}
          {ok(hp.ground) && <circle cx={sx(hp.at)} cy={sy(hp.ground)} r="3.5" fill={C.ground} />}
          {ok(hp.head) && ok(hp.ground) && hpPress != null && sy(hp.ground) - sy(hp.head) > 30 && (
            <g>
              <line x1={sx(hp.at) + 7} x2={sx(hp.at) + 7} y1={sy(hp.head) + 4} y2={sy(hp.ground) - 4} stroke={C.text} />
              <text x={sx(hp.at) + 13} y={(sy(hp.head) + sy(hp.ground)) / 2 + 4} fontSize="12" fontWeight="650" fill={C.text}>
                {fmt(hpPress)} {p.pressureUnit}
              </text>
            </g>
          )}
          {(() => {
            const bw = 224
            const x = sx(hp.at) + bw + 24 > R ? sx(hp.at) - bw - 18 : sx(hp.at) + 18
            const rows: [string, string][] = [
              ['Pressure', hpPress == null ? '—' : `${fmt(hpPress)} ${p.pressureUnit}`],
              ['Grade now', ok(hp.head) ? `${fmt(hp.head)} ${len}` : '—'],
              ['Ground', ok(hp.ground) ? `${fmt(hp.ground)} ${len}` : '—'],
              ['Grade over the run', ok(hp.minHead) && ok(hp.maxHead) ? `${fmt(hp.minHead)} – ${fmt(hp.maxHead)} ${len}` : '—'],
            ]
            return (
              <g transform={`translate(${x},${top + 8})`} data-testid="epanet-profile-readout">
                <rect width={bw} height="96" rx="8" fill={C.bg} stroke={C.grid} />
                <text x="11" y="19" fontSize="12" fontWeight="650" fill={C.text}>
                  {hp.node}
                </text>
                <text x={bw - 11} y="19" textAnchor="end" fontSize="10.5" fill={C.muted}>
                  {fmt(hp.at)} {len} along
                </text>
                {rows.map(([a, b], i) => (
                  <g key={a}>
                    <text x="11" y={38 + i * 15} fontSize="11" fill={C.muted}>
                      {a}
                    </text>
                    <text x={bw - 11} y={38 + i * 15} textAnchor="end" fontSize="11" fontWeight="500" fill={C.text}>
                      {b}
                    </text>
                  </g>
                ))}
              </g>
            )
          })()}
        </g>
      )}
      {p.rows.length > 0 && (
        <g data-testid="epanet-profile-band" fontSize="9.5">
          {p.rows.map((r) => {
            const unit = r === 'pressure' ? p.pressureUnit : r === 'grade' ? len : r === 'size' ? (us ? 'in' : 'mm') : r === 'velocity' ? (us ? 'ft/s' : 'm/s') : us ? 'ft/1000 ft' : 'm/km'
            return (
              <g key={r}>
                <text x={L - 6} y={rowY(r) + 12} textAnchor="end" fontSize="10.5" fill={C.muted}>
                  {BAND_ROWS.find((b) => b[0] === r)![1]} ({unit})
                </text>
                <line x1={L} x2={R} y1={rowY(r) + ROW_H} y2={rowY(r) + ROW_H} stroke={C.grid} strokeOpacity=".7" />
              </g>
            )
          })}
          {p.rows.includes('pressure') &&
            bandNodes.map((pt) => {
              const v = p.pressure(pt.node)
              if (v == null) return null
              const c = pClass(v)
              return (
                <g key={`bp${pt.node}${pt.at}`}>
                  <rect x={sx(pt.at) - 14} y={rowY('pressure') + 2} width="28" height="13" rx="3" fill={c} fillOpacity=".16" />
                  <text x={sx(pt.at)} y={rowY('pressure') + 12} textAnchor="middle" fontWeight="600" fill={c}>
                    {Math.round(v)}
                  </text>
                </g>
              )
            })}
          {p.rows.includes('grade') &&
            bandNodes.map(
              (pt) =>
                ok(pt.head) && (
                  <text key={`bg${pt.node}${pt.at}`} x={sx(pt.at)} y={rowY('grade') + 12} textAnchor="middle" fill={C.text}>
                    {Math.round(pt.head)}
                  </text>
                ),
            )}
          {bandSegs.map((s) => {
            const x0 = sx(s.x0)
            const x1 = sx(s.x1)
            const xm = (x0 + x1) / 2
            const hl = s.kind === 'pipe' ? s.headloss : null
            return (
              <g key={`bs${s.link}`}>
                {p.rows.includes('size') && (
                  <text x={xm} y={rowY('size') + 12} textAnchor="middle" fill={s.kind === 'pipe' ? C.text : s.kind === 'pump' ? C.pump : C.valve}>
                    {s.kind === 'pipe' ? (s.diameter == null ? '—' : Number(s.diameter.toPrecision(4))) : s.kind}
                  </text>
                )}
                {p.rows.includes('velocity') && s.velocity != null && (
                  <>
                    <rect x={x0 + 1} y={rowY('velocity') + 2} width={Math.max(1, x1 - x0 - 2)} height="13" fill={s.velocity > limits.highVelocity ? '#c9362e' : C.water} fillOpacity={0.08 + Math.min(1, s.velocity / vMax) * 0.45} />
                    <text x={xm} y={rowY('velocity') + 12} textAnchor="middle" fill={C.text}>
                      {fmtBand(s.velocity)}
                    </text>
                  </>
                )}
                {p.rows.includes('headloss') && hl != null && (
                  <>
                    <rect x={x0 + 1} y={rowY('headloss') + 2} width={Math.max(1, x1 - x0 - 2)} height="13" fill={hl > hlLimit ? '#c9362e' : '#0F766E'} fillOpacity={0.06 + Math.min(1, hl / hlLimit) * 0.38} />
                    <text x={xm} y={rowY('headloss') + 12} textAnchor="middle" fill={C.text}>
                      {fmtBand(hl)}
                    </text>
                  </>
                )}
              </g>
            )
          })}
        </g>
      )}
    </svg>
  )
}

const fmtBand = (v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1))

function niceStep(span: number, target = 6) {
  if (!(span > 0)) return 1
  const raw = span / target
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}
function ticks(min: number, max: number, step: number) {
  const out: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toFixed(10)))
  return out
}
function tickText(v: number, step: number) {
  const d = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)))
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}

/** The legend under the drawing, as plain HTML. */
export function ProfileLegend({ hasResults, limits, unit }: { hasResults: boolean; limits: { lowPressure: number; highPressure: number }; unit: string }) {
  const sw = (el: React.ReactNode, label: string) => (
    <span className="inline-flex items-center gap-1.5" key={label}>
      <svg width="18" height="10" aria-hidden>
        {el}
      </svg>
      {label}
    </span>
  )
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-1 pt-1.5 text-[11.5px] text-fg-soft" data-testid="epanet-profile-legend">
      {hasResults && sw(<line x1="0" y1="5" x2="18" y2="5" stroke="#0B4F8A" strokeWidth="2.4" />, 'Hydraulic grade now')}
      {hasResults && sw(<rect width="18" height="10" fill="#0B4F8A" fillOpacity=".12" stroke="#7D8B94" strokeDasharray="3 2" />, 'Range over the run')}
      {hasResults && sw(<rect width="18" height="10" fill="#4A90D2" fillOpacity=".3" />, 'Pressure: water above the pipe')}
      {hasResults && sw(<line x1="0" y1="5" x2="18" y2="5" stroke="#d2690f" strokeWidth="1.4" strokeDasharray="5 3" />, `${limits.lowPressure} ${unit}`)}
      {hasResults && sw(<line x1="0" y1="5" x2="18" y2="5" stroke="#7c3aed" strokeWidth="1.4" strokeDasharray="5 3" />, `${limits.highPressure} ${unit}`)}
      {sw(<line x1="0" y1="5" x2="18" y2="5" stroke="#8B6B4A" strokeWidth="2" />, 'Ground')}
      {sw(<rect y="2" width="18" height="6" fill="#46525A" fillOpacity=".5" />, 'Pipe, drawn by size')}
      <span className="ml-auto text-muted">Hover for values · right-click a node on the map: Profile from here</span>
    </div>
  )
}
