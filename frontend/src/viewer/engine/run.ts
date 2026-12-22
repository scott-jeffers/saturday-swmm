/**
 * Run the open model with EPA SWMM 5.2.4 in this browser (WebAssembly in a
 * Web Worker), then keep the results like a dropped .rpt/.out pair.
 */
import wasmUrl from './swmm5.wasm?url'
import { addRunResult, getProject } from '../store'
import { backendStarted, callBackend } from '../py/backend'
import { withoutFlags } from '../../lib/flags'
import { simulationWindow } from '../inp'
import type { RunMessage } from './swmm.worker'

/** Where a run goes: this browser, the Runner on this computer, or NEER's servers. */
export type RunWhere = 'browser' | 'computer' | 'neer'

export type BrowserRunState =
  | { status: 'idle' }
  | { status: 'running'; percent: number; started: number; where?: RunWhere; message?: string }
  | { status: 'completed'; seconds: number; where?: RunWhere; note?: string }
  | { status: 'cancelled' }
  /** A failed run's report is kept here (for INP text → Report), not among the results. */
  | { status: 'failed'; error: string; rptText?: string; at?: number }

let state: BrowserRunState = { status: 'idle' }
const subs = new Set<() => void>()
/** Shared with runs on this computer (runComputer.ts), so Run shows one state. */
export const set = (s: BrowserRunState) => {
  state = s.status === 'failed' ? { ...s, at: s.at ?? Date.now() } : s
  subs.forEach((f) => f())
}
export const browserRunState = () => state
export function subscribeBrowserRun(f: () => void) {
  subs.add(f)
  return () => {
    subs.delete(f)
  }
}

function hoursBetween(a: string | null, b: string | null): number {
  const t = (x: string | null) => (x ? Date.parse(x.replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$1-$2').replace(' ', 'T')) : NaN)
  const h = (t(b) - t(a)) / 3_600_000
  return Number.isFinite(h) && h > 0 ? h : 0
}

/** The engine's ERROR lines, so a failed run says why. */
function reportErrors(rpt: string): string {
  const lines = rpt.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^ERROR\b/.test(l))
  return [...new Set(lines)].slice(0, 6).join('\n')
}

/** The .inp without its [END] line(s), which EPA SWMM 5.2 rejects as an unknown section. */
export function withoutEnd(text: string): string {
  return text.replace(/^[ \t]*\[END\][ \t]*\r?\n?/gim, '')
}

/**
 * The model text a run uses and the rain files it reads by name: under a storm from the
 * project's storm list, the model with that storm's rain wired in (as the desktop's run
 * copy does); the editor prepares it.
 */
export async function runInput(): Promise<
  | { text: string; files: { name: string; text: string }[]; ran?: { scenario?: { id: string; name: string }; storm?: { id: string; name: string } } }
  | { error: string }
> {
  const p = getProject()
  if (!p) return { error: 'Open a model first' }
  let text = p.inpText
  let files = p.rainFiles ?? []
  let ran: { scenario?: { id: string; name: string }; storm?: { id: string; name: string } } | undefined
  if (p.storm && p.storm.id !== 'model' && (backendStarted() || Object.keys(p.projectFiles ?? {}).some((k) => k.startsWith('storms/')))) {
    const r = await callBackend('POST', '/api/storms/run-input', '', null).catch((e: Error) => ({ status: 500, json: { detail: e.message } }))
    if (r.status >= 400) return { error: (r.json as { detail?: string })?.detail ?? 'Couldn’t prepare the storm for this run' }
    const j = r.json as { text: string; files: { name: string; text: string }[]; scenario: { id: string; name: string }; storm: { id: string; name: string } }
    text = j.text
    files = [...files.filter((f) => !j.files.some((g) => g.name === f.name)), ...j.files]
    ran = { scenario: j.scenario, storm: j.storm }
  }
  return { text, files, ran }
}

export async function runInBrowser(): Promise<void> {
  const p = getProject()
  if (!p) throw new Error('Open a model first')
  if (state.status === 'running') return
  const win = simulationWindow(p.model)
  // The text that runs: results are up to date while the model still matches it.
  const ranText = p.inpText
  const totalHours = hoursBetween(win.start, win.end)
  set({ status: 'running', percent: 0, started: Date.now() })
  // As on the desktop, a version is kept automatically before each run (History), once the editor is up.
  if (backendStarted()) await callBackend('POST', '/api/snapshots/before-run', '', null).catch(() => undefined)
  const prep = await runInput()
  if ('error' in prep) {
    set({ status: 'failed', error: prep.error })
    return
  }
  const { text: runText, files, ran } = prep
  const worker = new Worker(new URL('./swmm.worker.ts', import.meta.url), { type: 'module' })
  await new Promise<void>((resolve) => {
    worker.onmessage = async (e: MessageEvent<RunMessage>) => {
      const m = e.data
      if (m.type === 'progress') {
        set({ status: 'running', percent: m.percent, started: state.status === 'running' ? state.started : Date.now() })
        return
      }
      worker.terminate()
      if (m.type === 'error') {
        set({ status: 'failed', error: m.message })
      } else if (m.exitCode !== 0 || !m.outBuf) {
        set({ status: 'failed', error: reportErrors(m.rptText) || `EPA SWMM stopped (exit code ${m.exitCode})`, rptText: m.rptText || undefined })
      } else {
        // Named for its scenario and storm; running the same pair again replaces it.
        await addRunResult(m.rptText, m.outBuf, "", m.lidReports, ranText, ran)
        set({ status: 'completed', seconds: m.seconds })
      }
      resolve()
    }
    worker.onerror = (e) => {
      worker.terminate()
      set({ status: 'failed', error: e.message || 'The engine could not start in this browser' })
      resolve()
    }
    // EPA SWMM 5.2 stops on an [END] line ("invalid keyword"); the desktop's run copy leaves it out too.
    // It stops on OpenSWMM's user flags as well.
    worker.postMessage({ inpText: withoutFlags(withoutEnd(runText)), wasmUrl: new URL(wasmUrl, window.location.href).href, totalHours, files })
  })
}
