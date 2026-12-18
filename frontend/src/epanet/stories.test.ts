// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import type { ShareExtras } from './share'
import { STORY_NAMES, storyByName, storyFor } from './stories'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')

describe('showcase stories', () => {
  it.each(STORY_NAMES)('%s: every line names a tour scenario, every scenario has a line, Show me points at real things', (name) => {
    const story = storyByName(name)!
    const tour = JSON.parse(ex(name.replace(/\.inp$/, '.showcase.json'))) as ShareExtras
    const names = tour.scenarios!.items.map((i) => i.name)
    expect(names[0]).toBe(story.base)
    expect(Object.keys(story.lines).sort()).toEqual([...names].sort())
    const m = parseEpanet(ex(name))
    for (const l of Object.values(story.lines)) {
      expect(l.show.p).toBeGreaterThanOrEqual(0)
      expect(l.show.p).toBeLessThanOrEqual(72)
      if (l.show.at) expect(m.nodes.has(l.show.at), l.show.at).toBe(true)
    }
  })

  it('shows only while the tour is loaded', () => {
    expect(storyFor('Downingtown.inp', 'Average day')?.title).toMatch(/Downingtown/)
    expect(storyFor('Downingtown.inp', 'Base')).toBeNull()
    expect(storyFor('Mine.inp', 'Average day')).toBeNull()
  })
})
