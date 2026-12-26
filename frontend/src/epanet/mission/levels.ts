/** The level map's facts: every level, its three stages, and which are open. */
import { EPANET_PATH } from '../entry'

export const STAGE_NAMES = ['Easy', 'Medium', 'Hard'] as const
/** The level map's address, and each level's. */
export const MAP_AT = `${EPANET_PATH}?mission=water`
/** Level 1 is the alien game: its easy, medium and hard stages are these of its eight scenes. The rest are bonus rounds. */
export const STAGE_SCENES = [0, 3, 7]
export const stageAt = (level: 'alien' | 'towers', stage: number) => `${EPANET_PATH}?mission=${level}&stage=${stage + 1}`

export type LevelId = 'valves' | 'towers' | 'pumps' | 'pipes' | 'loops' | 'fire' | 'leaks' | 'fresh'
export const LEVELS: { id: LevelId; name: string; ready: boolean }[] = [
  { id: 'valves', name: 'Valves', ready: true },
  { id: 'towers', name: 'Water towers', ready: true },
  { id: 'pumps', name: 'Pumps', ready: false },
  { id: 'pipes', name: 'Pipe size', ready: false },
  { id: 'loops', name: 'Loops', ready: false },
  { id: 'fire', name: 'Firefighting', ready: false },
  { id: 'leaks', name: 'Hidden leaks', ready: false },
  { id: 'fresh', name: 'Fresh water', ready: false },
]

/** The stage an address asks for (0 to 2), or undefined for none. */
export function stageIn(search: string): number | undefined {
  const n = Number(new URLSearchParams(search).get('stage'))
  return n === 1 || n === 2 || n === 3 ? n - 1 : undefined
}

/** Stars by level and stage, from what each game kept. */
export const starsByLevel = (alien: number[], towers: number[]): Partial<Record<LevelId, number[]>> => ({
  valves: STAGE_SCENES.map((i) => alien[i] ?? 0),
  towers: STAGE_NAMES.map((_, i) => towers[i] ?? 0),
})

/** A stage opens once the one before it is won. The first of a level opens after the last level's hard stage. */
export function isOpen(stars: Partial<Record<LevelId, number[]>>, level: number, stage: number): boolean {
  if (!LEVELS[level].ready) return false
  if (stage > 0) return (stars[LEVELS[level].id]?.[stage - 1] ?? 0) > 0
  return level === 0 || (stars[LEVELS[level - 1].id]?.[2] ?? 0) > 0
}
