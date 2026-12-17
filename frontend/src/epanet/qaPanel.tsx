/**
 * Check, simplify and export: model QA checks, skeletonization with a
 * before/after pressure comparison, and GeoJSON or shapefile export.
 */
import { useEffect, useMemo, useState } from 'react'
import { Download, Loader2, ListChecks } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { makeZip } from '../lib/zip'
import { download } from './analysis'
import { runEpanet } from './engine/run'
import { metresBetween } from './edit'
import type { EpModel, XY } from './inp'
import { EpanetOut } from './out'
import type { Overlay } from './critPanel'
import { checkModel, CHECKS, type Issue } from './qa'
import { skeletonize, type SkelResult } from './skeleton'
import { buildLayers, toGeoJSON, toShapefile, WGS84_PRJ } from './gisExport'

type Tab = 'check' | 'simplify' | 'export'

export function QaPanel(props: {
  model: EpModel
  text: string
  out: EpanetOut | null
  us: boolean
  modelName: string
  lnglat: boolean
  toLngLat: ((xy: XY) => [number, number]) | null
  setOverlay: (o: Overlay) => void
  onApply: (text: string, note: string) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
}) {
  const { model, us, toLngLat } = props
  const [tab, setTab] = useState<Tab>('check')
  const lu = us ? 'ft' : 'm'
  const du = us ? 'in' : 'mm'
  const base = props.modelName.replace(/\.inp$/i, '')

  // --- Check
  const issues = useMemo(() => {
    const mapLength = toLngLat
      ? (id: string) => {
          const l = model.links.get(id)
          const a = l && model.coords.get(l.from)
          const b = l && model.coords.get(l.to)
          if (!l || !a || !b) return null
          const pts = [a, ...(model.vertices.get(id) ?? []), b].map(toLngLat)
          let s = 0
          for (let i = 1; i < pts.length; i++) s += metresBetween(pts[i - 1], pts[i])
          return us ? s / 0.3048 : s
        }
      : undefined
    return checkModel(props.text, model, { mapLength, stackTol: props.lnglat ? 2e-6 : undefined })
  }, [props.text, model, toLngLat, us, props.lnglat])
  const groups = useMemo(() => {
    const g = new Map<string, Issue[]>()
    for (const i of issues) (g.get(i.check) ?? g.set(i.check, []).get(i.check)!).push(i)
    return [...g]
  }, [issues])
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => {
    if (tab !== 'check' || !issues.length) return props.setOverlay(null)
    props.setOverlay({ outline: { nodes: new Set(issues.filter((i) => i.kind === 'node').map((i) => i.id)), links: new Set(issues.filter((i) => i.kind === 'link').map((i) => i.id)) } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issues, tab])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps

  // --- Simplify
  const [series, setSeries] = useState(true)
  const [same, setSame] = useState(true)
  const [trim, setTrim] = useState(us ? 4 : 100)
  const [skel, setSkel] = useState<(SkelResult & { dp: number | null; at: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const simplify = async () => {
    setBusy(true)
    try {
      const r = skeletonize(props.text, model, { series, sameSizeOnly: same, trimUpTo: trim, maxLength: 0 })
      let dp: number | null = null
      let at = ''
      const [a, b] = await Promise.all([runEpanet(props.text), runEpanet(r.text)])
      if (a.ok && b.ok && a.run.outBuf && b.run.outBuf) {
        const oa = new EpanetOut(a.run.outBuf)
        const ob = new EpanetOut(b.run.outBuf)
        const ib = new Map(ob.nodeIds.map((id, i) => [id, i]))
        dp = 0
        for (let p = 0; p < Math.min(oa.periods, ob.periods); p++) {
          const pa = oa.values('node', 'pressure', p)
          const pb = ob.values('node', 'pressure', p)
          oa.nodeIds.forEach((id, i) => {
            const j = ib.get(id)
            if (j == null || model.nodes.get(id)?.kind !== 'junction') return
            const d = Math.abs(pa[i] - pb[j])
            if (d > dp!) [dp, at] = [d, id]
          })
        }
      }
      setSkel({ ...r, dp, at })
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => setSkel(null), [props.text])

  // --- Export
  const layers = () => buildLayers(model, props.out, toLngLat)
  const geojson = () => {
    const [n, l] = layers()
    download(`${base}-nodes.geojson`, toGeoJSON(n), 'application/geo+json')
    setTimeout(() => download(`${base}-pipes.geojson`, toGeoJSON(l), 'application/geo+json'), 300)
  }
  const shapefile = () => {
    const files: { path: string; data: Uint8Array | string }[] = []
    for (const layer of layers()) {
      const s = toShapefile(layer)
      const name = `${base}-${layer.name}`
      files.push({ path: `${name}.shp`, data: s.shp }, { path: `${name}.shx`, data: s.shx }, { path: `${name}.dbf`, data: s.dbf }, { path: `${name}.cpg`, data: 'UTF-8' })
      if (toLngLat) files.push({ path: `${name}.prj`, data: WGS84_PRJ })
    }
    const url = URL.createObjectURL(makeZip(files))
    const a = document.createElement('a')
    a.href = url
    a.download = `${base}-shapefiles.zip`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const inp = 'h-7 w-16 rounded-md border border-border-strong bg-elevated px-1'
  const dot = { error: 'bg-danger', warn: 'bg-[#f59e0b]', info: 'bg-[#94a3b8]' }
  const errors = issues.filter((i) => i.level === 'error').length
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="qa-panel">
      <div className="flex items-start gap-2">
        <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Check, simplify, export</h2>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>
      <div className="flex gap-1 text-[12.5px]" role="tablist">
        {(
          [
            ['check', `Check${issues.length ? ` (${issues.length})` : ''}`],
            ['simplify', 'Simplify'],
            ['export', 'Export to GIS'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={cn('rounded-md px-2 py-1', tab === k ? 'bg-fg/10 font-semibold' : 'text-muted hover:bg-fg/[0.04]')}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'check' && (
        <section className="flex flex-col gap-2 text-[12.5px]" data-testid="qa-check">
          <p className="m-0 text-fg-soft">
            {issues.length
              ? `${issues.length} things to look at${errors ? `, ${errors} that stop the model being right` : ''}. They’re outlined on the map; click one to go to it.`
              : 'No problems found in the network itself.'}
          </p>
          {groups.map(([check, list]) => (
            <div key={check} className="rounded-lg border border-border">
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left" onClick={() => setOpen(open === check ? null : check)}>
                <span className={cn('h-2 w-2 rounded-full', dot[list[0].level])} />
                <span className="flex-1">{CHECKS[check] ?? check}</span>
                <span className="tabular-nums text-muted">{list.length}</span>
              </button>
              {open === check && (
                <ul className="m-0 max-h-60 list-none overflow-auto border-t border-border p-0">
                  {list.slice(0, 200).map((i) => (
                    <li key={`${i.kind}:${i.id}`}>
                      <button type="button" className="w-full px-3 py-1 text-left hover:bg-fg/[0.04]" onClick={() => props.onPick({ kind: i.kind, id: i.id })}>
                        <b>{i.id}</b> <span className="text-fg-soft">{i.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {groups.some(([c]) => c === 'orphan') && (
            <div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const ids = new Set(issues.filter((i) => i.check === 'orphan').map((i) => i.id))
                  const lines = props.text.split(/\r?\n/)
                  let sec = ''
                  const kept = lines.filter((l) => {
                    const h = /^\s*\[([A-Za-z_]+)\]/.exec(l)
                    if (h) return ((sec = h[1].toUpperCase()), true)
                    const id = l.split(';')[0].trim().split(/\s+/)[0]
                    return !(['JUNCTIONS', 'COORDINATES', 'DEMANDS', 'EMITTERS', 'QUALITY', 'MIXING'].includes(sec) && ids.has(id))
                  })
                  props.onApply(kept.join(props.text.includes('\r\n') ? '\r\n' : '\n'), `Removed ${ids.size} unconnected node${ids.size === 1 ? '' : 's'}.`)
                }}
              >
                Remove the unconnected nodes
              </Button>
            </div>
          )}
        </section>
      )}

      {tab === 'simplify' && (
        <section className="flex flex-col gap-2 text-[12.5px]" data-testid="qa-simplify">
          <p className="m-0 text-fg-soft">A smaller model that behaves the same: fewer nodes to run, read and calibrate. Anything named by controls, valves, pumps or sources stays.</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={series} onChange={(e) => setSeries(e.target.checked)} aria-label="Merge pipes in series" />
            Merge pipes in a row through junctions with no customers
          </label>
          {series && (
            <label className="ml-6 flex items-center gap-2">
              <input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} aria-label="Only same size" />
              only where size and roughness match (otherwise an equivalent size)
            </label>
          )}
          <label className="flex items-center gap-2">
            Trim dead ends up to
            <input type="number" min={0} className={inp} value={trim} onChange={(e) => setTrim(Math.max(0, Number(e.target.value) || 0))} aria-label="Trim size" />
            {du} <span className="text-muted">(0 = keep; their demand moves up the branch)</span>
          </label>
          <div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void simplify()}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Preview
            </Button>
          </div>
          {skel && (
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3" data-testid="skel-result">
              <span>
                <b>
                  {skel.nodesBefore} → {skel.nodesAfter}
                </b>{' '}
                nodes,{' '}
                <b>
                  {skel.pipesBefore} → {skel.pipesAfter}
                </b>{' '}
                pipes ({skel.merged} merges, {skel.trimmed} dead ends trimmed).
              </span>
              {skel.dp != null && (
                <span className={skel.dp > (us ? 1 : 0.7) ? 'text-[#b45309]' : 'text-fg-soft'}>
                  Pressures at the junctions that stay differ by at most {skel.dp.toFixed(2)} {us ? 'psi' : 'm'}
                  {skel.at ? ` (at ${skel.at})` : ''} over the whole run.
                </span>
              )}
              <div>
                <Button
                  size="sm"
                  disabled={skel.nodesAfter === skel.nodesBefore}
                  onClick={() => props.onApply(skel.text, `Simplified: ${skel.nodesBefore} → ${skel.nodesAfter} nodes. Undo puts it back.`)}
                >
                  Apply
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'export' && (
        <section className="flex flex-col gap-2 text-[12.5px]" data-testid="qa-export">
          <p className="m-0 text-fg-soft">
            Nodes and pipes with their inputs{props.out ? ' and results over the run (lowest, mean and highest pressure; highest flow and velocity)' : ''}.{' '}
            {toLngLat ? 'Coordinates in WGS84 longitude and latitude.' : 'The model isn’t placed on the earth, so coordinates are its own.'} Lengths in {lu}, sizes in {du}
            {props.out ? `, flows in ${us ? 'cfs' : props.out.flowUnits}` : ''}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={geojson}>
              <Download className="h-3.5 w-3.5" /> GeoJSON
            </Button>
            <Button size="sm" variant="outline" onClick={shapefile}>
              <Download className="h-3.5 w-3.5" /> Shapefiles (.zip)
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}
