/**
 * The Graphs page's left column: the graphs (current, saved, quick) and, under
 * them, every model element with a tick box. Ticking one puts it on the graph
 * shown, with its usual variable; the table under the chart changes the variable.
 */
import { useMemo, useState } from 'react'
import { ChevronRight, Search, X } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { sideItemClass } from '../../AppLifecycle'
import type { SectionNavItem } from '../../layout/SectionNav'
import { isMapKind, VARIABLES, type MapKind, type SeriesKind } from '../../../lib/graphs'
import type { PickGroup } from './GraphDialogs'

/** Rows drawn per group before "search to see the rest". */
const GROUP_MAX = 400

export function GraphsSidebar({
  items,
  value,
  onChange,
  groups,
  isOn,
  onToggle,
  variableFor,
  onVariableFor,
  hasResults,
  onContextMenu,
}: {
  items: SectionNavItem[]
  value: string
  onChange: (id: string) => void
  groups: PickGroup[]
  /** Is this element on the graph shown? */
  isOn: (kind: SeriesKind, id: string) => boolean
  onToggle: (kind: SeriesKind, id: string, on: boolean) => void
  /** The variable a tick adds, per kind. */
  variableFor: (kind: MapKind) => string
  onVariableFor: (kind: MapKind, variable: string) => void
  hasResults: boolean
  onContextMenu?: (e: React.MouseEvent, kind: SeriesKind, id: string) => void
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const needle = q.trim().toLowerCase()
  const shownGroups = useMemo(
    () =>
      groups
        .filter((g) => g.ids.length && (hasResults || !(isMapKind(g.kind) || g.kind === 'system' || g.kind === 'lid')))
        .map((g) => {
          const name = g.name ?? ((id: string) => id)
          const ids = needle ? g.ids.filter((id) => id.toLowerCase().includes(needle) || name(id).toLowerCase().includes(needle)) : g.ids
          return { ...g, name, match: ids }
        })
        .filter((g) => !needle || g.match.length),
    [groups, needle, hasResults],
  )
  const navGroups = [...new Set(items.map((x) => x.group))]

  return (
    <aside aria-label="Graphs" className="print-hidden hidden w-60 shrink-0 flex-col overflow-y-auto border-r border-border bg-elevated px-2 py-3 md:flex">
      {navGroups.map((g, i) => (
        <nav key={g} aria-label={g} className="flex flex-col gap-0.5">
          <div className={cn('px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted', i > 0 && 'pt-3')}>{g}</div>
          {items
            .filter((x) => x.group === g)
            .map((x) => {
              const Icon = x.icon
              const on = x.id === value
              return (
                <button key={x.id} type="button" aria-current={on ? 'page' : undefined} onClick={() => onChange(x.id)} title={x.label} className={sideItemClass(true, on)}>
                  {on && <span className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
                  <Icon className="h-4 w-4 shrink-0 text-ic-water" strokeWidth={on ? 2.2 : 1.9} aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-left">{x.label}</span>
                  {x.count != null && <span className="text-[11.5px] tabular-nums text-muted">{x.count}</span>}
                </button>
              )
            })}
        </nav>
      ))}

      <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium uppercase tracking-wide text-muted">Model elements</div>
      <label className="relative mx-1 mb-1 block">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find an element"
          aria-label="Find an element"
          className="h-7 w-full rounded-md border border-border bg-bg pl-7 pr-6 text-[12.5px] text-fg outline-none placeholder:text-muted focus:border-accent/60"
        />
        {q && (
          <button type="button" aria-label="Clear the search" onClick={() => setQ('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-fg">
            <X className="h-3 w-3" />
          </button>
        )}
      </label>
      {!shownGroups.length && <p className="m-0 px-2.5 py-2 text-[12px] text-muted">{needle ? 'Nothing matches.' : 'No elements.'}</p>}
      {shownGroups.map((g) => {
        const key = `${g.kind}:${g.label}`
        const expanded = needle ? true : Boolean(open[key])
        const onCount = g.ids.filter((id) => isOn(g.kind, id)).length
        const vars = isMapKind(g.kind) ? VARIABLES[g.kind as MapKind] : []
        return (
          <div key={key} className="flex flex-col">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen({ ...open, [key]: !expanded })}
              className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-left text-[12.5px] text-fg-soft hover:bg-fg/[0.05] hover:text-fg"
            >
              <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 text-muted transition-transform', expanded && 'rotate-90')} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{g.label}</span>
              {onCount > 0 && <span className="rounded bg-accent/15 px-1 text-[10.5px] tabular-nums text-accent-soft">{onCount}</span>}
              <span className="text-[11px] tabular-nums text-muted">{needle ? g.match.length : g.ids.length}</span>
            </button>
            {expanded && (
              <div className="mb-1 flex flex-col pl-3">
                {vars.length > 1 && (
                  <label className="flex items-center gap-1.5 px-1.5 pb-0.5 text-[11px] text-muted">
                    Ticks add
                    <select
                      aria-label={`${g.label} variable to add`}
                      value={variableFor(g.kind as MapKind)}
                      onChange={(e) => onVariableFor(g.kind as MapKind, e.target.value)}
                      className="h-6 min-w-0 flex-1 rounded border border-border bg-bg px-1 text-[11.5px] text-fg-soft"
                    >
                      {vars.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {g.match.slice(0, GROUP_MAX).map((id) => {
                  const on = isOn(g.kind, id)
                  return (
                    <label
                      key={id}
                      onContextMenu={onContextMenu ? (e) => onContextMenu(e, g.kind, id) : undefined}
                      className={cn('flex h-6 cursor-pointer items-center gap-2 rounded px-1.5 text-[12.5px] hover:bg-fg/[0.05]', on ? 'text-fg' : 'text-fg-soft')}
                    >
                      <input type="checkbox" checked={on} onChange={(e) => onToggle(g.kind, id, e.target.checked)} className="h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]" />
                      <span className={cn('min-w-0 flex-1 truncate', g.kind !== 'system' && 'font-mono text-[12px]')} title={g.name(id)}>
                        {g.name(id)}
                      </span>
                    </label>
                  )
                })}
                {g.match.length > GROUP_MAX && <p className="m-0 px-1.5 py-1 text-[11px] text-muted">{g.match.length - GROUP_MAX} more: type to find them.</p>}
              </div>
            )}
          </div>
        )
      })}
    </aside>
  )
}
