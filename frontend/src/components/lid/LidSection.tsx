/**
 * A section drawing of an LID design, in the manner of an illustrated
 * engineering detail: textured layers drawn to scale (thin layers enlarged to
 * stay legible), planting, ponded water, a dimension chain with each layer's
 * thickness, the underdrain at its offset, and the native soil or roof deck
 * below. Material colours are muted so they sit in both themes; linework follows the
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


const num = (v: string | undefined) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const fmt = (v: string | undefined) => (v == null || v === '' ? '0' : v)

/** Material textures, keyed by an id prefix so two drawings on a page don't clash. */
export function Patterns({ id }: { id: string }) {
  return (
    <defs>
      {/* Engineered soil: warm loam with grains, organic flecks and fine roots */}
      <pattern id={`${id}-soil`} width="24" height="18" patternUnits="userSpaceOnUse">
        <rect width="24" height="18" fill="#6b4c33" />
        <circle cx="3" cy="4" r="1.1" fill="#8a6a4b" />
        <circle cx="14" cy="2.5" r="0.8" fill="#a3825f" />
        <circle cx="19" cy="9" r="1.2" fill="#54392a" />
        <circle cx="8" cy="12" r="0.9" fill="#9c7a56" />
        <circle cx="21" cy="15" r="0.7" fill="#b8956c" />
        <circle cx="4" cy="16" r="1" fill="#4c3324" />
        <circle cx="12" cy="8" r="0.6" fill="#c4a27a" />
        <path d="M9 4.5 q2 1.5 4 0.8 M15 13 q1.5 1.8 3.5 1.2" stroke="#3f2b1f" strokeWidth="0.6" fill="none" />
      </pattern>
      {/* Clean stone: rounded aggregate in mixed greys with a lit edge */}
      <pattern id={`${id}-gravel`} width="26" height="20" patternUnits="userSpaceOnUse">
        <rect width="26" height="20" fill="#3d4148" />
        <ellipse cx="6" cy="5" rx="4.6" ry="3.6" fill="#8b9098" />
        <ellipse cx="17" cy="4" rx="3.4" ry="2.8" fill="#a5a9b0" />
        <ellipse cx="22" cy="13" rx="4" ry="3.2" fill="#767b84" />
        <ellipse cx="10" cy="14" rx="4.4" ry="3.4" fill="#9a9ea6" />
        <ellipse cx="2" cy="16" rx="2.2" ry="1.8" fill="#6d727b" />
        <ellipse cx="16" cy="11" rx="1.8" ry="1.4" fill="#b4b8be" />
        <path d="M3 3.4 a4 3 0 0 1 5 -1 M15 2.4 a3 2.4 0 0 1 3.6 -0.4 M7.5 12 a4 3 0 0 1 5 -0.6 M19.5 11.2 a3.6 2.8 0 0 1 4.5 -0.2" stroke="#d6d9dd" strokeWidth="0.7" fill="none" opacity="0.7" />
      </pattern>
      {/* Permeable pavers with open, stone-filled joints */}
      <pattern id={`${id}-pave`} width="28" height="12" patternUnits="userSpaceOnUse">
        <rect width="28" height="12" fill="#4a4f56" />
        <rect x="1" y="1" width="12" height="4.4" rx="0.8" fill="#8e939a" />
        <rect x="15" y="1" width="12" height="4.4" rx="0.8" fill="#858a91" />
        <rect x="-6" y="7" width="12" height="4.4" rx="0.8" fill="#969ba1" />
        <rect x="8" y="7" width="12" height="4.4" rx="0.8" fill="#8a8f96" />
        <rect x="22" y="7" width="12" height="4.4" rx="0.8" fill="#969ba1" />
        <path d="M1.5 1.6 H12.5 M15.5 1.6 H26.5 M8.5 7.6 H19.5" stroke="#b9bdc2" strokeWidth="0.5" />
        <circle cx="14" cy="3.2" r="0.5" fill="#2e3237" />
        <circle cx="7" cy="9.2" r="0.5" fill="#2e3237" />
        <circle cx="21" cy="9.2" r="0.5" fill="#2e3237" />
      </pattern>
      {/* Drainage mat: dimpled sheet under filter fabric */}
      <pattern id={`${id}-mat`} width="12" height="10" patternUnits="userSpaceOnUse">
        <rect width="12" height="10" fill="#2c333c" />
        <path d="M0 8 Q3 1 6 8 Q9 1 12 8" stroke="#6d7885" strokeWidth="1.1" fill="#3b4450" />
        <path d="M0 1 H12" stroke="#c9b98f" strokeWidth="0.8" strokeDasharray="2 1.2" />
      </pattern>
      {/* Native ground: darker subsoil with pebbles */}
      <pattern id={`${id}-earth`} width="30" height="22" patternUnits="userSpaceOnUse">
        <rect width="30" height="22" fill="#3f3024" />
        <ellipse cx="6" cy="6" rx="2.4" ry="1.7" fill="#6e5b48" />
        <ellipse cx="22" cy="15" rx="3" ry="2" fill="#5f4e3e" />
        <circle cx="16" cy="5" r="0.8" fill="#8a7560" />
        <circle cx="10" cy="17" r="0.9" fill="#7a6552" />
        <circle cx="26" cy="4" r="0.6" fill="#957f68" />
        <path d="M0 11 q8 -2 15 0 t15 0" stroke="#4d3b2d" strokeWidth="0.8" fill="none" />
      </pattern>
      {/* Concrete roof deck */}
      <pattern id={`${id}-deck`} width="14" height="10" patternUnits="userSpaceOnUse">
        <rect width="14" height="10" fill="#8d9197" />
        <circle cx="3" cy="3" r="0.9" fill="#6f747a" />
        <circle cx="9" cy="7" r="1.1" fill="#787d83" />
        <circle cx="11" cy="2" r="0.6" fill="#a7abb0" />
        <path d="M5 8 l1.5 -1" stroke="#6f747a" strokeWidth="0.6" />
      </pattern>
      {/* Roof shingles */}
      <pattern id={`${id}-shingle`} width="12" height="6" patternUnits="userSpaceOnUse">
        <rect width="12" height="6" fill="#7a3f31" />
        <path d="M0 5.5 H12 M6 0 V5.5" stroke="#5a2c22" strokeWidth="0.8" />
        <path d="M0 0.6 H12" stroke="#9a5644" strokeWidth="0.6" />
      </pattern>
      {/* Ponded water: lighter at the surface */}
      <linearGradient id={`${id}-water`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#5fb4e8" stopOpacity="0.55" />
        <stop offset="1" stopColor="#1f6fa8" stopOpacity="0.4" />
      </linearGradient>
      <linearGradient id={`${id}-barrel`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#2c5a4a" />
        <stop offset="0.35" stopColor="#3f7d66" />
        <stop offset="1" stopColor="#24493c" />
      </linearGradient>
      <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#5fb4e8" stopOpacity="0" />
        <stop offset="1" stopColor="#5fb4e8" stopOpacity="0.08" />
      </linearGradient>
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
export const WaterMark = ({ x, y }: { x: number; y: number }) => (
  <g stroke="#7cc4ee" fill="none" strokeWidth="0.9">
    <path d={`M${x - 5} ${y - 7} L${x + 5} ${y - 7} L${x} ${y - 1} Z`} />
    <path d={`M${x - 4} ${y + 2.5} H${x + 4} M${x - 2} ${y + 5} H${x + 2}`} />
  </g>
)

/** Ripples and a glint along a water surface. */
export const Ripples = ({ x0, x1, y }: { x0: number; x1: number; y: number }) => {
  const n = Math.max(2, Math.floor((x1 - x0) / 22))
  let d = `M${x0} ${y}`
  const step = (x1 - x0) / n
  for (let i = 0; i < n; i++) d += ` q${step / 4} -2 ${step / 2} 0 t${step / 2} 0`
  return (
    <g fill="none">
      <path d={d} stroke="#9fd6f5" strokeWidth="1" opacity="0.9" />
      <path d={`M${x0 + step * 0.6} ${y + 4} h${step * 0.5} M${x0 + step * 2.2} ${y + 6} h${step * 0.35}`} stroke="#cfeafa" strokeWidth="0.8" opacity="0.6" strokeLinecap="round" />
    </g>
  )
}

const GREENS = ['#4f8a3c', '#6aa84f', '#3c6e2f', '#86b85c']

/** A clump of grass blades rooted at (x, y). */
function Grass({ x, y, h, k }: { x: number; y: number; h: number; k: number }) {
  const blades = [-6, -3, -1, 1, 3.5, 6]
  return (
    <g strokeLinecap="round" fill="none">
      {blades.map((dx, i) => (
        <path key={i} d={`M${x + dx * 0.3} ${y} q${dx * 0.4} ${-h * 0.5} ${dx} ${-h * (0.65 + ((i + k) % 3) * 0.15)}`} stroke={GREENS[(i + k) % GREENS.length]} strokeWidth="1.3" />
      ))}
    </g>
  )
}

/** A rounded shrub with a few roots reaching into the media. */
function Shrub({ x, y, r, k, roots }: { x: number; y: number; r: number; k: number; roots?: number }) {
  return (
    <g>
      {roots ? (
        <path d={`M${x} ${y} q-3 ${roots * 0.5} -7 ${roots} M${x} ${y} q1 ${roots * 0.6} 1 ${roots * 1.1} M${x} ${y} q4 ${roots * 0.4} 8 ${roots * 0.8}`} stroke="#d7c3a0" strokeWidth="0.7" fill="none" opacity="0.55" />
      ) : null}
      <path d={`M${x} ${y} V${y - r * 0.6}`} stroke="#5a4330" strokeWidth="1.4" />
      <circle cx={x - r * 0.55} cy={y - r * 0.95} r={r * 0.7} fill={GREENS[(k + 2) % 4]} />
      <circle cx={x + r * 0.55} cy={y - r * 1.0} r={r * 0.75} fill={GREENS[k % 4]} />
      <circle cx={x} cy={y - r * 1.45} r={r * 0.8} fill={GREENS[(k + 1) % 4]} />
      <circle cx={x - r * 0.2} cy={y - r * 1.7} r={r * 0.3} fill="#a9d27e" opacity="0.7" />
      {k % 2 === 0 && <circle cx={x + r * 0.6} cy={y - r * 1.5} r="1.4" fill="#e3b94f" />}
    </g>
  )
}

/** Low sedum mat for a green roof: small rounded rosettes in greens and rust. */
function Sedum({ x0, x1, y }: { x0: number; x1: number; y: number }) {
  const cols = ['#6aa84f', '#86b85c', '#a8743f', '#4f8a3c', '#b5c76a']
  const out: ReactNode[] = []
  for (let x = x0 + 4, i = 0; x < x1 - 2; x += 7, i++) out.push(<ellipse key={i} cx={x} cy={y - 2.6 - (i % 2)} rx="3.6" ry="2.6" fill={cols[i % cols.length]} />)
  return <g>{out}</g>
}

/** Planting along the top of the media, chosen by LID type. */
export function Planting({ type, x0, x1, y, depth }: { type: string; x0: number; x1: number; y: number; depth: number }) {
  if (type === 'GR') return <Sedum x0={x0} x1={x1} y={y} />
  if (type === 'PP') return null
  const span = x1 - x0
  return (
    <g>
      <Grass x={x0 + span * 0.08} y={y} h={14} k={0} />
      <Shrub x={x0 + span * 0.27} y={y} r={7} k={1} roots={Math.min(depth * 0.6, 34)} />
      <Grass x={x0 + span * 0.47} y={y} h={17} k={2} />
      <Grass x={x0 + span * 0.58} y={y} h={11} k={3} />
      <Shrub x={x0 + span * 0.76} y={y} r={8.5} k={2} roots={Math.min(depth * 0.6, 34)} />
      <Grass x={x0 + span * 0.93} y={y} h={13} k={1} />
    </g>
  )
}

/** Perforated underdrain pipe in section, wrapped in filter fabric, with its outlet run to the side. */
function Pipe({ x, y, on, active, onPick }: { x: number; y: number; on: boolean; active: boolean; onPick: () => void }) {
  return (
    <g onClick={onPick} className="cursor-pointer">
      <line x1={x + 7} y1={y} x2={X1 + 10} y2={y} stroke="#cfd3d8" strokeWidth="3" strokeDasharray={on ? undefined : '4 3'} />
      {on && <path d={`M${X1 + 4} ${y} h8 m-3 -3 l3 3 l-3 3`} stroke="#7cc4ee" strokeWidth="1.1" fill="none" />}
      <circle cx={x} cy={y} r="8" fill="#e9ebee" stroke={active ? 'var(--color-accent)' : '#c9b98f'} strokeWidth={active ? 2.2 : 1.4} strokeDasharray={active ? undefined : '2 1.2'} />
      <circle cx={x} cy={y} r="5.2" fill="#1f2328" />
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <circle key={a} cx={x + 6.6 * Math.cos((a * Math.PI) / 180)} cy={y + 6.6 * Math.sin((a * Math.PI) / 180)} r="0.7" fill="#1f2328" />
      ))}
      {on && <path d={`M${x - 3} ${y + 2.5} q3 -2 6 0`} stroke="#5fb4e8" strokeWidth="1.4" fill="none" />}
    </g>
  )
}

export const Frame = ({ children, caption }: { children: ReactNode; caption: ReactNode }) => (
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
        <rect x={X0 - 14} y={0} width={X1 - X0 + 28} height={bottom} fill={`url(#${id}-sky)`} />
        {/* below the section: native soil, or the roof deck for a green roof */}
        <rect x={X0 - 14} y={bottom} width={X1 - X0 + 28} height={roof ? 14 : H - bottom - 18} fill={`url(#${id}-${roof ? 'deck' : 'earth'})`} />
        <line x1={X0 - 14} y1={bottom} x2={X1 + 14} y2={bottom} stroke="currentColor" strokeWidth="1.2" />
        {roof && <line x1={X0 - 14} y1={bottom + 14} x2={X1 + 14} y2={bottom + 14} stroke="currentColor" strokeWidth="0.8" opacity="0.7" />}
        <text x={X0 - 12} y={roof ? bottom + 26 : H - 8} fontSize="10.5" letterSpacing="0.05em" fill="var(--color-muted)">
          {roof ? 'ROOF DECK' : seep ? `NATIVE SOIL · SEEPAGE ${fmt(L.STORAGE?.[2] ?? L.SOIL?.[4])} ${u}/hr` : 'NATIVE SOIL'}
        </text>
        {seep && (
          <g stroke="#7cc4ee" strokeWidth="1.1" fill="#7cc4ee" opacity="0.85">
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
                <rect x={X0 + 1} y={b.y0 + 6} width={X1 - X0 - 2} height={h - 6} fill={`url(#${id}-water)`} />
                <Ripples x0={X0 + 2} x1={X1 - 2} y={b.y0 + 6} />
                <WaterMark x={X1 - 22} y={b.y0 + 6} />
                <path d={`M${X0 - 14} ${b.y1} H${X0 - 8} L${X0} ${b.y0} V${b.y1}`} fill={`url(#${id}-earth)`} stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.6" />
                <path d={`M${X1 + 14} ${b.y1} H${X1 + 8} L${X1} ${b.y0} V${b.y1}`} fill={`url(#${id}-earth)`} stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.6" />
                <path d={`M${X0 - 14} ${b.y1} H${X0 - 8} L${X0} ${b.y0} M${X1 + 14} ${b.y1} H${X1 + 8} L${X1} ${b.y0}`} stroke="#6aa84f" strokeWidth="2.2" fill="none" strokeLinecap="round" />
                {on && <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="var(--color-accent)" fillOpacity="0.06" stroke="var(--color-accent)" strokeWidth="1.8" />}
              </g>
            )
          }
          return (
            <g key={b.l} onClick={() => onPick(b.l)} className="cursor-pointer">
              <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill={`url(#${id}-${fill[b.l]})`} stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.55" />
              {on && <rect x={X0} y={b.y0} width={X1 - X0} height={h} fill="var(--color-accent)" fillOpacity="0.08" stroke="var(--color-accent)" strokeWidth="1.8" />}
            </g>
          )
        })}
        {/* side walls of the excavation */}
        {media && <path d={`M${X0} ${surf ? surf.y1 : media.y0} V${bottom} M${X1} ${surf ? surf.y1 : media.y0} V${bottom}`} stroke="currentColor" strokeWidth="1.4" />}
        {plants && media && <Planting type={design.type} x0={X0} x1={X1} y={media.y0} depth={media.y1 - media.y0} />}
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
      <rect x={20} y={0} width={190} height={BOTTOM} fill={`url(#${id}-sky)`} />
      <path d={`M20 ${BOTTOM} H210`} stroke="#6aa84f" strokeWidth="2.4" />
      <Grass x={34} y={BOTTOM} h={10} k={0} />
      <Grass x={190} y={BOTTOM} h={12} k={2} />
      {/* block stand */}
      <rect x={x0 + 4} y={bot} width={x1 - x0 - 8} height={BOTTOM - bot} fill={`url(#${id}-deck)`} stroke="currentColor" strokeOpacity="0.5" strokeWidth="0.8" />
      {/* downspout into the lid */}
      <path d={`M${x0 + 14} 6 h10 V${top - 1} h-10 Z`} fill="#9aa0a8" stroke="#6f757d" strokeWidth="0.8" />
      <g onClick={() => onPick('STORAGE')} className="cursor-pointer">
        {/* shell, cut away to show the water inside */}
        <rect x={x0} y={top} width={x1 - x0} height={bot - top} rx="9" fill={`url(#${id}-barrel)`} stroke={on ? 'var(--color-accent)' : '#1f3d33'} strokeWidth={on ? 2.2 : 1.2} />
        <rect x={x0 + 5} y={top + 5} width={x1 - x0 - 10} height={bot - top - 10} rx="6" fill="#14202a" />
        <rect x={x0 + 5} y={top + (bot - top) * 0.4} width={x1 - x0 - 10} height={(bot - top) * 0.6 - 5} rx="6" fill={`url(#${id}-water)`} />
        <Ripples x0={x0 + 7} x1={x1 - 7} y={top + (bot - top) * 0.4} />
        <WaterMark x={x1 - 18} y={top + (bot - top) * 0.4} />
        {[0.22, 0.78].map((f) => (
          <path key={f} d={`M${x0} ${top + (bot - top) * f} h5 M${x1 - 5} ${top + (bot - top) * f} h5`} stroke="#1f3d33" strokeWidth="2" />
        ))}
        {covered && <rect x={x0 - 3} y={top - 4} width={x1 - x0 + 6} height={6} rx="2" fill="#2c5a4a" stroke="#1f3d33" strokeWidth="0.8" />}
      </g>
      {drain && (
        <g onClick={() => onPick('DRAIN')} className="cursor-pointer">
          <line x1={x1} y1={oy} x2={x1 + 34} y2={oy} stroke={active === 'DRAIN' ? 'var(--color-accent)' : '#b9bec5'} strokeWidth="3" strokeDasharray={num(drain[0]) > 0 ? undefined : '4 3'} />
          <path d={`M${x1 + 14} ${oy - 5} l6 5 l-6 5 Z M${x1 + 26} ${oy - 5} l-6 5 l6 5 Z`} fill="#c8a24a" stroke="#8a6d2a" strokeWidth="0.9" />
          {num(drain[0]) > 0 && <path d={`M${x1 + 36} ${oy + 2} q3 8 1 16`} stroke="#7cc4ee" strokeWidth="1.4" fill="none" strokeLinecap="round" />}
          <text x={x1 + 2} y={oy - 9} fontSize="10.5" fill={active === 'DRAIN' ? 'var(--color-accent)' : 'currentColor'}>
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
      <rect x={10} y={0} width={200} height={BOTTOM} fill={`url(#${id}-sky)`} />
      <path d={`M10 ${BOTTOM} H210`} stroke="#6aa84f" strokeWidth="2.4" />
      {/* building: siding, a window and a door */}
      <rect x={24} y={86} width={120} height={BOTTOM - 86} fill="#3b4048" stroke="#2a2e34" strokeWidth="1" />
      {Array.from({ length: Math.floor((BOTTOM - 90) / 8) }, (_, i) => (
        <line key={i} x1={24} x2={144} y1={92 + i * 8} y2={92 + i * 8} stroke="#4a5059" strokeWidth="0.8" />
      ))}
      <rect x={40} y={118} width={26} height={22} fill="#8fc3e6" stroke="#2a2e34" strokeWidth="1.5" />
      <path d="M53 118 V140 M40 129 H66" stroke="#2a2e34" strokeWidth="1" />
      <rect x={92} y={BOTTOM - 46} width={22} height={46} fill="#6b4c33" stroke="#2a2e34" strokeWidth="1.2" />
      <circle cx={109} cy={BOTTOM - 22} r="1.4" fill="#e3b94f" />
      <g onClick={() => onPick('SURFACE')} className="cursor-pointer">
        <path d={`M16 92 L84 46 L152 92 Z`} fill={`url(#${id}-shingle)`} stroke={roofOn ? 'var(--color-accent)' : '#4a2219'} strokeWidth={roofOn ? 2.4 : 1.2} strokeLinejoin="round" />
        <rect x={16} y={40} width={140} height={60} fill="transparent" />
      </g>
      <g onClick={() => onPick('DRAIN')} className="cursor-pointer">
        {/* gutter, downspout, splash block, flow onto lawn */}
        <path d="M148 90 h13 v7 h-13 Z" fill="#9aa0a8" stroke={dOn ? 'var(--color-accent)' : '#6f757d'} strokeWidth="1" />
        <path d={`M155 97 V${BOTTOM - 10} q0 6 6 6 h14`} fill="none" stroke={dOn ? 'var(--color-accent)' : '#9aa0a8'} strokeWidth="5" strokeLinejoin="round" />
        <rect x={172} y={BOTTOM - 5} width={20} height={4} rx="1" fill="#8d9197" />
        <rect x={150} y={95} width={14} height={BOTTOM - 95} fill="transparent" />
        <path d={`M178 ${BOTTOM - 9} q6 -5 12 0 q6 5 12 0`} stroke="#7cc4ee" strokeWidth="1.4" fill="none" strokeLinecap="round" />
        <path d={`M200 ${BOTTOM - 12} l4 3 l-4 3`} fill="none" stroke="#7cc4ee" strokeWidth="1.2" />
        <Grass x={198} y={BOTTOM} h={12} k={1} />
        <Grass x={14} y={BOTTOM} h={10} k={3} />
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
        <path d={water} fill={`url(#${id}-water)`} />
        <Ripples x0={xl - run + 6} x1={xr + run - 6} y={top} />
        <WaterMark x={cx} y={top} />
        <path d={`M${X0 - 14} ${top} H${xl - run} L${xl} ${bot} H${xr} L${xr + run} ${top} H${X1 + 14}`} fill="none" stroke={on ? 'var(--color-accent)' : '#6aa84f'} strokeWidth={on ? 2.4 : 3} strokeLinejoin="round" />
      </g>
      <rect x={X0 - 14} y={0} width={X1 - X0 + 28} height={top} fill={`url(#${id}-sky)`} pointerEvents="none" />
      {[X0 - 8, X0 + 2, X1 - 2, X1 + 8].map((x, i) => (
        <Grass key={x} x={x} y={top} h={12 + (i % 2) * 4} k={i} />
      ))}
      {[0.3, 0.65].map((f, i) => (
        <g key={f}>
          <Grass x={xl - run * f} y={top + depth * (1 - f)} h={9} k={i + 1} />
          <Grass x={xr + run * f} y={top + depth * (1 - f)} h={9} k={i + 2} />
        </g>
      ))}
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
