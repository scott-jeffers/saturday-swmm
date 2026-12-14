/**
 * The open project as the files a GitHub save writes, in either app, and opening a
 * project folder from GitHub. See lib/github.ts for the GitHub side.
 */
import { api } from '../api/client'
import { IS_VIEWER } from './mode'
import { makeZip } from './zip'
import { unzip } from './unzip'
import { forGitHub, projectReadme } from './github'
import { saveDesktopView } from './desktopProjectView'
import { parseInp } from '../viewer/inp'
import { projectBundleFiles } from '../viewer/projectZip'
import { getProject } from '../viewer/store'

const dec = new TextDecoder()
const text = (d: Uint8Array | string) => (typeof d === 'string' ? d : dec.decode(d))

export type ProjectForGitHub = { name: string; model: string; files: { path: string; data: Uint8Array | string }[] }

function names(files: { path: string; data: Uint8Array | string }[], path: string, key: string): string[] {
  const f = files.find((x) => x.path === path)
  if (!f) return []
  try {
    const list = (JSON.parse(text(f.data)) as Record<string, unknown>)[key]
    return Array.isArray(list) ? list.flatMap((s) => (s && typeof s === 'object' && typeof (s as { name?: unknown }).name === 'string' ? [(s as { name: string }).name] : [])) : []
  } catch {
    return []
  }
}

/** The open project, model files only (no results, restore points or rasters), plus a README. */
export async function projectForGitHub(): Promise<ProjectForGitHub | null> {
  let files: { path: string; data: Uint8Array | string }[]
  let model: string
  let name: string
  if (IS_VIEWER) {
    const p = getProject()
    if (!p) return null
    files = projectBundleFiles({ gis: true, results: false })
    model = p.inpName
    name = p.inpName.replace(/\.inp$/i, '')
  } else {
    const info = await api.currentProject()
    await saveDesktopView()
    const res = await fetch('/api/projects/package/full?results=false')
    if (!res.ok) throw new Error(`Couldn’t gather the project (${res.status})`)
    const entries = await unzip(await res.arrayBuffer())
    const tops = new Set(entries.map((e) => (e.name.includes('/') ? e.name.split('/')[0] : '')))
    const strip = tops.size === 1 && !tops.has('') ? `${[...tops][0]}/` : ''
    files = entries.map((e) => ({ path: e.name.slice(strip.length), data: e.data }))
    model = info.inp_name
    name = info.path.split(/[\\/]/).filter(Boolean).pop() ?? model.replace(/\.inp$/i, '')
  }
  files = files.filter((f) => forGitHub(f.path) && f.path !== 'README.md')
  const inp = files.find((f) => f.path === model)
  const m = inp ? parseInp(text(inp.data)) : null
  const title = m?.rows('TITLE').map((t) => t.join(' ')).join(' ').trim()
  files.push({
    path: 'README.md',
    data: projectReadme({
      name,
      model,
      title: title || undefined,
      counts: m ? { nodes: m.junctions.size + m.outfalls.size + m.storage.size, links: m.conduits.size + m.pumps.size + m.orifices.size + m.weirs.size + m.outlets.size, subcatchments: m.subcatchments.size } : undefined,
      scenarios: names(files, 'scenarios.json', 'scenarios').filter((s) => s !== 'Base'),
      storms: names(files, 'storms/storms.json', 'storms'),
    }),
  })
  return { name, model, files }
}

/** A project folder fetched from GitHub, as a .zip the app opens like any saved project. */
export function folderZip(name: string, files: { name: string; data: Uint8Array }[]): File {
  const top = name.replace(/[\\/:*?"<>|]+/g, '-') || 'project'
  return new File([makeZip(files.map((f) => ({ path: `${top}/${f.name}`, data: f.data })))], `${top}.zip`, { type: 'application/zip' })
}

// ------------------------------------------------------------ the dialog's open state

export type GitHubDialogMode = 'save' | 'open'
let dialog: GitHubDialogMode | null = null
const dialogListeners = new Set<() => void>()
export const getGitHubDialog = () => dialog
export function subscribeGitHubDialog(f: () => void) {
  dialogListeners.add(f)
  return () => {
    dialogListeners.delete(f)
  }
}
/** Show the Save to GitHub (or Open from GitHub) dialog; null closes it. */
export function openGitHubDialog(mode: GitHubDialogMode | null) {
  dialog = mode
  dialogListeners.forEach((f) => f())
}

/** The key a project's GitHub link is kept under: its model online, its folder on the desktop. */
export async function projectKey(): Promise<string | null> {
  if (IS_VIEWER) return getProject()?.inpName ?? null
  try {
    return (await api.currentProject()).path
  } catch {
    return null
  }
}
