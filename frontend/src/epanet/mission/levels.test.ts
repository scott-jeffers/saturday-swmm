import { describe, expect, it } from 'vitest'
import { missionIn, MISSIONS } from '../entry'
import { SCENES } from './alien'
import { allWon, isOpen, LEVELS, STAGE_SCENES, stageAt, stageIn, starsByLevel, type LevelId } from './levels'
import { LINES } from './lines'

const kept = (alien: number[], of: Partial<Record<LevelId, number[]>> = {}) => starsByLevel(alien, (id) => of[id] ?? [])

describe('The level map', () => {
  it('opens one stage at a time, and the next level after hard', () => {
    const none = kept([])
    expect([0, 1, 2].map((k) => isOpen(none, 0, k))).toEqual([true, false, false])
    expect(isOpen(none, 1, 0)).toBe(false)
    const valves = kept([3, 0, 0, 2, 0, 0, 0, 1])
    expect([0, 1, 2].map((k) => isOpen(valves, 0, k))).toEqual([true, true, true])
    expect([0, 1, 2].map((k) => isOpen(valves, 1, k))).toEqual([true, false, false])
    expect(isOpen(kept([], { towers: [3, 1, 1] }), 2, 0)).toBe(true)
    expect(allWon(valves)).toBe(false)
    expect(allWon(starsByLevel(Array(8).fill(1), () => [1, 2, 3]))).toBe(true)
  })
  it('every level has an address for each stage, and its lines', () => {
    expect(STAGE_SCENES.every((i) => SCENES[i])).toBe(true)
    for (const { id } of LEVELS)
      for (const k of [0, 1, 2]) {
        const q = stageAt(id, k).split('?')[1]
        expect(missionIn(`?${q}`)).toBe(id === 'valves' ? 'alien' : id)
        expect(stageIn(`?${q}`)).toBe(k)
        if (id !== 'valves') for (const line of [id, `${id}${k + 1}`, `${id}Won`]) expect(LINES).toHaveProperty(line)
      }
    expect(MISSIONS).toHaveLength(LEVELS.length + 1)
    expect(stageIn('?mission=alien')).toBeUndefined()
    expect(stageIn('?mission=towers&stage=9')).toBeUndefined()
  })
  it('the crew calls in every level, and nobody says the hero’s name aloud', () => {
    for (const { id } of LEVELS) if (id !== 'valves') expect(LINES[id], id).toBeTruthy()
    for (const line of Object.values(LINES)) expect(line).not.toMatch(/Kylie/i)
  })
})

describe('The voice', () => {
  it('speaks when the alien strikes in every level', () => {
    for (const { id } of LEVELS) if (id !== 'valves') expect(LINES).toHaveProperty(`${id}Zap`)
  })
})
