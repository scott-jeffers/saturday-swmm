/**
 * USGS stream gauges for calibration: find gauges near a point and fetch their
 * instantaneous flow or gage height (NWIS water services) for the run's window,
 * in the model's units and on its clock. After the OpenSWMM GUI's (SWMMVis)
 * USGS gauge download.
 */

export type UsgsSite = { id: string; name: string; lat: number; lng: number; km: number }
export type UsgsParam = '00060' | '00065'

const SITE_URL = 'https://waterservices.usgs.gov/nwis/site/'
const IV_URL = 'https://nwis.waterservices.usgs.gov/nwis/iv/'

/** ft³/s → the model's flow unit. */
export const FROM_CFS: Record<string, number> = { CFS: 1, GPM: 448.831, MGD: 0.646317, CMS: 0.0283168, LPS: 28.3168, MLD: 2.44657 }

export function kmBetween(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = Math.PI / 180
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(a))
}

/** Parse the site service's tab-separated (rdb) answer. */
export function parseSites(rdb: string, lat: number, lng: number): UsgsSite[] {
  const lines = rdb.split(/\r?\n/).filter((l) => l && !l.startsWith('#'))
  if (lines.length < 3) return []
  const head = lines[0].split('\t')
  const col = (n: string) => head.indexOf(n)
  const [iId, iName, iLat, iLng] = [col('site_no'), col('station_nm'), col('dec_lat_va'), col('dec_long_va')]
  return lines
    .slice(2)
    .map((l) => l.split('\t'))
    .map((c) => ({ id: c[iId], name: c[iName], lat: Number(c[iLat]), lng: Number(c[iLng]) }))
    .filter((s) => s.id && Number.isFinite(s.lat) && Number.isFinite(s.lng))
    .map((s) => ({ ...s, km: kmBetween(lat, lng, s.lat, s.lng) }))
    .sort((a, b) => a.km - b.km)
}

/** Stream gauges with recorded flow or gage height within about `km` of a point. */
export async function findGauges(lat: number, lng: number, param: UsgsParam, km = 15): Promise<UsgsSite[]> {
  const dLat = km / 111
  const dLng = km / (111 * Math.max(Math.cos((lat * Math.PI) / 180), 0.2))
  const f = (v: number) => v.toFixed(4)
  const q = new URLSearchParams({
    format: 'rdb',
    bBox: [f(lng - dLng), f(lat - dLat), f(lng + dLng), f(lat + dLat)].join(','),
    parameterCd: param,
    siteType: 'ST',
    hasDataTypeCd: 'iv',
    siteStatus: 'all',
  })
  const r = await fetch(`${SITE_URL}?${q}`)
  // 404 is the service's way of saying "no sites".
  if (r.status === 404) return []
  if (!r.ok) throw new Error(`USGS site search failed (${r.status})`)
  return parseSites(await r.text(), lat, lng).filter((s) => s.km <= km * 1.42)
}

/** "2024-06-01T00:15:00.000-04:00" → "2024-06-01 00:15" (the gauge's own clock). */
const wallClock = (iso: string) => iso.slice(0, 16).replace('T', ' ')

/**
 * Parse the IV service's JSON for one parameter into "time, value" lines, converted:
 * flow from ft³/s to `flowUnits`, gage height from ft to m for SI models.
 */
export function ivToText(json: unknown, param: UsgsParam, flowUnits: string): { text: string; count: number; unit: string } {
  const series = ((json as { value?: { timeSeries?: unknown[] } })?.value?.timeSeries ?? []) as {
    variable: { variableCode: { value: string }[]; noDataValue: number }
    values: { value: { value: string; dateTime: string }[] }[]
  }[]
  const ts = series.find((s) => s.variable.variableCode[0]?.value === param)
  const fu = flowUnits.toUpperCase()
  const us = ['CFS', 'GPM', 'MGD'].includes(fu)
  const k = param === '00060' ? (FROM_CFS[fu] ?? 1) : us ? 1 : 0.3048
  const unit = param === '00060' ? fu || 'CFS' : us ? 'ft' : 'm'
  if (!ts) return { text: '', count: 0, unit }
  const nd = ts.variable.noDataValue
  const lines: string[] = []
  for (const block of ts.values) {
    for (const p of block.value) {
      const v = Number(p.value)
      if (!Number.isFinite(v) || v === nd) continue
      lines.push(`${wallClock(p.dateTime)}, ${Number((v * k).toPrecision(6))}`)
    }
  }
  lines.sort()
  return { text: lines.join('\n'), count: lines.length, unit }
}

/** A gauge's readings between two model-clock times ("YYYY-MM-DDTHH:MM", read as the gauge's local time). */
export async function fetchGauge(site: string, param: UsgsParam, start: string, end: string, flowUnits: string) {
  const q = new URLSearchParams({ format: 'json', sites: site, parameterCd: param, startDT: start, endDT: end, siteStatus: 'all' })
  const r = await fetch(`${IV_URL}?${q}`)
  if (r.status === 404) return { text: '', count: 0, unit: '' }
  if (!r.ok) throw new Error(`USGS data request failed (${r.status})`)
  return ivToText(await r.json(), param, flowUnits)
}
