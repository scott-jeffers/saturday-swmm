// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { applyBuilt, blankModel, buildNetwork, guessFields, linesFrom, roughnessFor, utmFor, type GisLine } from './gisBuild'

const mod = () => WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
// About 100 m east-west per 0.00118° at 40° N.
const E = 0.00118
const base: [number, number] = [-75.6, 40.0]
const at = (dx: number, dy: number): [number, number] => [base[0] + dx * E, base[1] + dy * 0.0009]
const opt = { snapM: 1, us: true, diameter: 8, roughness: 130 }

describe('build a network from lines', () => {
  it('makes junctions at ends and shared vertices, bends elsewhere', () => {
    const lines: GisLine[] = [
      // A street east with a bend in the middle, and a cross street through its 2nd vertex.
      { coords: [at(0, 0), at(1, 0.1), at(2, 0), at(3, 0)], props: { DIAM: 12, MATERIAL: 'PVC' } },
      { coords: [at(2, 1), at(2, 0.0000001), at(2, -1)], props: { DIAM: 6, MATERIAL: 'Cast iron' } },
    ]
    const b = buildNetwork(lines, { ...opt, diameterField: 'DIAM', diameterUnit: 'in', materialField: 'MATERIAL' })
    // Ends: 4, plus the shared tee.
    expect(b.junctions.length).toBe(5)
    expect(b.pipes.length).toBe(4)
    const first = b.pipes[0]
    expect(first.bends.length).toBe(1)
    expect(first.diameter).toBe(12)
    expect(first.roughness).toBe(150)
    expect(b.pipes[2].roughness).toBe(100)
    // ~200 m along the bend = ~660 ft.
    expect(first.length).toBeGreaterThan(640)
    expect(first.length).toBeLessThan(700)
  })

  it('snaps to existing nodes, keeps IDs unique, splits rings', () => {
    const lines: GisLine[] = [
      { coords: [at(0, 0.000001), at(1, 0)], props: {} },
      { coords: [at(1, 0), at(1.5, 0.5), at(2, 0), at(1.5, -0.5), at(1, 0)], props: {} },
    ]
    const b = buildNetwork(lines, opt, [{ id: 'J1', at: at(0, 0) }], new Set(['P1']))
    expect(b.pipes.every((p) => p.id !== 'P1')).toBe(true)
    expect(b.pipes[0].from).toBe('J1')
    expect(b.junctions.map((j) => j.id)).not.toContain('J1')
    // The ring becomes two pipes between its start and a node part way round.
    expect(b.pipes.length).toBe(3)
  })

  it('reads field names, materials, zones and GeoJSON', () => {
    expect(guessFields(['OBJECTID', 'Material', 'DIAMETER'])).toEqual({ diameter: 'DIAMETER', material: 'Material' })
    expect(roughnessFor('DIP', 120)).toBe(130)
    expect(roughnessFor('weird', 120)).toBe(120)
    expect(utmFor([-75.6, 40])).toBe('EPSG:32618')
    expect(utmFor([151.2, -33.9])).toBe('EPSG:32756')
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { a: 1 }, geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[1, 1], [2, 2]]] } }],
    }
    expect(linesFrom(fc).length).toBe(2)
  })

  it('writes a model EPANET runs once it has a source', async () => {
    const lines: GisLine[] = [
      { coords: [at(0, 0), at(1, 0), at(2, 0)], props: {} },
      { coords: [at(1, 0), at(1, 1)], props: {} },
    ]
    const b = buildNetwork(lines, opt)
    let text = applyBuilt(blankModel('Test', true), b, (ll) => ll, () => 300)
    // Add a reservoir on the first junction's end.
    text = text.replace('[RESERVOIRS]\n;ID              \tHead        \tPattern\n', '[RESERVOIRS]\n;ID              \tHead        \tPattern\n R1 450\n')
    text = text.replace('[PIPES]\n', `[PIPES]\n PR R1 ${b.junctions[0].id} 10 12 130 0 Open\n`)
    text = text.replace(/\[JUNCTIONS\]\n(.*\n)( J\S+\s+300\s+)0/, '[JUNCTIONS]\n$1$20.5')
    const m = parseEpanet(text)
    expect(m.nodes.size).toBe(5)
    expect(m.links.size).toBe(4)
    expect(m.vertices.size).toBe(0)
    expect(m.coords.get(b.junctions[0].id)?.[0]).toBeCloseTo(at(0, 0)[0], 6)
    const r = await runEpanetModule(await mod(), text)
    expect(r.exitCode).toBe(0)
  })
})
