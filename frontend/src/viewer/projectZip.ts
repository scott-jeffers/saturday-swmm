/**
 * The online project as files, the way the desktop app keeps a project folder:
 * the base model, scenarios, storms, versions, notes and settings, rain files and,
 * for a review package, the current results.
 */
import { crc32, makeZip, makeZipCompressed } from '../lib/zip'
import type { GisLayer } from '../api/client'
import { getPref } from '../lib/prefs'
import { collectMapShare, sanitizeShare, type ShareMapState } from '../lib/shareLink'
import { baseInpText, getProject, shownResult, type ResultSet, type ViewerProject } from './store'

declare const __APP_VERSION__: string
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

function save(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

const enc = new TextEncoder()
const dec = new TextDecoder()
/** Where the settings were kept before December 2026; still read, never written. */
export const LEGACY_SETTINGS = '.saturday-swmm.json'
/** This browser's map style (colours, sizes) for the open model. */
export const MAP_STYLE_PREF = 'map-style:browser'
/** Whether the project .zip carries the background GIS layers ('1', the default) or not ('0'). */
export const ZIP_GIS_PREF = 'zip-gis'
/** Whether the project .zip carries the results ('1', the default) or only the model ('0'). */
export const ZIP_RESULTS_PREF = 'zip-results'
/** What a saved project holds, written at its top (the desktop app writes the same file). */
export const MANIFEST = 'saturday-swmm-project.json'
/** The project settings (CRS, engine, active scenario and storm, map style) live in the manifest. */
export const SETTINGS = MANIFEST
/** The map as it was when the project was saved: camera, layers, run shown, time step. */
export const VIEW_FILE = 'view.json'
/** Saved results, one folder per run, as the desktop app keeps them. */
export const RUNS_DIR = 'runs'
export const PROJECT_FORMAT = 1

/** The project settings file with what this browser keeps beside it: the CRS and the map style,
 *  so both come back when the .zip is opened again (the desktop app reads the same keys). */
function settingsFile(p: ViewerProject): string {
  let j: Record<string, unknown> = {}
  for (const name of [LEGACY_SETTINGS, SETTINGS]) {
    const kept = p.projectFiles?.[name]
    if (!kept) continue
    try {
      j = { ...j, ...(JSON.parse(dec.decode(kept)) as Record<string, unknown>) }
    } catch {
      /* a damaged settings file is left out */
    }
  }
  j.format = PROJECT_FORMAT
  if (p.crs) {
    j.crs = p.crs
    if (p.proj4) j.crs_proj4 = p.proj4
    j.crs_source = 'user'
  }
  try {
    const style = JSON.parse(getPref(MAP_STYLE_PREF, '{}')) as Record<string, unknown>
    if (style && typeof style === 'object' && Object.keys(style).length) j.map_style = style
    else delete j.map_style
  } catch {
    /* a damaged style is left out */
  }
  return JSON.stringify(j, null, 1)
}

/** Background GIS layers in the desktop app's layout: gis/layers.json and, for each vector
 *  layer, its features (lon/lat GeoJSON) under gis/preview/. Web layers are only an address. */
export function gisFiles(layers: GisLayer[] | undefined): { path: string; data: string }[] {
  if (!layers?.length) return []
  const out: { path: string; data: string }[] = []
  const entries = layers.map((l) => {
    const { data, preview_url: _u, ...rest } = l as GisLayer & { data?: unknown }
    void _u
    if (l.type !== 'vector' || !data) return rest
    const rel = `preview/${l.id}.geojson`
    out.push({ path: `gis/${rel}`, data: JSON.stringify(data) })
    return { ...rest, preview_rel: rel, source_rel: rel }
  })
  out.unshift({ path: 'gis/layers.json', data: JSON.stringify({ layers: entries }, null, 1) })
  return out
}

/** Every file of the project folder (without results), by path inside it. */
export function projectFolderFiles(opts: { gis?: boolean } = {}): { path: string; data: Uint8Array | string }[] {
  const p = getProject()
  if (!p) return []
  const files = new Map<string, Uint8Array | string>()
  for (const [path, data] of Object.entries(p.projectFiles ?? {})) files.set(path, data)
  // The base model, and the open model as it is now where it lives (the base .inp or a scenario's).
  const base = baseInpText(p)
  if (base !== null) files.set(p.inpName, base)
  files.set(p.activeInp ?? p.inpName, p.inpText)
  for (const r of p.rainFiles ?? []) files.set(r.name, r.text)
  files.delete(LEGACY_SETTINGS)
  files.set(SETTINGS, settingsFile(p))
  if (opts.gis) for (const f of gisFiles(p.gisLayers)) files.set(f.path, f.data)
  return [...files].map(([path, data]) => ({ path, data }))
}

const FILE_SECTIONS = new Set(['RAINGAGES', 'TIMESERIES', 'FILES'])
/** Tokens of an .inp line, keeping "quoted names with spaces" whole. */
const tokens = (line: string) => [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!)

/** Files the models read (rain files, time-series files, [FILES] USE) that are not in the
 *  folder where SWMM will look: next to the .inp that names them, or by its relative path. */
export function missingInputFiles(files: { path: string; data: Uint8Array | string }[]): { inp: string; file: string }[] {
  const have = new Set(files.map((f) => f.path.toLowerCase()))
  const missing: { inp: string; file: string }[] = []
  for (const f of files) {
    if (!/\.inp$/i.test(f.path) || f.path.startsWith('snapshots/') || f.path.split('/').some((d) => d.startsWith('.'))) continue
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')).split('/') : []
    let section = ''
    for (const raw of (typeof f.data === 'string' ? f.data : dec.decode(f.data)).split(/\r?\n/)) {
      const line = raw.replace(/;.*$/, '').trim()
      if (!line) continue
      const m = /^\[([^\]]+)\]/.exec(line)
      if (m) {
        section = m[1]!.toUpperCase()
        continue
      }
      if (!FILE_SECTIONS.has(section)) continue
      const t = tokens(line)
      let ref: string | undefined
      if (section === 'RAINGAGES' && t[4]?.toUpperCase() === 'FILE') ref = t[5]
      else if (section === 'TIMESERIES' && t[1]?.toUpperCase() === 'FILE') ref = t[2]
      else if (section === 'FILES' && t[0]?.toUpperCase() === 'USE') ref = t[2]
      if (!ref) continue
      if (/^([a-z]:)?[\\/]/i.test(ref)) {
        missing.push({ inp: f.path, file: ref })
        continue
      }
      const parts = [...dir]
      for (const seg of ref.split(/[\\/]/)) {
        if (seg === '..') parts.pop()
        else if (seg && seg !== '.') parts.push(seg)
      }
      if (!have.has(parts.join('/').toLowerCase())) missing.push({ inp: f.path, file: ref })
    }
  }
  return missing
}

