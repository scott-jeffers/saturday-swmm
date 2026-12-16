import { describe, expect, it } from 'vitest'
import { gisFiles, missingInputFiles, projectFolderFiles } from './projectZip'
import { baseInpText, getProject, loadForTest, setFromBackend, setGisLayersFromFolder } from './store'

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (d: Uint8Array | string) => (typeof d === 'string' ? d : new TextDecoder().decode(d))
const BASE = '[TITLE]\nbase\n\n[RAINGAGES]\nRG1 VOLUME 0:15 1.0 FILE "rain.dat" RG1 IN\n\n[TIMESERIES]\nTS1 FILE "inflow.dat"\n'
const SCEN = BASE.replace('base', 'scenario').replace('"rain.dat"', '"../../rain.dat"').replace('"inflow.dat"', '"../../inflow.dat"')
const TREE = JSON.stringify({ version: 1, scenarios: [{ id: 'base', name: 'Base', parent: null, inp: 'model.inp' }, { id: 's-1', name: 'Big', parent: 'base', inp: 'scenarios/big/model.inp' }] })

async function openScenario() {
  loadForTest('model.inp', BASE, [])
  getProject()!.rainFiles = [{ name: 'rain.dat', text: 'RG1 2020 1 1 0 0 0.1\n' }, { name: 'inflow.dat', text: '01/01/2020 00:00 1\n' }]
  await setFromBackend({
    inpText: SCEN,
    activeInp: 'scenarios/big/model.inp',
    scenario: { id: 's-1', name: 'Big' },
    changed: { 'scenarios.json': enc(TREE), 'scenarios/big/.parent.inp': enc(SCEN.replace('scenario', 'base')) },
    removed: [],
  })
}

describe('project .zip', () => {
  it('keeps the base model when a scenario is open', async () => {
    await openScenario()
    const files = Object.fromEntries(projectFolderFiles().map((f) => [f.path, dec(f.data)]))
    expect(files['model.inp']).toBe(BASE)
    expect(files['scenarios/big/model.inp']).toBe(SCEN)
    expect(missingInputFiles(projectFolderFiles())).toEqual([])
  })

  it('recovers a lost base model from a child scenario', async () => {
    await openScenario()
    delete getProject()!.projectFiles!['model.inp']
    expect(baseInpText()).toBe(BASE)
  })

  it('carries the CRS in the settings file', async () => {
    await openScenario()
    getProject()!.crs = 'EPSG:2272'
    const s = projectFolderFiles().find((f) => f.path === 'saturday-swmm-project.json')!
    expect(JSON.parse(dec(s.data)).crs).toBe('EPSG:2272')
  })

  it('names the input files SWMM would not find', () => {
    const files = [
      { path: 'model.inp', data: '[RAINGAGES]\nRG1 VOLUME 0:15 1.0 FILE "data/rain gage.dat" RG1 IN\nRG2 VOLUME 0:15 1.0 TIMESERIES TS1\n[TIMESERIES]\nTS1 FILE C:\\rain\\x.dat\nTS2 01/01/2020 00:00 1\n[FILES]\nUSE HOTSTART hot.hsf\nSAVE OUTFLOWS out.txt\n' },
      { path: 'scenarios/a/model.inp', data: '[TIMESERIES]\nTS1 FILE "../../ok.dat"\n' },
      { path: 'ok.dat', data: '' },
    ]
    expect(missingInputFiles(files).map((m) => m.file)).toEqual(['data/rain gage.dat', 'C:\\rain\\x.dat', 'hot.hsf'])
  })

  it('saves background layers in the desktop layout and reads them back', async () => {
    await openScenario()
    const fc = { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const, properties: { a: 1 }, geometry: { type: 'Point' as const, coordinates: [-75, 40] } }] }
    const layers = [
      { id: 'vec-a', name: 'Parcels', type: 'vector' as const, crs: 'EPSG:4326', visible: false, opacity: 0.4, z_order: 1, style: { color: '#ef4444' }, data: fc },
      { id: 'web-b', name: 'Imagery', type: 'tiles' as const, crs: 'EPSG:3857', visible: true, opacity: 0.8, z_order: 0, web: { kind: 'xyz', url: 'https://x/{z}/{x}/{y}.png' } },
    ]
    const files = Object.fromEntries(gisFiles(layers as never).map((f) => [f.path.slice(4), enc(f.data)]))
    const manifest = JSON.parse(dec(files['layers.json']!))
    expect(manifest.layers[0].preview_rel).toBe('preview/vec-a.geojson')
    expect(manifest.layers[0].data).toBeUndefined()
    const skipped = await setGisLayersFromFolder(manifest, (rel) => files[rel])
    expect(skipped).toEqual([])
    const back = getProject()!.gisLayers!
    expect(back.map((l) => l.name)).toEqual(['Imagery', 'Parcels'])
    expect(back[1]).toMatchObject({ visible: false, opacity: 0.4, style: { color: '#ef4444' }, data: fc })
  })
})
