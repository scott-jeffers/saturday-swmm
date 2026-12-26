/** What a level puts on the screen, and the buttons they share. */
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import type { XY } from '../inp'
import type { Rules, Run } from './rules'

export type Point = { x: number; y: number }
/** The screen: where a place on the map is, and its size (px). */
export type View = { at: (xy: XY) => Point; w: number; h: number }
/** `open`: taps count now. `playing`: the stage is under way or just over. `point`: what the hand shows. */
export type Drawn<S> = { spot: View; stage: number; state: S; runs: Run[]; run: Run; period: number; hour: number; playing: boolean; open: boolean; act: (key: string) => void; point: string | null }

export type Screen<S> = {
  rules: Rules<S>
  /** Words on the screen: the town before the alien, its zap, what the crew asks, and the lesson at the end. */
  opening: string
  zapped: string
  ask: string
  lesson: string
  Lesson: () => ReactNode
  /** The picture at the end, when it's not the same as the one at the start. */
  Learned?: () => ReactNode
  /** Drawn over the map, over and under the houses. */
  Draw: (d: Drawn<S>) => ReactNode
  Under?: (d: Drawn<S>) => ReactNode
  /** Sky above the town, and space under it for buttons (px). */
  room: (stage: number) => { top: number; bottom: number }
  /** There are buttons along the bottom, so words go above them. */
  panel?: (stage: number) => boolean
  tanks: boolean
  /** Draws the big pipes as tubes, with a tower at the top of them. The pipes a stage draws itself are named here. */
  mains?: (stage: number, s: S) => string[]
  /** The level draws its own tower. */
  ownTower?: boolean
  /** How full that tower is, 0 to 1. */
  water?: (run: Run, hour: number) => number
  /** Places houses stay off, such as buttons and the pipes to choose from. */
  keep?: (stage: number, spot: View) => Point[]
  /** Shows the real hills. */
  ground?: boolean
  /** Junctions to fill the screen with, or the whole town. */
  look?: (stage: number) => string[]
  /** Junctions with no house, to keep the drawings clear. */
  clear?: string[]
  /** Junctions that always get a house, so the homes in trouble are seen. */
  show?: (stage: number) => string[]
  left?: (stage: number, s: S, hour: number) => { icon: ReactNode; name: string; what: string; n: number }[]
  sound: (key: string, s: S) => void
  /** Where the alien zaps, when not at the level's junctions. */
  targets?: (stage: number, s: S, spot: View) => Point[]
  /** The run's pipe a drawn pipe takes its flow from. */
  flowOf?: (stage: number, link: string) => string
}

export const Hand = () => <span className="am-hand pointer-events-none absolute -bottom-7 left-1/2 z-10 -ml-3 text-3xl" aria-hidden>👆</span>

/** Points moved apart until none is closer than `gap`, and kept clear of the edges. */
export function spread(at: Point[], gap: number, view: View, edge = { top: 80, bottom: 40, side: 34 }): Point[] {
  const p = at.map((a) => ({ ...a }))
  for (let k = 0; k < 60; k++) {
    let moved = false
    for (let i = 0; i < p.length; i++)
      for (let j = 0; j < i; j++) {
        const dx = p[i].x - p[j].x
        const dy = p[i].y - p[j].y
        const d = Math.hypot(dx, dy)
        if (d >= gap) continue
        moved = true
        const [ux, uy] = d > 0.5 ? [dx / d, dy / d] : [1, 0]
        const push = (gap - d) / 2 + 0.5
        p[i].x += ux * push
        p[i].y += uy * push
        p[j].x -= ux * push
        p[j].y -= uy * push
      }
    for (const a of p) {
      a.x = Math.max(edge.side, Math.min(view.w - edge.side, a.x))
      a.y = Math.max(edge.top, Math.min(view.h - edge.bottom, a.y))
    }
    if (!moved) break
  }
  return p
}

