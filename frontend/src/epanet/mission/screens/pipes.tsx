/** Level 4: the mains, drawn as wide as they are, and a button on each to swap it. */
import { House, PipeEnd } from '../art'
import { model } from '../kit'
import { JOBS, MAINS, NEW_HOMES, pipes as rules, pipesOf, type Main } from '../pipes'
import { along, endsOf, fillOf, FILLS, flowing, Tube, WATER } from '../mains'
import { lineOf, type Picks } from '../rules'
import { Marks, path, Pin, type Drawn, type Point, type Screen, type View } from '../screen'
import { sounds } from '../sound'
import { WEAK_PSI } from '../alien'

/** A main as it is now: squeezed, as it was, or grown. */
const now = (n: number, s: Picks, k: Main) => (s.picked.includes(k) ? 'new' : JOBS[n].grow ? 'plain' : 'skinny')
/** How each is drawn: a pinched one is a thread, a new one is fat. */
const LOOK = { skinny: { wide: 3, edge: '#ef4444' }, plain: { wide: 7, edge: '#f8fafc' }, new: { wide: 15, edge: '#fde047' } }
/** The spot on a street nearest the middle of it, for its button. */
function buttonAt(spot: View, k: Main): Point {
  const all = pipesOf(k).flatMap((id) => along(lineOf(model, id).map(spot.at), 6))
  const mid = (of: number[]) => (Math.min(...of) + Math.max(...of)) / 2
  const [x, y] = [mid(all.map((p) => p.x)), mid(all.map((p) => p.y))]
  const far = (p: Point) => Math.hypot(p.x - x, p.y - y)
  return all.reduce((a, b) => (far(b) < far(a) ? b : a))
}

function Under({ spot, stage, state, run, playing, open, act }: Drawn<Picks>) {
  return (
    <svg className="absolute inset-0 h-full w-full" aria-hidden>
      {JOBS[stage].mains.map((k) => {
        const is = now(stage, state, k)
        const skinny = is === 'skinny'
        return (
          <g key={k}>
            <Tube spot={spot} lines={flowing(run, pipesOf(k))} width={LOOK[is].wide} fill={skinny ? WATER : FILLS[fillOf(run, pipesOf(k).flatMap(endsOf))]} moving={!skinny} edge={LOOK[is].edge} />
            {/* The whole street can be tapped, not only its button. */}
            {playing && is !== 'new' && pipesOf(k).map((id) => <polyline key={id} points={path(spot, lineOf(model, id))} fill="none" stroke="transparent" strokeWidth="34" className="cursor-pointer" style={open ? { pointerEvents: 'stroke' } : undefined} onClick={() => act(k)} />)}
          </g>
        )
      })}
    </svg>
  )
}

function Draw({ spot, stage, state, run, playing, open, act, point }: Drawn<Picks>) {
  const homes = spot.at(model.coords.get(NEW_HOMES)!)
  const dry = run.node(NEW_HOMES) < WEAK_PSI
  return (
    <>
      {JOBS[stage].grow && state.picked[0] !== 'old' && (
        <Pin at={{ x: Math.min(homes.x, spot.w - 74), y: homes.y - 14 }}>
          <div className="flex rounded-2xl border-4 border-dashed border-pink-300 bg-slate-950/50 px-1" role="img" aria-label="The new homes">
            {[0, 1, 2].map((i) => <House key={i} level={dry ? 2 : 0} />)}
          </div>
        </Pin>
      )}
      {playing && (
        <Marks
          spot={spot}
          open={open}
          act={act}
          point={point}
          gap={48}
          marks={JOBS[stage].mains.filter((k) => !state.picked.includes(k)).map((k) => ({ key: k, at: buttonAt(spot, k), label: `${MAINS[k].name}, ${JOBS[stage].grow ? 'make this pipe bigger' : 'skinny pipe, swap it'}`, small: true, face: <span className="text-xl">🔧</span> }))}
        />
      )}
    </>
  )
}

export const pipes: Screen<Picks> = {
  rules,
  opening: 'Downingtown',
  zapped: 'SQUEEZE!',
  ask: 'Our big pipe got squeezed!',
  lesson: 'Wide pipe, lots of water!',
  Lesson: () => (
    <div className="flex items-center gap-4" role="img" aria-label="A skinny pipe carries a little water. A wide pipe carries a lot.">
      <span className="h-14 w-14"><PipeEnd size={0.2} bad /></span>
      <House level={2} />
      <span className="text-4xl">➜</span>
      <span className="h-14 w-14"><PipeEnd size={0.95} /></span>
      <House level={0} />
    </div>
  ),
  Draw,
  Under,
  room: () => ({ top: 140, bottom: 60 }),
  look: (n) => (n ? ['J15', 'J25', 'J272', 'HECALN_12', NEW_HOMES] : ['J15', 'J35', 'J272', 'J80']),
  mains: (n) => JOBS[n].mains.flatMap(pipesOf),
  keep: (n, spot) => JOBS[n].mains.map((k) => buttonAt(spot, k)).concat(JOBS[n].grow ? spot.at(model.coords.get(NEW_HOMES)!) : []),
  tanks: false,
  left: (n, s) => [{ icon: '🔧', name: 'Pipes left', what: 'pipes', n: JOBS[n].coins - s.picked.length }],
  sound: () => sounds.move(),
}