const stem = () => (getProject()?.inpName ?? 'model.inp').replace(/\.[^.]+$/, '')

/** The map as it is now, with the run shown and the run compared with (by id). Null when
 *  there is nothing to keep (the map was never opened and no view was saved before). */
export function currentView(p: ViewerProject): ProjectView | null {
  const v: ProjectView = { ...collectMapShare() }
  if (!Object.keys(v).length) {
    // The map isn't open: keep the view saved last time, if any.
    const kept = p.projectFiles?.[VIEW_FILE]
    if (kept) Object.assign(v, readView(kept) ?? {})
  }
  const shown = shownResult(p)
  if (shown) v.run = shown.id
  const cmp = getPref('compare-target:This browser')
  if (cmp && cmp !== shown?.id && p.results.some((r) => r.id === cmp)) v.compare = cmp
  else delete v.compare
  return Object.keys(v).length ? v : null
}

export type ProjectView = ShareMapState & { run?: string; compare?: string }

/** A saved view, checked field by field like a share link (unknown or broken parts are dropped). */
export function readView(data: Uint8Array | string): ProjectView | null {
  try {
    const raw = JSON.parse(typeof data === 'string' ? data : dec.decode(data)) as Record<string, unknown>
    if (!raw || typeof raw !== 'object') return null
    const map = sanitizeShare({ ...raw, m: { e: 'view' } })
    const v: ProjectView = {}
    if (map) {
      const { m: _m, r: _r, k: _k, g: _g, ...rest } = map
      void _m, void _r, void _k, void _g
      Object.assign(v, rest)
    }
    if (typeof raw.run === 'string') v.run = raw.run
    if (typeof raw.compare === 'string') v.compare = raw.compare
    return v
  } catch {
    return null
  }
}

