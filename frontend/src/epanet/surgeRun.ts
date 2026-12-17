/** Runs surge cases in a worker (surge.worker.ts). Terminating the worker is the stop button. */
import type { SurgeResult } from './surge'
import type { SurgeWorkerReply, SurgeWorkerRequest } from './surge.worker'

export function runSurge(inputs: SurgeWorkerRequest, onProgress: (share: number) => void, signal?: AbortSignal): Promise<SurgeResult[]> {
  const worker = new Worker(new URL('./surge.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    const stop = () => {
      worker.terminate()
      reject(new DOMException('Stopped', 'AbortError'))
    }
    signal?.addEventListener('abort', stop, { once: true })
    worker.onmessage = (e: MessageEvent<SurgeWorkerReply>) => {
      const m = e.data
      if (m.type === 'progress') return onProgress((m.run + m.share) / inputs.length)
      worker.terminate()
      signal?.removeEventListener('abort', stop)
      if (m.type === 'error') reject(new Error(m.message))
      else resolve(m.results)
    }
    worker.onerror = (e) => {
      worker.terminate()
      reject(new Error(e.message || 'The surge solver could not start in this browser'))
    }
    worker.postMessage(inputs)
  })
}
