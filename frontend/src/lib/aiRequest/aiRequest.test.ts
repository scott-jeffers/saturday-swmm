import { describe, expect, it } from 'vitest'
import { stormSubTypesByCategory } from '../storm'
import { readBuild, readReview, reviewProgress, reviewText, emptyReview } from './build'
import { areaKm2, depthsFor, DURATIONS, LAYERS, newRequest, patternsFor, readDraft, requestProblems, requestText, slug, stormFiles, type AiRequest } from './request'

const ready = (): AiRequest => ({
  ...newRequest(),
  name: 'Mill Creek',
  area: { west: -75.65, south: 40.02, east: -75.62, north: 40.04 },
  storm: { years: [10, 100], hours: 24, pattern: 'Type II', depths: { '10': 4.76 }, source: { kind: 'noaa', lat: 40.03, lon: -75.635 } },
})

describe('request', () => {
  it('says what is missing before it can be sent', () => {
    expect(requestProblems(newRequest())).toEqual(['Give the model a name.', 'Choose the study area on the map.'])
    const r = ready()
    r.layers.pipes = { choice: 'file', files: [] }
    expect(requestProblems(r)).toEqual(['Pipes and inlets: choose your file.'])
    expect(requestProblems(ready())).toEqual([])
  })
  it('puts every layer in the text once, found, supplied or left out', () => {
    const r = ready()
    r.layers.culverts = { choice: 'file', files: ['culverts.zip'] }
    r.comments = 'Keep cells near 20 ft.'
    const t = requestText(r, { starter: true })
    for (const l of LAYERS) expect(t.split(`(\`${l.id}\`)`).length, l.id).toBe(2)
    expect(t).toContain('`my-files/culverts/culverts.zip`')
    expect(t).toContain('10-year: 4.76 in')
    expect(t).toContain('100-year: look up the depth in NOAA Atlas 14')
    expect(t).toContain('Keep cells near 20 ft.')
    expect(t).toContain('kit/INSTRUCTIONS.md')
    expect(requestText(r, { starter: false })).toContain('github.com/scott-jeffers/saturday-swmm/tree/main/ai-kit')
  })
  it('asks for pipes only in a model that has them', () => {
    expect(readDraft(JSON.stringify({ kind: '2d' })).layers.pipes.choice).toBe('skip')
    expect(readDraft(JSON.stringify({ kind: '1d' })).layers.roads.choice).toBe('skip')
  })
  it('reads a damaged draft without failing, and forgets file names it no longer has', () => {
    expect(readDraft('{nope')).toEqual(newRequest())
    expect(readDraft('null')).toEqual(newRequest())
    const r = ready()
    r.layers.pipes = { choice: 'file', files: ['pipes.shp'] }
    const back = readDraft(JSON.stringify(r))
    expect(back.layers.pipes).toEqual({ choice: 'file', files: [] })
    expect(back.area).toEqual(r.area)
    expect(back.storm).toEqual(r.storm)
    expect(readDraft(JSON.stringify({ area: { west: 'x' }, storm: { hours: 7, years: 'all' } })).storm.hours).toBe(24)
  })
  it('makes rain files that add up to the depth, for every duration and pattern', () => {
    for (const hours of DURATIONS)
      for (const pattern of patternsFor(hours)) {
        const r = ready()
        r.storm = { ...r.storm, hours, pattern, depths: { '10': 4 } }
        const files = stormFiles(r)
        expect(files.map((f) => f.name)).toEqual([`storm-10yr-${hours}hr.dat`])
        const rows = files[0]!.text.split('\n').filter((l) => l && !l.startsWith(';')).map((l) => l.trim().split(/\s+/))
        const sum = rows.reduce((a, x) => a + Number(x[x.length - 1]), 0)
        expect(Math.abs(sum - 4), `${hours} ${pattern}`).toBeLessThan(0.02)
        expect(rows[0]![0]).toBe('RG1')
      }
    expect(stormSubTypesByCategory.SCS.length).toBeGreaterThan(3)
  })
  it('writes SI rain in millimetres', () => {
    const r = { ...ready(), units: 'si' as const }
    r.storm = { ...r.storm, depths: { '10': 4 } }
    const rows = stormFiles(r)[0]!.text.split('\n').filter((l) => l && !l.startsWith(';')).map((l) => Number(l.trim().split(/\s+/).pop()))
    expect(Math.abs(rows.reduce((a, b) => a + b, 0) - 101.6)).toBeLessThan(0.5)
  })
  it('takes the depths of one duration from the NOAA table', () => {
    const data = [{ returnPeriod: 10, dataPoints: [{ durationLabel: '60-min', depth: 2, durationValue: 60, durationUnits: 'minutes' as const }, { durationLabel: '24-hr', depth: 4.76, durationValue: 24, durationUnits: 'hours' as const }] }]
    expect(depthsFor(data, 24)).toEqual({ '10': 4.76 })
    expect(depthsFor(data, 6)).toEqual({})
  })
  it('measures areas and names files', () => {
    expect(areaKm2(ready().area!)).toBeCloseTo(5.69, 1)
    expect(slug(' Mill Creek / phase 2 ')).toBe('mill-creek-phase-2')
    expect(slug('///')).toBe('model')
  })
})

describe('what the AI sends back', () => {
  const build = readBuild(
    JSON.stringify({
      stage: 'layers',
      name: 'Mill Creek',
      layers: [
        { id: 'pipes', label: 'Pipes', status: 'found', count: 412, estimated: 38, source: 'City GIS', url: 'javascript:alert(1)', gis_layer: 'pipes' },
        { id: 'roads', status: 'great' },
        { id: 'soils', status: 'skipped' },
        { id: 'pipes', status: 'found' },
        null,
      ],
      questions: ['Is it open?', { id: 'b', text: 'Which one?' }],
      assumptions: ['Curbs are 6 in.', 7],
    }),
  )!
  it('checks every field', () => {
    expect(build.layers.map((l) => [l.id, l.status])).toEqual([['pipes', 'found'], ['roads', 'missing'], ['soils', 'skipped']])
    expect(build.layers[0]!.url).toBeUndefined()
    expect(build.questions).toEqual([{ id: 'q1', text: 'Is it open?' }, { id: 'b', text: 'Which one?' }])
    expect(build.assumptions).toEqual(['Curbs are 6 in.'])
    for (const bad of ['', '[]', '{}', 'null', '3']) expect(readBuild(bad)).toBeNull()
  })
  it('only says go ahead when every layer was checked and none needs a fix', () => {
    const r = emptyReview()
    expect(reviewText(build, r)).toContain('haven’t checked every layer')
    r.layers = { pipes: { verdict: 'ok' }, roads: { verdict: 'fix', note: 'Main St is missing' } }
    expect(reviewProgress(build, r)).toEqual({ done: 2, total: 2, fixes: 1 })
    expect(reviewText(build, r)).toContain('needs a fix. Main St is missing')
    expect(reviewText(build, r)).toContain('before building the model')
    r.layers.roads = { verdict: 'ok' }
    expect(reviewText(build, r)).toContain('Go ahead and build the model')
    expect(reviewText(build, r)).toContain('I don’t know yet')
  })
  it('keeps a review across a reload', () => {
    const r = { layers: { pipes: { verdict: 'ok' as const, note: 'fine' } }, answers: { b: 'the first' }, comments: 'thanks' }
    expect(readReview(JSON.stringify(r))).toEqual(r)
    expect(readReview('{')).toEqual(emptyReview())
  })
})
