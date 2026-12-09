/**
 * Transects: the cross-sections of natural channels ([TRANSECTS]) and the
 * conduits that use them ([XSECTIONS], shape IRREGULAR). Draw one across a
 * channel on the map from the DEM, edit its stations, banks and roughness,
 * and see the water at any depth. Edits collect until Save.
 */
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { Activity, AlertTriangle, ArrowLeftRight, Mountain, PenLine, Save, Spline, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { ManualLink } from '../components/ManualLink'
import { SectionNav } from '../components/layout/SectionNav'
import { FilterBox } from '../components/quality/QualityParts'
import { EmptyEditor, Grid, ItemHeader, ItemList, Stat, fmt, focusName, itemMenu, useConfirmDelete } from '../components/series/shared'
import { FormSection, ViewHeader } from '../components/storm/RainParts'
import { TransectChart } from '../components/transects/TransectChart'
import { Button, Switch, useToast } from '../components/ui'
import { cn } from '../lib/cn'
import { MANUAL } from '../lib/manual'
import { IS_VIEWER } from '../lib/mode'
import { freeName, type Ref, type Row } from '../lib/seriesData'
import {
  assignTransect,
  badRows,
  cleanPoints,
  extent,
  flipTransect,
  guessBanks,
  hydraulicsAt,
  irregularLinks,
  newTransect,
  parseTransects,
  renameInXsections,
  serializeTransects,
  shapeOf,
  transectProblems,
  type Transect,
} from '../lib/transects'

const SECTIONS = ['TRANSECTS', 'XSECTIONS', 'CONDUITS', 'OPTIONS'] as const
type View = 'transects' | 'conduits'

const MANUAL_FOR: Record<View, string> = {
  transects: `${MANUAL.home}users-manual/appendix-c/#c-25-transect-editor`,
  conduits: `${MANUAL.home}users-manual/chapter-3/#3-3-5-transects`,
}
const labelCls = 'block text-[12px] font-medium text-fg-soft'
const fieldCls = 'field mt-1 block h-8 w-full py-0 text-[12.5px]'
const numCls = cn(fieldCls, 'text-right tabular-nums')
const up = (s: string) => s.toUpperCase()
const unq = (v: string) => v.replace(/^"(.*)"$/, '$1')
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export function TransectsPage() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const view: View = params.get('section') === 'conduits' ? 'conduits' : 'transects'
  const setParam = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p)
        if (v == null) n.delete(k)
        else n.set(k, v)
        return n
      },
      { replace: true },
    )

  const results = useQueries({ queries: SECTIONS.map((s) => ({ queryKey: ['section', s], queryFn: () => api.getSection(s), retry: false })) })
  const [qT, qX, qC, qO] = results
  const loading = results.some((r) => r.isLoading)
  const failed = (['TRANSECTS', 'XSECTIONS', 'CONDUITS'] as const).find((_, i) => results[i]!.isError)
  const flow = up((qO!.data?.rows ?? []).find((r) => up(r.values[0] ?? '') === 'FLOW_UNITS')?.values[1] ?? 'CFS')
  const L = ['CFS', 'GPM', 'MGD'].includes(flow) ? 'ft' : 'm'

  const [list, setList] = useState<Transect[]>([])
  const [header, setHeader] = useState<string[]>([])
  const [xs, setXs] = useState<Row[]>([])
  const [dirty, setDirty] = useState<Set<'TRANSECTS' | 'XSECTIONS'>>(new Set())
  const [depthFrac, setDepthFrac] = useState(0.5)
  const [filter, setFilter] = useState('')
  const [showAll, setShowAll] = useState(false)
  const reset = () => {
    const t = parseTransects(qT!.data?.text ?? '')
    setList(t.list)
    setHeader(t.header)
    setXs((qX!.data?.rows ?? []) as Row[])
    setDirty(new Set())
  }
  useEffect(() => {
    if (!loading && !dirty.size) reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, qT!.data, qX!.data])
  const touch = (...s: ('TRANSECTS' | 'XSECTIONS')[]) => setDirty((d) => new Set([...d, ...s]))

  const users = useMemo(() => irregularLinks(xs), [xs])
  const refsOf = (name: string): Ref[] => (users.get(up(name)) ?? []).map((id) => ({ section: 'XSECTIONS', id, what: 'Conduit' }))
  const names = new Set(list.map((t) => up(t.name)))
  const missing = [...users.entries()].filter(([n]) => !names.has(n)).map(([, links]) => {
    const row = xs.find((r) => unq(r.values[0] ?? '') === links[0])
    return { name: unq(row?.values[2] ?? ''), by: `Conduit ${links[0]}${links.length > 1 ? ` and ${links.length - 1} more` : ''}` }
  })
  const current = list.find((t) => t.name === params.get('item')) ?? list[0] ?? null
  const pick = (n: string | null) => setParam('item', n)
  const problems = useMemo(() => new Map(list.map((t) => [t.name, transectProblems(t)])), [list])
  const broken = list.filter((t) => problems.get(t.name)!.some((p) => p.level === 'error'))
  const canSave = dirty.size > 0 && broken.length === 0

  const save = useMutation({
    mutationFn: async () => {
      // The transects first: conduits refer to them.
      if (dirty.has('TRANSECTS')) await api.putSection('TRANSECTS', { text: serializeTransects(list, header) })
      if (dirty.has('XSECTIONS')) {
        // A few conduits change one line each; many rewrite the section.
        const before = new Map(((qX!.data?.rows ?? []) as Row[]).map((r) => [unq(r.values[0] ?? ''), r.values.map(unq)]))
        const changed = xs
          .map((r) => r.values.map(unq))
          .filter((v) => up(v[1] ?? '') === 'IRREGULAR')
          .filter((v) => {
            const b = before.get(v[0] ?? '')
            return !b || up(b[1] ?? '') !== 'IRREGULAR' || b[2] !== v[2]
          })
        if (changed.length <= 50) {
          const r = await api.bulkPatch(changed.map((v) => ({ object_type: 'link', id: v[0]!, patch: { transect: v[2]! } })))
          if (r.errors.length) throw new Error(`${r.errors[0]!.id}: ${String(r.errors[0]!.detail)}`)
        } else await api.putSection('XSECTIONS', { rows: xs.map((r) => ({ values: r.values, comment: r.comment ?? '' })) })
      }
    },
    onSuccess: () => {
      setDirty(new Set())
      for (const k of ['section', 'network', 'inp', 'model-check', 'profile']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Saved transects', description: 'Run the model to route flow through them.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t save transects', description: e.message, tone: 'danger' }),
  })

  const update = (name: string, patch: Partial<Transect>) => {
    setList((l) => l.map((t) => (t.name === name ? { ...t, ...patch } : t)))
    touch('TRANSECTS')
  }
  const add = (name?: string) => {
    const n = name ?? freeName('XS', list.map((t) => t.name))
    const last = list[list.length - 1]
    setList([...list, { ...newTransect(n, last ? { nLeft: last.nLeft, nRight: last.nRight, nChannel: last.nChannel } : undefined), points: [['', '']] }])
    pick(n)
    touch('TRANSECTS')
  }
  const duplicate = (name: string) => {
    const src = list.find((t) => t.name === name)
    if (!src) return
    const n = freeName(`${name}_copy`, list.map((t) => t.name))
    setList([...list, { ...src, name: n, points: src.points.map((p) => [...p] as [string, string]) }])
    pick(n)
    touch('TRANSECTS')
  }
  const rename = (from: string, to: string) => {
    setList((l) => l.map((t) => (t.name === from ? { ...t, name: to } : t)))
    if (users.has(up(from))) {
      setXs((r) => renameInXsections(r, from, to))
      touch('XSECTIONS')
    }
    touch('TRANSECTS')
    pick(to)
  }
  const [confirmDelete, deleteDialog] = useConfirmDelete('transect')
  const remove = (name: string) =>
    confirmDelete(name, refsOf(name), () => {
      setList((l) => l.filter((t) => t.name !== name))
      pick(null)
      touch('TRANSECTS')
    })
  const assign = (links: string[], name: string) => {
    setXs((r) => assignTransect(r, links, name))
    touch('XSECTIONS')
  }
  const drawOnMap = (opts: { link?: string; transect?: string }) => {
    if (dirty.size) {
      toast({ title: 'Save or discard first', description: 'Drawing from the DEM writes to the model, so save these edits first.', tone: 'danger' })
      return
    }
    const p = new URLSearchParams({ tool: 'transect' })
    if (opts.link) p.set('link', opts.link)
    if (opts.transect) p.set('transect', opts.transect)
    navigate(`/map?${p}`)
  }

  const actions = (
    <>
      <ManualLink href={MANUAL_FOR[view]}>In the manual</ManualLink>
      {dirty.size > 0 && (
        <Button variant="ghost" size="sm" onClick={reset}>
          <Undo2 className="h-3.5 w-3.5" /> Discard
        </Button>
      )}
      <Button variant="primary" size="sm" disabled={!canSave || save.isPending} onClick={() => save.mutate()}>
        <Save className="h-3.5 w-3.5" /> {save.isPending ? 'Saving…' : 'Save'}
      </Button>
    </>
  )
  const blocker =
    broken.length > 0 ? (
      <p className="m-0 mb-3 text-[12px] text-danger">
        Fix before saving: {broken.slice(0, 4).map((t) => t.name).join(', ')}
        {broken.length > 4 ? ` and ${broken.length - 4} more` : ''}.
      </p>
    ) : null

  // ------------------------------------------------------------ transects view
  const items = useMemo(
    () =>
      list.map((t) => {
        const n = users.get(up(t.name))?.length ?? 0
        const err = problems.get(t.name)!.find((p) => p.level === 'error')
        return { name: t.name, sub: n ? `${n}` : '', warn: err?.text }
      }),
    [list, users, problems],
  )
  const transectsView = (
    <>
      <ViewHeader title="Transects" actions={actions}>
        Cross-sections of natural channels, from left to right looking downstream.
      </ViewHeader>
      {blocker}
      <div className="mb-4 flex min-h-[34rem] overflow-hidden rounded-[var(--radius-panel)] border border-border bg-elevated max-md:flex-col">
        <ItemList
          noun="transects"
          items={items}
          current={current?.name ?? null}
          onPick={pick}
          onAdd={() => add()}
          addLabel="New transect"
          missing={missing}
          onCreateMissing={(n) => add(n)}
          menu={(n) => itemMenu({ onRename: focusName, onDuplicate: () => duplicate(n), onDelete: () => remove(n) })}
        />
        {current ? (
          <TransectEditor
            t={current}
            list={list}
            refs={refsOf(current.name)}
            L={L}
            depthFrac={depthFrac}
            setDepthFrac={setDepthFrac}
            update={(p) => update(current.name, p)}
            onRename={(to) => rename(current.name, to)}
            onDuplicate={() => duplicate(current.name)}
            onDelete={() => remove(current.name)}
            onDraw={IS_VIEWER ? undefined : () => drawOnMap({ transect: current.name, link: users.get(up(current.name))?.[0] })}
          />
        ) : (
          <EmptyEditor
            icon={<Activity className="h-5 w-5 text-ic-water" />}
            body={IS_VIEWER ? 'No transects in this model yet. Type or paste a channel’s stations and elevations.' : 'No transects in this model yet. Draw one across a channel on the map, from the DEM, or type its stations.'}
            actions={
              <>
                {!IS_VIEWER && (
                  <Button variant="primary" size="sm" onClick={() => drawOnMap({})}>
                    <PenLine className="h-3.5 w-3.5" /> Draw on the map
                  </Button>
                )}
                <Button variant={IS_VIEWER ? 'primary' : 'outline'} size="sm" onClick={() => add()}>
                  New transect
                </Button>
              </>
            }
          />
        )}
      </div>
    </>
  )

  // ------------------------------------------------------------ conduits view
  const conduits = useMemo(() => (qC!.data?.rows ?? []).map((r) => ({ id: unq(r.values[0] ?? ''), from: unq(r.values[1] ?? ''), to: unq(r.values[2] ?? ''), length: r.values[3] ?? '' })).filter((c) => c.id), [qC!.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const xsOf = useMemo(() => new Map(xs.map((r) => [up(unq(r.values[0] ?? '')), r.values.map(unq)])), [xs])
  const irregular = conduits.filter((c) => up(xsOf.get(up(c.id))?.[1] ?? '') === 'IRREGULAR')
  const f = filter.trim().toLowerCase()
  const rows = (showAll ? conduits : irregular).filter((c) => !f || c.id.toLowerCase().includes(f) || (xsOf.get(up(c.id))?.[2] ?? '').toLowerCase().includes(f) || c.from.toLowerCase().includes(f) || c.to.toLowerCase().includes(f))
  const depthOf = useMemo(() => new Map(list.map((t) => [up(t.name), extent(shapeOf(t))?.depth ?? null])), [list])
  const [bulk, setBulk] = useState('')
  const conduitsView = (
    <>
      <ViewHeader title="Conduits" actions={actions}>
        Which transect each open channel uses. A conduit with a transect has the shape IRREGULAR.
      </ViewHeader>
      {blocker}
      {conduits.length === 0 ? (
        <EmptyEditor icon={<Spline className="h-5 w-5 text-ic-water" />} body="This model has no conduits yet. Draw them on the map, then give the channels a transect here." />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <FilterBox value={filter} onChange={setFilter} placeholder="Filter conduits, nodes or transects" />
            <label className="flex items-center gap-2 text-[12.5px] text-fg-soft">
              <Switch checked={showAll} onCheckedChange={setShowAll} /> Every conduit
            </label>
            {list.length > 0 && rows.length > 0 && (
              <div className="ml-auto flex items-center gap-2 text-[12.5px] text-fg-soft">
                <span>Give the {plural(rows.length, f ? 'shown conduit' : showAll ? 'conduit' : 'channel')}</span>
                <select className="field h-8 w-44 text-[12.5px]" value={bulk || list[0]!.name} onChange={(e) => setBulk(e.target.value)} aria-label="Transect for the shown conduits">
                  {list.map((t) => (
                    <option key={t.name}>{t.name}</option>
                  ))}
                </select>
                <Button size="sm" variant="outline" onClick={() => assign(rows.map((c) => c.id), bulk || list[0]!.name)}>
                  Assign
                </Button>
              </div>
            )}
          </div>
          {rows.length === 0 ? (
            <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
              <Spline className="mx-auto h-7 w-7 text-ic-water" aria-hidden />
              <p className="mx-auto mb-4 mt-3 max-w-lg text-[13px] text-fg-soft">{f ? 'No conduit matches the filter.' : 'No conduit uses a transect yet.'}</p>
              {!showAll && !f && (
                <Button size="sm" variant="primary" onClick={() => setShowAll(true)}>
                  Show every conduit
                </Button>
              )}
            </div>
          ) : (
            <div className="overflow-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead className="sticky top-0 z-10 bg-elevated">
                  <tr className="border-b border-border text-[11.5px] text-muted">
                    <th className="px-3 py-2 font-medium">Conduit</th>
                    <th className="px-3 py-2 font-medium">From → to</th>
                    <th className="px-3 py-2 text-right font-medium">Length ({L})</th>
                    <th className="px-3 py-2 font-medium">Shape</th>
                    <th className="px-2 py-2 font-medium">Transect</th>
                    <th className="px-3 py-2 text-right font-medium">Full depth ({L})</th>
                    {!IS_VIEWER && <th className="w-36" />}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 2000).map((c) => {
                    const x = xsOf.get(up(c.id))
                    const isIrr = up(x?.[1] ?? '') === 'IRREGULAR'
                    const name = isIrr ? (x?.[2] ?? '') : ''
                    const known = names.has(up(name))
                    const d = depthOf.get(up(name))
                    return (
                      <tr key={c.id} className="border-b border-border/60 last:border-0">
                        <td className="px-3 py-1 font-mono font-medium text-fg">{c.id}</td>
                        <td className="px-3 py-1 text-fg-soft">
                          {c.from} → {c.to}
                        </td>
                        <td className="px-3 py-1 text-right tabular-nums text-fg-soft">{c.length}</td>
                        <td className="px-3 py-1 text-[11.5px] text-muted">{x?.[1] ?? '—'}</td>
                        <td className="px-1 py-0.5">
                          <select
                            className={cn('h-7 w-full min-w-[9rem] rounded border border-transparent bg-transparent px-2 text-fg hover:border-border focus:border-accent focus:bg-surface focus:outline-none', isIrr && !known && 'text-danger')}
                            value={name}
                            aria-label={`Transect for ${c.id}`}
                            onChange={(e) => e.target.value && assign([c.id], e.target.value)}
                          >
                            {!isIrr && <option value="">— {x?.[1] ? 'keep its shape' : 'none'}</option>}
                            {isIrr && !known && <option value={name}>{name} (missing)</option>}
                            {list.map((t) => (
                              <option key={t.name}>{t.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-1 text-right tabular-nums text-fg-soft">{d != null ? fmt(d) : ''}</td>
                        {!IS_VIEWER && (
                          <td className="px-2 py-0.5 text-right">
                            <Button variant="ghost" size="sm" onClick={() => drawOnMap({ link: c.id, transect: known ? name : undefined })} title={known ? `Redraw ${name} across ${c.id} from the DEM` : `Draw a transect across ${c.id} from the DEM`}>
                              <Mountain className="h-3.5 w-3.5" /> {known ? 'Redraw' : 'Draw'}
                            </Button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {rows.length > 2000 && <p className="m-0 px-3 py-2 text-[12px] text-muted">Showing the first 2,000; filter to find the rest.</p>}
            </div>
          )}
        </>
      )}
    </>
  )

  let body: ReactNode
  if (failed) body = <p className="text-[13px] text-danger">Couldn’t read [{failed}]: {(results[SECTIONS.indexOf(failed)]!.error as Error)?.message}</p>
  else if (loading) body = <p className="text-[13px] text-muted">Loading…</p>
  else body = view === 'transects' ? transectsView : conduitsView

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <SectionNav
        label="Transects"
        tone="text-ic-water"
        value={view}
        onChange={(v) => setParam('section', v === 'transects' ? null : v)}
        items={[
          { id: 'transects', label: 'Transects', group: 'Channels', icon: Activity, count: loading ? null : list.length },
          { id: 'conduits', label: 'Conduits', group: 'Channels', icon: Spline, count: loading ? null : irregular.length },
        ]}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-[1440px] px-5 pb-10 pt-5 sm:px-6">{body}</div>
      </div>
      {deleteDialog}
    </div>
  )
}

function TransectEditor({
  t,
  list,
  refs,
  L,
  depthFrac,
  setDepthFrac,
  update,
  onRename,
  onDuplicate,
  onDelete,
  onDraw,
}: {
  t: Transect
  list: Transect[]
  refs: Ref[]
  L: string
  depthFrac: number
  setDepthFrac: (v: number) => void
  update: (p: Partial<Transect>) => void
  onRename: (to: string) => void
  onDuplicate: () => void
  onDelete: () => void
  onDraw?: () => void
}) {
  const pts = shapeOf(t)
  const ex = extent(pts)
  const bad = badRows(t)
  const probs = transectProblems(t)
  const w = Number(t.wFactor) || 1
  const bank = (v: string) => (Number(v) ? Number(v) * w : null)
  const depth = ex ? ex.depth * depthFrac : 0
  const h = hydraulicsAt(pts, depth)
  const stations = [...new Set(cleanPoints(t.points).map(([s]) => s))]
  const bankAt = (v: string) => {
    const x = bank(v)
    if (x == null) return null
    for (let i = 1; i < pts.length; i++) if (x >= pts[i - 1]!.x && x <= pts[i]!.x) return pts[i - 1]!.y + ((x - pts[i - 1]!.x) / (pts[i]!.x - pts[i - 1]!.x || 1)) * (pts[i]!.y - pts[i - 1]!.y)
    return null
  }
  const lowBank = [bankAt(t.xLeft), bankAt(t.xRight)].filter((v): v is number => v != null)
  const bankfull = ex && lowBank.length ? Math.min(...lowBank) - ex.min : null
  const findBanks = () => {
    const g = guessBanks(pts)
    if (!g) return
    // Back to stations as typed (before the station modifier).
    const near = (x: number) => stations.reduce((a, s) => (Math.abs(Number(s) * w - x) < Math.abs(Number(a) * w - x) ? s : a), stations[0]!)
    update({ xLeft: near(g.left), xRight: near(g.right) })
  }
  const bankSelect = (k: 'xLeft' | 'xRight', label: string) => (
    <label className={labelCls}>
      {label}
      <select className={cn(fieldCls, 'tabular-nums')} value={t[k]} onChange={(e) => update({ [k]: e.target.value })}>
        <option value="0">None</option>
        {!stations.includes(t[k]) && Number(t[k]) !== 0 && <option value={t[k]}>{t[k]} (not a station)</option>}
        {stations.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <ItemHeader name={t.name} taken={list.map((x) => x.name)} usedBy={refs} onRename={onRename} onDuplicate={onDuplicate} onDelete={onDelete} desc={t.desc} onDesc={(desc) => update({ desc })}>
        {onDraw && (
          <Button variant="outline" size="sm" onClick={onDraw} title="Draw a line across the channel on the map; the stations come from the DEM">
            <PenLine className="h-3.5 w-3.5" /> {pts.length ? 'Redraw on the map' : 'Draw on the map'}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => update(flipTransect(t))} disabled={pts.length < 2} title="Reverse the stations, for a section drawn looking upstream">
          <ArrowLeftRight className="h-3.5 w-3.5" /> Flip
        </Button>
      </ItemHeader>
      <div className="space-y-4 px-5 py-4">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-3">
          <Stat label="Stations" value={pts.length} />
          <Stat label="Top width" value={ex ? `${fmt(ex.width)} ${L}` : '–'} />
          <Stat label="Full depth" value={ex ? `${fmt(ex.depth)} ${L}` : '–'} />
          <Stat label="Bankfull depth" value={bankfull != null ? `${fmt(bankfull)} ${L}` : '–'} />
          <Stat label="Full area" value={ex ? `${fmt(hydraulicsAt(pts, ex.depth).area)} ${L}²` : '–'} />
        </div>
        <div className="min-w-0 rounded-lg border border-border bg-elevated px-2 pb-2 pt-2">
          <TransectChart pts={pts} banks={{ left: bank(t.xLeft), right: bank(t.xRight) }} depth={depth} unit={L} height={280} />
          {ex && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-2 pt-1 text-[12px] text-fg-soft">
              <label className="flex items-center gap-2">
                <span className="text-muted">Water depth</span>
                <input type="range" min={0} max={1} step={0.01} value={depthFrac} onChange={(e) => setDepthFrac(Number(e.target.value))} className="w-44 accent-[var(--color-ic-water)]" aria-label="Water depth" />
                <span className="w-16 tabular-nums text-fg">
                  {fmt(depth)} {L}
                </span>
              </label>
              <span>
                Area <b className="font-medium tabular-nums text-fg">{fmt(h.area)}</b> {L}²
              </span>
              <span>
                Width <b className="font-medium tabular-nums text-fg">{fmt(h.width)}</b> {L}
              </span>
              <span>
                Wetted perimeter <b className="font-medium tabular-nums text-fg">{fmt(h.perimeter)}</b> {L}
              </span>
              <span>
                Hydraulic radius <b className="font-medium tabular-nums text-fg">{fmt(h.radius)}</b> {L}
              </span>
            </div>
          )}
        </div>
        {probs.length > 0 && (
          <ul className="m-0 list-none space-y-1 p-0">
            {probs.map((p, i) => (
              <li key={i} className={cn('flex items-center gap-1.5 text-[12px]', p.level === 'error' ? 'text-danger' : 'text-warning')}>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> {p.text}
              </li>
            ))}
          </ul>
        )}
        <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <Grid
            columns={[
              { key: 's', label: `Station (${L})`, numeric: true },
              { key: 'e', label: `Elevation (${L})`, numeric: true },
            ]}
            rows={t.points.map((p) => [...p])}
            onChange={(rows) => update({ points: rows.map((r) => [r[0] ?? '', r[1] ?? ''] as [string, string]) })}
            invalid={bad}
            height={300}
            addLabel="Add a station"
          />
          <div className="rounded-lg border border-border">
            <FormSection title="Manning’s n">
              <div className="grid grid-cols-3 gap-3">
                {([
                  ['nLeft', 'Left overbank'],
                  ['nChannel', 'Channel'],
                  ['nRight', 'Right overbank'],
                ] as const).map(([k, label]) => (
                  <label key={k} className={labelCls}>
                    {label}
                    <input className={numCls} inputMode="decimal" value={t[k]} onChange={(e) => update({ [k]: e.target.value })} />
                  </label>
                ))}
              </div>
            </FormSection>
            <FormSection
              title="Banks"
              aside={
                <button type="button" className="text-[12px] text-accent-soft hover:underline disabled:text-muted disabled:no-underline" disabled={pts.length < 5} onClick={findBanks} title="Put the banks where the ground levels off either side of the channel">
                  Find banks
                </button>
              }
            >
              <div className="grid grid-cols-3 gap-3">
                {bankSelect('xLeft', 'Left bank')}
                {bankSelect('xRight', 'Right bank')}
              </div>
            </FormSection>
            <FormSection title="Modifiers">
              <div className="grid grid-cols-3 gap-3">
                <label className={labelCls} title="Multiplies the distance between stations; 0 leaves them as they are">
                  Stations ×
                  <input className={numCls} inputMode="decimal" value={t.wFactor} onChange={(e) => update({ wFactor: e.target.value })} />
                </label>
                <label className={labelCls} title="Added to every elevation">
                  Elevations +
                  <input className={numCls} inputMode="decimal" value={t.eOffset} onChange={(e) => update({ eOffset: e.target.value })} />
                </label>
                <label className={labelCls} title="Main channel length ÷ overbank length, for a meandering channel; 0 for none">
                  Meander
                  <input className={numCls} inputMode="decimal" value={t.lFactor} onChange={(e) => update({ lFactor: e.target.value })} />
                </label>
              </div>
            </FormSection>
          </div>
        </div>
      </div>
    </div>
  )
}
