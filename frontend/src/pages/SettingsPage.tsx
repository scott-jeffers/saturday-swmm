import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ClimatologyPanel } from '../components/ClimatologyPanel'
import { IS_VIEWER } from '../lib/mode'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { DesktopOnly } from '../components/DesktopOnly'
import { CalendarDays, Cpu, FileText, Grid3x3, Map as MapIcon, Palette, Settings2, Thermometer, Timer, Waves } from 'lucide-react'
import { cn } from '../lib/cn'
import { sideItemClass } from '../components/AppLifecycle'
import { ViewHeader } from '../components/storm/RainParts'
import { api, type TwoDBoundaryItem } from '../api/client'
import { EnginePanel } from '../components/EnginePanel'
import { SimOptionsPanel } from '../components/SimOptionsPanel'
import { setPref, usePref } from '../lib/prefs'
import { setFlowLengthPref, useFlowLengthPref } from '../lib/flowLength'
import { LANGUAGES } from '../lib/i18n'
import { Button, Panel, Switch, useToast } from '../components/ui'
import { ManualLink } from '../components/ManualLink'
import { MANUAL } from '../lib/manual'
import {
  clearMeshAoi,
  getMeshSettings,
  patchMeshSettings,
  subscribeMeshSettings,
} from '../lib/meshSettingsStore'
import {
  getLiveRendering,
  setLiveRendering,
  subscribeLiveRendering,
} from '../lib/liveRenderingStore'

