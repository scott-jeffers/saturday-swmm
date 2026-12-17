// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runEpanetModule } from './engine/core'
import { parseEpanet } from './inp'
import { EpanetOut } from './out'
import { checkModel } from './qa'
import { equivalentDiameter, skeletonize } from './skeleton'

const ex = (n: string) => readFileSync(join(__dirname, 'examples', n), 'utf8')
const wasm = WebAssembly.compile(readFileSync(join(__dirname, 'engine/epanet.wasm')))
const run = async (t: string) => {
  const r = await runEpanetModule(await wasm, t)
  expect(r.exitCode, r.rptText.slice(-800)).toBe(0)
  return new EpanetOut(r.outBuf!)
}

describe('model QA', () => {
  it('finds planted problems and nothing in Net1', () => {
    const text = ex('Net1.inp')
    expect(checkModel(text, parseEpanet(text)).filter((i) => i.level === 'error')).toEqual([])
    const bad = text
      .replace('[JUNCTIONS]', '[JUNCTIONS]\n LONE\t700\t0\n ISL1\t700\t0\n ISL2\t700\t0')
      .replace('[PIPES]', '[PIPES]\n PI\tISL1\tISL2\t100\t8\t100\t0\tOpen\n PS\t10\t11\t0.1\t0.5\t300\t0\tOpen')
      .replace('[COORDINATES]', '[COORDINATES]\n LONE\t20\t70\n ISL1\t1\t1\n ISL2\t1.2\t1')
    const is = checkModel(bad, parseEpanet(bad))
    const has = (check: string, id: string) => is.some((i) => i.check === check && i.id === id)
    expect(has('orphan', 'LONE')).toBe(true)
    expect(has('island', 'ISL1')).toBe(true)
    expect(has('short', 'PS')).toBe(true)
    expect(has('diameter', 'PS')).toBe(true)
    expect(has('roughness', 'PS')).toBe(true)
    expect(has('parallel', '10')).toBe(true)
    expect(has('stacked', 'ISL2')).toBe(true)
  })
})

describe('skeletonize', () => {
  it('equivalent diameter of equal pipes is the same pipe', () => {
    expect(
      equivalentDiameter(
        [
          { len: 100, d: 8, c: 100 },
          { len: 50, d: 8, c: 100 },
        ],
        100,
      ),
    ).toBeCloseTo(8, 6)
    const d = equivalentDiameter(
      [
        { len: 100, d: 8, c: 100 },
        { len: 100, d: 12, c: 100 },
      ],
      100,
    )
    expect(d).toBeGreaterThan(8)
    expect(d).toBeLessThan(12)
  })

  it('merges series pipes and trims branches while keeping pressures', async () => {
    // Net1 has no series junctions, so split two pipes to make some, and hang a branch.
    let text = ex('Net1.inp')
      .replace('[JUNCTIONS]', '[JUNCTIONS]\n S1\t705\t0\n S2\t702\t0\n BR\t700\t5')
      .replace(/^\s*10\s+10\s+11\s+10530\s+18\s+100.*$/m, ' 10a\t10\tS1\t5000\t18\t100\t0\tOpen\n 10b\tS1\tS2\t3000\t18\t100\t0\tOpen\n 10c\tS2\t11\t2530\t18\t100\t0\tOpen')
      .replace('[PIPES]', '[PIPES]\n PBR\t22\tBR\t200\t4\t100\t0\tOpen')
      .replace('[COORDINATES]', '[COORDINATES]\n S1\t23\t70\n S2\t26\t70\n BR\t50\t30')
    const m = parseEpanet(text)
    expect(m.links.has('10a')).toBe(true)
    const a = await run(text)
    const r = skeletonize(text, m, { series: true, sameSizeOnly: true, trimUpTo: 6, maxLength: 0 })
    expect(r.merged).toBeGreaterThanOrEqual(2)
    expect(r.trimmed).toBe(1)
    const m2 = parseEpanet(r.text)
    expect(m2.nodes.has('S1')).toBe(false)
    expect(m2.nodes.has('BR')).toBe(false)
    expect(Number(m2.nodes.get('22')!.attrs['Base demand'])).toBeCloseTo(Number(m.nodes.get('22')!.attrs['Base demand']) + 5, 6)
    const sk = [...m2.links.values()].find((l) => l.id.startsWith('SK'))!
    expect(Number(sk.attrs.Length)).toBeCloseTo(10530, 1)
    const b = await run(r.text)
    const pa = a.values('node', 'pressure', 12)
    const pb = b.values('node', 'pressure', 12)
    for (const id of b.nodeIds) if (m2.nodes.get(id)?.kind === 'junction') expect(Math.abs(pb[b.nodeIds.indexOf(id)] - pa[a.nodeIds.indexOf(id)])).toBeLessThan(1)
    void text
  })
})

describe('GIS export', () => {
  it('writes GeoJSON and shapefiles that read back', async () => {
    const { buildLayers, toGeoJSON, toShapefile } = await import('./gisExport')
    const shp = (await import('shpjs')) as unknown as { parseShp: (b: ArrayBuffer) => { type: string; coordinates: unknown }[]; parseDbf: (b: ArrayBuffer) => Record<string, unknown>[] }
    const text = ex('Net1.inp')
    const m = parseEpanet(text)
    const out = await run(text)
    const [nodes, pipes] = buildLayers(m, out, null)
    expect(nodes.features.length).toBe(m.nodes.size)
    const gj = JSON.parse(toGeoJSON(pipes))
    expect(gj.features[0].geometry.type).toBe('LineString')
    expect(gj.features.find((f: { properties: { id: string } }) => f.properties.id === '10').properties.v_max).toBeGreaterThan(0)
    for (const layer of [nodes, pipes]) {
      const f = toShapefile(layer)
      const geoms = shp.parseShp(f.shp.buffer as ArrayBuffer)
      const rows = shp.parseDbf(f.dbf.buffer as ArrayBuffer)
      expect(geoms.length).toBe(layer.features.length)
      expect(rows.length).toBe(layer.features.length)
      expect(rows[0].id).toBe(layer.features[0].props.id)
      expect(Number(rows[0][layer.geom === 'point' ? 'elev' : 'length'])).toBeCloseTo(Number(layer.features[0].props[layer.geom === 'point' ? 'elev' : 'length']), 3)
    }
  })
})
