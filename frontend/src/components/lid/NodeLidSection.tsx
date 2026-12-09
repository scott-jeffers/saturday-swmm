/**
 * Section drawing of a storage-node (NODE) LID: the ordered layer stack drawn to
 * scale (thin layers enlarged to stay legible), ponding on top, the native-soil
 * bottom, layer numbers as OpenSWMM counts them, and, when given, the links
 * that leave the cell at their heights. Shares textures with LidSection.
 */
import { useId } from 'react'
import { NODE_LAYER_LABEL, physicalLayers, type LidDesign, type NodeLayerKind } from '../../lib/lid'
import { Frame, Patterns, Planting, Ripples, WaterMark } from './LidSection'

export type NodeOutletMark = { link: string; height: number; anchored: boolean }

type Props = {
  design: LidDesign
  us: boolean
  /** Index into design.nodeLayers. */
  active: number | null
  onPick: (i: number) => void
  /** Links leaving the cell, with their heights above the invert in ft or m. */
  outlets?: NodeOutletMark[]
  /** Replaces "Click a layer to edit it" where the drawing is read-only. */
  caption?: string
}

const W = 350
const H = 272
const X0 = 22
const X1 = 204
const DX = 218
const LX = 230
const TOP = 30
const BOTTOM = 226
const MIN_H = 24

const FILL: Record<NodeLayerKind, string> = { SURFACE: 'water', MEDIA: 'soil', AGGREGATE: 'gravel', BOTTOM: 'earth' }

