/// <reference lib="webworker" />
/** Runs EPANET in a Web Worker so a big model never freezes the page. */
import { runEpanetModule, type EpanetRun } from './core'

export type EpanetWorkerRequest = { inpText: string; wasmUrl: string }
export type EpanetWorkerReply = { type: 'done'; run: EpanetRun } | { type: 'error'; message: string }

let mod: Promise<WebAssembly.Module> | null = null

self.onmessage = async (e: MessageEvent<EpanetWorkerRequest>) => {
  const post = (m: EpanetWorkerReply, t: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, t)
  try {
    mod ??= WebAssembly.compileStreaming(fetch(e.data.wasmUrl))
    const run = await runEpanetModule(await mod, e.data.inpText)
    post({ type: 'done', run }, run.outBuf ? [run.outBuf] : [])
  } catch (err) {
    post({ type: 'error', message: (err as Error)?.message ?? String(err) })
  }
}
