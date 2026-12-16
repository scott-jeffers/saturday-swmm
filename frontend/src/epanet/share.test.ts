// @vitest-environment node
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEpanet } from './inp'
import { EPANET_EXAMPLES } from './entry'
import { decodeInp, encodeInp, readShare, shareHash } from './share'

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
})
