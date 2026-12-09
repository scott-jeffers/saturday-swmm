/**
 * Add a vector layer's features to the model: points as junctions, outfalls or storage units,
 * lines as conduits (ends snapped to nodes), polygons as subcatchments. Fields map onto SWMM
 * attributes; the whole import is one edit, so one Undo takes it back.
 */
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Feature, FeatureCollection, Position } from 'geojson'
import { api, type GisLayer, type ImportFeaturesResult } from '../../api/client'
import { Button, Dialog, DialogContent, useToast } from '../ui'
import { ensureCrs, wgs84ToProject } from '../../lib/projection'
import { invalidateProjectQueries } from '../../lib/projectQueries'
import { isUsUnits } from '../../lib/graphs'

type Kind = 'junction' | 'outfall' | 'storage' | 'conduit' | 'subcatchment'
type Target = { key: string; label: string; guess: RegExp; numeric?: boolean; hint?: string }

const TARGETS: Record<'node' | 'conduit' | 'subcatchment', Target[]> = {
  node: [
    { key: 'id', label: 'Name', guess: /^(id|name|facility_?id|asset_?id|mh_?id|node_?id|structure_?id|label|uid)$/i },
    { key: 'elevation', label: 'Invert elevation', guess: /invert|inv_?el|^inv$|bottom_?el/i, numeric: true },
    { key: 'rim', label: 'Rim elevation', guess: /rim|ground|cover_?el|top_?el|surface_?el/i, numeric: true, hint: 'Gives max depth as rim − invert' },
    { key: 'max_depth', label: 'Max depth', guess: /^(depth|max_?depth|mh_?depth)$/i, numeric: true },
  ],
  conduit: [
    { key: 'id', label: 'Name', guess: /^(id|name|facility_?id|asset_?id|pipe_?id|link_?id|label|uid)$/i },
    { key: 'from', label: 'From node', guess: /^(from|from_?node|us_?node|up_?node|start_?node|fnode|us_?mh)$/i, hint: 'Else the nearest node to the line’s start' },
    { key: 'to', label: 'To node', guess: /^(to|to_?node|ds_?node|dn_?node|end_?node|tnode|ds_?mh)$/i },
    { key: 'diameter', label: 'Diameter', guess: /diam|^dia$|^size$|pipe_?size/i, numeric: true },
    { key: 'in_invert', label: 'Upstream invert', guess: /(us|up|start|from|in)_?inv|inv_?(us|up|start|in)|^inv_?1$/i, numeric: true },
    { key: 'out_invert', label: 'Downstream invert', guess: /(ds|dn|down|end|to|out)_?inv|inv_?(ds|dn|down|end|out)|^inv_?2$/i, numeric: true },
    { key: 'roughness', label: 'Roughness (n)', guess: /rough|manning|^n$/i, numeric: true },
    { key: 'length', label: 'Length', guess: /^(length|len|pipe_?len|shape_?len)$/i, numeric: true, hint: 'Else measured along the line' },
  ],
  subcatchment: [
    { key: 'id', label: 'Name', guess: /^(id|name|parcel_?id|sub_?id|label|uid)$/i },
    { key: 'outlet', label: 'Outlet node', guess: /outlet|outfall|drains?_?to/i, hint: 'Else the node nearest its middle' },
    { key: 'pct_imperv', label: '% impervious', guess: /imperv|imp_?pct|pct_?imp/i, numeric: true },
    { key: 'slope', label: '% slope', guess: /slope/i, numeric: true },
    { key: 'width', label: 'Width', guess: /^width$/i, numeric: true },
  ],
}
const KIND_LABEL: Record<Kind, string> = { junction: 'Junctions', outfall: 'Outfalls', storage: 'Storage units', conduit: 'Conduits', subcatchment: 'Subcatchments' }

function family(fc: FeatureCollection | undefined): 'point' | 'line' | 'polygon' | null {
  const n = { point: 0, line: 0, polygon: 0 }
  for (const f of fc?.features ?? []) {
    const t = f.geometry?.type ?? ''
    if (/Point/.test(t)) n.point++
    else if (/LineString/.test(t)) n.line++
    else if (/Polygon/.test(t)) n.polygon++
  }
  const best = (Object.entries(n) as [keyof typeof n, number][]).sort((a, b) => b[1] - a[1])[0]
  return best && best[1] > 0 ? best[0] : null
}

