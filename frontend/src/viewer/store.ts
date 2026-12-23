/**
 * The viewer's "project": one .inp plus any number of result sets (.rpt/.out
 * pairs), all held in this browser. Kept in IndexedDB so a reload doesn't
 * lose them; nothing is uploaded anywhere.
 */

import { fingerprint } from '../lib/fingerprint'
import { parseInp, type ParsedModel } from './inp'
import { OutError, SwmmOut } from './out'
import { readTwoDPackage, TwoDPackageError, type TwoDPackage } from './twod'
import type { FeatureCollection } from 'geojson'
import type { GisLayer, GisLayerStyle, GisWebSource } from '../api/client'
import { defaultLayerColor, fieldNames, geometryTypes, lonLatBounds } from '../lib/gisSources'

export type ResultSet = {
  id: string
  label: string
  added: string
  rptName?: string
  rptText?: string | null
  outName?: string
  outBuf?: ArrayBuffer | null
  out?: SwmmOut | null
  /** SWMM LID report files from this run: each LID unit's own time series. */
  lidReports?: { name: string; text: string }[]
  /** Storage-node LIDs cell by cell over the run (the desktop's <stem>.lidnodes.json). */
  lidLayers?: string
  /** The model text these results came from, to tell when an edit has made them out of date. */
  inpPrint?: string
  /** The scenario that was open when this run was made (runs made here). */
  scenarioId?: string
  scenarioName?: string
  /** The storm it ran under (the model's own rainfall when not set). */
  stormId?: string
  stormName?: string
  /** Loaded from .rpt/.out files rather than run here: kept apart from the scenario × storm runs. */
  imported?: boolean
  /** This run's own 2D results (.ss2d package); without one the project's package is shown. */
  twod?: { name: string; buf: ArrayBuffer; pkg?: TwoDPackage } | null
}

export type ViewerProject = {
  inpName: string
  inpText: string
  model: ParsedModel
  crs: string | null
  proj4: string | null
  results: ResultSet[] // newest first; results[0] is "current" (see shownResult)
  /** The scenario and storm open now haven't run: no results are shown until they have, or
   *  until a run is picked. Another scenario's water on this one's map would mislead. */
  nothingShown?: boolean
  /** 2D mesh + results package (.ss2d / .ss2d.gz), kept as the file's bytes. */
  twod?: { name: string; buf: ArrayBuffer; pkg?: TwoDPackage } | null
  /** Rain data files (.dat, .txt…) that rain gages or time series read. */
  rainFiles?: { name: string; text: string }[]
  /** Background GIS layers: vector data held here, web layers by address. */
  gisLayers?: GisLayer[]
  /** Every other file of the project folder the in-browser backend wrote (scenarios,
   *  restore points, storms, notes, settings), by path inside the folder. */
  projectFiles?: Record<string, Uint8Array>
  /** The model file open now, inside the folder: the base .inp or a scenario's. */
  activeInp?: string
  /** The scenario open now (Base when not set). */
  scenario?: { id: string; name: string }
  /** The storm runs use now (the model's own rainfall when not set). */
  storm?: { id: string; name: string }
  /** Opened from a private (encrypted) link: its title, subtitle and the folder it came from. */
  locked?: { title: string; subtitle?: string; site: string }
}

/** Extensions taken as rain data files. */
export const RAIN_FILE = /\.(dat|txt|rain|prn|tsf|csv)$/i

let project: ViewerProject | null = null
const listeners = new Set<() => void>()

export const getProject = () => project
export function subscribe(f: () => void) {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}
let version = 0
/** Bumps on every change, so React can tell an in-place update happened. */
export const getVersion = () => version
const notify = () => {
  version++
  listeners.forEach((f) => f())
}

export function outOf(r: ResultSet | undefined): SwmmOut | null {
  if (!r?.outBuf) return null
  if (r.out === undefined) r.out = new SwmmOut(r.outBuf)
  return r.out
}

