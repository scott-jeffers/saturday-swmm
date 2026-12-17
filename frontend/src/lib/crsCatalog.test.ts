// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crsUnits, epsgNumber, searchCatalog, tokenize, type CrsRow } from './crsCatalog'

const rows = JSON.parse(readFileSync(resolve(__dirname, '../../public/crs-epsg.json'), 'utf8')) as CrsRow[]
const top = (q: string, n = 1) => searchCatalog(rows, q, n).map((h) => h.code)

describe('coordinate system search', () => {
  it('finds a code, and codes that start with what was typed', () => {
    expect(top('2272')).toEqual(['EPSG:2272'])
    expect(top('EPSG:26918')).toEqual(['EPSG:26918'])
    expect(top('epsg 4326')).toEqual(['EPSG:4326'])
    expect(searchCatalog(rows, '2690', 50).every((h) => h.code.startsWith('EPSG:2690'))).toBe(true)
  })

  it('understands UTM zones however they are written', () => {
    expect(top('UTM 18N')).toEqual(['EPSG:26918'])
    expect(top('utm18n')).toEqual(['EPSG:26918'])
    expect(top('WGS84 UTM zone 18 N')).toEqual(['EPSG:32618'])
    expect(top('nad83 utm 17')).toEqual(['EPSG:26917'])
  })

  it('understands state plane zones, state abbreviations and units', () => {
    expect(top('Pennsylvania South ft')).toEqual(['EPSG:2272'])
    expect(top('PA South')).toEqual(['EPSG:2272'])
    expect(top('state plane new york long island')).toEqual(['EPSG:2263'])
    expect(top('CA zone 5 ft')).toEqual(['EPSG:2229'])
    expect(top('texas central m')).toEqual(['EPSG:32139'])
    expect(searchCatalog(rows, 'california 2 ft', 8).every((h) => /zone 2 /.test(h.name))).toBe(true)
    expect(searchCatalog(rows, 'ohio south meters', 5).every((h) => h.units === 'm')).toBe(true)
  })

  it('knows common names', () => {
    expect(top('wgs84')).toEqual(['EPSG:4326'])
    expect(top('lat long')).toEqual(['EPSG:4326'])
    expect(top('web mercator')).toEqual(['EPSG:3857'])
    expect(top('british national grid')).toEqual(['EPSG:27700'])
  })

  it('gives each match its unit and area', () => {
    const [h] = searchCatalog(rows, '2272', 1)
    expect(h).toMatchObject({ name: 'NAD83 / Pennsylvania South (ftUS)', units: 'US survey ft' })
    expect(h.area).toMatch(/Pennsylvania/)
    expect(crsUnits('+proj=longlat +datum=WGS84')).toBe('degrees')
    expect(crsUnits('+proj=lcc +units=ft')).toBe('ft')
  })

  it('reads codes and ignores filler words', () => {
    expect(epsgNumber(' EPSG:2272 ')).toBe(2272)
    expect(epsgNumber('Pennsylvania')).toBeNull()
    expect(tokenize('state plane zone')).toEqual([])
    expect(searchCatalog(rows, 'zzzz qqq', 5)).toEqual([])
  })
})
