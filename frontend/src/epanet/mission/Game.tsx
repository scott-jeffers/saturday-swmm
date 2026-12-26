/** Picks the game screen: the alien game (level 1), the level map, or one of levels 2 to 8. */
import type { MissionName } from '../entry'
import LevelGame from './LevelGame'
import LevelMap from './LevelMap'
import { STAGE_SCENES, stageIn } from './levels'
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

const SCREENS = { towers, pumps, pipes, loops, fire, leaks, fresh }

export default function Game({ mission, search }: { mission: MissionName; search: string }) {
  const stage = stageIn(search)
  if (mission === 'water') return <LevelMap />
  if (mission === 'alien') return <Mission key={stage} only={stage == null ? undefined : STAGE_SCENES[stage]} />
  // Each screen only ever sees its own level's state.
  return <LevelGame key={`${mission} ${stage}`} screen={SCREENS[mission] as unknown as Screen<unknown>} first={stage ?? 0} />
}
