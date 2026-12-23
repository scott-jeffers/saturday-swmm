/** Ctrl+K: jump to any page, element or action. */
import { openNewModel } from '../lib/newModel'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Search } from 'lucide-react'
import { api, type ModelNetwork } from '../api/client'
import { focusOnMap } from '../lib/mapFocus'
import { setScenariosOpen } from '../lib/scenariosPanel'
import { setPref } from '../lib/prefs'
import { IS_VIEWER } from '../lib/mode'
import { cn } from '../lib/cn'
import { MANUAL } from '../lib/manual'
import { MAP_TOOL_COMMANDS } from './map/MapToolsMenu'

type Cmd = { id: string; label: string; group: string; hint?: string; run: () => void }

export const appEvent = (name: string, detail?: unknown) => window.dispatchEvent(new CustomEvent(`saturday-swmm-${name}`, { detail }))

export function CommandPalette({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const listRef = useRef<HTMLUListElement>(null)
  const network = useQuery<ModelNetwork>({ queryKey: ['network'], queryFn: () => api.getNetwork(), enabled: enabled && open })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    const onOpen = () => setOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('saturday-swmm-palette', onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('saturday-swmm-palette', onOpen)
    }
  }, [])

  const commands = useMemo<Cmd[]>(() => {
    const go = (to: string) => () => navigate(to)
    const pages: Cmd[] = [
      { id: 'p-projects', label: 'Projects', group: 'Go to', run: go('/') },
      ...(enabled
        ? [
            { id: 'p-overview', label: 'Overview', group: 'Go to', run: go('/overview') },
            { id: 'p-map', label: 'Map', group: 'Go to', run: go('/map') },
            { id: 'p-table', label: 'Elements', group: 'Go to', run: go('/table') },
            { id: 'p-data', label: 'INP text', group: 'Go to', run: go('/data') },
            { id: 'p-lid', label: 'LID controls', group: 'Go to', run: go('/lid') },
            { id: 'p-history', label: 'History: saved versions, what changed, restore', group: 'Go to', run: go('/history') },
            { id: 'p-series', label: 'Series & curves: time series, curves, patterns, dry-weather flow, unit hydrographs', group: 'Go to', run: go('/series') },
            { id: 'p-dwf', label: 'Dry-weather flow', group: 'Go to', run: go('/series?tab=dwf') },
            { id: 'p-quality', label: 'Water quality: pollutants, land uses, buildup, washoff', group: 'Go to', run: go('/quality') },
            { id: 'p-transects', label: 'Transects: natural channel cross-sections and the conduits that use them', group: 'Go to', run: go('/transects') },
            { id: 'p-groundwater', label: 'Groundwater: aquifers and subcatchment groundwater flow', group: 'Go to', run: go('/groundwater') },
            ...(IS_VIEWER ? [{ id: 'p-library', label: 'Model library', group: 'Go to', run: go('/library') }] : []),
            { id: 'p-manual', label: 'SWMM manual (opens a new tab)', group: 'Go to', run: () => window.open(MANUAL.home, '_blank', 'noopener') },
            { id: 'p-storm', label: 'Rainfall: NOAA Atlas 14 design storms, rain records', group: 'Go to', run: go('/storm') },
            { id: 'p-site', label: 'GIS site data: USGS DEM, NLCD impervious, SSURGO soils', group: 'Go to', run: go('/site-data') },
            { id: 'p-editor', label: 'INP text: editor', group: 'Go to', run: go('/data?view=text') },
            { id: 'p-results', label: 'Results', group: 'Go to', run: go('/results') },
            { id: 'p-calib', label: 'Calibration and sensitivity', group: 'Go to', run: go('/results') },
            { id: 'p-report', label: 'Report (print or PDF)', group: 'Go to', run: go('/results?tab=report') },
            { id: 'p-runs', label: 'Scenarios and storms: every scenario under every storm', group: 'Go to', run: go('/runs') },
            { id: 'p-scen', label: 'Scenarios: open, make and compare', group: 'Go to', run: () => setScenariosOpen(true) },
            { id: 'p-console', label: 'Python console', group: 'Go to', run: go('/console') },
            { id: 'p-settings', label: 'Simulation options', group: 'Go to', run: go('/settings') },
          ]
        : []),
      { id: 'p-about', label: 'About and updates', group: 'Go to', run: go('/about') },
    ]
    const mode = (m: string) => () => {
      setPref('map-mode', m)
      appEvent('map-mode', m)
      navigate('/map')
    }
    const actions: Cmd[] = enabled
      ? [
          ...[
                { id: 'a-run', label: 'Run the model', group: 'Actions', hint: 'Ctrl+Enter', run: () => appEvent('run') },
                { id: 'a-check', label: 'Check the model', group: 'Actions', hint: 'Ctrl+Shift+K', run: () => appEvent('check') },
                { id: 'a-undo', label: 'Undo', group: 'Actions', hint: 'Ctrl+Z', run: () => appEvent('undo') },
                { id: 'a-redo', label: 'Redo', group: 'Actions', hint: 'Ctrl+Shift+Z', run: () => appEvent('redo') },
                {
                  id: 'a-snap',
                  label: 'Save a snapshot of the model',
                  group: 'Actions',
                  run: () =>
                    void api.createSnapshot(`Snapshot ${new Date().toLocaleString()}`).then(() => qc.invalidateQueries({ queryKey: ['snapshots'] })),
                },
                { id: 'm-edit', label: 'Map: edit the network', group: 'Actions', run: mode('edit') },
                {
                  id: 'a-lengths',
                  label: 'Set every conduit length from the map',
                  group: 'Actions',
                  run: () =>
                    void api.networkTool('lengths', {}).then(() => {
                      for (const k of ['network', 'inp', 'object', 'edits', 'project']) void qc.invalidateQueries({ queryKey: [k] })
                    }),
                },
                // A review package is a folder of the desktop's files; online the model is already in the browser.
                ...(IS_VIEWER ? [] : [{ id: 'a-share', label: 'Download a review package (.zip) for Saturday-SWMM Online', group: 'Actions', run: () => window.open('/api/projects/package', '_self') }]),
              ],
          { id: 'm-results', label: 'Map: show results', group: 'Actions', run: mode('results') },
          { id: 'm-review', label: 'Map: design checks, cost and flags', group: 'Actions', run: mode('review') },
          // The map's Tools menu: open the map, then start the tool there.
          ...MAP_TOOL_COMMANDS.filter((c) => !(IS_VIEWER && c.id === 'region')).map((c) => ({
            id: `t-${c.id}`,
            label: c.label,
            group: 'Map tools',
            run: () => {
              navigate('/map')
              setTimeout(() => appEvent('map-tool', c.id), 300)
            },
          })),
        ]
      : []
    const general: Cmd[] = [
      { id: 'g-theme', label: 'Switch light / dark theme', group: 'Actions', run: () => appEvent('toggle-theme') },
      { id: 'g-sidebar', label: 'Collapse or expand the sidebar', group: 'Actions', run: () => appEvent('toggle-sidebar') },
      { id: 'g-new-model', label: 'New model…', group: 'Actions', run: openNewModel },
      ...(IS_VIEWER ? [{ id: 'g-ai-request', label: 'Have your AI build a model…', group: 'Actions', run: go('/ai-request') }] : []),
      { id: 'g-select-by', label: 'Select by property (e.g. diameter < 12 in)', group: 'Actions', run: () => { navigate('/map'); setTimeout(() => window.dispatchEvent(new Event('saturday-swmm-select-by')), 300) } },
      { id: 'g-radio', label: 'Radio: play or stop', group: 'Actions', run: () => window.dispatchEvent(new Event('saturday-swmm-radio')) },
      { id: 'g-keys', label: 'Keyboard shortcuts', group: 'Actions', hint: '?', run: () => window.dispatchEvent(new Event('saturday-swmm-shortcuts')) },
    ]
    return [...pages, ...actions, ...general]
  }, [enabled, navigate, qc])

  const elements = useMemo<Cmd[]>(() => {
    const t = q.trim().toLowerCase()
    if (!t || !network.data) return []
    const out: Cmd[] = []
    for (const f of network.data.geojson.features) {
      const id = String(f.properties?.id ?? '')
      const ot = f.properties?.object_type as 'node' | 'link' | 'subcatchment' | undefined
      if (!ot || !['node', 'link', 'subcatchment'].includes(ot) || !id.toLowerCase().includes(t)) continue
      const kind = String(f.properties?.node_kind ?? f.properties?.link_kind ?? 'subcatchment')
      out.push({
        id: `e-${ot}-${id}`,
        label: id,
        hint: kind,
        group: 'Elements',
        run: () => {
          focusOnMap({ object_type: ot, id })
          navigate('/map')
        },
      })
      if (out.length >= 30) break
    }
    // exact matches first
    return out.sort((a, b) => Number(b.label.toLowerCase() === t) - Number(a.label.toLowerCase() === t))
  }, [q, network.data, navigate])

  const t = q.trim().toLowerCase()
  const shown = [...elements, ...commands.filter((c) => !t || c.label.toLowerCase().includes(t) || c.group.toLowerCase().includes(t))]
  const pick = (c: Cmd | undefined) => {
    if (!c) return
    setOpen(false)
    setQ('')
    c.run()
  }
  useEffect(() => setActive(0), [q])
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  let lastGroup = ''
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/40" />
        <DialogPrimitive.Content
          className="fixed left-1/2 top-[14vh] z-[91] w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-elevated shadow-[var(--shadow-panel)] outline-none"
          aria-describedby={undefined}
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="h-4 w-4 text-muted" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActive((a) => Math.min(shown.length - 1, a + 1))
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActive((a) => Math.max(0, a - 1))
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  pick(shown[active])
                }
              }}
              placeholder={enabled ? 'Search pages, actions or element IDs…' : 'Search pages and actions…'}
              className="h-11 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-muted"
              aria-label="Command"
            />
            <kbd className="rounded border border-border px-1.5 text-[10px] text-muted">Esc</kbd>
          </div>
          <ul ref={listRef} className="m-0 max-h-[50vh] list-none overflow-y-auto p-1.5">
            {shown.map((c, i) => {
              const header = c.group !== lastGroup ? c.group : null
              lastGroup = c.group
              return (
                <li key={c.id}>
                  {header && <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-muted">{header}</div>}
                  <button
                    type="button"
                    data-i={i}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(c)}
                    className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]', i === active ? 'bg-accent/15 text-fg' : 'text-fg-soft')}
                  >
                    <span className="min-w-0 flex-1 truncate">{c.label}</span>
                    {c.hint && <span className="text-[11px] capitalize text-muted">{c.hint}</span>}
                  </button>
                </li>
              )
            })}
            {!shown.length && <li className="px-2 py-3 text-[13px] text-muted">Nothing matches “{q}”.</li>}
          </ul>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
