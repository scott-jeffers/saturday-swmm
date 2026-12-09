/** Building blocks of the Water quality page: its section list, the name
 *  field that renames on commit, the list of a master–detail view, and the
 *  subcatchment grid that Coverage and Initial buildup share. */

import { Filter, FlaskConical, Grid3x3, LandPlot, Layers, MoreHorizontal, Search, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { parsePasteGrid } from '../../lib/tableFilter'
import { sideItemClass } from '../AppLifecycle'
import { MapContextMenu, type MenuItem } from '../map/MapContextMenu'

export type QualityView = 'pollutants' | 'treatment' | 'landuses' | 'coverage' | 'loadings'

const VIEWS: { id: QualityView; label: string; icon: LucideIcon; group: 'pollutants' | 'land' }[] = [
  { id: 'pollutants', label: 'Pollutants', icon: FlaskConical, group: 'pollutants' },
  { id: 'treatment', label: 'Treatment', icon: Filter, group: 'pollutants' },
  { id: 'landuses', label: 'Land uses', icon: LandPlot, group: 'land' },
  { id: 'coverage', label: 'Coverage', icon: Grid3x3, group: 'land' },
  { id: 'loadings', label: 'Initial buildup', icon: Layers, group: 'land' },
]

export function qualityViewOf(tab: string | null): QualityView {
  return VIEWS.some((v) => v.id === tab) ? (tab as QualityView) : 'pollutants'
}

/** The page's section list, styled like Rainfall's: a column on wide screens, a row of tabs on narrow ones. */
export function QualityNav({
  view,
  onChange,
  counts,
  alerts,
}: {
  view: QualityView
  onChange: (v: QualityView) => void
  counts: Partial<Record<QualityView, number>>
  alerts: Partial<Record<QualityView, boolean>>
}) {
  const item = (v: (typeof VIEWS)[number], compact = false) => {
    const Icon = v.icon
    const on = v.id === view
    return (
      <button
        key={v.id}
        type="button"
        aria-current={on ? 'page' : undefined}
        onClick={() => onChange(v.id)}
        className={cn(sideItemClass(true, on), compact && 'w-auto shrink-0')}
      >
        {on && !compact && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
        <Icon className="h-4 w-4 shrink-0 text-ic-water" strokeWidth={on ? 2.2 : 1.9} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">{v.label}</span>
        {alerts[v.id] && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" aria-label="Needs fixing" />}
        {counts[v.id] != null && <span className="text-[11.5px] tabular-nums text-muted">{counts[v.id]}</span>}
      </button>
    )
  }
  return (
    <>
      <nav aria-label="Water quality" className="print-hidden hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-elevated px-2 py-3 md:flex">
        <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted">Pollutants</div>
        {VIEWS.filter((v) => v.group === 'pollutants').map((v) => item(v))}
        <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium uppercase tracking-wide text-muted">Land</div>
        {VIEWS.filter((v) => v.group === 'land').map((v) => item(v))}
      </nav>
      <nav aria-label="Water quality" className="print-hidden flex gap-1 overflow-x-auto border-b border-border bg-elevated px-3 py-1.5 md:hidden">
        {VIEWS.map((v) => item(v, true))}
      </nav>
    </>
  )
}

/** A dashed box for a view with nothing in it yet. */
export function EmptyBox({ title, children, icon: Icon = FlaskConical }: { title: string; children?: ReactNode; icon?: LucideIcon }) {
  return (
    <section className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
      <Icon className="mx-auto h-7 w-7 text-ic-water" aria-hidden />
      <p className="mx-auto mb-4 mt-3 max-w-lg text-[13px] text-fg-soft">{title}</p>
      {children && <div className="flex justify-center gap-2">{children}</div>}
    </section>
  )
}

/** A name that renames on Enter or blur, so half-typed names never reach buildup or coverage. */
export function NameField({ value, onCommit, problem, label }: { value: string; onCommit: (v: string) => void; problem: (v: string) => string | null; label: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const err = draft !== value ? problem(draft) : null
  const commit = () => {
    if (draft !== value && !problem(draft)) onCommit(draft)
    else setDraft(value)
  }
  return (
    <div>
      <label className="block text-[12px] font-medium text-fg-soft">
        {label}
        <input
          className={cn('field mt-1 block h-8 w-full py-0 text-[12.5px] font-medium', err && 'border-danger')}
          value={draft}
          aria-invalid={Boolean(err)}
          onChange={(e) => setDraft(e.target.value.replace(/\s/g, '_'))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') setDraft(value)
          }}
        />
      </label>
      {err && <span className="mt-0.5 block text-[11.5px] text-danger">{err}</span>}
    </div>
  )
}

/** Where a right-click or ⋯ menu is open, and for what. */
export type MenuAt<T> = { x: number; y: number; target: T } | null

export function useMenu<T>() {
  const [menu, setMenu] = useState<MenuAt<T>>(null)
  const open = (e: React.MouseEvent, target: T) => {
    e.preventDefault()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu(e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY, target } : { x: r.right - 8, y: r.bottom + 4, target })
  }
  const render = (items: (t: T) => MenuItem[]) => (menu ? <MapContextMenu x={menu.x} y={menu.y} items={items(menu.target)} onClose={() => setMenu(null)} /> : null)
  return { open, render }
}

/** The list half of a master–detail view: one row per item, with a ⋯ and right-click menu. */
export function ItemList({
  label,
  items,
  selected,
  onSelect,
  onMenu,
  footer,
}: {
  label: string
  items: { name: string; sub: ReactNode }[]
  selected: string | undefined
  onSelect: (name: string) => void
  onMenu: (e: React.MouseEvent, name: string) => void
  footer: ReactNode
}) {
  return (
    <div className="rounded-[var(--radius-panel)] border border-border bg-elevated p-1.5 lg:sticky lg:top-0">
      <ul className="m-0 list-none space-y-0.5 p-0" aria-label={label}>
        {items.map((it) => {
          const on = it.name === selected
          return (
            <li key={it.name} onContextMenu={(e) => (onSelect(it.name), onMenu(e, it.name))} className="group relative">
              <button
                type="button"
                aria-current={on ? 'true' : undefined}
                onClick={() => onSelect(it.name)}
                className={cn('block w-full rounded-md px-2.5 py-1.5 pr-9 text-left', on ? 'bg-accent/15 text-fg' : 'text-fg-soft hover:bg-fg/5')}
              >
                <span className={cn('block truncate text-[13px]', on && 'font-medium')}>{it.name}</span>
                <span className="block truncate text-[11.5px] text-muted">{it.sub}</span>
              </button>
              <button
                type="button"
                aria-label={`More for ${it.name}`}
                onClick={(e) => (onSelect(it.name), onMenu(e, it.name))}
                className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-muted opacity-0 hover:bg-fg/[0.08] hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </li>
          )
        })}
      </ul>
      <div className="mt-1.5 border-t border-border px-1 pt-1.5">{footer}</div>
    </div>
  )
}

/** A filter box for long subcatchment lists. */
export function FilterBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative block w-56">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
      <input className="field h-8 w-full pl-8 text-[12.5px]" placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

/**
 * Subcatchments down, land uses or pollutants across. Pasting a block from a
 * spreadsheet fills cells from the one pasted into. Right-click a column header
 * or a row for fill and clear.
 */
export function SubGrid({
  rows,
  cols,
  colLabel,
  get,
  set,
  total,
  onColMenu,
  onRowMenu,
}: {
  rows: string[]
  cols: string[]
  colLabel: (c: string) => string
  get: (row: string, col: string) => string
  set: (cells: { row: string; col: string; value: string }[]) => void
  total?: (row: string) => { text: string; bad?: boolean; none?: boolean }
  onColMenu: (e: React.MouseEvent, col: string) => void
  onRowMenu: (e: React.MouseEvent, row: string) => void
}) {
  const onPaste = (e: React.ClipboardEvent, row: string, col: string) => {
    const grid = parsePasteGrid(e.clipboardData.getData('text/plain'))
    if (!grid) return
    e.preventDefault()
    const r0 = rows.indexOf(row)
    const c0 = cols.indexOf(col)
    const cells: { row: string; col: string; value: string }[] = []
    grid.forEach((line, ri) =>
      line.forEach((value, ci) => {
        const r = rows[r0 + ri]
        const c = cols[c0 + ci]
        if (r && c) cells.push({ row: r, col: c, value: value.trim() })
      }),
    )
    set(cells)
  }
  return (
    <div className="overflow-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
      <table className="w-full border-collapse text-left text-[12.5px]">
        <thead className="sticky top-0 z-10 bg-elevated">
          <tr className="border-b border-border text-[11.5px] text-muted">
            <th className="px-3 py-2 font-medium">Subcatchment</th>
            {cols.map((c) => (
              <th key={c} className="group relative w-36 px-3 py-2 text-right font-medium" onContextMenu={(e) => onColMenu(e, c)}>
                <button type="button" aria-label={`More for ${c}`} onClick={(e) => onColMenu(e, c)} className="absolute left-1 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-muted opacity-0 hover:bg-fg/[0.08] hover:text-fg focus-visible:opacity-100 group-hover:opacity-100">
                  <MoreHorizontal className="h-3 w-3" />
                </button>
                {colLabel(c)}
              </th>
            ))}
            {total && <th className="w-24 px-3 py-2 text-right font-medium">Total</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const t = total?.(r)
            return (
              <tr key={r} className="border-b border-border/60 last:border-0" onContextMenu={(e) => onRowMenu(e, r)}>
                <td className="px-3 py-0.5 font-medium text-fg">{r}</td>
                {cols.map((c) => (
                  <td key={c} className="w-36 px-1 py-0.5">
                    <input
                      className="h-7 w-full min-w-[4.5rem] rounded border border-transparent bg-transparent px-2 text-right tabular-nums text-fg placeholder:text-muted/60 hover:border-border focus:border-accent focus:bg-surface focus:outline-none"
                      value={get(r, c)}
                      placeholder="0"
                      inputMode="decimal"
                      aria-label={`${r} ${c}`}
                      onChange={(e) => set([{ row: r, col: c, value: e.target.value }])}
                      onPaste={(e) => onPaste(e, r, c)}
                    />
                  </td>
                ))}
                {t && <td className={cn('px-3 py-0.5 text-right tabular-nums', t.bad ? 'font-medium text-danger' : t.none ? 'text-muted' : 'text-fg-soft')}>{t.text}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
