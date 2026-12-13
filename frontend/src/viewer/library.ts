/**
 * SWMM model libraries on GitHub, for the browser viewer.
 *
 * A library is a GitHub repository full of .inp files. The built-in one has a
 * catalog made at deploy time (scripts/build_model_library.py) with facts from
 * each model's Markdown summary; any other repository is listed on the fly
 * through GitHub's public API. Models are fetched from raw.githubusercontent.com
 * only when opened, so nothing ships with the site. The exception is the handful of
 * XPSWMM models whose library .inp is empty: tools/xp-rescue/build.py converts those
 * again and ships them under public/library/rescued/ (see libraryRescue.ts), and the
 * SWMM 4 EXTRAN decks, which tools/swmm4-convert/build.py converts to SWMM 5 and ships
 * next to them (see librarySwmm4.ts).
 */

import { XP_RESCUE } from './libraryRescue'
import { SWMM4_MODELS } from './librarySwmm4'

export type LibraryModel = {
  /** Path of the .inp in the repository. */
  p: string
  /** Title from the model's [TITLE] section. */
  t?: string
  /** Flow units, routing method, infiltration method. */
  u?: string
  r?: string
  i?: string
  /** Node, link and subcatchment counts. */
  n?: number
  l?: number
  s?: number
  /** Run status of the stored report: clean, warnings, errors, not run. */
  st?: 'ok' | 'warn' | 'err' | 'none'
  /** Feature tags (lid, quality, controls, groundwater, pumps, storage, …). */
  g?: string[]
  /** Suffix of a .rpt / .out next to the .inp (e.g. ".rpt"), when there is one. */
  rpt?: string
  out?: string
  /** 1 when a Markdown summary sits next to it. */
  md?: 1
  /** SWMM error code of the failed run that wrote the library's .out. That .out
   *  can't be read, so the model can't be opened from the library. */
  xe?: number
  /** XPSWMM model whose library .inp is empty: the name of the rescued copy shipped
   *  with the site, or why there is nothing to open (set by applyRescue). */
  rz?: string
  nm?: string
  /** Rescued from XP-RAFTS hydrology: layout only. Rescued with no inflow: network only. */
  rzPartial?: true
  rzDry?: true
  /** Converted from a SWMM 4 EXTRAN deck: the original deck's path, and how far its peak
   *  heads (90th percentile, ft or m) and flows (median %) are from a SWMM 4.4H run. */
  s4?: { sp: string; dh?: number; dq?: number }
}

export type LibraryCatalog = {
  repo: string
  branch: string
  title: string
  built?: string
  count: number
  models: LibraryModel[]
  /** Listed live from the GitHub API (no summaries). */
  live?: boolean
}

export const BUILTIN_LIBRARY = {
  id: 'dickinson-1729',
  repo: 'SWMMBobSWMM6/1729-SWMM5-Models-2030',
  title: 'Bob Dickinson’s SWMM5 model library',
  blurb: '4,500 EPA SWMM5 models: training sets, hydrology, hydraulics, LID, water quality, regression tests and XPSWMM conversions. Public domain.',
}

export const FEATURE_LABEL: Record<string, string> = {
  lid: 'LID',
  quality: 'Water quality',
  controls: 'Control rules',
  groundwater: 'Groundwater',
  pumps: 'Pumps',
  storage: 'Storage',
  weirs: 'Weirs',
  orifices: 'Orifices',
  outlets: 'Outlets',
}

/** What SWMM's error codes seen in library .out files mean. */
const SWMM_ERRORS: Record<number, string> = {
  131: 'some links form a cyclic loop',
  134: 'a node has illegal dummy link connections',
  141: 'an outfall has more than one inlet link',
  145: 'the drainage system has no outlet node',
  323: 'it could not open a runoff interface file',
  331: 'it could not open a hot start file',
  333: 'its hot start file did not match the model',
  351: 'it could not open a routing interface file',
}

/** Why a library model can't be opened here, or null when it can. */
export function unopenableReason(m: LibraryModel): string | null {
  if (m.nm) return `Nothing to open: ${m.nm.replace(/;.*$/, '')}.`
  if (!m.xe) return null
  const what = SWMM_ERRORS[m.xe]
  return `Can’t open: the results file (.out) stored with this model is from a run that failed with SWMM error ${m.xe}${what ? `, because ${what}` : ''}. Saturday-SWMM Online can’t read results from a failed run.`
}

/** Converted models shipped with the site. `stem` is the path under library/rescued/,
 *  without extension (e.g. "SWMM4/SWMM4_january/EXAM1"); a bare name is an XPSWMM rescue. */
export function rescueUrl(stem: string, ext: string): string {
  const path = stem.includes('/') ? stem : `XPSWMM/${stem}`
  return `${import.meta.env.BASE_URL}library/rescued/${path.split('/').map(encodeURIComponent).join('/')}${ext}`
}

const SWMM4_BY_PATH = new Map(SWMM4_MODELS.map((m) => [m.p, m]))

