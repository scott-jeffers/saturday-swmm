/**
 * Element panel tabs for model inputs that live outside the element's own
 * row: a node's inflows ([DWF], [INFLOWS], [RDII]) and a subcatchment's LID
 * controls ([LID_USAGE]).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChartLine, Check, Plus, Sprout, Trash2, Workflow } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { dwfProfile, parseDwf, parseInflows, parsePatterns, parseRdii } from '../../lib/inflows'
import { parseControls } from '../../lib/controls'
import { LID_TYPES, parseLidControls, parseLidUsage, serializeLidUsage, type LidUse } from '../../lib/lid'
import { IS_VIEWER } from '../../lib/mode'

const sec = (name: string) => ({ queryKey: ['section', name], queryFn: () => api.getSection(name), retry: false, staleTime: 30_000 })
const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase()
const num = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(1) : Number(v.toPrecision(4)).toString())

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const max = Math.max(...values, 1e-12)
  const W = 220
  const H = 36
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * W},${H - (v / max) * (H - 4) - 2}`).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-1.5 block h-9 w-full" aria-hidden>
      <polyline points={pts} fill="none" stroke="var(--color-accent)" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  )
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-fg/[0.02] p-2.5">
      <h4 className="m-0 mb-1 text-[12px] font-semibold text-fg">{title}</h4>
      {children}
    </section>
  )
}

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-3 text-[12px]">
    <span className="text-muted">{k}</span>
    <span className="text-right font-mono text-fg">{v}</span>
  </div>
)

export function NodeInflows({ id, flowUnits, onShowInGraphs }: { id: string; flowUnits?: string | null; onShowInGraphs?: (key: string) => void }) {
  const dwfQ = useQuery(sec('DWF'))
  const infQ = useQuery(sec('INFLOWS'))
  const rdiiQ = useQuery(sec('RDII'))
  const patQ = useQuery(sec('PATTERNS'))
  const patterns = useMemo(() => parsePatterns(patQ.data?.rows ?? []), [patQ.data])
  const dwf = useMemo(() => parseDwf(dwfQ.data?.rows ?? []).filter((d) => same(d.node, id)), [dwfQ.data, id])
  const inf = useMemo(() => parseInflows(infQ.data?.rows ?? []).filter((d) => same(d.node, id)), [infQ.data, id])
  const rdii = useMemo(() => parseRdii(rdiiQ.data?.rows ?? []).filter((d) => same(d.node, id)), [rdiiQ.data, id])
  const fu = (flowUnits ?? '').toUpperCase()

  if (dwfQ.isLoading || infQ.isLoading) return <p className="text-sm text-muted">Loading…</p>
  if (!dwf.length && !inf.length && !rdii.length)
    return <p className="text-[12px] text-muted">No inflows enter the network here. Runoff from subcatchments that drain to this node is not listed.</p>

  return (
    <div className="space-y-2">
      {dwf.map((d, i) => {
        const prof = dwfProfile(d, patterns)
        const peak = Math.max(...prof.values)
        return (
          <Card key={`dwf${i}`} title={`Dry-weather flow${same(d.constituent, 'FLOW') ? '' : ` · ${d.constituent}`}`}>
            <Row k="Average" v={`${num(d.baseline)} ${same(d.constituent, 'FLOW') ? fu : ''}`} />
            {same(d.constituent, 'FLOW') && <Row k="Peak hour" v={`${num(peak)} ${fu}`} />}
            <Row k="Patterns" v={d.patterns.length ? d.patterns.join(', ') : 'none'} />
            {same(d.constituent, 'FLOW') && <Spark values={prof.values} />}
            {same(d.constituent, 'FLOW') && onShowInGraphs && (
              <button type="button" onClick={() => onShowInGraphs(`dwf:${d.node}`)} className="mt-1 inline-flex items-center gap-1 text-[11px] text-accent-soft hover:underline">
                <ChartLine className="h-3 w-3" /> Daily profile in Graphs
              </button>
            )}
          </Card>
        )
      })}
      {inf.map((f, i) => (
        <Card key={`inf${i}`} title={`External inflow${same(f.constituent, 'FLOW') ? '' : ` · ${f.constituent}`}`}>
          {f.series && <Row k="Time series" v={f.series} />}
          {f.baseline !== 0 && <Row k="Baseline" v={num(f.baseline)} />}
          {(f.mfactor !== 1 || f.sfactor !== 1) && <Row k="Scale" v={`× ${num(f.mfactor * f.sfactor)}`} />}
          {f.basePattern && <Row k="Baseline pattern" v={f.basePattern} />}
          {onShowInGraphs && (
            <button type="button" onClick={() => onShowInGraphs(`inflow:${f.node}`)} className="mt-1 inline-flex items-center gap-1 text-[11px] text-accent-soft hover:underline">
              <ChartLine className="h-3 w-3" /> Show in Graphs
            </button>
          )}
        </Card>
      ))}
      {rdii.map((r, i) => (
        <Card key={`rdii${i}`} title="Rainfall-dependent I&I">
          <Row k="Unit hydrograph" v={r.unitHydrograph} />
          <Row k="Sewershed area" v={num(r.area)} />
        </Card>
      ))}
    </div>
  )
}

type LidField = { key: keyof LidUse; label: string; unit?: string; hint: string }
const LID_FIELDS = (us: boolean): LidField[] => [
  { key: 'number', label: 'Units', hint: 'How many identical units of this design are in the subcatchment.' },
  { key: 'area', label: 'Area each', unit: us ? 'ft²' : 'm²', hint: 'Surface area of one unit.' },
  { key: 'width', label: 'Surface width', unit: us ? 'ft' : 'm', hint: 'Outflow face width of one unit (swales, pavement). 0 lets SWMM pick.' },
  { key: 'fromImp', label: '% impervious treated', hint: 'Percent of the impervious area’s runoff routed onto the LID units.' },
  { key: 'fromPerv', label: '% pervious treated', hint: 'Percent of the pervious area’s runoff routed onto the LID units.' },
  { key: 'initSat', label: '% initially saturated', hint: 'How full the soil and storage layers are when the run starts.' },
]
const blankUse = (sub: string, lid: string, us: boolean): LidUse => ({
  subcatchment: sub, lid, number: '1', area: us ? '100' : '10', width: '0', initSat: '0', fromImp: '25', toPerv: '0', rptFile: '', drainTo: '', fromPerv: '',
})
const isNum = (v: string) => v.trim() !== '' && Number.isFinite(Number(v))

/** A subcatchment's LID placements ([LID_USAGE] rows), added, edited and removed in place. */
export function SubcatchmentLid({ id, areaUnitUs }: { id: string; areaUnitUs: boolean }) {
  const qc = useQueryClient()
  const useQ = useQuery(sec('LID_USAGE'))
  const ctlQ = useQuery(sec('LID_CONTROLS'))
  const loaded = useMemo(() => parseLidUsage(useQ.data?.rows ?? []), [useQ.data])
  // Edits show at once and each save builds on the last one, even before the model answers.
  const [all, setAll] = useState<LidUse[]>(loaded)
  const latest = useRef(all)
  latest.current = all
  const pending = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (pending.current === 0) setAll(loaded)
  }, [loaded])
  // Storage-node (NODE) designs go on storage nodes, not in [LID_USAGE].
  const designs = useMemo(() => parseLidControls(ctlQ.data?.rows ?? []).filter((d) => d.type !== 'NODE'), [ctlQ.data])
  const mine = all.map((u, i) => ({ u, i })).filter(({ u }) => same(u.subcatchment, id))
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [pick, setPick] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [bad, setBad] = useState<Record<string, string>>({})
  const [savedAt, setSavedAt] = useState<number | null>(null)
  useEffect(() => {
    setDrafts({})
    setBad({})
    setErr(null)
    setSavedAt(null)
  }, [id])
  const free = designs.filter((d) => !mine.some(({ u }) => same(u.lid, d.name)))
  const choice = free.find((d) => d.name === pick)?.name ?? free[0]?.name ?? ''

  const save = useMutation({
    // One save at a time, in order, so a quick second edit can't land before the first.
    mutationFn: (next: LidUse[]) => {
      const run = queue.current.catch(() => undefined).then(() => api.putSection('LID_USAGE', { rows: serializeLidUsage(next) }))
      queue.current = run
      return run
    },
    onSuccess: () => {
      setErr(null)
      setSavedAt(Date.now())
    },
    onError: (e) => setErr((e as Error).message),
    onSettled: () => {
      pending.current -= 1
      if (pending.current === 0) for (const k of ['section', 'network', 'object', 'inp', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
    },
  })
  const apply = (fn: (cur: LidUse[]) => LidUse[]) => {
    const next = fn(latest.current)
    latest.current = next
    setAll(next)
    pending.current += 1
    save.mutate(next)
  }

  const dkey = (i: number, k: keyof LidUse) => `${i}:${k}`
  const commit = (i: number, k: keyof LidUse) => {
    const v = drafts[dkey(i, k)]
    if (v === undefined || v === all[i][k]) return
    const blankOk = k === 'fromPerv' || k === 'width' || k === 'initSat'
    const label = LID_FIELDS(areaUnitUs).find((f) => f.key === k)?.label ?? k
    const problem =
      !(blankOk && v.trim() === '') && !isNum(v)
        ? `${label} must be a number.`
        : k.startsWith('from') || k === 'initSat'
          ? Number(v) > 100 || Number(v) < 0
            ? 'Use a percent from 0 to 100.'
            : null
          : (k === 'number' || k === 'area') && Number(v) <= 0
            ? `${label} must be more than 0.`
            : null
    if (problem) return setBad((b) => ({ ...b, [dkey(i, k)]: problem }))
    setBad(({ [dkey(i, k)]: _gone, ...rest }) => rest)
    setDrafts(({ [dkey(i, k)]: _gone, ...rest }) => rest)
    apply((cur) => cur.map((u, j) => (j === i ? { ...u, [k]: v.trim() } : u)))
  }
  const setField = (i: number, k: keyof LidUse, v: string) => setDrafts((d) => ({ ...d, [dkey(i, k)]: v }))
  const valueOf = (i: number, k: keyof LidUse) => drafts[dkey(i, k)] ?? all[i][k]

  if (useQ.isLoading || ctlQ.isLoading) return <p className="text-sm text-muted">Loading…</p>

  return (
    <div className="space-y-2">
      {mine.length === 0 && <p className="m-0 text-[12px] text-muted">No LID controls in this subcatchment yet.</p>}
      {mine.map(({ u, i }) => {
        const d = designs.find((x) => same(x.name, u.lid))
        const t = d ? LID_TYPES[d.type] : null
        const usesDrain = Boolean(d?.layers.DRAIN)
        return (
          <section key={`${u.lid}-${i}`} className="rounded-lg border border-border bg-fg/[0.02] p-2.5" data-lid={u.lid}>
            <div className="mb-2 flex items-center gap-2">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[9px] font-semibold text-white" style={{ background: t?.color ?? '#64748b' }}>
                {d?.type ?? '?'}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-semibold text-fg">{u.lid}</span>
                <span className="block text-[11px] text-muted">{t?.label ?? 'Design not found in LID controls'}</span>
              </span>
              <button
                type="button"
                aria-label={`Remove ${u.lid} from ${id}`}
                title="Remove from this subcatchment"
                onClick={() => {
                  setDrafts({})
                  setBad({})
                  apply((cur) => cur.filter((_, j) => j !== i))
                }}
                className="rounded p-1 text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
              {LID_FIELDS(areaUnitUs).map((f) => (
                <label key={f.key} className="block text-xs" title={f.hint}>
                  <span className="mb-0.5 block truncate text-[11px] text-fg-soft">
                    {f.label}
                    {f.unit && <span className="ml-1 text-[10px] text-muted/80">({f.unit})</span>}
                  </span>
                  <input
                    inputMode="decimal"
                    aria-label={`${u.lid} ${f.label}`}
                    placeholder="0"
                    value={valueOf(i, f.key)}
                    onChange={(e) => setField(i, f.key, e.target.value)}
                    onBlur={() => commit(i, f.key)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commit(i, f.key)
                      if (e.key === 'Escape') {
                        setDrafts(({ [dkey(i, f.key)]: _gone, ...rest }) => rest)
                        setBad(({ [dkey(i, f.key)]: _gone, ...rest }) => rest)
                      }
                    }}
                    aria-invalid={Boolean(bad[dkey(i, f.key)])}
                    className={`field ${bad[dkey(i, f.key)] ? 'border-danger ring-1 ring-danger/40' : ''}`}
                  />
                  {bad[dkey(i, f.key)] && (
                    <span role="alert" className="mt-0.5 block text-[11px] leading-snug text-danger">
                      {bad[dkey(i, f.key)]}
                    </span>
                  )}
                </label>
              ))}
              {usesDrain && (
                <label className="col-span-2 block text-xs" title="Where the underdrain flow goes: a node or another subcatchment. Blank returns it to this subcatchment’s outlet.">
                  <span className="mb-0.5 block text-[11px] text-fg-soft">Underdrain to</span>
                  <input
                    aria-label={`${u.lid} Underdrain to`}
                    placeholder="This subcatchment’s outlet"
                    value={valueOf(i, 'drainTo') === '*' ? '' : valueOf(i, 'drainTo')}
                    onChange={(e) => setField(i, 'drainTo', e.target.value)}
                    onBlur={() => commit2(i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commit2(i)
                    }}
                    className="field"
                  />
                </label>
              )}
              <label className="col-span-2 flex items-center gap-2 text-[11.5px] text-fg-soft" title="Send the LID’s surface outflow to the pervious area instead of the outlet.">
                <input
                  type="checkbox"
                  checked={u.toPerv === '1'}
                  onChange={(e) => {
                    const on = e.target.checked
                    apply((cur) => cur.map((x, j) => (j === i ? { ...x, toPerv: on ? '1' : '0' } : x)))
                  }}
                />
                Return outflow to the pervious area
              </label>
            </div>
            <p className="m-0 mt-1.5 text-[11px] text-muted">
              Covers {num(Number(u.number) * Number(u.area))} {areaUnitUs ? 'ft²' : 'm²'} in all.
            </p>
          </section>
        )
      })}

      {designs.length === 0 ? (
        <p className="m-0 text-[12px] text-muted">
          This model has no LID designs yet.{' '}
          <Link to="/lid" className="text-accent-soft hover:underline">
            Create one in LID controls
          </Link>
        </p>
      ) : free.length === 0 ? null : (
        <div className="flex items-end gap-2 rounded-lg border border-dashed border-border p-2">
          <label className="block min-w-0 flex-1 text-xs">
            <span className="mb-0.5 block text-[11px] text-fg-soft">Add an LID design</span>
            <select aria-label="LID design to add" value={choice} onChange={(e) => setPick(e.target.value)} className="field">
              {free.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!choice}
            onClick={() => apply((cur) => [...cur, blankUse(id, choice, areaUnitUs)])}
            className="inline-flex h-[30px] shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 text-[12px] font-medium text-white hover:bg-accent/90 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> Add LID
          </button>
        </div>
      )}

      {err ? (
        <p role="alert" className="m-0 rounded-md bg-danger/[0.08] px-2 py-1.5 text-[11.5px] text-danger">
          {err}
        </p>
      ) : (
        <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-muted" aria-live="polite">
          {save.isPending ? (
            'Saving…'
          ) : savedAt ? (
            <>
              <Check className="h-3.5 w-3.5 text-success" aria-hidden /> {IS_VIEWER ? 'Saved to the model in this browser' : 'Saved'}.
            </>
          ) : (
            'Changes save as you make them. Esc puts a field back.'
          )}
        </p>
      )}
      <Link to="/lid" className="inline-flex items-center gap-1 text-[11px] text-accent-soft hover:underline">
        <Sprout className="h-3 w-3" /> Edit designs in LID controls
      </Link>
    </div>
  )

  function commit2(i: number) {
    const v = drafts[dkey(i, 'drainTo')]
    if (v === undefined || v.trim() === all[i].drainTo) return
    setDrafts(({ [dkey(i, 'drainTo')]: _gone, ...rest }) => rest)
    apply((cur) => cur.map((u, j) => (j === i ? { ...u, drainTo: v.trim() } : u)))
  }
}

