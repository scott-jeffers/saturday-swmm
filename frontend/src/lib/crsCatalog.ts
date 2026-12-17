/**
 * The app's offline list of EPSG coordinate systems (public/crs-epsg.json, built by
 * scripts/export_crs_catalog.py from PROJ's database) and a type-ahead search over it.
 * Fetched once, on first use, so it costs nothing until someone opens a coordinate system box.
 *
 * Shared by SWMM and EPANET (see epanet/isolation.test.ts): imports nothing.
 */

/** [code, name, area of use, proj4] */
export type CrsRow = [number, string, string, string]

export type CrsHit = {
  /** "EPSG:2272" */
  code: string
  name: string
  area: string
  /** "US survey ft", "ft", "m", "degrees" … */
  units: string
  proj4: string
}

let catalog: Promise<CrsRow[]> | null = null

/** Loads the list (once). Rejects if it can't be fetched; the next call tries again. */
export function loadCrsCatalog(): Promise<CrsRow[]> {
  catalog ??= fetch(`${import.meta.env.BASE_URL}crs-epsg.json`)
    .then((r) => {
      if (!r.ok) throw new Error('Couldn’t load the coordinate system list')
      return r.json() as Promise<CrsRow[]>
    })
    .catch((e) => {
      catalog = null
      throw e
    })
  return catalog
}

/** Length unit of a proj4 definition, in words. */
export function crsUnits(proj4: string): string {
  if (/\+proj=longlat\b/.test(proj4)) return 'degrees'
  const u = /\+units=(\S+)/.exec(proj4)?.[1]
  if (u === 'us-ft') return 'US survey ft'
  if (u === 'ft') return 'ft'
  if (u === 'm') return 'm'
  if (u === 'km') return 'km'
  if (u === 'link') return 'links'
  const k = /\+to_meter=([\d.]+)/.exec(proj4)?.[1]
  if (k) return Math.abs(Number(k) - 0.3048) < 1e-4 ? 'ft' : Math.abs(Number(k) - 0.3048006) < 1e-5 ? 'US survey ft' : `${Number(k)} m`
  return 'm'
}

export function toHit(r: CrsRow): CrsHit {
  return { code: `EPSG:${r[0]}`, name: r[1], area: r[2], units: crsUnits(r[3]), proj4: r[3] }
}

/** "EPSG:2272", "epsg 2272" or "2272" → 2272; anything else → null. */
export function epsgNumber(text: string): number | null {
  const m = /^\s*(?:epsg\s*[:\s]?\s*)?(\d{3,6})\s*$/i.exec(text)
  return m ? Number(m[1]) : null
}

export async function findCrsRow(code: string): Promise<CrsRow | null> {
  const n = epsgNumber(code)
  if (n == null) return null
  return (await loadCrsCatalog()).find((r) => r[0] === n) ?? null
}

const STATES: Record<string, string> = {
  al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california', co: 'colorado', ct: 'connecticut',
  de: 'delaware', fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho', il: 'illinois', in: 'indiana', ia: 'iowa',
  ks: 'kansas', ky: 'kentucky', la: 'louisiana', me: 'maine', md: 'maryland', ma: 'massachusetts', mi: 'michigan',
  mn: 'minnesota', ms: 'mississippi', mo: 'missouri', mt: 'montana', ne: 'nebraska', nv: 'nevada', nh: 'new hampshire',
  nj: 'new jersey', nm: 'new mexico', ny: 'new york', nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma',
  or: 'oregon', pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina', sd: 'south dakota', tn: 'tennessee',
  tx: 'texas', ut: 'utah', vt: 'vermont', va: 'virginia', wa: 'washington', wv: 'west virginia', wi: 'wisconsin', wy: 'wyoming',
  pr: 'puerto rico',
}

/** Words people type that the EPSG names spell another way. */
const SYNONYMS: Record<string, string[]> = {
  ft: ['ftus', 'ft)', 'us survey ft', ' ft'],
  feet: ['ftus', 'ft)', ' ft'],
  foot: ['ftus', 'ft)', ' ft'],
  usft: ['ftus'],
  'us-ft': ['ftus'],
  m: [' m ', 'units m'],
  meters: [' m ', 'units m'],
  metres: [' m ', 'units m'],
  meter: [' m ', 'units m'],
  metre: [' m ', 'units m'],
  latlong: ['degrees'],
  latlon: ['degrees'],
  lonlat: ['degrees'],
  lat: ['degrees'],
  lon: ['degrees'],
  long: ['degrees'],
  lng: ['degrees'],
  latitude: ['degrees'],
  longitude: ['degrees'],
  geographic: ['degrees'],
  web: ['pseudo-mercator'],
  wgs84: ['wgs 84'],
  nad83: ['nad83'],
  nad27: ['nad27'],
  n: ['north'],
  s: ['south'],
  e: ['east'],
  w: ['west'],
  c: ['central'],
  mercator: ['mercator', 'pseudo-mercator'],
  bng: ['british national grid'],
}
const REPLACE = new Set(['ft', 'feet', 'foot', 'usft', 'meters', 'metres', 'meter', 'metre', 'latlong', 'latlon', 'lonlat', 'lng', 'latitude', 'longitude', 'geographic', 'web'])
/** Words that only say "a projected grid" and appear in no EPSG name ("state plane", "SPCS", "zone"). */
const FILLER = new Set(['state', 'plane', 'spcs', 'sp', 'zone', 'crs', 'coordinate', 'system', 'projection', 'proj', 'epsg'])

type Token = string[] // alternatives: the row matches the token if its text holds any of them

