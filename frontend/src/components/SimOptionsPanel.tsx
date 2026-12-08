/**
 * [OPTIONS], [REPORT] and [FILES], laid out like EPA SWMM's Simulation Options
 * dialog: General, Dates, Time steps, Dynamic wave, plus Reporting and files.
 * One set of edits is shared by every section and saved together.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, type SectionData } from '../api/client'
import { FormSection } from './storm/RainParts'
import { Button, IconButton, Panel, Switch, useToast } from './ui'
import { applyReport, fromLocalInput, REPORT_LISTS, reportState, seconds, toLocalInput, type Row } from '../lib/simOptions'

export type OptionsSection = 'general' | 'dates' | 'steps' | 'dynwave' | 'report'
export const OPTIONS_SECTIONS: OptionsSection[] = ['general', 'dates', 'steps', 'dynwave', 'report']

type Choice = [value: string, label: string]
const YES = 'YES'
const NO = 'NO'

const FLOW_UNITS: Choice[] = [
  ['CFS', 'CFS (cubic feet/s)'],
  ['GPM', 'GPM (gallons/min)'],
  ['MGD', 'MGD (million gallons/day)'],
  ['CMS', 'CMS (cubic meters/s)'],
  ['LPS', 'LPS (liters/s)'],
  ['MLD', 'MLD (million liters/day)'],
]
const INFILTRATION: Choice[] = [
  ['HORTON', 'Horton'],
  ['MODIFIED_HORTON', 'Modified Horton'],
  ['GREEN_AMPT', 'Green-Ampt'],
  ['MODIFIED_GREEN_AMPT', 'Modified Green-Ampt'],
  ['CURVE_NUMBER', 'Curve Number'],
]
const ROUTING: Choice[] = [
  ['STEADY', 'Steady flow'],
  ['KINWAVE', 'Kinematic wave'],
  ['DYNWAVE', 'Dynamic wave'],
]
const OFFSETS: Choice[] = [
  ['DEPTH', 'Depth above node invert'],
  ['ELEVATION', 'Elevation'],
]
const INERTIAL: Choice[] = [
  ['NONE', 'Keep'],
  ['PARTIAL', 'Dampen'],
  ['FULL', 'Ignore'],
]
const NORMAL_FLOW: Choice[] = [
  ['SLOPE', 'Slope'],
  ['FROUDE', 'Froude number'],
  ['BOTH', 'Slope and Froude'],
]
const FORCE_MAIN: Choice[] = [
  ['H-W', 'Hazen-Williams'],
  ['D-W', 'Darcy-Weisbach'],
]
const SURCHARGE: Choice[] = [
  ['EXTRAN', 'Extran'],
  ['SLOT', 'Preissmann slot'],
]
/** SWMM 5.2's defaults for keys left out of [OPTIONS]. */
const DEFAULTS: Record<string, string> = {
  FLOW_UNITS: 'CFS',
  INFILTRATION: 'HORTON',
  FLOW_ROUTING: 'DYNWAVE',
  LINK_OFFSETS: 'DEPTH',
  MIN_SLOPE: '0',
  ALLOW_PONDING: NO,
  SKIP_STEADY_STATE: NO,
  SWEEP_START: '01/01',
  SWEEP_END: '12/31',
  DRY_DAYS: '0',
  REPORT_STEP: '0:15:00',
  WET_STEP: '0:05:00',
  DRY_STEP: '1:00:00',
  ROUTING_STEP: '600',
  RULE_STEP: '0',
  SYS_FLOW_TOL: '5',
  LAT_FLOW_TOL: '5',
  INERTIAL_DAMPING: 'PARTIAL',
  NORMAL_FLOW_LIMITED: 'BOTH',
  FORCE_MAIN_EQUATION: 'H-W',
  SURCHARGE_METHOD: 'EXTRAN',
  VARIABLE_STEP: '0',
  LENGTHENING_STEP: '0',
  MAX_TRIALS: '8',
  MINIMUM_STEP: '0.5',
  THREADS: '1',
}
const PROCESSES: [key: string, label: string][] = [
  ['IGNORE_RAINFALL', 'Rainfall/runoff'],
  ['IGNORE_SNOWMELT', 'Snowmelt'],
  ['IGNORE_GROUNDWATER', 'Groundwater'],
  ['IGNORE_RDII', 'RDII'],
  ['IGNORE_ROUTING', 'Flow routing'],
  ['IGNORE_QUALITY', 'Water quality'],
]

