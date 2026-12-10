/**
 * Row virtualization for long HTML tables: only the rows in view (plus a margin) go on the
 * page, with spacer rows above and below standing in for the rest so the scrollbar is right.
 * On big models (thousands of rows, tens of thousands of cells) laying out every row was what
 * made the tables slow to open, sort, filter and edit.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/** Fewer rows than this are all put on the page, as before. */
export const VIRTUAL_FROM = 150
const OVERSCAN = 12

export type VirtualRows = {
  /** Put on the box that scrolls the table. */
  ref: (el: HTMLElement | null) => void
  /** Whether rows are being windowed at all. */
  virtual: boolean
  /** The first row on the page and one past the last. */
  first: number
  last: number
  /** Heights of the spacer rows above and below the rows on the page (0: leave it out). */
  padTop: number
  padBottom: number
  /** Scroll so row `i` is in the middle of the box. */
  scrollToIndex: (i: number) => void
}

/**
 * `count` is the number of rows; `estimate` the row height until a row (`tbody tr[data-vrow]`)
 * has been measured on the page.
 */
export function useVirtualRows(count: number, estimate: number): VirtualRows {
  const virtual = count > VIRTUAL_FROM
  const [view, setView] = useState({ top: 0, height: 800 })
  const [rowH, setRowH] = useState(estimate)
  // The scroll box, as state: a new one (another tab) starts its own window.
  const [el, setEl] = useState<HTMLElement | null>(null)
  const ref = useCallback((node: HTMLElement | null) => setEl(node), [])
  // Before paint, so a new scroll box never shows a stale window.
  useLayoutEffect(() => {
    if (!el || !virtual) return
    let frame = 0
    const read = () => {
      frame = 0
      setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }))
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    read()
    el.addEventListener('scroll', onScroll, { passive: true })
    const ro = new ResizeObserver(onScroll)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [el, virtual])
  // The real row height (density, fonts), measured from a row on the page.
  useLayoutEffect(() => {
    if (!virtual) return
    const h = el?.querySelector('tbody tr[data-vrow]')?.getBoundingClientRect().height
    if (h && Math.abs(h - rowH) > 0.5) setRowH(h)
  })
  const rowHRef = useRef(rowH)
  rowHRef.current = rowH
  if (!virtual) return { ref, virtual, first: 0, last: count, padTop: 0, padBottom: 0, scrollToIndex: () => {} }
  const first = Math.min(count, Math.max(0, Math.floor(view.top / rowH) - OVERSCAN))
  const last = Math.min(count, Math.ceil((view.top + view.height) / rowH) + OVERSCAN)
  return {
    ref,
    virtual,
    first,
    last: Math.max(first, last),
    padTop: first * rowH,
    padBottom: Math.max(0, count - Math.max(first, last)) * rowH,
    scrollToIndex: (i) => {
      if (el) el.scrollTop = Math.max(0, i * rowHRef.current - el.clientHeight / 2)
    },
  }
}
