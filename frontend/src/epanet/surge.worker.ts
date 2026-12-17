/// <reference lib="webworker" />
/** Runs the surge solver off the main thread, so the page stays live and the run can be stopped. */
import { simulateSurge, type SurgeInput, type SurgeResult } from './surge'

export type SurgeWorkerRequest = Omit<SurgeInput, 'progress' | 'shouldStop'>[]
export type SurgeWorkerReply = { type: 'progress'; run: number; share: number } | { type: 'done'; results: SurgeResult[] } | { type: 'error'; message: string }

self.onmessage = (e: MessageEvent<SurgeWorkerRequest>) => {
  const post = (m: SurgeWorkerReply) => (self as DedicatedWorkerGlobalScope).postMessage(m)
  try {
    const results = e.data.map((inp, run) => simulateSurge({ ...inp, progress: (share) => post({ type: 'progress', run, share }) }))
    post({ type: 'done', results })
  } catch (err) {
    post({ type: 'error', message: (err as Error)?.message ?? String(err) })
  }
}
