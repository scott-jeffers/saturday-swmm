// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { EPANET_EXAMPLES, RETIRED_EXAMPLES, missionIn } from './entry'
import { decodeInp, encodeInp, layersForLink, mergeLayers, readShare, readShareExtras, shareHash, shareHashWith, type ShareExtras } from './share'
import { applyPatch, patchOf, withTourScenario } from './scenarioTree'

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
  { hash: '#/epanet?ex=philly', example: 'philly' },
  { hash: '#/epanet?ex=drexel', example: 'drexel' },
  { hash: '#/epanet?ex=downingtown', example: 'downingtown' },
]
const FILE: Record<string, string> = { exton: 'Exton', philly: 'Philly', drexel: 'Drexel', downingtown: 'Downingtown' }

describe('EPANET share links', () => {
  it('frozen links still open', async () => {
    for (const f of FROZEN) {
      const r = await readShare(f.hash.split('?')[1])
      expect(r, f.hash).not.toBeNull()
      if ('example' in f) {
        expect(r!.example).toBe(f.example)
        expect(EPANET_EXAMPLES.some((e) => e.key === f.example)).toBe(true)
        expect(existsSync(join(__dirname, 'examples', `${FILE[f.example!] ?? f.example!.replace('net', 'Net')}.inp`))).toBe(true)
      } else {
        const m = parseEpanet(r!.inp!)
        expect([...m.nodes.keys()].sort()).toEqual(f.nodes)
      }
    }
  })

  // Taken out on purpose (the county's terms forbid sharing its data): the link must still read, and say why.
  it('a link to a retired example explains itself', async () => {
    const r = await readShare('ex=gwinnett')
    expect(r!.example).toBe('gwinnett')
    expect(RETIRED_EXAMPLES.gwinnett).toMatch(/taken out/)
    for (const k of Object.keys(RETIRED_EXAMPLES)) expect(EPANET_EXAMPLES.some((e) => e.key === k), k).toBe(false)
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

describe('Links to the game and to one scenario', () => {
  // Sent to people: these must keep working, like the links above.
  it('the alien mission', () => {
    expect(missionIn('?mission=alien')).toBe('alien')
    expect(missionIn('?mission=nothing')).toBeNull()
    for (const f of FROZEN) expect(missionIn(f.hash.slice(f.hash.indexOf('?')))).toBeNull()
  })
  it('a scenario of an example by name', async () => {
    const q = 'ex=downingtown&open=thirsty-alien-at-a-hydrant'
    expect((await readShare(q))!.example).toBe('downingtown')
    const base = readFileSync(join(__dirname, 'examples/Downingtown.inp'), 'utf8')
    const tour = (JSON.parse(readFileSync(join(__dirname, 'examples/Downingtown.showcase.json'), 'utf8')) as ShareExtras).scenarios!
    const slug = new URLSearchParams(q).get('open')!
    // Someone with their own scenarios keeps them and gets this one.
    const mine = { items: [{ id: 'base', name: 'Average day', text: base }, { id: 's1', name: 'Mine', text: `${base}\n;x` }], active: 'base', compare: null }
    const r = withTourScenario(mine, tour, slug, base)!
    expect(r.set.items.map((i) => i.name)).toEqual(['Average day', 'Mine', 'Thirsty alien at a hydrant'])
    expect(parseEpanet(r.set.items[2].text).options['DEMAND MODEL']).toBe('PDA')
    expect(withTourScenario(r.set, tour, slug, base)!.set).toBe(r.set)
    expect(withTourScenario(mine, tour, 'no-such-thing', base)).toBeNull()
  })
})

describe('Share links carry added layers and the comparison', () => {
  it('round-trips layers, styles, basemap and compare without touching the plain link', async () => {
    const web = { id: 'w1', name: 'Parcels', type: 'tiles', visible: true, opacity: 0.6, web: { kind: 'xyz', url: 'https://tiles.example.org/{z}/{x}/{y}.png' }, data: { big: true } }
    const small = { id: 'f1', name: 'Hydrants', type: 'vector', visible: true, style: { color: '#ff0000' }, data: { type: 'FeatureCollection', features: [] } }
    const huge = { id: 'f2', name: 'Buildings', type: 'vector', data: { type: 'FeatureCollection', features: Array.from({ length: 4000 }, (_, i) => ({ type: 'Feature', properties: { i, pad: 'x'.repeat(40) }, geometry: null })) } }
    const { layers, left } = layersForLink([web, small, huge])
    expect(layers.map((l) => l.name)).toEqual(['Parcels', 'Hydrants'])
    expect('data' in layers[0]).toBe(false)
    expect(left).toEqual(['Buildings'])
    const t = { example: 'exton' }
    const hash = await shareHashWith(t, { layers: { layers, styles: { pipe: { color: '#000000' } } }, view: { b: 'light' }, scenarios: { active: 0, compare: 1, items: [{ name: 'Base', patch: [] }, { name: 'B', patch: [] }] } })
    const x = await readShareExtras(hash.split('?')[1])
    expect(x.layers?.layers.map((l) => l.name)).toEqual(['Parcels', 'Hydrants'])
    expect(x.layers?.styles).toEqual({ pipe: { color: '#000000' } })
    expect(x.view?.b).toBe('light')
    expect(x.scenarios?.compare).toBe(1)
    expect(await shareHashWith(t, { layers: { layers: [] } })).toBe(await shareHash(t))
  })
  it('merges a link’s layers without doubling ones already kept', () => {
    const a = { name: 'Parcels', web: { url: 'https://a' } }
    const b = { name: 'Hydrants' }
    expect(mergeLayers([a], [a, b, { name: 'Hydrants' }]).map((l) => l.name)).toEqual(['Parcels', 'Hydrants'])
  })
})
