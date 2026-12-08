/**
 * Water quality: pollutants and their treatment at nodes, land uses with their
 * buildup and washoff, how much of each subcatchment is each land use, and the
 * buildup already there when the run starts. A guided editor for
 * [POLLUTANTS], [TREATMENT], [LANDUSES], [BUILDUP], [WASHOFF], [COVERAGES]
 * and [LOADINGS]. Edits collect until Save, which writes all seven.
 */
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { Copy, Plus, Save, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { Button, Switch, useToast } from '../components/ui'
import { ManualLink } from '../components/ManualLink'
import { FormSection, ViewHeader } from '../components/storm/RainParts'
import { EmptyBox, FilterBox, ItemList, NameField, QualityNav, qualityViewOf, SubGrid, useMenu, type QualityView } from '../components/quality/QualityParts'
import { MANUAL } from '../lib/manual'
import { cn } from '../lib/cn'
import {
  BUILDUP_FNS,
  WASHOFF_FNS,
  coverageTotal,
  nameProblem,
  parseBuildup,
  parseCoverages,
  parseLandUses,
  parseLoadings,
  parsePollutants,
  parseTreatment,
  parseWashoff,
  renameEverywhere,
  serializeBuildup,
  serializeCoverages,
  serializeLandUses,
  serializeLoadings,
  serializePollutants,
  serializeTreatment,
  serializeWashoff,
  treatmentProblem,
  renameInExpr,
  type Buildup,
  type Coverage,
  type LandUse,
  type Loadings,
  type Pollutant,
  type Treatment,
  type Washoff,
} from '../lib/waterQuality'

const SECTIONS = ['POLLUTANTS', 'LANDUSES', 'BUILDUP', 'WASHOFF', 'COVERAGES', 'LOADINGS', 'TREATMENT', 'SUBCATCHMENTS', 'JUNCTIONS', 'OUTFALLS', 'STORAGE', 'DIVIDERS', 'TIMESERIES', 'OPTIONS'] as const
type SectionName = (typeof SECTIONS)[number]

const VOL3 = `${MANUAL.home}water-quality-lid/`
const MANUAL_FOR: Record<QualityView, string> = {
  pollutants: `${VOL3}chapter-2-urban-runoff-quality/`,
  treatment: `${VOL3}chapter-5-transport-and-treatment/`,
  landuses: `${VOL3}chapter-3-pollutant-buildup/`,
  coverage: `${VOL3}chapter-3-pollutant-buildup/`,
  loadings: `${VOL3}chapter-3-pollutant-buildup/`,
}

const labelCls = 'block text-[12px] font-medium text-fg-soft'
const fieldCls = 'field mt-1 block h-8 w-full py-0 text-[12.5px]'
const numCls = cn(fieldCls, 'text-right tabular-nums')
const unitsLabel = (u: string) => (u === 'UG/L' ? 'µg/L' : u === '#/L' ? 'count/L' : 'mg/L')
const newPollutant = (name: string, units = 'MG/L'): Pollutant => ({
  name, units, rain: '0', gw: '0', rdii: '0', decay: '0', snowOnly: 'NO', coPoll: '*', coFrac: '0', dwf: '0', init: '0',
})
const uniqueName = (base: string, taken: string[]) => {
  let n = base
  for (let k = 2; taken.some((t) => t.toUpperCase() === n.toUpperCase()); k++) n = `${base}${k}`
  return n
}
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export function WaterQualityPage() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const view = qualityViewOf(searchParams.get('tab'))
  const setView = (v: QualityView) => {
    const next = new URLSearchParams(searchParams)
    if (v === 'pollutants') next.delete('tab')
    else next.set('tab', v)
    setSearchParams(next, { replace: true })
  }

  const results = useQueries({ queries: SECTIONS.map((s) => ({ queryKey: ['section', s], queryFn: () => api.getSection(s), retry: false })) })
  const q = Object.fromEntries(SECTIONS.map((s, i) => [s, results[i]!])) as Record<SectionName, (typeof results)[number]>
  const loading = results.some((r) => r.isLoading)
  const failed = (['POLLUTANTS', 'LANDUSES', 'BUILDUP', 'WASHOFF', 'COVERAGES', 'LOADINGS', 'TREATMENT', 'SUBCATCHMENTS'] as const).find((s) => q[s].isError)
  const firstCol = (s: SectionName) => (q[s].data?.rows ?? []).map((r) => r.values[0]?.trim() ?? '').filter(Boolean)
  const flowUnits = (q.OPTIONS.data?.rows ?? []).find((r) => r.values[0]?.toUpperCase() === 'FLOW_UNITS')?.values[1] ?? 'CFS'
  const us = ['CFS', 'GPM', 'MGD'].includes(flowUnits.toUpperCase())

  const [pollutants, setPollutants] = useState<Pollutant[]>([])
  const [landuses, setLanduses] = useState<LandUse[]>([])
  const [buildup, setBuildup] = useState<Buildup[]>([])
  const [washoff, setWashoff] = useState<Washoff[]>([])
  const [coverage, setCoverage] = useState<Coverage>({})
  const [loadings, setLoadings] = useState<Loadings>({})
  const [treatment, setTreatment] = useState<Treatment[]>([])
  const [dirty, setDirty] = useState(false)
  const [selPoll, setSelPoll] = useState<string | null>(null)
  const [selLu, setSelLu] = useState<string | null>(null)
  const [luPoll, setLuPoll] = useState<string | null>(null)
  const [subFilter, setSubFilter] = useState('')

  const subs = useMemo(() => firstCol('SUBCATCHMENTS'), [q.SUBCATCHMENTS.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const nodes = useMemo(() => [...new Set((['JUNCTIONS', 'OUTFALLS', 'STORAGE', 'DIVIDERS'] as const).flatMap(firstCol))], [q.JUNCTIONS.data, q.OUTFALLS.data, q.STORAGE.data, q.DIVIDERS.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const seriesNames = useMemo(() => [...new Set(firstCol('TIMESERIES'))], [q.TIMESERIES.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => {
    setPollutants(parsePollutants(q.POLLUTANTS.data?.rows ?? []))
    setLanduses(parseLandUses(q.LANDUSES.data?.rows ?? []))
    setBuildup(parseBuildup(q.BUILDUP.data?.rows ?? []))
    setWashoff(parseWashoff(q.WASHOFF.data?.rows ?? []))
    setCoverage(parseCoverages(q.COVERAGES.data?.rows ?? []))
    setLoadings(parseLoadings(q.LOADINGS.data?.rows ?? []))
    setTreatment(parseTreatment(q.TREATMENT.data?.rows ?? []))
    setDirty(false)
  }
  useEffect(() => {
    if (!loading && !dirty) reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, q.POLLUTANTS.data, q.LANDUSES.data, q.BUILDUP.data, q.WASHOFF.data, q.COVERAGES.data, q.LOADINGS.data, q.TREATMENT.data])

  const poll = pollutants.find((p) => p.name === selPoll) ?? pollutants[0]
  const lu = landuses.find((l) => l.name === selLu) ?? landuses[0]
  const luP = pollutants.find((p) => p.name === luPoll) ?? pollutants[0]

  // ------------------------------------------------------------ checks
  const overFull = subs.filter((s) => coverageTotal(coverage[s]) > 100.0001)
  const badTreatment = treatment.filter((t) => !t.node.trim() || !t.pollutant || treatmentProblem(t.expr, pollutants.map((p) => p.name)))
  const canSave = dirty && overFull.length === 0 && badTreatment.length === 0

  const save = useMutation({
    mutationFn: async () => {
      // Pollutants and land uses first: everything else refers to them.
      await api.putSection('POLLUTANTS', { rows: serializePollutants(pollutants) })
      await api.putSection('LANDUSES', { rows: serializeLandUses(landuses) })
      await api.putSection('BUILDUP', { rows: serializeBuildup(buildup) })
      await api.putSection('WASHOFF', { rows: serializeWashoff(washoff) })
      await api.putSection('COVERAGES', { rows: serializeCoverages(coverage, subs) })
      await api.putSection('LOADINGS', { rows: serializeLoadings(loadings, subs) })
      await api.putSection('TREATMENT', { rows: serializeTreatment(treatment) })
    },
    onSuccess: () => {
      setDirty(false)
      for (const k of ['section', 'network', 'inp', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Saved water quality', description: 'Run the model to see pollutant results.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t save water quality', description: e.message, tone: 'danger' }),
  })
  const touch = () => setDirty(true)

  // ------------------------------------------------------------ pollutants
  const patchPollutant = (name: string, patch: Partial<Pollutant>) => {
    setPollutants((ps) => ps.map((p) => (p.name === name ? { ...p, ...patch } : p)))
    touch()
  }
  const renamePollutant = (from: string, to: string) => {
    const r = renameEverywhere('pollutant', from, to, { pollutants, buildup, washoff, coverage })
    setPollutants(r.pollutants.map((p) => (p.name === from ? { ...p, name: to } : p)))
    setBuildup(r.buildup)
    setWashoff(r.washoff)
    setLoadings((l) => Object.fromEntries(Object.entries(l).map(([s, m]) => [s, Object.fromEntries(Object.entries(m).map(([k, v]) => [k === from ? to : k, v]))])))
    setTreatment((ts) => ts.map((t) => ({ ...t, pollutant: t.pollutant === from ? to : t.pollutant, expr: renameInExpr(t.expr, from, to) })))
    if (selPoll === from) setSelPoll(to)
    if (luPoll === from) setLuPoll(to)
    touch()
  }
  const addPollutant = (base: string, units?: string) => {
    const n = uniqueName(base, pollutants.map((p) => p.name))
    setPollutants([...pollutants, newPollutant(n, units)])
    setSelPoll(n)
    touch()
  }
  const duplicatePollutant = (name: string) => {
    const src = pollutants.find((p) => p.name === name)
    if (!src) return
    const n = uniqueName(`${name}_copy`, pollutants.map((p) => p.name))
    setPollutants([...pollutants, { ...src, name: n }])
    setBuildup([...buildup, ...buildup.filter((b) => b.pollutant === name).map((b) => ({ ...b, pollutant: n }))])
    setWashoff([...washoff, ...washoff.filter((w) => w.pollutant === name).map((w) => ({ ...w, pollutant: n }))])
    setSelPoll(n)
    touch()
  }
  const removePollutant = (name: string) => {
    setPollutants(pollutants.filter((p) => p.name !== name).map((p) => (p.coPoll === name ? { ...p, coPoll: '*', coFrac: '0' } : p)))
    setBuildup(buildup.filter((b) => b.pollutant !== name))
    setWashoff(washoff.filter((w) => w.pollutant !== name))
    setLoadings(Object.fromEntries(Object.entries(loadings).map(([s, m]) => [s, Object.fromEntries(Object.entries(m).filter(([k]) => k !== name))])))
    setTreatment(treatment.filter((t) => t.pollutant !== name))
    if (selPoll === name) setSelPoll(null)
    touch()
  }

  // ------------------------------------------------------------ land uses
  const patchLandUse = (name: string, patch: Partial<LandUse>) => {
    setLanduses((ls) => ls.map((l) => (l.name === name ? { ...l, ...patch } : l)))
    touch()
  }
  const renameLandUse = (from: string, to: string) => {
    const r = renameEverywhere('landuse', from, to, { pollutants, buildup, washoff, coverage })
    setLanduses(landuses.map((l) => (l.name === from ? { ...l, name: to } : l)))
    setBuildup(r.buildup)
    setWashoff(r.washoff)
    setCoverage(r.coverage)
    if (selLu === from) setSelLu(to)
    touch()
  }
  const addLandUse = () => {
    const taken = landuses.map((l) => l.name)
    const n = ['Residential', 'Commercial', 'Industrial', 'Open_space', 'Roads'].find((x) => !taken.some((t) => t.toUpperCase() === x.toUpperCase())) ?? uniqueName('Landuse', taken)
    setLanduses([...landuses, { name: n, sweepInterval: '0', availability: '0', lastSwept: '0' }])
    setSelLu(n)
    touch()
  }
  const duplicateLandUse = (name: string) => {
    const src = landuses.find((l) => l.name === name)
    if (!src) return
    const n = uniqueName(`${name}_copy`, landuses.map((l) => l.name))
    setLanduses([...landuses, { ...src, name: n }])
    setBuildup([...buildup, ...buildup.filter((b) => b.landuse === name).map((b) => ({ ...b, landuse: n }))])
    setWashoff([...washoff, ...washoff.filter((w) => w.landuse === name).map((w) => ({ ...w, landuse: n }))])
    setSelLu(n)
    touch()
  }
  const removeLandUse = (name: string) => {
    setLanduses(landuses.filter((l) => l.name !== name))
    setBuildup(buildup.filter((b) => b.landuse !== name))
    setWashoff(washoff.filter((w) => w.landuse !== name))
    setCoverage(Object.fromEntries(Object.entries(coverage).map(([s, m]) => [s, Object.fromEntries(Object.entries(m).filter(([k]) => k !== name))])))
    if (selLu === name) setSelLu(null)
    touch()
  }
  const getB = (l: string, p: string): Buildup =>
    buildup.find((b) => b.landuse === l && b.pollutant === p) ?? { landuse: l, pollutant: p, fn: 'NONE', c1: '0', c2: '0', c3: '0', perUnit: 'AREA' }
  const getW = (l: string, p: string): Washoff =>
    washoff.find((w) => w.landuse === l && w.pollutant === p) ?? { landuse: l, pollutant: p, fn: 'NONE', c1: '0', c2: '0', sweep: '0', bmp: '0' }
  const setB = (l: string, p: string, patch: Partial<Buildup>) => {
    const cur = { ...getB(l, p), ...patch }
    setBuildup([...buildup.filter((b) => !(b.landuse === l && b.pollutant === p)), cur])
    touch()
  }
  const setW = (l: string, p: string, patch: Partial<Washoff>) => {
    const cur = { ...getW(l, p), ...patch }
    setWashoff([...washoff.filter((w) => !(w.landuse === l && w.pollutant === p)), cur])
    touch()
  }
  const configured = (l: string, p: string) => getB(l, p).fn !== 'NONE' || getW(l, p).fn !== 'NONE'

  // ------------------------------------------------------------ grids
  const shownSubs = subs.filter((s) => s.toLowerCase().includes(subFilter.trim().toLowerCase()))
  const setCells = (setter: typeof setCoverage) => (cells: { row: string; col: string; value: string }[]) => {
    setter((c) => {
      const next = { ...c }
      for (const { row, col, value } of cells) next[row] = { ...(next[row] ?? {}), [col]: value }
      return next
    })
    touch()
  }
  const fillColumn = (setter: typeof setCoverage, col: string, value: string, others?: string[]) => {
    setter((c) => {
      const next = { ...c }
      for (const s of shownSubs) {
        const row = { ...(next[s] ?? {}), [col]: value }
        for (const o of others ?? []) if (o !== col) row[o] = ''
        next[s] = row
      }
      return next
    })
    touch()
  }
  const clearRow = (setter: typeof setCoverage, row: string) => {
    setter((c) => ({ ...c, [row]: {} }))
    touch()
  }
  const covered = subs.filter((s) => coverageTotal(coverage[s]) > 0).length
  const loaded = subs.filter((s) => coverageTotal(loadings[s]) > 0).length
  const areaUnit = us ? 'acre' : 'hectare'
  const massUnit = (perUnit: string) => `${us ? 'lb' : 'kg'} per ${perUnit === 'CURB' ? (us ? 'ft of curb' : 'm of curb') : areaUnit}`

  // ------------------------------------------------------------ treatment
  const patchTreatment = (i: number, patch: Partial<Treatment>) => {
    setTreatment((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)))
    touch()
  }
  const addTreatment = () => {
    setTreatment([...treatment, { node: '', pollutant: poll?.name ?? pollutants[0]?.name ?? '', expr: 'R = 0.5' }])
    touch()
  }

  // ------------------------------------------------------------ menus
  const pollMenu = useMenu<string>()
  const luMenu = useMenu<string>()
  const covColMenu = useMenu<string>()
  const covRowMenu = useMenu<string>()
  const loadColMenu = useMenu<string>()
  const loadRowMenu = useMenu<string>()
  const trMenu = useMenu<number>()

  // ------------------------------------------------------------ frame
  const actions = (
    <>
      <ManualLink href={MANUAL_FOR[view]}>In the manual</ManualLink>
      {dirty && (
        <Button variant="ghost" size="sm" onClick={reset}>
          <Undo2 className="h-3.5 w-3.5" /> Discard
        </Button>
      )}
      <Button variant="primary" size="sm" disabled={!canSave || save.isPending} onClick={() => save.mutate()}>
        <Save className="h-3.5 w-3.5" /> {save.isPending ? 'Saving…' : 'Save'}
      </Button>
    </>
  )
  const header = (title: string, line: ReactNode) => (
    <ViewHeader title={title} actions={actions}>
      {line}
    </ViewHeader>
  )
  const saveBlock = overFull.length > 0 || badTreatment.length > 0 ? (
    <p className="m-0 mb-3 text-[12px] text-danger">
      Fix before saving: {[overFull.length > 0 && `${plural(overFull.length, 'subcatchment')} over 100 % on Coverage`, badTreatment.length > 0 && `${plural(badTreatment.length, 'treatment')} incomplete`].filter(Boolean).join('; ')}.
    </p>
  ) : null
  const goPollutants = (
    <Button size="sm" variant="primary" onClick={() => setView('pollutants')}>
      Go to Pollutants
    </Button>
  )

  const views: Record<QualityView, ReactNode> = {
    // -------------------------------------------------------------- pollutants
    pollutants: (
      <>
        {header('Pollutants', 'What the runoff carries, and how much of it arrives in rain, groundwater and sewage.')}
        {saveBlock}
        {pollutants.length === 0 ? (
          <EmptyBox title="This model doesn’t track any pollutants yet. Total suspended solids (TSS) is the usual place to start.">
            <Button size="sm" variant="primary" onClick={() => addPollutant('TSS', 'MG/L')}>
              <Plus className="h-3.5 w-3.5" /> Add TSS
            </Button>
            <Button size="sm" variant="outline" onClick={() => addPollutant('Pollutant')}>
              <Plus className="h-3.5 w-3.5" /> Add another pollutant
            </Button>
          </EmptyBox>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
            <ItemList
              label="Pollutants"
              items={pollutants.map((p) => {
                const n = landuses.filter((l) => configured(l.name, p.name)).length
                return { name: p.name, sub: `${unitsLabel(p.units)} · ${n ? `on ${plural(n, 'land use')}` : 'no land uses'}` }
              })}
              selected={poll?.name}
              onSelect={setSelPoll}
              onMenu={pollMenu.open}
              footer={
                <Button size="sm" variant="ghost" className="w-full justify-start" onClick={() => addPollutant('Pollutant')}>
                  <Plus className="h-3.5 w-3.5" /> New pollutant
                </Button>
              }
            />
            {poll && (
              <div className="rounded-[var(--radius-panel)] border border-border bg-elevated">
                <FormSection title="Pollutant">
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
                    <NameField key={poll.name} label="Name" value={poll.name} problem={(v) => nameProblem(v, pollutants.map((p) => p.name).filter((n) => n !== poll.name))} onCommit={(v) => renamePollutant(poll.name, v)} />
                    <label className={labelCls}>
                      Units
                      <select className={fieldCls} value={poll.units} onChange={(e) => patchPollutant(poll.name, { units: e.target.value })}>
                        <option value="MG/L">mg/L</option>
                        <option value="UG/L">µg/L</option>
                        <option value="#/L">count/L</option>
                      </select>
                    </label>
                  </div>
                </FormSection>
                <FormSection title={`Concentration (${unitsLabel(poll.units)})`}>
                  <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3 xl:grid-cols-5">
                    {([
                      ['rain', 'In rain'],
                      ['gw', 'In groundwater'],
                      ['rdii', 'In RDII'],
                      ['dwf', 'In dry-weather flow'],
                      ['init', 'At start of run'],
                    ] as const).map(([k, label]) => (
                      <label key={k} className={labelCls}>
                        {label}
                        <input className={numCls} inputMode="decimal" value={poll[k]} onChange={(e) => patchPollutant(poll.name, { [k]: e.target.value })} />
                      </label>
                    ))}
                  </div>
                </FormSection>
                <FormSection title="Behavior">
                  <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
                    <label className={labelCls}>
                      Decay (1/day)
                      <input className={numCls} inputMode="decimal" value={poll.decay} onChange={(e) => patchPollutant(poll.name, { decay: e.target.value })} />
                    </label>
                    <label className={labelCls}>
                      Co-pollutant
                      <select className={fieldCls} value={poll.coPoll} onChange={(e) => patchPollutant(poll.name, { coPoll: e.target.value, ...(e.target.value === '*' ? { coFrac: '0' } : {}) })}>
                        <option value="*">None</option>
                        {pollutants.filter((o) => o.name !== poll.name).map((o) => (
                          <option key={o.name} value={o.name}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={labelCls}>
                      Fraction of co-pollutant
                      <input className={numCls} inputMode="decimal" disabled={poll.coPoll === '*'} value={poll.coFrac} onChange={(e) => patchPollutant(poll.name, { coFrac: e.target.value })} />
                    </label>
                    <div>
                      <label htmlFor="wq-snow-only" className={labelCls}>
                        Builds up only in snow
                      </label>
                      <div className="mt-2.5">
                        <Switch id="wq-snow-only" checked={poll.snowOnly === 'YES'} onCheckedChange={(on) => patchPollutant(poll.name, { snowOnly: on ? 'YES' : 'NO' })} />
                      </div>
                    </div>
                  </div>
                </FormSection>
                <FormSection title="Used in">
                  <UsedIn
                    items={[
                      [plural(landuses.filter((l) => configured(l.name, poll.name)).length, 'land use'), 'landuses'],
                      [plural(subs.filter((s) => Number(loadings[s]?.[poll.name]) > 0).length, 'subcatchment') + ' with initial buildup', 'loadings'],
                      [plural(treatment.filter((t) => t.pollutant === poll.name).length, 'treatment'), 'treatment'],
                    ]}
                    onGo={(v) => (v === 'landuses' && setLuPoll(poll.name), setView(v))}
                  />
                </FormSection>
              </div>
            )}
          </div>
        )}
        {pollMenu.render((name) => [
          { label: 'Duplicate', icon: <Copy className="h-3.5 w-3.5" />, onSelect: () => duplicatePollutant(name) },
          { kind: 'separator' },
          { label: 'Delete', hint: 'with its buildup and washoff', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onSelect: () => removePollutant(name) },
        ])}
      </>
    ),

    // -------------------------------------------------------------- treatment
    treatment: (
      <>
        {header('Treatment', 'Removal of pollutants as flow passes through a node, such as a pond or a treatment unit.')}
        {saveBlock}
        {pollutants.length === 0 ? (
          <EmptyBox title="Add a pollutant before setting how nodes treat it.">{goPollutants}</EmptyBox>
        ) : treatment.length === 0 ? (
          <EmptyBox title="No node treats any pollutant.">
            <Button size="sm" variant="primary" onClick={addTreatment}>
              <Plus className="h-3.5 w-3.5" /> Add treatment
            </Button>
          </EmptyBox>
        ) : (
          <>
            <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-border text-[11.5px] text-muted">
                    <th className="w-48 px-3 py-2 font-medium">Node</th>
                    <th className="w-40 px-1 py-2 font-medium">Pollutant</th>
                    <th className="px-1 py-2 font-medium">Expression</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {treatment.map((t, i) => {
                    const exprErr = treatmentProblem(t.expr, pollutants.map((p) => p.name))
                    const nodeErr = !t.node.trim() ? 'Choose a node' : nodes.length && !nodes.includes(t.node) ? 'No node has this name' : null
                    return (
                      <tr key={i} className="border-b border-border/60 align-top last:border-0" onContextMenu={(e) => trMenu.open(e, i)}>
                        <td className="px-2 py-1.5">
                          <input className={cn('field h-8 w-full text-[12.5px]', nodeErr && 'border-danger')} list="wq-nodes" value={t.node} placeholder="Node" aria-label="Node" onChange={(e) => patchTreatment(i, { node: e.target.value.trim() })} />
                          {nodeErr && <span className={cn('mt-0.5 block text-[11.5px]', t.node.trim() ? 'text-warning' : 'text-danger')}>{nodeErr}</span>}
                        </td>
                        <td className="px-1 py-1.5">
                          <select className="field h-8 w-full text-[12.5px]" value={t.pollutant} aria-label="Pollutant" onChange={(e) => patchTreatment(i, { pollutant: e.target.value })}>
                            {pollutants.map((p) => (
                              <option key={p.name} value={p.name}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1 py-1.5">
                          <input className={cn('field h-8 w-full font-mono text-[12.5px]', exprErr && 'border-danger')} value={t.expr} aria-label="Expression" onChange={(e) => patchTreatment(i, { expr: e.target.value })} />
                          {exprErr && <span className="mt-0.5 block text-[11.5px] text-danger">{exprErr}</span>}
                        </td>
                        <td className="px-1 py-1.5 text-right">
                          <button type="button" aria-label={`Remove treatment of ${t.pollutant} at ${t.node || 'node'}`} onClick={() => (setTreatment(treatment.filter((_, j) => j !== i)), touch())} className="rounded p-1.5 text-muted hover:bg-danger/10 hover:text-danger">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <datalist id="wq-nodes">
                {nodes.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button size="sm" variant="outline" onClick={addTreatment}>
                <Plus className="h-3.5 w-3.5" /> Add treatment
              </Button>
              <p className="m-0 text-[12px] text-muted">
                <code className="text-fg-soft">R =</code> fraction removed, <code className="text-fg-soft">C =</code> concentration out. Can use FLOW, DEPTH, HRT, DT, AREA, a pollutant’s name or <code className="text-fg-soft">R_</code> plus its name.
              </p>
            </div>
          </>
        )}
        {trMenu.render((i) => [
          { label: 'Duplicate', icon: <Copy className="h-3.5 w-3.5" />, onSelect: () => (setTreatment([...treatment.slice(0, i + 1), { ...treatment[i]! }, ...treatment.slice(i + 1)]), touch()) },
          { kind: 'separator' },
          { label: 'Delete', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onSelect: () => (setTreatment(treatment.filter((_, j) => j !== i)), touch()) },
        ])}
      </>
    ),

    // -------------------------------------------------------------- land uses
    landuses: (
      <>
        {header('Land uses', 'How each pollutant builds up between storms and washes off in them, by type of land.')}
        {saveBlock}
        {landuses.length === 0 ? (
          <EmptyBox title="No land uses yet. Add one for each kind of surface, such as residential, commercial or roads.">
            <Button size="sm" variant="primary" onClick={addLandUse}>
              <Plus className="h-3.5 w-3.5" /> New land use
            </Button>
          </EmptyBox>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
            <ItemList
              label="Land uses"
              items={landuses.map((l) => ({ name: l.name, sub: plural(subs.filter((s) => Number(coverage[s]?.[l.name]) > 0).length, 'subcatchment') }))}
              selected={lu?.name}
              onSelect={setSelLu}
              onMenu={luMenu.open}
              footer={
                <Button size="sm" variant="ghost" className="w-full justify-start" onClick={addLandUse}>
                  <Plus className="h-3.5 w-3.5" /> New land use
                </Button>
              }
            />
            {lu && (
              <div className="rounded-[var(--radius-panel)] border border-border bg-elevated">
                <FormSection title="Land use">
                  <NameField key={lu.name} label="Name" value={lu.name} problem={(v) => nameProblem(v, landuses.map((l) => l.name).filter((n) => n !== lu.name))} onCommit={(v) => renameLandUse(lu.name, v)} />
                </FormSection>
                <FormSection title="Street sweeping">
                  <div className="grid gap-3 sm:grid-cols-3">
                    {([
                      ['sweepInterval', 'Swept every (days)', '0 means never'],
                      ['availability', 'Fraction a sweeper can reach', ''],
                      ['lastSwept', 'Days since last swept', 'At the start of the run'],
                    ] as const).map(([k, label, hint]) => (
                      <label key={k} className={labelCls}>
                        {label}
                        <input className={numCls} inputMode="decimal" value={lu[k]} onChange={(e) => patchLandUse(lu.name, { [k]: e.target.value })} />
                        {hint && <span className="mt-0.5 block text-[11.5px] font-normal text-muted">{hint}</span>}
                      </label>
                    ))}
                  </div>
                </FormSection>
                <FormSection title="Buildup and washoff">
                  {pollutants.length === 0 ? (
                    <p className="m-0 text-[12.5px] text-muted">
                      No pollutants yet.{' '}
                      <button type="button" className="text-accent-soft hover:underline" onClick={() => setView('pollutants')}>
                        Add one on Pollutants
                      </button>
                    </p>
                  ) : (
                    luP && (
                      <>
                        <div role="tablist" aria-label="Pollutant" className="mb-3 flex flex-wrap gap-1.5">
                          {pollutants.map((p) => {
                            const on = p.name === luP.name
                            return (
                              <button
                                key={p.name}
                                type="button"
                                role="tab"
                                aria-selected={on}
                                onClick={() => setLuPoll(p.name)}
                                className={cn('inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12.5px]', on ? 'border-accent/60 bg-accent/15 text-fg' : 'border-border text-fg-soft hover:border-border-strong')}
                              >
                                {configured(lu.name, p.name) && <span className="h-1.5 w-1.5 rounded-full bg-ic-water" aria-label="set" />}
                                {p.name}
                              </button>
                            )
                          })}
                        </div>
                        <BuildupWashoff
                          b={getB(lu.name, luP.name)}
                          w={getW(lu.name, luP.name)}
                          units={unitsLabel(luP.units)}
                          massUnit={massUnit}
                          areaUnit={areaUnit}
                          series={seriesNames}
                          onB={(patch) => setB(lu.name, luP.name, patch)}
                          onW={(patch) => setW(lu.name, luP.name, patch)}
                        />
                      </>
                    )
                  )}
                </FormSection>
              </div>
            )}
          </div>
        )}
        {luMenu.render((name) => [
          { label: 'Duplicate', icon: <Copy className="h-3.5 w-3.5" />, onSelect: () => duplicateLandUse(name) },
          { kind: 'separator' },
          { label: 'Delete', hint: 'and its coverage', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onSelect: () => removeLandUse(name) },
        ])}
      </>
    ),

    // -------------------------------------------------------------- coverage
    coverage: (
      <>
        {header('Coverage', 'The percent of each subcatchment’s area under each land use.')}
        {saveBlock}
        {landuses.length === 0 ? (
          <EmptyBox title="Add land uses before saying how much of each subcatchment they cover.">
            <Button size="sm" variant="primary" onClick={() => setView('landuses')}>
              Go to Land uses
            </Button>
          </EmptyBox>
        ) : subs.length === 0 ? (
          <EmptyBox title="This model has no subcatchments." />
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <FilterBox value={subFilter} onChange={setSubFilter} placeholder="Filter subcatchments" />
              <p className="m-0 text-[12px] text-muted">
                {covered} of {plural(subs.length, 'subcatchment')} have a land use. Paste a block from a spreadsheet into any cell.
              </p>
            </div>
            <SubGrid
              rows={shownSubs}
              cols={landuses.map((l) => l.name)}
              colLabel={(c) => `${c.replace(/_/g, ' ')} %`}
              get={(r, c) => coverage[r]?.[c] ?? ''}
              set={setCells(setCoverage)}
              total={(r) => {
                const t = coverageTotal(coverage[r])
                return { text: t ? `${+t.toFixed(2)} %` : '—', bad: t > 100.0001, none: t === 0 }
              }}
              onColMenu={covColMenu.open}
              onRowMenu={covRowMenu.open}
            />
          </>
        )}
        {covColMenu.render((c) => [
          { kind: 'header', label: subFilter ? `${plural(shownSubs.length, 'shown subcatchment')}` : 'Every subcatchment' },
          { label: `Make all ${c.replace(/_/g, ' ')}`, hint: '100 %', onSelect: () => fillColumn(setCoverage, c, '100', landuses.map((l) => l.name)) },
          { label: `Clear ${c.replace(/_/g, ' ')}`, onSelect: () => fillColumn(setCoverage, c, '') },
        ])}
        {covRowMenu.render((r) => [{ label: `Clear ${r}`, onSelect: () => clearRow(setCoverage, r) }])}
      </>
    ),

    // -------------------------------------------------------------- loadings
    loadings: (
      <>
        {header('Initial buildup', `Pollutant already on each subcatchment when the run starts, in ${us ? 'lb per acre' : 'kg per hectare'}.`)}
        {saveBlock}
        {pollutants.length === 0 ? (
          <EmptyBox title="Add a pollutant before setting its initial buildup.">{goPollutants}</EmptyBox>
        ) : subs.length === 0 ? (
          <EmptyBox title="This model has no subcatchments." />
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <FilterBox value={subFilter} onChange={setSubFilter} placeholder="Filter subcatchments" />
              <p className="m-0 text-[12px] text-muted">
                {loaded ? `${loaded} of ${plural(subs.length, 'subcatchment')} start with buildup.` : 'Blank means buildup starts from the dry days set in Simulation options.'}
              </p>
            </div>
            <SubGrid
              rows={shownSubs}
              cols={pollutants.map((p) => p.name)}
              colLabel={(c) => c}
              get={(r, c) => loadings[r]?.[c] ?? ''}
              set={setCells(setLoadings)}
              onColMenu={loadColMenu.open}
              onRowMenu={loadRowMenu.open}
            />
          </>
        )}
        {loadColMenu.render((c) => [
          { kind: 'header', label: subFilter ? `${plural(shownSubs.length, 'shown subcatchment')}` : 'Every subcatchment' },
          { label: `Clear ${c}`, onSelect: () => fillColumn(setLoadings, c, '') },
        ])}
        {loadRowMenu.render((r) => [{ label: `Clear ${r}`, onSelect: () => clearRow(setLoadings, r) }])}
      </>
    ),
  }

  let body: ReactNode
  if (failed) body = <p className="text-[13px] text-danger">Couldn’t read [{failed}]: {(q[failed].error as Error)?.message}</p>
  else if (loading) body = <p className="text-[13px] text-muted">Loading…</p>
  else body = views[view]

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <QualityNav
        view={view}
        onChange={setView}
        counts={loading ? {} : { pollutants: pollutants.length, treatment: treatment.length, landuses: landuses.length, coverage: covered, loadings: loaded }}
        alerts={{ coverage: overFull.length > 0, treatment: badTreatment.length > 0 }}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-6xl px-5 pb-10 pt-5 sm:px-6">{body}</div>
      </div>
    </div>
  )
}

/** "3 land uses →" links to where each use is edited. */
function UsedIn({ items, onGo }: { items: [string, QualityView][]; onGo: (v: QualityView) => void }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
      {items.map(([text, v]) => (
        <button key={v} type="button" className="text-accent-soft hover:underline" onClick={() => onGo(v)}>
          {text}
        </button>
      ))}
    </div>
  )
}

/** One pollutant on one land use: buildup on the left, washoff on the right. */
function BuildupWashoff({
  b,
  w,
  units,
  massUnit,
  areaUnit,
  series,
  onB,
  onW,
}: {
  b: Buildup
  w: Washoff
  units: string
  massUnit: (perUnit: string) => string
  areaUnit: string
  series: string[]
  onB: (p: Partial<Buildup>) => void
  onW: (p: Partial<Washoff>) => void
}) {
  const bf = BUILDUP_FNS.find((f) => f.key === b.fn) ?? BUILDUP_FNS[0]!
  const wf = WASHOFF_FNS.find((f) => f.key === w.fn) ?? WASHOFF_FNS[0]!
  return (
    <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
      <div>
        <label className={labelCls}>
          Buildup between storms
          <select className={fieldCls} value={b.fn} onChange={(e) => onB({ fn: e.target.value })}>
            {BUILDUP_FNS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
          <span className="mt-0.5 block text-[11.5px] font-normal text-muted">{bf.help}</span>
        </label>
        {b.fn !== 'NONE' && (
          <div className="mt-3 grid grid-cols-2 items-end gap-3">
            {(['c1', 'c2', 'c3'] as const).map((k, i) =>
              bf.coeffs[i] ? (
                <label key={k} className={labelCls}>
                  {bf.coeffs[i]}
                  {i === 0 && <span className="font-normal text-muted"> ({massUnit(b.perUnit)})</span>}
                  {b.fn === 'EXT' && i === 2 ? (
                    <select className={fieldCls} value={b.c3} onChange={(e) => onB({ c3: e.target.value })}>
                      {!series.includes(b.c3) && <option value={b.c3}>{b.c3 && b.c3 !== '0' ? b.c3 : 'Choose a time series'}</option>}
                      {series.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input className={numCls} inputMode="decimal" value={b[k]} onChange={(e) => onB({ [k]: e.target.value })} />
                  )}
                </label>
              ) : null,
            )}
            <label className={labelCls}>
              Normalized by
              <select className={fieldCls} value={b.perUnit} onChange={(e) => onB({ perUnit: e.target.value })}>
                <option value="AREA">Area ({areaUnit})</option>
                <option value="CURB">Curb length</option>
              </select>
            </label>
          </div>
        )}
      </div>
      <div>
        <label className={labelCls}>
          Washoff in storms
          <select className={fieldCls} value={w.fn} onChange={(e) => onW({ fn: e.target.value })}>
            {WASHOFF_FNS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
          <span className="mt-0.5 block text-[11.5px] font-normal text-muted">{wf.help}</span>
        </label>
        {w.fn !== 'NONE' && (
          <div className="mt-3 grid grid-cols-2 items-end gap-3">
            {(['c1', 'c2'] as const).map((k, i) =>
              wf.coeffs[i] ? (
                <label key={k} className={labelCls}>
                  {wf.coeffs[i]}
                  {w.fn === 'EMC' && <span className="font-normal text-muted"> ({units})</span>}
                  <input className={numCls} inputMode="decimal" value={w[k]} onChange={(e) => onW({ [k]: e.target.value })} />
                </label>
              ) : null,
            )}
            <label className={labelCls}>
              Sweeping removal (%)
              <input className={numCls} inputMode="decimal" value={w.sweep} onChange={(e) => onW({ sweep: e.target.value })} />
            </label>
            <label className={labelCls}>
              BMP removal (%)
              <input className={numCls} inputMode="decimal" value={w.bmp} onChange={(e) => onW({ bmp: e.target.value })} />
            </label>
          </div>
        )}
      </div>
    </div>
  )
}
