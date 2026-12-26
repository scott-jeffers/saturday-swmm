/** Level 4: the mains, drawn as wide as they are, and a button on each to swap it. */
import { House, PipeEnd } from '../art'
import { model } from '../kit'
import { JOBS, MAINS, NEW_HOMES, pipes as rules, pipesOf, type Main } from '../pipes'
import { lineOf, middleOf, type Picks } from '../rules'
import { Marks, path, Pin, type Drawn, type Screen } from '../screen'
import { sounds } from '../sound'
import { WEAK_PSI } from '../alien'

/** A main as it is now: squeezed, as it was, or grown. */
const now = (n: number, s: Picks, k: Main) => (s.picked.includes(k) ? 'new' : JOBS[n].grow ? 'plain' : 'skinny')

function Under({ spot, stage, state }: Drawn<Picks>) {
  return (
    <svg className="absolute inset-0 h-full w-full" aria-hidden>
      {JOBS[stage].mains.map((k) => {
        const is = now(stage, state, k)
        return pipesOf(k).map((id) => {
          const points = path(spot, lineOf(model, id))
          return (
            <g key={id} fill="none" strokeLinecap="round" strokeLinejoin="round">
              <polyline points={points} stroke="#0f172a" strokeWidth={is === 'new' ? 17 : is === 'plain' ? 11 : 7} />
              <polyline points={points} stroke={is === 'new' ? '#38bdf8' : is === 'plain' ? '#94a3b8' : '#ef4444'} strokeWidth={is === 'new' ? 12 : is === 'plain' ? 7 : 3} />
            </g>
          )
        })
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
        <Pin at={homes}>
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
          marks={JOBS[stage].mains.map((k) => {
            const is = now(stage, state, k)
            return { key: k, at: spot.at(middleOf(model, pipesOf(k))), label: `${MAINS[k].name}, ${is === 'new' ? 'wide pipe' : is === 'plain' ? 'make this pipe bigger' : 'skinny pipe, swap it'}`, done: is === 'new', ring: is === 'new' ? 'border-sky-300' : undefined, face: <PipeEnd size={is === 'new' ? 0.95 : is === 'plain' ? 0.6 : 0.25} bad={is === 'skinny'} /> }
          })}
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
  room: () => ({ top: 130, bottom: 120 }),
  tanks: true,
  left: (n, s) => [{ icon: '🔧', name: 'Pipes left', what: 'pipes', n: JOBS[n].coins - s.picked.length }],
  sound: () => sounds.move(),
}
