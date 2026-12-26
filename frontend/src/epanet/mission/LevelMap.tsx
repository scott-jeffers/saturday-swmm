/** The level map (#/epanet?mission=water): each level is one part of a water system, with an easy, a medium and a hard stage. */
import { Fan, Lock } from 'lucide-react'
import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { cn } from '../../lib/cn'
import { SCENES } from './alien'
import { BigTower, Dial, Fire, Glass, Kylie, PipeEnd, Ufo, Wheel } from './art'
import { SMALL_PRINT, Stars } from './kit'
import { allWon, isOpen, last, LEVELS, STAGE_NAMES, stageAt, starsByLevel, type LevelId } from './levels'
import { readStars, starsKey } from './progress'
import { loadVoice, wakeSound } from './sound'

const PICTURE: Record<LevelId, React.ReactNode> = {
  valves: <span className="h-14 w-14"><Wheel shut={false} /></span>,
  towers: <BigTower legs={2} piece={8} id="map" />,
  pumps: <Fan className="h-14 w-14 text-green-400" />,
  pipes: <span className="h-14 w-14"><PipeEnd size={0.9} /></span>,
  loops: <span className="text-5xl">🔁</span>,
  fire: <Fire size={0.8} />,
  leaks: <span className="h-14 w-14"><Dial f={0.1} /></span>,
  fresh: <span className="h-14 w-12"><Glass stale={false} /></span>,
}
const STAGE_COLOUR = ['bg-green-500 hover:bg-green-400', 'bg-amber-400 hover:bg-amber-300', 'bg-rose-500 hover:bg-rose-400']

export default function LevelMap() {
  const navigate = useNavigate()
  const stars = starsByLevel(readStars(SCENES.length), (id) => readStars(STAGE_NAMES.length, starsKey(id)))
  const total = Object.values(stars).flat().reduce((a, b) => a + b, 0)
  const all = allWon(stars)
  // Back from a level, the map opens at it.
  const here = useCallback((el: HTMLLIElement | null) => el?.scrollIntoView({ block: 'center' }), [])
  // A tap here unlocks the sound for the level it opens.
  const go = (to: string) => {
    wakeSound()
    loadVoice()
    navigate(to)
  }
  return (
    <div className="h-full min-h-0 select-none overflow-auto bg-gradient-to-b from-indigo-950 via-slate-900 to-sky-950 text-white" data-testid="level-map">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-4 py-4 sm:py-6">
        <header className="flex items-center gap-3 sm:gap-6">
          <span className="h-28 w-24 shrink-0 sm:h-32 sm:w-28"><Kylie /></span>
          <div className="text-center">
            <h1 className="m-0 text-3xl font-black sm:text-5xl">Kylie Saves Downingtown</h1>
            <p className="m-0 mt-1 text-sm font-bold text-pink-300 sm:text-lg">{all && 'You saved the whole town! '}The hero we didn’t know, but the hero we need</p>
            <p className="m-0 mt-1 text-xl font-bold text-yellow-300" aria-label={`${total} of ${LEVELS.length * 9} stars`}>⭐ {total} / {LEVELS.length * 9}</p>
          </div>
          <span className="hidden w-32 shrink-0 sm:block" aria-hidden><Ufo mood={all ? 'angry' : 'drinking'} /></span>
        </header>
        <ol className="m-0 grid w-full list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-4">
          {LEVELS.map((l, i) => {
            const ready = isOpen(stars, i, 0)
            return (
              <li key={l.id} ref={i > 0 && l.id === last.level ? here : undefined} data-level={l.id} className={cn('flex flex-col items-center gap-2 rounded-3xl border-4 p-3 text-center', ready ? 'border-sky-400 bg-slate-900' : 'border-white/10 bg-white/5')}>
                <div className="flex items-center gap-3 sm:flex-col sm:gap-1">
                  <span className={cn('flex h-16 w-16 items-center justify-center', !ready && 'opacity-40 grayscale')} aria-hidden>{PICTURE[l.id]}</span>
                  <h2 className="m-0 text-xl font-black">{i + 1}. {l.name}</h2>
                </div>
                <div className="grid w-full grid-cols-3 gap-2">
                  {STAGE_NAMES.map((name, k) => {
                    const open = isOpen(stars, i, k)
                    const won = stars[l.id][k]
                    return (
                      <button key={name} type="button" disabled={!open} onClick={() => go(stageAt(l.id, k))} aria-label={`${l.name}, ${name}${open ? (won ? `, ${won} of 3 stars` : '') : ', locked'}`} data-stage={k + 1} className={cn('flex min-h-14 flex-col items-center justify-center rounded-2xl px-1 py-2 text-base font-black outline-none focus-visible:ring-4 focus-visible:ring-white', open ? `${STAGE_COLOUR[k]} text-slate-950` : 'bg-white/10 text-slate-300', open && !won && 'am-pulse')}>
                        {name}
                        <span className="text-[11px]">{open ? <Stars n={won} /> : <Lock className="h-4 w-4" />}</span>
                      </button>
                    )
                  })}
                </div>
              </li>
            )
          })}
        </ol>
        <button type="button" onClick={() => go('/epanet?mission=alien')} className="rounded-full bg-white/10 px-5 py-2.5 font-bold hover:bg-white/20">
          🛸 All {SCENES.length} alien scenes
        </button>
        <p className="m-0 max-w-xl text-center text-xs text-slate-400">{SMALL_PRINT}</p>
      </div>
    </div>
  )
}
