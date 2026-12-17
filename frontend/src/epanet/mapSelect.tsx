/**
 * Map extras for looking at results and picking elements: the Show card (Now /
 * Worst / Range, values as labels, contours), the right-click menu, and the bar
 * for many selected elements.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, Copy, GitBranch, LineChart, Lasso, PanelRight, Pencil, Spline, Table2, Workflow, X, ChevronDown } from 'lucide-react'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import type { Selection } from './EpanetMap'
import { describeSelection, type ShowMode } from './mapShow'

const SHOW_HELP: Record<ShowMode, string> = {
  now: 'Values at the time on the slider.',
  worst: 'Peak over the whole run: lowest pressure, biggest flow and velocity. The time slider is ignored.',
  range: 'How much each value swings over the run (highest minus lowest). The time slider is ignored.',
}

export const SHOW_NAME: Record<ShowMode, string> = { now: 'Now', worst: 'Peak', range: 'Range' }

/** Now · Peak · Range on the timeline, as SWMM has it: what the map's colours show. */
export function ShowModeSwitch(p: { mode: ShowMode; setMode: (m: ShowMode) => void; busy: string | null }) {
  return (
    <div role="radiogroup" aria-label="Show" className="inline-flex shrink-0 rounded-md border border-border-strong p-0.5 text-[12px]" data-testid="epanet-show-mode">
      {(['now', 'worst', 'range'] as const).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={p.mode === m}
          disabled={m !== 'now' && Boolean(p.busy)}
          onClick={() => p.setMode(m)}
          title={m !== 'now' && p.busy ? p.busy : SHOW_HELP[m]}
          className={cn('rounded px-2 py-0.5 font-medium disabled:opacity-40', p.mode === m ? 'bg-accent-fill text-white' : 'text-fg-soft hover:bg-fg/5')}
        >
          {SHOW_NAME[m]}
        </button>
      ))}
    </div>
  )
}

/** Values as labels and contours: a small card over the map. (Now · Peak · Range sits on the timeline.) */
export function ShowCard(p: {
  valueLabels: boolean
  setValueLabels: (v: boolean) => void
  contours: boolean
  setContours: (v: boolean) => void
  contourWhat: string | null
}) {
  const [open, setOpen] = useState(() => localStorage.getItem('epanet-show') !== 'closed')
  const toggle = () => {
    localStorage.setItem('epanet-show', open ? 'closed' : 'open')
    setOpen(!open)
  }
  return (
    <div className="pointer-events-auto w-56 rounded-xl border border-border bg-elevated/95 text-[12.5px] shadow-md backdrop-blur" data-testid="epanet-show">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Show</span>
        {!open && <span className="text-fg-soft">{[p.valueLabels && 'labels', p.contours && p.contourWhat && 'contours'].filter(Boolean).join(', ')}</span>}
        <ChevronDown className={cn('ml-auto h-3.5 w-3.5 text-fg-muted transition-transform', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={p.valueLabels} onChange={(e) => p.setValueLabels(e.target.checked)} />
            Values as labels <span className="ml-auto text-[11px] text-fg-muted">zoomed in</span>
          </label>
          <label className={cn('flex items-center gap-2', !p.contourWhat && 'opacity-50')}>
            <input type="checkbox" checked={p.contours && Boolean(p.contourWhat)} disabled={!p.contourWhat} onChange={(e) => p.setContours(e.target.checked)} />
            {p.contourWhat ? `${p.contourWhat} contours` : 'Contours (colour nodes by a result)'}
          </label>
        </div>
      )}
    </div>
  )
}

export type MenuActions = {
  open: (s: NonNullable<Selection>) => void
  graph: (s: NonNullable<Selection>) => void
  profile: (node: string, end: 'from' | 'to') => void
  table: (s: NonNullable<Selection>) => void
  connected: (s: NonNullable<Selection>, how: 'down' | 'up' | 'size') => void
  area: () => void
  edit: (s: NonNullable<Selection>) => void
  scenario: (s: NonNullable<Selection>) => void
  copy: (text: string) => void
  clear: () => void
}

