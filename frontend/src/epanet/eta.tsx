import { useEffect, useRef, useState } from 'react'

/** "about 3 min left" for a {done, total} progress (blank until there's enough to go on). */
export function useEta(busy: { done: number; total: number } | null): string {
  const start = useRef<{ t: number; done: number } | null>(null)
  if (!busy) {
    start.current = null
    return ''
  }
  const now = performance.now()
  if (!start.current) start.current = { t: now, done: busy.done }
  const did = busy.done - start.current.done
  const spent = (now - start.current.t) / 1000
  if (did < 2 || spent < 3) return ''
  const left = ((busy.total - busy.done) * spent) / did
  return left < 60 ? `, about ${Math.max(5, Math.round(left / 5) * 5)} s left` : left < 5400 ? `, about ${Math.round(left / 60)} min left` : `, about ${(left / 3600).toFixed(1)} h left`
}

/** "Running EPANET… 12 s": seconds since it mounted, shown after the first few. */
export function Running({ label = 'Running EPANET…' }: { label?: string }) {
  const [t0] = useState(() => performance.now())
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const s = Math.round((performance.now() - t0) / 1000)
  return (
    <span className="text-fg-soft">
      {label}
      {s >= 3 ? ` ${s} s` : ''}
    </span>
  )
}
