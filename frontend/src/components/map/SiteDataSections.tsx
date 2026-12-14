/**
 * US site data for the model's area, sized for the map's GIS panel:
 * USGS 3DEP elevation, NLCD impervious cover, NLCD land cover (2D roughness)
 * and USDA SSURGO soils.
 * Downloads go to the project's site-data folder; the DEM and soils also
 * become map layers. Clicking a subcatchment in a table selects it on the map.
 * Online, the same requests are answered in the page (viewer/siteData.ts), which
 * downloads from the services itself and keeps the files with the model.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Download, Layers, Mountain, Sprout, Trees, Upload } from 'lucide-react'
import { api, type SiteImpervious, type SiteLandCover, type SiteSoils } from '../../api/client'
import { Button, useToast } from '../ui'
import { refreshAfterEdit } from '../UndoRedo'
import { cn } from '../../lib/cn'
import { IS_VIEWER } from '../../lib/mode'
import { SiteProgressBar, useDemUpload } from './SiteDataOnline'
import { RoughnessPreview } from './RoughnessPreview'

const PARAM_LABEL: Record<string, string> = {
  suction: 'Suction',
  ksat: 'Ksat',
  imd: 'IMD',
  max_rate: 'Max rate',
  min_rate: 'Min rate',
  decay: 'Decay',
  dry_time: 'Dry (d)',
  max_infil: 'Max vol.',
  cn: 'CN',
}

function Section({ id, icon, title, summary, children }: { id: string; icon: ReactNode; title: string; summary?: string; children: ReactNode }) {
  const [open, setOpen] = useState(id === 'imp')
  return (
    <section className="rounded-lg border border-border">
      <button type="button" className="flex w-full items-center gap-2 px-2.5 py-2 text-left" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="text-muted">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-medium text-fg">{title}</span>
          {summary ? <span className="block truncate text-[11px] text-muted">{summary}</span> : null}
        </span>
        <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 text-muted transition-transform', open && 'rotate-90')} aria-hidden />
      </button>
      {open ? <div className="space-y-2 border-t border-border px-2.5 py-2.5 text-[12px]">{children}</div> : null}
    </section>
  )
}

const note = 'm-0 text-[11.5px] leading-relaxed text-muted'

export function SiteDataSections({ onSelectSubcatchment }: { onSelectSubcatchment?: (id: string) => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject })
  const [resPick, setRes] = useState<number | null>(null)
  // Online: how big each cell size would be, so a too-big DEM can't be asked for.
  const sizes = useQuery({ queryKey: ['site-dem-sizes', project.data?.path], queryFn: api.siteDemSizes, enabled: IS_VIEWER, retry: false })
  const sizeOf = (r: number) => sizes.data?.sizes.find((x) => x.resolution_m === r)
  const res = resPick ?? (sizeOf(3)?.ok === false ? (sizes.data?.sizes.find((x) => x.ok)?.resolution_m ?? 3) : 3)
  const tooBig = sizeOf(res)?.ok === false
  const upload = useDemUpload()
  const fail = (title: string) => (e: Error) => toast({ title, description: e.message, tone: 'danger' })

  const dem = useMutation({
    mutationFn: () => api.siteDem(res),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['gis-layers'] })
      toast({ title: 'DEM added to the GIS layers', description: `${r.file} · ${r.width}×${r.height} cells, elevations in ${r.vertical_unit}${r.note ? `. ${r.note}` : ''}`, tone: 'success' })
    },
    onError: fail('Couldn’t get the DEM'),
  })

  const imp = useQuery<SiteImpervious | null>({ queryKey: ['site-impervious', project.data?.path], queryFn: () => api.siteImpervious(false).then((d) => ((d as { available?: boolean }).available === false ? null : d)), retry: false })
  const impDl = useMutation({ mutationFn: () => api.siteImpervious(true), onSuccess: (d) => qc.setQueryData(['site-impervious', project.data?.path], d), onError: fail('Couldn’t get impervious cover') })
  const impApply = useMutation({
    mutationFn: (ids?: string[]) => api.siteImperviousApply(ids),
    onSuccess: (r) => {
      refreshAfterEdit(qc)
      void qc.invalidateQueries({ queryKey: ['site-impervious'] })
      toast({ title: `Updated % impervious for ${r.changed.length} subcatchment${r.changed.length === 1 ? '' : 's'}`, description: 'Ctrl+Z undoes it.', tone: 'success' })
    },
    onError: fail('Couldn’t update the model'),
  })

  const soils = useQuery<SiteSoils | null>({ queryKey: ['site-soils', project.data?.path], queryFn: () => api.siteSoils(false).then((d) => ((d as { available?: boolean }).available === false ? null : d)), retry: false })
  const soilsDl = useMutation({
    mutationFn: () => api.siteSoils(true),
    onSuccess: (d) => {
      qc.setQueryData(['site-soils', project.data?.path], d)
      void qc.invalidateQueries({ queryKey: ['gis-layers'] })
    },
    onError: fail('Couldn’t get SSURGO soils'),
  })
  const soilsApply = useMutation({
    mutationFn: (ids?: string[]) => api.siteSoilsApply(ids),
    onSuccess: (r) => {
      refreshAfterEdit(qc)
      toast({ title: `Updated infiltration for ${r.changed.length} subcatchment${r.changed.length === 1 ? '' : 's'}`, description: 'Ctrl+Z undoes it.', tone: 'success' })
    },
    onError: fail('Couldn’t update the model'),
  })

  // 2D roughness from land cover: only for models with a mesh.
  const twodInfo = useQuery({ queryKey: ['2d-info', project.data?.path], queryFn: api.getTwoDInfo, retry: false })
  // Online the summary also says whether the model has a mesh (inline or a mesh file), with or
  // without 2D results: the page edits the mesh itself, and a desktop run then uses it.
  const lcRaw = useQuery<SiteLandCover & { has_mesh?: boolean }>({
    queryKey: ['site-land-cover', project.data?.path],
    queryFn: () => api.siteLandCover(false),
    enabled: IS_VIEWER || Boolean(twodInfo.data?.has_mesh),
    retry: false,
  })
  const hasMesh = Boolean(twodInfo.data?.has_mesh) || (IS_VIEWER && Boolean(lcRaw.data?.has_mesh))
  const lc = { data: lcRaw.data && lcRaw.data.available !== false ? lcRaw.data : null }
  // Online: the mesh and each cell's land cover, for the preview map.
  const lcCells = useQuery({
    queryKey: ['site-land-cover-cells', project.data?.path, lcRaw.dataUpdatedAt],
    queryFn: async () => (await import('../../viewer/siteData')).landCoverCells(),
    enabled: IS_VIEWER && Boolean(lc.data),
    retry: false,
    staleTime: Infinity,
  })
  const [nEdits, setNEdits] = useState<Record<number, string>>({})
  const lcDl = useMutation({ mutationFn: () => api.siteLandCover(true), onSuccess: (d) => qc.setQueryData(['site-land-cover', project.data?.path], d), onError: fail('Couldn’t get land cover') })
  const lcAfter = (title: string) => {
    void qc.invalidateQueries({ queryKey: ['site-land-cover'] })
    for (const k of ['2d-mesh', '2d-info', '2d-face']) void qc.invalidateQueries({ queryKey: [k] })
    toast({ title, tone: 'success' })
  }
  const lcApply = useMutation({
    mutationFn: (table: Record<string, number>) => api.siteLandCoverApply(table),
    onSuccess: (r) => lcAfter(r.changed ? `Set Manning’s n on ${r.changed.toLocaleString()} cells` : 'No cells changed'),
    onError: fail('Couldn’t update the mesh'),
  })
  const lcUndo = useMutation({ mutationFn: api.siteLandCoverUndo, onSuccess: () => lcAfter('Put back the previous Manning’s n'), onError: fail('Couldn’t put it back') })
  const lcRows = lc.data?.classes ?? []
  const nFor = (r: SiteLandCover['classes'][number]) => nEdits[r.code] ?? (r.suggested_n != null ? String(r.suggested_n) : '')
  const lcTable = () => {
    const t: Record<string, number> = {}
    for (const r of lcRows) {
      const v = Number(nFor(r))
      if (r.code !== 0 && Number.isFinite(v) && v > 0) t[String(r.code)] = v
    }
    return t
  }
  const lcPreviewTable = useMemo(() => {
    const t: Record<string, number> = {}
    for (const r of lcRows) {
      const raw = nEdits[r.code] ?? (r.suggested_n != null ? String(r.suggested_n) : '')
      const v = Number(raw)
      if (r.code !== 0 && raw !== '' && v >= 0.001 && v <= 1) t[String(r.code)] = v
    }
    return t
  }, [lcRows, nEdits])
  const lcNames = useMemo(() => Object.fromEntries(lcRows.map((r) => [r.code, r.name])), [lcRows])
  const lcBad = lcRows.some((r) => {
    const raw = nFor(r)
    if (raw === '') return false
    const v = Number(raw)
    return !(v >= 0.001 && v <= 1)
  })

  const impRows = imp.data?.subcatchments ?? []
  const soilRows = soils.data?.subcatchments ?? []
  const params = soilRows[0] ? Object.keys(soilRows[0].params) : []
  const bigDiffs = impRows.filter((r) => r.current != null && Math.abs(r.nlcd - r.current) >= 10).length
  const idCell = (id: string) =>
    onSelectSubcatchment ? (
      <button type="button" className="font-medium text-fg hover:text-accent-soft hover:underline" title="Select on the map" onClick={() => onSelectSubcatchment(id)}>
        {id}
      </button>
    ) : (
      <span className="font-medium text-fg">{id}</span>
    )

  return (
    <div className="space-y-2">
      <p className={note}>
        Download data for the model’s area from US federal sources and use it to fill the model. United States only;{' '}
        {IS_VIEWER ? 'the files are kept with the model in this browser and go in its project download.' : 'files go in the project’s site-data folder.'}
      </p>

      <Section id="dem" icon={<Mountain className="h-4 w-4" />} title="Elevation" summary="USGS 3DEP, 1 m lidar where flown">
        <p className={note}>Covers the model plus a margin, in the model’s coordinate system and length unit. It’s added to the GIS layers, for 2D meshes, flow paths and rim elevations.</p>
        <div className="flex items-end gap-2">
          <label className="block min-w-0 flex-1 text-[11.5px] font-medium text-fg-soft">
            Cell size
            <select className="field mt-1 w-full" value={res} onChange={(e) => setRes(Number(e.target.value))}>
              {[1, 2, 3, 5, 10, 30].map((r) => {
                const sz = sizeOf(r)
                return (
                  <option key={r} value={r} disabled={sz?.ok === false}>
                    {sz
                      ? `${r} m · ${sz.ok ? `${sz.mb < 1 ? 'under 1' : Math.round(sz.mb)} MB` : 'too big'}`
                      : `${r} m${r === 1 ? ' (lidar areas)' : r === 10 ? ' (1/3 arc-second)' : r === 30 ? ' (1 arc-second)' : ''}`}
                  </option>
                )
              })}
            </select>
          </label>
          <Button size="sm" variant="primary" disabled={dem.isPending || tooBig} onClick={() => dem.mutate()}>
            <Download className="h-3.5 w-3.5" /> {dem.isPending ? 'Downloading…' : 'Get DEM'}
          </Button>
        </div>
        {IS_VIEWER && sizes.data?.sizes.some((x) => !x.ok) ? (
          <p className="m-0 text-[11px] text-muted">The model covers about {sizes.data.area_km2.toLocaleString()} km², so the finest cell sizes are too big to hold in a browser tab.</p>
        ) : null}
        <SiteProgressBar task="dem" />
        {IS_VIEWER ? (
          <div className="flex items-center gap-2 pt-0.5">
            <Button size="sm" variant="outline" disabled={upload.busy} onClick={upload.pick}>
              <Upload className="h-3.5 w-3.5" /> {upload.busy ? 'Reading…' : 'Use my own DEM file…'}
            </Button>
            <span className="text-[11px] text-muted">GeoTIFF, up to 200 MB</span>
            {upload.element}
          </div>
        ) : null}
        <SiteProgressBar task="upload" />
      </Section>

      <Section
        id="imp"
        icon={<Layers className="h-4 w-4" />}
        title="Impervious cover"
        summary={impRows.length ? `NLCD 2021 · ${impRows.length} subcatchments${bigDiffs ? ` · ${bigDiffs} differ by 10+ points` : ''}` : 'NLCD 2021, 30 m'}
      >
        <p className={note}>Percent impervious from the National Land Cover Database, averaged over each subcatchment and shown beside the model’s value.</p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant={impRows.length ? 'outline' : 'primary'} disabled={impDl.isPending} onClick={() => impDl.mutate()}>
            <Download className="h-3.5 w-3.5" /> {impDl.isPending ? 'Downloading…' : impRows.length ? 'Download again' : 'Download NLCD'}
          </Button>
          {impRows.length > 0 && (
            <Button size="sm" variant="primary" disabled={impApply.isPending} onClick={() => impApply.mutate(undefined)}>
              Use for all {impRows.length}
            </Button>
          )}
        </div>
        <SiteProgressBar task="imp" />
        {impRows.length > 0 && (
          <div className="max-h-[42vh] overflow-auto">
            <table className="w-full border-collapse text-[11.5px]">
              <thead className="sticky top-0 bg-elevated">
                <tr className="border-b border-border text-left text-muted">
                  <th className="py-1 pr-2 font-medium">Subcatch.</th>
                  <th className="py-1 pr-2 text-right font-medium">Model %</th>
                  <th className="py-1 pr-2 text-right font-medium">NLCD %</th>
                  <th className="py-1 pr-2 text-right font-medium">Diff.</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {impRows.map((r) => {
                  const d = r.current == null ? null : r.nlcd - r.current
                  return (
                    <tr key={r.id} className="border-b border-border/60" title={`${r.cells} cells of 30 m`}>
                      <td className="py-1 pr-2">{idCell(r.id)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{r.current ?? '—'}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{r.nlcd}</td>
                      <td className={cn('py-1 pr-2 text-right tabular-nums', d != null && Math.abs(d) >= 10 ? 'text-warning' : 'text-muted')}>{d == null ? '—' : `${d > 0 ? '+' : ''}${d.toFixed(1)}`}</td>
                      <td className="py-1 text-right">
                        <button type="button" className="text-accent-soft hover:underline" onClick={() => impApply.mutate([r.id])}>
                          Use
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {impRows.some((r) => r.cells < 4) && <p className="m-0 text-[11px] text-warning">Some subcatchments cover only a few 30 m cells, so their NLCD value is rough.</p>}
      </Section>

      {hasMesh && (
        <Section
          id="lc"
          icon={<Trees className="h-4 w-4" />}
          title="2D roughness from land cover"
          summary={lcRows.length ? `NLCD 2021 · ${lcRows.length} classes on ${(lc.data?.cells ?? 0).toLocaleString()} cells` : 'NLCD 2021 land cover, 30 m'}
        >
          <p className={note}>
            Sets each 2D cell’s Manning’s n from the land cover under its centre, instead of one n for the whole surface. The n values are starting points: change any before you apply
            them. Leave a box empty to keep those cells as they are.
          </p>
          {IS_VIEWER && (
            <p className={note}>
              The new n is written into the model’s 2D mesh here. 2D runs need the desktop app: save the project (.zip) and open it there, and its next run uses these values.
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={lcRows.length ? 'outline' : 'primary'} disabled={lcDl.isPending} onClick={() => lcDl.mutate()}>
              <Download className="h-3.5 w-3.5" /> {lcDl.isPending ? 'Downloading…' : lcRows.length ? 'Download again' : 'Download land cover'}
            </Button>
            {lcRows.length > 0 && (
              <Button size="sm" variant="primary" disabled={lcApply.isPending || lcBad} onClick={() => lcApply.mutate(lcTable())}>
                {lcApply.isPending ? 'Applying…' : 'Apply to the mesh'}
              </Button>
            )}
            {lc.data?.can_undo && (
              <Button size="sm" variant="outline" disabled={lcUndo.isPending} onClick={() => lcUndo.mutate()}>
                Put back the previous n
              </Button>
            )}
          </div>
          {IS_VIEWER && <SiteProgressBar task="lc" />}
          {IS_VIEWER && lcCells.data && <RoughnessPreview cells={lcCells.data} table={lcPreviewTable} names={lcNames} />}
          {lcRows.length > 0 && (
            <div className="max-h-[42vh] overflow-auto">
              <table className="w-full border-collapse text-[11.5px]">
                <thead className="sticky top-0 bg-elevated">
                  <tr className="border-b border-border text-left text-muted">
                    <th className="py-1 pr-2 font-medium">Land cover</th>
                    <th className="py-1 pr-2 text-right font-medium">Area</th>
                    <th className="py-1 pr-2 text-right font-medium" title="Median n of these cells now">Now</th>
                    <th className="py-1 text-right font-medium">New n</th>
                  </tr>
                </thead>
                <tbody>
                  {lcRows.map((r) => (
                    <tr key={r.code} className="border-b border-border/60" title={`${r.cells.toLocaleString()} cells, NLCD class ${r.code}`}>
                      <td className="py-1 pr-2 text-fg-soft">{r.name}</td>
                      <td className="py-1 pr-2 text-right tabular-nums text-muted">{r.area_pct}%</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{r.current_n}</td>
                      <td className="py-1 text-right">
                        {r.code === 0 ? (
                          <span className="text-muted">kept</span>
                        ) : (
                          <input
                            aria-label={`Manning’s n for ${r.name}`}
                            inputMode="decimal"
                            className={cn('field w-16 py-0.5 text-right tabular-nums', (() => { const raw = nFor(r); const v = Number(raw); return raw !== '' && !(v >= 0.001 && v <= 1) ? 'border-danger' : '' })())}
                            value={nFor(r)}
                            onChange={(e) => setNEdits((m) => ({ ...m, [r.code]: e.target.value }))}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="m-0 mt-1.5 text-[11px] text-muted">
                Developed classes start rough (0.05 to 0.08) because buildings and walls slow the water where the mesh doesn’t draw them; use about 0.015 to 0.02 if your mesh carves out
                the buildings and only streets are left. Run the model again to see the change.
              </p>
            </div>
          )}
        </Section>
      )}

      <Section
        id="soils"
        icon={<Sprout className="h-4 w-4" />}
        title="Soils"
        summary={soilRows.length ? `SSURGO · ${soils.data?.method ?? ''} parameters for ${soilRows.length} subcatchments` : 'USDA SSURGO, hydrologic soil groups'}
      >
        <p className={note}>
          Soil groups and surface Ksat from NRCS Soil Data Access, added to the GIS layers and area-weighted into {soils.data?.method ?? 'the model’s infiltration'} parameters (Rawls et al. 1983,
          the SWMM manual, or TR-55 curve numbers). Dual groups such as B/D use the undrained group.
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant={soilRows.length ? 'outline' : 'primary'} disabled={soilsDl.isPending} onClick={() => soilsDl.mutate()}>
            <Download className="h-3.5 w-3.5" /> {soilsDl.isPending ? 'Downloading…' : soilRows.length ? 'Download again' : 'Download SSURGO'}
          </Button>
          {soilRows.length > 0 && (
            <Button size="sm" variant="primary" disabled={soilsApply.isPending} onClick={() => soilsApply.mutate(undefined)}>
              Use for all {soilRows.length}
            </Button>
          )}
        </div>
        <SiteProgressBar task="soils" />
        {soilRows.length > 0 && (
          <div className="max-h-[42vh] overflow-auto">
            <table className="w-full border-collapse text-[11.5px]">
              <thead className="sticky top-0 bg-elevated">
                <tr className="border-b border-border text-left text-muted">
                  <th className="py-1 pr-2 font-medium">Subcatch.</th>
                  <th className="py-1 pr-2 font-medium">Groups</th>
                  {params.map((p) => (
                    <th key={p} className="whitespace-nowrap py-1 pr-2 text-right font-medium">
                      {PARAM_LABEL[p] ?? p}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {soilRows.map((r) => (
                  <tr key={r.id} className="border-b border-border/60" title={`${r.covered_pct}% has a mapped soil group`}>
                    <td className="py-1 pr-2">{idCell(r.id)}</td>
                    <td className={cn('whitespace-nowrap py-1 pr-2', r.covered_pct < 90 ? 'text-warning' : 'text-fg-soft')}>
                      {Object.entries(r.hsg_share)
                        .map(([g, p]) => `${g} ${p}%`)
                        .join(', ')}
                    </td>
                    {params.map((p) => (
                      <td key={p} className="py-1 pr-2 text-right tabular-nums">
                        {r.params[p] ?? '—'}
                      </td>
                    ))}
                    <td className="py-1 text-right">
                      <button type="button" className="text-accent-soft hover:underline" onClick={() => soilsApply.mutate([r.id])}>
                        Use
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="m-0 mt-1.5 text-[11px] text-muted">Units: {soils.data?.units}. Groups in amber cover under 90 % of the subcatchment; urban land often has no mapped group.</p>
          </div>
        )}
      </Section>
    </div>
  )
}
