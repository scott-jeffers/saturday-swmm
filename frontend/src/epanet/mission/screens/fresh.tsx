/** Level 8: a glass of water from each stale street, and the hydrants along it. */
import { Glass, House, Hydrant } from '../art'
import { ageAt, ends, fresh as rules, hydrants, STALE, STREETS, WEEKS } from '../fresh'
import { model } from '../kit'
import { pipesAlong } from '../streets'
import { endsOf, flowing, OLD, Tube, WATER } from '../mains'
import { type Picks } from '../rules'
import { Marks, Pin, type Drawn, type Mark, type Screen } from '../screen'
import { sounds } from '../sound'

const at = (id: string) => model.coords.get(id)!

function Under({ spot, stage, run }: Drawn<Picks>) {
  return (
    <svg className="absolute inset-0 h-full w-full" aria-hidden>
      {WEEKS[stage].streets.map((k) => {
        const pipes = pipesAlong(model, STREETS[k].end, STREETS[k].middle)
        const stale = (id: string) => Math.max(...endsOf(id).map((n) => ageAt(run, n))) > STALE
        return [true, false].map((s) => {
          const some = pipes.filter((id) => stale(id) === s)
          return some.length > 0 && <Tube key={`${k}${s}`} spot={spot} lines={flowing(run, some, run.last)} width={8} fill={s ? OLD : WATER} moving={!s} edge="#fde047" />
        })
      })}
    </svg>
  )
}

function Draw({ spot, stage, state, run, playing, open, act, point }: Drawn<Picks>) {
  const week = WEEKS[stage]
  const marks = week.streets.flatMap((k): Mark[] => {
    const street = STREETS[k]
    return [street.end, ...(week.middles ? [street.middle] : [])].map((id) => {
      const open = state.picked.includes(id)
      const stale = ageAt(run, id) > STALE
      return { key: id, at: spot.at(at(id)), label: `Hydrant ${id === street.end ? 'at the end of' : 'partway along'} ${street.name}, ${open ? 'flushing' : 'shut'}, water ${stale ? 'stale' : 'fresh'}`, done: open, ring: open ? 'border-sky-300' : stale ? 'border-amber-700' : 'border-yellow-300', face: open ? <span className="text-2xl">💦</span> : <span className="scale-75"><Hydrant /></span> }
    })
  })
  return (
    <>
      {week.streets.map((k) => {
        const p = spot.at(at(STREETS[k].end))
        const stale = ageAt(run, STREETS[k].end) > STALE
        return (
          <Pin key={k} at={{ x: Math.max(24, Math.min(spot.w - 24, p.x)), y: Math.max(140, p.y - (playing ? 32 : 4)) }}>
            <span className="block h-12 w-10" role="img" aria-label={`${STREETS[k].name}: ${stale ? 'stale' : 'fresh'} water`} data-street={k} data-stale={stale || undefined}><Glass stale={stale} /></span>
          </Pin>
        )
      })}
      {playing && <Marks spot={spot} open={open} act={act} point={point} marks={marks} gap={64} bottom={70} />}
    </>
  )
}

export const fresh: Screen<Picks> = {
  rules,
  opening: 'Downingtown',
  zapped: 'Yuck! Old water!',
  ask: 'The water is old and stale!',
  lesson: 'Moving water stays fresh!',
  Lesson: () => (
    <div className="flex items-center gap-3" role="img" aria-label="Open the hydrant at the end of the street and the old water runs out.">
      <span className="h-14 w-12"><Glass stale /></span>
      <span className="text-4xl">➜</span>
      <Hydrant />
      <span className="text-4xl">💦 ➜</span>
      <span className="h-14 w-12"><Glass stale={false} /></span>
      <House level={0} />
    </div>
  ),
  Draw,
  Under,
  room: (n) => ({ top: n ? 260 : 200, bottom: 190 }),
  tanks: false,
  look: (n) => ['J15', ...ends(n)],
  mains: () => [],
  keep: (n, spot) => hydrants(n).flatMap((id) => [spot.at(at(id)), { ...spot.at(at(id)), y: spot.at(at(id)).y - 50 }]),
  left: (n, s) => [{ icon: '💦', name: 'Hydrants left', what: 'hydrants to open', n: WEEKS[n].streets.length - s.picked.length }],
  sound: () => sounds.move(),
}
