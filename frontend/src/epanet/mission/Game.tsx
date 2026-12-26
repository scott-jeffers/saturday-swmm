/** Picks the game screen: the alien game (level 1), the level map, or one of levels 2 to 8. */
import { useEffect, useState } from 'react'
import { Play } from 'lucide-react'
import type { MissionName } from '../entry'
import { Kylie, Ufo } from './art'
import { BIG, ToLevels } from './kit'
import LevelGame from './LevelGame'
import LevelMap from './LevelMap'
import { last, STAGE_SCENES, stageIn } from './levels'
import './mission.css'
import Mission from './Mission'
import type { Screen } from './screen'
import { fire } from './screens/fire'
import { fresh } from './screens/fresh'
import { leaks } from './screens/leaks'
import { loops } from './screens/loops'
import { pipes } from './screens/pipes'
import { pumps } from './screens/pumps'
import { towers } from './screens/towers'
import { loadVoice, soundReady, wakeSound } from './sound'

const SCREENS = { towers, pumps, pipes, loops, fire, leaks, fresh }

export default function Game({ mission, search }: { mission: MissionName; search: string }) {
  const stage = stageIn(search)
  const [started, setStarted] = useState(soundReady)
  useEffect(() => {
    if (mission !== 'water') last.level = mission === 'alien' ? 'valves' : mission
  }, [mission])
  if (mission === 'water') return <LevelMap />
  if (!started && !soundReady()) return <Start onStart={() => (wakeSound(), loadVoice(), setStarted(true))} />
  if (mission === 'alien') return <Mission key={stage} only={stage == null ? undefined : STAGE_SCENES[stage]} />
  // Each screen only ever sees its own level's state.
  return <LevelGame key={`${mission} ${stage}`} screen={SCREENS[mission] as unknown as Screen<unknown>} first={stage ?? 0} />
}

/** Browsers stay silent until the first tap, so a game opened from a link waits for one before its story starts. */
function Start({ onStart }: { onStart: () => void }) {
  return (
    <div className="relative flex h-full min-h-0 select-none flex-col items-center justify-center gap-6 overflow-auto bg-gradient-to-b from-indigo-950 via-slate-900 to-sky-950 p-4 text-center text-white" data-testid="start">
      <div className="absolute right-3 top-3"><ToLevels /></div>
      <div className="flex items-end gap-4">
        <span className="h-40 w-36 sm:h-56 sm:w-52"><Kylie /></span>
        <span className="w-32 self-start sm:w-48" aria-hidden><Ufo mood="drinking" /></span>
      </div>
      <h1 className="m-0 text-4xl font-black sm:text-6xl">Kylie Saves Downingtown</h1>
      <button type="button" autoFocus onClick={onStart} className={`am-pulse ${BIG}`}>
        <Play className="h-8 w-8" fill="currentColor" /> PLAY
      </button>
    </div>
  )
}