function rescueOf(repo: string, path: string): { stem: string; wet: boolean } | undefined {
  if (repo.toLowerCase() !== BUILTIN_LIBRARY.repo.toLowerCase()) return undefined
  const s4 = SWMM4_BY_PATH.get(path)
  if (s4) return { stem: s4.rz, wet: s4.wet }
  const r = XP_RESCUE[path]
  return r && 'rescued' in r ? { stem: r.rescued, wet: r.wet } : undefined
}

/** Mark the built-in catalog's empty XPSWMM models: rescued (open the copy shipped with the
 *  site) or not a model (greyed out with the reason). Add the converted SWMM 4 decks. */
export function applyRescue(cat: LibraryCatalog): LibraryCatalog {
  if (cat.repo.toLowerCase() !== BUILTIN_LIBRARY.repo.toLowerCase()) return cat
  const models = cat.models.map((m) => {
    const r = XP_RESCUE[m.p]
    if (!r) return m
    if ('skip' in r) return { ...m, nm: r.skip }
    return { ...m, rz: r.rescued, n: r.n, l: r.l, st: 'ok' as const, rpt: '.rpt', out: r.wet ? '.out' : undefined, ...(r.partial ? { rzPartial: true as const } : {}), ...(r.wet ? {} : { rzDry: true as const }) }
  })
  const have = new Set(models.map((m) => m.p))
  const s4: LibraryModel[] = SWMM4_MODELS.filter((m) => !have.has(m.p)).map((m) => ({
    p: m.p,
    t: m.t || undefined,
    u: m.u,
    r: 'DYNWAVE',
    n: m.n,
    l: m.l,
    s: 0,
    st: m.err ? ('err' as const) : ('ok' as const),
    rpt: '.rpt',
    out: m.wet ? '.out' : undefined,
    rz: m.rz,
    ...(m.wet ? {} : { rzDry: true as const }),
    s4: { sp: m.sp, dh: m.dh, dq: m.dq },
  }))
  return { ...cat, models: [...models, ...s4], count: cat.count + s4.length }
}

export const ROUTING_LABEL: Record<string, string> = { DYNWAVE: 'Dynamic wave', KINWAVE: 'Kinematic wave', STEADY: 'Steady' }

export function rawUrl(repo: string, branch: string, path: string): string {
  return `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}/${path.split('/').map(encodeURIComponent).join('/')}`
}

