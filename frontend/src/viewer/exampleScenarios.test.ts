import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyEdits } from './exampleScenarios'

const root = join(__dirname, '../../..')

describe('example scenarios', () => {
  for (const [ex, stem] of [
    ['Drexel_Campus', 'drexel'],
    ['LID_Sample', 'lid-sample'],
    ['Philadelphia_Sanitary', 'philly-sanitary'],
    ['Exton_Stormwater', 'exton'],
    ['Exton_2D', 'exton-2d'],
    ['Exton_Roads_Creek', 'exton-roads'],
    ['Bellinge_Streets_Streams', 'bellinge-streets'],
    ['Storage_LID', 'storage-lid'],
    ['Tools_Tour', 'tools-tour'],
  ]) {
    it(`rebuilds ${stem}'s scenario model exactly`, () => {
      const idx = JSON.parse(readFileSync(join(root, 'examples', ex, 'scenarios.json'), 'utf8')) as { scenarios: { id: string; parent: string | null; inp: string }[] }
      const patches = JSON.parse(readFileSync(join(root, 'frontend/public/examples', stem, 'scenarios.patch.json'), 'utf8'))
      const base = readFileSync(join(root, 'frontend/public/examples', stem, `${stem}.inp`), 'utf8')
      for (const s of idx.scenarios.filter((x) => x.parent)) {
        const want = readFileSync(join(root, 'examples', ex, s.inp), 'utf8')
        expect(applyEdits(base, patches[s.id])).toBe(want)
      }
    })
  }
})
