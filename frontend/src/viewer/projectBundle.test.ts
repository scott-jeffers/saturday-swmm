import { describe, expect, it } from 'vitest'
import { makeZipCompressed } from '../lib/zip'
import { unzip } from '../lib/unzip'
import { projectBundleFiles, readSavedRuns, readView, resultFiles, MANIFEST, VIEW_FILE } from './projectZip'
import { getProject, loadForTest } from './store'

const dec = (d: Uint8Array | string) => (typeof d === 'string' ? d : new TextDecoder().decode(d))
const MODEL = '[TITLE]\nbundle\n\n[JUNCTIONS]\nJ1 10 5\n'

function withRuns() {
  loadForTest('model.inp', MODEL, [{ rptText: 'report A', name: 'model' }, { rptText: 'report B', name: 'model' }])
  const p = getProject()!
  const [a, b] = p.results
  Object.assign(a!, { id: 'run-a', label: 'Design', added: '2026-12-14T10:00:00', scenarioId: 'base', stormId: 'model', outBuf: new Uint8Array([1, 2, 3, 4]).buffer, outName: 'model.out', lidReports: [{ name: 'lid1.txt', text: 'SWMM5 LID Report File' }] })
  Object.assign(b!, { id: 'run-b', label: 'Existing', added: '2026-12-13T09:00:00', scenarioId: 's-1', scenarioName: 'Big', stormId: '100yr', stormName: '100-year', inpPrint: 'abc' })
  return p
}

describe('project bundle', () => {
  it('writes every run as runs/<id>/ with a desktop-style run.json, and the shown run beside the model', () => {
    const p = withRuns()
    const files = Object.fromEntries(resultFiles(p).map((f) => [f.path, f.data]))
    const meta = JSON.parse(dec(files['runs/run-a/run.json']!))
    expect(meta).toMatchObject({ id: 'run-a', label: 'Design', out: 'model.out', rpt: 'model.rpt', scenario_id: 'base', current: true, lid_reports: ['lid1.txt'] })
    expect(dec(files['runs/run-a/model.rpt']!)).toBe('report A')
    expect(files['runs/run-b/run.json']).toBeDefined()
    // The base model's current results, where the desktop app looks.
    expect(dec(files['model.rpt']!)).toBe('report A')
    expect(files['model.out']).toBeDefined()
  })

  it('reads the runs back in the order they were shown, with their ids and scenario', () => {
    const p = withRuns()
    const entries = resultFiles(p).map((f) => ({ name: f.path, data: typeof f.data === 'string' ? new TextEncoder().encode(f.data) : f.data }))
    const sets = readSavedRuns(entries, { run: 'run-b' })
    expect(sets.map((r) => r.id)).toEqual(['run-b', 'run-a'])
    expect(sets[0]).toMatchObject({ scenarioId: 's-1', scenarioName: 'Big', stormId: '100yr', inpPrint: 'abc', rptText: 'report B' })
    expect(new Uint8Array(sets[1]!.outBuf!)).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(sets[1]!.lidReports).toEqual([{ name: 'lid1.txt', text: 'SWMM5 LID Report File' }])
    // Without a view, the run marked current comes first.
    expect(readSavedRuns(entries, null).map((r) => r.id)).toEqual(['run-a', 'run-b'])
  })

  it('reads a desktop run record (no browser fields)', () => {
    const rec = { id: '20261214-101500-openswmm-base', label: '', pinned: true, engine: 'openswmm', scenario_id: 'base', scenario_name: 'Base', finished: '2026-12-14T10:15:00', out: 'm.out', rpt: 'm.rpt' }
    const e = (name: string, s: string) => ({ name, data: new TextEncoder().encode(s) })
    const sets = readSavedRuns([e(`runs/${rec.id}/run.json`, JSON.stringify(rec)), e(`runs/${rec.id}/m.rpt`, 'r')], null)
    expect(sets).toHaveLength(1)
    expect(sets[0]).toMatchObject({ id: rec.id, rptText: 'r', scenarioId: 'base' })
    expect(sets[0]!.outBuf).toBeUndefined()
  })

  it('leaves results out of a model-only bundle and always writes a manifest', () => {
    withRuns()
    const only = projectBundleFiles({ results: false })
    expect(only.some((f) => f.path.startsWith('runs/') || /\.(rpt|out)$/.test(f.path))).toBe(false)
    const m = JSON.parse(dec(only.find((f) => f.path === MANIFEST)!.data))
    expect(m).toMatchObject({ format: 1, results: false, runs: 0, model: 'model.inp' })
    const all = projectBundleFiles({ results: true })
    expect(JSON.parse(dec(all.find((f) => f.path === MANIFEST)!.data))).toMatchObject({ results: true, runs: 2 })
    // The run shown is kept in the view even when the map was never opened.
    expect(JSON.parse(dec(all.find((f) => f.path === VIEW_FILE)!.data))).toEqual({ run: 'run-a' })
  })

  it('checks a saved view like a share link', () => {
    expect(readView('{"c":[-75.2,39.9,14,0,40],"t":12,"run":"run-a","compare":"run-b","junk":1}')).toEqual({ c: [-75.2, 39.9, 14, 0, 40], t: 12, run: 'run-a', compare: 'run-b' })
    expect(readView('{"c":[999,0,3]}')).toEqual({})
    expect(readView('not json')).toBeNull()
  })

  it('compresses what shrinks and reads back byte for byte', async () => {
    const big = new TextEncoder().encode('flow '.repeat(5000))
    const small = new Uint8Array([9, 8, 7])
    const blob = await makeZipCompressed([{ path: 'p/a.rpt', data: big }, { path: 'p/b.out', data: small }, { path: 'p/c.txt', data: 'hello' }])
    expect(blob.size).toBeLessThan(big.length / 4)
    const back = await unzip(await blob.arrayBuffer())
    expect(back.map((e) => e.name)).toEqual(['p/a.rpt', 'p/b.out', 'p/c.txt'])
    expect(back[0]!.data).toEqual(big)
    expect(back[1]!.data).toEqual(small)
    expect(dec(back[2]!.data)).toBe('hello')
  })
})