/** A run's folder name: its id where that is a safe file name. */
const runDir = (id: string) => `${RUNS_DIR}/${/^[A-Za-z0-9_.-]{1,80}$/.test(id) && id !== '.' && id !== '..' ? id : id.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 80) || 'run'}`

/** Every result set as files: runs/<id>/run.json (the desktop app's run record, plus what
 *  this browser keeps) beside its .out, .rpt, LID reports and 2D package. The run shown is
 *  also put next to the base model when it is the base model's own, so the desktop app
 *  opens with it on the map. */
export function resultFiles(p: ViewerProject): { path: string; data: Uint8Array | string }[] {
  const out: { path: string; data: Uint8Array | string }[] = []
  const stemName = p.inpName.replace(/\.[^.]+$/, '')
  const used = new Set<string>()
  p.results.forEach((r, i) => {
    let dir = runDir(r.id)
    for (let n = 2; used.has(dir); n++) dir = `${runDir(r.id)}-${n}`
    used.add(dir)
    const rpt = r.rptText != null ? (r.rptName ?? `${stemName}.rpt`) : undefined
    const outName = r.outBuf ? (r.outName ?? `${stemName}.out`) : undefined
    if (!rpt && !outName) return
    if (rpt) out.push({ path: `${dir}/${rpt}`, data: r.rptText! })
    if (outName) out.push({ path: `${dir}/${outName}`, data: new Uint8Array(r.outBuf!) })
    const lid = (r.lidReports ?? []).filter((f) => f.name !== rpt && f.name !== outName)
    for (const f of lid) out.push({ path: `${dir}/${f.name}`, data: f.text })
    const lidLayers = r.lidLayers && outName ? `${outName.replace(/\.[^.]+$/, '')}.lidnodes.json` : undefined
    if (lidLayers) out.push({ path: `${dir}/${lidLayers}`, data: r.lidLayers! })
    if (r.twod?.buf) out.push({ path: `${dir}/${r.twod.name}`, data: new Uint8Array(r.twod.buf) })
    const meta: RunRecord = {
      id: dir.slice(RUNS_DIR.length + 1),
      label: r.label ?? '',
      pinned: false,
      engine: 'browser',
      scenario_id: r.scenarioId ?? 'base',
      scenario_name: r.scenarioName ?? 'Base',
      inp_name: p.inpName,
      finished: r.added,
      out: outName ?? '',
      rpt: rpt ?? '',
      storm_id: r.stormId,
      storm_name: r.stormName,
      inp_print: r.inpPrint,
      imported: r.imported || undefined,
      lid_reports: lid.length ? lid.map((f) => f.name) : undefined,
      lid_layers: lidLayers,
      twod: r.twod?.buf ? r.twod.name : undefined,
      current: i === 0 || undefined,
    }
    out.push({ path: `${dir}/run.json`, data: JSON.stringify(meta, null, 1) })
    // The base model's current results, where the desktop app looks for them.
    if (i === 0 && (r.scenarioId ?? 'base') === 'base' && (r.stormId ?? 'model') === 'model') {
      if (rpt) out.push({ path: `${stemName}.rpt`, data: r.rptText! })
      if (outName) out.push({ path: `${stemName}.out`, data: new Uint8Array(r.outBuf!) })
    }
  })
  if (p.twod?.buf) out.push({ path: p.twod.name, data: new Uint8Array(p.twod.buf) })
  return out
}

/** A run's record in runs/<id>/run.json. The first fields are the desktop app's own. */
export type RunRecord = {
  id: string
  label: string
  pinned: boolean
  engine: string
  scenario_id: string
  scenario_name: string
  inp_name: string
  finished: string
  out: string
  rpt: string
  storm_id?: string
  storm_name?: string
  inp_print?: string
  imported?: boolean
  lid_reports?: string[]
  lid_layers?: string
  twod?: string
  current?: boolean
}

/** Bytes of the results a project .zip would carry, to show beside the choice. */
export function resultsSize(p: ViewerProject | null = getProject()): number {
  if (!p) return 0
  let n = p.twod?.buf.byteLength ?? 0
  for (const r of p.results) n += (r.outBuf?.byteLength ?? 0) + (r.rptText?.length ?? 0) + (r.twod?.buf.byteLength ?? 0)
  return n
}

