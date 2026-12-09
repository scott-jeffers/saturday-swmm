/** The user opened a model (from the start page, the library, a dropped file, New model…). The map
 *  then flies to that model, from wherever it was looking, instead of staying on the last model's view.
 *  Restoring the open model after a reload is not an open: the map just starts on it. */

type Listener = () => void

const listeners = new Set<Listener>()
let flyPending = false

export function noteModelOpened(): void {
  flyPending = true
  for (const fn of listeners) fn()
}

/** True once per open: the first fit after it flies there. */
export function takeModelOpenFly(): boolean {
  const v = flyPending
  flyPending = false
  return v
}

export function modelOpenFlyPending(): boolean {
  return flyPending
}

export function subscribeModelOpened(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