export function NodeLidSection({ design, us, active, onPick, outlets = [], caption: note }: Props) {
  const id = useId().replace(/:/g, '')
  const u = us ? 'in' : 'mm'
  const per = us ? 12 : 1000
  const phys = physicalLayers(design)
  const bottom = (design.nodeLayers ?? []).findIndex((l) => l.kind === 'BOTTOM')
  const bottomLayer = bottom >= 0 ? design.nodeLayers![bottom]! : null
  const thick = phys.map((p) => Math.max(Number(p.layer.values[0]) || 0, 0))
  const total = thick.reduce((a, b) => a + b, 0) || 1
  const avail = BOTTOM - TOP
  const raw = thick.map((t) => Math.max(MIN_H, (t / total) * avail))
  const k = Math.min(1, avail / (raw.reduce((a, b) => a + b, 0) || 1))
  const hs = raw.map((h) => h * k)
  let y = BOTTOM - hs.reduce((a, b) => a + b, 0)
  const bands = phys.map((p, i) => {
    const b = { ...p, y0: y, y1: y + hs[i]!, t: thick[i]! }
    y += hs[i]!
    return b
  })
  const floor = y
  const surf = bands.find((b) => b.layer.kind === 'SURFACE')
  const firstPorous = bands.find((b) => b.layer.kind !== 'SURFACE')
  const seep = bottomLayer ? Number(bottomLayer.values[0]) || 0 : 0

  // Map a height above the invert (ft or m) to a y in the drawing, through the layer it falls in.
  const yAt = (h: number) => {
    let z = 0
    for (let i = bands.length - 1; i >= 0; i--) {
      const b = bands[i]!
      const t = b.t / per
      if (h <= z + t + 1e-9 || i === 0) return b.y1 - (t > 0 ? Math.min(1, Math.max(0, (h - z) / t)) : 0) * (b.y1 - b.y0)
      z += t
    }
    return floor
  }

  const caption = (
    <>
      <span>{note ?? 'Click a layer to edit it'}</span>
      <span className="shrink-0">
        {phys.length} layer{phys.length === 1 ? '' : 's'} · {total.toLocaleString('en-US', { maximumFractionDigits: 2 })} {u} total
      </span>
    </>
  )

  return (
    <Frame caption={caption}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Section through ${design.name}`}>
        <Patterns id={id} />
        <rect x={X0 - 14} y={0} width={X1 - X0 + 28} height={floor} fill={`url(#${id}-sky)`} />
        {/* native ground and its boundary */}
        <g onClick={() => bottom >= 0 && onPick(bottom)} className={bottom >= 0 ? 'cursor-pointer' : undefined}>
          <rect x={X0 - 14} y={floor} width={X1 - X0 + 28} height={H - floor - 18} fill={`url(#${id}-earth)`} />
          {active === bottom && bottom >= 0 && <rect x={X0 - 14} y={floor} width={X1 - X0 + 28} height={H - floor - 18} fill="var(--color-accent)" fillOpacity="0.1" stroke="var(--color-accent)" strokeWidth="1.8" />}
          <text x={X0 - 12} y={H - 6} fontSize="10.5" letterSpacing="0.05em" fill={active === bottom && bottom >= 0 ? 'var(--color-accent)' : 'var(--color-muted)'}>
            {bottomLayer ? (seep > 0 ? `NATIVE SOIL · SEEPAGE ${bottomLayer.values[0]} ${u}/hr` : 'SEALED BOTTOM') : 'NATIVE SOIL (NO BOTTOM ROW)'}
          </text>
        </g>
        <line x1={X0 - 14} y1={floor} x2={X1 + 14} y2={floor} stroke="currentColor" strokeWidth="1.2" />
        {seep > 0 && (
          <g stroke="#7cc4ee" strokeWidth="1.1" fill="#7cc4ee" opacity="0.85">
            {[62, 112, 162].map((x) => (
              <g key={x}>
                <line x1={x} y1={floor + 4} x2={x} y2={floor + 16} />
                <path d={`M${x - 2.5} ${floor + 13} L${x} ${floor + 18} L${x + 2.5} ${floor + 13}Z`} stroke="none" />
              </g>
            ))}
          </g>
        )}

        {bands.map((b) => {
          const on = active === b.index
          const h = b.y1 - b.y0
          if (b.layer.kind === 'SURFACE') {
            return (
              <g key={b.index} onClick={() => onPick(b.index)} className="cursor-pointer">
                <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="transparent" />
                <rect x={X0 + 1} y={b.y0 + 6} width={X1 - X0 - 2} height={h - 6} fill={`url(#${id}-water)`} />
                <Ripples x0={X0 + 2} x1={X1 - 2} y={b.y0 + 6} />
                <WaterMark x={X1 - 22} y={b.y0 + 6} />
                <path d={`M${X0 - 14} ${b.y1} H${X0 - 8} L${X0} ${b.y0} V${b.y1}`} fill={`url(#${id}-earth)`} stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.6" />
                <path d={`M${X1 + 14} ${b.y1} H${X1 + 8} L${X1} ${b.y0} V${b.y1}`} fill={`url(#${id}-earth)`} stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.6" />
                {on && <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="var(--color-accent)" fillOpacity="0.06" stroke="var(--color-accent)" strokeWidth="1.8" />}
              </g>
            )
          }
          return (
            <g key={b.index} onClick={() => onPick(b.index)} className="cursor-pointer">
              <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill={`url(#${id}-${FILL[b.layer.kind]})`} stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.55" />
              {on && <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="var(--color-accent)" fillOpacity="0.08" stroke="var(--color-accent)" strokeWidth="1.8" />}
              {/* layer number badge */}
              <g pointerEvents="none">
                <circle cx={X0 + 11} cy={b.y0 + 11} r="7.5" fill="var(--color-surface)" opacity="0.85" />
                <text x={X0 + 11} y={b.y0 + 14.5} textAnchor="middle" fontSize="10" fontWeight={600} fill="currentColor">
                  {b.n}
                </text>
              </g>
            </g>
          )
        })}
        {surf && (
          <g pointerEvents="none">
            <circle cx={X0 + 11} cy={surf.y0 + 16} r="7.5" fill="var(--color-surface)" opacity="0.85" />
            <text x={X0 + 11} y={surf.y0 + 19.5} textAnchor="middle" fontSize="10" fontWeight={600} fill="currentColor">
              {surf.n}
            </text>
          </g>
        )}
        {firstPorous && <path d={`M${X0} ${surf ? surf.y1 : firstPorous.y0} V${floor} M${X1} ${surf ? surf.y1 : firstPorous.y0} V${floor}`} stroke="currentColor" strokeWidth="1.4" />}
        {firstPorous && firstPorous.layer.kind === 'MEDIA' && Number(surf?.layer.values[1]) > 0 && (
          <Planting type="BC" x0={X0} x1={X1} y={firstPorous.y0} depth={firstPorous.y1 - firstPorous.y0} />
        )}

        {/* links leaving the cell, at their heights */}
        {outlets.map((o, i) => {
          const oy = yAt(o.height)
          return (
            <g key={o.link} pointerEvents="none">
              <line x1={X1 - 30} y1={oy} x2={X1 + 12} y2={oy} stroke="#cfd3d8" strokeWidth="3" />
              <path d={`M${X1 + 6} ${oy} h8 m-3 -3 l3 3 l-3 3`} stroke="#7cc4ee" strokeWidth="1.1" fill="none" />
              <circle cx={X1 - 30} cy={oy} r="4" fill="#1f2328" stroke={o.anchored ? 'var(--color-accent)' : '#cfd3d8'} strokeWidth="1.4" />
              <text x={X1 - 38} y={oy + 3.5 - (i % 2 ? 0 : 0)} textAnchor="end" fontSize="10" style={{ paintOrder: 'stroke', stroke: 'var(--color-surface)', strokeWidth: 3 }} fill="currentColor">
                {o.link}
              </text>
            </g>
          )
        })}

        {/* dimension chain */}
        <line x1={DX} y1={bands[0]?.y0 ?? floor} x2={DX} y2={floor} stroke="currentColor" strokeWidth="0.8" opacity="0.7" />
        {[...bands.map((b) => b.y0), floor].map((yy, i) => (
          <g key={i} stroke="currentColor" strokeWidth="0.8" opacity="0.7">
            <line x1={DX - 6} y1={yy} x2={DX + 4} y2={yy} />
            <line x1={DX - 3} y1={yy + 3} x2={DX + 3} y2={yy - 3} strokeWidth="1.2" />
          </g>
        ))}
        {bands.map((b) => {
          const mid = (b.y0 + b.y1) / 2
          const on = active === b.index
          return (
            <g key={b.index} onClick={() => onPick(b.index)} className="cursor-pointer">
              <rect x={DX + 6} y={b.y0} width={W - DX - 8} height={b.y1 - b.y0} fill="transparent" />
              <text x={LX} y={mid - 2} fontSize="10.5" letterSpacing="0.05em" fill={on ? 'var(--color-accent)' : 'var(--color-muted)'} fontWeight={on ? 600 : 500}>
                {b.n}. {(b.layer.kind === 'SURFACE' ? 'Ponding' : NODE_LAYER_LABEL[b.layer.kind]).toUpperCase()}
              </text>
              <text x={LX} y={mid + 12} fontSize="13" fill={on ? 'var(--color-accent)' : 'currentColor'} className="tabular-nums">
                {b.layer.values[0] || '0'} {u}
              </text>
            </g>
          )
        })}
      </svg>
    </Frame>
  )
}
