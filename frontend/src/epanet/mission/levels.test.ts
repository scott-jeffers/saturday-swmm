import { describe, expect, it } from 'vitest'
import { missionIn } from '../entry'
import { SCENES } from './alien'
import { isOpen, LEVELS, STAGE_SCENES, stageAt, stageIn, starsByLevel } from './levels'

describe('The level map', () => {
  it('opens one stage at a time, and the next level after hard', () => {
    const none = starsByLevel([], [])
    expect(LEVELS.map((_, i) => [0, 1, 2].map((k) => isOpen(none, i, k)))[0]).toEqual([true, false, false])
    expect(isOpen(none, 1, 0)).toBe(false)
    const valves = starsByLevel([3, 0, 0, 2, 0, 0, 0, 1], [])
    expect([0, 1, 2].map((k) => isOpen(valves, 0, k))).toEqual([true, true, true])
    expect([0, 1, 2].map((k) => isOpen(valves, 1, k))).toEqual([true, false, false])
    // Levels that aren't built yet stay shut whatever was won.
    expect(isOpen(starsByLevel([3, 3, 3, 3, 3, 3, 3, 3], [3, 3, 3]), 2, 0)).toBe(false)
  })
  it('stages are real scenes, and their addresses open them', () => {
    expect(STAGE_SCENES.every((i) => SCENES[i])).toBe(true)
    for (const level of ['alien', 'towers'] as const)
      for (const k of [0, 1, 2]) {
        const q = stageAt(level, k).split('?')[1]
        expect(missionIn(`?${q}`)).toBe(level)
        expect(stageIn(`?${q}`)).toBe(k)
      }
    expect(stageIn('?mission=alien')).toBeUndefined()
    expect(stageIn('?mission=towers&stage=9')).toBeUndefined()
  })
})
