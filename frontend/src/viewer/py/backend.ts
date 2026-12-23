/**
 * Client for the in-browser backend (py.worker.ts): the desktop app's own
 * Python code for model editing, undo/redo, model tools and restore points,
 * running in Pyodide. Booted on first use (a few seconds; Python and its
 * packages come from the jsDelivr CDN and are cached by the browser).
 *
 * The viewer store stays the source of truth: before each call the model and
 * rain files are written into the worker's /project folder if they changed,
 * and after a call the model is read back into the store.
 */
import { baseInpText, getProject, RAIN_FILE, setFromBackend } from '../store'
import { isSiteFile } from '../siteStore'

type Res = { status: number; body: string; ctype: string }
let worker: Worker | null = null
let ready: Promise<void> | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
const progress = new Set<(text: string | null) => void>()
let synced: { name: string; text: string; rain: string } | null = null
/** The scenario and storm the editor has open. Switching happens in the page, at once; the
 *  editor follows on its next call (see align). */
let opened: { scenario: string; storm: string } | null = null
/** Changes being made in the editor now, and a count that moves with every change. */
let changing = 0
let changes = 0
/** Moves whenever the project's scenarios or storms may have changed in the editor. */
export const editorRevision = () => changes
/** Resolves when the changes being made in the editor are back in the page. */
export const editorSettled = (): Promise<unknown> => (changing ? queue : Promise.resolve())
/** The page opened another model of the same project, whose files the editor already has. */
export function noteModelSwitch(from: string, to: string) {
  if (synced?.text === from) synced = { ...synced, text: to }
}

/** The project's other files changed outside the editor: write them again on the next call. */
export function forgetSync() {
  synced = null
  changes++
}
const ROOT = '/project'
const rel = (abs: string) => (abs.startsWith(`${ROOT}/`) ? abs.slice(ROOT.length + 1) : abs)
const isRain = (path: string) => !path.includes('/') && RAIN_FILE.test(path)

/** Watch boot progress ("Loading Python"…, then null when ready). */
export function onBackendProgress(f: (text: string | null) => void) {
  progress.add(f)
  return () => void progress.delete(f)
}
const say = (t: string | null) => progress.forEach((f) => f(t))

function send<T>(msg: Record<string, unknown>): Promise<T> {
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    worker!.postMessage({ ...msg, id })
  })
}

