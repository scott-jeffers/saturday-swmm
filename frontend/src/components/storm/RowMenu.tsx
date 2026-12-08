/** A row's actions as a menu at the pointer: what right-click opens on the
 *  Rainfall page's lists, with the same items as the row's ⋯ button. */

import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type RowAction = { label: string; on: () => void; icon?: ReactNode; danger?: boolean; hide?: boolean; disabled?: boolean; separator?: boolean }

export function RowMenu({ at, actions, onClose, label }: { at: { x: number; y: number } | null; actions: RowAction[]; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!at) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e.type === 'pointerdown' && ref.current?.contains(e.target as Node)) return
      onClose()
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [at, onClose])
  if (!at) return null
  const shown = actions.filter((a) => !a.hide)
  return (
    <div
      ref={(el) => {
        ref.current = el
        if (!el) return
        // Keep the menu on screen.
        const r = el.getBoundingClientRect()
        el.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8))}px`
        el.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8))}px`
      }}
      role="menu"
      aria-label={label}
      className="fixed z-[200] min-w-[14rem] rounded-lg border border-border bg-elevated p-1 text-[13px] shadow-[var(--shadow-panel)]"
      style={{ left: at.x, top: at.y }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
        const i = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
      }}
    >
      {shown.map((a) => (
        <div key={a.label}>
          {a.separator && <div className="my-1 h-px bg-border" role="separator" />}
          <button
            type="button"
            role="menuitem"
            disabled={a.disabled}
            onClick={() => {
              onClose()
              a.on()
            }}
            className={cn(
              'flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left outline-none disabled:opacity-40',
              a.danger ? 'text-danger hover:bg-danger/10 focus-visible:bg-danger/10' : 'text-fg hover:bg-fg/[0.06] focus-visible:bg-fg/[0.06]',
            )}
          >
            {a.icon && <span className="text-muted">{a.icon}</span>}
            {a.label}
          </button>
        </div>
      ))}
    </div>
  )
}
