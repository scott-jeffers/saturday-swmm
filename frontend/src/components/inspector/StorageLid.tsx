/**
 * A storage node's LID tab: put an OpenSWMM 6 storage-node (NODE) LID design on
 * it ([LID_NODES]), keep its maximum depth equal to the layers' total, and
 * anchor each connected link to a layer ([LID_NODE_OUTLETS]), moving the
 * link's offset to that height.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, Sprout, Wrench } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ModelObjectPatch } from '../../api/client'
import { NODE_LAYER_LABEL, parseLidControls, stackHeights } from '../../lib/lid'
import { BOTTOM_MODES, parseLidNodeOutlets, parseLidNodes, serializeLidNodeOutlets, serializeLidNodes, type BottomMode, type LidNode, type LidNodeOutlet } from '../../lib/lidNodes'
import { NodeLidSection, type NodeOutletMark } from '../lid/NodeLidSection'
import { fmtLen } from '../lid/NodeLidParts'
import { LidNodeOverRun } from '../lid/LidNodeOverRun'

const sec = (name: string) => ({ queryKey: ['section', name], queryFn: () => api.getSection(name), retry: false, staleTime: 30_000 })
const LINK_SECTIONS = [
  ['CONDUITS', 'Conduit'],
  ['ORIFICES', 'Orifice'],
  ['WEIRS', 'Weir'],
  ['OUTLETS', 'Outlet'],
] as const
type Kind = (typeof LINK_SECTIONS)[number][1]
type Conn = { id: string; kind: Kind; upstream: boolean; other: string; offset: number; field: keyof ModelObjectPatch | null }

/** Offset column and patch key of a link at this end: conduits have both ends, the rest only the upstream one. */
function connOf(kind: Kind, v: string[], node: string): Conn | null {
  const [id, from, to] = v
  if (!id || (from !== node && to !== node) || from === to) return null
  const upstream = from === node
  const n = (i: number) => Number(v[i]) || 0
  if (kind === 'Conduit') return { id, kind, upstream, other: upstream ? to! : from!, offset: upstream ? n(5) : n(6), field: upstream ? 'in_offset' : 'out_offset' }
  if (!upstream) return { id, kind, upstream, other: from!, offset: 0, field: null }
  if (kind === 'Orifice') return { id, kind, upstream, other: to!, offset: n(4), field: 'offset' }
  if (kind === 'Weir') return { id, kind, upstream, other: to!, offset: n(4), field: 'crest_height' }
  return { id, kind, upstream, other: to!, offset: n(3), field: 'offset' }
}