// ----------------------------------------------------------------- [REPORT]
const REPORT_FLAGS: [key: string, label: string, dflt: string][] = [
  ['INPUT', 'Input summary', NO],
  ['CONTINUITY', 'Continuity checks', YES],
  ['FLOWSTATS', 'Flow statistics', YES],
  ['CONTROLS', 'Control actions', NO],
  ['AVERAGES', 'Averages instead of point values', NO],
]
// ------------------------------------------------------------------ [FILES]
const FILE_KINDS = ['HOTSTART', 'RAINFALL', 'RUNOFF', 'RDII', 'INFLOWS', 'OUTFLOWS']

function duration(a: string, b: string) {
  const ms = new Date(b).getTime() - new Date(a).getTime()
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const h = Math.floor(ms / 3_600_000)
  const m = Math.round((ms % 3_600_000) / 60_000)
  if (h >= 48) return `${(ms / 86_400_000).toLocaleString(undefined, { maximumFractionDigits: 1 })} days`
  return m ? `${h} h ${m} min` : `${h} h`
}

// -------------------------------------------------------------- the form
const label = 'block text-[12px] font-medium text-fg-soft'
const field = 'field mt-1.5 block h-8 w-full'

function Field({ title, hint, children, className }: { title: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`${label} ${className ?? ''}`}>
      {title}
      {children}
      {hint && <span className="mt-1 block text-[11.5px] font-normal text-muted">{hint}</span>}
    </label>
  )
}

