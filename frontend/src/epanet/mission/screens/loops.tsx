/** Level 5: broken mains, and the places a new pipe could go. */
import { Plus } from 'lucide-react'
import { Geyser, House } from '../art'
import { model } from '../kit'
import { holds, LINKS, loops as rules, TOWNS } from '../loops'
import { between, lineOf, middleOf, type Picks } from '../rules'
import { Marks, path, Pin, type Drawn, type Screen } from '../screen'
import { sounds } from '../sound'

function Under({ spot, stage, state, playing }: Drawn<Picks>) {
  const whole = state.picked[0] === 'whole'
  const { links, breaks } = TOWNS[stage]
  return (
    <svg className="absolute inset-0 h-full w-full" aria-hidden>
      {breaks.map((p) => <polyline key={p} points={path(spot, lineOf(model, p))} fill="none" stroke={whole ? '#38bdf8' : '#ef4444'} strokeWidth="7" strokeLinecap="round" />)}
      {playing && links.map((k) => {
        const points = path(spot, LINKS[k].map((id) => model.coords.get(id)!))
        const built = state.picked.includes(k)
        return (
          <g key={k} fill="none" strokeLinecap="round">
            <polyline points={points} stroke="#0f172a" strokeWidth={built ? 15 : 8} />
            <polyline points={points} stroke={built ? '#22d3ee' : '#fde047'} strokeWidth={built ? 10 : 4} strokeDasharray={built ? undefined : '2 11'} />
            {built && <polyline points={points} className="am-flow" stroke="#fff" strokeWidth="4" />}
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
            <Geyser />
            <span className="absolute -bottom-3 left-1/2 -translate-x-1/2 rounded-full border-2 border-white bg-slate-950 px-1.5 text-base">{safe[i] ? '✅' : '❌'}</span>
          </div>
        </Pin>
      ))}
      {playing && (
        <Marks
          spot={spot}
          open={open}
          act={act}
          point={point}
          marks={links.map((k, i) => {
            const built = state.picked.includes(k)
            return { key: k, at: spot.at(between(model, ...LINKS[k])), label: `New pipe ${i + 1}${built ? ', built' : ''}`, done: built, ring: built ? 'border-cyan-300' : undefined, face: built ? <span className="text-2xl">💧</span> : <Plus className="h-8 w-8 text-yellow-300" strokeWidth={4} /> }
          })}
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
  room: () => ({ top: 140, bottom: 120 }),
  tanks: true,
  left: (n, s) => [{ icon: '🔧', name: 'Pipes left', what: 'new pipes', n: TOWNS[n].coins - s.picked.length }],
  sound: () => sounds.move(),
}