/** The whole project as files: the folder, its results (unless left out), the view and a manifest. */
export function projectBundleFiles(opts: { gis?: boolean; results?: boolean } = {}): { path: string; data: Uint8Array | string }[] {
  const p = getProject()
  if (!p) return []
  const files = projectFolderFiles({ gis: opts.gis }).filter((f) => f.path !== MANIFEST && f.path !== VIEW_FILE && !f.path.startsWith(`${RUNS_DIR}/`))
  const results = opts.results ? resultFiles(p) : []
  const view = currentView(p)
  if (view) files.push({ path: VIEW_FILE, data: JSON.stringify(view, null, 1) })
  const runs = results.filter((f) => f.path.endsWith('/run.json')).length
  const settings = (() => {
    try {
      return JSON.parse(settingsFile(p)) as Record<string, unknown>
    } catch {
      return {}
    }
  })()
  const manifest = {
    ...settings,
    format: PROJECT_FORMAT,
    app: 'Saturday-SWMM Online',
    app_version: APP_VERSION,
    saved: new Date().toISOString(),
    model: p.inpName,
    crs: p.crs ?? settings.crs,
    results: Boolean(opts.results),
    runs,
    two_d: Boolean(opts.results && (p.twod?.buf || p.results.some((r) => r.twod?.buf))),
    view: Boolean(view),
    site_data: files.some((f) => f.path.startsWith('site-data/')),
    gis_layers: opts.gis ? (p.gisLayers?.length ?? 0) : 0,
  }
  return [{ path: MANIFEST, data: JSON.stringify(manifest, null, 1) }, ...files, ...results]
}

/** The whole project as one .zip (opens again here, or in the desktop app). Says which files
 *  the models read that it couldn't include, so SWMM would not find them. */
export async function downloadProjectZip(opts: { results?: boolean } = {}): Promise<{ missing: { inp: string; file: string }[]; gisLayers: number; runs: number; bytes: number }> {
  const p = getProject()
  const gis = getPref(ZIP_GIS_PREF, '1') !== '0'
  const results = opts.results ?? getPref(ZIP_RESULTS_PREF, '1') !== '0'
  const files = projectBundleFiles({ gis, results })
  if (!files.length) return { missing: [], gisLayers: 0, runs: 0, bytes: 0 }
  const blob = await makeZipCompressed(files.map((f) => ({ ...f, path: `${stem()}/${f.path}` })))
  save(`${stem()}-project.zip`, blob)
  markProjectSaved()
  return {
    missing: missingInputFiles(files),
    gisLayers: gis ? (p?.gisLayers?.length ?? 0) : 0,
    runs: files.filter((f) => f.path.startsWith(`${RUNS_DIR}/`) && f.path.endsWith('/run.json')).length,
    bytes: blob.size,
  }
}

/** The open model as a file on its own, beside the rain files: a scenario's model reads them
 *  from two folders up ("../../rain.dat"), so its references are made to match. */
export function standaloneInp(p: ViewerProject): string {
  const depth = (p.activeInp ?? p.inpName).split('/').length - 1
  return depth ? p.inpText.split('../'.repeat(depth)).join('') : p.inpText
}

/** Model and current results for a reviewer, like the desktop's review package. */
export function downloadReviewPackage() {
  const p = getProject()
  if (!p) return
  const r = shownResult(p)
  const files: { path: string; data: Uint8Array | string }[] = [{ path: p.inpName, data: standaloneInp(p) }]
  for (const f of p.rainFiles ?? []) files.push({ path: f.name, data: f.text })
  if (r?.rptText) files.push({ path: r.rptName ?? `${stem()}.rpt`, data: r.rptText })
  if (r?.outBuf) files.push({ path: r.outName ?? `${stem()}.out`, data: new Uint8Array(r.outBuf) })
  files.push({ path: 'saturday-swmm-review.json', data: JSON.stringify({ crs: p.crs, made: new Date().toISOString() }) })
  save(`${stem()}-review.zip`, makeZip(files))
}

/** True when the project is more than one model file (scenarios, storms or a 2D mesh file):
 *  then saving it to the computer means the project .zip, not just the open .inp. */
