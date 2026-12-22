/**
 * Run the open model on NEER's servers (lib/neer.ts) with the person's own API key: the
 * model as it runs (storm wired in, as in this browser) goes to NEER as a .zip with the
 * files it reads, and the .rpt and .out come back as a result set, like any run here.
 */
import { addRunResult, getProject } from '../store'
import { backendStarted, callBackend } from '../py/backend'
import { projectFolderFiles } from '../projectZip'
import { ensureMesh, meshPlace } from '../meshFile'
import { makeZipCompressed } from '../../lib/zip'
import { withoutFlags } from '../../lib/flags'
import { cancelNeerRun, neerFile, neerFiles, neerSimulation, startNeerRun, NeerError, type NeerSimulation } from '../../lib/neer'
import { browserRunState, runInput, set } from './run'

const FILE_SECTIONS = new Set(['RAINGAGES', 'TIMESERIES', 'FILES', '2D_MESH_FILE'])
const tokens = (line: string) => [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!)
const dec = new TextDecoder()

/** A path inside the project folder for `ref` as read from `inpPath` (null: outside it, or absolute). */
function inside(inpPath: string, ref: string): string | null {
  if (/^([a-z]:)?[\\/]/i.test(ref)) return null
  const parts = inpPath.split('/').slice(0, -1)
  for (const seg of ref.split(/[\\/]/)) {
    if (seg === '..') {
      if (!parts.length) return null
      parts.pop()
    } else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

/**
 * The package NEER runs: the model as `model.inp` at the top and every file it reads (rain,
 * time series, [FILES] USE, the 2D mesh) beside it. A file the model names by a path that
 * climbs out of its folder, or by an absolute path, is put at the top and the model points
 * there. `missing`: files the model reads that aren't here.
 */
export function neerPackage(
  text: string,
  inpPath: string,
  folder: Map<string, Uint8Array | string>,
  extra: { name: string; text: string }[] = [],
): { files: { path: string; data: Uint8Array | string }[]; missing: string[] } {
  const byName = new Map(extra.map((f) => [f.name.toLowerCase(), f.text]))
  const lower = new Map([...folder.keys()].map((k) => [k.toLowerCase(), k]))
  const out = new Map<string, Uint8Array | string>()
  const missing: string[] = []
  let section = ''
  const lines = text.split(/\r?\n/).map((raw) => {
    const t = raw.replace(/;.*$/, '').trim()
    const sec = /^\[([^\]]+)\]/.exec(t)
    if (sec) {
      section = sec[1]!.toUpperCase()
      return raw
    }
    if (!t || !FILE_SECTIONS.has(section)) return raw
    const tok = tokens(t)
    let ref: string | undefined
    if (section === 'RAINGAGES' && tok[4]?.toUpperCase() === 'FILE') ref = tok[5]
    else if (section === 'TIMESERIES' && tok[1]?.toUpperCase() === 'FILE') ref = tok[2]
    else if (section === 'FILES' && tok[0]?.toUpperCase() === 'USE') ref = tok[2]
    else if (section === '2D_MESH_FILE') ref = tok[0]?.toUpperCase() === 'FILE' ? tok[1] : tok.length === 1 ? tok[0] : undefined
    if (!ref) return raw
    const base = ref.split(/[\\/]/).pop()!
    const at = inside(inpPath, ref)
    const data = (at !== null ? folder.get(lower.get(at.toLowerCase()) ?? at) : undefined) ?? byName.get(base.toLowerCase()) ?? folder.get(lower.get(base.toLowerCase()) ?? base)
    if (data === undefined) {
      missing.push(ref)
      return raw
    }
    // Kept where the model looks when that is inside the package; otherwise at the top.
    const rel = ref.replace(/\\/g, '/').replace(/^\.\//, '')
    const keep = !/^([a-z]:)?\//i.test(rel) && !rel.split('/').includes('..')
    out.set(keep ? rel : base, data)
    if (keep) return raw
    return raw.replace(ref.includes(' ') || raw.includes(`"${ref}"`) ? `"${ref}"` : ref, `"${base}"`)
  })
  out.set('model.inp', lines.join('\n'))
  return { files: [...out].map(([path, data]) => ({ path, data })).reverse(), missing }
}

/** OpenSWMM 6 for a model with a 2D surface (NEER's preview engine); otherwise NEER's default SWMM. */
export const OPENSWMM_ON_NEER = '6.0.0-alpha.4'
const has2D = (text: string) => /^\s*\[2D_(MESH_FILE|TRIANGLES|VERTICES|OPTIONS)\]/im.test(text)

let active: string | null = null
let stopAsked = false
export const neerRunActive = () => active !== null
export async function cancelOnNeer(): Promise<void> {
  stopAsked = true
  if (active) await cancelNeerRun(active).catch(() => undefined)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const STATE_WORDS: Record<NeerSimulation['state'], string> = {
  queued: 'Waiting for a NEER machine',
  starting: 'Starting on NEER',
  running: 'Running on NEER',
  finishing: 'NEER is writing the results',
  done: 'Done',
  failed: 'Failed',
  stuck: 'Stuck on NEER',
}
const STATE_PERCENT: Record<NeerSimulation['state'], number> = { queued: 8, starting: 15, running: 45, finishing: 90, done: 100, failed: 0, stuck: 0 }

/** Package the model as it would run now (open scenario and storm). */
async function packageNow(): Promise<{ zip: Blob; text: string; ran: Parameters<typeof addRunResult>[5]; engineVersion?: string } | { error: string }> {
  const p = getProject()
  if (!p) return { error: 'Open a model first' }
  const prep = await runInput()
  if ('error' in prep) return prep
  if (meshPlace(p)?.kind === 'missing') await ensureMesh()
  const folder = new Map(projectFolderFiles().map((f) => [f.path, f.data]))
  // Without a 2D mesh NEER runs EPA SWMM, which stops on OpenSWMM's user flags.
  const { files, missing } = neerPackage(has2D(prep.text) ? prep.text : withoutFlags(prep.text), p.activeInp ?? p.inpName, folder, prep.files)
  if (missing.length) return { error: `The model reads ${[...new Set(missing)].join(', ')}, which isn’t in this browser. Add it (drop it on the map) and run again.` }
  return {
    zip: await makeZipCompressed(files),
    text: p.inpText,
    ran: prep.ran ?? { scenario: p.scenario ?? { id: 'base', name: 'Base' }, storm: p.storm ?? { id: 'model', name: 'Model rainfall' } },
    engineVersion: has2D(prep.text) ? OPENSWMM_ON_NEER : undefined,
  }
}

/** Follow a NEER run to its end; `onState` sees each state. */
async function follow(id: string, onState: (s: NeerSimulation) => void, stop: () => boolean): Promise<NeerSimulation> {
  let cancelled = false
  for (;;) {
    if (stop() && !cancelled) {
      cancelled = true
      await cancelNeerRun(id).catch(() => undefined)
    }
    const s = await neerSimulation(id)
    onState(s)
    if (s.state === 'done' || s.state === 'failed' || s.state === 'stuck') return s
    await sleep(3000)
  }
}

/** Bring a finished run's report and output back as a result set. */
async function bringBack(id: string, ranText: string, ran: Parameters<typeof addRunResult>[5]): Promise<{ note?: string }> {
  const files = await neerFiles(id)
  const rpt = files.find((f) => f.type === 'report' || /\.rpt$/i.test(f.name))
  const out = files.find((f) => f.type === 'output' || /\.out$/i.test(f.name))
  if (!rpt && !out) throw new NeerError('NEER finished the run but gave no report or output.')
  const [rptBuf, outBuf] = await Promise.all([rpt ? neerFile(id, rpt.id) : null, out ? neerFile(id, out.id) : null])
  await addRunResult(rptBuf ? dec.decode(rptBuf) : '', outBuf, '', undefined, ranText, ran)
  const twod = files.some((f) => /\.(h5|hdf5|nc|zarr)$/i.test(f.name) || f.type === 'results_zarr')
  return twod ? { note: 'The 2D surface results stay in NEER for now: open the run at app.neer.ai to see them.' } : {}
}

export async function runOnNeer(): Promise<void> {
  if (browserRunState().status === 'running') return
  const started = Date.now()
  const running = (percent: number, message: string) => set({ status: 'running', percent, started, where: 'neer', message })
  stopAsked = false
  running(0, 'Packing the model for NEER')
  try {
    if (backendStarted()) await callBackend('POST', '/api/snapshots/before-run', '', null).catch(() => undefined)
    const pkg = await packageNow()
    if ('error' in pkg) {
      set({ status: 'failed', error: pkg.error })
      return
    }
    running(2, 'Sending the model to NEER')
    const name = `${getProject()?.inpName ?? 'model'} · ${pkg.ran?.scenario?.name ?? 'Base'} · ${pkg.ran?.storm?.name ?? 'Model rainfall'}`
    active = await startNeerRun(pkg.zip, { name, engineVersion: pkg.engineVersion, onUpload: (f) => running(2 + 5 * f, 'Sending the model to NEER') })
    const s = await follow(active, (x) => running(STATE_PERCENT[x.state], STATE_WORDS[x.state]), () => stopAsked)
    if (s.state !== 'done') {
      set(stopAsked ? { status: 'cancelled' } : { status: 'failed', error: s.failure || (s.state === 'stuck' ? 'The run got stuck on NEER.' : 'The run failed on NEER.') })
      return
    }
    running(95, 'Bringing the results back from NEER')
    const { note } = await bringBack(active, pkg.text, pkg.ran)
    const cost = s.cost != null ? ` NEER billed ${s.cost.toFixed(2)} credits.` : ''
    set({ status: 'completed', seconds: (Date.now() - started) / 1000, where: 'neer', note: `${note ?? ''}${cost}`.trim() || undefined })
  } catch (e) {
    set({ status: 'failed', error: (e as Error).message })
  } finally {
    active = null
  }
}

export type NeerCell = {
  scenario: { id: string; name: string }
  storm: { id: string; name: string }
  state: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'
  progress: number
  note: string | null
}

/**
 * A power run on NEER: each cell is packed here (switching scenario and storm in turn),
 * sent, and all of them run at once on NEER's machines; results come back as each ends.
 * `select(scenario, storm)` makes that pair the open one; the caller puts the first back.
 */
export async function runCellsOnNeer(cells: NeerCell[], select: (scenario: string, storm: string) => Promise<boolean>, stop: () => boolean): Promise<void> {
  const sims: (string | null)[] = []
  const packs: { text: string; ran: Parameters<typeof addRunResult>[5] }[] = []
  for (const c of cells) {
    if (stop()) {
      c.state = 'cancelled'
      sims.push(null)
      packs.push({ text: '', ran: undefined })
      continue
    }
    c.note = 'Sending to NEER'
    try {
      if (!(await select(c.scenario.id, c.storm.id))) throw new Error('Couldn’t switch to this scenario and storm')
      const pkg = await packageNow()
      if ('error' in pkg) throw new Error(pkg.error)
      sims.push(await startNeerRun(pkg.zip, { name: `${getProject()?.inpName ?? 'model'} · ${c.scenario.name} · ${c.storm.name}`, engineVersion: pkg.engineVersion }))
      packs.push({ text: pkg.text, ran: { scenario: c.scenario, storm: c.storm } })
      c.note = 'Waiting for a NEER machine'
    } catch (e) {
      c.state = 'failed'
      c.note = (e as Error).message
      sims.push(null)
      packs.push({ text: '', ran: undefined })
    }
  }
  const cancelled = new Set<string>()
  for (;;) {
    const open = cells.map((c, i) => [c, sims[i], packs[i]!] as const).filter(([c, id]) => id && (c.state === 'waiting' || c.state === 'running'))
    if (!open.length) return
    await sleep(3000)
    for (const [c, id, pack] of open) {
      if (stop() && !cancelled.has(id!)) {
        cancelled.add(id!)
        await cancelNeerRun(id!).catch(() => undefined)
      }
      try {
        const s = await neerSimulation(id!)
        if (s.state === 'done') {
          await bringBack(id!, pack.text, pack.ran)
          c.state = 'done'
          c.progress = 100
          c.note = s.cost != null ? `${s.cost.toFixed(2)} NEER credits` : null
        } else if (s.state === 'failed' || s.state === 'stuck') {
          c.state = cancelled.has(id!) ? 'cancelled' : 'failed'
          c.note = s.failure || STATE_WORDS[s.state]
        } else {
          c.state = s.state === 'queued' ? 'waiting' : 'running'
          c.progress = STATE_PERCENT[s.state]
          c.note = STATE_WORDS[s.state]
        }
      } catch (e) {
        c.state = 'failed'
        c.note = (e as Error).message
      }
    }
  }
}

