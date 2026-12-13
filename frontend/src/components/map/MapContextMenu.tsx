/** Right-click menu on the map: actions for what's under the pointer. */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

export type MenuAction = { kind?: 'item'; label: string; hint?: string; icon?: ReactNode; danger?: boolean; disabled?: boolean; onSelect: () => void }
export type MenuItem =
  | MenuAction
  | { kind: 'separator' }
  | { kind: 'header'; label: string; detail?: string }
  /** A group that opens to the side, so the first level stays short. */
  | { kind: 'sub'; label: string; icon?: ReactNode; items: MenuItem[]; disabled?: boolean }

const panel = 'fixed z-[60] min-w-[13rem] max-w-[20rem] rounded-xl border border-border bg-elevated p-1 text-xs shadow-[var(--shadow-panel)] outline-none'
const isActionable = (it: MenuItem) => it.kind !== 'separator' && it.kind !== 'header' && !it.disabled

/** Where a menu of this size fits: flipped to the other side of the pointer when it would run off screen. */
export function placeMenu(x: number, y: number, w: number, h: number, vw: number, vh: number, m = 6): { x: number; y: number } {
  const px = x + w + m > vw ? Math.max(m, x - w) : x
  const py = y + h + m <= vh ? y : y - h >= m ? y - h : Math.max(m, vh - h - m)
  return { x: px, y: py }
}

/** Removes separators at the start or end and doubled up ones, after items were left out. */
export function tidyMenu(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = []
  for (const it of items) {
    if (it.kind === 'separator' && (!out.length || out[out.length - 1]!.kind === 'separator' || out[out.length - 1]!.kind === 'header')) continue
    if (it.kind === 'sub' && !it.items.some((s) => s.kind !== 'separator' && s.kind !== 'header')) continue
    out.push(it.kind === 'sub' ? { ...it, items: tidyMenu(it.items) } : it)
  }
  while (out.length && out[out.length - 1]!.kind === 'separator') out.pop()
  return out
}

function MenuList({
  items,
  onClose,
  active,
  setActive,
  openSub,
  setOpenSub,
}: {
  items: MenuItem[]
  onClose: () => void
  active: number
  setActive: (i: number) => void
  openSub: number
  setOpenSub: (i: number) => void
}) {
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([])
  return (
    <>
      {items.map((it, i) =>
        it.kind === 'separator' ? (
          <div key={i} className="my-1 h-px bg-border" />
        ) : it.kind === 'header' ? (
          <div key={i} className="px-2.5 pb-1 pt-1.5">
            <div className="truncate text-[12px] font-semibold text-fg">{it.label}</div>
            {it.detail && <div className="truncate text-[11px] text-muted">{it.detail}</div>}
          </div>
        ) : it.kind === 'sub' ? (
          <div key={i} onMouseEnter={() => (setActive(i), setOpenSub(i))}>
            <button
              ref={(el) => {
                rowRefs.current[i] = el
              }}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={openSub === i}
              disabled={it.disabled}
              onClick={() => setOpenSub(openSub === i ? -1 : i)}
              className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-soft disabled:opacity-40 ${active === i || openSub === i ? 'bg-fg/10' : ''}`}
            >
              <span className="flex w-4 shrink-0 justify-center text-muted">{it.icon}</span>
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            </button>
            {openSub === i && rowRefs.current[i] && <SubMenu anchor={rowRefs.current[i]!} items={it.items} onClose={onClose} />}
          </div>
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            disabled={it.disabled}
            onMouseEnter={() => (setActive(i), setOpenSub(-1))}
            onClick={() => {
              onClose()
              it.onSelect()
            }}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left disabled:opacity-40 ${
              active === i ? 'bg-fg/10' : ''
            } ${it.danger ? 'text-danger' : 'text-fg-soft'}`}
          >
            <span className="flex w-4 shrink-0 justify-center text-muted">{it.icon}</span>
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
            {it.hint && <span className="shrink-0 text-[10px] text-muted">{it.hint}</span>}
          </button>
        ),
      )}
    </>
  )
}

function SubMenu({ anchor, items, onClose }: { anchor: HTMLElement; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [active, setActive] = useState(-1)
  const [openSub, setOpenSub] = useState(-1)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const a = anchor.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const vw = window.innerWidth
    const x = a.right + 2 + r.width + 6 > vw ? Math.max(6, a.left - r.width - 2) : a.right + 2
    const y = Math.max(6, Math.min(a.top - 5, window.innerHeight - r.height - 6))
    setPos({ x, y })
  }, [anchor])
  return (
    <div ref={ref} role="menu" className={panel} style={{ left: pos?.x ?? -9999, top: pos?.y ?? -9999 }}>
      <MenuList items={items} onClose={onClose} active={active} setActive={setActive} openSub={openSub} setOpenSub={setOpenSub} />
    </div>
  )
}

export function MapContextMenu({ x, y, items: raw, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const items = tidyMenu(raw)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const [active, setActive] = useState(-1)
  const [openSub, setOpenSub] = useState(-1)
  const actionable = items.map((it, i) => (isActionable(it) ? i : -1)).filter((i) => i >= 0)

  // Keep the menu on screen: it opens up or to the left of the pointer near the edges.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos(placeMenu(x, y, r.width, r.height, window.innerWidth, window.innerHeight))
    el.focus()
  }, [x, y])

  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof MouseEvent && e.target instanceof Element && e.target.closest('[role=menu]')) return
      onClose()
    }
    const t = window.setTimeout(() => {
      document.addEventListener('mousedown', close)
      document.addEventListener('wheel', close, { passive: true })
      window.addEventListener('blur', close)
      window.addEventListener('resize', close)
    }, 0)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('mousedown', close)
      document.removeEventListener('wheel', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [onClose])

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const i = actionable.indexOf(active)
          const n = e.key === 'ArrowDown' ? (i + 1) % actionable.length : (i - 1 + actionable.length) % actionable.length
          setActive(actionable[n] ?? -1)
          setOpenSub(-1)
        } else if ((e.key === 'ArrowRight' || e.key === 'Enter') && active >= 0 && items[active]?.kind === 'sub') {
          setOpenSub(active)
        } else if (e.key === 'ArrowLeft') {
          setOpenSub(-1)
        } else if (e.key === 'Enter' && active >= 0) {
          const it = items[active]
          if (it && (it.kind === undefined || it.kind === 'item')) {
            onClose()
            it.onSelect()
          }
        }
      }}
      className={panel}
      style={{ left: pos.x, top: pos.y }}
    >
      <MenuList items={items} onClose={onClose} active={active} setActive={setActive} openSub={openSub} setOpenSub={setOpenSub} />
    </div>
  )
}
