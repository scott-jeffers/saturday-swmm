/** The town's big pipes, drawn as tubes: full of moving water, or empty. The small streets stay faint on the map under them. */
import type { XY } from '../inp'
import { GOOD_PSI, WEAK_PSI } from './alien'
import { model } from './kit'
import { lineOf, type Rules, type Run } from './rules'
import { path, type Point, type View } from './screen'

/** Pipes this wide or wider count as mains (in). */
const WIDE = 10
/** Water that shows as moving (cfs). */
const MOVING = 0.05
const wide = [...model.links].filter(([, l]) => l.kind === 'pipe' && Number(l.attrs.Diameter) >= WIDE && model.coords.has(l.from) && model.coords.has(l.to))
/** The mains that join up with the tower. Short wide pieces out on small streets would only puzzle. */
export const MAIN_PIPES = (() => {
  const near = new Set(['NORWOOD_TANK'])
  for (let n = 0; n < near.size; ) {
    n = near.size
    for (const [, l] of wide) if (near.has(l.from) || near.has(l.to)) near.add(l.from).add(l.to)
  }
  return wide.filter(([, l]) => near.has(l.from)).map(([id]) => id)
})()

export const WATER = '#38bdf8'
export const EMPTY = '#4c1d24'
export const OLD = '#b45309'
export const WEAK = '#fbbf24'
export type Fill = 'full' | 'weak' | 'empty'
export const FILLS: Record<Fill, string> = { full: WATER, weak: WEAK, empty: EMPTY }
/** How full a pipe looks: its water is as good as at the worse of its two ends. */
export function fillOf(run: Run, ends: string[], period = 0): Fill {
  const psi = Math.min(...ends.filter((n) => model.nodes.get(n)?.kind === 'junction').map((n) => run.node(n, 'pressure', period)))
  return psi < GOOD_PSI ? 'empty' : psi < WEAK_PSI ? 'weak' : 'full'
}
export const endsOf = (pipe: string) => [model.links.get(pipe)!.from, model.links.get(pipe)!.to]
/** Water coloured by its age (h), at the older end. */
export const agedOf = (run: Run, ends: string[], period: number) => {
  const h = Math.max(...ends.map((n) => run.node(n, 'quality', period) || 0))
  return h > 48 ? OLD : h > 24 ? '#a3e635' : WATER
}
const turned = (line: XY[], flow: number) => (flow < 0 ? [...line].reverse() : line)

/** A smooth path through lines on the screen, all in one, so where they join there's no seam. */
const pathOf = (spot: View, lines: XY[][]) => lines.map((l) => `M${path(spot, l).split(' ').join('L')}`).join('')

/** One tube: a white edge, what's in it, and the water moving along. */
export function Tube({ spot, lines, width, fill, moving, edge = '#f8fafc' }: { spot: View; lines: XY[][]; width: number; fill: string; moving?: boolean; edge?: string }) {
  const d = pathOf(spot, lines)
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke="#020617" strokeWidth={width + 7} />
      <path d={d} stroke={edge} strokeWidth={width + 4} />
      <path d={d} stroke={fill} strokeWidth={width} />
      {moving && <path d={d} className="am-flow" stroke="#fff" strokeWidth={Math.max(2.5, width * 0.4)} />}
    </g>
  )
}
/** The way the water goes in some pipes, for a tube. */
export const flowing = (run: Run, pipes: string[], period = 0) => pipes.map((id) => turned(lineOf(model, id), run.flow(id, period)))

/** Every main but the ones in `skip`, which the level draws itself. `shows`: what the level colours pipes by. */
export function Mains({ spot, run, period, skip, shows }: { spot: View; run: Run; period: number; skip: string[]; shows: Rules<unknown>['shows'] }) {
  const lines = MAIN_PIPES.filter((id) => !skip.includes(id)).map((id) => {
    const flow = run.flow(id, period)
    const fill = shows === 'age' ? agedOf(run, endsOf(id), period) : shows === 'nothing' ? WATER : FILLS[fillOf(run, endsOf(id), period)]
    return { line: turned(lineOf(model, id), flow), fill, moving: fill !== EMPTY && Math.abs(flow) > MOVING }
  })
  const d = (of: typeof lines) => pathOf(spot, of.map((l) => l.line))
  return (
    <svg className="absolute inset-0 h-full w-full" aria-hidden>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={d(lines)} stroke="#020617" strokeWidth="12.5" />
        <path d={d(lines)} stroke="#cbd5e1" strokeWidth="10" />
        {[...new Set(lines.map((l) => l.fill))].map((f) => <path key={f} d={d(lines.filter((l) => l.fill === f))} stroke={f} strokeWidth="7" />)}
        <path d={d(lines.filter((l) => l.moving))} className="am-flow" stroke="#fff" strokeWidth="2.5" />
      </g>
    </svg>
  )
}

/** Points every few px along some lines, to keep houses off them. */
export function along(line: Point[], step = 14): Point[] {
  return line.flatMap((p, i) => {
    const q = line[i + 1]
    if (!q) return [p]
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / step))
    return Array.from({ length: n }, (_, k) => ({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n }))
  })
}
