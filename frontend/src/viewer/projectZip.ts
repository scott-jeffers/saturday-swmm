/**
 * The online project as files, the way the desktop app keeps a project folder:
 * the base model, scenarios, storms, versions, notes and settings, rain files and,
 * for a review package, the current results.
 */
import { crc32, makeZip } from '../lib/zip'
import type { GisLayer } from '../api/client'
import { getPref } from '../lib/prefs'
import { VIEW_SETTING, viewSettings } from '../lib/projectViews'
import { baseInpText, getProject, type ViewerProject } from './store'

function save(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

const enc = new TextEncoder()
const dec = new TextDecoder()
export const SETTINGS = '.saturday-swmm.json'
/** This browser's map style (colours, sizes) for the open model. */
export const MAP_STYLE_PREF = 'map-style:browser'
/** The open project's name in the online app (its path, as /api/projects/current gives it). */
export const BROWSER_PROJECT = 'This browser'
/** Whether the project .zip carries the background GIS layers ('1', the default) or not ('0'). */
export const ZIP_GIS_PREF = 'zip-gis'

/** The project settings file with what this browser keeps beside it: the CRS and the map style,
 *  so both come back when the .zip is opened again (the desktop app reads the same keys). */
function settingsFile(p: ViewerProject): string {
  let j: Record<string, unknown> = {}
  const kept = p.projectFiles?.[SETTINGS]
  if (kept) {
    try {
      j = JSON.parse(dec.decode(kept)) as Record<string, unknown>
    } catch {
      j = {}
    }
  }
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
  // Saved graphs and profiles, as the desktop keeps them in this file.
  for (const k of Object.values(VIEW_SETTING)) delete j[k]
  Object.assign(j, viewSettings(BROWSER_PROJECT))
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

/** The whole project as one .zip (opens again here, or in the desktop app). Says which files
 *  the models read that it couldn't include, so SWMM would not find them. */
export function downloadProjectZip(): { missing: { inp: string; file: string }[]; gisLayers: number } {
  const p = getProject()
  const gis = getPref(ZIP_GIS_PREF, '1') !== '0'
  const files = projectFolderFiles({ gis })
  if (!files.length) return { missing: [], gisLayers: 0 }
  save(`${stem()}-project.zip`, makeZip(files.map((f) => ({ ...f, path: `${stem()}/${f.path}` }))))
  markProjectSaved()
  return { missing: missingInputFiles(files), gisLayers: gis ? (p?.gisLayers?.length ?? 0) : 0 }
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
  const r = p.results[0]
  const files: { path: string; data: Uint8Array | string }[] = [{ path: p.inpName, data: standaloneInp(p) }]
  for (const f of p.rainFiles ?? []) files.push({ path: f.name, data: f.text })
  if (r?.rptText) files.push({ path: r.rptName ?? `${stem()}.rpt`, data: r.rptText })
  if (r?.outBuf) files.push({ path: r.outName ?? `${stem()}.out`, data: new Uint8Array(r.outBuf) })
  files.push({ path: 'saturday-swmm-review.json', data: JSON.stringify({ crs: p.crs, made: new Date().toISOString() }) })
  save(`${stem()}-review.zip`, makeZip(files))
}

/** True when the project is more than one model file (scenarios or storms): then saving it
 *  to the computer means the project .zip, not just the open .inp. */
export function isFolderProject(): boolean {
  const files = Object.keys(getProject()?.projectFiles ?? {})
  return files.includes('scenarios.json') || files.some((f) => f.startsWith('storms/'))
}

/** A fingerprint of the whole project folder, to tell whether the last .zip saved is still current. */
export function projectFingerprint(): string {
  return projectFolderFiles()
    .filter((f) => !f.path.startsWith('snapshots/') && f.path !== '.saturday-swmm.json')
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
