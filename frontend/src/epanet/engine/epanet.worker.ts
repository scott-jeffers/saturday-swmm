/// <reference lib="webworker" />
/** Runs EPANET (or EPANET-MSX when given a .msx) in a Web Worker so a big model never freezes the page. */
import { runEpanetModule, runMsxModule, type EpanetRun } from './core'

export type EpanetWorkerRequest = { inpText: string; wasmUrl: string; msxText?: string }
export type EpanetWorkerReply = { type: 'done'; run: EpanetRun } | { type: 'error'; message: string }

const mods = new Map<string, Promise<WebAssembly.Module>>()

self.onmessage = async (e: MessageEvent<EpanetWorkerRequest>) => {
  const post = (m: EpanetWorkerReply, t: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, t)
  try {
    const url = e.data.wasmUrl
    if (!mods.has(url)) mods.set(url, WebAssembly.compileStreaming(fetch(url)))
    const mod = await mods.get(url)!
    const run = e.data.msxText != null ? await runMsxModule(mod, e.data.inpText, e.data.msxText) : await runEpanetModule(mod, e.data.inpText)
    post({ type: 'done', run }, run.outBuf ? [run.outBuf] : [])
  } catch (err) {
    post({ type: 'error', message: (err as Error)?.message ?? String(err) })
  }
}