export function isFolderProject(): boolean {
  const files = Object.keys(getProject()?.projectFiles ?? {})
  return files.includes('scenarios.json') || files.includes('graphs.json') || files.includes('profiles.json') || files.some((f) => f.startsWith('storms/') || /\.2dm$/i.test(f))
}

/** A fingerprint of the whole project folder, to tell whether the last .zip saved is still current. */
export function projectFingerprint(): string {
  return projectFolderFiles()
    .filter((f) => !f.path.startsWith('snapshots/') && f.path !== LEGACY_SETTINGS && f.path !== MANIFEST)
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map((f) => `${f.path}:${crc32(typeof f.data === 'string' ? enc.encode(f.data) : f.data).toString(36)}`)
    .join('|')
}

export const PROJECT_SAVED_KEY = (inpName: string) => `saturday-swmm.saved:project:${inpName}`

/** Remember the project as saved to the computer as it is now (after a .zip download or opening one). */
export function markProjectSaved() {
  const p = getProject()
  if (!p) return
  try {
    localStorage.setItem(PROJECT_SAVED_KEY(p.inpName), projectFingerprint())
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event('saturday-swmm-saved'))
}

// ------------------------------------------------------------ opening a saved project

/** Results kept in a saved project's runs/ folder (from here or the desktop app), as result
 *  sets in the order to show them: the run that was on screen first, then newest first. */
export function readSavedRuns(entries: { name: string; data: Uint8Array }[], view: ProjectView | null): ResultSet[] {
  const byPath = new Map(entries.map((e) => [e.name, e.data]))
  const sets: (ResultSet & { _current?: boolean })[] = []
  for (const e of entries) {
    const m = /^runs\/([^/]+)\/run\.json$/.exec(e.name)
    if (!m) continue
    let meta: Partial<RunRecord>
    try {
      meta = JSON.parse(dec.decode(e.data)) as Partial<RunRecord>
    } catch {
      continue
    }
    const dir = `${RUNS_DIR}/${m[1]}/`
    const file = (n: unknown) => (typeof n === 'string' && n && !n.includes('/') && !n.includes('\\') ? byPath.get(dir + n) : undefined)
    const out = file(meta.out)
    const rpt = file(meta.rpt)
    if (!out && !rpt) continue
    const s = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    const set: ResultSet & { _current?: boolean } = {
      id: m[1]!,
      label: s(meta.label) ?? '',
      added: s(meta.finished) ?? '',
      rptName: rpt ? meta.rpt : undefined,
      rptText: rpt ? dec.decode(rpt) : undefined,
      outName: out ? meta.out : undefined,
      // A copy that owns its bytes: the .out is read straight from this buffer.
      outBuf: out ? (out.slice().buffer as ArrayBuffer) : undefined,
      scenarioId: s(meta.scenario_id),
      scenarioName: s(meta.scenario_name),
      stormId: s(meta.storm_id),
      stormName: s(meta.storm_name),
      inpPrint: s(meta.inp_print),
      imported: meta.imported === true || undefined,
      _current: meta.current === true,
    }
    const lid = (Array.isArray(meta.lid_reports) ? meta.lid_reports : []).flatMap((n) => {
      const d = file(n)
      return d ? [{ name: n, text: dec.decode(d) }] : []
    })
    if (lid.length) set.lidReports = lid
    const layers = file(meta.lid_layers) ?? (meta.out ? file(`${meta.out.replace(/\.[^.]+$/, '')}.lidnodes.json`) : undefined)
    if (layers) set.lidLayers = dec.decode(layers)
    const twod = file(meta.twod)
    if (twod) set.twod = { name: meta.twod!, buf: twod.slice().buffer as ArrayBuffer }
    sets.push(set)
  }
  sets.sort((a, b) => (a.added < b.added ? 1 : a.added > b.added ? -1 : 0))
  const shown = sets.findIndex((r) => (view?.run ? r.id === view.run : r._current))
  if (shown > 0) sets.unshift(...sets.splice(shown, 1))
  return sets.map(({ _current, ...r }) => (void _current, r))
}

/** CRC of a report's text, to tell whether the results beside the base model are one of the saved runs. */
export const reportPrint = (data: Uint8Array) => crc32(data)
