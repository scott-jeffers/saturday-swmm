/** Run an EPANET model in this browser and read its results. */
import wasmUrl from './epanet.wasm?url'
import type { EpanetWorkerReply } from './epanet.worker'
import { runError, type EpanetRun } from './core'

export type RunOutcome = { ok: true; run: EpanetRun } | { ok: false; error: string; run?: EpanetRun }

export function runEpanet(inpText: string): Promise<RunOutcome> {
  const worker = new Worker(new URL('./epanet.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve) => {
    worker.onmessage = (e: MessageEvent<EpanetWorkerReply>) => {
      worker.terminate()
      const m = e.data
      if (m.type === 'error') return resolve({ ok: false, error: m.message })
      if (m.run.exitCode !== 0 || !m.run.outBuf) return resolve({ ok: false, error: runError(m.run) || `EPANET stopped (exit code ${m.run.exitCode})`, run: m.run })
      resolve({ ok: true, run: m.run })
    }
    worker.onerror = (e) => {
      worker.terminate()
      resolve({ ok: false, error: e.message || 'EPANET could not start in this browser' })
    }
    worker.postMessage({ inpText, wasmUrl: new URL(wasmUrl, window.location.href).href })
  })
}