const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase()
const now = () => new Date().toISOString().slice(0, 19)
let seq = 0
const newId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`

export class ViewerFileError extends Error {}

/**
 * Add dropped files. A new .inp starts a new project (its results go with it);
 * .rpt/.out files become a result set, paired by file name.
 */
export async function addFiles(files: File[]): Promise<{ added: string[]; ignored: string[] }> {
  const added: string[] = []
  const ignored: string[] = []
  const inp = files.find((f) => /\.inp$/i.test(f.name))
  const twodFile = files.find((f) => /\.ss2d(\.gz)?$/i.test(f.name))
  const rain = files.filter((f) => RAIN_FILE.test(f.name))
  const layerFiles = files.filter((f) => /\.lidnodes\.json$/i.test(f.name))
  // A 2D mesh file (OpenSWMM .2dm) that the model names under [2D_MESH_FILE]: kept in the project folder.
  const meshFiles = files.filter((f) => /\.2dm$/i.test(f.name))
  const rest = files.filter((f) => f !== inp && f !== twodFile && !rain.includes(f) && !layerFiles.includes(f) && !meshFiles.includes(f))
  if (inp) {
    const text = await inp.text()
    project = { inpName: inp.name, inpText: text, model: parseInp(text), crs: null, proj4: null, results: [] }
    added.push(inp.name)
  }
  if (!project) {
    if (rest.length || rain.length) throw new ViewerFileError('Add the model’s .inp file first (you can drop it together with its .rpt and .out).')
    return { added, ignored }
  }
  if (twodFile) {
    const buf = await twodFile.arrayBuffer()
    try {
      const { pkg } = await readTwoDPackage(buf)
      project.twod = { name: twodFile.name, buf, pkg }
      added.push(twodFile.name)
    } catch (e) {
      if (e instanceof TwoDPackageError) throw new ViewerFileError(`${twodFile.name}: ${e.message}`)
      throw e
    }
  }
  if (meshFiles.length) {
    const files = { ...(project.projectFiles ?? {}) }
    for (const f of meshFiles) {
      files[f.name] = new Uint8Array(await f.arrayBuffer())
      added.push(f.name)
    }
    project.projectFiles = files
  }
  for (const f of rain) {
    const text = await f.text()
    // An LID report (a unit's own time series) belongs to the current run.
    if (/^\s*SWMM5? LID Report File/i.test(text)) {
      const cur = shownResult(project)
      if (cur) {
        cur.lidReports = [...(cur.lidReports ?? []).filter((r) => r.name !== f.name), { name: f.name, text }]
        added.push(f.name)
      }
      continue
    }
    const kept = (project.rainFiles ?? []).filter((r) => r.name.toLowerCase() !== f.name.toLowerCase())
    project.rainFiles = [...kept, { name: f.name, text }]
    added.push(f.name)
  }
  const groups = new Map<string, { rpt?: File; out?: File }>()
  for (const f of rest) {
    const kind = /\.rpt$/i.test(f.name) ? 'rpt' : /\.out$/i.test(f.name) ? 'out' : null
    if (!kind) {
      ignored.push(f.name)
      continue
    }
    const g = groups.get(stem(f.name)) ?? {}
    g[kind] = f
    groups.set(stem(f.name), g)
  }
  for (const [s, g] of groups) {
    // fill the newest set with the same name that is missing this half, else start a new set
    let set = project.results.find((r) => (r.rptName ? stem(r.rptName) : stem(r.outName ?? '')) === s && (g.rpt ? !r.rptName : !r.outName))
    if (!set || (g.rpt && g.out)) set = { id: newId(), label: '', added: now(), imported: true }
    if (g.out) {
      const buf = await g.out.arrayBuffer()
      try {
        set.out = new SwmmOut(buf)
      } catch (e) {
        if (e instanceof OutError) throw new ViewerFileError(`${g.out.name}: ${e.message}`)
        throw e
      }
      set.outBuf = buf
      set.outName = g.out.name
      added.push(g.out.name)
    }
    if (g.rpt) {
      set.rptText = await g.rpt.text()
      set.rptName = g.rpt.name
      added.push(g.rpt.name)
    }
    // Results added with or after the model are taken to be from this version of it.
    set.inpPrint = fingerprint(project.inpText)
    if (!project.results.includes(set)) project.results.unshift(set)
    project.nothingShown = false
  }
  // Storage-node LID layers go with the results of the same name, else the current ones.
  for (const f of layerFiles) {
    const s = f.name.replace(/\.lidnodes\.json$/i, '')
    const set = project.results.find((r) => stem(r.outName ?? '') === s) ?? project.results[0]
    if (!set) {
      ignored.push(f.name)
      continue
    }
    set.lidLayers = await f.text()
    added.push(f.name)
  }
  await save()
  notify()
  return { added, ignored }
}

export async function setCrs(code: string | null, proj4: string | null) {
  if (!project) return
  project.crs = code
  project.proj4 = proj4
  await save()
  notify()
}

/** Store the .rpt/.out of a run made in this browser as the newest result set. */
export async function addRunResult(
  rptText: string,
  outBuf: ArrayBuffer | null,
  label: string,
  lidReports?: { name: string; text: string }[],
  inpText?: string,
  ran?: { scenario?: { id: string; name: string }; storm?: { id: string; name: string } },
  twod?: { name: string; buf: ArrayBuffer },
) {
  if (!project) return
  const base = project.inpName.replace(/\.[^.]+$/, '')
  const sc = ran?.scenario ?? project.scenario ?? { id: 'base', name: 'Base' }
  const st = ran?.storm ?? project.storm ?? { id: 'model', name: 'Model rainfall' }
  const set: ResultSet = {
    id: newId(), label, added: now(), rptName: `${base}.rpt`, rptText, lidReports, inpPrint: fingerprint(inpText ?? project.inpText),
    scenarioId: sc.id, scenarioName: sc.name, stormId: st.id, stormName: st.name,
  }
  // One run per scenario and storm: running again replaces it.
  project.results = project.results.filter((r) => r.imported || (r.scenarioId ?? 'base') !== sc.id || (r.stormId ?? 'model') !== st.id)
  if (outBuf) {
    set.outBuf = outBuf
    set.outName = `${base}.out`
    set.out = new SwmmOut(outBuf)
  }
  // 2D results from a run on this computer (OpenSWMM 6), packed as .ss2d.gz by the Runner.
  if (twod) {
    try {
      set.twod = { ...twod, pkg: (await readTwoDPackage(twod.buf)).pkg }
    } catch {
      set.twod = null
    }
  }
  project.results.unshift(set)
  project.nothingShown = false
  await save()
  notify()
}

/** Result sets read back from a saved project (.zip): kept in the order given, with their
 *  ids, so the run that was on screen comes back. Their .out is read when first shown. */
export async function addResultSets(sets: ResultSet[]) {
  if (!project || !sets.length) return
  for (const r of sets) {
    if (!r.twod?.buf) continue
    try {
      r.twod = { ...r.twod, pkg: (await readTwoDPackage(r.twod.buf)).pkg }
    } catch {
      r.twod = null
    }
  }
  const ids = new Set(sets.map((r) => r.id))
  project.nothingShown = false
  project.results = [...sets, ...project.results.filter((r) => !ids.has(r.id))]
  await save()
  notify()
}

/** Attach LID report files to a result set (e.g. a bundled example's). */
export async function setLidReports(id: string, reports: { name: string; text: string }[]) {
  const r = project?.results.find((x) => x.id === id)
  if (!r) return
  r.lidReports = reports
  await save()
  notify()
}

/** The results on screen (map, graphs, report), if any. */
export const shownResult = (p: ViewerProject | null = project): ResultSet | undefined => (p?.nothingShown ? undefined : p?.results[0])

/** Show no results: what's open now hasn't run. */
export async function showNoResults() {
  if (!project || project.nothingShown) return
  project.nothingShown = true
  await save()
  notify()
}

/** Make a result set the current one (the one the map, graphs and report show). */
export async function makeCurrent(id: string) {
  if (!project) return
  const i = project.results.findIndex((r) => r.id === id)
  if (i < 0 || (i === 0 && !project.nothingShown)) return
  project.nothingShown = false
  const [r] = project.results.splice(i, 1)
  project.results.unshift(r)
  await save()
  notify()
}

/** Give a run its own 2D results (a .ss2d / .ss2d.gz package on the same mesh). */
export async function setResultTwoD(id: string, file: File) {
  const r = project?.results.find((x) => x.id === id)
  if (!r) return
  const buf = await file.arrayBuffer()
  try {
    r.twod = { name: file.name, buf, pkg: (await readTwoDPackage(buf)).pkg }
  } catch (e) {
    if (e instanceof TwoDPackageError) throw new ViewerFileError(`${file.name}: ${e.message}`)
    throw e
  }
  await save()
  notify()
}

export async function updateResult(id: string, patch: { label?: string; scenarioId?: string; scenarioName?: string; stormId?: string; stormName?: string; inpPrint?: string }) {
  const r = project?.results.find((x) => x.id === id)
  if (r && patch.label !== undefined) r.label = patch.label.slice(0, 120)
  if (r && patch.scenarioId !== undefined) {
    r.scenarioId = patch.scenarioId
    r.scenarioName = patch.scenarioName
    r.imported = false
  }
  if (r && patch.stormId !== undefined) {
    r.stormId = patch.stormId
    r.stormName = patch.stormName
  }
  if (r && patch.inpPrint !== undefined) r.inpPrint = patch.inpPrint
  await save()
  notify()
}

export async function removeResult(id: string) {
  if (!project) return
  project.results = project.results.filter((r) => r.id !== id)
  await save()
  notify()
}

// ------------------------------------------------------------ GIS layers

const nextZ = () => Math.max(-1, ...(project?.gisLayers ?? []).map((l) => l.z_order)) + 1
const gisId = (prefix: string, name: string) =>
  `${prefix}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'layer'}-${Math.random().toString(36).slice(2, 7)}`

export async function addGisVectorLayer(name: string, fc: FeatureCollection, opts: { visible?: boolean; style?: GisLayerStyle; warning?: string; group?: string } = {}) {
  if (!project) throw new ViewerFileError('Open a model first')
  const features = fc.features.filter((f) => f.geometry)
  if (!features.length) throw new ViewerFileError(`${name}: no features with a location`)
  const data: FeatureCollection = { type: 'FeatureCollection', features }
  const layer: GisLayer = {
    id: gisId('vec', name),
    name,
    type: 'vector',
    crs: 'EPSG:4326',
    source_crs: 'EPSG:4326',
    visible: opts.visible ?? true,
    opacity: 0.8,
    z_order: nextZ(),
    bounds: lonLatBounds(data),
    feature_count: features.length,
    geometry_types: geometryTypes(data),
    fields: fieldNames(data),
    style: opts.style ?? null,
    warning: opts.warning ?? null,
    ...(opts.group ? { group: opts.group } : {}),
    data,
  }
  project.gisLayers = [...(project.gisLayers ?? []), layer]
  await save()
  notify()
  return layer
}

export async function addGisWebLayer(name: string, web: GisWebSource, opts: { visible?: boolean; opacity?: number; group?: string } = {}) {
  if (!project) throw new ViewerFileError('Open a model first')
  if (!/^https?:\/\//i.test(web.url.trim())) throw new ViewerFileError('The address must start with http:// or https://')
  const layer: GisLayer = {
    id: gisId('web', name),
    name: name.trim() || 'Web layer',
    type: 'tiles',
    crs: 'EPSG:3857',
    visible: opts.visible ?? true,
    opacity: opts.opacity ?? 0.8,
    z_order: nextZ(),
    web: { ...web, url: web.url.trim() },
    ...(opts.group ? { group: opts.group } : {}),
  }
  project.gisLayers = [...(project.gisLayers ?? []), layer]
  await save()
  notify()
  return layer
}

/** A DEM kept with the project in the desktop app's layout: the GeoTIFF under gis/source/,
 *  its hillshade and lon/lat bounds under gis/preview/. */
export async function addGisDemLayer(
  name: string,
  d: { tif: Uint8Array; png: Uint8Array; bounds: { west: number; south: number; east: number; north: number }; crs: string; cellSize: number; warning?: string | null },
) {
  if (!project) throw new ViewerFileError('Open a model first')
  const id = gisId('dem', name)
  const layer: GisLayer & { source_rel: string } = {
    id,
    name: name.trim() || 'DEM',
    type: 'dem',
    crs: d.crs,
    source_crs: d.crs,
    visible: true,
    opacity: 0.65,
    z_order: nextZ(),
    bounds: d.bounds,
    cell_size: d.cellSize,
    warning: d.warning ?? null,
    preview_rel: `preview/${id}_hillshade.png`,
    bounds_rel: `preview/${id}_bounds.json`,
    source_rel: `source/${id}.tif`,
  }
  project.projectFiles = {
    ...(project.projectFiles ?? {}),
    [`gis/${layer.source_rel}`]: d.tif,
    [`gis/${layer.preview_rel}`]: d.png,
    [`gis/${layer.bounds_rel}`]: new TextEncoder().encode(JSON.stringify(d.bounds, null, 2)),
  }
  project.gisLayers = [...(project.gisLayers ?? []), layer]
  await save()
  notify()
  return layer
}

/** A DEM layer's hillshade picture (PNG bytes), if this browser holds it. */
export function gisPreviewPng(id: string): Uint8Array | null {
  const l = project?.gisLayers?.find((x) => x.id === id)
  return l?.type === 'dem' && l.preview_rel ? (project?.projectFiles?.[`gis/${l.preview_rel}`] ?? null) : null
}

export async function patchGisLayer(id: string, patch: { visible?: boolean; opacity?: number; z_order?: number; name?: string; style?: GisLayerStyle }) {
  const l = project?.gisLayers?.find((x) => x.id === id)
  if (!l) return null
  if (patch.visible !== undefined) l.visible = patch.visible
  if (patch.opacity !== undefined) l.opacity = Math.max(0, Math.min(1, patch.opacity))
  if (patch.z_order !== undefined) l.z_order = patch.z_order
  if (patch.name !== undefined) l.name = patch.name.trim() || l.name
  if (patch.style) {
    const st = { ...(l.style ?? {}) }
    for (const [k, v] of Object.entries(patch.style)) if (v !== undefined && v !== null) (st as Record<string, unknown>)[k] = v
    if (st.label_field === '') delete st.label_field
    if (st.graduated && !st.graduated.attr) delete st.graduated
    l.style = st
  }
  project!.gisLayers = [...project!.gisLayers!]
  await save()
  notify()
  return l
}

/** A hand-written layers.json (from an AI or a script) may name only a layer and its file: the rest is read from the features. */
function vectorDefaults(l: GisLayer, data: FeatureCollection, index: number): GisLayer {
  return {
    ...l,
    name: l.name || l.id,
    visible: l.visible ?? true,
    opacity: l.opacity ?? 0.8,
    z_order: l.z_order ?? index,
    bounds: l.bounds ?? lonLatBounds(data),
    feature_count: l.feature_count ?? data.features.length,
    geometry_types: l.geometry_types ?? geometryTypes(data),
    fields: l.fields ?? fieldNames(data),
    style: l.style ?? { color: defaultLayerColor(index) },
  }
}

/** Terrain layers that came as a GeoTIFF with no hillshade picture. */
export function unshadedDems(manifest: unknown, files: Record<string, Uint8Array>): { id: string; name: string; file: File }[] {
  const list = (manifest as { layers?: unknown[] } | null)?.layers
  return (Array.isArray(list) ? list : []).flatMap((raw) => {
    const l = raw as (GisLayer & { source_rel?: string }) | null
    const tif = l?.type === 'dem' && typeof l.id === 'string' && l.source_rel ? files[l.source_rel] : undefined
    if (!l || !tif || (l.preview_rel && files[l.preview_rel])) return []
    return [{ id: l.id, name: l.name ?? l.id, file: new File([tif as BlobPart], l.source_rel!.split('/').pop()!) }]
  })
}

/** Give a layer just added the id and place it has in the project it came from. */
export async function adoptGisLayer(id: string, as: string, patch: { name: string; z_order: number }) {
  const l = project?.gisLayers?.find((x) => x.id === id)
  if (!l) return
  if (!project!.gisLayers!.some((x) => x.id === as)) l.id = as
  Object.assign(l, patch)
  project!.gisLayers = [...project!.gisLayers!].sort((a, b) => a.z_order - b.z_order)
  await save()
  notify()
}

/** Background layers read from a project .zip (gis/layers.json in the desktop app's layout):
 *  vector layers with their features, web layers by address, DEMs with their hillshade.
 *  Layers whose files are missing are left out; returns their names. */
export async function setGisLayersFromFolder(manifest: unknown, readFile: (rel: string) => Uint8Array | undefined): Promise<string[]> {
  if (!project) return []
  const skipped: string[] = []
  const layers: GisLayer[] = []
  const list = (manifest as { layers?: unknown[] } | null)?.layers
  for (const raw of Array.isArray(list) ? list : []) {
    const l = raw as GisLayer & { preview_rel?: string; source_rel?: string; meta_rel?: string; source_path?: string }
    if (!l || typeof l.id !== 'string') continue
    const { preview_rel, source_rel: _s, meta_rel: _m, source_path: _p, ...keep } = l
    void _s, void _m, void _p
    if (l.type === 'tiles' && l.web?.url) layers.push(keep)
    else if (l.type === 'dem' && preview_rel && l.bounds && readFile(preview_rel)) {
      // A DEM: its hillshade is shown; the GeoTIFF travels with the project when it's there.
      const files: Record<string, Uint8Array> = { [`gis/${preview_rel}`]: readFile(preview_rel)! }
      const src = l.source_rel ? readFile(l.source_rel) : undefined
      if (src) files[`gis/${l.source_rel}`] = src
      const b = l.bounds_rel ? readFile(l.bounds_rel) : undefined
      if (b) files[`gis/${l.bounds_rel}`] = b
      project.projectFiles = { ...(project.projectFiles ?? {}), ...files }
      layers.push({ ...keep, preview_rel, ...(src ? { source_rel: l.source_rel } : { source_rel: undefined }) })
    } else if (l.type === 'vector' && preview_rel) {
      const bytes = readFile(preview_rel)
      try {
        // Older desktop files can hold NaN for empty values, which isn't JSON.
        const text = bytes ? new TextDecoder().decode(bytes).replace(/([:,[]\s*)-?(?:NaN|Infinity)(?=\s*[,}\]])/g, '$1null') : ''
        const data = text ? (JSON.parse(text) as FeatureCollection) : null
        if (data?.features?.length) layers.push({ ...vectorDefaults(keep, data, layers.length), crs: 'EPSG:4326', data })
        else skipped.push(l.name ?? l.id)
      } catch {
        skipped.push(l.name ?? l.id)
      }
    } else skipped.push(l.name ?? l.id)
  }
  project.gisLayers = layers.sort((a, b) => (a.z_order ?? 0) - (b.z_order ?? 0))
  await save()
  notify()
  return skipped
}

export async function removeGisLayer(id: string) {
  if (!project) return
  const gone = project.gisLayers?.find((l) => l.id === id)
  const rels = [gone?.source_rel, gone?.preview_rel, gone?.bounds_rel].filter(Boolean)
  if (rels.length && project.projectFiles) {
    const files = { ...project.projectFiles }
    for (const r of rels) delete files[`gis/${r}`]
    project.projectFiles = files
  }
  project.gisLayers = (project.gisLayers ?? []).filter((l) => l.id !== id)
  await save()
  notify()
}

/** Take the model text (and rain files) back after an edit made by the
 *  in-browser backend; re-parses, saves and tells the app. */
export async function setModelFiles(inpText: string, rainFiles?: { name: string; text: string }[]) {
  if (!project) return
  const same = inpText === project.inpText && (!rainFiles || JSON.stringify(rainFiles) === JSON.stringify(project.rainFiles ?? []))
  if (same) return
  project.inpText = inpText
  project.model = parseInp(inpText)
  if (rainFiles) project.rainFiles = rainFiles
  await save()
  notify()
}

/** Take the project folder back from the in-browser backend after a change: the open
 *  model (base or scenario), which scenario that is, and the files that changed. */
export async function setFromBackend(u: {
  inpText: string
  activeInp: string
  scenario: { id: string; name: string }
  storm?: { id: string; name: string }
  changed: Record<string, Uint8Array>
  removed: string[]
  rainFiles?: { name: string; text: string }[]
}) {
  if (!project) return
  const files = { ...(project.projectFiles ?? {}) }
  // Leaving the base model for a scenario: keep the base as it is now. The editor only
  // reports files that changed, and the base .inp usually hasn't, so without this the
  // project would hold no base model once a scenario is open.
  const onBase = !project.activeInp || project.activeInp === project.inpName
  if (onBase && u.activeInp !== project.inpName) files[project.inpName] = new TextEncoder().encode(project.inpText)
  for (const k of u.removed) delete files[k]
  Object.assign(files, u.changed)
  const sameModel = u.inpText === project.inpText
  project.projectFiles = files
  project.activeInp = u.activeInp
  project.scenario = u.scenario
  if (u.storm) project.storm = u.storm
  if (!sameModel) {
    project.inpText = u.inpText
    project.model = parseInp(u.inpText)
  }
  if (u.rainFiles) project.rainFiles = u.rainFiles
  await save()
  notify()
}

/** Open another model of this project (the base, or a scenario) from the files kept here,
 *  without the editor. The model that was open is put back in the folder first. False when
 *  the project doesn't hold that model's text. */
export async function openModelLocally(activeInp: string, scenario: { id: string; name: string }): Promise<boolean> {
  if (!project) return false
  const was = project.activeInp ?? project.inpName
  if (was !== activeInp) {
    const kept = project.projectFiles?.[activeInp]
    const text = activeInp === project.inpName ? baseInpText(project) : kept ? new TextDecoder().decode(kept) : null
    if (text === null) return false
    project.projectFiles = { ...(project.projectFiles ?? {}), [was]: new TextEncoder().encode(project.inpText) }
    project.model = parseInp(text)
    project.inpText = text
    project.activeInp = activeInp
  }
  project.scenario = scenario
  await save()
  notify()
  return true
}

/** The base model's text, wherever it is kept: the open model when Base is open, else its
 *  copy in the project folder. Projects saved before that copy was kept may have lost it;
 *  then it comes back from a child scenario's record of its parent (as at the last fork or
 *  sync), with that scenario's "../../" file references undone. */
export function baseInpText(p: ViewerProject | null = project): string | null {
  if (!p) return null
  if (!p.activeInp || p.activeInp === p.inpName) return p.inpText
  const kept = p.projectFiles?.[p.inpName]
  if (kept) return new TextDecoder().decode(kept)
  try {
    const idx = p.projectFiles?.['scenarios.json']
    const tree = idx ? (JSON.parse(new TextDecoder().decode(idx)) as { scenarios?: { parent?: string | null; inp?: string }[] }) : null
    for (const s of tree?.scenarios ?? []) {
      if (s.parent !== 'base' || !s.inp) continue
      const dir = s.inp.slice(0, s.inp.lastIndexOf('/') + 1)
      const snap = p.projectFiles?.[`${dir}.parent.inp`]
      if (!snap) continue
      const up = '../'.repeat(dir.split('/').filter(Boolean).length)
      return new TextDecoder().decode(snap).split(up).join('')
    }
  } catch {
    /* a damaged scenario list: nothing to recover from */
  }
  return null
}

/** Write (or, with null, remove) one file of the project folder, such as graphs.json. */
export async function setProjectFile(path: string, data: Uint8Array | null) {
  if (!project) return
  const files = { ...(project.projectFiles ?? {}) }
  if (data) files[path] = data
  else delete files[path]
  project.projectFiles = files
  await save()
  notify()
}

/** The rest of a project folder opened from a .zip (scenarios, storms, versions…). */
/** Mark the open model as one unlocked from a private link (shown on the start page). */
export async function setProjectLocked(locked: ViewerProject['locked']) {
  if (!project) return
  project.locked = locked
  await save()
  notify()
}

/** Which storm is active, set here without the editor: a results-only (locked) project, whose
 *  runs are already made, switches storms just by showing that storm's run. */
export async function setStormLocally(storm: { id: string; name: string }) {
  if (!project) return
  project.storm = storm.id === 'model' ? undefined : storm
  await save()
  notify()
}

export async function setProjectFiles(files: Record<string, Uint8Array>) {
  if (!project) return
  project.projectFiles = files
  project.activeInp = undefined
  project.scenario = undefined
  project.storm = undefined
  await save()
  notify()
}

export async function closeProject() {
  project = null
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  if (saving) await saving
  await idb('delete')
  notify()
}

// ------------------------------------------------------------ IndexedDB
const DB = 'saturday-swmm-viewer'
const KEY = 'project'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('files')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idb(op: 'get' | 'put' | 'delete', value?: unknown): Promise<unknown> {
  if (typeof indexedDB === 'undefined') return null
  try {
    const db = await open()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', op === 'get' ? 'readonly' : 'readwrite')
      const st = tx.objectStore('files')
      const req = op === 'get' ? st.get(KEY) : op === 'put' ? st.put(value, KEY) : st.delete(KEY)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } catch {
    return null // private mode or storage full: keep working in memory
  }
}

let askedToPersist = false

/**
 * Saving writes the whole project (models, results, 2D packages: tens of MB for
 * the big examples) to IndexedDB, copying every buffer. Opening an example or a
 * run of edits used to do that once per change, a dozen or more times in a few
 * seconds; changes are now gathered for a moment and written once.
 */
const SAVE_DELAY_MS = 400
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saving: Promise<void> | null = null
let saveAgain = false

function save(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(flushSave, SAVE_DELAY_MS)
  return Promise.resolve()
}

/** Write now what's waiting (also when the page is hidden or closed). */
export function flushSave(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (saving) {
    saveAgain = true
    return saving
  }
  saving = writeProject().finally(() => {
    saving = null
    if (saveAgain) {
      saveAgain = false
      void flushSave()
    }
  })
  return saving
}

if (typeof window !== 'undefined') {
  const flushIfPending = () => {
    if (saveTimer) void flushSave()
  }
  window.addEventListener('pagehide', flushIfPending)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushIfPending()
  })
}

async function writeProject() {
  if (!project) return
  // Ask once that the browser keep this storage when the disk runs low (it may still say no).
  if (!askedToPersist) {
    askedToPersist = true
    void navigator.storage?.persist?.().catch(() => false)
  }
  const { model: _m, ...rest } = project
  void _m
  const twod = rest.twod ? { name: rest.twod.name, buf: rest.twod.buf } : null
  const results = rest.results.map(({ out: _o, twod: t, ...r }) => (void _o, t ? { ...r, twod: { name: t.name, buf: t.buf } } : r))
  await idb('put', { ...rest, twod, results })
}

/** Restore the last session's files (call once at startup). */
export async function restore(): Promise<boolean> {
  const v = (await idb('get')) as Omit<ViewerProject, 'model'> | null
  if (!v?.inpText) return false
  // Failed browser runs used to be kept as results; they only cluttered the list.
  project = { ...v, results: (v.results ?? []).filter((r) => !/\(failed\)$/.test(r.label ?? '')), model: parseInp(v.inpText) }
  if (v.twod?.buf) {
    try {
      project.twod = { ...v.twod, pkg: (await readTwoDPackage(v.twod.buf)).pkg }
    } catch {
      project.twod = null
    }
  }
  for (const r of project.results) {
    if (!r.twod?.buf) continue
    try {
      r.twod = { ...r.twod, pkg: (await readTwoDPackage(r.twod.buf)).pkg }
    } catch {
      r.twod = null
    }
  }
  notify()
  return true
}

/** For tests: load a project directly from text and buffers. */
export function loadForTest(inpName: string, inpText: string, sets: { rptText?: string; outBuf?: ArrayBuffer; name?: string }[]) {
  project = {
    inpName, inpText, model: parseInp(inpText), crs: 'EPSG:25832', proj4: null,
    results: sets.map((s, i) => ({
      id: `r${i}`, label: s.name ?? '', added: now(), rptText: s.rptText ?? null, rptName: s.rptText ? 'model.rpt' : undefined,
      outBuf: s.outBuf ?? null, outName: s.outBuf ? 'model.out' : undefined,
    })),
  }
}
