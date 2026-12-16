/**
 * Run the open model on this computer, with the Saturday-SWMM Runner (lib/runner.ts):
 * the project folder goes to the Runner as a .zip, OpenSWMM 6 (or EPA SWMM 5.2) runs
 * it there, and the .rpt/.out (and 2D results as .ss2d.gz) come back as a result set,
 * like a run in this browser. Shares run.ts's state so Run shows one progress.
 */
import { addRunResult, getProject } from '../store'
import { backendStarted, callBackend } from '../py/backend'
import { missingInputFiles, projectFolderFiles } from '../projectZip'
import { meshPlace, ensureMesh } from '../meshFile'
import { makeZipCompressed } from '../../lib/zip'
import { cancelJob, getJob, jobFile, RunnerError, submitJob } from '../../lib/runner'
import { browserRunState, runInBrowser, set } from './run'
import { findRunner } from '../../lib/runner'
import { runOnNeer } from './runNeer'

/** Where Run runs, remembered on this device. */
export type RunPlace = 'browser' | 'computer' | 'neer'
const PLACE_KEY = 'saturday-swmm-run-place'
const placeSubs = new Set<() => void>()
export function runPlace(): RunPlace {
  try {
    const v = localStorage.getItem(PLACE_KEY)
    return v === 'computer' || v === 'neer' ? v : 'browser'
  } catch {
    return 'browser'
  }
}
export function setRunPlace(p: RunPlace) {
  try {
    localStorage.setItem(PLACE_KEY, p)
  } catch {
    /* private mode */
  }
  placeSubs.forEach((f) => f())
}
export function subscribeRunPlace(f: () => void) {
  placeSubs.add(f)
  return () => {
    placeSubs.delete(f)
  }
}

/**
 * The project folder to send, with each scenario's rain files where its .inp looks for them.
 * The desktop keeps a copy beside a scenario's .inp (scenarios/<id>/storms/...); a project made
 * or opened here may only have the one at the top of the folder, which is copied in.
 */
