// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { addLink, addNode, controlText, deleteLinks, deleteNodes, moveNode, nextId, setAttr, setOption, setSectionBody, setTitle, splitPipe, type EditResult } from './edit'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const mod = () => WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const ok = (r: EditResult) => {
  if ('error' in r) throw new Error(r.error)
  return r.text
}
async function runs(text: string) {
  const r = await runEpanetModule(await mod(), text)
  expect(r.exitCode, r.rptText.slice(-2000)).toBe(0)
  return new EpanetOut(r.outBuf!)
}

describe('editing EPANET .inp text', () => {
  const net1 = ex('Net1.inp')

  it('changes only the edited line', () => {
    const m = parseEpanet(net1)
    const t = ok(setAttr(net1, m, { kind: 'node', id: '11' }, 'Base demand', 175))
    const a = net1.split('\n')
    const b = t.split('\n')
    expect(b.length).toBe(a.length)
    const diff = a.map((l, i) => (l !== b[i] ? i : -1)).filter((i) => i >= 0)
    expect(diff.length).toBe(1)
    expect(parseEpanet(t).nodes.get('11')!.attrs['Base demand']).toBe(175)
  })

  it('edits pipes, tanks, valves and pump keywords', () => {
    let t = net1
    let m = parseEpanet(t)
    t = ok(setAttr(t, m, { kind: 'link', id: '10' }, 'Diameter', 20))
    t = ok(setAttr(t, m, { kind: 'link', id: '10' }, 'Initial status', 'Closed'))
    t = ok(setAttr(t, m, { kind: 'node', id: '2' }, 'Maximum level', 155))
    t = ok(setAttr(t, m, { kind: 'link', id: '9' }, 'Speed', 1.1))
    m = parseEpanet(t)
    expect(m.links.get('10')!.attrs).toMatchObject({ Diameter: 20, 'Initial status': 'Closed' })
    expect(m.nodes.get('2')!.attrs['Maximum level']).toBe(155)
    expect(m.links.get('9')!.attrs).toMatchObject({ Head: 1, Speed: 1.1 })
  })

  it('adds a junction and a pipe, and EPANET runs the result', async () => {
    let t = net1
    const m = parseEpanet(t)
    const j = nextId(m, 'J')
    expect(j).toBe('J1')
    t = ok(addNode(t, 'junction', j, [75, 50], { Elevation: 700, 'Base demand': 50 }))
    t = ok(addLink(t, 'pipe', nextId(m, 'P'), '32', j, [[72, 60]], { Length: 1000, Diameter: 8 }))
    const m2 = parseEpanet(t)
    expect(m2.nodes.get(j)).toMatchObject({ kind: 'junction' })
    expect(m2.coords.get(j)).toEqual([75, 50])
    expect(m2.links.get('P1')).toMatchObject({ from: '32', to: j })
    expect(m2.vertices.get('P1')).toEqual([[72, 60]])
    const out = await runs(t)
    expect(out.nodeIds).toContain(j)
  })

  it('moves a node', () => {
    const t = ok(moveNode(net1, '22', [51.5, 42]))
    expect(parseEpanet(t).coords.get('22')).toEqual([51.5, 42])
  })

  it('deletes a node with its links and every line that names it', async () => {
    const m = parseEpanet(net1)
    const t = ok(deleteNodes(net1, m, ['23']))
    const m2 = parseEpanet(t)
    expect(m2.nodes.has('23')).toBe(false)
    expect(m2.coords.has('23')).toBe(false)
    expect([...m2.links.values()].some((l) => l.from === '23' || l.to === '23')).toBe(false)
    expect(t).not.toMatch(/^\s*23\s/m)
    await runs(t)
  })

  it('refuses to delete what a control names', () => {
    const m = parseEpanet(net1)
    // Net1's controls open and close pump 9 on tank 2's level.
    const r = deleteNodes(net1, m, ['2'])
    expect('error' in r && r.error).toMatch(/control/)
    expect('error' in deleteLinks(net1, m, ['9'])).toBe(true)
    // 110 is also a level in those controls, not an element: pipe 110 can go.
    expect('error' in deleteLinks(net1, m, ['110'])).toBe(false)
  })

  it('splits a pipe at a new junction', async () => {
    const m = parseEpanet(net1)
    const t = ok(splitPipe(net1, m, '12', 'J9', [60, 70], 0.5, 698))
    const m2 = parseEpanet(t)
    expect(m2.links.get('12')).toMatchObject({ from: '12', to: 'J9' })
    expect(m2.links.get('12_1')).toMatchObject({ from: 'J9', to: '13' })
    expect(Number(m2.links.get('12')!.attrs.Length) + Number(m2.links.get('12_1')!.attrs.Length)).toBeCloseTo(5280)
    await runs(t)
  })

  it('sets options, times, title and controls', async () => {
    let t = ok(setOption(net1, 'TIMES', 'Duration', '48:00'))
    t = ok(setOption(t, 'OPTIONS', 'Demand Multiplier', '1.2'))
    t = ok(setTitle(t, 'Edited Net1'))
    const m = parseEpanet(t)
    expect(m.times.DURATION).toBe('48:00')
    expect(m.options['DEMAND MULTIPLIER']).toBe('1.2')
    expect(m.title).toBe('Edited Net1')
    expect(controlText(t).controls).toMatch(/LINK 9 OPEN IF NODE 2 BELOW 110/)
    t = ok(setSectionBody(t, 'CONTROLS', 'LINK 9 OPEN IF NODE 2 BELOW 105\nLINK 9 CLOSED IF NODE 2 ABOVE 140'))
    expect(controlText(t).controls).toMatch(/BELOW 105/)
    const out = await runs(t)
    expect(out.periods).toBe(49)
  })
})
