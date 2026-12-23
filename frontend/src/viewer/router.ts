/**
 * Answers the app's /api requests inside the browser, from the files in the
 * viewer store. Edits, undo/redo, model tools and restore points go to the
 * desktop app's Python code running in the browser (py/backend.ts); what
 * needs the desktop itself returns 501 with a pointer to the download.
 */

import { browserRunState, runInBrowser } from './engine/run'
import { cancelComputerRun, runCellsOnComputer, runPlace, runWherever, type ComputerCell } from './engine/runComputer'
import { cancelOnNeer, runCellsOnNeer } from './engine/runNeer'
import { neerKey } from '../lib/neer'
import { findRunner } from '../lib/runner'
import { fingerprint } from '../lib/fingerprint'
import { buildProfile, getObject, networkPayload, NotFound, simulationWindow } from './inp'
import { OutError } from './out'
import { parseReport, summarize } from './rpt'
import { addGisVectorLayer, addGisWebLayer, getProject, gisPreviewPng, makeCurrent, openModelLocally, outOf, patchGisLayer, removeGisLayer, removeResult, setCrs, setProjectFile, setStormLocally, shownResult, showNoResults, updateResult, type ResultSet, type ViewerProject } from './store'
import type { FeatureCollection } from 'geojson'
import type { GisWebSource } from '../api/client'
import T from './tables.json'
import { BACKEND_PREFIXES, backendStarted, callBackend, editorReady, editorRevision, editorSettled, noteModelSwitch } from './py/backend'
import { noaaPfdsCsv, openMeteoArchive, openMeteoForecast, WebDataError } from './web'
import { checkModel, getOptions, getSection, listSections } from './tools'
import { readLidLayers } from '../lib/lidLayers'
import { SAVED_SPILLS } from './examples'
import type { DerivedId, TwoDPackage } from './twod'
import { readMeshZ, sectionAlong, TriangleGrid } from './twodSection'

declare const __APP_VERSION__: string
import { findCrsRow, loadCrsCatalog, searchCatalog } from '../lib/crsCatalog'
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
export const DOWNLOAD_URL = 'https://saturday-swmm.com/#desktop'
export const DESKTOP_ONLY = 'This needs Saturday-SWMM Desktop, which runs SWMM on your computer.'

export type Reply = { status: number; json: unknown; binary?: { body: ArrayBuffer; headers: Record<string, string> }; text?: string }
const ok = (json: unknown): Reply => ({ status: 200, json })
const err = (status: number, detail: string): Reply => ({ status, json: { detail } })

/** Point location and the mesh's ground heights, per package (the heights fetched once per mesh). */
const sectionCache = new WeakMap<TwoDPackage, { grid: TriangleGrid; z: Promise<Float32Array | null> }>()

