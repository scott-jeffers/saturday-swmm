/** Run an EPANET model in this browser and read its results. */
import wasmUrl from './epanet.wasm?url'
import msxWasmUrl from './epanetmsx.wasm?url'
import type { EpanetWorkerReply } from './epanet.worker'
import { runError, type EpanetRun } from './core'

export type RunOutcome = { ok: true; run: EpanetRun } | { ok: false; error: string; run?: EpanetRun }

export function runEpanet(inpText: string): Promise<RunOutcome> {
  return runIn(inpText, wasmUrl)
}

/** EPANET-MSX: many species. The run's outBuf is MSX's own binary output (see ../msx.ts). */
export function runMsx(inpText: string, msxText: string): Promise<RunOutcome> {
  return runIn(inpText, msxWasmUrl, msxText)
}

function runIn(inpText: string, url: string, msxText?: string): Promise<RunOutcome> {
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
    worker.postMessage({ inpText, msxText, wasmUrl: new URL(url, window.location.href).href })
  })
}

/**
 * Many runs of variants of one model (fire flow, criticality): a few workers,
 * each keeping its compiled engine, take the next job as they finish.
 * `make(i)` builds job i's .inp; `onDone(i, outcome)` gets each result. Stops
 * early when `signal` aborts.
 */
export async function runMany(count: number, make: (i: number) => string, onDone: (i: number, r: RunOutcome) => void, signal?: AbortSignal): Promise<void> {
  const n = Math.max(1, Math.min(count, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)), 6))
  const url = new URL(wasmUrl, window.location.href).href
  let next = 0
  const lane = async () => {
    const worker = new Worker(new URL('./epanet.worker.ts', import.meta.url), { type: 'module' })
    try {
      while (next < count && !signal?.aborted) {
        const i = next++
        const r = await new Promise<RunOutcome>((resolve) => {
          worker.onmessage = (e: MessageEvent<EpanetWorkerReply>) => {
            const m = e.data
            if (m.type === 'error') return resolve({ ok: false, error: m.message })
            if (m.run.exitCode !== 0 || !m.run.outBuf) return resolve({ ok: false, error: runError(m.run) || `EPANET stopped (exit code ${m.run.exitCode})`, run: m.run })
            resolve({ ok: true, run: m.run })
          }
          worker.onerror = (e) => resolve({ ok: false, error: e.message || 'EPANET could not start in this browser' })
          worker.postMessage({ inpText: make(i), wasmUrl: url })
        })
        onDone(i, r)
      }
    } finally {
      worker.terminate()
    }
  }
  await Promise.all(Array.from({ length: n }, lane))
}