/** Start the backend (idempotent). */
export function bootBackend(): Promise<void> {
  if (ready) return ready
  worker = new Worker(new URL('./py.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data as { id?: number; ok?: boolean; result?: unknown; error?: string; op?: string; text?: string }
    if (m.op === 'progress') return say(m.text ?? null)
    const p = m.id !== undefined ? pending.get(m.id) : undefined
    if (!p) return
    pending.delete(m.id!)
    if (m.ok) p.resolve(m.result)
    else p.reject(new Error(m.error || 'The editor failed'))
  }
  say('Loading the editor')
  ready = send<void>({ op: 'init', base: import.meta.env.BASE_URL }).then(
    () => say(null),
    (e) => {
      ready = null
      worker?.terminate()
      worker = null
      say(null)
      throw new Error(`The editor couldn’t load (${(e as Error).message}). Check your connection and try again.`)
    },
  )
  return ready
}

export const backendStarted = () => ready !== null
/** Loaded, with the project open in it: it can answer without a wait for Python. */
export const editorReady = () => opened !== null && ready !== null

/** Put the viewer's model and rain files into the worker if they changed. */
async function sync(): Promise<void> {
  const p = getProject()
  if (!p) throw Object.assign(new Error('No project is open'), { status: 404 })
  const rain = JSON.stringify(p.rainFiles ?? [])
  if (synced && synced.name === p.inpName && synced.text === p.inpText && synced.rain === rain) return
  // A model changed outside the editor (another file dropped in) starts afresh,
  // so undo can't step back into a different model.
  const fresh = !synced || synced.name !== p.inpName || synced.text !== p.inpText
  // The whole folder as saved in this browser (scenarios, restore points, storms…), then
  // the open model on top: the base .inp, or the scenario's when one is open.
  const active = p.activeInp ?? p.inpName
  const text = p.inpText
  // Site data and DEM rasters stay out: the editor never reads them and they can be tens of MB.
  const kept = fresh ? Object.entries(p.projectFiles ?? {}).filter(([path]) => !isSiteFile(path)).map(([path, data]) => ({ path: `${ROOT}/${path}`, data })) : []
  // A scenario open in a project that lost its base copy (saved before it was kept): put
  // the base back from what the scenarios remember, so the editor can open the folder.
  const base = fresh && active !== p.inpName && !p.projectFiles?.[p.inpName] ? baseInpText(p) : null
  const files = [
    ...kept,
    ...(base !== null ? [{ path: `${ROOT}/${p.inpName}`, text: base }] : []),
    { path: `${ROOT}/${active}`, text },
    ...(p.rainFiles ?? []).map((f) => ({ path: `${ROOT}/${f.name}`, text: f.text })),
  ]
  await send({ op: 'write', files, clear: fresh })
  if (fresh) {
    const r = await send<Res>({ op: 'call', method: 'POST', path: '/api/projects/open', query: '', body: JSON.stringify({ path: '/project' }) })
    if (r.status >= 400) throw new Error(`Couldn’t open the model in the editor: ${r.body.slice(0, 200)}`)
    const info = JSON.parse(r.body) as { scenario_id?: string; storm_id?: string }
    opened = { scenario: info.scenario_id ?? 'base', storm: info.storm_id ?? 'model' }
    changes++
  }
  synced = { name: p.inpName, text, rain }
}

/** Have the editor open the scenario and storm that the page shows. */
async function align(): Promise<void> {
  const p = getProject()
  if (!p || !opened) return
  const want = { scenario: p.scenario?.id ?? 'base', storm: p.storm?.id ?? 'model' }
  for (const k of ['scenario', 'storm'] as const) {
    if (opened[k] === want[k]) continue
    const r = await send<Res>({ op: 'call', method: 'PUT', path: `/api/${k}s/active`, query: '', body: JSON.stringify({ id: want[k] }) })
    // An edit must never land in another scenario; a storm that's gone only means the model's own rain.
    if (r.status >= 400 && k === 'scenario') throw new Error(`Couldn’t open this ${k} in the editor: ${r.body.slice(0, 200)}`)
    opened[k] = want[k]
  }
}

/** Read the project back into the store after a change: which model is open (base or a
 *  scenario), its text, the rain files and every other file that changed. */
async function pull(): Promise<void> {
  const p = getProject()
  if (!p) return
  const cur = await send<Res>({ op: 'call', method: 'GET', path: '/api/projects/current', query: '', body: null })
  let info: { inp_path?: string; scenario_id?: string; scenario_name?: string; storm_id?: string; storm_name?: string } = {}
  try {
    info = JSON.parse(cur.body)
  } catch {
    /* keep the base */
  }
  const activeAbs = info.inp_path ?? `${ROOT}/${p.inpName}`
  const text = await send<string | null>({ op: 'read', path: activeAbs })
  if (text === null) return
  const d = await send<{ changed: { path: string; data: Uint8Array }[]; removed: string[] }>({ op: 'dump' })
  const changed: Record<string, Uint8Array> = {}
  for (const f of d.changed) {
    const r = rel(f.path)
    if (!isRain(r)) changed[r] = f.data
  }
  const listed = await send<string[]>({ op: 'list' })
  const rainFiles: { name: string; text: string }[] = []
  for (const f of listed.filter((x) => isRain(rel(x)))) {
    const t = await send<string | null>({ op: 'read', path: f })
    if (t !== null) rainFiles.push({ name: rel(f), text: t })
  }
  synced = { name: p.inpName, text, rain: JSON.stringify(rainFiles) }
  opened = { scenario: info.scenario_id ?? 'base', storm: info.storm_id ?? 'model' }
  await setFromBackend({
    inpText: text,
    activeInp: rel(activeAbs),
    scenario: { id: info.scenario_id ?? 'base', name: info.scenario_name ?? 'Base' },
    storm: { id: info.storm_id ?? 'model', name: info.storm_name ?? 'Model rainfall' },
    changed,
    removed: d.removed.map(rel),
    rainFiles,
  })
  // Lists read before the editor was running (scenarios, storms…) are out of date now.
  window.dispatchEvent(new Event('saturday-swmm-backend-sync'))
}

let queue: Promise<unknown> = Promise.resolve()

/** Send one API request to the Python backend; calls run one at a time. */
export function callBackend(method: string, path: string, query: string, body: unknown): Promise<{ status: number; json: unknown }> {
  if (localStorage.getItem('saturday-swmm.debug') === '1') console.debug('[py]', method, path)
  const edits = method !== 'GET'
  const run = async () => {
    await bootBackend()
    await sync()
    await align()
    const r = await send<Res>({ op: 'call', method, path, query, body: body === null || body === undefined ? null : JSON.stringify(body) })
    if (edits) {
      await pull()
      changes++
    }
    let json: unknown = r.body
    if (r.ctype.includes('json')) {
      try {
        json = JSON.parse(r.body)
      } catch {
        json = { detail: r.body }
      }
    }
    return { status: r.status, json }
  }
  if (edits) changing++
  const next = queue.then(run, run).finally(() => edits && changing--)
  queue = next.catch(() => undefined)
  return next
}

/**
 * Files of the project changed in the page (not by the editor), such as a 2D mesh file or,
 * with inpText, the open model: write them into the running editor so it reads the same
 * files, without starting it afresh (its undo history stays). Nothing to do before it starts.
 */
export function pushFiles(files: { path: string; data: Uint8Array }[], inpText?: string): Promise<void> {
  if (!synced || !worker) return Promise.resolve()
  const run = async () => {
    const p = getProject()
    if (!synced || !p) return
    const out: { path: string; data?: Uint8Array; text?: string }[] = files.map((f) => ({ path: `${ROOT}/${f.path}`, data: f.data }))
    if (inpText !== undefined) out.push({ path: `${ROOT}/${p.activeInp ?? p.inpName}`, text: inpText })
    await send({ op: 'write', files: out, clear: false })
    if (inpText !== undefined) synced = { ...synced, text: inpText }
    changes++
  }
  changing++
  const next = queue.then(run, run).finally(() => changing--)
  queue = next.catch(() => undefined)
  return next
}

/** Paths the in-browser backend serves (everything else stays in TypeScript). */
export const BACKEND_PREFIXES = ['/api/model', '/api/edits', '/api/snapshots', '/api/inp', '/api/projects', '/api/scenarios', '/api/storms', '/api/scripts']