/** The control rules that move this link, or watch this node, linked to the Control rules page. */
export function ElementRules({ kind, id }: { kind: 'node' | 'link' | 'subcatchment'; id: string }) {
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['section', 'CONTROLS'], queryFn: () => api.getSection('CONTROLS'), retry: false, staleTime: 30_000 })
  const rules = useMemo(() => (q.data?.kind === 'text' ? parseControls(q.data.text ?? '').rules : []), [q.data])
  const moves = rules.filter((r) => r.actions.some((a) => a.target.id === id)).map((r) => r.name)
  const watches = rules
    .filter((r) => !moves.includes(r.name) && r.conditions.some((c) => (c.left.kind === kind && c.left.id === id) || (typeof c.right !== 'string' && c.right.kind === kind && c.right.id === id)))
    .map((r) => r.name)
  if (!moves.length && !watches.length) return null
  const row = (label: string, names: string[]) =>
    names.length > 0 && (
      <p className="m-0 flex flex-wrap items-center gap-1 text-[12px] text-muted">
        <span>{label}</span>
        {names.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => navigate(`/controls?rule=${encodeURIComponent(n)}`)}
            className="rounded bg-ic-scen/10 px-1.5 py-px font-mono text-[11.5px] text-fg hover:bg-ic-scen/20"
            title="Open in Control rules"
          >
            {n}
          </button>
        ))}
      </p>
    )
  return (
    <div className="mb-3 flex items-start gap-2 rounded-lg border border-border px-2.5 py-2">
      <Workflow className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ic-scen" aria-hidden />
      <div className="min-w-0 space-y-1">
        {row(moves.length === 1 ? 'Controlled by rule' : 'Controlled by rules', moves)}
        {row(watches.length === 1 ? 'Watched by rule' : 'Watched by rules', watches)}
      </div>
    </div>
  )
}