/** Splits what someone typed into search tokens. "UTM 18N" → utm, zone 18n; "PA South ft" → pennsylvania, south, ft. */
export function tokenize(q: string): Token[] {
  let s = ` ${q.toLowerCase().replace(/[,;/()]+/g, ' ')} `
  s = s.replace(/\butm\s*(?:zone\s*)?(\d{1,2})\s*([ns])\b/g, (_, z: string, h: string) => ` utm zone ${Number(z)}${h} `)
  s = s.replace(/\butm\s*(?:zone\s*)?(\d{1,2})\b/g, (_, z: string) => ` utm ${Number(z)} `)
  s = s.replace(/\bstate\s*plane\b/g, ' ')
  const out: Token[] = []
  for (const w of s.split(/\s+/).filter(Boolean)) {
    if (FILLER.has(w)) continue
    // Unit and compass words would match nearly any name as plain text, so only their spellings count.
    const alts = SYNONYMS[w] && (w.length <= 2 || REPLACE.has(w)) ? [...SYNONYMS[w]] : [w, ...(SYNONYMS[w] ?? [])]
    if (STATES[w]) alts.push(STATES[w])
    if (/^\d{1,2}[ns]$/.test(w)) alts.splice(0, 1, `zone ${w}`)
    out.push(alts)
  }
  return out
}

/** Rows people usually mean, ahead of the many regional realizations of the same grid. */
function familyRank(name: string): number {
  if (/^(NAD83|WGS 84|ETRS89|OSGB36|GDA2020) \//.test(name)) return 0
  if (/^(WGS 84|NAD83|NAD27|ETRS89|GDA2020|GDA94|OSGB36)$/.test(name)) return 0
  if (/^(NAD27|NAD83\(HARN\)) \//.test(name)) return 1
  if (/^NAD83\(2011\) \//.test(name)) return 1.5
  return 3
}

/** Lowercased name and search text per row, worked out once per catalog. */
const prepared = new WeakMap<CrsRow[], { name: string; hay: string; words: number }[]>()
function prepare(rows: CrsRow[]) {
  let p = prepared.get(rows)
  if (!p) {
    p = rows.map((r) => {
      const name = ` ${r[1].toLowerCase()} `
      const u = crsUnits(r[3]).toLowerCase()
      return { name, hay: `${name}${r[2].toLowerCase()} units ${u} ${u === 'us survey ft' ? 'ft' : ''} `, words: r[1].replace(/\s*\((ftus|ft)\)/i, '').split(/\s+/).length }
    })
    prepared.set(rows, p)
  }
  return p
}

/** Best matches for what someone typed: an EPSG code (or its start), a name, a zone, an area or a unit. */
export function searchCatalog(rows: CrsRow[], query: string, limit = 30): CrsHit[] {
  const q = query.trim()
  if (!q) return []
  const n = epsgNumber(q)
  const digits = /^\s*(?:epsg\s*:?\s*)?(\d{1,6})\s*$/i.exec(q)?.[1]
  const tokens = digits ? [] : tokenize(q)
  if (!digits && tokens.length === 0) return []
  // Short words match only at the start of a word ("ca" finds California, not Jamaica).
  const tests = tokens.map((alts) =>
    alts.map((a) => {
      // A bare number is a whole number ("2" is zone 2, not 2011); other short words match a word's start.
      if (/^\d+$/.test(a)) {
        const re = new RegExp(`(^|[^0-9])${a}([^0-9]|$)`)
        return (t: string) => re.test(t)
      }
      if (/^[a-z0-9]{1,3}$/.test(a)) {
        const re = new RegExp(`(^|[^a-z0-9])${a}`)
        return (t: string) => re.test(t)
      }
      return (t: string) => t.includes(a)
    }),
  )
  const prep = digits ? [] : prepare(rows)
  const squashed = q.toLowerCase().replace(/[^a-z0-9]/g, '')
  const scored: [number, CrsRow][] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (digits) {
      const code = String(r[0])
      if (r[0] === n) scored.push([-1, r])
      else if (code.startsWith(digits)) scored.push([code.length, r])
      continue
    }
    const { name, hay, words } = prep[i]
    // Fewer extra words ranks first: "Texas Central" before "Texas North Central".
    let score = words * 0.1
    let ok = true
    for (const alts of tests) {
      if (alts.some((t) => t(name))) continue
      if (alts.some((t) => t(hay))) {
        score += 5 // matched only the area or the unit
        continue
      }
      ok = false
      break
    }
    if (!ok) continue
    if (r[0] === 4326) score -= 1 // the one most people mean
    if (name.replace(/[^a-z0-9]/g, '') === squashed) score -= 10 // typed the whole name ("wgs84")
    scored.push([score + familyRank(r[1]) * 2, r])
  }
  scored.sort((a, b) => a[0] - b[0] || a[1][0] - b[1][0])
  return scored.slice(0, limit).map(([, r]) => toHit(r))
}

/** A handful of common choices, shown before anything is typed. */
export const COMMON_CRS: { code: string; label: string }[] = [
  { code: 'EPSG:4326', label: 'WGS 84 (longitude/latitude)' },
  { code: 'EPSG:3857', label: 'Web Mercator' },
  { code: 'EPSG:2272', label: 'NAD83 / Pennsylvania South (ftUS)' },
  { code: 'EPSG:2263', label: 'NAD83 / New York Long Island (ftUS)' },
  { code: 'EPSG:2229', label: 'NAD83 / California zone 5 (ftUS)' },
  { code: 'EPSG:26918', label: 'NAD83 / UTM zone 18N' },
  { code: 'EPSG:25832', label: 'ETRS89 / UTM zone 32N' },
  { code: 'EPSG:27700', label: 'OSGB 1936 / British National Grid' },
]
