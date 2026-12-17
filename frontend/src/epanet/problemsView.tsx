/**
 * The EPANET viewer's Problems tab: grouped checks with counts down the side,
 * limit presets kept per model, a hint on each finding, and per-check Show on
 * the map, CSV and Add to report.
 */
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Check, Download, FileText, Flame, Map as MapIcon, MapPin } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import type { EpModel } from './inp'
import { clock, type EpanetOut } from './out'
import { fmt } from './colors'
import { download, toCsv } from './analysis'
import { KIND_NAME } from './labels'
import type { Selection } from './EpanetMap'
import { loadKv, saveKv } from './store'
import { selKey } from './mapShow'
import {
  CHECKS,
  CHECK_TITLE,
  PRESETS,
  countBy,
  findAll,
  hint,
  hintContext,
  presetLimits,
  sameLimits,
  type CheckId,
  type Finding,
  type PresetId,
  type ProblemLimits,
  type SavedLimits,
} from './problems'

type FireLike = { results: Map<string, { available: number; capped: boolean }>; required: number }

const DOT: Record<CheckId, string> = {
  negative: 'bg-red-600',
  low: 'bg-amber-500',
  high: 'bg-violet-600',
  swing: 'bg-sky-500',
  fast: 'bg-sky-700',
  headloss: 'bg-orange-700',
  tank: 'bg-teal-600',
  pump: 'bg-rose-500',
  valve: 'bg-lime-600',
  warnings: 'bg-slate-500',
  fire: 'bg-red-800',
}

/** Store keys shared with the Report tab. */
export const limitsKey = (name: string) => `problem-limits:${name}`
export const reportItemsKey = (name: string) => `report-problems:${name}`

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted">{children}</div>
}

