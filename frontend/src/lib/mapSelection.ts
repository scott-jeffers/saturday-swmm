/**
 * The map's current selection, shared with the Elements table: the table can
 * select the rows that are selected on the map, and send its own selection
 * back to the map ("Show on map").
 */
import { useSyncExternalStore } from 'react'

export type SelItem = { object_type: 'node' | 'link' | 'subcatchment'; id: string }

let current: SelItem[] = []
const subs = new Set<() => void>()

/** Called by the map whenever its selection changes. */
export function publishMapSelection(items: SelItem[]) {
  if (items.length === current.length && items.every((it, i) => it.object_type === current[i]!.object_type && it.id === current[i]!.id)) return
  current = items
  subs.forEach((f) => f())
}

export function useMapSelection(): SelItem[] {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => void subs.delete(cb)
    },
    () => current,
  )
}

let pending: SelItem[] | null = null
const reqSubs = new Set<() => void>()

/** Ask the map to select these (it may not be open yet: it takes them when it opens). */
export function requestMapSelection(items: SelItem[]) {
  pending = items
  reqSubs.forEach((f) => f())
}

export function takeMapSelectionRequest(): SelItem[] | null {
  const p = pending
  pending = null
  return p
}

export function subscribeMapSelectionRequest(f: () => void) {
  reqSubs.add(f)
  return () => void reqSubs.delete(f)
}