function Toggle({ title, hint, checked, onChange, disabled }: { title: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center justify-between gap-4 py-1 text-[12.5px] text-fg">
      <span>
        {title}
        {hint && <span className="block text-[11.5px] text-muted">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </label>
  )
}

export function SimOptionsPanel({ section }: { section: string }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const q = useQuery({ queryKey: ['sim-options'], queryFn: api.getSimOptions })
  const windowQ = useQuery({ queryKey: ['simulation-window'], queryFn: api.getSimulationWindow })
  const reportQ = useQuery({ queryKey: ['section', 'REPORT'], queryFn: () => api.getSection('REPORT').catch(() => null) })
  const filesQ = useQuery({ queryKey: ['section', 'FILES'], queryFn: () => api.getSection('FILES').catch(() => null) })

  const [edits, setEdits] = useState<Record<string, string>>({})
  const [reportEdits, setReportEdits] = useState<Record<string, string>>({})
  const [files, setFiles] = useState<Row[] | null>(null)
  useEffect(() => setEdits({}), [q.data])
  useEffect(() => setReportEdits({}), [reportQ.data])
  useEffect(() => setFiles(null), [filesQ.data])

  /** What the file says now, by key ("" when the key isn't there). */
  const saved = useMemo(() => {
    const v: Record<string, string> = { ...(q.data?.other ?? {}) }
    for (const g of q.data?.groups ?? []) for (const o of g.options) v[o.key] = o.value
    return v
  }, [q.data])
  const val = (k: string) => edits[k] ?? saved[k] ?? ''
  const eff = (k: string) => (val(k) || DEFAULTS[k] || '').toUpperCase()
  const set = (k: string, v: string) =>
    setEdits((p) => {
      const n = { ...p }
      if (v === (saved[k] ?? '')) delete n[k]
      else n[k] = v
      return n
    })
  /** YES/NO keys: leave the key out when it would only repeat SWMM's default. */
  const setFlag = (k: string, on: boolean) => set(k, !saved[k] && (on ? YES : NO) === DEFAULTS[k] ? '' : on ? YES : NO)
  const setMany = (m: Record<string, string>) => Object.entries(m).forEach(([k, v]) => set(k, v))

  const report = useMemo(() => reportState((reportQ.data?.rows ?? []) as Row[]), [reportQ.data])
  const rep = (k: string) => reportEdits[k] ?? report[k] ?? ''
  const setRep = (k: string, v: string) =>
    setReportEdits((p) => {
      const n = { ...p }
      if (v === (report[k] ?? '')) delete n[k]
      else n[k] = v
      return n
    })
  const fileRows = files ?? ((filesQ.data?.rows ?? []) as Row[])

  const us = ['CFS', 'GPM', 'MGD'].includes(eff('FLOW_UNITS'))
  const cpu = Math.max(1, windowQ.data?.cpu_count ?? 1)

  // dates as datetime-local values
  const start = toLocalInput(val('START_DATE'), val('START_TIME'))
  const reportStart = toLocalInput(val('REPORT_START_DATE') || val('START_DATE'), val('REPORT_START_DATE') ? val('REPORT_START_TIME') : val('START_TIME'))
  const end = toLocalInput(val('END_DATE') || val('START_DATE'), val('END_DATE') ? val('END_TIME') : val('START_TIME'))
  const setDate = (dk: string, tk: string, v: string) => {
    const p = fromLocalInput(v)
    if (!p) return
    setMany({ [dk]: p.date, [tk]: p.time })
  }
  const setStart = (v: string) => {
    const p = fromLocalInput(v)
    if (!p) return
    // Reporting starts with the run unless it was set apart from it.
    const m: Record<string, string> = { START_DATE: p.date, START_TIME: p.time }
    if (!val('REPORT_START_DATE') || reportStart === start) Object.assign(m, { REPORT_START_DATE: p.date, REPORT_START_TIME: p.time })
    setMany(m)
  }

  const problem = (() => {
    if (start && end && end <= start) return 'The run must end after it starts.'
    if (reportStart && start && (reportStart < start || (end && reportStart >= end))) return 'Reporting must start between the start and the end.'
    for (const k of ['SWEEP_START', 'SWEEP_END']) if (val(k) && !/^\d{1,2}\/\d{1,2}$/.test(val(k).trim())) return 'Sweeping dates look like MM/DD.'
    for (const k of ['REPORT_STEP', 'WET_STEP', 'DRY_STEP', 'ROUTING_STEP', 'RULE_STEP'])
      if (val(k).trim() && !Number.isFinite(seconds(val(k)))) return 'Time steps look like H:MM:SS (or seconds).'
    if (seconds(eff('ROUTING_STEP')) > seconds(eff('REPORT_STEP'))) return 'The routing step must not be longer than the reporting step.'
    for (const k of ['MIN_SLOPE', 'DRY_DAYS', 'SYS_FLOW_TOL', 'LAT_FLOW_TOL', 'VARIABLE_STEP', 'LENGTHENING_STEP', 'MIN_SURFAREA', 'MAX_TRIALS', 'HEAD_TOLERANCE', 'MINIMUM_STEP'])
      if (val(k).trim() && !(Number(val(k)) >= 0)) return 'Numbers must be zero or more.'
    if (fileRows.some((r) => !r.values[2]?.trim())) return 'Every interface file needs a file name.'
    return null
  })()

  const optDirty = Object.keys(edits).length > 0
  const repDirty = Object.keys(reportEdits).length > 0
  const filesDirty = files !== null
  const count = Object.keys(edits).length + Object.keys(reportEdits).length + (filesDirty ? 1 : 0)
  const discard = () => {
    setEdits({})
    setReportEdits({})
    setFiles(null)
  }

  const save = useMutation({
    mutationFn: async () => {
      if (optDirty) qc.setQueryData(['sim-options'], await api.putSimOptions(edits))
      if (repDirty) await api.putSection('REPORT', { rows: applyReport((reportQ.data?.rows ?? []) as Row[], reportEdits) as SectionData['rows'] })
      if (filesDirty) await api.putSection('FILES', { rows: fileRows as SectionData['rows'] })
    },
    onSuccess: () => {
      for (const k of ['sim-options', 'project', 'simulation-window', 'model-check', 'inp', 'section', 'edits']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Simulation options saved', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t save options', description: e.message, tone: 'danger' }),
  })

  const select = (k: string, choices: Choice[]) => {
    const v = val(k).toUpperCase()
    const d = choices.find(([c]) => c === DEFAULTS[k])
    return (
      <select className={field} value={v} onChange={(e) => set(k, e.target.value)}>
        {!v && <option value="">{d ? `${d[1]} (default)` : 'Default'}</option>}
        {choices.map(([c, l]) => (
          <option key={c} value={c}>
            {l}
          </option>
        ))}
        {v && !choices.some(([c]) => c === v) && <option value={v}>{v}</option>}
      </select>
    )
  }
  const input = (k: string, opts: { placeholder?: string; number?: boolean; disabled?: boolean } = {}) => (
    <input
      className={field}
      value={val(k)}
      inputMode={opts.number ? 'decimal' : undefined}
      spellCheck={false}
      disabled={opts.disabled}
      placeholder={opts.placeholder ?? (DEFAULTS[k] ? `Default ${DEFAULTS[k]}` : '')}
      onChange={(e) => set(k, e.target.value)}
    />
  )
  const yes = (k: string) => eff(k) === YES

  if (!OPTIONS_SECTIONS.includes(section as OptionsSection) && count === 0) return null
  const loading = q.isLoading ? <p className="text-[13px] text-muted">Loading…</p> : null
  if (q.isError && OPTIONS_SECTIONS.includes(section as OptionsSection))
    return <p className="text-[13px] text-danger">Couldn’t read the options: {(q.error as Error).message}</p>

  const grid = 'grid gap-3 sm:grid-cols-2'
  const body: Record<OptionsSection, ReactNode> = {
    general: (
      <Panel className="p-0">
        <FormSection title="Models">
          <div className={grid}>
            <Field title="Flow units" hint={edits.FLOW_UNITS !== undefined ? 'Model values are not converted.' : undefined}>
              {select('FLOW_UNITS', FLOW_UNITS)}
            </Field>
            <Field title="Infiltration" hint={edits.INFILTRATION !== undefined ? 'Infiltration parameters are not converted.' : undefined}>
              {select('INFILTRATION', INFILTRATION)}
            </Field>
            <Field title="Flow routing">{select('FLOW_ROUTING', ROUTING)}</Field>
            <Field title="Link offsets">{select('LINK_OFFSETS', OFFSETS)}</Field>
          </div>
        </FormSection>
        <FormSection title="Process models">
          <div className="grid gap-x-8 sm:grid-cols-2">
            {PROCESSES.map(([k, l]) => (
              <Toggle key={k} title={l} checked={!yes(k)} onChange={(on) => set(k, on ? (saved[k] ? NO : '') : YES)} />
            ))}
          </div>
        </FormSection>
        <FormSection title="Routing options">
          <div className={grid}>
            <Toggle title="Allow ponding" hint="Water above a node is stored and returns." checked={yes('ALLOW_PONDING')} onChange={(on) => setFlag('ALLOW_PONDING', on)} />
            <Field title="Minimum conduit slope (%)">{input('MIN_SLOPE', { number: true })}</Field>
          </div>
          {Object.keys(q.data?.other ?? {}).length > 0 && (
            <p className="mb-0 mt-3 text-[11.5px] text-muted">
              Also in the file: {Object.entries(q.data!.other).map(([k, v]) => `${k} ${v}`).join(', ')}.{' '}
              <Link to="/data" className="text-accent-soft hover:underline">
                Edit
              </Link>
            </p>
          )}
        </FormSection>
      </Panel>
    ),
    dates: (
      <Panel className="p-0">
        <FormSection title="Simulation">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field title="Start">
              <input type="datetime-local" className={field} value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field title="Start reporting">
              <input type="datetime-local" className={field} value={reportStart} onChange={(e) => setDate('REPORT_START_DATE', 'REPORT_START_TIME', e.target.value)} />
            </Field>
            <Field title="End" hint={duration(start, end)}>
              <input type="datetime-local" className={field} value={end} onChange={(e) => setDate('END_DATE', 'END_TIME', e.target.value)} />
            </Field>
          </div>
        </FormSection>
        <FormSection title="Street sweeping and buildup">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field title="Sweeping starts (MM/DD)">{input('SWEEP_START')}</Field>
            <Field title="Sweeping ends (MM/DD)">{input('SWEEP_END')}</Field>
            <Field title="Antecedent dry days">{input('DRY_DAYS', { number: true })}</Field>
          </div>
        </FormSection>
      </Panel>
    ),
    steps: (
      <Panel className="p-0">
        <FormSection title="Time steps (H:MM:SS)">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field title="Reporting">{input('REPORT_STEP')}</Field>
            <Field title="Runoff, wet weather">{input('WET_STEP')}</Field>
            <Field title="Runoff, dry weather">{input('DRY_STEP')}</Field>
            <Field title="Routing (s or H:MM:SS)">{input('ROUTING_STEP', { placeholder: 'Default 600' })}</Field>
            <Field title="Control rules" hint="0 uses the routing step.">{input('RULE_STEP')}</Field>
          </div>
        </FormSection>
        <FormSection title="Steady flow periods">
          <div className="grid gap-3 sm:grid-cols-3">
            <Toggle title="Skip steady flow periods" checked={yes('SKIP_STEADY_STATE')} onChange={(on) => setFlag('SKIP_STEADY_STATE', on)} />
            <Field title="System flow tolerance (%)">{input('SYS_FLOW_TOL', { number: true, disabled: !yes('SKIP_STEADY_STATE') })}</Field>
            <Field title="Lateral flow tolerance (%)">{input('LAT_FLOW_TOL', { number: true, disabled: !yes('SKIP_STEADY_STATE') })}</Field>
          </div>
        </FormSection>
      </Panel>
    ),
    dynwave: (
      <Panel className="p-0">
        {eff('FLOW_ROUTING') !== 'DYNWAVE' && (
          <p className="m-0 border-b border-border px-4 py-2.5 text-[12px] text-warning">These only apply with Dynamic wave routing (General).</p>
        )}
        <FormSection
          title="Equations"
          aside={
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setMany({
                  INERTIAL_DAMPING: 'PARTIAL',
                  NORMAL_FLOW_LIMITED: 'BOTH',
                  FORCE_MAIN_EQUATION: 'H-W',
                  SURCHARGE_METHOD: 'EXTRAN',
                  VARIABLE_STEP: '0.75',
                  LENGTHENING_STEP: '0',
                  MIN_SURFAREA: us ? '12.566' : '1.167',
                  MAX_TRIALS: '8',
                  HEAD_TOLERANCE: us ? '0.005' : '0.0015',
                  MINIMUM_STEP: '0.5',
                })
              }
            >
              Apply defaults
            </Button>
          }
        >
          <div className={grid}>
            <Field title="Inertial terms">{select('INERTIAL_DAMPING', INERTIAL)}</Field>
            <Field title="Normal flow criterion">{select('NORMAL_FLOW_LIMITED', NORMAL_FLOW)}</Field>
            <Field title="Force main equation">{select('FORCE_MAIN_EQUATION', FORCE_MAIN)}</Field>
            <Field title="Surcharge method">{select('SURCHARGE_METHOD', SURCHARGE)}</Field>
          </div>
        </FormSection>
        <FormSection title="Time step">
          <div className="grid gap-3 sm:grid-cols-3">
            <Toggle
              title="Variable time step"
              checked={Number(eff('VARIABLE_STEP')) > 0}
              onChange={(on) => set('VARIABLE_STEP', on ? '0.75' : '0')}
            />
            <Field title="Safety factor">{input('VARIABLE_STEP', { number: true, disabled: !(Number(eff('VARIABLE_STEP')) > 0) })}</Field>
            <Field title="Minimum variable step (s)">{input('MINIMUM_STEP', { number: true })}</Field>
            <Field title="Conduit lengthening step (s)" hint="0 turns lengthening off.">{input('LENGTHENING_STEP', { number: true })}</Field>
          </div>
        </FormSection>
        <FormSection title="Solver">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field title={`Minimum surface area (${us ? 'ft²' : 'm²'})`}>{input('MIN_SURFAREA', { number: true, placeholder: `Default ${us ? '12.566' : '1.167'}` })}</Field>
            <Field title="Maximum trials">{input('MAX_TRIALS', { number: true })}</Field>
            <Field title={`Head tolerance (${us ? 'ft' : 'm'})`}>{input('HEAD_TOLERANCE', { number: true, placeholder: `Default ${us ? '0.005' : '0.0015'}` })}</Field>
            <Field title="Threads">
              <select className={field} value={val('THREADS')} onChange={(e) => set('THREADS', e.target.value)}>
                {!val('THREADS') && <option value="">1 (default)</option>}
                <option value="0">All cores ({cpu})</option>
                {Array.from({ length: Math.max(cpu, Number(val('THREADS')) || 1) }, (_, i) => String(i + 1)).map((n) => (
                  <option key={n} value={n}>
                    {n}
                    {n === '1' ? ' (serial)' : ''}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </FormSection>
      </Panel>
    ),
    report: (
      <Panel className="p-0">
        <FormSection title="Report file">
          <div className="grid gap-x-8 sm:grid-cols-2">
            {REPORT_FLAGS.map(([k, l, d]) => (
              <Toggle key={k} title={l} checked={(rep(k) || d) === YES} onChange={(on) => setRep(k, (on ? YES : NO) === d && !report[k] ? '' : on ? YES : NO)} />
            ))}
          </div>
        </FormSection>
        <FormSection title="Results for each element">
          <div className="grid gap-3 sm:grid-cols-3">
            {REPORT_LISTS.map(([k, l]) => {
              const v = rep(k) || 'NONE'
              const listed = /^\d+$/.test(v)
              return (
                <Field key={k} title={l}>
                  <select className={field} value={v} onChange={(e) => setRep(k, e.target.value === 'NONE' && !report[k] ? '' : e.target.value)}>
                    <option value="ALL">All</option>
                    <option value="NONE">None</option>
                    {listed && <option value={v}>{v} listed by name</option>}
                  </select>
                </Field>
              )
            })}
          </div>
          <p className="mb-0 mt-2 text-[11.5px] text-muted">Only for the text report. The map, graphs and tables read every element.</p>
        </FormSection>
        <FormSection
          title="Interface files"
          aside={
            <Button size="sm" variant="ghost" onClick={() => setFiles([...fileRows, { values: ['SAVE', 'HOTSTART', ''] }])}>
              <Plus className="h-3.5 w-3.5" /> Add file
            </Button>
          }
        >
          {fileRows.length === 0 ? (
            <p className="m-0 text-[12px] text-muted">None. Add one to save or reuse a hotstart file.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {fileRows.map((r, i) => {
                const upd = (j: number, v: string) => {
                  const next = [r.values[0] ?? '', r.values[1] ?? '', r.values.slice(2).join(' ')]
                  next[j] = v
                  setFiles(fileRows.map((x, n) => (n === i ? { ...x, values: next } : x)))
                }
                return (
                  <div key={i} className="grid grid-cols-[7rem_8rem_1fr_auto] items-center gap-2">
                    <select className="field h-8" value={(r.values[0] ?? '').toUpperCase()} onChange={(e) => upd(0, e.target.value)} aria-label="Use or save">
                      <option value="USE">Use</option>
                      <option value="SAVE">Save</option>
                    </select>
                    <select className="field h-8" value={(r.values[1] ?? '').toUpperCase()} onChange={(e) => upd(1, e.target.value)} aria-label="File type">
                      {FILE_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k[0] + k.slice(1).toLowerCase()}
                        </option>
                      ))}
                    </select>
                    <input className="field h-8" value={r.values.slice(2).join(' ')} placeholder="File name, e.g. run.hsf" spellCheck={false} onChange={(e) => upd(2, e.target.value)} aria-label="File name" />
                    <IconButton label="Remove" variant="ghost" onClick={() => setFiles(fileRows.filter((_, n) => n !== i))}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>
                )
              })}
            </div>
          )}
        </FormSection>
      </Panel>
    ),
  }

  return (
    <>
      {OPTIONS_SECTIONS.includes(section as OptionsSection) && (loading ?? body[section as OptionsSection])}
      {count > 0 && (
        <div className="sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-elevated px-3 py-2 shadow-[var(--shadow-panel)]">
          <span className={`flex-1 text-[12px] ${problem ? 'text-danger' : 'text-fg-soft'}`}>
            {problem ?? `${count} unsaved change${count === 1 ? '' : 's'} to the simulation options.`}
          </span>
          <Button size="sm" variant="ghost" onClick={discard}>
            Discard
          </Button>
          <Button size="sm" variant="primary" disabled={save.isPending || Boolean(problem)} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}
    </>
  )
}
