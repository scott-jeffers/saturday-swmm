// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseEpanet } from '../inp'
import { ALONG, groundAlong, junctionsAlong, WALK } from './ground'
import { hillNodes, SITES, type SiteId } from './towers'

const text = readFileSync(join(__dirname, '../examples/Downingtown.inp'), 'utf8')
const m = parseEpanet(text)

it('the side view\'s ground matches the model where the towers stand and at the hill', () => {
  for (const id of Object.keys(SITES) as SiteId[]) expect(Math.abs(groundAlong(ALONG[id]) - SITES[id].ground), id).toBeLessThan(5)
  for (const [node, feet] of [['SOUTHWIND_S', ALONG.foot], ['J429', ALONG.top]] as const) expect(Math.abs(groundAlong(feet) - Number(m.nodes.get(node)!.attrs.Elevation)), node).toBeLessThan(5)
  WALK.slice(1).forEach((s, i) => expect(s.feet).toBeGreaterThan(WALK[i].feet))
})

it('its homes stand about as high as the ground drawn under them', () => {
  const hill = hillNodes(text)
  const homes = [...junctionsAlong(m, ALONG.norwood + 500, ALONG.foot - 400, 7, (id) => !hill.has(id)), ...junctionsAlong(m, ALONG.foot + 500, ALONG.top, 3, (id) => hill.has(id))]
  expect(new Set(homes.map((h) => h.id)).size).toBe(10)
  for (const h of homes) expect(Math.abs(Number(m.nodes.get(h.id)!.attrs.Elevation) - groundAlong(h.feet)), h.id).toBeLessThan(25)
})
