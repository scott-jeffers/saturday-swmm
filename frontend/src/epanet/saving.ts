/**
 * Saving in the EPANET viewer: earlier versions kept in this browser, the
 * whole-project file (model, scenarios, saved graphs and profiles, problem
 * limits, map layers), and writing back to a file the browser lets us keep.
 */
import { loadExtras, loadKv, loadScenarios, saveExtras, saveKv, saveScenarios, type MapExtras } from './store'

export type Version = { at: number; text: string; note: string }

const MAX_VERSIONS = 15
const versionsKey = (name: string) => `versions:${name}`

export async function loadVersions(name: string): Promise<Version[]> {
  return (await loadKv<Version[]>(versionsKey(name))) ?? []
}

/**
 * Keep a copy of `text`. With `minGapMs`, only when the newest copy is older
 * than that (edits keep one copy every few minutes, not one per click).
 */
export async function addVersion(name: string, text: string, note: string, minGapMs = 0, now = Date.now()): Promise<boolean> {
  const list = await loadVersions(name)
  const last = list[0]
  if (last && last.text === text) return false
  if (minGapMs && last && now - last.at < minGapMs) return false
  await saveKv(versionsKey(name), [{ at: now, text, note }, ...list].slice(0, MAX_VERSIONS))
  return true
}

/** The kv keys a project keeps per model (besides scenarios and map extras). */
export const PROJECT_KEYS = (name: string) => [`profiles:${name}`, `graphs:${name}`, `problem-limits:${name}`, `report-problems:${name}`]

export const PROJECT_FORMAT = 'saturday-swmm-epanet-project'

export type ProjectFile = {
  format: typeof PROJECT_FORMAT
  version: 1
  name: string
  inp: string
  crs: string | null
  scenarios: unknown
  extras: MapExtras | null
  kv: Record<string, unknown>
  savedAt: string
}

/** Everything about one model as one JSON text. Keys are stored under the model's name, so they come back with it. */
export async function projectText(name: string, inp: string, crs: string | null): Promise<string> {
  const kv: Record<string, unknown> = {}
  for (const k of PROJECT_KEYS(name)) {
    const v = await loadKv<unknown>(k)
    if (v != null) kv[k.slice(0, k.indexOf(':'))] = v
  }
  const p: ProjectFile = { format: PROJECT_FORMAT, version: 1, name, inp, crs, scenarios: await loadScenarios<unknown>(name), extras: await loadExtras(name), kv, savedAt: new Date().toISOString() }
  return JSON.stringify(p)
}

/** A project file's contents, or why it can't be read. */
export function readProject(json: string): ProjectFile | { error: string } {
  let p: Partial<ProjectFile>
  try {
    p = JSON.parse(json)
  } catch {
    return { error: 'This file isn’t a Saturday-SWMM EPANET project.' }
  }
  if (p?.format !== PROJECT_FORMAT) return { error: 'This file isn’t a Saturday-SWMM EPANET project.' }
  if (p.version !== 1) return { error: 'This project is from a newer Saturday-SWMM.' }
  if (typeof p.inp !== 'string' || typeof p.name !== 'string') return { error: 'This project file is missing its model.' }
  return p as ProjectFile
}

/** Put a project's scenarios, graphs, profiles, limits and map layers back in this browser, under the model's name. */
export async function restoreProject(p: ProjectFile): Promise<void> {
  if (p.scenarios) await saveScenarios(p.name, p.scenarios)
  if (p.extras) await saveExtras(p.name, p.extras)
  for (const [k, v] of Object.entries(p.kv ?? {})) if (['profiles', 'graphs', 'problem-limits', 'report-problems'].includes(k)) await saveKv(`${k}:${p.name}`, v)
}

export const baseName = (name: string) => name.replace(/\.(inp|json)$/i, '').replace(/\.epanet$/i, '')

// ---- Files the browser lets us write back to (Chrome and Edge) ----

type Writable = { write: (d: string | Blob) => Promise<void>; close: () => Promise<void> }
export type FileHandle = { name: string; getFile: () => Promise<File>; createWritable: () => Promise<Writable> }
type PickerWindow = Window & {
  showSaveFilePicker?: (o: unknown) => Promise<FileHandle>
  showOpenFilePicker?: (o: unknown) => Promise<FileHandle[]>
}

export const canPickFiles = () =>
  typeof window !== 'undefined' && typeof (window as PickerWindow).showOpenFilePicker === 'function' && typeof (window as PickerWindow).showSaveFilePicker === 'function'

const INP_TYPES = [{ description: 'EPANET model', accept: { 'text/plain': ['.inp'] } }]

export async function pickSave(suggested: string): Promise<FileHandle | null> {
  try {
    return (await (window as PickerWindow).showSaveFilePicker!({ suggestedName: suggested, types: INP_TYPES })) ?? null
  } catch {
    return null
  }
}

export async function pickOpen(): Promise<FileHandle[] | null> {
  try {
    return await (window as PickerWindow).showOpenFilePicker!({
      multiple: true,
      types: [{ description: 'EPANET model, results or project', accept: { 'text/plain': ['.inp'], 'application/octet-stream': ['.out'], 'application/json': ['.json'] } }],
    })
  } catch {
    return null
  }
}

export async function writeHandle(h: FileHandle, text: string): Promise<boolean> {
  try {
    const w = await h.createWritable()
    await w.write(text)
    await w.close()
    return true
  } catch {
    return false
  }
}

/** "3 minutes ago", "yesterday 4:10 pm". */
export function whenText(at: number, now = Date.now()): string {
  const s = Math.round((now - at) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  const d = new Date(at)
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const today = new Date(now)
  if (d.toDateString() === today.toDateString()) return `today ${t}`
  const y = new Date(now - 86400e3)
  if (d.toDateString() === y.toDateString()) return `yesterday ${t}`
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${t}`
}
