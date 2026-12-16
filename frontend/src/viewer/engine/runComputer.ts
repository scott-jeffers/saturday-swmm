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

/** Where Run runs, remembered on this device. */
export type RunPlace = 'browser' | 'computer'
const PLACE_KEY = 'saturday-swmm-run-place'
const placeSubs = new Set<() => void>()
export function runPlace(): RunPlace {
  try {
    return localStorage.getItem(PLACE_KEY) === 'computer' ? 'computer' : 'browser'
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
    const folder = projectFolderFiles()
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

/** Run where Run is set to run: in this browser, or on the Runner on this computer. */
export async function runWherever(): Promise<void> {
  if (browserRunState().status === 'running') return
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