/** One section at a time, picked from the list on the left (like Rainfall). */
const SETTINGS_SECTIONS: { id: string; label: string; group: string; icon: typeof Settings2; desktop?: boolean; blurb: string }[] = [
  { id: 's-general', label: 'General', group: 'In the model', icon: Settings2, blurb: 'Units, infiltration and routing models, and which processes run.' },
  { id: 's-dates', label: 'Dates', group: 'In the model', icon: CalendarDays, blurb: 'When the run starts, when reporting starts and when it ends.' },
  { id: 's-steps', label: 'Time steps', group: 'In the model', icon: Timer, blurb: 'How often SWMM computes runoff and routing, and reports results.' },
  { id: 's-dynwave', label: 'Dynamic wave', group: 'In the model', icon: Waves, blurb: 'Solver settings for Dynamic wave routing.' },
  { id: 's-report', label: 'Reporting and files', group: 'In the model', icon: FileText, blurb: 'What the text report lists, and hotstart or interface files.' },
  { id: 's-climate', label: 'Climate', group: 'In the model', icon: Thermometer, blurb: 'Temperature, evaporation, wind and snowmelt.' },
  { id: 's-engine', label: 'Engine', group: 'Engine and 2D', icon: Cpu, desktop: true, blurb: 'Which engine runs the model.' },
  { id: 's-2d', label: '2D solver', group: 'Engine and 2D', icon: Grid3x3, desktop: true, blurb: 'Written to [2D_OPTIONS]. Does not rebuild the mesh.' },
  { id: 's-bc', label: '2D boundaries', group: 'Engine and 2D', icon: Grid3x3, desktop: true, blurb: 'Where water can leave the 2D surface.' },
  { id: 's-mesh', label: '2D meshing', group: 'Engine and 2D', icon: Grid3x3, desktop: true, blurb: 'How the surface mesh is built, with HydroCouple MeshKit. Draw the mesh area on the Map.' },
  { id: 's-app', label: 'Preferences', group: 'App', icon: Palette, blurb: 'Theme, language, subcatchment flow length and what the map shows while a run goes.' },
]
/** Old links (#s-swmm, #s-all) go to General. */
const sectionOf = (hash: string, ids: string[]) => {
  const id = hash.replace(/^#/, '')
  if (id === 's-swmm' || id === 's-all') return 's-general'
  return ids.includes(id) ? id : 's-general'
}

function SettingsNav({ sections, value, onChange }: { sections: typeof SETTINGS_SECTIONS; value: string; onChange: (id: string) => void }) {
  const item = (x: (typeof SETTINGS_SECTIONS)[number], compact = false) => {
    const Icon = x.icon
    const on = x.id === value
    return (
      <button key={x.id} type="button" aria-current={on ? 'page' : undefined} onClick={() => onChange(x.id)} className={cn(sideItemClass(true, on), compact && 'w-auto shrink-0')}>
        {on && !compact && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
        <Icon className="h-4 w-4 shrink-0 text-ic-tools" strokeWidth={on ? 2.2 : 1.9} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">{x.label}</span>
      </button>
    )
  }
  const groups = [...new Set(sections.map((x) => x.group))]
  return (
    <>
      <nav aria-label="Simulation options" className="print-hidden hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-elevated px-2 py-3 md:flex">
        {groups.map((g, i) => (
          <div key={g} className="flex flex-col gap-0.5">
            <div className={cn('px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted', i > 0 && 'pt-4')}>{g}</div>
            {sections.filter((x) => x.group === g).map((x) => item(x))}
          </div>
        ))}
      </nav>
      <nav aria-label="Simulation options" className="print-hidden flex gap-1 overflow-x-auto border-b border-border bg-elevated px-3 py-1.5 md:hidden">
        {sections.map((x) => item(x, true))}
      </nav>
    </>
  )
}

export function SettingsPage({ projectPath }: { projectPath: string }) {
  // /settings#s-climate (from Rainfall) opens on that section.
  const sections = SETTINGS_SECTIONS.filter((x) => !(IS_VIEWER && x.desktop))
  const ids = sections.map((x) => x.id)
  const [sec, setSecState] = useState(() => sectionOf(window.location.hash, ids))
  const setSec = (id: string) => {
    setSecState(id)
    window.history.replaceState(window.history.state, '', `#${id}`)
  }
  // A link to /settings#s-climate while the page is open switches section too.
  useEffect(() => {
    const on = () => setSecState(sectionOf(window.location.hash, SETTINGS_SECTIONS.filter((x) => !(IS_VIEWER && x.desktop)).map((x) => x.id)))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const secMeta = sections.find((x) => x.id === sec) ?? sections[0]!
  const language = usePref('language', 'en')
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const themePref = usePref('theme', 'light')
  const showRadio = usePref('show-radio', '')
  const flowLength = useFlowLengthPref()
  const mesh = useSyncExternalStore(subscribeMeshSettings, getMeshSettings, getMeshSettings)
  const liveRendering = useSyncExternalStore(
    subscribeLiveRendering,
    getLiveRendering,
    getLiveRendering,
  )

  const [report2d, setReport2d] = useState(true)
  const [dryDepth, setDryDepth] = useState('0.001')
  const [maxTs, setMaxTs] = useState('5')
  const [minTs, setMinTs] = useState('0.001')
  const [relTol, setRelTol] = useState('0.001')
  const [absTol, setAbsTol] = useState('0.00001')
  /** Optional bed slope for NORMAL_FLOW BCs (blank = engine auto from mesh). */
  const [normalBcSlope, setNormalBcSlope] = useState('')
  const [pendingNormalBcItems, setPendingNormalBcItems] = useState<TwoDBoundaryItem[] | null>(
    null,
  )

  const twodOpts = useQuery({
    queryKey: ['2d-options'],
    queryFn: api.getTwoDOptions,
    retry: false,
  })

  const twodInfo = useQuery({
    queryKey: ['2d-info', projectPath],
    queryFn: api.getTwoDInfo,
    retry: false,
  })

  const twodBoundaries = useQuery({
    queryKey: ['2d-boundaries', projectPath],
    queryFn: () => api.getTwoDBoundaries(),
    enabled: Boolean(twodInfo.data?.has_mesh),
    retry: false,
  })

  const gisLayers = useQuery({
    queryKey: ['gis-layers', projectPath],
    queryFn: api.listGisLayers,
  })

  const demLayers = useMemo(
    () => (gisLayers.data?.layers ?? []).filter((l) => l.type === 'dem'),
    [gisLayers.data?.layers],
  )

  useEffect(() => {
    if (!twodOpts.data) return
    const d = twodOpts.data.defaults
    setReport2d(Boolean(twodOpts.data.report_2d))
    setDryDepth(String(twodOpts.data.dry_depth ?? d?.dry_depth ?? 0.001))
    setMaxTs(String(twodOpts.data.max_timestep ?? d?.max_timestep ?? 10))
    setMinTs(String(twodOpts.data.min_timestep ?? d?.min_timestep ?? 0.001))
    setRelTol(String(twodOpts.data.rel_tolerance ?? d?.rel_tolerance ?? 0.005))
    setAbsTol(String(twodOpts.data.abs_tolerance ?? d?.abs_tolerance ?? 0.0001))
  }, [twodOpts.data])

  useEffect(() => {
    if (!mesh.demId && demLayers.length > 0) {
      patchMeshSettings({ demId: demLayers[0].id })
    }
  }, [demLayers, mesh.demId])

  const save2d = useMutation({
    mutationFn: () =>
      api.setTwoDOptions({
        report_2d: report2d,
        dry_depth: Number(dryDepth),
        max_timestep: Number(maxTs),
        min_timestep: Number(minTs),
        rel_tolerance: Number(relTol),
        abs_tolerance: Number(absTol),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['2d-options'] })
      void queryClient.invalidateQueries({ queryKey: ['2d-info'] })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      toast({ title: '2D solver options saved', tone: 'success' })
    },
    onError: (err) =>
      toast({ title: 'Save failed', description: (err as Error).message, tone: 'danger' }),
  })

  const saveBoundaries = useMutation({
    mutationFn: (items: TwoDBoundaryItem[]) =>
      api.writeTwoDBoundaries({ items, write_defaults: false }),
    onSuccess: (_res, items) => {
      setPendingNormalBcItems(null)
      void queryClient.invalidateQueries({ queryKey: ['2d-boundaries'] })
      void queryClient.invalidateQueries({ queryKey: ['2d-info'] })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      toast({
        title: 'Boundary conditions saved',
        description: `${items.length.toLocaleString()} edges written as Normal flow`,
        tone: 'success',
      })
    },
    onError: (err) =>
      toast({
        title: 'Could not save boundaries',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  const renumberBoundaries = useMutation({
    mutationFn: api.renumberTwoDBoundaries,
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['2d-boundaries'] })
      void queryClient.invalidateQueries({ queryKey: ['2d-info'] })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      toast({
        title: 'Boundary edges renumbered',
        description: `${res.rows.toLocaleString()} rows now sit on the edges they were drawn on.`,
        tone: 'success',
      })
    },
    onError: (err) =>
      toast({
        title: 'Could not renumber boundaries',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  const buildAllNormalFlowItems = (): TwoDBoundaryItem[] => {
    const features = twodBoundaries.data?.geojson?.features
    if (!features?.length) {
      throw new Error('No open mesh boundary edges found. Generate a 2D mesh first.')
    }
    const slopeRaw = normalBcSlope.trim()
    let param1: number | null = null
    if (slopeRaw !== '') {
      const n = Number(slopeRaw)
      if (!Number.isFinite(n) || n < 0) {
        throw new Error('Bed slope must be a non-negative number (or leave blank for auto).')
      }
      param1 = n
    }
    return features.map((f) => {
      const p = f.properties ?? {}
      return {
        triangle_index: Number(p.triangle_index),
        edge: Number(p.edge),
        bc_type: 'NORMAL_FLOW',
        param1,
        param2: null,
        group: null,
      }
    })
  }

  /** Vector layers that can guide the mesh: lines (streets, curbs) and polygon outlines (buildings, walls). */
  const breaklineLayers = useMemo(
    () =>
      (gisLayers.data?.layers ?? []).filter(
        (l) => l.type === 'vector' && (l.geometry_types ?? []).some((g) => /LineString|Polygon/.test(g)),
      ),
    [gisLayers.data?.layers],
  )

  const meshRequest = () => {
    if (!mesh.aoiPolygon || mesh.aoiPolygon.length < 3) {
      throw new Error('Draw a polygon AOI on the Map first (grid tool)')
    }
    return {
      polygon: mesh.aoiPolygon,
      cell_size: mesh.cellSize,
      min_cell_size: mesh.minCellSize,
      terrain_tolerance: mesh.terrainTolerance,
      follow_channels: mesh.followChannels,
      pin_nodes: mesh.pinNodes,
      breakline_layer_ids: mesh.breaklineLayerIds.filter((id) => breaklineLayers.some((l) => l.id === id)),
      dem_layer_id: mesh.demId || null,
      mannings_n: mesh.mannings,
    }
  }

  const previewMesh = useMutation({
    mutationFn: () => api.previewTwoDMesh(meshRequest()),
    onSuccess: (data) => {
      patchMeshSettings({ preview: data })
      toast({
        title: 'Mesh preview',
        description:
          `${data.counts.triangles.toLocaleString()} triangles` +
          (data.counts.nodes_on_mesh ? `, ${data.counts.nodes_on_mesh} nodes on the mesh` : ''),
        tone: 'success',
      })
    },
    onError: (err) =>
      toast({ title: 'Preview failed', description: (err as Error).message, tone: 'danger' }),
  })

  const generateMesh = useMutation({
    mutationFn: () => api.generateTwoDMesh({ ...meshRequest(), replace: true }),
    onSuccess: (data) => {
      patchMeshSettings({ preview: null })
      void queryClient.invalidateQueries({ queryKey: ['2d-info'] })
      void queryClient.invalidateQueries({ queryKey: ['2d-mesh'] })
      void queryClient.invalidateQueries({ queryKey: ['2d-options'] })
      void queryClient.invalidateQueries({ queryKey: ['network'] })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      void queryClient.invalidateQueries({ queryKey: ['project'] })
      toast({
        title: '2D mesh written to INP',
        description: `${Number(data.info.triangle_count).toLocaleString()} triangles`,
        tone: 'success',
      })
    },
    onError: (err) =>
      toast({ title: 'Generate failed', description: (err as Error).message, tone: 'danger' }),
  })

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <SettingsNav sections={sections} value={sec} onChange={setSec} />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto" id="settings-scroll">
      {/* Only the picked section shows. */}
      <style>{`#settings-body [id^="s-"]:not(#${sec}){display:none}`}</style>
      <div className="mx-auto max-w-6xl px-5 pb-10 pt-5 sm:px-6">
        <ViewHeader title={secMeta.label} actions={<ManualLink href={MANUAL.running}>In the manual</ManualLink>}>
          {secMeta.blurb}
        </ViewHeader>
          <div id="settings-body" className="flex min-w-0 flex-col gap-4">
        <div id="s-engine" className="scroll-mt-4">
        {/* Online, EPA SWMM 5.2 runs in the browser; choosing and updating engines is the desktop's. */}
        <DesktopOnly block what="Choosing the engine">
          <EnginePanel projectPath={projectPath} />
        </DesktopOnly>
        </div>


        <SimOptionsPanel section={sec.replace(/^s-/, '')} />

        <ClimatologyPanel id="s-climate" className="scroll-mt-4" />

        {/* 2D surface flow runs with OpenSWMM 6, which needs the desktop app. */}
        <DesktopOnly block what="2D surface flow" className={IS_VIEWER ? 'hidden' : undefined}>
        <div className={cn('flex flex-col gap-4', !['s-2d', 's-bc', 's-mesh'].includes(sec) && 'hidden')}>
        <Panel id="s-2d" className="scroll-mt-4">
          <p className="mb-3 text-[11px] text-muted">
            {twodOpts.data?.has_mesh
              ? ` Output: ${twodOpts.data.output_file ?? '—'}`
              : ' No mesh in INP yet.'}{' '}
            Length unit:{' '}
            <span className="text-fg-soft">
              {twodOpts.data?.length_unit ?? 'm'}
              {twodOpts.data?.flow_units ? ` (FLOW_UNITS ${twodOpts.data.flow_units})` : ''}
            </span>
            . Defaults favor faster runtimes.
          </p>
          <label className="mb-4 flex items-center justify-between gap-4 text-[13px] font-medium text-fg">
            <span>Report 2D (HDF5)</span>
            <Switch checked={report2d} onCheckedChange={setReport2d} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] font-medium text-fg-soft">
              Dry depth ({twodOpts.data?.length_unit ?? 'm'})
              <input
                type="number"
                step="any"
                className="field mt-1.5 block w-full"
                value={dryDepth}
                onChange={(e) => setDryDepth(e.target.value)}
              />
            </label>
            <label className="block text-[12px] font-medium text-fg-soft">
              Max timestep (s)
              <input
                type="number"
                step="any"
                className="field mt-1.5 block w-full"
                value={maxTs}
                onChange={(e) => setMaxTs(e.target.value)}
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={save2d.isPending}
              onClick={() => save2d.mutate()}
            >
              {save2d.isPending ? 'Saving…' : 'Apply to INP'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!twodOpts.data?.defaults || save2d.isPending}
              onClick={() => {
                const d = twodOpts.data?.defaults
                if (!d) return
                setReport2d(Boolean(d.report_2d))
                setDryDepth(String(d.dry_depth))
                setMaxTs(String(d.max_timestep))
                setMinTs(String(d.min_timestep))
                setRelTol(String(d.rel_tolerance))
                setAbsTol(String(d.abs_tolerance))
              }}
            >
              Reset to fast defaults
            </Button>
          </div>
        </Panel>

        <Panel id="s-bc" className="scroll-mt-4">
          <p className="mb-3 text-[11px] text-muted">
            Set every open mesh edge to <span className="text-fg-soft">Normal flow</span> (water
            leaves following bed slope). OpenSWMM does <span className="text-fg-soft">not</span>{' '}
            take Manning&apos;s n on the boundary — n lives on mesh triangles. Param1 is optional
            bed slope; leave blank to auto-compute from the mesh DEM/geometry.
            {twodInfo.data?.has_mesh
              ? ` ${(
                  twodBoundaries.data?.count ??
                  twodInfo.data.boundary_edge_count ??
                  0
                ).toLocaleString()} open edges.`
              : ' No mesh yet — generate one under 2D meshing first.'}
          </p>
          {twodInfo.data?.legacy_edge_numbering && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] text-fg-soft">
              <span className="min-w-0 flex-1">
                These boundary conditions were saved with an older edge numbering, so OpenSWMM
                reads most of them as other sides of their triangles and the mesh edge stays a
                wall. Renumber them to put each one back on the edge it was drawn on.
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={renumberBoundaries.isPending}
                onClick={() => renumberBoundaries.mutate()}
              >
                {renumberBoundaries.isPending ? 'Fixing…' : 'Fix edge numbering'}
              </Button>
            </div>
          )}
          <label className="mb-3 block text-[12px] font-medium text-fg-soft">
            Bed slope for Normal flow (optional)
            <input
              type="number"
              step="any"
              min={0}
              className="field mt-1.5 block w-full"
              value={normalBcSlope}
              onChange={(e) => setNormalBcSlope(e.target.value)}
              placeholder="blank = auto from mesh"
              disabled={!twodInfo.data?.has_mesh}
            />
          </label>
          {pendingNormalBcItems && (
            <p className="mb-2 text-[11px] text-accent-soft">
              Ready to save: {pendingNormalBcItems.length.toLocaleString()} edges → Normal flow
              {normalBcSlope.trim()
                ? ` (slope ${normalBcSlope.trim()})`
                : ' (auto slope)'}
              . Click Save to write the INP.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={
                !twodInfo.data?.has_mesh ||
                twodBoundaries.isLoading ||
                !(twodBoundaries.data?.geojson?.features?.length)
              }
              onClick={() => {
                try {
                  const items = buildAllNormalFlowItems()
                  setPendingNormalBcItems(items)
                  toast({
                    title: 'All edges set to Normal flow',
                    description: `${items.length.toLocaleString()} edges staged — click Save to write the INP.`,
                    tone: 'success',
                  })
                } catch (err) {
                  toast({
                    title: 'Could not set boundaries',
                    description: (err as Error).message,
                    tone: 'danger',
                  })
                }
              }}
            >
              Set all to Normal flow
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!pendingNormalBcItems?.length || saveBoundaries.isPending}
              onClick={() => {
                if (!pendingNormalBcItems?.length) return
                saveBoundaries.mutate(pendingNormalBcItems)
              }}
            >
              {saveBoundaries.isPending ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </Panel>

        <Panel id="s-mesh" className="scroll-mt-4">
          <p className="mb-3 text-[11px] text-muted">
            <MapIcon className="mr-1 inline h-3 w-3" />
            Use the map grid tool to draw an AOI, then Preview / Apply here.
            {mesh.aoiPolygon
              ? ` AOI ready (${mesh.aoiPolygon.length} vertices).`
              : ' No AOI yet.'}
          </p>
          {demLayers.length === 0 ? (
            <p className="text-[11px] text-muted">
              Add a DEM under Map → Background GIS before generating a mesh.
            </p>
          ) : (
            <div className="space-y-2 text-sm">
              <label className="block text-[11px] text-muted">
                DEM
                <select
                  className="field mt-1 h-7 text-[12px]"
                  value={mesh.demId}
                  onChange={(e) => patchMeshSettings({ demId: e.target.value })}
                >
                  {demLayers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[11px] text-muted">
                  Largest cell
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    className="field mt-1 h-7 text-[12px]"
                    value={mesh.cellSize}
                    onChange={(e) => patchMeshSettings({ cellSize: Number(e.target.value) || 1 })}
                  />
                </label>
                <label className="block text-[11px] text-muted">
                  Smallest cell
                  <input
                    type="number"
                    min={0.1}
                    step={0.5}
                    className="field mt-1 h-7 text-[12px]"
                    placeholder={String(mesh.cellSize / 2)}
                    value={mesh.minCellSize ?? ''}
                    onChange={(e) =>
                      patchMeshSettings({ minCellSize: e.target.value === '' ? null : Number(e.target.value) || null })
                    }
                  />
                </label>
              </div>
              <p className="text-[10px] text-muted">
                Cells are smallest along creeks and break lines and grow to the largest size on open ground.
              </p>
              <label className="block text-[11px] text-muted">
                Terrain tolerance ({twodOpts.data?.length_unit ?? 'm'})
                <input
                  type="number"
                  min={0}
                  step={0.05}
                  className="field mt-1 h-7 text-[12px]"
                  placeholder={twodOpts.data?.length_unit === 'ft' ? '0.33' : '0.1'}
                  value={mesh.terrainTolerance ?? ''}
                  onChange={(e) =>
                    patchMeshSettings({ terrainTolerance: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0) })
                  }
                />
                <span className="mt-0.5 block text-[10px]">
                  Cells shrink where the ground departs from the mesh by more than this. 0 ignores the terrain.
                </span>
              </label>
              <label className="flex items-center justify-between gap-3 text-[12px] text-fg">
                <span>
                  Follow creeks and channels
                  <span className="block text-[10px] text-muted">Cell edges run along open-channel links.</span>
                </span>
                <Switch checked={mesh.followChannels} onCheckedChange={(v) => patchMeshSettings({ followChannels: v })} />
              </label>
              <label className="flex items-center justify-between gap-3 text-[12px] text-fg">
                <span>
                  Manholes on the mesh
                  <span className="block text-[10px] text-muted">A vertex at each junction, coupled to the surface.</span>
                </span>
                <Switch checked={mesh.pinNodes} onCheckedChange={(v) => patchMeshSettings({ pinNodes: v })} />
              </label>
              {breaklineLayers.length > 0 && (
                <fieldset className="text-[11px] text-muted">
                  <legend className="mb-1">Also follow lines from</legend>
                  {breaklineLayers.map((l) => (
                    <label key={l.id} className="flex items-center gap-2 text-[12px] text-fg">
                      <input
                        type="checkbox"
                        checked={mesh.breaklineLayerIds.includes(l.id)}
                        onChange={(e) =>
                          patchMeshSettings({
                            breaklineLayerIds: e.target.checked
                              ? [...mesh.breaklineLayerIds, l.id]
                              : mesh.breaklineLayerIds.filter((id) => id !== l.id),
                          })
                        }
                      />
                      <span className="truncate">{l.name}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              <label className="block text-[11px] text-muted">
                Manning&apos;s n
                <input
                  type="number"
                  min={0.001}
                  step={0.001}
                  className="field mt-1 h-7 text-[12px]"
                  value={mesh.mannings}
                  onChange={(e) =>
                    patchMeshSettings({ mannings: Number(e.target.value) || 0.03 })
                  }
                />
              </label>
              {mesh.preview && (
                <p className="text-[11px] text-muted">
                  Preview: {mesh.preview.counts.triangles.toLocaleString()} triangles
                  {mesh.preview.sizes?.smallest != null && mesh.preview.sizes?.largest != null
                    ? `, ${mesh.preview.sizes.smallest.toFixed(1)} to ${mesh.preview.sizes.largest.toFixed(1)} across`
                    : ''}
                  {mesh.preview.counts.nodes_on_mesh ? `, ${mesh.preview.counts.nodes_on_mesh} nodes on the mesh` : ''}
                  {mesh.preview.mesher ? ` · ${mesh.preview.mesher}` : ''}
                </p>
              )}
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  disabled={!mesh.aoiPolygon || previewMesh.isPending}
                  onClick={() => previewMesh.mutate()}
                >
                  Preview
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  className="flex-1"
                  disabled={!mesh.aoiPolygon || generateMesh.isPending}
                  onClick={() => {
                    if (twodInfo.data?.has_mesh) {
                      const ok = window.confirm(
                        'Replace the existing 2D mesh in the INP file?',
                      )
                      if (!ok) return
                    }
                    generateMesh.mutate()
                  }}
                >
                  Apply
                </Button>
              </div>
              {(mesh.preview || mesh.aoiPolygon || mesh.aoiDraft.length > 0) && (
                <Button size="sm" variant="outline" className="w-full" onClick={() => clearMeshAoi()}>
                  Clear preview / AOI
                </Button>
              )}
              {mesh.preview?.warnings?.length ? (
                <p className="text-[10px] text-amber-700 dark:text-amber-400">
                  {mesh.preview.warnings.join(' · ')}
                </p>
              ) : null}
            </div>
          )}
        </Panel>
        </div>
        </DesktopOnly>
        <Panel id="s-app" className="scroll-mt-4">
          <label className="mb-4 flex items-center justify-between gap-4 text-[13px] font-medium text-fg">
            <span className="pr-2">
              Live rendering while running
              <span className="mt-0.5 block text-[12px] font-normal text-muted">Paint the map as the solver runs. Slower.</span>
            </span>
            <Switch checked={liveRendering} onCheckedChange={setLiveRendering} />
          </label>
          <label className="mb-4 flex items-center justify-between gap-4 text-[13px] font-medium text-fg">
            <span className="pr-2">
              Subcatchment flow length instead of width
              <span className="mt-0.5 block text-[12px] font-normal text-muted">Edit overland flow length (area ÷ width) in the inspector and table. The INP file still stores Width.</span>
            </span>
            <Switch checked={flowLength} onCheckedChange={setFlowLengthPref} />
          </label>
          <label className="mb-4 flex items-center justify-between gap-4 text-[13px] font-medium text-fg">
            <span>
              Radio in the sidebar
              <span className="mt-0.5 block text-[12px] font-normal text-muted">Background music while you model. Also in search (Ctrl K) as “Radio”.</span>
            </span>
            <Switch checked={showRadio === '1'} onCheckedChange={(v) => setPref('show-radio', v ? '1' : '')} />
          </label>
          <label className="mb-4 flex items-center justify-between gap-4 text-[13px] font-medium text-fg">
            <span>
              Language
              <span className="mt-0.5 block text-[12px] font-normal text-muted">Navigation and main controls. Model data and SWMM terms stay as they are.</span>
            </span>
            <select value={language} onChange={(e) => setPref('language', e.target.value)} className="field w-40">
              {LANGUAGES.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="mb-4 flex items-center justify-between gap-4 text-[13px] font-medium text-fg">
            <span>Theme</span>
            <select
              value={themePref}
              onChange={(e) => setPref('theme', e.target.value)}
              className="field w-40"
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="system">Match my system</option>
            </select>
          </label>
        </Panel>
          </div>
        </div>
      </div>
    </div>
  )
}
