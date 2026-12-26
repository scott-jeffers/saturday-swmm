/** Level 5: broken mains, and the places a new pipe could go. */
import { Plus } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { Geyser, House } from '../art'
import { model } from '../kit'
import { holds, LINKS, loops as rules, TOWNS } from '../loops'
import { along, EMPTY, fillOf, FILLS, Tube, WATER } from '../mains'
import { lineOf, middleOf, type Picks } from '../rules'
import { Marks, path, Pin, type Drawn, type Point, type Screen, type View } from '../screen'
import { sounds } from '../sound'

const ends = (k: string) => LINKS[k].map((id) => model.coords.get(id)!)
/** A button in the middle of its pipe, or beside one too short to show round it. */
function buttonAt(spot: View, n: number, k: string): Point {
  const [a, b] = ends(k).map(spot.at)
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const long = Math.hypot(b.x - a.x, b.y - a.y)
  if (long > 84) return mid
  const [nx, ny] = [(a.y - b.y) / long, (b.x - a.x) / long]
  // The side away from the breaks.
  const breaks = TOWNS[n].breaks.map((p) => spot.at(middleOf(model, [p])))
  const room = (p: Point) => Math.min(...breaks.map((b) => Math.hypot(b.x - p.x, b.y - p.y)))
  const [up, down] = [-34, 34].map((d) => ({ x: mid.x + nx * d, y: mid.y + ny * d }))
  return room(up) > room(down) ? up : down
}

function Under({ spot, stage, state, runs, run, playing, open, act }: Drawn<Picks>) {
  const whole = state.picked[0] === 'whole'
  const { links, breaks } = TOWNS[stage]
  const safe = holds(runs)
  return (
    <svg className="absolute inset-0 h-full w-full" aria-hidden>
      {breaks.map((p, i) => {
        const at = spot.at(middleOf(model, [p]))
        return (
          <g key={p}>
            <Tube spot={spot} lines={[lineOf(model, p)]} width={8} fill={whole ? WATER : EMPTY} moving={whole} edge={whole ? undefined : safe[i] ? '#86efac' : '#ef4444'} />
            {!whole && <circle cx={at.x} cy={at.y} r="13" fill="#020617" />}
          </g>
        )
      })}
      {playing && links.map((k) => {
        const points = path(spot, ends(k))
        if (state.picked.includes(k)) return <Tube key={k} spot={spot} lines={[ends(k)]} width={10} fill={FILLS[fillOf(run, LINKS[k])]} moving={run.flow(`NEW_${k}`) !== 0} edge="#fde047" />
        return (
          <g key={k} fill="none" strokeLinecap="round">
            <polyline points={points} stroke="#020617" strokeWidth="13" />
            <polyline points={points} stroke="#fde047" strokeWidth="7" strokeDasharray="9 13" />
            {ends(k).map((xy, i) => <circle key={i} cx={spot.at(xy).x} cy={spot.at(xy).y} r="8" fill={FILLS[fillOf(run, [LINKS[k][i]])]} stroke="#fde047" strokeWidth="4" />)}
            {/* The whole pipe can be tapped, not only its button. */}
            <polyline points={points} data-pipe={k} stroke="transparent" strokeWidth="40" className={open ? 'pointer-events-auto cursor-pointer' : undefined} style={open ? { pointerEvents: 'stroke' } : undefined} onClick={() => act(k)} />
          </g>
        )
      })}
    </svg>
  )
}

function Draw({ spot, stage, state, runs, playing, open, act, point }: Drawn<Picks>) {
  const { links, breaks } = TOWNS[stage]
  const safe = holds(runs)
  return (
    <>
      {state.picked[0] !== 'whole' && breaks.map((p, i) => (
        <Pin key={p} at={spot.at(middleOf(model, [p]))}>
          <div className="relative" role="img" aria-label={safe[i] ? 'Broken pipe, but the water goes round' : 'Broken pipe'} data-break={p} data-safe={safe[i] || undefined}>
            <div className={cn('origin-bottom', breaks.length > 1 && 'scale-75')}><Geyser /></div>
            <span className="absolute -bottom-3 left-1/2 -translate-x-1/2 text-xl">{safe[i] ? '✅' : '❌'}</span>
          </div>
        </Pin>
      ))}
      {playing && (
        <Marks
          spot={spot}
          open={open}
          act={act}
          point={point}
          marks={links.filter((k) => !state.picked.includes(k)).map((k) => ({ key: k, at: buttonAt(spot, stage, k), label: `New pipe ${links.indexOf(k) + 1}`, small: true, face: <Plus className="h-6 w-6 text-yellow-300" strokeWidth={5} /> }))}
        />
      )}
    </>
  )
}

export const loops: Screen<Picks> = {
  rules,
  opening: 'Downingtown',
  zapped: 'CRACK!',
  ask: 'Find the water another way round!',
  lesson: 'With a loop, water goes around!',
  Lesson: () => (
    <div className="flex items-center gap-4" role="img" aria-label="One pipe broken: no water. In a loop, the water goes the other way round.">
      <span className="text-4xl">💧❌</span>
      <House level={2} />
      <span className="text-4xl">➜</span>
      <span className="text-5xl">🔁</span>
      <House level={0} />
    </div>
  ),
  Draw,
  Under,
  room: () => ({ top: 140, bottom: 60 }),
  look: (n) => [['J291', 'HDNGTWN_137', 'HECALN_10', 'J239'], ['J15', 'J35', 'J272', 'J80'], ['J193', 'J304', 'J15', 'J261', 'HECALN_12']][n],
  mains: (n) => TOWNS[n].breaks,
  keep: (n, spot) => [...TOWNS[n].links.flatMap((k) => along(ends(k).map(spot.at))), ...TOWNS[n].links.map((k) => buttonAt(spot, n, k)), ...TOWNS[n].breaks.map((p) => spot.at(middleOf(model, [p])))],
  tanks: false,
  left: (n, s) => [{ icon: '🔧', name: 'Pipes left', what: 'new pipes', n: TOWNS[n].coins - s.picked.length }],
  sound: () => sounds.move(),
}