function folderForRunner(): { path: string; data: Uint8Array | string }[] {
  const folder = projectFolderFiles()
  const have = new Map(folder.map((f) => [f.path.toLowerCase(), f]))
  for (const m of missingInputFiles(folder)) {
    if (/^([a-z]:)?[\\/]/i.test(m.file) || !m.inp.includes('/')) continue
    const ref = m.file.replace(/\\/g, '/').replace(/^\.\//, '')
    const top = have.get(ref.toLowerCase())
    if (!top) continue
    const path = `${m.inp.slice(0, m.inp.lastIndexOf('/'))}/${ref}`
    if (!have.has(path.toLowerCase())) {
      const copy = { path, data: top.data }
      folder.push(copy)
      have.set(path.toLowerCase(), copy)
    }
  }
  return folder
}

let active: { port: number; id: string } | null = null
let cancelled = false

export async function cancelComputerRun(): Promise<boolean> {
  if (!active) return false
  cancelled = true
  await cancelJob(active.port, active.id).catch(() => undefined)
  return true
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** `claimed`: the caller already shows this run as running (runWherever, while it looked for the Runner). */
export async function runOnComputer(port: number, claimed = false): Promise<void> {
  const p = getProject()
  if (!p) throw new Error('Open a model first')
  if (!claimed && browserRunState().status === 'running') return
  const started = Date.now()
  const ranText = p.inpText
  const scenario = p.scenario ?? { id: 'base', name: 'Base' }
  const storm = p.storm ?? { id: 'model', name: 'Model rainfall' }
  const running = (percent: number, message: string) => set({ status: 'running', percent, started, where: 'computer', message })
  cancelled = false
  running(0, 'Packing the model for this computer')
  try {
    if (backendStarted()) await callBackend('POST', '/api/snapshots/before-run', '', null).catch(() => undefined)
    // A 2D model's mesh file comes along (an example's is fetched from the website first).
    if (meshPlace(p)?.kind === 'missing') await ensureMesh()
    const folder = folderForRunner()
    // Say which file is missing here, rather than send the model to fail there.
    const missing = missingInputFiles(folder).filter((m) => m.inp === (p.activeInp ?? p.inpName))
    if (missing.length) {
      set({ status: 'failed', error: `The model reads ${missing.map((m) => m.file).join(', ')}, which isn’t in this browser. Add it (drop it on the map) and run again.` })
      return
    }
    const zip = await makeZipCompressed(folder)
    running(1, 'Sending the model to the Runner')
    const job = await submitJob(port, zip, { scenario: scenario.id, storm: storm.id, label: `${scenario.name} · ${storm.name}` })
    active = { port, id: job.id }
    let j = job
    for (;;) {
      await sleep(700)
      j = await getJob(port, job.id)
      if (j.status === 'queued') running(0, j.ahead ? `Waiting for ${j.ahead} run${j.ahead > 1 ? 's' : ''} on this computer` : 'Starting on this computer')
      else if (j.status === 'running') running(Math.min(99, j.progress ?? 0), `${engineName(j.engine)} running on this computer`)
      else break
    }
    if (j.status === 'cancelled' || cancelled) {
      set({ status: 'cancelled' })
      return
    }
    if (j.status !== 'completed') {
      let rptText: string | undefined
      if (j.files?.some((f) => /\.rpt$/i.test(f))) rptText = new TextDecoder().decode(await jobFile(port, job.id, j.files.find((f) => /\.rpt$/i.test(f))!).catch(() => new ArrayBuffer(0)))
      set({ status: 'failed', error: j.error || 'The run on this computer failed', rptText: rptText || undefined })
      return
    }
    running(99, 'Bringing the results back')
    const files = j.files ?? []
    const rptName = files.find((f) => /\.rpt$/i.test(f))
    const outName = files.find((f) => /\.out$/i.test(f))
    const twodName = files.find((f) => /\.ss2d(\.gz)?$/i.test(f))
    const [rpt, out, twod] = await Promise.all([
      rptName ? jobFile(port, job.id, rptName) : Promise.resolve(null),
      outName ? jobFile(port, job.id, outName) : Promise.resolve(null),
      twodName ? jobFile(port, job.id, twodName) : Promise.resolve(null),
    ])
    await addRunResult(rpt ? new TextDecoder().decode(rpt) : '', out, '', undefined, ranText, { scenario, storm }, twod && twodName ? { name: twodName, buf: twod } : undefined)
    set({ status: 'completed', seconds: (Date.now() - started) / 1000, where: 'computer' })
  } catch (e) {
    set({ status: 'failed', error: e instanceof RunnerError || e instanceof Error ? e.message : String(e) })
  } finally {
    active = null
  }
}

function engineName(engine?: string): string {
  return engine === 'openswmm' ? 'OpenSWMM 6' : engine === 'pyswmm' ? 'EPA SWMM 5.2' : 'The engine'
}

/** Run where Run is set to run: in this browser, on the Runner on this computer, or on NEER. */
export async function runWherever(): Promise<void> {
  if (browserRunState().status === 'running') return
  if (runPlace() === 'neer') return runOnNeer()
  if (runPlace() !== 'computer') return runInBrowser()
  set({ status: 'running', percent: 0, started: Date.now(), where: 'computer', message: 'Looking for the Runner on this computer' })
  const h = await findRunner()
  if (h?.paired) return runOnComputer(h.port, true)
  set({
    status: 'failed',
    error: h
      ? 'This page isn’t paired with the Runner yet. Open the arrow next to Run → This computer to pair it.'
      : 'The Saturday-SWMM Runner isn’t running on this computer. Start it, or choose This browser under the arrow next to Run.',
  })
}

/** A run on this computer is going (it can be stopped). */
export const computerRunActive = () => active !== null

export type ComputerCell = {
  scenario: { id: string; name: string; inp?: string }
  storm: { id: string; name: string }
  /** Updated as the cell moves: the Runs page shows it. */
  state: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'
  progress: number
  note: string | null
}

/**
 * A power run on this computer: the project folder goes to the Runner once, every
 * scenario × storm cell is queued there (it runs several at once), and each cell's
 * results come back as soon as it finishes. `stop()` true cancels what hasn't finished.
 */
export async function runCellsOnComputer(port: number, cells: ComputerCell[], stop: () => boolean): Promise<void> {
  const p = getProject()
  if (!p || !cells.length) return
  const fail = (note: string) => cells.forEach((c) => c.state === 'waiting' && ((c.state = 'failed'), (c.note = note)))
  if (meshPlace(p)?.kind === 'missing') await ensureMesh()
  const folder = folderForRunner()
  const inps = new Set(cells.map((c) => c.scenario.inp).filter(Boolean))
  const missing = missingInputFiles(folder).filter((m) => inps.has(m.inp))
  if (missing.length) return fail(`The model reads ${[...new Set(missing.map((m) => m.file))].join(', ')}, which isn’t in this browser.`)
  const texts = new Map(folder.map((f) => [f.path, f.data]))
  const zip = await makeZipCompressed(folder)
  const jobs: (string | null)[] = []
  for (const c of cells) {
    try {
      const opts = { scenario: c.scenario.id, storm: c.storm.id, label: `${c.scenario.name} · ${c.storm.name}` }
      const first = jobs.find(Boolean)
      jobs.push((first ? await submitJob(port, null, { ...opts, like: first }) : await submitJob(port, zip, opts)).id)
    } catch (e) {
      jobs.push(null)
      c.state = 'failed'
      c.note = (e as Error).message
    }
  }
  let cancelSent = false
  for (;;) {
    const open = cells.map((c, i) => [c, jobs[i]] as const).filter(([c, id]) => id && (c.state === 'waiting' || c.state === 'running'))
    if (!open.length) return
    if (stop() && !cancelSent) {
      cancelSent = true
      await Promise.all(open.map(([, id]) => cancelJob(port, id!).catch(() => undefined)))
    }
    await sleep(1000)
    for (const [c, id] of open) {
      let j
      try {
        j = await getJob(port, id!)
      } catch (e) {
        c.state = 'failed'
        c.note = (e as Error).message
        continue
      }
      if (j.status === 'queued') c.note = j.ahead ? `Waiting for a free slot (${j.ahead} ahead)` : 'Next in line'
      else if (j.status === 'running') {
        c.state = 'running'
        c.progress = Math.min(99, j.progress ?? 0)
        c.note = null
      } else if (j.status === 'cancelled') c.state = 'cancelled'
      else if (j.status === 'failed') {
        c.state = 'failed'
        c.note = j.error ?? 'Failed'
      } else {
        try {
          const files = j.files ?? []
          const get = (re: RegExp) => {
            const n = files.find((f) => re.test(f))
            return n ? jobFile(port, id!, n).then((b) => ({ n, b })) : Promise.resolve(null)
          }
          const [rpt, out, twod] = await Promise.all([get(/\.rpt$/i), get(/\.out$/i), get(/\.ss2d(\.gz)?$/i)])
          const inp = c.scenario.inp ? texts.get(c.scenario.inp) : undefined
          await addRunResult(
            rpt ? new TextDecoder().decode(rpt.b) : '',
            out?.b ?? null,
            '',
            undefined,
            typeof inp === 'string' ? inp : inp ? new TextDecoder().decode(inp) : undefined,
            { scenario: { id: c.scenario.id, name: c.scenario.name }, storm: c.storm },
            twod ? { name: twod.n, buf: twod.b } : undefined,
          )
          c.state = 'done'
          c.progress = 100
          c.note = null
        } catch (e) {
          c.state = 'failed'
          c.note = (e as Error).message
        }
      }
    }
  }
}