export function ProblemsView(props: {
  model: EpModel
  out: EpanetOut | null
  us: boolean
  name: string
  rpt: string
  fire: FireLike | null
  onPick: (s: NonNullable<Selection>, period: number) => void
  onShowAll: (keys: string[], label: string) => void
  onFireFlow: () => void
  onReport: () => void
}) {
  const { model, out, us, name } = props
  const [preset, setPreset] = useState<PresetId>('typical')
  const [limits, setLimits] = useState<ProblemLimits>(() => presetLimits('typical', us))
  const [only, setOnly] = useState<CheckId | null>(null)
  const [inReport, setInReport] = useState<CheckId[]>([])
  useEffect(() => {
    let live = true
    void loadKv<SavedLimits>(limitsKey(name)).then((s) => {
      if (!live) return
      setPreset(s?.preset ?? 'typical')
      setLimits(s?.limits ?? presetLimits('typical', us))
    })
    void loadKv<CheckId[]>(reportItemsKey(name)).then((x) => live && setInReport(x ?? []))
    return () => {
      live = false
    }
  }, [name, us])
  const keep = (p: PresetId, l: ProblemLimits) => {
    setPreset(p)
    setLimits(l)
    void saveKv<SavedLimits>(limitsKey(name), p === 'typical' && sameLimits(l, presetLimits('typical', us)) ? null : { preset: p, limits: l })
  }
  const found = useMemo(() => (out ? findAll(model, out, limits, { rpt: props.rpt, fire: props.fire }) : []), [model, out, limits, props.rpt, props.fire])
  const ctx = useMemo(() => hintContext(model, us), [model, us])
  const counts = useMemo(() => countBy(found), [found])
  if (!out) return <Empty>Problems are found in the results. Run the model first.</Empty>
  const pu = out.pressureUnit
  const vu = out.unit('link', 'velocity')
  const hu = out.unit('link', 'headloss')
  const shown = CHECKS.filter((c) => (only ? c.id === only : counts[c.id] > 0))
  const elName = (f: Finding) => (f.kind === 'node' ? KIND_NAME[model.nodes.get(f.id)?.kind ?? 'junction'] : f.kind === 'link' ? KIND_NAME[model.links.get(f.id)?.kind ?? 'pipe'] : '')
  const size = (f: Finding) => {
    const l = f.kind === 'link' ? model.links.get(f.id) : undefined
    const d = l?.kind === 'pipe' ? Number(l.attrs.Diameter) : NaN
    return Number.isFinite(d) ? `${fmt(d)} ${us ? 'in' : 'mm'}` : ''
  }
  const worstText = (f: Finding) => (Number.isFinite(f.worst) ? `${fmt(f.worst)} ${f.unit}` : '')
  const csv = (rows: Finding[], tag: string) =>
    download(
      `${name.replace(/\.inp$/i, '')}-${tag}.csv`,
      toCsv([
        ['Check', 'Element', 'ID', 'Worst', 'Unit', 'When (h)', 'Report times out of range', 'Note', 'What to look at'],
        ...rows.map((f) => [
          CHECK_TITLE[f.check],
          elName(f),
          f.id,
          Number.isFinite(f.worst) ? f.worst : null,
          f.unit,
          f.check === 'warnings' || f.check === 'fire' ? null : out.time(f.period) / 3600,
          f.count,
          f.note ?? '',
          hint(f, model, out, ctx),
        ]),
      ]),
    )
  const toggleReport = (c: CheckId) => {
    const next = inReport.includes(c) ? inReport.filter((x) => x !== c) : [...inReport, c]
    setInReport(next)
    void saveKv(reportItemsKey(name), next.length ? next : null)
  }
  const showAll = (rows: Finding[], c: CheckId) => {
    const keys = rows.filter((f) => f.kind !== 'none').map((f) => selKey(f.kind as 'node' | 'link', f.id))
    if (keys.length) props.onShowAll([...new Set(keys)], CHECK_TITLE[c].toLowerCase())
  }
  const limitInput = (k: keyof ProblemLimits, unit: string) => (
    <label className="flex items-center gap-1.5 text-[12.5px] text-fg-soft">
      Limit
      <input
        type="number"
        value={limits[k]}
        onChange={(e) => Number.isFinite(e.target.valueAsNumber) && keep('custom', { ...limits, [k]: e.target.valueAsNumber })}
        className="h-7 w-16 rounded-md border border-border-strong bg-elevated px-1.5 text-right text-[12.5px]"
        aria-label={`Limit for ${CHECKS.find((c) => c.limit === k)?.id ?? k}`}
      />
      <span className="text-muted">{unit}</span>
    </label>
  )
  const unitFor = (k: keyof ProblemLimits) => (k === 'highVelocity' ? vu : k === 'headloss' ? hu : pu)
  const total = found.length
  const groups = [...new Set(CHECKS.map((c) => c.group))]
  return (
    <div className="absolute inset-0 flex bg-surface">
      <nav className="flex w-[260px] shrink-0 flex-col overflow-y-auto border-r border-border p-2.5" aria-label="Checks">
        <select
          value={preset}
          onChange={(e) => {
            const p = e.target.value as PresetId
            if (p !== 'custom') keep(p, presetLimits(p, us))
          }}
          aria-label="Limits"
          className="mb-2 h-8 w-full rounded-md border border-border-strong bg-elevated px-2 text-[13px]"
        >
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              Limits: {p.name}
            </option>
          ))}
          <option value="custom">Limits: Custom</option>
        </select>
        <button
          type="button"
          onClick={() => setOnly(null)}
          className={cn('mb-1 flex items-center justify-between rounded-md px-2 py-1 text-left text-[12.5px]', !only ? 'bg-accent/10 text-fg' : 'text-fg-soft hover:bg-fg/[0.04]')}
        >
          Everything found <span className="tabular-nums text-muted">{total}</span>
        </button>
        {groups.map((g) => (
          <Fragment key={g}>
            <div className="mt-2 px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">{g}</div>
            {CHECKS.filter((c) => c.group === g).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setOnly(only === c.id ? null : c.id)}
                className={cn('flex items-center gap-2 rounded-md px-2 py-1 text-left text-[12.5px]', only === c.id ? 'bg-accent/10 text-fg' : 'text-fg-soft hover:bg-fg/[0.04]')}
              >
                <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', counts[c.id] ? DOT[c.id] : 'bg-border-strong')} />
                <span className="flex-1">{c.label(limits, pu, vu, hu)}</span>
                <span className="tabular-nums text-muted">{c.id === 'fire' && !props.fire ? '—' : counts[c.id]}</span>
              </button>
            ))}
          </Fragment>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-auto">
        {shown.length === 0 && !only && <Empty>Nothing out of range with these limits.</Empty>}
        {shown.map((c) => {
          const rows = found.filter((f) => f.check === c.id)
          const isFire = c.id === 'fire'
          return (
            <section key={c.id} aria-label={CHECK_TITLE[c.id]}>
              <div className="sticky top-0 z-[1] flex flex-wrap items-center gap-3 border-b border-border bg-elevated px-3 py-1.5">
                <span className="text-[13px] font-medium">{CHECK_TITLE[c.id]}</span>
                <span className="text-[12px] text-muted">{rows.length.toLocaleString()} found</span>
                {c.limit && limitInput(c.limit, unitFor(c.limit))}
                <span className="ml-auto flex items-center gap-1">
                  {isFire && (
                    <Button variant="ghost" size="sm" onClick={props.onFireFlow}>
                      <Flame className="h-3.5 w-3.5" /> {props.fire ? 'Fire flow tool' : 'Run a fire flow check'}
                    </Button>
                  )}
                  {c.id === 'warnings' && props.rpt && (
                    <Button variant="ghost" size="sm" onClick={props.onReport}>
                      <FileText className="h-3.5 w-3.5" /> Engine report
                    </Button>
                  )}
                  {rows.some((f) => f.kind !== 'none') && (
                    <Button variant="outline" size="sm" onClick={() => showAll(rows, c.id)}>
                      <MapIcon className="h-3.5 w-3.5" /> Show all on the map
                    </Button>
                  )}
                  {rows.length > 0 && (
                    <Button variant="ghost" size="sm" onClick={() => csv(rows, c.id)}>
                      <Download className="h-3.5 w-3.5" /> CSV
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => toggleReport(c.id)} aria-pressed={inReport.includes(c.id)}>
                    {inReport.includes(c.id) ? <Check className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />} {inReport.includes(c.id) ? 'In the report' : 'Add to report'}
                  </Button>
                </span>
              </div>
              {rows.length === 0 ? (
                <p className="m-0 px-3 py-3 text-[12.5px] text-muted">
                  {isFire && !props.fire ? 'Run a fire flow check (Tools → Fire flow) and the hydrants that fall short show here.' : 'Nothing found for this check.'}
                </p>
              ) : (
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      {['Element', 'Worst', 'When', 'Times out of range', 'What to look at'].map((h, i) => (
                        <th key={h} className={cn('whitespace-nowrap border-b border-border px-3 py-1 font-medium text-fg-soft', i >= 1 && i <= 3 ? 'text-right' : 'text-left')}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 1000).map((f, i) => (
                      <tr
                        key={`${f.id}:${f.note ?? ''}:${i}`}
                        onClick={() => f.kind !== 'none' && props.onPick({ kind: f.kind, id: f.id }, f.period)}
                        className={cn('border-b border-border align-top', f.kind !== 'none' && 'cursor-pointer hover:bg-fg/[0.04]')}
                      >
                        <td className="whitespace-nowrap px-3 py-1.5">
                          <span className={cn('mr-2 inline-block h-2 w-2 rounded-full', DOT[f.check])} />
                          {f.kind === 'none' ? 'Whole run' : `${elName(f)} ${f.id}`} {size(f) && <span className="text-muted">{size(f)}</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{worstText(f)}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{f.check === 'warnings' || f.check === 'fire' ? '' : `${clock(out.time(f.period))} h`}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{f.check === 'warnings' || f.check === 'fire' ? '' : `${f.count} of ${out.periods}`}</td>
                        <td className="px-3 py-1.5 text-fg-soft">
                          {f.note && <span className="text-fg">{f.note.charAt(0).toUpperCase() + f.note.slice(1)}. </span>}
                          {hint(f, model, out, ctx)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )
        })}
        <p className="m-3 flex items-start gap-2 rounded-lg border border-border bg-elevated p-3 text-[12px] text-fg-soft">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          <span>
            <b className="text-fg">Click a row</b> to jump to that element on the map at its worst time. Limits are kept with this model, so the Report uses the same ones. Pressure checks look at
            junctions only (tanks and reservoirs are left out).
          </span>
        </p>
      </div>
    </div>
  )
}