export type Mark = { key: string; at: Point; label: string; face: ReactNode; /** Already chosen: shown, but no longer a button to press. */ done?: boolean; tag?: ReactNode; ring?: string; /** Shown smaller, still easy to tap. */ small?: boolean }
/** Round buttons on the map, moved apart where they'd overlap, each tied to its place by a line. */
export function Marks({ marks, spot, open, act, point, gap = 60, bottom = 40 }: { marks: Mark[]; spot: View; open: boolean; act: (key: string) => void; point: string | null; gap?: number; bottom?: number }) {
  const at = spread(marks.map((m) => m.at), gap, spot, { top: 86, bottom, side: 34 })
  return (
    <>
      <svg className="absolute inset-0 h-full w-full" aria-hidden>
        {marks.map((m, i) => Math.hypot(at[i].x - m.at.x, at[i].y - m.at.y) > 14 && (
          <g key={m.key} stroke="#fff" strokeWidth="2.5">
            <line x1={m.at.x} y1={m.at.y} x2={at[i].x} y2={at[i].y} />
            <circle cx={m.at.x} cy={m.at.y} r="4" fill="#0f172a" />
          </g>
        ))}
      </svg>
      {marks.map((m, i) => (
        <button
          key={m.key}
          type="button"
          onClick={() => act(m.key)}
          disabled={!open}
          aria-label={m.label}
          aria-pressed={m.done ?? false}
          data-key={m.key}
          className="pointer-events-auto absolute left-0 top-0 h-12 w-12 touch-manipulation rounded-full outline-none focus-visible:ring-4 focus-visible:ring-yellow-300 sm:h-14 sm:w-14"
          style={{ transform: `translate(${at[i].x}px, ${at[i].y}px) translate(-50%, -50%)`, zIndex: point === m.key ? 5 : undefined }}
        >
          <span className={cn('flex h-full w-full items-center justify-center rounded-full border-4 bg-slate-950/85 p-1', m.small && 'scale-[.8]', m.ring ?? 'border-yellow-300', point === m.key && 'am-pulse')}>{m.face}</span>
          {m.tag && <span className="absolute left-1/2 top-full mt-0.5 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-950/85 px-2 text-xs font-bold tabular-nums">{m.tag}</span>}
          {point === m.key && <Hand />}
        </button>
      ))}
    </>
  )
}

/** A picture pinned to a place, standing on it unless `middle`. */
export function Pin({ at, middle, children }: { at: Point; middle?: boolean; children: ReactNode }) {
  return <div className="absolute left-0 top-0" style={{ transform: `translate(${at.x}px, ${at.y}px) translate(-50%, ${middle ? '-50%' : '-100%'})` }}>{children}</div>
}
export const path = (spot: View, line: XY[]) => line.map((xy) => spot.at(xy)).map((p) => `${p.x},${p.y}`).join(' ')

/** Big buttons along the bottom, for a thumb. */
export const Panel = ({ children }: { children: ReactNode }) => (
  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-center gap-2 px-2 pb-3 sm:gap-4 sm:pb-5">{children}</div>
)
export function Switch({ on, name, icon, k, act, open, point, note }: { on: boolean; name: string; icon: ReactNode; k: string; act: (key: string) => void; open: boolean; point: string | null; note?: ReactNode }) {
  return (
    <button type="button" onClick={() => act(k)} disabled={!open} aria-pressed={on} aria-label={`${name}, ${on ? 'on' : 'off'}`} data-key={k} className={cn('pointer-events-auto relative flex h-[92px] w-[84px] touch-manipulation flex-col items-center justify-center gap-0.5 rounded-3xl border-4 text-lg font-black shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white sm:h-28 sm:w-28', on ? 'border-green-200 bg-green-500 text-slate-950' : 'border-slate-400 bg-slate-800 text-white', point === k && 'am-pulse')}>
      <span className={cn(on && 'am-spin')}>{icon}</span>
      {on ? 'ON' : 'OFF'}
      {note && <span className="text-xs font-bold">{note}</span>}
      {point === k && <span className="am-hand pointer-events-none absolute -top-9 left-1/2 z-10 -ml-3 text-3xl" aria-hidden>👇</span>}
    </button>
  )
}
