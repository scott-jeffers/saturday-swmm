/** The level map's facts: every level, its three stages, and which are open. */
import { EPANET_PATH } from '../entry'

export const STAGE_NAMES = ['Easy', 'Medium', 'Hard'] as const
/** The level map's address, and each level's. */
export const MAP_AT = `${EPANET_PATH}?mission=water`
/** Level 1 is the alien game: its easy, medium and hard stages are these of its eight scenes. The rest are bonus rounds. */
export const STAGE_SCENES = [0, 3, 7]
export type LevelId = 'valves' | 'towers' | 'pumps' | 'pipes' | 'loops' | 'fire' | 'leaks' | 'fresh'
export const LEVELS: { id: LevelId; name: string }[] = [
  { id: 'valves', name: 'Valves' },
  { id: 'towers', name: 'Water towers' },
  { id: 'pumps', name: 'Pumps' },
  { id: 'pipes', name: 'Pipe size' },
  { id: 'loops', name: 'Loops' },
  { id: 'fire', name: 'Firefighting' },
  { id: 'leaks', name: 'Hidden leaks' },
  { id: 'fresh', name: 'Fresh water' },
]
export const stageAt = (level: LevelId, stage: number) => `${EPANET_PATH}?mission=${level === 'valves' ? 'alien' : level}&stage=${stage + 1}`

/** The stage an address asks for (0 to 2), or undefined for none. */
export function stageIn(search: string): number | undefined {
  const n = Number(new URLSearchParams(search).get('stage'))
  return n === 1 || n === 2 || n === 3 ? n - 1 : undefined
}

/** The level played last, so the map opens at it. */
export const last: { level: string | null } = { level: null }

export type StarsByLevel = Record<LevelId, number[]>
/** Stars by level and stage, from what each game kept. */
export const starsByLevel = (alien: number[], of: (level: LevelId) => number[]) =>
  Object.fromEntries(
    LEVELS.map(({ id }) => {
      const kept = id === 'valves' ? STAGE_SCENES.map((i) => alien[i]) : of(id)
      return [id, STAGE_NAMES.map((_, i) => kept[i] ?? 0)]
    }),
  ) as StarsByLevel

/** A stage opens once the one before it is won. The first of a level opens after the last level's hard stage. */
export function isOpen(stars: StarsByLevel, level: number, stage: number): boolean {
  if (stage > 0) return stars[LEVELS[level].id][stage - 1] > 0
  return level === 0 || stars[LEVELS[level - 1].id][2] > 0
}
/** Every stage of every level won. */
export const allWon = (stars: StarsByLevel) => Object.values(stars).flat().every((n) => n > 0)