async function fetchMeshZ(pkg: TwoDPackage): Promise<Float32Array | null> {
  const source = (pkg.header.source ?? '').split(/[\\/]/).pop()?.replace(/\.2dm$/i, '')
  if (!source) return null
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}examples/meshz/${encodeURIComponent(source)}.z.gz`)
    if (!r.ok) return null
    let buf = await r.arrayBuffer()
    const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength))
    // Some servers send it already decompressed (Content-Encoding: gzip).
    if (head[0] === 0x1f && head[1] === 0x8b)
      buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    return readMeshZ(buf, pkg)
  } catch {
    return null
  }
}

const DEFAULT_CRS = 'EPSG:25832'

// ------------------------------------------------------------------ CRS
export const crsCatalog = loadCrsCatalog
export const lookupCrs = findCrsRow
const PRESETS = [
  ['EPSG:4326', 'WGS 84 (longitude/latitude)'],
  ['EPSG:3857', 'Web Mercator'],
  ['EPSG:25832', 'ETRS89 / UTM zone 32N'],
  ['EPSG:25833', 'ETRS89 / UTM zone 33N'],
  ['EPSG:27700', 'OSGB 1936 / British National Grid'],
  ['EPSG:2272', 'NAD83 / Pennsylvania South (ftUS)'],
  ['EPSG:2263', 'NAD83 / New York Long Island (ftUS)'],
  ['EPSG:2229', 'NAD83 / California zone 5 (ftUS)'],
]
async function searchCrs(q: string, limit: number) {
  return searchCatalog(await loadCrsCatalog(), q, limit).map((h) => ({ auth_code: h.code, name: h.name, area_of_use: h.area || null, proj4: h.proj4, source: 'local' }))
}

// ------------------------------------------------------------- results
const current = (): ResultSet | undefined => shownResult()
function resultSet(id: string): ResultSet {
  const p = getProject()
  const r = id === 'current' ? shownResult(p) : p?.results.find((x) => x.id === id)
  if (!r) throw new NotFound(`Run not found: ${id}`)
  return r
}
function requireOut(r: ResultSet | undefined) {
  const o = outOf(r)
  if (!o) throw new NotFound('No results file (.out) loaded. Drop one in to see results on the map and in charts.')
  return o
}

/** The open scenario's name: as the editor reported it, else as the project's scenarios.json names it. */
function scenarioName(id: string, known?: string): string {
  if (known && !(known === 'Base' && id === 'base')) return known
  return localScenarios()?.scenarios.find((s) => s.id === id)?.name ?? known ?? 'Base'
}

function projectInfo() {
  const p = getProject()
  if (!p) return null
  const o = p.model.options()
  const r = current()
  return {
    path: 'This browser', inp_name: p.inpName, inp_path: p.activeInp ?? p.inpName,
    scenario_id: p.scenario?.id ?? 'base', scenario_name: scenarioName(p.scenario?.id ?? 'base', p.scenario?.name),
    storm_id: p.storm?.id ?? 'model', storm_name: p.storm?.name ?? 'Model rainfall',
    flow_units: o.FLOW_UNITS ?? null, infiltration: o.INFILTRATION ?? null,
    files: [p.inpName, ...(r?.rptName ? [r.rptName] : []), ...(r?.outName ? [r.outName] : []), ...(p.rainFiles ?? []).map((f) => f.name)],
    out_path: r?.outName ?? null, rpt_path: r?.rptName ?? null, has_out: Boolean(r?.outBuf), has_rpt: Boolean(r?.rptText),
    has_2d_mesh: Boolean(p.twod?.pkg), has_2d_results: Boolean(p.twod?.pkg) && !p.nothingShown, twod_path: p.twod?.name ?? null,
    crs: p.crs ?? DEFAULT_CRS, crs_proj4: p.proj4, crs_confirmed: Boolean(p.crs),
    // The browser runs EPA SWMM 5.2; results loaded from elsewhere name their own engine.
    simulation_engine: r?.rptText ? engineOf(r.rptText.slice(0, 400)) : 'pyswmm', has_flow_accum_results: false,
  }
}

/** A run's headline numbers, as the desktop's run archive keeps them. */
function summaryOf(r: ResultSet): Record<string, unknown> {
  const s = r.rptText ? parseReport(r.rptText) : null
  return s ? Object.fromEntries([...T.summary_keys, 'flood_volume_units'].map((k) => [k, (s as Record<string, unknown>)[k] ?? null])) : {}
}

/** A Runs-page cell's numbers: the headline summary plus how many warnings the report has. */
function cellSummary(r: ResultSet): Record<string, unknown> {
  const s = r.rptText ? parseReport(r.rptText) : null
  return { ...summaryOf(r), warnings: s ? s.warnings.length : null }
}

// ------------------------------------------------- scenarios × storms (Runs page)
const scenOf = (r: ResultSet) => r.scenarioId ?? 'base'
const stormOf = (r: ResultSet) => r.stormId ?? 'model'
type ScenRow = { id: string; name: string; parent: string | null; inp: string; description?: string; [k: string]: unknown }
type StormRow = { id: string; name: string; [k: string]: unknown }

/** The project's scenario tree as its scenarios.json says, before the editor has started
 *  (it starts on the first edit or comparison; listing shouldn't wait for it). */
function localScenarios(): { active: string; scenarios: (ScenRow & Record<string, unknown>)[] } | null {
  const p = getProject()!
  const f = p.projectFiles?.['scenarios.json']
  if (!f) return null
  try {
    const j = JSON.parse(new TextDecoder().decode(f)) as { scenarios?: ScenRow[] }
    const list = (j.scenarios ?? []).filter((s) => s && typeof s.id === 'string')
    if (!list.some((s) => s.id === 'base')) return null
    return {
      active: p.scenario?.id ?? 'base',
      scenarios: list.map((s) => ({
        created: '',
        description: '',
        locked: false,
        changes: 0,
        flags: 0,
        behind: 0,
        ...s,
        parent: s.parent ?? null,
        exists: s.id === 'base' || Boolean(p.projectFiles?.[s.inp]),
        has_results: false,
        children: list.filter((c) => c.parent === s.id).map((c) => c.id),
      })),
    }
  } catch {
    return null
  }
}

const MODEL_STORM: StormRow = { id: 'model', name: 'Model rainfall', kind: 'model', file: null, format: null, interval: null, units: null, start: null, end: null, after_hours: null, total: null, return_period: null, duration_hr: null, note: 'The rain gages as the model sets them' }

/** The project's storm library as storms/storms.json says, before the editor has started:
 *  listing (and, in a locked project, switching) shouldn't wait for Python to load. */
export function localStorms(p: { projectFiles?: Record<string, Uint8Array>; storm?: { id: string }; locked?: unknown } = getProject()!): { active: string; storms: StormRow[] } | null {
  const f = p.projectFiles?.['storms/storms.json']
  if (!f) return null
  try {
    const j = JSON.parse(new TextDecoder().decode(f)) as { storms?: StormRow[] }
    const list = (j.storms ?? []).filter((s) => s && typeof s.id === 'string' && /^[a-z0-9][a-z0-9-]{0,59}$/.test(s.id))
    const keys = ['id', 'name', 'kind', 'file', 'format', 'interval', 'units', 'start', 'end', 'after_hours', 'total', 'return_period', 'duration_hr', 'note']
    const rows = list.map((s) => Object.fromEntries(keys.map((k) => [k, s[k] ?? null])) as StormRow)
    // A locked project is finished runs only: its model's own rainfall was never run, so it isn't offered.
    const storms = p.locked && rows.length ? rows : [MODEL_STORM, ...rows]
    const active = p.storm?.id && storms.some((s) => s.id === p.storm!.id) ? p.storm.id : storms[0]!.id
    return { active, storms }
  } catch {
    return null
  }
}

type ScenarioRows = { active: string; scenarios: ScenRow[] }
type StormRows = { active: string; storms: StormRow[] }
const editorLists = new Map<string, { rev: number; json: ScenarioRows | StormRows }>()

/** The editor's scenario or storm list. Asking it again takes seconds on a big model, so its
 *  answer is kept until something changes there; which one is open is the page's to say. */
async function editorList(path: '/api/scenarios' | '/api/storms'): Promise<{ status: number; json: unknown }> {
  const kept = keptList(path)
  if (kept) return ok(kept)
  const r = await callBackend('GET', path, '', null)
  if (r.status >= 400) return r
  editorLists.set(path, { rev: editorRevision(), json: r.json as ScenarioRows | StormRows })
  return ok(keptList(path) ?? r.json)
}

/** The editor's last answer, if nothing has changed there since. */
function keptList(path: '/api/scenarios' | '/api/storms'): ScenarioRows | StormRows | null {
  const kept = editorLists.get(path)
  if (!kept || kept.rev !== editorRevision()) return null
  const p = getProject()
  const json = structuredClone(kept.json)
  json.active = (path === '/api/scenarios' ? p?.scenario?.id : p?.storm?.id) ?? (path === '/api/scenarios' ? 'base' : 'model')
  return json
}

/**
 * Open another scenario or storm in the page, at once: the project's files are all here, and
 * its results too. The editor (Python, and the whole model copied into it) isn't started or
 * waited for; if it runs, it follows on its next call. False: only the editor can answer.
 */
async function switchInPage(what: 'scenario' | 'storm', id: string): Promise<boolean> {
  await editorSettled()
  const p = getProject()
  if (!p) return false
  if (what === 'storm') {
    const st = localStorms()?.storms.find((x) => x.id === id) ?? (id === 'model' ? MODEL_STORM : null)
    if (!st) return false
    await setStormLocally({ id: st.id, name: String(st.name) })
  } else {
    const sc = localScenarios()?.scenarios.find((x) => x.id === id)
    if (!sc) return false
    const from = p.inpText
    if (!(await openModelLocally(id === 'base' ? p.inpName : sc.inp, { id, name: sc.name }))) return false
    noteModelSwitch(from, p.inpText)
  }
  await showResultsFor(p.scenario?.id ?? 'base', p.storm?.id ?? localStorms()?.active ?? 'model')
  return true
}

/** The project's scenarios and storms: from the editor once a project has any, else Base and the model's own rain. */
async function scenariosAndStorms(): Promise<{ scenarios: ScenRow[]; activeScenario: string; storms: StormRow[]; activeStorm: string }> {
  const p = getProject()!
  const files = Object.keys(p.projectFiles ?? {})
  let scenarios: ScenRow[] = [{ id: 'base', name: 'Base', parent: null, inp: p.inpName }]
  let activeScenario = 'base'
  let storms: StormRow[] = [{ id: 'model', name: 'Model rainfall', kind: 'model' }]
  let activeStorm = 'model'
  // What the project's files say: they are brought up to date after every change in the editor,
  // and reading them never waits for it. The editor is asked only when they can't be read.
  const ask = async (path: '/api/scenarios' | '/api/storms') => {
    try {
      const r = await editorList(path)
      return r.status < 400 ? r.json : null
    } catch {
      return null
    }
  }
  const local = localScenarios()
  const fromEditor = files.includes('scenarios.json') && !local ? ((await ask('/api/scenarios')) as { active: string; scenarios: ScenRow[] } | null) : null
  if (fromEditor) {
    scenarios = fromEditor.scenarios
    activeScenario = fromEditor.active
  } else if (local) {
    scenarios = local.scenarios
    activeScenario = local.active
  }
  const localSt = localStorms()
  if (localSt) {
    storms = localSt.storms
    activeStorm = localSt.active
  } else if (files.some((k) => k.startsWith('storms/'))) {
    const j = (await ask('/api/storms')) as { active: string; storms: StormRow[] } | null
    if (j) {
      storms = j.storms
      activeStorm = j.active
    }
  }
  return { scenarios, activeScenario, storms, activeStorm }
}

/** The model text of a scenario now, to tell whether its results are out of date. */
function scenarioText(sc: ScenRow, activeScenario: string): string | null {
  const p = getProject()!
  if (sc.id === activeScenario) return p.inpText
  const f = p.projectFiles?.[sc.inp]
  return f ? new TextDecoder().decode(f) : null
}

async function runMatrix() {
  const p = getProject()!
  const { scenarios, activeScenario, storms, activeStorm } = await scenariosAndStorms()
  const cells = []
  for (const sc of scenarios) {
    const text = scenarioText(sc, activeScenario)
    const print = text ? fingerprint(text) : null
    for (const st of storms) {
      const r = p.results.find((x) => !x.imported && scenOf(x) === sc.id && stormOf(x) === st.id && x.outBuf)
      cells.push({
        id: r?.id ?? `${sc.id}|${st.id}`, scenario: sc.id, storm: st.id, has_results: Boolean(r),
        stale: Boolean(r && print && r.inpPrint && r.inpPrint !== print), finished: r?.added ?? null, summary: r ? cellSummary(r) : null,
      })
    }
  }
  return { active: { scenario: activeScenario, storm: activeStorm }, scenarios, storms, cells }
}

/** Which scenarios have results: runs are kept here in the browser, not as .out files in the
 *  project folder the editor sees, so its answer is filled in from them. */
function withResults(j: { active: string; scenarios: (ScenRow & { has_results?: boolean; results_stale?: boolean })[] }) {
  const p = getProject()
  if (!p) return j
  for (const s of j.scenarios) {
    const r = p.results.find((x) => !x.imported && scenOf(x) === s.id && x.outBuf)
    s.has_results = Boolean(r)
    const text = r ? scenarioText(s, j.active) : null
    s.results_stale = Boolean(r && text && r.inpPrint && r.inpPrint !== fingerprint(text))
  }
  return j
}

/** After switching scenario or storm, show that pair's newest results. If it hasn't run, show
 *  results loaded from files for it, else none: another run's would say nothing about it. */
async function showResultsFor(scenario: string, storm: string) {
  const mine = getProject()?.results.filter((x) => scenOf(x) === scenario && stormOf(x) === storm) ?? []
  const r = mine.find((x) => !x.imported && x.outBuf) ?? mine.find((x) => x.imported)
  if (r) await makeCurrent(r.id)
  else await showNoResults()
}

/** Ask the editor; when that opened another scenario or storm (one made, copied or deleted), show its results. */
async function callEditor(...ask: Parameters<typeof callBackend>) {
  const open = () => `${getProject()?.scenario?.id ?? 'base'}|${getProject()?.storm?.id ?? 'model'}`
  const was = open()
  const r = await callBackend(...ask)
  if (ask[0] !== 'GET' && open() !== was) await showResultsFor(...(open().split('|') as [string, string]))
  return r
}

/** The 2D package to draw: the results shown, or with none, only a mesh of the open scenario. */
function held2d(p: ViewerProject): { name: string; pkg: TwoDPackage; ran: boolean } | null {
  const own = current()?.twod
  if (own?.pkg) return { name: own.name, pkg: own.pkg, ran: true }
  const mesh = p.nothingShown ? p.results.find((x) => scenOf(x) === (p.scenario?.id ?? 'base') && x.twod?.pkg)?.twod : null
  const t = mesh ?? p.twod
  return t?.pkg ? { name: t.name, pkg: t.pkg, ran: !p.nothingShown } : null
}

type BatchItem = { scenario: string; storm: string; state: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'; progress: number; note: string | null }
const batch: { running: boolean; items: BatchItem[]; cancelled: boolean } = { running: false, items: [], cancelled: false }
/** A power run on this computer: its cells, updated by runCellsOnComputer. */
let computerCells: ComputerCell[] | null = null
/** …or on NEER (computerCells then holds NEER's cells). */
let cellsWhere: 'computer' | 'neer' = 'computer'
/** The batch opens its scenarios in this page one by one (the Runner gets the files instead). */
const cellsAreHere = () => !computerCells || cellsWhere === 'neer'
const batchStatus = () => ({
  running: batch.running,
  where: computerCells ? cellsWhere : 'browser',
  items: computerCells
    ? computerCells.map((c) => ({ scenario: c.scenario.id, storm: c.storm.id, state: c.state, progress: c.progress, note: c.note }))
    : batch.items.map((i) => ({ ...i, progress: i.state === 'running' && browserRunState().status === 'running' ? (browserRunState() as { percent: number }).percent : i.progress })),
})

/** The cells on the Runner on this computer, several at once; the model is sent once. */
async function startComputerBatch(cells: { scenario: string; storm: string }[]) {
  const h = await findRunner()
  if (!h?.paired)
    throw Object.assign(new Error(h ? 'Pair this page with the Runner first: the arrow next to Run → This computer.' : 'The Saturday-SWMM Runner isn’t running on this computer. Start it, or set Run to This browser.'), { status: 409 })
  const start = await scenariosAndStorms()
  const scen = new Map(start.scenarios.map((x) => [x.id, x]))
  const storm = new Map(start.storms.map((x) => [x.id, x]))
  cellsWhere = 'computer'
  computerCells = cells.map((c) => {
    const s = scen.get(c.scenario)
    return {
      scenario: { id: c.scenario, name: s?.name ?? c.scenario, inp: s?.inp },
      storm: { id: c.storm, name: storm.get(c.storm)?.name ?? c.storm },
      state: 'waiting',
      progress: 0,
      note: null,
    }
  })
  batch.items = []
  batch.running = true
  batch.cancelled = false
  void runCellsOnComputer(h.port, computerCells, () => batch.cancelled)
    .catch((e) => computerCells?.forEach((c) => c.state === 'waiting' && ((c.state = 'failed'), (c.note = (e as Error).message))))
    .finally(async () => {
      await showResultsFor(start.activeScenario, start.activeStorm)
      batch.running = false
    })
  return batchStatus()
}

/** The cells on NEER: each is packed here in turn, then all run at once on NEER's machines. */
async function startNeerBatch(cells: { scenario: string; storm: string }[]) {
  if (!neerKey()) throw Object.assign(new Error('Add your NEER API key first: the arrow next to Run → Run in NEER.'), { status: 409 })
  const start = await scenariosAndStorms()
  const scen = new Map(start.scenarios.map((x) => [x.id, x]))
  const storm = new Map(start.storms.map((x) => [x.id, x]))
  cellsWhere = 'neer'
  computerCells = cells.map((c) => ({
    scenario: { id: c.scenario, name: scen.get(c.scenario)?.name ?? c.scenario },
    storm: { id: c.storm, name: storm.get(c.storm)?.name ?? c.storm },
    state: 'waiting',
    progress: 0,
    note: null,
  }))
  batch.items = []
  batch.running = true
  batch.cancelled = false
  const select = async (scenario: string, stormId: string) => {
    const a = await callBackend('PUT', '/api/scenarios/active', '', { id: scenario })
    const b = a.status < 400 ? await callBackend('PUT', '/api/storms/active', '', { id: stormId }) : a
    return b.status < 400
  }
  void runCellsOnNeer(computerCells, select, () => batch.cancelled)
    .catch((e) => computerCells?.forEach((c) => (c.state === 'waiting' || c.state === 'running') && ((c.state = 'failed'), (c.note = (e as Error).message))))
    .finally(async () => {
      await callBackend('PUT', '/api/scenarios/active', '', { id: start.activeScenario })
      await callBackend('PUT', '/api/storms/active', '', { id: start.activeStorm })
      await showResultsFor(start.activeScenario, start.activeStorm)
      batch.running = false
    })
  return batchStatus()
}

/** Run scenario × storm cells one after another in this page, then go back to the one that was open. */
async function startBatch(cells: { scenario: string; storm: string }[]) {
  if (batch.running || browserRunState().status === 'running') throw Object.assign(new Error('A run is already in progress'), { status: 409 })
  if (runPlace() === 'computer') return startComputerBatch(cells)
  if (runPlace() === 'neer') return startNeerBatch(cells)
  computerCells = null
  const start = await scenariosAndStorms()
  batch.items = cells.map((c) => ({ ...c, state: 'waiting', progress: 0, note: null }))
  batch.running = true
  batch.cancelled = false
  void (async () => {
    try {
      for (const it of batch.items) {
        if (batch.cancelled) {
          it.state = 'cancelled'
          continue
        }
        it.state = 'running'
        const a = await callBackend('PUT', '/api/scenarios/active', '', { id: it.scenario })
        const b = a.status < 400 ? await callBackend('PUT', '/api/storms/active', '', { id: it.storm }) : a
        if (b.status >= 400) {
          it.state = 'failed'
          it.note = (b.json as { detail?: string })?.detail ?? 'Couldn’t switch to this scenario and storm'
          continue
        }
        try {
          await runInBrowser()
          const st = browserRunState()
          it.state = st.status === 'completed' ? 'done' : 'failed'
          it.progress = 100
          if (st.status === 'failed') it.note = st.error
        } catch (e) {
          it.state = 'failed'
          it.note = (e as Error).message
        }
      }
    } finally {
      await callBackend('PUT', '/api/scenarios/active', '', { id: start.activeScenario })
      await callBackend('PUT', '/api/storms/active', '', { id: start.activeStorm })
      await showResultsFor(start.activeScenario, start.activeStorm)
      batch.running = false
    }
  })()
  return batchStatus()
}

function archived() {
  const p = getProject()
  return (p?.results ?? []).map((r) => {
    const s = r.rptText ? parseReport(r.rptText) : null
    return {
      id: r.id,
      // Runs are named for their scenario and storm; imported files keep their own name.
      label: r.imported ? r.label || `Imported · ${r.outName ?? r.rptName ?? 'results'}` : `${r.scenarioName ?? 'Base'} · ${r.stormName ?? 'Model rainfall'}`,
      pinned: true, engine: engineOf(s?.engine), scenario_id: r.scenarioId ?? 'base',
      scenario_name: r.scenarioName ?? r.rptName ?? r.outName ?? 'Results', inp_name: p!.inpName, started: r.added, finished: r.added,
      size_bytes: (r.outBuf?.byteLength ?? 0) + (r.rptText?.length ?? 0),
      summary: s
        ? Object.fromEntries([...T.summary_keys, 'flood_volume_units'].map((k) => [k, (s as Record<string, unknown>)[k] ?? null]))
        : {},
    }
  })
}
const engineOf = (line?: string | null) => (line && /OPENSWMM/i.test(line) ? 'openswmm' : 'pyswmm')

function compare(a: string, b: string, limit = 300) {
  const rep = (id: string) => {
    const r = resultSet(id)
    if (!r.rptText) throw new NotFound(`No report for run ${id}`)
    return parseReport(r.rptText)
  }
  const ra = rep(a)
  const rb = rep(b)
  const summary = T.summary_keys.map((k) => {
    const va = (ra as Record<string, unknown>)[k] as number | null
    const vb = (rb as Record<string, unknown>)[k] as number | null
    return { key: k, a: va, b: vb, delta: typeof va === 'number' && typeof vb === 'number' ? vb - va : null }
  })
  const byA = new Map(ra.tables.map((t) => [t.title, t]))
  const byB = new Map(rb.tables.map((t) => [t.title, t]))
  const tables = []
  for (const [title, [kind, cols]] of Object.entries(T.compare_tables as unknown as Record<string, [string, [string, string][]]>)) {
    const ta = byA.get(title)
    const tb = byB.get(title)
    if (!ta && !tb) continue
    const ref = (ta ?? tb)!
    const idx = new Map(ref.columns.map((c, i) => [c, i]))
    const rowsA = new Map((ta?.rows ?? []).map((r) => [String(r[0]), r]))
    const rowsB = new Map((tb?.rows ?? []).map((r) => [String(r[0]), r]))
    const flood = title === 'Node Flooding Summary'
    const rows = [...new Set([...rowsA.keys(), ...rowsB.keys()])].sort().map((oid) => {
      // The first column is the headline (flood volume, max depth, max flow): rank by it,
      // then by the next. Columns have different units, so they can't be mixed into one number.
      const score: number[] = []
      const values = cols.map(([c]) => {
        const i = idx.get(c)
        const va = i === undefined ? null : rowsA.get(oid)?.[i]
        const vb = i === undefined ? null : rowsB.get(oid)?.[i]
        const fa = typeof va === 'number' ? va : !rowsA.has(oid) && flood ? 0 : null
        const fb = typeof vb === 'number' ? vb : !rowsB.has(oid) && flood ? 0 : null
        const d = fa !== null && fb !== null ? fb - fa : null
        score.push(d !== null ? Math.abs(d) : 0)
        return { a: fa, b: fb, delta: d }
      })
      return { id: oid, values, score }
    })
    rows.sort((x, y) => {
      for (let k = 0; k < x.score.length; k++) if (y.score[k] !== x.score[k]) return y.score[k] - x.score[k]
      return 0
    })
    tables.push({
      title, object: kind, columns: cols.map(([, l]) => l),
      units: cols.map(([c]) => (idx.has(c) ? ref.units[idx.get(c)!] ?? '' : '')),
      rows: rows.slice(0, limit).map(({ id, values }) => ({ id, values })), total: rows.length,
    })
  }
  return { a, b, summary, flood_volume_units: rb.flood_volume_units || ra.flood_volume_units, tables }
}

// --------------------------------------------------------------- saved graphs
/** Saved graphs live in the project folder, as in the desktop app, so the .zip carries them. */
const GRAPHS_FILE = 'graphs.json'
function readGraphs(): unknown[] {
  const f = getProject()?.projectFiles?.[GRAPHS_FILE]
  if (!f) return []
  try {
    const j = JSON.parse(new TextDecoder().decode(f)) as { graphs?: unknown }
    return Array.isArray(j.graphs) ? j.graphs.filter((g) => g && typeof g === 'object') : []
  } catch {
    return []
  }
}

/** Saved profiles, like saved graphs: a file in the project folder (profiles.json). */
const PROFILES_FILE = 'profiles.json'
function readProfiles(): unknown[] {
  const f = getProject()?.projectFiles?.[PROFILES_FILE]
  if (!f) return []
  try {
    const j = JSON.parse(new TextDecoder().decode(f)) as { profiles?: unknown }
    return Array.isArray(j.profiles) ? j.profiles.filter((x) => x && typeof x === 'object') : []
  } catch {
    return []
  }
}

/** The worst case over several runs: for every element and column, the largest value any run
 *  gave and which run gave it. Mirrors run_archive_service.envelope_of. */
export function envelope(ids: string[], limit = 2000) {
  const reports: [string, ReturnType<typeof parseReport>][] = []
  const missing: string[] = []
  for (const id of [...new Set(ids.filter(Boolean))]) {
    const r = getProject()?.results.find((x) => x.id === id)
    if (r?.rptText) reports.push([id, parseReport(r.rptText)])
    else missing.push(id)
  }
  const summary = T.summary_keys.slice(0, 4).map((k) => {
    let value: number | null = null
    let run: string | null = null
    for (const [id, rep] of reports) {
      const v = (rep as Record<string, unknown>)[k]
      if (typeof v === 'number' && (value === null || v > value)) [value, run] = [v, id]
    }
    return { key: k, value, run }
  })
  type Cell = { value: number | null; run: string | null }
  const tables = []
  for (const [title, [kind, cols, zero]] of Object.entries(T.envelope_tables as unknown as Record<string, [string, [string, string][], boolean]>)) {
    const found = reports.flatMap(([id, rep]) => rep.tables.filter((t) => t.title === title).map((t) => [id, t] as const))
    if (!found.length) continue
    const ref = found[0][1]
    const idx = new Map(ref.columns.map((c, i) => [c, i]))
    const best = new Map<string, Cell[]>()
    for (const [id, t] of found) {
      const tidx = new Map(t.columns.map((c, i) => [c, i]))
      for (const r of t.rows) {
        const oid = String(r[0])
        let cur = best.get(oid)
        if (!cur) best.set(oid, (cur = cols.map(() => ({ value: null, run: null }))))
        cols.forEach(([c], j) => {
          const i = tidx.get(c)
          const v = i === undefined ? undefined : r[i]
          if (typeof v === 'number' && (cur![j].value === null || v > cur![j].value!)) cur![j] = { value: v, run: id }
        })
      }
    }
    // A run that doesn't list an element had none of it (no flooding, no surcharge).
    if (zero) for (const cur of best.values()) cur.forEach((c, j) => { if (c.value === null) cur[j] = { value: 0, run: null } })
    const rows = [...best].map(([id, values]) => ({ id, values }))
    rows.sort((a, b) => {
      for (let k = 0; k < cols.length; k++) {
        const x = a.values[k].value ?? -Infinity
        const y = b.values[k].value ?? -Infinity
        if (x !== y) return y - x
      }
      return 0
    })
    tables.push({
      title, object: kind, columns: cols.map(([, l]) => l),
      units: cols.map(([c]) => (idx.has(c) ? ref.units[idx.get(c)!] ?? '' : '')),
      rows: rows.slice(0, limit), total: rows.length,
    })
  }
  const units = reports.map(([, r]) => r.flood_volume_units).find(Boolean) ?? null
  return { runs: reports.map(([id]) => id), missing, summary, flood_volume_units: units, tables }
}

/** Elements the runs' status reports name as trouble. Mirrors run_archive_service.health_of. */
export function health(ids: string[]) {
  const titles = T.health_titles as Record<string, string>
  type Issue = { value: number; run: string; count: number }
  type El = { object_type: 'node' | 'link'; id: string; runs: string[]; issues: Record<string, Issue> }
  const found = new Map<string, El>()
  const runs: string[] = []
  const missing: string[] = []
  for (const rid of [...new Set(ids.filter(Boolean))]) {
    const r = getProject()?.results.find((x) => x.id === rid)
    if (!r?.rptText) {
      missing.push(rid)
      continue
    }
    runs.push(rid)
    for (const d of parseReport(r.rptText).diagnostics ?? []) {
      const issue = titles[d.title]
      if (!issue) continue
      for (const ln of d.lines) {
        const m = /^(Node|Link)\s+(\S+)\s+\((-?[\d.]+)%?\)/.exec(ln.trim())
        if (!m) continue
        const kind = m[1] === 'Node' ? 'node' : 'link'
        const val = Number(m[3])
        const key = `${kind}:${m[2]}`
        let e = found.get(key)
        if (!e) found.set(key, (e = { object_type: kind, id: m[2], runs: [], issues: {} }))
        if (!e.runs.includes(rid)) e.runs.push(rid)
        const cur = e.issues[issue]
        if (!cur) e.issues[issue] = { value: val, run: rid, count: 1 }
        else {
          cur.count++
          if (Math.abs(val) > Math.abs(cur.value)) [cur.value, cur.run] = [val, rid]
        }
      }
    }
  }
  const worst = (e: El) => Math.max(...Object.values(e.issues).map((i) => Math.abs(i.value)))
  const elements = [...found.values()].sort((a, b) => b.runs.length - a.runs.length || Object.keys(b.issues).length - Object.keys(a.issues).length || worst(b) - worst(a))
  return { runs, missing, elements }
}

// --------------------------------------------------------------- router
/** Requests the desktop app's Python code answers here, in the browser
 *  (py/backend.ts): editing, undo/redo, model tools, restore points. */
/**
 * GET /api/projects/files/<name> answered in the page, as the editor would, for a file in the
 * project's saved files or one that isn't there at all. The model and rain files (which the
 * editor writes in from elsewhere) are left to it, so null means "ask the editor".
 */
export function readProjectFileLocally(
  p: { inpName: string; activeInp?: string; projectFiles?: Record<string, Uint8Array>; rainFiles?: { name: string }[] },
  path: string,
  q: URLSearchParams,
): Reply | null {
  const pre = '/api/projects/files/'
  if (!path.startsWith(pre)) return null
  const name = path.slice(pre.length)
  if (!name || name.includes('/') || name.includes('\\')) return null
  const lower = name.toLowerCase()
  if ([p.inpName, p.activeInp ?? '', ...(p.rainFiles ?? []).map((r) => r.name)].some((n) => n.toLowerCase() === lower)) return null
  const data = p.projectFiles?.[name]
  if (!data) return q.get('optional') === 'true' ? ok({ filename: name, content: '', exists: false }) : null
  const text = new TextDecoder('utf-8').decode(data)
  const MAX = 200_000
  return ok({ filename: name, content: text.length > MAX ? text.slice(0, MAX) : text, truncated: text.length > MAX, size_bytes: data.length })
}

function servedByBackend(path: string) {
  if (path.startsWith('/api/projects')) return path.startsWith('/api/projects/files')
  return BACKEND_PREFIXES.some((pre) => path === pre || path.startsWith(pre + '/'))
}

export async function handle(method: string, url: URL, body: unknown): Promise<Reply> {
  const path = decodeURIComponent(url.pathname.replace(/\/+$/, ''))
  const q = url.searchParams
  const p = getProject()
  const seg = path.split('/').slice(2) // after /api
  try {
    if (method === 'GET') {
      switch (path) {
        case '/api/health':
          return ok({
            status: 'ok', app_version: VERSION, distribution: 'viewer', python_version: '',
            openswmm: { installed: false, version: null, import_ok: false, error: null },
            gis: { rasterio: false, pyogrio: false, shapely: false, pyproj: false, pillow: false, geopandas: false },
          })
        case '/api/app':
          return ok({ name: 'Saturday-SWMM', version: VERSION, distribution: 'viewer', releases_url: 'https://github.com/scott-jeffers/saturday-swmm/releases', can_quit: false, engines: [] })
        case '/api/app/examples':
          return ok([])
        case '/api/crs/presets':
          return ok({ presets: PRESETS.map(([auth_code, label]) => ({ auth_code, label, name: label })) })
        case '/api/crs/search':
          return ok({ query: q.get('q') ?? '', online: false, hits: await searchCrs(q.get('q') ?? '', Number(q.get('limit') ?? 20)), warning: null })
        // Rainfall from the web, fetched by the browser (viewer/web.ts).
        case '/api/noaa/pfds':
          return { status: 200, json: null, text: await noaaPfdsCsv(Number(q.get('lat')), Number(q.get('lon')), q.get('series') === 'ams' ? 'ams' : 'pds') }
        case '/api/openmeteo/archive':
          return ok(await openMeteoArchive(q))
        case '/api/openmeteo/forecast':
          return ok(await openMeteoForecast(q))
      }
      if (!p) return err(404, 'No project is open')
      const model = p.model
      switch (path) {
        case '/api/projects/current':
          return ok(projectInfo())
        case '/api/projects/graphs':
          return ok({ graphs: readGraphs() })
        case '/api/projects/profiles':
          return ok({ profiles: readProfiles() })
        case '/api/projects/files':
          return ok({ files: projectInfo()!.files.map((name) => ({ name, size: 0 })) })
        case '/api/model/network':
          return ok(networkPayload(model, q.get('crs') || p.crs || DEFAULT_CRS))
        case '/api/model/sections':
          return ok(listSections(p.inpText))
        case '/api/model/options':
          return ok(getOptions(p.inpText))
        case '/api/model/check':
          return ok(checkModel(model))
        case '/api/model/simulation-window':
          return ok(simulationWindow(model))
        case '/api/model/profile': {
          const period = q.get('period')
          const o = outOf(current())
          const via = (q.get('via') ?? '').split(',').filter((v) => v.trim())
          return ok(buildProfile(model, q.get('start') ?? '', q.get('end') ?? '', o ? o.profileResults(period !== null ? Number(period) : null) : undefined, via))
        }
        case '/api/inp':
          return ok({ text: p.inpText })
        case '/api/rpt': {
          // After a failed run, its report (with SWMM's errors) is the one to read.
          const br = browserRunState()
          if (br.status === 'failed' && br.rptText) return ok({ text: br.rptText, path: `${p.inpName.replace(/\.[^.]+$/, '')} (failed run).rpt` })
          const r = current()
          if (!r?.rptText) return err(404, 'No report (.rpt) loaded. Drop one in alongside the model.')
          return ok({ text: r.rptText, path: r.rptName })
        }
        case '/api/rpt/summary':
          return ok(summarize(current()?.rptText ?? null))
        case '/api/runs/current': {
          const br = browserRunState()
          if (br.status === 'running')
            return ok({ status: 'running', engine: br.where === 'computer' ? 'openswmm' : 'pyswmm', progress: br.percent, message: br.message ?? 'EPA SWMM 5.2 running in this browser' })
          if (br.status === 'cancelled' && !current()?.outBuf) return ok({ status: 'cancelled', engine: null, progress: 0, message: 'Run stopped' })
          // A failed run shows until results newer than it are on screen (e.g. "the Runner isn't running").
          if (br.status === 'failed' && (!current()?.outBuf || (br.at ?? 0) > Date.parse(`${current()!.added}Z`)))
            return ok({ status: 'failed', engine: 'pyswmm', progress: 0, message: 'Run failed', error: br.error })
          return ok(
            current()?.outBuf
              ? { status: 'completed', engine: engineOf(current()?.rptText?.slice(0, 400)), progress: 100, message: 'Results loaded', out_path: current()?.outName }
              : { status: 'idle', engine: null, progress: 0, message: '' },
          )
        }
        case '/api/runs/archive':
          return ok({ runs: archived(), keep_unpinned: 0 })
        case '/api/runs/targets': {
          // Runs are named for their scenario and storm; files loaded from elsewhere say so.
          const { scenarios, storms } = await scenariosAndStorms()
          const scName = (id: string, fallback?: string) => scenarios.find((x) => x.id === id)?.name ?? fallback ?? id
          const stName = (id: string, fallback?: string) => storms.find((x) => x.id === id)?.name ?? fallback ?? id
          const name = (r: ResultSet) =>
            r.imported
              ? r.label || `Imported · ${r.outName ?? r.rptName ?? 'results'}`
              : `${scName(scenOf(r), r.scenarioName)} · ${stName(stormOf(r), r.stormName)}`
          const [cur, ...rest] = p.results
          return ok({
            current: { id: cur?.id ?? 'current', label: cur ? name(cur) : 'Results', scenario_id: cur && !cur.imported ? scenOf(cur) : null, storm_id: cur && !cur.imported ? stormOf(cur) : null, imported: Boolean(cur?.imported) },
            targets: rest.map((r) => ({
              id: r.id,
              kind: 'run',
              label: name(r),
              scenario_id: r.imported ? null : scenOf(r),
              storm_id: r.imported ? null : stormOf(r),
              imported: Boolean(r.imported),
              finished: r.added,
              has_results: Boolean(r.outBuf),
            })),
          })
        }
        case '/api/runs/compare':
          return ok(compare(q.get('a') ?? '', q.get('b') ?? ''))
        case '/api/runs/health':
          return ok(health((q.get('ids') ?? '').split(',').map((x) => x.trim())))
        case '/api/runs/envelope':
          return ok(envelope((q.get('ids') ?? '').split(',').map((x) => x.trim())))
        case '/api/scenarios': {
          // A model with no scenarios yet doesn't need the editor started to say so.
          if (!backendStarted() && !p.projectFiles?.['scenarios.json'])
            return ok(withResults({ active: 'base', scenarios: [{ id: 'base', name: 'Base', parent: null, inp: p.inpName, created: '', description: '', locked: false, exists: true, has_results: false, children: [], changes: 0, flags: 0, behind: 0, results_stale: false }] }))
          const local = method === 'GET' && !editorReady() ? localScenarios() : null
          if (local) return ok(withResults(local))
          const r = method === 'GET' ? await editorList(path) : await callEditor(method, path, url.search.replace(/^\?/, ''), body)
          if (r.status < 400) r.json = withResults(r.json as Parameters<typeof withResults>[0])
          return r
        }
        // Lists the editor answers once it has started; before that, what an untouched project holds.
        case '/api/storms': {
          const local = method === 'GET' ? localStorms() : null
          if (local) return ok(local)
          if (!backendStarted() && !Object.keys(p.projectFiles ?? {}).some((k) => k.startsWith('storms/')))
            return ok({ active: 'model', storms: [MODEL_STORM] })
          return method === 'GET' ? await editorList(path) : await callEditor(method, path, url.search.replace(/^\?/, ''), body)
        }
        case '/api/snapshots':
          if (!backendStarted() && !Object.keys(p.projectFiles ?? {}).some((k) => k.startsWith('snapshots/'))) return ok({ snapshots: [] })
          return await callBackend(method, path, url.search.replace(/^\?/, ''), body)
        case '/api/snapshots/git':
          // Git runs on the desktop; the panel is shown greyed out (as a project not yet tracked).
          return ok({ available: true, repo: false, branch: null, commits: [] })
        case '/api/2d/info': {
          const held = held2d(p)
          if (held) return ok(held.ran ? held.pkg.info(held.name) : { ...held.pkg.info(held.name), output_file: null, has_results: false })
          // The model's own mesh (made here or on the desktop), before any 2D results.
          return ok((await import('./meshOnline')).modelInfo())
        }
        case '/api/gis/layers':
          return ok({ layers: p.gisLayers ?? [], project_crs: p.crs ?? DEFAULT_CRS })
        case '/api/gis/flow/info':
          return ok({ has_results: false })
        case '/api/out/metadata':
          return ok(requireOut(current()).metadata(current()!.outName ?? ''))
        case '/api/out/nodes':
          return ok({ ids: requireOut(current()).nodeIds })
        case '/api/out/links':
          return ok({ ids: requireOut(current()).linkIds })
        case '/api/out/subcatchments':
          return ok({ ids: requireOut(current()).subIds })
        case '/api/out/variables':
          return ok(requireOut(current()).variables((q.get('kind') ?? 'node') as 'node'))
        case '/api/out/periods':
          return ok(requireOut(current()).periodsResponse())
        case '/api/out/system/variables':
          return ok(requireOut(current()).systemVariables())
        case '/api/out/system/series':
          return ok(requireOut(current()).systemResponse(q.get('variable')))
        case '/api/out/snapshot':
          return ok(requireOut(current()).snapshot(Number(q.get('period') ?? 0)))
        case '/api/out/envelope':
          return ok(requireOut(current()).envelope())
        case '/api/out/averages':
          return ok(requireOut(current()).averages())
      }
      // 2D mesh and results (from a .ss2d package)
      if (seg[0] === '2d') {
        // The current run's own 2D results, else the project's.
        const held = held2d(p)
        const t = held?.pkg
        if (path === '/api/2d/spill/saved' || path === '/api/2d/spill/frames') {
          // A spill tracked on the desktop and shipped with the example, for this run.
          const prefix = SAVED_SPILLS[current()?.rptName ?? '']
          if (!prefix) return err(404, 'No tracked spill for this run.')
          const at = `${import.meta.env.BASE_URL}examples/${prefix}`
          if (path === '/api/2d/spill/saved') {
            const r = await fetch(`${at}.spill.json`)
            return r.ok ? ok(await r.json()) : err(404, 'No tracked spill for this run.')
          }
          const r = await fetch(`${at}.spill.bin.gz`)
          if (!r.ok) return err(404, 'No tracked spill for this run.')
          let buf = await r.arrayBuffer()
          const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength))
          // Some servers send it already decompressed (Content-Encoding: gzip).
          if (head[0] === 0x1f && head[1] === 0x8b)
            buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
          return { status: 200, json: null, binary: { body: buf, headers: {} } }
        }
        if (!t) {
          const own = await (await import('./meshOnline')).handleModelMesh(method, path, body)
          return own ?? err(404, 'No 2D mesh or results in this browser.')
        }
        if (path === '/api/2d/mesh') return ok(t.mesh())
        if (path === '/api/2d/boundaries') return ok({ crs: t.header.crs, geojson: { type: 'FeatureCollection', features: [] }, count: 0, bc_types: [] })
        if (!held!.ran) return err(404, 'This scenario has no 2D results yet. Run it to see them.')
        if (path === '/api/2d/periods') return ok(t.periods())
        const us = ['CFS', 'GPM', 'MGD'].includes(String(p.model.options().FLOW_UNITS ?? 'CFS').toUpperCase())
        if (path === '/api/2d/metadata') return ok(t.metadata(held!.name, us))
        if (path === '/api/2d/snapshot' || path === '/api/2d/envelope') {
          const per = Number(q.get('period') ?? 0)
          const env = path === '/api/2d/envelope'
          const der = t.derived((q.get('variable') ?? 'depth').toLowerCase(), us)
          const extra = der ?? t.extra((q.get('variable') ?? 'depth').toLowerCase())
          const v = der ? t.derivedValues(der.id as DerivedId, env ? null : per, us) : extra ? t.extraValues(extra.id, env ? null : per) : env ? t.envelope : t.period(per)
          let mn = Infinity, mx = -Infinity
          for (const x of v) {
            if (x < mn) mn = x
            if (x > mx) mx = x
          }
          return ok({ period: per, time: t.header.times[per] ?? null, triangle_count: v.length, values: Array.from(v), value_min: mn, value_max: mx, variable: extra?.id ?? 'depth', unit: extra?.unit ?? t.header.unit })
        }
        if (path === '/api/2d/snapshot/binary' || path === '/api/2d/envelope/binary') {
          const env = path === '/api/2d/envelope/binary'
          const per = Number(q.get('period') ?? 0)
          const variable = (q.get('variable') ?? 'depth').toLowerCase()
          if ((variable === 'vx' || variable === 'vy') && !t.hasVelocity) return err(404, 'No 2D velocities in this package')
          const der = t.derived(variable, us)
          const extra = der ?? t.extra(variable)
          if (!extra && !['depth', 'vx', 'vy'].includes(variable)) return err(404, `No 2D ${variable} in this package`)
          const v = der ? t.derivedValues(variable as DerivedId, env ? null : per, us) : extra ? t.extraValues(variable, env ? null : per) : env ? new Float32Array(t.envelope) : variable === 'vx' || variable === 'vy' ? t.velocity(per, variable) : t.period(per)
          let mn = Infinity, mx = -Infinity
          for (const x of v) {
            if (x < mn) mn = x
            if (x > mx) mx = x
          }
          return {
            status: 200,
            json: null,
            binary: {
              body: v.buffer as ArrayBuffer,
              headers: {
                'X-Triangle-Count': String(v.length),
                'X-Period': String(env ? -1 : per),
                'X-Value-Min': String(mn),
                'X-Value-Max': String(mx),
                'X-Variable': variable,
                'X-Unit': extra ? extra.unit : variable === 'depth' ? t.header.unit : 'm/s',
                'X-Time': env ? '' : (t.header.times[per] ?? ''),
              },
            },
          }
        }
        if (seg[1] === 'faces' && seg.length >= 3) {
          const i = Number(seg[2])
          if (!Number.isInteger(i) || i < 0 || i >= t.header.triangle_count) return err(404, 'No such 2D cell')
          if (seg[3] === 'series') return ok(t.faceSeriesResponse(i, (q.get('variable') ?? 'depth').toLowerCase(), us))
          return ok(t.faceInfo(i))
        }
      }
      // /api/model/objects/{type}/{id}
      if (seg[0] === 'model' && seg[1] === 'objects' && seg.length === 4) return ok(getObject(model, seg[2], seg[3]))
      if (seg[0] === 'model' && seg[1] === 'sections' && seg.length === 3) return ok(getSection(p.inpText, seg[2]))
      // /api/out/{nodes|links|subcatchments}/{id}/series
      if (seg[0] === 'out' && seg.length === 4 && seg[3] === 'series') {
        const kind = ({ nodes: 'node', links: 'link', subcatchments: 'subcatchment' } as const)[seg[1] as 'nodes']
        if (kind) return ok(requireOut(current()).seriesResponse(kind, seg[2], q.get('variable')))
      }
      // /api/runs/archive/{id}/envelope|snapshot|periods: another result set, for comparing
      if (seg[0] === 'runs' && seg[1] === 'archive' && seg.length === 4) {
        const o = requireOut(resultSet(seg[2]))
        if (seg[3] === 'envelope') return ok(o.envelope())
        if (seg[3] === 'snapshot') return ok(o.snapshot(Number(q.get('period') ?? 0)))
        if (seg[3] === 'periods') return ok(o.periodsResponse())
        if (seg[3] === 'system') return ok(o.systemResponse(q.get('variable')))
      }
      // /api/runs/archive/{id}/lid-reports: the run's LID unit reports
      if (seg[0] === 'runs' && seg[1] === 'archive' && seg.length === 4 && seg[3] === 'lid-reports') {
        const r = resultSet(seg[2])
        return ok({ reports: (r.lidReports ?? []).map((x) => ({ file: x.name, text: x.text, subcatchment: null, lid: null, note: null })) })
      }
      // /api/runs/archive/{id}/lid-node-layers: storage-node LIDs cell by cell
      if (seg[0] === 'runs' && seg[1] === 'archive' && seg.length === 4 && seg[3] === 'lid-node-layers') {
        return ok(readLidLayers(resultSet(seg[2]).lidLayers, q.get('node')))
      }
      // /api/runs/archive/{id}/series/{kind}/{oid}
      if (seg[0] === 'runs' && seg[1] === 'archive' && seg[3] === 'series' && seg.length === 6)
        return ok(requireOut(resultSet(seg[2])).seriesResponse(seg[4] as 'node', seg[5], q.get('variable')))
    }
    if (method === 'POST' && path === '/api/projects/open') {
      if (!p) return err(404, 'Your files from last time are no longer in this browser. Open them again.')
      return ok(projectInfo())
    }
    if (p && method === 'PUT' && path === '/api/projects/graphs') {
      const graphs = (body as { graphs?: unknown })?.graphs
      if (!Array.isArray(graphs)) return err(400, 'graphs must be a list')
      const keep = graphs.filter((g) => g && typeof g === 'object')
      if (keep.length || p.projectFiles?.[GRAPHS_FILE]) await setProjectFile(GRAPHS_FILE, new TextEncoder().encode(JSON.stringify({ version: 1, graphs: keep }, null, 1) + '\n'))
      return ok({ graphs: keep })
    }
    if (p && method === 'PUT' && path === '/api/projects/profiles') {
      const profiles = (body as { profiles?: unknown })?.profiles
      if (!Array.isArray(profiles)) return err(400, 'profiles must be a list')
      const keep = profiles.filter((x) => x && typeof x === 'object')
      if (keep.length || p.projectFiles?.[PROFILES_FILE]) await setProjectFile(PROFILES_FILE, new TextEncoder().encode(JSON.stringify({ version: 1, profiles: keep }, null, 1) + '\n'))
      return ok({ profiles: keep })
    }
    if (method === 'PUT' && path === '/api/projects/crs') {
      const code = String((body as { crs?: string })?.crs ?? '').trim()
      const row = await lookupCrs(code)
      if (!row) return err(400, `Unknown coordinate system: ${code}`)
      await setCrs(`EPSG:${row[0]}`, row[3])
      return ok(projectInfo())
    }
    if (seg[0] === 'gis' && seg[1] === 'layers') {
      if (method === 'POST' && seg[2] === 'web') {
        const b = body as { name: string; web: GisWebSource }
        return ok(await addGisWebLayer(b.name, b.web))
      }
      if (method === 'POST' && seg[2] === 'geojson') {
        const b = body as { name: string; geojson: FeatureCollection }
        return ok(await addGisVectorLayer(b.name, b.geojson))
      }
      if (method === 'PATCH' && seg.length === 3) {
        const l = await patchGisLayer(seg[2]!, body as Parameters<typeof patchGisLayer>[1])
        return l ? ok(l) : err(404, 'Layer not found')
      }
      if (method === 'DELETE' && seg.length === 3) {
        await removeGisLayer(seg[2]!)
        return ok({ layers: getProject()?.gisLayers ?? [], project_crs: getProject()?.crs ?? DEFAULT_CRS })
      }
    }
    if (method === 'PATCH' && seg[0] === 'runs' && seg[1] === 'archive' && seg.length === 3) {
      await updateResult(seg[2], body as { label?: string })
      return ok({ runs: archived(), keep_unpinned: 0 })
    }
    if (method === 'DELETE' && seg[0] === 'runs' && seg[1] === 'archive' && seg.length === 3) {
      await removeResult(seg[2])
      return ok({ runs: archived(), keep_unpinned: 0 })
    }
    // Start a run (the desktop's Run): here EPA SWMM 5.2 runs in the page; /api/runs/current follows it.
    // Or, when Run is set to "This computer", on the Saturday-SWMM Runner there (engine/runComputer.ts).
    if (p && method === 'POST' && path === '/api/runs') {
      if (browserRunState().status !== 'running') void runWherever()
      const where = runPlace()
      return ok({
        status: 'running',
        engine: where === 'computer' ? 'openswmm' : where === 'neer' ? 'neer' : 'pyswmm',
        progress: 0,
        message: where === 'computer' ? 'Starting on this computer' : where === 'neer' ? 'Sending the model to NEER' : 'EPA SWMM 5.2 running in this browser',
      })
    }
    if (p && method === 'DELETE' && path === '/api/runs/current') {
      await cancelComputerRun()
      await cancelOnNeer()
      return ok({ status: 'cancelled', engine: null, progress: 0, message: 'Stopping' })
    }
    // The 2D mesh made in the page with MeshKit (WebAssembly) and written by the editor, and
    // the boundaries of a mesh with no results yet (viewer/meshOnline.ts).
    if (p && method !== 'GET' && (path === '/api/2d/mesh/preview' || path === '/api/2d/mesh/generate' || (path === '/api/2d/boundaries' && !held2d(p)))) {
      const own = await (await import('./meshOnline')).handleModelMesh(method, path, body)
      if (own) return own
    }
    // A cross-section across the 2D mesh (the desktop's /api/2d/section).
    if (p && path === '/api/2d/section' && method === 'POST') {
      const held = held2d(p)
      const t = held?.pkg
      if (!t) return err(404, 'This model has no 2D mesh.')
      if (!held!.ran) return err(404, 'This scenario has no 2D results yet. Run it to see them.')
      const coords = (body as { coords?: [number, number][] } | null)?.coords ?? []
      if (coords.length < 2) return err(422, 'Draw a line with at least two points.')
      let c = sectionCache.get(t)
      if (!c) {
        c = { grid: new TriangleGrid(t.vertices, t.triangles), z: fetchMeshZ(t) }
        sectionCache.set(t, c)
      }
      const us = ['CFS', 'GPM', 'MGD'].includes(String(p.model.options().FLOW_UNITS ?? 'CFS').toUpperCase())
      try {
        return ok(sectionAlong(t, c.grid, await c.z, coords, us))
      } catch (e) {
        return err(422, e instanceof Error ? e.message : String(e))
      }
    }
    // Runs page: every scenario under every storm, run here one after another.
    if (p && path === '/api/runs/matrix' && method === 'GET') return ok(await runMatrix())
    if (p && path === '/api/runs/batch') {
      if (method === 'GET') return ok(batchStatus())
      if (method === 'POST') return ok(await startBatch(((body as { cells?: { scenario: string; storm: string }[] })?.cells ?? [])))
      if (method === 'DELETE') {
        batch.cancelled = true
        return ok(batchStatus())
      }
    }
    // Switching scenario or storm shows that pair's newest results (as each has its own on the desktop).
    if (p && method === 'PUT' && (path === '/api/scenarios/active' || path === '/api/storms/active')) {
      // Runs in this page open each scenario in turn: switching under them would run the wrong one.
      if (batch.running && cellsAreHere()) return err(409, 'Wait for the runs to finish, or stop them, before switching.')
      const what = path === '/api/storms/active' ? 'storm' : 'scenario'
      const id = String((body as { id?: unknown } | null)?.id ?? '')
      if (await switchInPage(what, id)) {
        if (what === 'storm') return ok(projectInfo())
        return ok(withResults((keptList('/api/scenarios') as ScenarioRows | null) ?? localScenarios()!))
      }
      const r = await callBackend(method, path, url.search.replace(/^\?/, ''), body)
      if (r.status < 400) {
        const q2 = getProject()
        await showResultsFor(q2?.scenario?.id ?? 'base', q2?.storm?.id ?? 'model')
      }
      return r
    }
    // A DEM layer's hillshade, drawn by the map as an image.
    if (p && method === 'GET' && seg[0] === 'gis' && seg[1] === 'preview' && seg[3] === 'hillshade.png') {
      const png = gisPreviewPng(seg[2]!)
      if (!png) return err(404, 'Preview not found')
      return { status: 200, json: null, binary: { body: png.slice().buffer as ArrayBuffer, headers: { 'Content-Type': 'image/png' } } }
    }
    // Ground heights from a DEM layer (the desktop's POST /api/gis/dem/sample).
    if (p && method === 'POST' && path === '/api/gis/dem/sample') {
      const b = body as { layer_id?: string | null; points?: number[][] } | null
      const pts = (b?.points ?? []).filter((q) => q.length >= 2 && q.every(Number.isFinite))
      const mb = await import('./meshBrowser')
      const id = b?.layer_id || p.gisLayers?.find((l) => l.type === 'dem')?.id || ''
      if (!pts.length) return ok({ z: [], cell: null })
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const [x, y] of pts) {
        x0 = Math.min(x0, x!); x1 = Math.max(x1, x!); y0 = Math.min(y0, y!); y1 = Math.max(y1, y!)
      }
      try {
        const { grid } = await mb.readDemGrid(id, [x0, y0, x1, y1], 0, true)
        const inside = (x: number, y: number) => x >= grid.x - grid.dx && x <= grid.x + grid.columns * grid.dx && y >= grid.y - grid.dy && y <= grid.y + grid.rows * grid.dy
        return ok({ z: pts.map(([x, y]) => (inside(x!, y!) ? mb.sampleGrid(grid, x!, y!) : null)).map((v) => (v === null || Number.isNaN(v) ? null : v)), cell: (grid.dx + grid.dy) / 2 })
      } catch (e) {
        if (e instanceof mb.MeshError) return err(e.status, e.message)
        throw e
      }
    }
    // Site data (US): downloaded by the page from USGS, MRLC and USDA (viewer/siteData.ts).
    if (p && seg[0] === 'site-data') {
      const sd = await import('./siteData')
      const ids = (body as { ids?: string[] | null } | null)?.ids ?? null
      const sub = seg.slice(1).join('/')
      try {
        if (method === 'GET' && sub === 'dem/sizes') return ok(await sd.demSizes())
        if (method === 'POST' && sub === 'dem') return ok(await sd.downloadDem(Number((body as { resolution_m?: number })?.resolution_m ?? 3)))
        if (sub === 'impervious') return ok(method === 'POST' ? await sd.downloadImpervious() : await sd.imperviousSummary())
        if (method === 'POST' && sub === 'impervious/apply') return ok(await sd.applyImpervious(ids))
        if (sub === 'soils') return ok(method === 'POST' ? await sd.downloadSoils() : await sd.soilsSummary())
        if (method === 'POST' && sub === 'soils/apply') return ok(await sd.applySoils(ids))
        // 2D roughness from land cover: written into the model's 2D mesh (the .inp or its mesh
        // file), which the project keeps, so a desktop run uses it. 2D runs stay on the desktop.
        if (sub === 'land-cover') return ok(method === 'POST' ? await sd.downloadLandCover() : await sd.landCoverSummary())
        if (method === 'POST' && sub === 'land-cover/apply') {
          const b = body as { table?: Record<string, number>; cells?: number[] | null } | null
          return ok(await sd.applyLandCover(b?.table ?? {}, b?.cells ?? null))
        }
        if (method === 'POST' && sub === 'land-cover/undo') return ok(await sd.undoLandCover())
      } catch (e) {
        if (e instanceof sd.SiteError) return err(e.status, e.message)
        throw e
      }
      return err(501, DESKTOP_ONLY)
    }
    // Pages that open the project first (the desktop needs it): here it is always open.
    if (method === 'POST' && path === '/api/projects/open' && p) return ok(projectInfo())
    // Nothing has been edited until the editor has started: don't start it just to say so.
    if (method === 'GET' && path === '/api/edits' && !backendStarted()) return ok({ undo: [], redo: [] })
    // Nor to read a project file (Graphs and Profile read the review notes): before it
    // starts, its folder is the project's saved files, the model and the rain files.
    if (method === 'GET' && p && !backendStarted()) {
      const local = readProjectFileLocally(p, path, q)
      if (local) return local
    }
    if (p && servedByBackend(path)) return await callEditor(method, path, url.search.replace(/^\?/, ''), body)
    return err(501, DESKTOP_ONLY)
  } catch (e) {
    if (e instanceof NotFound) return err(404, e.message)
    if (e instanceof WebDataError) return err(e.status, e.message)
    if (e instanceof OutError) return err(e.status, e.message)
    const st = (e as { status?: number }).status
    return err(typeof st === 'number' ? st : 500, (e as Error).message || 'Something went wrong in Saturday-SWMM Online')
  }
}

/** Route same-origin /api requests to {@link handle} instead of the network. */
export function installViewerFetch() {
  const original = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw, window.location.href)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return original(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    let body: unknown = null
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = null
      }
    }
    const r = await handle(method, url, body)
    if (r.binary) return new Response(r.binary.body, { status: r.status, headers: { 'Content-Type': 'application/octet-stream', ...r.binary.headers } })
    if (r.text !== undefined) return new Response(r.text, { status: r.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  }
}
