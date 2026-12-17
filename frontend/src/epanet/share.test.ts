// @vitest-environment node
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { EPANET_EXAMPLES } from './entry'
import { decodeInp, encodeInp, readShare, readShareExtras, shareHash, shareHashWith } from './share'
import { applyPatch, patchOf } from './scenarioTree'

/**
 * Frozen EPANET share links. People have these in mail and chat: they must keep
 * opening forever. Append new forms; never edit or remove one.
 */
const FROZEN = [
  { hash: '#/epanet?ex=exton', example: 'exton' },
  { hash: '#/epanet?ex=net1', example: 'net1' },
  { hash: '#/epanet?ex=net2', example: 'net2' },
  { hash: '#/epanet?ex=net3', example: 'net3' },
  {
    hash: '#/epanet?inp=1zNY27DYBADEP7TJEREjZAR5CO4nLKAU3EADQ0sL9Q-FSWLfvZp6WkOWtpG-DEyETI4CZNbNVsERtjRwRec5XwlSN6y4TchYInVRty6Wf5UIT0bANJ4Fr_m-XYrxPT2MClDBvc',
    nodes: ['J1', 'R1'],
  },
]

describe('EPANET share links', () => {
  it('frozen links still open', async () => {
    for (const f of FROZEN) {
      const r = await readShare(f.hash.split('?')[1])
      expect(r, f.hash).not.toBeNull()
      if ('example' in f) {
        expect(r!.example).toBe(f.example)
        expect(EPANET_EXAMPLES.some((e) => e.key === f.example)).toBe(true)
        expect(existsSync(join(__dirname, 'examples', `${f.example === 'exton' ? 'Exton' : f.example!.replace('net', 'Net')}.inp`))).toBe(true)
      } else {
        const m = parseEpanet(r!.inp!)
        expect([...m.nodes.keys()].sort()).toEqual(f.nodes)
      }
    }
  })

  it('every example has a frozen link', () => {
    for (const e of EPANET_EXAMPLES) expect(FROZEN.some((f) => 'example' in f && f.example === e.key), e.key).toBe(true)
  })

  it('round-trips a model and its coordinate system', async () => {
    const text = '[TITLE]\nÜber net ✓\n[JUNCTIONS]\n J1 1\n[END]\n'
    expect(await decodeInp(await encodeInp(text))).toBe(text)
    const h = await shareHash({ inp: text, crs: 'EPSG:2272' })
    const r = await readShare(h.split('?')[1])
    expect(r).toMatchObject({ inp: text, crs: 'EPSG:2272', example: null })
  })

  it('carries the view, scenarios, saved items and read only as extras, and old links have none', async () => {
    const base = '[JUNCTIONS]\n J1 10 1\n J2 12 1\n[PIPES]\n P1 J1 J2 100 8 100\n[END]\n'
    const kid = base.replace(' P1 J1 J2 100 8 100', ' P1 J1 J2 100 12 100')
    const h = await shareHashWith(
      { inp: base, crs: 'EPSG:2272' },
      { view: { t: 'profile', p: 18, pf: 'J1', pt: 'J2' }, scenarios: { active: 1, items: [{ name: 'Base', patch: [] }, { name: 'Bigger', parent: 0, patch: patchOf(base, kid) }] }, kv: { graphs: [1] }, readOnly: true },
    )
    const q = h.split('?')[1]
    // The model part reads exactly as before.
    expect(await readShare(q)).toMatchObject({ inp: base, crs: 'EPSG:2272', example: null })
    const x = await readShareExtras(q)
    expect(x.view).toEqual({ t: 'profile', p: 18, pf: 'J1', pt: 'J2' })
    expect(x.readOnly).toBe(true)
    expect(x.embed).toBe(false)
    expect(x.kv).toEqual({ graphs: [1] })
    expect(parseEpanet(applyPatch(base, x.scenarios!.items[1].patch)).links.get('P1')!.attrs.Diameter).toBe(12)
    // Without extras the link is the old one, character for character.
    expect(await shareHashWith({ example: 'exton' }, {})).toBe(await shareHash({ example: 'exton' }))
    for (const f of FROZEN) expect(await readShareExtras(f.hash.split('?')[1])).toEqual({ view: undefined, scenarios: undefined, kv: undefined, readOnly: false, embed: false })
    // A damaged extra is dropped, the link still opens.
    expect((await readShareExtras('ex=exton&v=1zbroken')).view).toBeUndefined()
  })
})
