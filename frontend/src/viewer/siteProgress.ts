/** What each site-data download is doing now, for the progress bars (viewer/siteData.ts reports it). */
export type SiteTask = 'dem' | 'imp' | 'lc' | 'soils' | 'upload' | 'starter'
export type SiteProgress = { label: string; done: number; total: number | null }

const progress = new Map<SiteTask, SiteProgress>()
const listeners = new Set<() => void>()
let snapshot: ReadonlyMap<SiteTask, SiteProgress> = new Map()

export function say(task: SiteTask, p: SiteProgress | null) {
  if (p) progress.set(task, p)
  else progress.delete(task)
  snapshot = new Map(progress)
  listeners.forEach((f) => f())
}

/** For useSyncExternalStore. */
export const siteProgress = {
  subscribe(f: () => void) {
    listeners.add(f)
    return () => void listeners.delete(f)
  },
  get: () => snapshot,
}
