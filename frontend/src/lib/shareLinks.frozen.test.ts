/**
 * Share links must keep working: every link in e2e/share-links.json (frozen, never
 * regenerated) still reads, names an example this version has, and every file that
 * example opens with is still in public/examples. e2e/share-links.mjs opens the same
 * links in a browser (CI job share-links, and daily against saturday-swmm.com).
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { decodeShare } from './shareLink'
import { EXAMPLE_GIS, EXAMPLES, isExample, PAIRS, SAVED_SPILLS } from '../viewer/examples'

const root = fileURLToPath(new URL('../../', import.meta.url))
const ex = (p: string) => `${root}public/examples/${p}`
/** Made at deploy time by the Website workflow (too big for git), from the desktop example. */
const BUILT_AT_DEPLOY: Record<string, string> = {
  'bellinge.inp': 'examples/Bellinge_SWMM/BellingeSWMM_v021_nopervious.inp',
  'bellinge.rpt': 'scripts/build_viewer_example.py',
  'bellinge.out': 'scripts/build_viewer_example.py',
}
const have = (f: string) => existsSync(ex(f)) || (BUILT_AT_DEPLOY[f] !== undefined && existsSync(`${root}../${BUILT_AT_DEPLOY[f]}`))
const { links } = JSON.parse(readFileSync(`${root}e2e/share-links.json`, 'utf8')) as { links: { name: string; hash: string; inp: string; run?: string }[] }

/** Every file opening this example fetches (or needs to have been built from). */
function filesOf(key: keyof typeof EXAMPLES): string[] {
  const out: string[] = [...EXAMPLES[key]]
  const pair = PAIRS[key]
  if (pair) {
    const others = [pair.other, ...(pair.more ?? []).map((m) => m.other)]
    for (const o of others) out.push(`${pair.dir}/${pair.stem}${o}.rpt`, `${pair.dir}/${pair.stem}${o}.out`)
    if (pair.twod) for (const o of others) out.push(`${pair.dir}/${pair.stem}${o}.ss2d.gz`)
    if (pair.lid) {
      const idx = `${pair.dir}/${pair.stem}.lid/index.json`
      out.push(idx)
      if (existsSync(ex(idx))) for (const n of JSON.parse(readFileSync(ex(idx), 'utf8')) as string[]) out.push(`${pair.dir}/${pair.stem}.lid/${n}`)
    }
    if (pair.storms) {
      const idx = `${pair.dir}/storms/storms.json`
      out.push(idx)
      if (existsSync(ex(idx))) for (const s of (JSON.parse(readFileSync(ex(idx), 'utf8')) as { storms: { file: string }[] }).storms) out.push(`${pair.dir}/storms/${s.file}`)
    }
  }
  for (const g of EXAMPLE_GIS[key] ?? []) if ('file' in g) out.push(g.file)
  return out
}

describe('frozen share links', () => {
  it('has links for every example', () => {
    const named = new Set(links.map((l) => l.name.split(':')[0]))
    for (const key of Object.keys(EXAMPLES)) expect(named, `add a link for the new example "${key}" to e2e/share-links.json`).toContain(key)
  })

  for (const l of links) {
    it(l.name, async () => {
      const value = /share=([^&]+)/.exec(l.hash)?.[1] ?? ''
      const s = await decodeShare(value)
      expect(s, 'the link no longer reads').not.toBeNull()
      const m = s!.m as { e?: string }
      expect(m.e && isExample(m.e), `example "${m.e}" is gone: keep its key (or alias it) so old links open`).toBe(true)
      const key = m.e as keyof typeof EXAMPLES
      expect(EXAMPLES[key][0].split('/').pop()).toBe(l.inp)
      const missing = filesOf(key).filter((f) => !have(f))
      expect(missing, 'files the example opens with are missing from public/examples').toEqual([])
      // The run the link shows and compares with, by name.
      const pair = PAIRS[key]
      const labels = pair ? [pair.label, pair.otherLabel, ...(pair.more ?? []).map((x) => x.otherLabel)] : []
      for (const label of [s!.r, s!.k].filter(Boolean)) expect(labels, `run "${label}" is no longer named so`).toContain(label)
    })
  }

  it('saved spills are still there', () => {
    for (const prefix of Object.values(SAVED_SPILLS)) {
      expect(existsSync(ex(`${prefix}.spill.json`)), prefix).toBe(true)
      expect(existsSync(ex(`${prefix}.spill.bin.gz`)), prefix).toBe(true)
    }
  })
})
