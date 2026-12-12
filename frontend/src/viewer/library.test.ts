import { describe, expect, it } from 'vitest'
import { applyRescue, BUILTIN_LIBRARY, EMPTY_FILTER, folderOf, matches, parseRepo, rawUrl, rescueUrl, unopenableReason, type LibraryModel } from './library'

const lid: LibraryModel = { p: 'LID/lid2_evap timeseries.inp', t: 'LID with evaporation', u: 'CFS', r: 'DYNWAVE', n: 1, s: 2, st: 'ok', g: ['lid'], rpt: '.rpt', out: '.out', md: 1 }
const big: LibraryModel = { p: 'SWMM5_NCIMM/12350_H_Elements.inp', u: 'CMS', r: 'DYNWAVE', n: 6153, l: 6239, st: 'warn', g: ['pumps', 'storage'] }

describe('model library', () => {
  it('searches words in any order across path, title and tags', () => {
    expect(matches(lid, { ...EMPTY_FILTER, q: 'evaporation lid' })).toBe(true)
    expect(matches(lid, { ...EMPTY_FILTER, q: 'pumps' })).toBe(false)
    expect(matches(big, { ...EMPTY_FILTER, q: 'storage ncimm' })).toBe(true)
  })
  it('filters by folder, feature, units, size, status and results', () => {
    expect(matches(lid, { ...EMPTY_FILTER, folders: ['LID'], features: ['lid'], units: 'US', size: 'small', status: 'ok', results: true })).toBe(true)
    expect(matches(big, { ...EMPTY_FILTER, units: 'US' })).toBe(false)
    expect(matches(big, { ...EMPTY_FILTER, size: 'large', features: ['pumps', 'storage'] })).toBe(true)
    expect(matches(big, { ...EMPTY_FILTER, results: true })).toBe(false)
  })
  it('says why a model whose stored results come from a failed run can’t be opened', () => {
    const failed: LibraryModel = { p: 'Weirs/extran4.inp', st: 'err', rpt: '.rpt', out: '.out', xe: 351 }
    expect(unopenableReason(lid)).toBeNull()
    expect(unopenableReason(failed)).toContain('SWMM error 351, because it could not open a routing interface file')
    expect(unopenableReason({ ...failed, xe: 999 })).toContain('SWMM error 999.')
    expect(matches(failed, { ...EMPTY_FILTER, results: true })).toBe(false)
  })
  it('reads repositories from text or URLs', () => {
    expect(parseRepo('SWMMBobSWMM6/1729-SWMM5-Models-2030')).toEqual({ repo: 'SWMMBobSWMM6/1729-SWMM5-Models-2030', branch: undefined })
    expect(parseRepo('https://github.com/HydroCouple/openswmm.gui/tree/dev/examples')).toEqual({ repo: 'HydroCouple/openswmm.gui', branch: 'dev' })
    expect(parseRepo('not a repo')).toBeNull()
  })
  it('encodes raw URLs', () => {
    expect(rawUrl('a/b', 'master', 'LID/lid2_evap timeseries.inp')).toBe('https://raw.githubusercontent.com/a/b/master/LID/lid2_evap%20timeseries.inp')
  })
})

describe('XPSWMM rescue', () => {
  const cat = (repo: string) => ({
    repo, branch: 'master', title: '', count: 3,
    models: [{ p: 'XPSWMM/CHUTE2.inp', n: 0 }, { p: 'XPSWMM/FORBOB.inp' }, { p: 'XPSWMM/0308.inp' }],
  })
  it('opens rescued copies and greys out files that are not models', () => {
    const [chute, forbob, ok] = applyRescue(cat(BUILTIN_LIBRARY.repo)).models
    expect(chute.rz).toBe('CHUTE2')
    expect(chute.n).toBeGreaterThan(0)
    expect(unopenableReason(chute)).toBeNull()
    expect(unopenableReason(forbob)).toMatch(/^Nothing to open: Word document/)
    expect(ok).toEqual({ p: 'XPSWMM/0308.inp' })
  })
  it('leaves other libraries alone', () => {
    const [chute, forbob] = applyRescue(cat('someone/else')).models
    expect(chute.rz).toBeUndefined()
    expect(unopenableReason(forbob)).toBeNull()
  })
})

describe('SWMM 4 decks', () => {
  const cat = (repo: string) => ({ repo, branch: 'master', title: '', count: 1, models: [{ p: 'XPSWMM/0308.inp' }] })
  it('adds the converted EXTRAN decks to the built-in library', () => {
    const out = applyRescue(cat(BUILTIN_LIBRARY.repo))
    const exam1 = out.models.find((m) => m.p === 'SWMM4_january/EXAM1.inp')!
    expect(out.count).toBe(out.models.length)
    expect(exam1.s4?.sp).toBe('SWMM4_january/EXAM1.DAT')
    expect(exam1.rz).toBe('SWMM4/SWMM4_january/EXAM1')
    expect(exam1.out).toBe('.out')
    expect(folderOf(exam1)).toBe('SWMM4_january')
    expect(unopenableReason(exam1)).toBeNull()
    expect(rescueUrl(exam1.rz!, '.zip')).toMatch(/library\/rescued\/SWMM4\/SWMM4_january\/EXAM1\.zip$/)
    expect(rescueUrl('CHUTE2', '.inp')).toMatch(/library\/rescued\/XPSWMM\/CHUTE2\.inp$/)
  })
  it('only in the built-in library', () => {
    expect(applyRescue(cat('someone/else')).models).toHaveLength(1)
  })
})
