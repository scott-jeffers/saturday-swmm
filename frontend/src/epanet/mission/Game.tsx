/** Picks the game screen: the alien game (level 1), the level map, or the water towers (level 2). */
import type { MissionName } from '../entry'
import LevelMap from './LevelMap'
import { STAGE_SCENES, stageIn } from './levels'
import './mission.css'
import Mission from './Mission'
import Towers from './Towers'

export default function Game({ mission, search }: { mission: MissionName; search: string }) {
  const stage = stageIn(search)
  if (mission === 'water') return <LevelMap />
  if (mission === 'towers') return <Towers first={stage ?? 0} />
  return <Mission only={stage == null ? undefined : STAGE_SCENES[stage]} />
}
