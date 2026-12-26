/** The level map (#/epanet?mission=water): each level is one part of a water system, with an easy, a medium and a hard stage. */
import { Cylinder, Droplets, Fan, Flame, Lock, RefreshCw, Search } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn } from '../../lib/cn'
import { SCENES } from './alien'
import { BigTower, Ufo, Wheel } from './art'
import { SMALL_PRINT, Stars } from './kit'
import { isOpen, LEVELS, STAGE_NAMES, stageAt, starsByLevel, type LevelId } from './levels'
import { readStars, TOWER_STARS } from './progress'
import { loadVoice, wakeSound } from './sound'

const PICTURE: Record<LevelId, React.ReactNode> = {
  valves: <span className="h-16 w-16"><Wheel shut={false} /></span>,
  towers: <BigTower legs={3} piece={8} id="map" />,
  pumps: <Fan className="h-12 w-12" />,
  pipes: <Cylinder className="h-12 w-12 rotate-90" />,
  loops: <RefreshCw className="h-12 w-12" />,
  fire: <Flame className="h-12 w-12" />,
  leaks: <Search className="h-12 w-12" />,
  fresh: <Droplets className="h-12 w-12" />,
}
const STAGE_COLOUR = ['bg-green-500 hover:bg-green-400', 'bg-amber-400 hover:bg-amber-300', 'bg-rose-500 hover:bg-rose-400']

export default function LevelMap() {
  const navigate = useNavigate()
  const alien = readStars(SCENES.length)
  const stars = starsByLevel(alien, readStars(STAGE_NAMES.length, TOWER_STARS))
  const total = Object.values(stars).flat().reduce((a, b) => a + b, 0)
  // A tap here unlocks the sound for the level it opens.
  const go = (to: string) => {
    wakeSound()
    loadVoice()
    navigate(to)
  }
  return (
    <div className="h-full min-h-0 select-none overflow-auto bg-gradient-to-b from-indigo-950 via-slate-900 to-sky-950 text-white" data-testid="level-map">
      <div className="mx-auto flex max-w-5xl flex-col items-center gap-5 px-4 py-5 sm:py-8">
        <header className="flex items-center gap-4">
          <span className="hidden w-32 sm:block" aria-hidden><Ufo mood="drinking" /></span>
          <div className="text-center">
            <h1 className="m-0 text-3xl font-black sm:text-5xl">Save Downingtown</h1>
            <p className="m-0 mt-1 text-xl font-bold text-yellow-300" aria-label={`${total} stars`}>⭐ {total}</p>
          </div>
        </header>
        <ol className="m-0 grid w-full list-none grid-cols-2 gap-3 p-0 sm:gap-4 lg:grid-cols-4">
          {LEVELS.map((l, i) => (
            <li key={l.id} data-level={l.id} className={cn('flex flex-col items-center gap-2 rounded-3xl border-4 p-3 text-center', l.ready ? 'col-span-2 border-sky-400 bg-slate-900' : 'border-white/10 bg-white/5 text-slate-400', l.ready && !isOpen(stars, i, 0) && 'border-white/20')}>
              <span className="flex h-20 items-center justify-center" aria-hidden>{PICTURE[l.id]}</span>
              <h2 className="m-0 text-xl font-black">{i + 1}. {l.name}</h2>
              {l.ready ? (
                <div className="grid w-full grid-cols-3 gap-2">
                  {STAGE_NAMES.map((name, k) => {
                    const open = isOpen(stars, i, k)
                    const won = stars[l.id]?.[k] ?? 0
                    return (
                      <button key={name} type="button" disabled={!open} onClick={() => go(stageAt(l.id === 'valves' ? 'alien' : 'towers', k))} aria-label={`${l.name}, ${name}${open ? (won ? `, ${won} of 3 stars` : '') : ', locked'}`} data-stage={k + 1} className={cn('flex min-h-16 flex-col items-center justify-center rounded-2xl px-1 py-2 text-lg font-black outline-none focus-visible:ring-4 focus-visible:ring-white', open ? `${STAGE_COLOUR[k]} text-slate-950` : 'bg-white/10 text-slate-300', open && !won && 'am-pulse')}>
                        {name}
                        <span className="text-xs">{open ? <Stars n={won} /> : <Lock className="h-4 w-4" />}</span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <span className="text-sm font-semibold">Coming soon</span>
              )}
              {l.id === 'valves' && (
                <button type="button" onClick={() => go('/epanet?mission=alien')} className="rounded-full bg-white/10 px-4 py-2 text-sm font-bold hover:bg-white/20">
                  🛸 All {SCENES.length} alien scenes
                </button>
              )}
            </li>
          ))}
        </ol>
        <p className="m-0 max-w-xl text-center text-xs text-slate-400">{SMALL_PRINT}</p>
      </div>
    </div>
  )
}
