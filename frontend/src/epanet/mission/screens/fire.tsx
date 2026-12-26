/** Level 6: the fires, the hydrants near them, the truck and its hose, and the pumps. */
import { Fan } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { Fire, House, Hydrant, School, Truck } from '../art'
import { CALLS, fire as rules, FIRES, flowAt, NEEDS, type Fighting } from '../fire'
import { model, Pill } from '../kit'
import { Marks, Panel, Pin, Switch, type Drawn, type Screen } from '../screen'
import { sounds } from '../sound'

const at = (id: string) => model.coords.get(id)!

function Draw({ spot, stage: n, state, run, hour, playing, open, act, point }: Drawn<Fighting>) {
  const call = CALLS[n]
  const clock = rules.stages[n].clock
  const left = clock && Math.max(0, clock.hours - hour)
  const won = rules.status(n, state, [run], 0).won
  return (
    <>
      <svg className="absolute inset-0 h-full w-full" aria-hidden>
        {call.fires.map((f) => {
          if (!state.trucks[f]) return null
          const [a, b] = [spot.at(at(state.trucks[f])), spot.at(at(FIRES[f].node))]
          const w = 3 + 9 * Math.min(1, flowAt(state, f, run) / NEEDS)
          const d = `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${Math.min(a.y, b.y) - 40} ${b.x} ${b.y - 14}`
          return (
            <g key={f} fill="none" strokeLinecap="round">
              <path d={d} stroke="#0f172a" strokeWidth={w + 5} />
              <path d={d} stroke="#38bdf8" strokeWidth={w} />
              <path d={d} className="am-flow" stroke="#fff" strokeWidth={w / 3} />
            </g>
          )
        })}
      </svg>
      {call.fires.map((f) => {
        const q = flowAt(state, f, run)
        const put = state.lit && q >= NEEDS && won
        return (
          <Pin key={f} at={spot.at(at(FIRES[f].node))}>
            <div className="relative flex flex-col items-center" role="img" aria-label={`${put ? 'The fire is out at' : state.lit ? 'Fire at' : ''} ${FIRES[f].name}`} data-fire={f}>
              {state.lit && !put && <span className="absolute bottom-6"><Fire size={1.25 - 0.7 * Math.min(1, q / NEEDS)} /></span>}
              {f === 'school' ? <School dry={false} /> : <House level={state.lit && !put ? 2 : 0} />}
            </div>
          </Pin>
        )
      })}
      {playing && (
        <Marks
          spot={spot}
          open={open}
          act={act}
          point={point}
          gap={72}
          bottom={call.pumps ? 170 : 60}
          marks={call.fires.flatMap((f) =>
            FIRES[f].hydrants.map((h, i) => {
              const here = state.trucks[f] === h
              return { key: h, at: spot.at(at(h)), label: `Hydrant ${i + 1} near ${FIRES[f].name}${here ? ', truck here' : ''}`, done: here, ring: here ? 'border-sky-300' : undefined, face: here ? <Truck /> : <span className="scale-75"><Hydrant /></span>, tag: here ? `${flowAt(state, f, run).toFixed(1)} cfs` : undefined }
            }),
          )}
        />
      )}
      {playing && (left != null || call.pumps > 0) && (
        <Panel>
          {left != null && (
            <Pill label={`${Math.ceil(left)} seconds left`} bad={left < 10}>
              ⏱ <span className={cn('w-8 text-right', left < 10 && 'text-red-300')}>{Math.ceil(left)}</span>
            </Pill>
          )}
          {Array.from({ length: call.pumps }, (_, i) => (
            <Switch key={i} k={`pump:${i}`} on={state.on.includes(i)} name={`Pump ${i + 1}`} icon={<Fan className="h-9 w-9" />} act={act} open={open} point={point} />
          ))}
        </Panel>
      )}
    </>
  )
}

export const fire: Screen<Fighting> = {
  rules,
  opening: 'Downingtown',
  zapped: 'FIRE!',
  ask: 'Find a strong hydrant!',
  lesson: 'Big pipes and full towers fight fires!',
  Lesson: () => (
    <div className="flex items-end gap-3" role="img" aria-label="A strong hydrant puts the fire out.">
      <Hydrant />
      <Truck />
      <span className="self-center text-4xl">➜</span>
      <Fire size={0.7} />
      <span className="self-center text-4xl">➜</span>
      <House level={0} />
    </div>
  ),
  Draw,
  room: (n) => ({ top: 170, bottom: n ? 270 : 160 }),
  panel: (n) => n > 0,
  tanks: false,
  mains: () => [],
  keep: (n, spot) => CALLS[n].fires.flatMap((f) => [FIRES[f].node, ...FIRES[f].hydrants]).map((id) => spot.at(at(id))),
  look: (n) => CALLS[n].fires.flatMap((f) => [FIRES[f].node, ...FIRES[f].hydrants]),
  clear: Object.values(FIRES).flatMap((f) => [f.node, ...f.hydrants]),
  sound: (key) => (key.startsWith('pump') ? sounds.valve() : sounds.move()),
}