type Item = { label: string; icon?: React.ReactNode; key?: string; off?: string; run?: () => void; sub?: Item[] } | 'sep'

/** The right-click menu: what can be done with the element under the pointer (or the map). */
export function MapMenu(p: {
  at: { x: number; y: number }
  hit: Selection
  lngLat: [number, number]
  model: EpModel
  headline: string
  hasResults: boolean
  hasSelection: boolean
  /** The path picked by Shift-clicking nodes, when it's what is selected. */
  path?: { label: string; links: number; profile: () => void } | null
  onClose: () => void
  act: MenuActions
}) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState(p.at)
  const [sub, setSub] = useState<number | null>(null)
  // Keep the menu on screen: flip left or up when it would run off the map.
  useLayoutEffect(() => {
    const el = box.current
    const parent = el?.offsetParent as HTMLElement | null
    if (!el || !parent) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const W = parent.clientWidth
    const H = parent.clientHeight
    setPos({ x: p.at.x + w > W - 8 ? Math.max(8, p.at.x - w) : p.at.x, y: p.at.y + h > H - 8 ? Math.max(8, H - h - 8) : p.at.y })
  }, [p.at])
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && p.onClose()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && p.onClose()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', key)
    }
  }, [p])

  const s = p.hit
  const a = p.act
  const ic = 'h-4 w-4'
  const noRes = p.hasResults ? undefined : 'Needs results'
  const pathItems: Item[] = p.path
    ? [{ label: `Profile along this path (${p.path.links} link${p.path.links === 1 ? '' : 's'})`, icon: <Spline className={ic} />, run: p.path.profile }, 'sep']
    : []
  const items: Item[] = [...pathItems, ...(s
    ? [
        { label: 'Open in the panel', icon: <PanelRight className={ic} />, run: () => a.open(s) },
        { label: 'Add to Graphs', icon: <LineChart className={ic} />, run: () => a.graph(s), off: noRes },
        s.kind === 'node'
          ? {
              label: 'Profile from here',
              icon: <Spline className={ic} />,
              sub: [
                { label: 'Start the profile here', run: () => a.profile(s.id, 'from') },
                { label: 'End the profile here', run: () => a.profile(s.id, 'to') },
              ],
            }
          : { label: 'Profile', icon: <Spline className={ic} />, off: 'Right-click a node to start or end a profile' },
        { label: 'Show in the Table', icon: <Table2 className={ic} />, run: () => a.table(s) },
        'sep',
        {
          label: 'Select connected',
          icon: <Workflow className={ic} />,
          sub: [
            { label: 'Downstream, by the flow now', run: () => a.connected(s, 'down'), off: noRes },
            { label: 'Upstream, by the flow now', run: () => a.connected(s, 'up'), off: noRes },
            ...(s.kind === 'link' && p.model.links.get(s.id)?.kind === 'pipe' ? [{ label: 'Pipes of this size', run: () => a.connected(s, 'size') }] : []),
          ],
        },
        { label: 'Select an area', icon: <Lasso className={ic} />, key: 'L', run: a.area },
        'sep',
        { label: `Edit this ${kindWord(p.model, s)}`, icon: <Pencil className={ic} />, run: () => a.edit(s) },
        { label: 'Try a change in a new scenario', icon: <GitBranch className={ic} />, run: () => a.scenario(s) },
        { label: 'Copy ID', icon: <Copy className={ic} />, run: () => a.copy(s.id) },
      ]
    : [
        { label: 'Select an area', icon: <Lasso className={ic} />, key: 'L', run: a.area },
        ...(p.hasSelection ? [{ label: 'Clear the selection', icon: <X className={ic} />, run: a.clear }] : []),
        { label: 'Copy coordinates', icon: <Copy className={ic} />, run: () => a.copy(`${p.lngLat[1].toFixed(6)}, ${p.lngLat[0].toFixed(6)}`) },
      ]) as Item[]]

  const row = (it: Exclude<Item, 'sep'>, i: number, inSub: boolean) => (
    <button
      key={it.label}
      type="button"
      role="menuitem"
      disabled={Boolean(it.off)}
      title={it.off}
      onMouseEnter={() => !inSub && setSub(it.sub ? i : null)}
      onClick={() => {
        if (it.sub) return setSub(sub === i ? null : i)
        it.run?.()
        p.onClose()
      }}
      className={cn('flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] disabled:opacity-45', !it.off && 'hover:bg-fg/5', sub === i && !inSub && 'bg-fg/5')}
    >
      {it.icon ?? (inSub ? null : <span className="w-4" />)}
      <span className="flex-1">{it.label}</span>
      {it.key && <span className="text-[11px] text-fg-muted">{it.key}</span>}
      {it.sub && <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />}
    </button>
  )

  const subItems = sub != null ? (items[sub] as Exclude<Item, 'sep'>).sub : null
  const subLeft = box.current && box.current.offsetParent ? pos.x + box.current.offsetWidth + 200 > (box.current.offsetParent as HTMLElement).clientWidth : false
  return (
    <div
      ref={box}
      role="menu"
      aria-label="Map menu"
      className="absolute z-30 w-64 rounded-xl border border-border bg-elevated p-1 shadow-lg"
      style={{ left: pos.x, top: pos.y }}
      data-testid="epanet-menu"
    >
      <div className="truncate px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{p.headline}</div>
      {items.map((it, i) => (it === 'sep' ? <div key={`s${i}`} className="my-1 border-t border-border" /> : row(it, i, false)))}
      {subItems && (
        <div
          role="menu"
          className={cn('absolute w-56 whitespace-nowrap rounded-xl border border-border bg-elevated p-1 shadow-lg', subLeft ? 'right-full mr-1' : 'left-full ml-1')}
          style={{ top: 28 + 32 * items.slice(0, sub!).length - 8 * items.slice(0, sub!).filter((x) => x === 'sep').length }}
        >
          {subItems.map((it, i) => (it === 'sep' ? null : row(it, i, true)))}
        </div>
      )}
    </div>
  )
}

