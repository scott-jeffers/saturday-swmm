import { describe, expect, it } from 'vitest'
import { newRequest } from '../lib/aiRequest/request'
import { unzip } from '../lib/unzip'
import { buildStarter, kitFiles, osmLayers, terrainSize, utmNad83 } from './starterData'

const area = { west: -75.65, south: 40.02, east: -75.62, north: 40.04 }

describe('starter folder', () => {
  it('carries the request, the kit, the storms and the person’s own files', async () => {
    const r = { ...newRequest(), name: 'Mill Creek', area }
    r.layers = { ...r.layers, pipes: { choice: 'file', files: ['pipes.geojson'] } }
    r.storm = { ...r.storm, depths: { '10': 4.76, '100': 7.4 } }
    const s = await buildStarter(r, { pipes: [new File(['{}'], 'pipes.geojson')] }, false)
    expect(s.name).toBe('mill-creek-request.zip')
    const names = (await unzip(await s.blob.arrayBuffer())).map((e) => e.name.replace('mill-creek-request/', ''))
    for (const n of ['REQUEST.md', 'request.json', 'AGENTS.md', 'CLAUDE.md', 'data/README.md', 'storms/storm-10yr-24hr.dat', 'storms/storm-100yr-24hr.dat', 'my-files/pipes/pipes.geojson', 'kit/INSTRUCTIONS.md', 'kit/PROJECT-FORMAT.md', 'kit/DATA-SOURCES.md', 'kit/check_project.py']) expect(names).toContain(n)
  })
  it('has a kit that explains every layer in the form', () => {
    const kit = Object.fromEntries(kitFiles().map((k) => [k.path, k.data]))
    for (const id of Object.keys(newRequest().layers)) {
      expect(kit['PROJECT-FORMAT.md'], id).toContain(`\`${id}\``)
      expect(kit['check_project.py'], id).toContain(`"${id}"`)
    }
  })
  it('asks for the finest terrain that fits', () => {
    expect(utmNad83(area).epsg).toBe(26918)
    expect(terrainSize(area)!.res).toBe(1)
    expect(terrainSize({ west: -75.9, south: 39.8, east: -75.4, north: 40.2 })!.res).toBeGreaterThan(5)
  })
  it('sorts OpenStreetMap ways into layers', () => {
    const line = [{ lat: 40, lon: -75 }, { lat: 40.1, lon: -75 }]
    const got = osmLayers([
      { type: 'way', id: 1, geometry: line, tags: { highway: 'residential' } },
      { type: 'way', id: 2, geometry: line, tags: { highway: 'primary', bridge: 'yes' } },
      { type: 'way', id: 3, geometry: line, tags: { waterway: 'stream' } },
      { type: 'way', id: 4, geometry: line, tags: { waterway: 'stream', tunnel: 'culvert' } },
      { type: 'way', id: 5, geometry: [...line, { lat: 40.1, lon: -75.1 }, line[0]!], tags: { building: 'yes' } },
      { type: 'node', id: 6 },
    ])
    expect([got.roads.length, got.culverts.length, got.channels.length, got.buildings.length]).toEqual([1, 2, 1, 1])
  })
})
