// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { setAttr } from './edit'
import { compareRows, descendants, makeBase, outOfDate, rebase, scenarioNumbers, treeOrder, updateFromParent, type TreeScenario } from './scenarioTree'
import type { ScenarioSet } from './scenarios'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const T = (r: ReturnType<typeof setAttr>) => ('text' in r ? r.text : '')
const set = (items: TreeScenario[], active = items[0].id): ScenarioSet => ({ items, active, compare: null })

describe('Scenario tree', () => {
  it('orders children under their parents and finds descendants', () => {
    const s = set([
      { id: 'base', name: 'Base', text: 'a' },
      { id: 's2', name: 'Child of s1', text: 'c', parent: 's1' },
      { id: 's1', name: 'Growth', text: 'b', parent: 'base' },
      { id: 's3', name: 'Old', text: 'd' },
    ])
    expect(treeOrder(s).map((x) => `${x.s.id}:${x.depth}`)).toEqual(['base:0', 's1:1', 's2:2', 's3:1'])
    expect([...descendants(s, 's1')].sort()).toEqual(['s1', 's2'])
  })

  it('brings a child up to date: keeps its own changes and takes the parent’s', () => {
    const base = ex('Net1.inp')
    const m = parseEpanet(base)
    // Child: pipe 10 bigger, a new option. Parent then: junction 11 elevation and pipe 12 roughness.
    let child = T(setAttr(base, m, { kind: 'link', id: '10' }, 'Diameter', '24'))
    child = child.replace(/Demand Multiplier\s+1.0/i, 'Demand Multiplier 1.3')
    let parent = T(setAttr(base, m, { kind: 'node', id: '11' }, 'Elevation', '712'))
    parent = T(setAttr(parent, parseEpanet(parent), { kind: 'link', id: '12' }, 'Roughness', '90'))
    const r = rebase(base, child, parent)
    const got = parseEpanet(r.text)
    expect(got.links.get('10')!.attrs.Diameter).toBe(24)
    expect(got.nodes.get('11')!.attrs.Elevation).toBe(712)
    expect(got.links.get('12')!.attrs.Roughness).toBe(90)
    expect(got.options['DEMAND MULTIPLIER']).toBe('1.3')
    expect(got.nodes.size).toBe(m.nodes.size)
    expect(r.overridden).toBe(0)
    // Nothing changed in the child: the parent as is.
    expect(rebase(base, base, parent).text).toBe(parent)
    // A pipe the child added survives, in its section.
    const added = base.replace(/\[PIPES\][^\n]*\n(;[^\n]*\n)?/, (h) => `${h} P99 10 11 100 6 100 0 Open\n`)
    const r2 = parseEpanet(rebase(base, added, parent).text)
    expect(r2.links.get('P99')?.from).toBe('10')
  })

  it('marks children out of date and clears it when updated; make base swaps', () => {
    const base = ex('Net1.inp')
    const m = parseEpanet(base)
    const kid = T(setAttr(base, m, { kind: 'link', id: '10' }, 'Diameter', '24'))
    let s = set([
      { id: 'base', name: 'Base', text: base },
      { id: 's1', name: 'Kid', text: kid, parent: 'base', base },
    ])
    expect(outOfDate(s, s.items[1] as TreeScenario)).toBe(false)
    const moved = T(setAttr(base, m, { kind: 'node', id: '11' }, 'Elevation', '712'))
    s = { ...s, items: [{ ...s.items[0], text: moved }, s.items[1]] }
    expect(outOfDate(s, s.items[1] as TreeScenario)).toBe(true)
    s = updateFromParent(s, 's1')
    expect(outOfDate(s, s.items[1] as TreeScenario)).toBe(false)
    expect(parseEpanet(s.items[1].text).nodes.get('11')!.attrs.Elevation).toBe(712)
    const b = makeBase(s, 's1')
    expect(b.items.map((x) => x.id)).toEqual(['s1', 'base'])
    expect((b.items[1] as TreeScenario).parent).toBe('s1')
    expect(outOfDate(b, b.items[1] as TreeScenario)).toBe(false)
  })

  it('compares the numbers of several runs', async () => {
    const mod = await WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
    const text = ex('Exton.inp')
    const m = parseEpanet(text)
    const r = await runEpanetModule(mod, text)
    const n = scenarioNumbers(m, new EpanetOut(r.outBuf!), 35, 100)
    expect(n.lowCount).toBe(4)
    expect(n.highCount).toBe(62)
    expect(n.lowest).toBeGreaterThan(20)
    expect(n.tanks.length).toBe(1)
    expect(n.pumpsOn.length).toBe(2)
    const rows = compareRows([n, null], { p: 'psi', v: 'ft/s', l: 'ft', q: 'cfs' }, 35, 100)
    expect(rows[1].values).toEqual([4, null])
    expect(rows.some((x) => x.label.startsWith('Tank'))).toBe(true)
  })
})