export function githubUrl(repo: string, branch: string, path: string): string {
  return `https://github.com/${repo}/blob/${encodeURIComponent(branch)}/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** Results files bigger than this stay on GitHub: too big for a browser tab. */
export const MAX_OUT_MB = 120

/**
 * Fetch a library model and the .rpt / .out next to it. A missing report or results
 * file is left out; results too big for the browser too, and `onTooBig` says so.
 */
export async function fetchLibraryFiles(repo: string, branch: string, m: Pick<LibraryModel, 'p' | 'rpt' | 'out'>, onTooBig?: (mb: number) => void): Promise<File[]> {
  const stem = m.p.slice(0, -4)
  const name = (p: string) => p.split('/').pop()!
  const rescued = rescueOf(repo, m.p)
  if (rescued) {
    // Converted again (an empty XPSWMM .inp) or from SWMM 4: open the copy shipped with the site.
    // Only the .inp is required: the site ships the .inp and a .zip package, and a report or
    // results file that isn't there (they are not published) just leaves the model to be run.
    const base = rescued.stem.split('/').pop()!
    const exts = ['.inp', '.rpt', ...(rescued.wet ? ['.out'] : [])]
    const files = await Promise.all(
      exts.map(async (ext) => {
        const r = await fetch(rescueUrl(rescued.stem, ext)).catch(() => null)
        if (!r?.ok) {
          if (ext === '.inp') throw new Error(`${base}${ext}: not found (${r?.status ?? 'network error'})`)
          return null
        }
        return new File([await r.blob()], base + ext)
      }),
    )
    return files.filter((f): f is File => f != null)
  }
  const get = async (path: string) => {
    const r = await fetch(rawUrl(repo, branch, path))
    if (!r.ok) throw new Error(`${name(path)}: GitHub answered ${r.status}`)
    return new File([await r.blob()], name(path))
  }
  const files: (File | null)[] = [await get(m.p)]
  if (m.rpt) files.push(await get(stem + m.rpt).catch(() => null))
  if (m.out) {
    const url = rawUrl(repo, branch, stem + m.out)
    const head = await fetch(url, { method: 'HEAD' }).catch(() => null)
    const mb = Number(head?.headers.get('content-length') ?? 0) / 1e6
    if (mb > MAX_OUT_MB) onTooBig?.(mb)
    else files.push(await get(stem + m.out).catch(() => null))
  }
  return files.filter((f): f is File => f != null)
}

export function modelName(m: LibraryModel): string {
  const base = m.p.split('/').pop() ?? m.p
  return base.replace(/\.inp$/i, '')
}

export function folderOf(m: LibraryModel): string {
  const i = m.p.indexOf('/')
  return i < 0 ? '(top level)' : m.p.slice(0, i)
}

/** Parse "owner/repo", a GitHub URL, or a URL with /tree/<branch>/… */
export function parseRepo(input: string): { repo: string; branch?: string } | null {
  const s = input.trim().replace(/\.git$/, '')
  const m = s.match(/^(?:https?:\/\/(?:www\.)?github\.com\/)?([\w.-]+)\/([\w.-]+)(?:\/tree\/([^/]+))?/)
  if (!m) return null
  return { repo: `${m[1]}/${m[2]}`, branch: m[3] }
}

/** List any public repository's .inp files through the GitHub API (one call). */
export async function listRepo(repo: string, branch?: string): Promise<LibraryCatalog> {
  const api = `https://api.github.com/repos/${repo}`
  const meta = await fetch(api, { headers: { Accept: 'application/vnd.github+json' } })
  if (meta.status === 404) throw new Error(`${repo} was not found on GitHub, or it is private.`)
  if (meta.status === 403) throw new Error('GitHub’s hourly limit for anonymous requests was reached. Try again later.')
  if (!meta.ok) throw new Error(`GitHub answered ${meta.status}.`)
  const info = (await meta.json()) as { default_branch: string; description?: string | null; full_name: string }
  const br = branch || info.default_branch
  const res = await fetch(`${api}/git/trees/${encodeURIComponent(br)}?recursive=1`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(res.status === 403 ? 'GitHub’s hourly limit for anonymous requests was reached. Try again later.' : `Couldn’t list ${repo} (${res.status}).`)
  const tree = (await res.json()) as { tree: { path: string; type: string }[]; truncated?: boolean }
  const files = tree.tree.filter((e) => e.type === 'blob').map((e) => e.path)
  const have = new Map(files.map((f) => [f.toLowerCase(), f]))
  const models: LibraryModel[] = []
  for (const p of files) {
    if (!/\.inp$/i.test(p)) continue
    const stem = p.slice(0, -4)
    const m: LibraryModel = { p }
    const rpt = have.get(`${stem}.rpt`.toLowerCase())
    const out = have.get(`${stem}.out`.toLowerCase())
    if (rpt) m.rpt = rpt.slice(stem.length)
    if (out) m.out = out.slice(stem.length)
    if (have.has(`${stem}.md`.toLowerCase())) m.md = 1
    models.push(m)
  }
  models.sort((a, b) => a.p.localeCompare(b.p, undefined, { numeric: true, sensitivity: 'base' }))
  return { repo: info.full_name, branch: br, title: info.full_name, count: models.length, models, live: true }
}

// ---------------------------------------------------------------- search

export type LibraryFilter = {
  q: string
  folders: string[]
  features: string[]
  units: '' | 'US' | 'SI'
  routing: string
  status: string
  size: '' | 'small' | 'medium' | 'large'
  results: boolean
}

export const EMPTY_FILTER: LibraryFilter = { q: '', folders: [], features: [], units: '', routing: '', status: '', size: '', results: false }

const US = new Set(['CFS', 'GPM', 'MGD'])

function haystack(m: LibraryModel): string {
  return [m.p, m.t ?? '', m.u ?? '', m.r ?? '', m.i ?? '', ...(m.g ?? []).map((t) => FEATURE_LABEL[t] ?? t)].join(' ').toLowerCase()
}

const hayCache = new WeakMap<LibraryModel, string>()

export function matches(m: LibraryModel, f: LibraryFilter): boolean {
  if (f.folders.length && !f.folders.includes(folderOf(m))) return false
  if (f.features.length && !f.features.every((t) => m.g?.includes(t))) return false
  if (f.units === 'US' && !(m.u && US.has(m.u))) return false
  if (f.units === 'SI' && !(m.u && !US.has(m.u))) return false
  if (f.routing && m.r !== f.routing) return false
  if (f.status && m.st !== f.status) return false
  if (f.results && (!m.out || m.xe)) return false
  if (f.size) {
    const n = (m.n ?? 0) + (m.s ?? 0)
    if (f.size === 'small' && !(m.n != null && n < 50)) return false
    if (f.size === 'medium' && !(n >= 50 && n <= 500)) return false
    if (f.size === 'large' && !(n > 500)) return false
  }
  if (f.q.trim()) {
    let h = hayCache.get(m)
    if (!h) {
      h = haystack(m)
      hayCache.set(m, h)
    }
    for (const w of f.q.toLowerCase().split(/\s+/).filter(Boolean)) if (!h.includes(w)) return false
  }
  return true
}

/** Titled, summarised, results-bearing models first; then by name. */
export function rank(m: LibraryModel): number {
  return (m.t ? 0 : 2) + (m.md ? 0 : 1) + (m.out ? 0 : 1) + (m.nm ? 10 : 0)
}

// ------------------------------------------------------- saved libraries

const KEY = 'saturday-swmm.libraries'

export function savedLibraries(): { repo: string; branch?: string }[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(v) ? (v as { repo: string; branch?: string }[]) : []
  } catch {
    return []
  }
}

export function saveLibraries(list: { repo: string; branch?: string }[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    /* private mode */
  }
}