export function StorageLid({ id, us, maxDepth, invert }: { id: string; us: boolean; maxDepth: number; invert: number }) {
  const qc = useQueryClient()
  const ctl = useQuery(sec('LID_CONTROLS'))
  const nodesQ = useQuery(sec('LID_NODES'))
  const outQ = useQuery(sec('LID_NODE_OUTLETS'))
  const optQ = useQuery(sec('OPTIONS'))
  const linkQs = [useQuery(sec('CONDUITS')), useQuery(sec('ORIFICES')), useQuery(sec('WEIRS')), useQuery(sec('OUTLETS'))]
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const designs = useMemo(() => parseLidControls(ctl.data?.rows ?? []), [ctl.data])
  const nodeDesigns = designs.filter((d) => d.type === 'NODE')
  const all = useMemo(() => parseLidNodes(nodesQ.data?.rows ?? []), [nodesQ.data])
  const anchors = useMemo(() => parseLidNodeOutlets(outQ.data?.rows ?? []), [outQ.data])
  const mine = all.find((n) => n.node === id) ?? null
  const design = mine ? designs.find((d) => d.name === mine.lid) ?? null : null
  const opt = (k: string) => (optQ.data?.rows ?? []).find((r) => r.values[0]?.toUpperCase() === k)?.values[1]?.toUpperCase()
  const routing = opt('FLOW_ROUTING') ?? 'KINWAVE'
  const elevOffsets = opt('LINK_OFFSETS') === 'ELEVATION'
  const lidNodes = new Set(all.map((n) => n.node))
  const conns = LINK_SECTIONS.flatMap(([, kind], i) => (linkQs[i]!.data?.rows ?? []).map((r) => connOf(kind, r.values, id)).filter((c): c is Conn => c != null))
  const len = us ? 'ft' : 'm'

  const heights = design?.type === 'NODE' ? stackHeights(design, us) : null
  const depthOff = heights != null && Math.abs(maxDepth - heights.total) > 1e-3 * Math.max(1, heights.total)

  const done = (msg: string) => {
    for (const k of ['section', 'network', 'object', 'inp', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
    setErr(null)
    setSaved(msg)
  }
  const fail = (e: Error) => setErr(e.message)

  const saveNode = useMutation({
    mutationFn: async (next: LidNode | null) => {
      const list = next ? (mine ? all.map((n) => (n.node === id ? next : n)) : [...all, next]) : all.filter((n) => n.node !== id)
      await api.putSection('LID_NODES', { rows: serializeLidNodes(list) })
      // Anchors on links of a node that no longer has an LID mean nothing: drop them.
      if (!next) {
        const ids = new Set(conns.map((c) => c.id))
        const kept = anchors.filter((a) => !ids.has(a.link))
        if (kept.length !== anchors.length) await api.putSection('LID_NODE_OUTLETS', { rows: serializeLidNodeOutlets(kept) })
      }
      // A new design sets the node's depth to the layers' total, as OpenSWMM requires.
      const d = next ? designs.find((x) => x.name === next.lid) : null
      if (d?.type === 'NODE' && (!mine || mine.lid !== next!.lid)) {
        const t = stackHeights(d, us).total
        if (Math.abs(t - maxDepth) > 1e-6) await api.patchObject('node', id, { max_depth: Math.round(t * 10000) / 10000 })
      }
    },
    onSuccess: (_r, next) => done(next ? 'Saved' : 'Removed the LID'),
    onError: fail,
  })
  const fixDepth = useMutation({
    mutationFn: (depth: number) => api.patchObject('node', id, { max_depth: Math.round(depth * 10000) / 10000 }),
    onSuccess: () => done('Max depth set'),
    onError: fail,
  })
  const anchor = useMutation({
    mutationFn: async ({ c, value }: { c: Conn; value: string }) => {
      const rest = anchors.filter((a) => a.link !== c.id)
      let next: LidNodeOutlet[] = rest
      if (value) {
        const [layer, position] = value.split(':') as [string, 'TOP' | 'BOTTOM']
        next = [...rest, { link: c.id, layer, position, comment: '' }]
        const h = heights?.layers.find((l) => String(l.n) === layer)
        if (h && c.field) {
          const z = position === 'TOP' ? h.top : h.bottom
          await api.patchObject('link', c.id, { [c.field]: Math.round((elevOffsets ? invert + z : z) * 10000) / 10000 } as ModelObjectPatch)
        }
      }
      await api.putSection('LID_NODE_OUTLETS', { rows: serializeLidNodeOutlets(next) })
    },
    onSuccess: () => done('Anchor saved'),
    onError: fail,
  })

  const marks: NodeOutletMark[] = conns
    .filter((c) => c.field)
    .map((c) => ({ link: c.id, height: elevOffsets ? c.offset - invert : c.offset, anchored: anchors.some((a) => a.link === c.id) }))

  if (ctl.isLoading || nodesQ.isLoading) return <p className="m-0 text-[12px] text-muted">Loading…</p>

  return (
    <div className="space-y-3 text-[12px]">
      <p className="m-0 text-muted">
        A storage-node LID turns this node into a layered cell (ponding, media, stone) that connected links drain at any layer. OpenSWMM 6 only.
      </p>
      {nodeDesigns.length === 0 && !mine ? (
        <p className="m-0 text-fg-soft">
          This model has no storage-node LID designs.{' '}
          <Link to="/lid?tab=nodes" className="text-accent-soft hover:underline">
            Create one in LID controls
          </Link>
          .
        </p>
      ) : (
        <>
          <label className="block">
            <span className="mb-0.5 block text-[11px] text-fg-soft">Design</span>
            <select
              className="field h-8 text-[12px]"
              aria-label="Storage-node LID design"
              value={mine?.lid ?? ''}
              disabled={saveNode.isPending}
              onChange={(e) => {
                const v = e.target.value
                saveNode.mutate(v ? { node: id, lid: v, initSat: mine?.initSat ?? '0', bottom: mine?.bottom ?? 'CURRENT', comment: mine?.comment ?? '' } : null)
              }}
            >
              <option value="">None (plain storage)</option>
              {[...new Set([...nodeDesigns.map((d) => d.name), ...(mine ? [mine.lid] : [])])].map((n) => (
                <option key={n} value={n}>
                  {n}
                  {designs.some((d) => d.name === n) ? '' : ' (missing)'}
                </option>
              ))}
            </select>
          </label>
          {mine && (
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
              <label className="block">
                <span className="mb-0.5 block text-[11px] text-fg-soft" title="How full the media and stone are when the run starts">Initially full %</span>
                <input
                  className="field h-8 text-[12px] tabular-nums"
                  key={`${id}-${mine.initSat}`}
                  defaultValue={mine.initSat}
                  aria-label="Initially full %"
                  onBlur={(e) => {
                    const v = e.target.value.trim()
                    const n = Number(v)
                    if (v === mine.initSat) return
                    if (!Number.isFinite(n) || n < 0 || n > 100) return setErr('Initially full is a percentage, 0 to 100.')
                    saveNode.mutate({ ...mine, initSat: v })
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              </label>
              <label className="block">
                <span className="mb-0.5 block text-[11px] text-fg-soft">Bottom</span>
                <select className="field h-8 text-[12px]" aria-label="Bottom" value={mine.bottom} onChange={(e) => saveNode.mutate({ ...mine, bottom: e.target.value as BottomMode })}>
                  {BOTTOM_MODES.map((m) => (
                    <option key={m.id} value={m.id} title={m.help}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {design?.type === 'NODE' && heights && (
            <>
              {depthOff ? (
                <p className="m-0 flex flex-wrap items-center gap-2 rounded-md border border-danger/40 bg-danger/5 px-2 py-1.5 text-danger">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Max depth is {fmtLen(maxDepth)} {len}; the layers add up to {fmtLen(heights.total)} {len}.
                  <button type="button" className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline" onClick={() => fixDepth.mutate(heights.total)}>
                    <Wrench className="h-3 w-3" /> Set it to {fmtLen(heights.total)} {len}
                  </button>
                </p>
              ) : (
                <p className="m-0 flex items-center gap-1.5 text-muted">
                  <Check className="h-3.5 w-3.5 text-success" /> Max depth {fmtLen(maxDepth)} {len} matches the layers.
                </p>
              )}
              {routing !== 'DYNWAVE' && (
                <p className="m-0 flex items-center gap-1.5 rounded-md border border-danger/40 bg-danger/5 px-2 py-1.5 text-danger">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> Storage-node LIDs need Dynamic wave routing (Simulation options); this model uses {routing}.
                </p>
              )}
              <NodeLidSection design={design} us={us} active={null} onPick={() => undefined} outlets={marks} caption="Links at their heights; ringed ones are anchored to a layer" />
              <LidNodeOverRun node={id} />
              <section>
                <h4 className="m-0 mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Links at this node</h4>
                {conns.length === 0 && <p className="m-0 text-muted">No links connect here yet.</p>}
                <ul className="m-0 list-none space-y-1.5 p-0">
                  {conns.map((c) => {
                    const a = anchors.find((x) => x.link === c.id)
                    const bothLid = lidNodes.has(c.other)
                    const h = elevOffsets ? c.offset - invert : c.offset
                    return (
                      <li key={c.id} className="rounded-md border border-border px-2 py-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span>
                            <span className="font-medium text-fg">{c.id}</span> <span className="text-muted">{c.kind.toLowerCase()} {c.upstream ? `to ${c.other}` : `from ${c.other}`}</span>
                          </span>
                          {c.field && <span className="tabular-nums text-muted">at {fmtLen(h)} {len}</span>}
                        </div>
                        {bothLid ? (
                          <p className="m-0 mt-1 text-[11px] text-muted">Both ends are storage-node LIDs: set its offsets directly.</p>
                        ) : (
                          <select
                            className="field mt-1 h-7 text-[12px]"
                            aria-label={`Layer anchor for ${c.id}`}
                            value={a ? `${a.layer}:${a.position}` : ''}
                            disabled={anchor.isPending}
                            onChange={(e) => anchor.mutate({ c, value: e.target.value })}
                          >
                            <option value="">Its own offset</option>
                            {heights.layers.map((l) =>
                              (['TOP', 'BOTTOM'] as const).map((pos) => (
                                <option key={`${l.n}:${pos}`} value={`${l.n}:${pos}`}>
                                  Layer {l.n} {pos === 'TOP' ? 'top' : 'bottom'} ({l.kind === 'SURFACE' ? 'ponding' : NODE_LAYER_LABEL[l.kind].toLowerCase()}) · {fmtLen(pos === 'TOP' ? l.top : l.bottom)} {len}
                                </option>
                              )),
                            )}
                            {a && !heights.layers.some((l) => String(l.n) === a.layer) && <option value={`${a.layer}:${a.position}`}>Layer {a.layer} (not in the design)</option>}
                          </select>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            </>
          )}
          {design && design.type !== 'NODE' && <p className="m-0 text-muted">{design.name} is a standard {design.type} design; OpenSWMM fits it to the node.</p>}
        </>
      )}
      {err && <p className="m-0 text-danger">{err}</p>}
      {saved && !err && <p className="m-0 text-muted">{saved}. Ctrl+Z undoes it.</p>}
      <Link to="/lid?tab=nodes" className="inline-flex items-center gap-1 text-[11px] text-accent-soft hover:underline">
        <Sprout className="h-3 w-3" /> Edit designs in LID controls
      </Link>
    </div>
  )
}