/** Each feature's geometry as plain parts (a multi-part feature gives several). */
function parts(f: Feature): Position[][] {
  const g = f.geometry
  if (!g) return []
  switch (g.type) {
    case 'Point':
      return [[g.coordinates]]
    case 'MultiPoint':
      return g.coordinates.map((c) => [c])
    case 'LineString':
      return [g.coordinates]
    case 'MultiLineString':
      return g.coordinates
    case 'Polygon':
      return g.coordinates.length ? [g.coordinates[0]] : []
    case 'MultiPolygon':
      return g.coordinates.filter((p) => p.length).map((p) => p[0])
    default:
      return []
  }
}

export function AddLayerToModelDialog({ layer, open, onOpenChange }: { layer: GisLayer; open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject })
  const us = isUsUnits(String(project.data?.flow_units ?? 'CFS').toUpperCase())
  const lenUnit = us ? 'ft' : 'm'
  const features = useQuery({
    queryKey: ['gis-features', layer.id, layer.feature_count],
    enabled: open,
    staleTime: Infinity,
    queryFn: async (): Promise<FeatureCollection> => {
      if (layer.data) return layer.data
      const r = await fetch(`/api/gis/preview/${encodeURIComponent(layer.id)}/vector.geojson`)
      if (!r.ok) throw new Error(r.statusText)
      return (await r.json()) as FeatureCollection
    },
  })
  const fc = features.data
  const fam = family(fc)
  const kinds: Kind[] = fam === 'point' ? ['junction', 'outfall', 'storage'] : fam === 'line' ? ['conduit'] : fam === 'polygon' ? ['subcatchment'] : []
  const [kind, setKind] = useState<Kind>('junction')
  useEffect(() => {
    if (kinds.length && !kinds.includes(kind)) setKind(kinds[0])
  }, [kinds, kind])
  const group = kind === 'conduit' ? 'conduit' : kind === 'subcatchment' ? 'subcatchment' : 'node'
  const targets = TARGETS[group]

  const fields = useMemo(() => {
    const s = new Set<string>()
    for (const f of (fc?.features ?? []).slice(0, 500)) for (const k of Object.keys(f.properties ?? {})) s.add(k)
    return [...s]
  }, [fc])
  const [map, setMap] = useState<Record<string, string>>({})
  // Guess the mapping from field names whenever the layer or element kind changes.
  useEffect(() => {
    const m: Record<string, string> = {}
    const used = new Set<string>()
    for (const t of targets) {
      const hit = fields.find((f) => !used.has(f) && t.guess.test(f))
      if (hit) {
        m[t.key] = hit
        used.add(hit)
      }
    }
    setMap(m)
  }, [fields, group]) // eslint-disable-line react-hooks/exhaustive-deps

  // Diameters are often in inches or millimetres; guess from the values.
  const [smallDia, setSmallDia] = useState(false)
  useEffect(() => {
    const f = map.diameter
    if (!f || !fc) return
    const v = fc.features.map((x) => Number(x.properties?.[f])).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b)
    if (v.length) setSmallDia(v[Math.floor(v.length / 2)] > (us ? 6 : 3))
  }, [map.diameter, fc, us])
  const [snap, setSnap] = useState('')
  const snapValue = snap === '' ? (us ? 3 : 1) : Number(snap)
  const [createNodes, setCreateNodes] = useState(true)
  const [result, setResult] = useState<ImportFeaturesResult | null>(null)
  useEffect(() => {
    if (!open) setResult(null)
  }, [open])

  const items = useMemo(() => {
    if (!fc || !project.data) return []
    ensureCrs(project.data.crs ?? 'EPSG:25832', project.data.crs_proj4)
    const crs = project.data.crs ?? 'EPSG:25832'
    const xy = (p: Position) => wgs84ToProject(p[0], p[1], crs)
    const out: Record<string, unknown>[] = []
    for (const f of fc.features) {
      const props = f.properties ?? {}
      const attrs: Record<string, unknown> = {}
      for (const t of targets) {
        const field = map[t.key]
        if (!field) continue
        let v = props[field]
        if (t.numeric) {
          const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
          v = Number.isFinite(n) ? n : null
          if (t.key === 'diameter' && typeof v === 'number' && smallDia) v = v / (us ? 12 : 1000)
        }
        if (v != null && v !== '') attrs[t.key] = v
      }
      const ps = parts(f)
      ps.forEach((part, i) => {
        const a = ps.length > 1 && attrs.id != null ? { ...attrs, id: `${attrs.id}_${i + 1}` } : attrs
        if (group === 'node') {
          const [x, y] = xy(part[0])
          out.push({ ...a, x, y })
        } else if (group === 'conduit') out.push({ ...a, points: part.map(xy) })
        else out.push({ ...a, polygon: part.map(xy) })
      })
    }
    return out
  }, [fc, project.data, targets, map, smallDia, us, group])

  const run = useMutation({
    mutationFn: () => api.importFeatures({ kind, items, snap: snapValue, create_nodes: createNodes, layer: layer.name }),
    onSuccess: (r) => {
      setResult(r)
      invalidateProjectQueries(qc)
    },
    onError: (e: Error) => toast({ title: 'Couldn’t add the features', description: e.message, tone: 'danger' }),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={`Add ${layer.name} to the model`}
        description="Each feature becomes a model element. Undo takes the whole import back."
        className="w-[min(560px,calc(100vw-2rem))]"
      >
        {features.isError ? (
          <p className="text-[13px] text-danger">{(features.error as Error).message}</p>
        ) : !fc ? (
          <p className="text-[13px] text-muted">Loading…</p>
        ) : !fam ? (
          <p className="text-[13px] text-fg-soft">This layer has no points, lines or polygons.</p>
        ) : result ? (
          <div className="space-y-3 text-[13px]">
            <p className="m-0 text-fg">
              Added {result.added} {KIND_LABEL[kind].toLowerCase()}
              {result.nodes_made ? `, and ${result.nodes_made} junctions at pipe ends with no node` : ''}.
            </p>
            {result.skipped_count ? (
              <div>
                <p className="m-0 text-fg-soft">{result.skipped_count} skipped:</p>
                <ul className="m-0 mt-1 max-h-40 list-none overflow-auto rounded-md border border-border p-2 text-[12px] text-muted">
                  {result.skipped.map((s) => (
                    <li key={s.index}>
                      {s.id ?? `Feature ${s.index + 1}`}: {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => onOpenChange(false)}>Done</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <label className="block text-[12px] font-medium text-fg-soft">
              Make each feature a
              <select className="field mt-1 h-8" value={kind} onChange={(e) => setKind(e.target.value as Kind)} disabled={kinds.length < 2}>
                {kinds.map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k].replace(/s$/, '')}</option>
                ))}
              </select>
            </label>

            <div>
              <div className="mb-1.5 text-[12px] font-medium text-fg-soft">Fields</div>
              <div className="grid grid-cols-[9.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5">
                {targets.map((t) => (
                  <label key={t.key} className="contents">
                    <span className="text-[12px] text-fg-soft" title={t.hint}>
                      {t.label}
                      {t.key === 'rim' ? <span className="block text-[11px] text-muted">max depth = rim − invert</span> : null}
                    </span>
                    <span className="flex items-center gap-2">
                      <select className="field h-7 min-w-0 flex-1 py-0 text-[12px]" value={map[t.key] ?? ''} onChange={(e) => setMap((m) => ({ ...m, [t.key]: e.target.value }))}>
                        <option value="">{t.key === 'id' ? 'Number them' : t.hint?.startsWith('Else ') ? t.hint.slice(5, 6).toUpperCase() + t.hint.slice(6) : 'None (default)'}</option>
                        {fields.map((f) => (
                          <option key={f} value={f}>{f}</option>
                        ))}
                      </select>
                      {t.key === 'diameter' && map.diameter ? (
                        <select className="field h-7 w-20 py-0 text-[12px]" value={smallDia ? 'small' : 'model'} onChange={(e) => setSmallDia(e.target.value === 'small')} aria-label="Diameter unit">
                          <option value="model">{lenUnit}</option>
                          <option value="small">{us ? 'in' : 'mm'}</option>
                        </select>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {kind === 'conduit' ? (
              <div className="grid grid-cols-[9.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
                <span className="text-[12px] text-fg-soft">Snap ends within</span>
                <span className="flex items-center gap-2">
                  <input className="field h-7 w-24 text-[12px]" type="number" min="0" step="any" value={snap === '' ? String(snapValue) : snap} onChange={(e) => setSnap(e.target.value)} />
                  <span className="text-[12px] text-muted">{lenUnit} of a node</span>
                </span>
                <span />
                <label className="flex items-center gap-2 text-[12px] text-fg-soft">
                  <input type="checkbox" checked={createNodes} onChange={(e) => setCreateNodes(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-accent)]" />
                  Add a junction where an end has no node
                </label>
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <span className="text-[12px] text-muted">
                {items.length.toLocaleString()} {KIND_LABEL[kind].toLowerCase()} to add
                {items.length !== fc.features.length ? ` from ${fc.features.length.toLocaleString()} features` : ''}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button variant="primary" disabled={!items.length || run.isPending} onClick={() => run.mutate()}>
                  {run.isPending ? 'Adding…' : `Add ${items.length.toLocaleString()}`}
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
