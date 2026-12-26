/** Level 7: pressure dials, holes where the player dug, and day or night. */
import { Plus } from 'lucide-react'
import { Dial, House } from '../art'
import { model } from '../kit'
import { dropAt, HUNTS, leaks as rules, SPOTS, type Hunt } from '../leaks'
import { Marks, Panel, type Drawn, type Mark, type Screen } from '../screen'
import { cn } from '../../../lib/cn'
import { sounds } from '../sound'

/** The pressure drop (psi) that puts a dial at its lowest, by stage and by night or day. */
const LOWEST = (n: number, night: boolean) => (n === 0 ? 32 : n === 1 ? 14 : night ? 11 : 21)

function Draw({ spot, stage: n, state, run, playing, open, act, point }: Drawn<Hunt>) {
  const hunt = HUNTS[n]
  const placing = state.gauges.length < (hunt.gauges ?? 0)
  const marks = hunt.spots.map((k): Mark => {
    const at = spot.at(model.coords.get(k)!)
    const street = SPOTS[k]
    if (state.dug.includes(k)) {
      const hit = hunt.leaks.includes(k)
      return { key: k, at, label: `${street}, ${hit ? 'leak fixed' : 'no leak here'}`, done: true, ring: hit ? 'border-green-400' : 'border-slate-500', face: <span className="text-2xl">{hit ? '✅' : '🕳️'}</span> }
    }
    if (!state.gauges.includes(k)) return { key: k, at, label: placing ? `Put a gauge on ${street}` : `Dig on ${street}`, face: placing ? <Plus className="h-8 w-8 text-yellow-300" strokeWidth={4} /> : <span className="text-2xl">⛏️</span>, ring: 'border-dashed border-yellow-300' }
    const drop = dropAt(run, k)
    return { key: k, at, label: `Gauge on ${street}, down ${Math.round(drop)} psi. Dig here`, face: <Dial f={1 - drop / LOWEST(n, state.night)} />, tag: `▼ ${Math.round(drop)} psi` }
  })
  return (
    <>
      <div className="absolute inset-0 bg-indigo-950 transition-opacity duration-700" style={{ opacity: hunt.clock && state.night ? 0.45 : 0 }} />
      {playing && <Marks spot={spot} open={open} act={act} point={point} marks={marks} gap={68} bottom={hunt.clock ? 160 : 70} />}
      {playing && hunt.clock && (
        <Panel>
          <button type="button" onClick={() => act('night')} disabled={!open} aria-label={state.night ? 'Night. Switch to day' : 'Day. Switch to night'} data-key="night" className={cn('pointer-events-auto relative flex h-[84px] w-40 touch-manipulation items-center justify-center gap-3 rounded-3xl border-4 text-4xl shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white', state.night ? 'border-indigo-300 bg-indigo-700' : 'border-amber-100 bg-amber-400', point === 'night' && 'am-pulse')}>
            <span className={cn(state.night && 'opacity-30')}>☀️</span>
            <span className={cn(!state.night && 'opacity-30')}>🌙</span>
            {point === 'night' && <span className="am-hand pointer-events-none absolute -top-10 left-1/2 -ml-3 text-3xl" aria-hidden>👇</span>}
          </button>
        </Panel>
      )}
    </>
  )
}

export const leaks: Screen<Hunt> = {
  rules,
  opening: 'Downingtown',
  zapped: 'Drip… drip… drip…',
  ask: 'Find the hidden leak!',
  lesson: 'Low pressure gives a leak away!',
  Lesson: () => (
    <div className="flex items-center gap-3" role="img" aria-label="A low gauge shows where the leak is. Dig there and fix it.">
      <span className="h-14 w-14"><Dial f={0.05} /></span>
      <span className="text-4xl">➜ ⛏️ ➜</span>
      <House level={0} />
    </div>
  ),
  Draw,
  room: (n) => ({ top: HUNTS[n].gauges ? 250 : 200, bottom: HUNTS[n].clock ? 230 : 170 }),
  panel: (n) => Boolean(HUNTS[n].clock),
  tanks: false,
  look: (n) => ['J15', ...HUNTS[n].spots],
  mains: () => [],
  keep: (n, spot) => HUNTS[n].spots.map((k) => spot.at(model.coords.get(k)!)),
  left: (n, s) => [
    ...(HUNTS[n].gauges && s.gauges.length < HUNTS[n].gauges! ? [{ icon: <span className="h-8 w-8"><Dial f={0.8} /></span>, name: 'Gauges left', what: 'gauges', n: HUNTS[n].gauges! - s.gauges.length }] : []),
    { icon: '⛏️', name: 'Digs left', what: 'digs', n: HUNTS[n].digs - s.dug.length },
  ],
  sound: (key) => (key === 'night' ? sounds.valve() : sounds.move()),
}