function kindWord(m: EpModel, s: NonNullable<Selection>): string {
  return (s.kind === 'node' ? m.nodes.get(s.id)?.kind : m.links.get(s.id)?.kind) ?? s.kind
}

/** The bar for many selected elements. */
export function SelectionBar(p: { model: EpModel; keys: Set<string>; onEdit?: () => void; onTable: () => void; onGraph: () => void; onCopy: () => void; onClear: () => void; hasResults: boolean }) {
  const n = p.keys.size
  const btn = 'inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2 text-[12.5px] hover:bg-fg/5 disabled:opacity-45'
  return (
    <div
      className="pointer-events-auto flex items-center gap-2 self-start whitespace-nowrap rounded-xl border border-border bg-elevated/95 px-3 py-1.5 text-[12.5px] shadow-md backdrop-blur"
      role="status"
      data-testid="epanet-selbar"
    >
      <span className="font-semibold">{n.toLocaleString()} selected</span>
      <span className="min-w-0 truncate text-fg-muted">{describeSelection(p.model, p.keys)}</span>
      {p.onEdit && (
        <button type="button" className={btn} onClick={p.onEdit}>
          <Pencil className="h-3.5 w-3.5" /> Edit together
        </button>
      )}
      <button type="button" className={btn} onClick={p.onTable}>
        <Table2 className="h-3.5 w-3.5" /> Table
      </button>
      <button type="button" className={btn} onClick={p.onGraph} disabled={!p.hasResults} title={p.hasResults ? 'Graph the first eight' : 'Needs results'}>
        <LineChart className="h-3.5 w-3.5" /> Graph
      </button>
      <button type="button" className={btn} onClick={p.onCopy}>
        <Copy className="h-3.5 w-3.5" /> Copy IDs
      </button>
      <button type="button" onClick={p.onClear} aria-label="Clear the selection" className="rounded p-1 text-fg-muted hover:bg-fg/5">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
