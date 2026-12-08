/** Ask the map page to show something in its Graphs tab and open it. A request
 *  made from another page waits until the map page is there to take it. */
type Fn = (keys: string[]) => void
const subs = new Set<Fn>()
let pending: string[] | null = null
export function requestGraph(...keys: string[]) {
  if (!subs.size) {
    pending = keys
    return
  }
  subs.forEach((f) => f(keys))
}
export function subscribeGraphRequests(f: Fn) {
  subs.add(f)
  if (pending) {
    const keys = pending
    pending = null
    f(keys)
  }
  return () => {
    subs.delete(f)
  }
}
