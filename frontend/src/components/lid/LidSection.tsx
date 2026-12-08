/**
 * A technical section drawing of an LID design, in the manner of an
 * engineering detail: hatched layers drawn to scale (thin layers enlarged to
 * stay legible), a dimension chain with each layer's thickness, the underdrain
 * at its offset, and the native soil or roof deck below. Linework follows the
 * text colour, so it reads in light and dark themes. Click a layer to edit it.
 */
import { useId, type ReactNode } from 'react'
import { LAYER_LABEL, type LidDesign, type LidLayer } from '../../lib/lid'

type Props = { design: LidDesign; us: boolean; active: LidLayer | null; onPick: (l: LidLayer) => void }

const W = 350
const H = 272
const X0 = 22 // section left
const X1 = 204 // section right
const DX = 218 // dimension line
const LX = 230 // labels
const TOP = 30
const BOTTOM = 226 // top of native ground
const MIN_H = 26

const TINT = {
  water: 'rgba(56,152,214,0.16)',
  soil: 'rgba(150,118,84,0.20)',
  gravel: 'rgba(148,152,160,0.12)',
  pave: 'rgba(148,152,160,0.22)',
  mat: 'rgba(110,120,135,0.22)',
}

const num = (v: string | undefined) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const fmt = (v: string | undefined) => (v == null || v === '' ? '0' : v)

