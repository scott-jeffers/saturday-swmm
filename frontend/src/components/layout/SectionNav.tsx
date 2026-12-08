/** A Model setup page's own section list: grouped items with an icon, a label and a count,
 *  one section shown at a time. A column on wide screens, a row on narrow ones. See docs/ui-style.md. */
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'
import { sideItemClass } from '../AppLifecycle'

export type SectionNavItem = {
  id: string
  label: string
  group: string
  icon: LucideIcon
  /** Shown on the right: how many things the section holds. */
  count?: number | null
  /** Indent for a tree (scenarios under their parent). */
  depth?: number
  /** A second line under the label, kept short. */
  hint?: ReactNode
}

export function SectionNav({
  label,
  items,
  value,
  onChange,
  tone,
  onItemMenu,
}: {
  /** The nav's accessible name, usually the page title. */
  label: string
  items: SectionNavItem[]
  value: string
  onChange: (id: string) => void
  /** The page's icon colour class, e.g. text-ic-scen. */
  tone: string
  /** Right-click (or the keyboard's menu key) on an item: open that item's menu at the pointer. */
  onItemMenu?: (id: string, at: { x: number; y: number }) => void
}) {
  const item = (x: SectionNavItem, compact = false) => {
    const Icon = x.icon
    const on = x.id === value
    return (
      <button
        key={x.id}
        type="button"
        aria-current={on ? 'page' : undefined}
        onClick={() => onChange(x.id)}
        onContextMenu={
          onItemMenu
            ? (e) => {
                e.preventDefault()
                // The keyboard's menu key fires at 0,0: open under the item instead.
                const r = e.currentTarget.getBoundingClientRect()
                onItemMenu(x.id, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 12, y: r.bottom + 2 })
              }
            : undefined
        }
        title={x.label}
        className={cn(sideItemClass(true, on), compact && 'w-auto shrink-0')}
        style={!compact && x.depth ? { paddingLeft: 10 + x.depth * 14 } : undefined}
      >
        {on && !compact && <span className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
        <Icon className={cn('h-4 w-4 shrink-0', tone)} strokeWidth={on ? 2.2 : 1.9} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">{x.label}</span>
        {x.count != null && <span className="text-[11.5px] tabular-nums text-muted">{x.count}</span>}
      </button>
    )
  }
  const groups = [...new Set(items.map((x) => x.group))]
  return (
    <>
      <nav aria-label={label} className="print-hidden hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-elevated px-2 py-3 md:flex">
        {groups.map((g, i) => (
          <div key={g} className="flex flex-col gap-0.5">
            <div className={cn('px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted', i > 0 && 'pt-4')}>{g}</div>
            {items.filter((x) => x.group === g).map((x) => item(x))}
          </div>
        ))}
      </nav>
      <nav aria-label={label} className="print-hidden flex gap-1 overflow-x-auto border-b border-border bg-elevated px-3 py-1.5 md:hidden">
        {items.map((x) => item(x, true))}
      </nav>
    </>
  )
}