/** Hatch patterns, keyed by an id prefix so two drawings on a page don't clash. */
function Patterns({ id }: { id: string }) {
  return (
    <defs>
      {/* Engineered soil: stipple */}
      <pattern id={`${id}-soil`} width="9" height="9" patternUnits="userSpaceOnUse">
        <rect width="9" height="9" fill={TINT.soil} />
        <circle cx="2" cy="2.5" r="0.7" fill="currentColor" opacity="0.55" />
        <circle cx="6.5" cy="6" r="0.6" fill="currentColor" opacity="0.45" />
        <path d="M5 1.5h1.6M1 7h1.4" stroke="currentColor" strokeWidth="0.6" opacity="0.4" />
      </pattern>
      {/* Aggregate: open stones */}
      <pattern id={`${id}-gravel`} width="16" height="12" patternUnits="userSpaceOnUse">
        <rect width="16" height="12" fill={TINT.gravel} />
        <ellipse cx="4" cy="3.5" rx="2.6" ry="2" fill="none" stroke="currentColor" strokeWidth="0.7" opacity="0.55" />
        <ellipse cx="12" cy="8.5" rx="2.2" ry="1.7" fill="none" stroke="currentColor" strokeWidth="0.7" opacity="0.55" />
        <ellipse cx="11" cy="2.5" rx="1.2" ry="1" fill="none" stroke="currentColor" strokeWidth="0.6" opacity="0.45" />
        <ellipse cx="3.5" cy="9.5" rx="1.3" ry="1" fill="none" stroke="currentColor" strokeWidth="0.6" opacity="0.45" />
      </pattern>
      {/* Porous pavers */}
      <pattern id={`${id}-pave`} width="22" height="10" patternUnits="userSpaceOnUse">
        <rect width="22" height="10" fill={TINT.pave} />
        <path d="M0 0.5H22M0 5.5H22M11 0.5V5.5M0 5.5V10M22 5.5V10" stroke="currentColor" strokeWidth="0.7" opacity="0.5" fill="none" />
      </pattern>
      {/* Drainage mat: dimpled sheet */}
      <pattern id={`${id}-mat`} width="10" height="8" patternUnits="userSpaceOnUse">
        <rect width="10" height="8" fill={TINT.mat} />
        <path d="M0 6 L2.5 2 L5 6 L7.5 2 L10 6" stroke="currentColor" strokeWidth="0.7" fill="none" opacity="0.55" />
      </pattern>
      {/* Native soil: earth hatch */}
      <pattern id={`${id}-earth`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <path d="M0 0V8" stroke="currentColor" strokeWidth="0.7" opacity="0.35" />
      </pattern>
      {/* Concrete roof deck */}
      <pattern id={`${id}-deck`} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <path d="M0 0V10" stroke="currentColor" strokeWidth="0.6" opacity="0.35" />
        <circle cx="5" cy="5" r="0.6" fill="currentColor" opacity="0.4" />
      </pattern>
    </defs>
  )
}

/** Vertical dimension chain: ticks at every boundary, a label and value per segment. */
function DimChain({ segs, active, onPick }: { segs: { l: LidLayer; y0: number; y1: number; name: string; value: string }[]; active: LidLayer | null; onPick: (l: LidLayer) => void }) {
  if (!segs.length) return null
  const ys = [segs[0]!.y0, ...segs.map((s) => s.y1)]
  return (
    <g>
      <line x1={DX} y1={ys[0]} x2={DX} y2={ys[ys.length - 1]} stroke="currentColor" strokeWidth="0.8" opacity="0.7" />
      {ys.map((y, i) => (
        <g key={i} stroke="currentColor" strokeWidth="0.8" opacity="0.7">
          <line x1={DX - 6} y1={y} x2={DX + 4} y2={y} />
          <line x1={DX - 3} y1={y + 3} x2={DX + 3} y2={y - 3} strokeWidth="1.2" />
        </g>
      ))}
      {segs.map((s) => {
        const mid = (s.y0 + s.y1) / 2
        const on = active === s.l
        return (
          <g key={s.l} onClick={() => onPick(s.l)} className="cursor-pointer">
            <rect x={DX + 6} y={s.y0} width={W - DX - 8} height={s.y1 - s.y0} fill="transparent" />
            <text x={LX} y={mid - 2} fontSize="10.5" letterSpacing="0.05em" fill={on ? 'var(--color-accent)' : 'var(--color-muted)'} fontWeight={on ? 600 : 500}>
              {s.name.toUpperCase()}
            </text>
            <text x={LX} y={mid + 12} fontSize="13" fill={on ? 'var(--color-accent)' : 'currentColor'} className="tabular-nums">
              {s.value}
            </text>
          </g>
        )
      })}
    </g>
  )
}

/** Small "▽" water-level symbol with the two short lines under it. */
const WaterMark = ({ x, y }: { x: number; y: number }) => (
  <g stroke="rgb(56,152,214)" fill="none" strokeWidth="0.9">
    <path d={`M${x - 5} ${y - 7} L${x + 5} ${y - 7} L${x} ${y - 1} Z`} />
    <path d={`M${x - 4} ${y + 2.5} H${x + 4} M${x - 2} ${y + 5} H${x + 2}`} />
  </g>
)

/** Thin plant symbols along the top of the media. */
const Plants = ({ y }: { y: number }) => (
  <g stroke="rgb(98,140,92)" strokeWidth="0.9" fill="none" strokeLinecap="round" opacity="0.9">
    {[44, 82, 120, 158, 190].map((x) => (
      <path key={x} d={`M${x} ${y} l-3 -7 M${x} ${y} l0 -9 M${x} ${y} l3 -7`} />
    ))}
  </g>
)

/** Perforated underdrain pipe in section, with its outlet run to the side. */
function Pipe({ x, y, on, active, onPick }: { x: number; y: number; on: boolean; active: boolean; onPick: () => void }) {
  return (
    <g onClick={onPick} className="cursor-pointer">
      <line x1={x + 7} y1={y} x2={X1 + 8} y2={y} stroke="currentColor" strokeWidth="0.9" strokeDasharray={on ? undefined : '3 2'} opacity="0.75" />
      <circle cx={x} cy={y} r="7" fill="var(--color-elevated)" stroke={active ? 'var(--color-accent)' : 'currentColor'} strokeWidth={active ? 2 : 1.1} />
      <circle cx={x} cy={y} r="4.6" fill="none" stroke="currentColor" strokeWidth="0.6" strokeDasharray="1.2 1.6" opacity="0.8" />
    </g>
  )
}

const Frame = ({ children, caption }: { children: ReactNode; caption: ReactNode }) => (
  <figure className="m-0 rounded-xl border border-border bg-surface p-3 text-fg-soft">
    {children}
    <figcaption className="mt-1 flex justify-between gap-2 text-[11px] text-muted">{caption}</figcaption>
  </figure>
)

export function LidSection({ design, us, active, onPick }: Props) {
  const id = useId().replace(/:/g, '')
  const u = us ? 'in' : 'mm'
  const L = design.layers
  const drain = L.DRAIN
  const drainOn = Boolean(drain && num(drain[0]) > 0)
  const caption = (
    <>
      <span>Click a layer to edit it</span>
      {drain && design.type !== 'RD' && <span>{drainOn ? 'Underdrain flowing' : 'Underdrain closed (coefficient 0)'}</span>}
    </>
  )

  if (design.type === 'RB') return <Frame caption={caption}><Barrel design={design} u={u} id={id} active={active} onPick={onPick} /></Frame>
  if (design.type === 'RD') return <Frame caption={<span>Click the roof or the downspout to edit it</span>}><Rooftop design={design} u={u} id={id} active={active} onPick={onPick} /></Frame>
  if (design.type === 'VS') return <Frame caption={caption}><Swale design={design} u={u} id={id} active={active} onPick={onPick} /></Frame>

  // Layered section: ponding, then media from the top down.
  const order = (['SURFACE', 'PAVEMENT', 'SOIL', 'STORAGE', 'DRAINMAT'] as const).filter((l) => L[l])
  const thick = order.map((l) => Math.max(num(L[l]?.[0]), 0))
  const total = thick.reduce((a, b) => a + b, 0) || 1
  const avail = BOTTOM - TOP
  const raw = thick.map((t) => Math.max(MIN_H, (t / total) * avail))
  const k = Math.min(1, avail / raw.reduce((a, b) => a + b, 0))
  const hs = raw.map((h) => h * k)
  let y = BOTTOM - hs.reduce((a, b) => a + b, 0)
  const bands = order.map((l, i) => {
    const b = { l, y0: y, y1: y + hs[i]! }
    y += hs[i]!
    return b
  })
  const bottom = y
  const media = bands.find((b) => b.l !== 'SURFACE')
  const surf = bands.find((b) => b.l === 'SURFACE')
  const fill: Partial<Record<LidLayer, string>> = { PAVEMENT: 'pave', SOIL: 'soil', STORAGE: 'gravel', DRAINMAT: 'mat' }
  const roof = design.type === 'GR'
  const plants = roof || ['BC', 'RG'].includes(design.type) || num(L.SURFACE?.[1]) > 0
  const store = bands.find((b) => b.l === 'STORAGE')
  const offset = num(drain?.[2])
  const storeT = num(L.STORAGE?.[0])
  const pipeY = store ? store.y1 - Math.min(store.y1 - store.y0 - 8, Math.max(8, storeT > 0 ? (offset / storeT) * (store.y1 - store.y0) : 8)) : bottom - 8
  const seep = num(L.STORAGE?.[2]) > 0 || (!L.STORAGE && num(L.SOIL?.[4]) > 0 && !roof)

  const segs = bands.map((b) => ({
    l: b.l,
    y0: b.y0,
    y1: b.y1,
    name: b.l === 'SURFACE' ? 'Ponding (berm)' : LAYER_LABEL[b.l],
    value: `${fmt(L[b.l]?.[0])} ${u}`,
  }))

  return (
    <Frame caption={caption}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Section through ${design.name}`}>
        <Patterns id={id} />
        {/* below the section: native soil, or the roof deck for a green roof */}
        <rect x={X0 - 14} y={bottom} width={X1 - X0 + 28} height={roof ? 14 : H - bottom - 18} fill={`url(#${id}-${roof ? 'deck' : 'earth'})`} />
        <line x1={X0 - 14} y1={bottom} x2={X1 + 14} y2={bottom} stroke="currentColor" strokeWidth="1.2" />
        {roof && <line x1={X0 - 14} y1={bottom + 14} x2={X1 + 14} y2={bottom + 14} stroke="currentColor" strokeWidth="0.8" opacity="0.7" />}
        <text x={X0 - 12} y={roof ? bottom + 26 : H - 8} fontSize="10.5" letterSpacing="0.05em" fill="var(--color-muted)">
          {roof ? 'ROOF DECK' : seep ? `NATIVE SOIL · SEEPAGE ${fmt(L.STORAGE?.[2] ?? L.SOIL?.[4])} ${u}/hr` : 'NATIVE SOIL'}
        </text>
        {seep && (
          <g stroke="currentColor" strokeWidth="0.9" fill="currentColor" opacity="0.6">
            {[62, 112, 162].map((x) => (
              <g key={x}>
                <line x1={x} y1={bottom + 4} x2={x} y2={bottom + 16} />
                <path d={`M${x - 2.5} ${bottom + 13} L${x} ${bottom + 18} L${x + 2.5} ${bottom + 13}Z`} stroke="none" />
              </g>
            ))}
          </g>
        )}

        {bands.map((b) => {
          const on = active === b.l
          const h = b.y1 - b.y0
          if (b.l === 'SURFACE') {
            // Ponding zone: berms either side, water to the berm height.
            return (
              <g key={b.l} onClick={() => onPick(b.l)} className="cursor-pointer">
                <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="transparent" />
                <rect x={X0 + 1} y={b.y0 + 6} width={X1 - X0 - 2} height={h - 6} fill={TINT.water} />
                <line x1={X0 + 1} y1={b.y0 + 6} x2={X1 - 1} y2={b.y0 + 6} stroke="rgb(56,152,214)" strokeWidth="0.9" strokeDasharray="4 3" />
                <WaterMark x={X1 - 22} y={b.y0 + 6} />
                <path d={`M${X0 - 14} ${b.y1} H${X0 - 8} L${X0} ${b.y0} V${b.y1}`} fill={`url(#${id}-earth)`} stroke="currentColor" strokeWidth="1" />
                <path d={`M${X1 + 14} ${b.y1} H${X1 + 8} L${X1} ${b.y0} V${b.y1}`} fill={`url(#${id}-earth)`} stroke="currentColor" strokeWidth="1" />
                {on && <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="var(--color-accent)" fillOpacity="0.08" stroke="var(--color-accent)" strokeWidth="1.6" />}
              </g>
            )
          }
          return (
            <g key={b.l} onClick={() => onPick(b.l)} className="cursor-pointer">
              <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill={`url(#${id}-${fill[b.l]})`} stroke="currentColor" strokeWidth="1" />
              {on && <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="var(--color-accent)" fillOpacity="0.1" stroke="var(--color-accent)" strokeWidth="1.6" />}
            </g>
          )
        })}
        {/* side walls of the excavation */}
        {media && <path d={`M${X0} ${surf ? surf.y1 : media.y0} V${bottom} M${X1} ${surf ? surf.y1 : media.y0} V${bottom}`} stroke="currentColor" strokeWidth="1.4" />}
        {plants && media && <Plants y={media.y0} />}
        {drain && <Pipe x={X1 - 28} y={pipeY} on={drainOn} active={active === 'DRAIN'} onPick={() => onPick('DRAIN')} />}
        {drain && (
          <text x={X1 - 40} y={pipeY + 3.5} textAnchor="end" fontSize="10.5" fill="currentColor" onClick={() => onPick('DRAIN')} className="cursor-pointer">
            <tspan fill={active === 'DRAIN' ? 'var(--color-accent)' : 'currentColor'} style={{ paintOrder: 'stroke', stroke: 'var(--color-surface)', strokeWidth: 3 }}>
              underdrain +{fmt(drain[2])} {u}
            </tspan>
          </text>
        )}
        <DimChain segs={segs} active={active} onPick={onPick} />
      </svg>
    </Frame>
  )
}

/* ------------------------------------------------------------ rain barrel */

function Barrel({ design, u, id, active, onPick }: { design: LidDesign; u: string; id: string; active: LidLayer | null; onPick: (l: LidLayer) => void }) {
  const hT = num(design.layers.STORAGE?.[0]) || 1
  const drain = design.layers.DRAIN
  const off = num(drain?.[2])
  const x0 = 70
  const x1 = 150
  const top = 44
  const bot = BOTTOM - 12
  const oy = bot - Math.min(bot - top - 10, Math.max(6, (off / hT) * (bot - top)))
  const on = active === 'STORAGE'
  const covered = (design.layers.STORAGE?.[4] ?? 'YES').toUpperCase() !== 'NO'
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Elevation of ${design.name}`}>
      <Patterns id={id} />
      <rect x={20} y={BOTTOM} width={190} height={H - BOTTOM - 18} fill={`url(#${id}-earth)`} />
      <line x1={20} y1={BOTTOM} x2={210} y2={BOTTOM} stroke="currentColor" strokeWidth="1.2" />
      {/* stand */}
      <rect x={x0 + 6} y={bot} width={x1 - x0 - 12} height={BOTTOM - bot} fill="none" stroke="currentColor" strokeWidth="0.9" />
      {/* downspout into the lid */}
      <path d={`M${x0 + 18} 8 V${top - 2}`} stroke="currentColor" strokeWidth="5" opacity="0.35" />
      <path d={`M${x0 + 15.5} 8 V${top - 2} M${x0 + 20.5} 8 V${top - 2}`} stroke="currentColor" strokeWidth="0.9" />
      <g onClick={() => onPick('STORAGE')} className="cursor-pointer">
        <rect x={x0} y={top} width={x1 - x0} height={bot - top} rx="6" fill="transparent" stroke={on ? 'var(--color-accent)' : 'currentColor'} strokeWidth={on ? 2 : 1.3} />
        <rect x={x0 + 1.5} y={top + (bot - top) * 0.4} width={x1 - x0 - 3} height={(bot - top) * 0.6 - 1.5} rx="5" fill={TINT.water} />
        <line x1={x0 + 2} y1={top + (bot - top) * 0.4} x2={x1 - 2} y2={top + (bot - top) * 0.4} stroke="rgb(56,152,214)" strokeWidth="0.9" strokeDasharray="4 3" />
        <WaterMark x={x1 - 16} y={top + (bot - top) * 0.4} />
        {covered && <line x1={x0 - 3} y1={top} x2={x1 + 3} y2={top} stroke="currentColor" strokeWidth="2" />}
      </g>
      {drain && (
        <g onClick={() => onPick('DRAIN')} className="cursor-pointer">
          <line x1={x1} y1={oy} x2={x1 + 34} y2={oy} stroke={active === 'DRAIN' ? 'var(--color-accent)' : 'currentColor'} strokeWidth="1.6" strokeDasharray={num(drain[0]) > 0 ? undefined : '3 2'} />
          <path d={`M${x1 + 14} ${oy - 5} l6 5 l-6 5 Z M${x1 + 26} ${oy - 5} l-6 5 l6 5 Z`} fill="var(--color-elevated)" stroke="currentColor" strokeWidth="0.9" />
          <text x={x1 + 2} y={oy + 16} fontSize="10.5" fill={active === 'DRAIN' ? 'var(--color-accent)' : 'currentColor'}>
            drain +{fmt(drain[2])} {u}
          </text>
        </g>
      )}
      <DimChain segs={[{ l: 'STORAGE', y0: top, y1: bot, name: 'Barrel height', value: `${fmt(design.layers.STORAGE?.[0])} ${u}` }]} active={active} onPick={onPick} />
      {drain && (
        <text x={LX} y={(top + bot) / 2 + 30} fontSize="10.5" fill="var(--color-muted)">
          {`drains after ${fmt(drain[3])} dry hours`}
        </text>
      )}
    </svg>
  )
}

/* -------------------------------------------------- rooftop disconnection */

function Rooftop({ design, u, id, active, onPick }: { design: LidDesign; u: string; id: string; active: LidLayer | null; onPick: (l: LidLayer) => void }) {
  const roofOn = active === 'SURFACE'
  const dOn = active === 'DRAIN'
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Elevation of ${design.name}`}>
      <Patterns id={id} />
      <rect x={10} y={BOTTOM} width={200} height={H - BOTTOM - 18} fill={`url(#${id}-earth)`} />
      <line x1={10} y1={BOTTOM} x2={210} y2={BOTTOM} stroke="currentColor" strokeWidth="1.2" />
      {/* building */}
      <rect x={24} y={86} width={120} height={BOTTOM - 86} fill="none" stroke="currentColor" strokeWidth="1" opacity="0.6" />
      <g onClick={() => onPick('SURFACE')} className="cursor-pointer">
        <path d={`M16 92 L84 46 L152 92`} fill="none" stroke={roofOn ? 'var(--color-accent)' : 'currentColor'} strokeWidth={roofOn ? 2.4 : 1.6} />
        <path d={`M84 46 L152 92 L152 96 L84 50 Z`} fill={TINT.pave} />
        <rect x={16} y={40} width={140} height={60} fill="transparent" />
      </g>
      <g onClick={() => onPick('DRAIN')} className="cursor-pointer">
        {/* gutter, downspout, splash block, flow onto lawn */}
        <path d="M150 92 h10 v6 h-10" fill="none" stroke={dOn ? 'var(--color-accent)' : 'currentColor'} strokeWidth="1.1" />
        <path d={`M155 98 V${BOTTOM - 10} q0 6 6 6 h14`} fill="none" stroke={dOn ? 'var(--color-accent)' : 'currentColor'} strokeWidth="1.6" />
        <rect x={150} y={95} width={14} height={BOTTOM - 95} fill="transparent" />
        <path d={`M178 ${BOTTOM - 6} h18`} stroke="rgb(56,152,214)" strokeWidth="1" markerEnd="" />
        <path d={`M193 ${BOTTOM - 9} l4 3 l-4 3`} fill="none" stroke="rgb(56,152,214)" strokeWidth="1" />
      </g>
      <text x={LX} y={58} fontSize="10.5" letterSpacing="0.05em" fill={roofOn ? 'var(--color-accent)' : 'var(--color-muted)'}>ROOF STORAGE</text>
      <text x={LX} y={72} fontSize="13" fill={roofOn ? 'var(--color-accent)' : 'currentColor'}>{fmt(design.layers.SURFACE?.[0])} {u}</text>
      <text x={LX} y={98} fontSize="10.5" letterSpacing="0.05em" fill={dOn ? 'var(--color-accent)' : 'var(--color-muted)'}>ROOF DRAIN</text>
      <text x={LX} y={112} fontSize="13" fill={dOn ? 'var(--color-accent)' : 'currentColor'}>{fmt(design.layers.DRAIN?.[0])} {u}/hr</text>
      <text x={LX} y={BOTTOM - 4} fontSize="10.5" letterSpacing="0.05em" fill="var(--color-muted)">TO PERVIOUS AREA</text>
    </svg>
  )
}

/* ------------------------------------------------------------------ swale */

function Swale({ design, u, id, active, onPick }: { design: LidDesign; u: string; id: string; active: LidLayer | null; onPick: (l: LidLayer) => void }) {
  const s = Math.min(Math.max(num(design.layers.SURFACE?.[4]) || 3, 0.5), 8)
  const depth = 96
  const top = 70
  const bot = top + depth
  // Horizontal run drawn at a gentler scale than true so wide swales still fit.
  const run = Math.min(78, depth * s * 0.35 + 18)
  const bw = 40
  const cx = (X0 + X1) / 2
  const xl = cx - bw / 2
  const xr = cx + bw / 2
  const on = active === 'SURFACE'
  const water = `M${xl - run} ${top} L${xl} ${bot} H${xr} L${xr + run} ${top} Z`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Section through ${design.name}`}>
      <Patterns id={id} />
      <path d={`M${X0 - 14} ${top} H${xl - run} L${xl} ${bot} H${xr} L${xr + run} ${top} H${X1 + 14} V${H - 18} H${X0 - 14} Z`} fill={`url(#${id}-earth)`} />
      <g onClick={() => onPick('SURFACE')} className="cursor-pointer">
        <path d={water} fill={TINT.water} />
        <line x1={xl - run} y1={top} x2={xr + run} y2={top} stroke="rgb(56,152,214)" strokeWidth="0.9" strokeDasharray="4 3" />
        <WaterMark x={cx} y={top} />
        <path d={`M${X0 - 14} ${top} H${xl - run} L${xl} ${bot} H${xr} L${xr + run} ${top} H${X1 + 14}`} fill="none" stroke={on ? 'var(--color-accent)' : 'currentColor'} strokeWidth={on ? 2 : 1.3} />
      </g>
      <Plants y={top} />
      {/* side slope triangle on the right bank */}
      {(() => {
        const px = xr + run * 0.35
        const py = bot - depth * 0.35
        const qx = xr + run * 0.7
        const qy = bot - depth * 0.7
        return (
          <g>
            <path d={`M${px} ${py} H${qx} V${qy}`} stroke="currentColor" strokeWidth="0.8" fill="none" opacity="0.8" />
            <text x={(px + qx) / 2} y={py + 11} textAnchor="middle" fontSize="9" fill="currentColor">{fmt(design.layers.SURFACE?.[4])}</text>
            <text x={qx + 4} y={(py + qy) / 2 + 3} fontSize="9" fill="currentColor">1</text>
          </g>
        )
      })()}
      <DimChain segs={[{ l: 'SURFACE', y0: top, y1: bot, name: 'Berm height', value: `${fmt(design.layers.SURFACE?.[0])} ${u}` }]} active={active} onPick={onPick} />
      <text x={LX} y={bot + 22} fontSize="10.5" letterSpacing="0.05em" fill="var(--color-muted)">
        SIDE SLOPE
      </text>
      <text x={LX} y={bot + 36} fontSize="13" fill="currentColor">
        {fmt(design.layers.SURFACE?.[4])}:1
      </text>
    </svg>
  )
}
