/**
 * Groundwater: the aquifers under the catchment ([AQUIFERS]) and, for each
 * subcatchment, the aquifer under it, the node its groundwater drains to and
 * the coefficients of SWMM's lateral flow equation ([GROUNDWATER]). Edits
 * collect until Save, which writes both sections.
 */
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Copy, Droplets, Layers, MoreHorizontal, Plus, Save, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { ManualLink } from '../components/ManualLink'
import { SectionNav } from '../components/layout/SectionNav'
import { EmptyBox, FilterBox, ItemList, NameField, useMenu } from '../components/quality/QualityParts'
import { FormSection, ViewHeader } from '../components/storm/RainParts'
import { Button, Switch, useToast } from '../components/ui'
import {
  SOIL_TEXTURES,
  aquiferProblems,
  groundwaterProblems,
  lateralFlow,
  newAquifer,
  newGroundwater,
  parseAquifers,
  parseGroundwater,
  renameAquiferIn,
  serializeAquifers,
  serializeGroundwater,
  type Aquifer,
  type AquiferKey,
  type Groundwater,
} from '../lib/aquifers'
import { cn } from '../lib/cn'
import { MANUAL } from '../lib/manual'
import { freeName, validName } from '../lib/seriesData'

const SECTIONS = ['AQUIFERS', 'GROUNDWATER', 'SUBCATCHMENTS', 'JUNCTIONS', 'OUTFALLS', 'STORAGE', 'DIVIDERS', 'PATTERNS', 'OPTIONS'] as const
type SectionName = (typeof SECTIONS)[number]
type View = 'aquifers' | 'subcatchments'

const MANUAL_FOR: Record<View, string> = {
  aquifers: `${MANUAL.home}users-manual/appendix-c/#c-1-aquifer-editor`,
  subcatchments: `${MANUAL.home}users-manual/appendix-c/#c-6-groundwater-flow-editor`,
}

const labelCls = 'block text-[12px] font-medium text-fg-soft'
const fieldCls = 'field mt-1 block h-8 w-full py-0 text-[12.5px]'
const numCls = cn(fieldCls, 'text-right tabular-nums')
const cellCls = 'h-7 w-full min-w-[3.75rem] rounded border border-transparent bg-transparent px-2 text-right tabular-nums text-fg placeholder:text-muted/60 hover:border-border focus:border-accent focus:bg-surface focus:outline-none'
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const num = (s: string | undefined) => {
  const v = Number(String(s ?? '').trim())
  return String(s ?? '').trim() !== '' && Number.isFinite(v) ? v : null
}
const up = (s: string) => s.toUpperCase()

export function GroundwaterPage() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const view: View = params.get('section') === 'subcatchments' ? 'subcatchments' : 'aquifers'
  const setView = (v: View) => {
    const next = new URLSearchParams(params)
    if (v === 'aquifers') next.delete('section')
    else next.set('section', v)
    setParams(next, { replace: true })
  }

  const results = useQueries({ queries: SECTIONS.map((s) => ({ queryKey: ['section', s], queryFn: () => api.getSection(s), retry: false })) })
  const q = Object.fromEntries(SECTIONS.map((s, i) => [s, results[i]!])) as Record<SectionName, (typeof results)[number]>
  const loading = results.some((r) => r.isLoading)
  const failed = (['AQUIFERS', 'GROUNDWATER', 'SUBCATCHMENTS'] as const).find((s) => q[s].isError)
  const rowsOf = (s: SectionName) => (q[s].data?.rows ?? []).map((r) => r.values.map((v) => v.replace(/^"(.*)"$/, '$1')))
  const option = (k: string) => rowsOf('OPTIONS').find((r) => up(r[0] ?? '') === k)?.[1] ?? ''
  const us = ['CFS', 'GPM', 'MGD', ''].includes(up(option('FLOW_UNITS')))
  const L = us ? 'ft' : 'm'
  const rate = us ? 'in/hr' : 'mm/hr'
  const ignored = up(option('IGNORE_GROUNDWATER')) === 'YES'

  // The model's subcatchments (area, outlet) and nodes (invert, rim).
  const subs = useMemo(() => rowsOf('SUBCATCHMENTS').filter((r) => r[0]).map((r) => ({ name: r[0]!, outlet: r[2] ?? '', area: num(r[3]) ?? 0 })), [q.SUBCATCHMENTS.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const nodes = useMemo(() => {
    const m = new Map<string, { name: string; invert: number | null; rim: number | null }>()
    for (const s of ['JUNCTIONS', 'STORAGE'] as const)
      for (const r of rowsOf(s)) if (r[0]) m.set(up(r[0]), { name: r[0], invert: num(r[1]), rim: num(r[1]) != null && num(r[2]) != null ? num(r[1])! + num(r[2])! : null })
    for (const s of ['OUTFALLS', 'DIVIDERS'] as const) for (const r of rowsOf(s)) if (r[0]) m.set(up(r[0]), { name: r[0], invert: num(r[1]), rim: null })
    return m
  }, [q.JUNCTIONS.data, q.STORAGE.data, q.OUTFALLS.data, q.DIVIDERS.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const patterns = useMemo(() => [...new Set(rowsOf('PATTERNS').map((r) => r[0] ?? '').filter(Boolean))], [q.PATTERNS.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const [aquifers, setAquifers] = useState<Aquifer[]>([])
  const [gw, setGw] = useState<Groundwater[]>([])
  const [dirty, setDirty] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [overrides, setOverrides] = useState(false)
  const [addAq, setAddAq] = useState('')
  const [focusSub, setFocusSub] = useState<string | null>(null)

  const reset = () => {
    setAquifers(parseAquifers(q.AQUIFERS.data?.rows ?? []))
    setGw(parseGroundwater(q.GROUNDWATER.data?.rows ?? []))
    setDirty(false)
  }
  useEffect(() => {
    if (!loading && !dirty) reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, q.AQUIFERS.data, q.GROUNDWATER.data])
  const touch = () => setDirty(true)

  const aqMap = useMemo(() => new Map(aquifers.map((a) => [up(a.name), a])), [aquifers])
  const nodeSet = useMemo(() => new Set(nodes.keys()), [nodes])
  const aq = aquifers.find((a) => a.name === sel) ?? aquifers[0]
  const usersOf = (name: string) => gw.filter((g) => up(g.aquifer) === up(name))
  const badAquifers = aquifers.filter((a) => aquiferProblems(a).length > 0)
  const rowProblems = useMemo(() => new Map(gw.map((g) => [g.sub, groundwaterProblems(g, { aquifers: aqMap, nodes: nodeSet })])), [gw, aqMap, nodeSet])
  const badRows = gw.filter((g) => (rowProblems.get(g.sub) ?? []).length > 0)
  const unknownSubs = gw.filter((g) => !subs.some((s) => up(s.name) === up(g.sub)))
  const canSave = dirty && badAquifers.length === 0 && badRows.length === 0

  const save = useMutation({
    mutationFn: async () => {
      await api.putSection('AQUIFERS', { rows: serializeAquifers(aquifers).map((r) => ({ values: r.values, comment: '' })) })
      await api.putSection('GROUNDWATER', { rows: serializeGroundwater(gw).map((r) => ({ values: r.values, comment: '' })) })
    },
    onSuccess: () => {
      setDirty(false)
      for (const k of ['section', 'network', 'inp', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Saved groundwater', description: 'Run the model to see groundwater flow to the nodes.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t save groundwater', description: e.message, tone: 'danger' }),
  })
  const turnOn = useMutation({
    mutationFn: async () => {
      const rows = (q.OPTIONS.data?.rows ?? []).map((r) => (up(r.values[0] ?? '') === 'IGNORE_GROUNDWATER' ? { ...r, values: [r.values[0]!, 'NO'] } : r))
      await api.putSection('OPTIONS', { rows: rows.map((r) => ({ values: r.values, comment: r.comment ?? '' })) })
    },
    onSuccess: () => {
      for (const k of ['section', 'inp', 'project', 'sim-options']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Groundwater is on', description: 'Simulation options no longer ignore it.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t change the option', description: e.message, tone: 'danger' }),
  })

  // ------------------------------------------------------------ aquifers
  const patchAq = (name: string, patch: Partial<Aquifer>) => {
    setAquifers((l) => l.map((a) => (a.name === name ? { ...a, ...patch } : a)))
    touch()
  }
  const addAquifer = (base = 'Aquifer') => {
    const n = freeName(base, aquifers.map((a) => a.name))
    setAquifers([...aquifers, newAquifer(n, us)])
    setSel(n)
    touch()
  }
  const renameAquifer = (from: string, to: string) => {
    setAquifers((l) => l.map((a) => (a.name === from ? { ...a, name: to } : a)))
    setGw((l) => renameAquiferIn(l, from, to))
    if (sel === from) setSel(to)
    touch()
  }
  const duplicateAquifer = (name: string) => {
    const src = aquifers.find((a) => a.name === name)
    if (!src) return
    const n = freeName(`${name}_copy`, aquifers.map((a) => a.name))
    setAquifers([...aquifers, { ...src, name: n }])
    setSel(n)
    touch()
  }
  const removeAquifer = (name: string) => {
    setAquifers((l) => l.filter((a) => a.name !== name))
    // Groundwater rows need an aquifer: they go with it.
    setGw((l) => l.filter((g) => up(g.aquifer) !== up(name)))
    if (sel === name) setSel(null)
    touch()
  }
  const fillTexture = (name: string, texture: string) => {
    const t = SOIL_TEXTURES.find((x) => x.name === texture)
    if (!t) return
    const k = us ? t.ksat : t.ksat * 25.4
    patchAq(name, {
      porosity: String(t.porosity),
      fieldCapacity: String(t.fc),
      wiltingPoint: String(t.wp),
      ksat: String(Number(k.toPrecision(3))),
      moisture: String(Number(((t.fc + t.wp) / 2).toFixed(3))),
    })
  }

  // ------------------------------------------------------------ subcatchments
  const shown = gw.filter((g) => !filter.trim() || g.sub.toLowerCase().includes(filter.trim().toLowerCase()) || g.node.toLowerCase().includes(filter.trim().toLowerCase()) || g.aquifer.toLowerCase().includes(filter.trim().toLowerCase()))
  const without = subs.filter((s) => !gw.some((g) => up(g.sub) === up(s.name)))
  const withoutShown = without.filter((s) => !filter.trim() || s.name.toLowerCase().includes(filter.trim().toLowerCase()))
  const patchGw = (sub: string, patch: Partial<Groundwater>) => {
    setGw((l) => l.map((g) => (g.sub === sub ? { ...g, ...patch } : g)))
    touch()
  }
  /** Groundwater for subcatchments that have none: drains to the subcatchment's outlet node, surface at its rim. */
  const addGroundwater = (names: string[], aquifer: string) => {
    if (!aquifer) return
    const rows = names.map((n) => {
      const s = subs.find((x) => x.name === n)
      const node = s && nodes.has(up(s.outlet)) ? nodes.get(up(s.outlet))! : null
      const a = aqMap.get(up(aquifer))
      const wt = num(a?.waterTable)
      const surface = node?.rim ?? (wt != null ? wt + (us ? 5 : 1.5) : 0)
      const row = newGroundwater(n, aquifer, node?.name ?? '', String(Number(surface.toFixed(3))))
      // Elevations follow the node: the aquifer bottom a little below its invert and the
      // water table at it, so flow starts as soon as recharge raises the water table.
      if (node?.invert != null) {
        row.bottom = String(Number((node.invert - (us ? 20 : 6)).toFixed(3)))
        row.waterTable = String(Number(node.invert.toFixed(3)))
      }
      return row
    })
    setGw([...gw, ...rows])
    if (rows.some((r) => r.bottom)) setOverrides(true)
    touch()
    toast({ title: `Added groundwater to ${plural(rows.length, 'subcatchment')}`, description: `Each drains to its outlet node: surface at the node’s rim, water table at its invert and aquifer bottom ${us ? '20 ft' : '6 m'} below. Check them against your site.`, tone: 'success' })
  }
  const fillColumn = (key: keyof Groundwater, value: string) => {
    const keep = new Set(shown.map((g) => g.sub))
    setGw((l) => l.map((g) => (keep.has(g.sub) ? { ...g, [key]: value } : g)))
    touch()
  }
  const pasteInto = (e: React.ClipboardEvent, sub: string, key: keyof Groundwater, keys: (keyof Groundwater)[]) => {
    const text = e.clipboardData.getData('text/plain')
    if (!text.includes('\t') && !text.includes('\n')) return
    e.preventDefault()
    const grid = text.replace(/\r/g, '').split('\n').filter((l) => l.length).map((l) => l.split('\t'))
    const r0 = shown.findIndex((g) => g.sub === sub)
    const c0 = keys.indexOf(key)
    setGw((l) => {
      const next = [...l]
      grid.forEach((cells, ri) => {
        const row = shown[r0 + ri]
        if (!row) return
        const i = next.findIndex((g) => g.sub === row.sub)
        const patch: Partial<Groundwater> = {}
        cells.forEach((v, ci) => {
          const k = keys[c0 + ci]
          if (k) (patch as Record<string, string>)[k] = v.trim()
        })
        next[i] = { ...next[i]!, ...patch }
      })
      return next
    })
    touch()
  }

  // ------------------------------------------------------------ menus
  const aqMenu = useMenu<string>()
  const rowMenu = useMenu<string>()
  const colMenu = useMenu<keyof Groundwater>()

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
  const notices = (
    <>
      {ignored && (gw.length > 0 || aquifers.length > 0) && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border border-warning/30 bg-warning/[0.06] px-3 py-2 text-[12.5px]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1 text-fg-soft">Simulation options ignore groundwater, so none of this is used in a run.</span>
          <Button size="sm" variant="outline" disabled={turnOn.isPending} onClick={() => turnOn.mutate()}>
            Use groundwater
          </Button>
        </div>
      )}
      {(badAquifers.length > 0 || badRows.length > 0) && (
        <p className="m-0 mb-3 text-[12px] text-danger">
          Fix before saving: {[badAquifers.length > 0 && `${plural(badAquifers.length, 'aquifer')} on Aquifers`, badRows.length > 0 && `${plural(badRows.length, 'subcatchment')} on Subcatchments`].filter(Boolean).join('; ')}.
        </p>
      )}
    </>
  )

  // ------------------------------------------------------------ aquifers view
  const field = (a: Aquifer, k: AquiferKey, label: string, unit?: string, hint?: string) => {
    const p = aquiferProblems(a).find((x) => x.field === k)
    return (
      <label key={k} className={labelCls} title={hint}>
        {label}
        {unit && <span className="font-normal text-muted"> ({unit})</span>}
        <input className={cn(numCls, p && 'border-danger')} inputMode="decimal" value={a[k]} aria-invalid={Boolean(p)} onChange={(e) => patchAq(a.name, { [k]: e.target.value })} />
        {p && <span className="mt-0.5 block text-[11.5px] font-normal text-danger">{p.text}</span>}
      </label>
    )
  }
  const aquifersView = (
    <>
      {header('Aquifers', 'The soil and water table under subcatchments, which feed groundwater to the drainage system.')}
      {notices}
      {aquifers.length === 0 ? (
        <EmptyBox icon={Layers} title="This model has no aquifers yet. Add one, then give subcatchments groundwater that drains to a node.">
          <Button size="sm" variant="primary" onClick={() => addAquifer()}>
            <Plus className="h-3.5 w-3.5" /> New aquifer
          </Button>
        </EmptyBox>
      ) : (
        aq && (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
            <ItemList
              label="Aquifers"
              items={aquifers.map((a) => {
                const n = usersOf(a.name).length
                return { name: a.name, sub: aquiferProblems(a).length ? <span className="text-danger">Needs fixing</span> : n ? `under ${plural(n, 'subcatchment')}` : 'not used yet' }
              })}
              selected={aq.name}
              onSelect={setSel}
              onMenu={aqMenu.open}
              footer={
                <Button size="sm" variant="ghost" className="w-full justify-start" onClick={() => addAquifer()}>
                  <Plus className="h-3.5 w-3.5" /> New aquifer
                </Button>
              }
            />
            <div className="rounded-[var(--radius-panel)] border border-border bg-elevated">
              <FormSection title="Aquifer">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
                  <NameField
                    key={aq.name}
                    label="Name"
                    value={aq.name}
                    problem={(v) => (!v ? 'Give it a name' : !validName(v) ? 'No spaces, quotes, semicolons or brackets' : aquifers.some((o) => o.name !== aq.name && up(o.name) === up(v)) ? 'Another aquifer has this name' : null)}
                    onCommit={(v) => renameAquifer(aq.name, v)}
                  />
                  <label className={labelCls}>
                    Fill from soil texture
                    <select className={fieldCls} value="" onChange={(e) => fillTexture(aq.name, e.target.value)}>
                      <option value="">Pick a texture…</option>
                      {SOIL_TEXTURES.map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <UsedBy names={usersOf(aq.name).map((g) => g.sub)} onGo={(s) => (setFilter(s), setFocusSub(s), setView('subcatchments'))} />
              </FormSection>
              <FormSection title="Soil" aside={<SoilBar a={aq} />}>
                <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-4">
                  {field(aq, 'porosity', 'Porosity', 'fraction', 'Volume of voids ÷ total soil volume')}
                  {field(aq, 'fieldCapacity', 'Field capacity', 'fraction', 'Water left after the soil drains fully; below it, water no longer drains down')}
                  {field(aq, 'wiltingPoint', 'Wilting point', 'fraction', 'Water left in a well-dried soil; moisture can’t fall below it')}
                  {field(aq, 'moisture', 'Starting moisture', 'fraction', 'Moisture of the unsaturated zone at the start of the run')}
                </div>
              </FormSection>
              <FormSection title="Water movement">
                <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-4">
                  {field(aq, 'ksat', 'Conductivity', rate, 'Saturated hydraulic conductivity')}
                  {field(aq, 'kSlope', 'Conductivity slope', undefined, 'Slope of log(conductivity) against moisture deficit')}
                  {field(aq, 'tSlope', 'Tension slope', us ? 'in' : 'mm', 'Slope of soil tension against moisture content')}
                  {field(aq, 'seepage', 'Deep loss rate', rate, 'Percolation to deep groundwater when the water table is at the surface')}
                </div>
              </FormSection>
              <FormSection title="Levels and evaporation">
                <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-4">
                  {field(aq, 'bottom', 'Bottom elevation', L)}
                  {field(aq, 'waterTable', 'Starting water table', L, 'Water table elevation at the start of the run')}
                  {field(aq, 'etUpper', 'Upper zone ET', 'fraction', 'Share of unused surface evaporation taken from the unsaturated zone')}
                  {field(aq, 'etDepth', 'Lower ET depth', L, 'Deepest the water table can be below the surface and still lose water to evaporation')}
                  <label className={labelCls}>
                    Upper ET pattern
                    <select className={fieldCls} value={aq.pattern} onChange={(e) => patchAq(aq.name, { pattern: e.target.value })}>
                      <option value="">None</option>
                      {[...new Set([...patterns, ...(aq.pattern ? [aq.pattern] : [])])].map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </FormSection>
            </div>
          </div>
        )
      )}
      {aqMenu.render((name) => [
        { label: 'Duplicate', icon: <Copy className="h-3.5 w-3.5" />, onSelect: () => duplicateAquifer(name) },
        { label: 'Show its subcatchments', icon: <Droplets className="h-3.5 w-3.5" />, disabled: usersOf(name).length === 0, onSelect: () => (setFilter(name), setView('subcatchments')) },
        { kind: 'separator' },
        { label: usersOf(name).length ? `Delete, with ${plural(usersOf(name).length, 'subcatchment')}’ groundwater` : 'Delete', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onSelect: () => removeAquifer(name) },
      ])}
    </>
  )

  // ------------------------------------------------------------ subcatchments view
  const COLS: { key: keyof Groundwater; label: string; unit?: string; hint: string; blank?: string; opt?: boolean }[] = [
    { key: 'surface', label: 'Surface', unit: L, hint: 'Ground surface elevation above the aquifer' },
    { key: 'a1', label: 'A1', hint: 'Groundwater flow coefficient' },
    { key: 'b1', label: 'B1', hint: 'Groundwater flow exponent' },
    { key: 'a2', label: 'A2', hint: 'Surface water flow coefficient' },
    { key: 'b2', label: 'B2', hint: 'Surface water flow exponent' },
    { key: 'a3', label: 'A3', hint: 'Surface water–groundwater interaction coefficient' },
    { key: 'dsw', label: 'Node depth', unit: L, hint: 'Fixed surface water depth at the node; 0 uses the routed depth' },
    { key: 'threshold', label: 'Threshold', unit: L, hint: 'Water table elevation before any flow; blank uses the node’s invert', blank: 'invert' },
    { key: 'bottom', label: 'Bottom', unit: L, hint: 'Aquifer bottom here; blank uses the aquifer’s', blank: 'aquifer', opt: true },
    { key: 'waterTable', label: 'Water table', unit: L, hint: 'Starting water table here; blank uses the aquifer’s', blank: 'aquifer', opt: true },
    { key: 'moisture', label: 'Moisture', hint: 'Starting unsaturated zone moisture here; blank uses the aquifer’s', blank: 'aquifer', opt: true },
  ]
  const cols = COLS.filter((c) => overrides || !c.opt)
  const pasteKeys: (keyof Groundwater)[] = ['aquifer', 'node', ...cols.map((c) => c.key)]
  const focus = gw.find((g) => g.sub === focusSub) ?? shown[0]
  const subcatchmentsView = (
    <>
      {header('Subcatchments', 'The aquifer under each subcatchment, the node its groundwater flows to, and how fast.')}
      {notices}
      {aquifers.length === 0 ? (
        <EmptyBox icon={Layers} title="Groundwater needs an aquifer under the subcatchments. Add one first.">
          <Button size="sm" variant="primary" onClick={() => (addAquifer(), setView('aquifers'))}>
            <Plus className="h-3.5 w-3.5" /> New aquifer
          </Button>
        </EmptyBox>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <FilterBox value={filter} onChange={setFilter} placeholder="Filter subcatchments, nodes or aquifers" />
            <label className="flex items-center gap-2 text-[12.5px] text-fg-soft">
              <Switch checked={overrides} onCheckedChange={setOverrides} /> Aquifer overrides
            </label>
            {withoutShown.length > 0 && (
              <div className="ml-auto flex items-center gap-2 text-[12.5px] text-fg-soft">
                <span>Add groundwater to {filter.trim() ? plural(withoutShown.length, 'matching subcatchment') : `the ${plural(without.length, 'subcatchment')} without it`}, on</span>
                <select className="field h-8 w-40 text-[12.5px]" value={addAq || aquifers[0]!.name} onChange={(e) => setAddAq(e.target.value)} aria-label="Aquifer for the new rows">
                  {aquifers.map((a) => (
                    <option key={a.name}>{a.name}</option>
                  ))}
                </select>
                <Button size="sm" variant="outline" onClick={() => addGroundwater(withoutShown.map((s) => s.name), addAq || aquifers[0]!.name)}>
                  <Plus className="h-3.5 w-3.5" /> Add
                </Button>
              </div>
            )}
          </div>
          {gw.length === 0 ? (
            <EmptyBox icon={Layers} title={`None of the ${plural(subs.length, 'subcatchment')} has groundwater yet. Add it above: each one drains to its outlet node.`} />
          ) : (
            <>
              <div className="max-h-[calc(100%-1rem)] overflow-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
                <table className="w-full border-collapse text-left text-[12.5px]">
                  <thead className="sticky top-0 z-10 bg-elevated">
                    <tr className="border-b border-border text-[11.5px] text-muted">
                      <th className="px-3 py-2 font-medium">Subcatchment</th>
                      <th className="px-2 py-2 font-medium">Aquifer</th>
                      <th className="px-2 py-2 font-medium" title="The node that receives this subcatchment’s groundwater">
                        Drains to node
                      </th>
                      {cols.map((c) => (
                        <th key={c.key} className="group relative px-2 py-2 text-right font-medium" title={c.hint} onContextMenu={(e) => colMenu.open(e, c.key)}>
                          <button type="button" aria-label={`More for ${c.label}`} onClick={(e) => colMenu.open(e, c.key)} className="absolute left-0.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-muted opacity-0 hover:bg-fg/[0.08] hover:text-fg focus-visible:opacity-100 group-hover:opacity-100">
                            <MoreHorizontal className="h-3 w-3" />
                          </button>
                          {c.label}
                          {c.unit && <span className="font-normal"> ({c.unit})</span>}
                        </th>
                      ))}
                      <th className="w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((g) => {
                      const probs = rowProblems.get(g.sub) ?? []
                      const on = g.sub === focus?.sub
                      return (
                        <tr key={g.sub} className={cn('border-b border-border/60 last:border-0', on && 'bg-accent/[0.06]')} onFocusCapture={() => setFocusSub(g.sub)} onContextMenu={(e) => rowMenu.open(e, g.sub)}>
                          <td className="whitespace-nowrap px-3 py-0.5 font-medium text-fg">
                            {probs.length > 0 && (
                              <span title={probs.join('\n')}>
                                <AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-danger" aria-label={probs.join('. ')} />
                              </span>
                            )}
                            {g.sub}
                          </td>
                          <td className="px-1 py-0.5">
                            <select className={cn(cellCls, 'min-w-[8rem] text-left')} value={g.aquifer} aria-label={`${g.sub} aquifer`} onChange={(e) => patchGw(g.sub, { aquifer: e.target.value })}>
                              {!aqMap.has(up(g.aquifer)) && <option value={g.aquifer}>{g.aquifer || '—'}</option>}
                              {aquifers.map((a) => (
                                <option key={a.name}>{a.name}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1 py-0.5">
                            <input className={cn(cellCls, 'min-w-[7rem] text-left', !nodeSet.has(up(g.node)) && 'text-danger')} list="gw-nodes" value={g.node} aria-label={`${g.sub} node`} onChange={(e) => patchGw(g.sub, { node: e.target.value })} onPaste={(e) => pasteInto(e, g.sub, 'node', pasteKeys)} />
                          </td>
                          {cols.map((c) => (
                            <td key={c.key} className="px-1 py-0.5">
                              <input className={cellCls} inputMode="decimal" value={g[c.key]} placeholder={c.blank} aria-label={`${g.sub} ${c.label}`} onChange={(e) => patchGw(g.sub, { [c.key]: e.target.value })} onPaste={(e) => pasteInto(e, g.sub, c.key, pasteKeys)} />
                            </td>
                          ))}
                          <td className="px-1">
                            <button type="button" aria-label={`More for ${g.sub}`} onClick={(e) => rowMenu.open(e, g.sub)} className="grid h-6 w-6 place-items-center rounded text-muted hover:bg-fg/[0.08] hover:text-fg">
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <datalist id="gw-nodes">
                  {[...nodes.values()].map((n) => (
                    <option key={n.name} value={n.name} />
                  ))}
                </datalist>
              </div>
              {shown.length === 0 && <p className="m-0 mt-2 text-[12px] text-muted">No subcatchment matches the filter.</p>}
              {unknownSubs.length > 0 && <p className="m-0 mt-2 text-[12px] text-warning">{plural(unknownSubs.length, 'row')} name a subcatchment the model doesn’t have: {unknownSubs.slice(0, 5).map((g) => g.sub).join(', ')}.</p>}
              {focus && <FlowCheck g={focus} aquifer={aqMap.get(up(focus.aquifer))} node={nodes.get(up(focus.node))} area={subs.find((s) => up(s.name) === up(focus.sub))?.area ?? 0} us={us} problems={rowProblems.get(focus.sub) ?? []} />}
            </>
          )}
        </>
      )}
      {rowMenu.render((sub) => [
        { label: 'Lateral flow ∝ head difference', hint: 'B1 = B2 = 1, A2 = A1, A3 = 0', onSelect: () => patchGw(sub, { b1: '1', b2: '1', a2: gw.find((g) => g.sub === sub)?.a1 ?? '0', a3: '0' }) },
        { label: 'Drain to its outlet node', disabled: !subs.some((s) => s.name === sub && nodes.has(up(s.outlet))), onSelect: () => patchGw(sub, { node: nodes.get(up(subs.find((s) => s.name === sub)!.outlet))!.name }) },
        { kind: 'separator' },
        { label: 'Remove groundwater', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onSelect: () => (setGw((l) => l.filter((g) => g.sub !== sub)), touch()) },
      ])}
      {colMenu.render((key) => {
        const c = COLS.find((x) => x.key === key)!
        const first = shown[0]?.[key] ?? ''
        return [
          { kind: 'header', label: filter.trim() ? plural(shown.length, 'shown row') : 'Every row' },
          { label: `Set ${c.label} to ${first || (c.blank ? `blank (${c.blank})` : '0')}`, hint: 'from the first row', onSelect: () => fillColumn(key, first) },
          ...(c.blank ? [{ label: `Clear ${c.label} (use the ${c.blank})`, onSelect: () => fillColumn(key, '') }] : []),
        ]
      })}
    </>
  )

  let body: ReactNode
  if (failed) body = <p className="text-[13px] text-danger">Couldn’t read [{failed}]: {(q[failed].error as Error)?.message}</p>
  else if (loading) body = <p className="text-[13px] text-muted">Loading…</p>
  else body = view === 'aquifers' ? aquifersView : subcatchmentsView

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <SectionNav
        label="Groundwater"
        tone="text-ic-water"
        value={view}
        onChange={(v) => setView(v as View)}
        items={[
          { id: 'aquifers', label: 'Aquifers', group: 'Groundwater', icon: Layers, count: loading ? null : aquifers.length },
          { id: 'subcatchments', label: 'Subcatchments', group: 'Groundwater', icon: Droplets, count: loading ? null : gw.length },
        ]}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className={cn('mx-auto px-5 pb-10 pt-5 sm:px-6', view === 'subcatchments' ? 'max-w-[1440px]' : 'max-w-6xl')}>{body}</div>
      </div>
    </div>
  )
}

/** Porosity, field capacity and wilting point as one bar, so their order shows at a glance. */
function SoilBar({ a }: { a: Aquifer }) {
  const p = num(a.porosity)
  const f = num(a.fieldCapacity)
  const w = num(a.wiltingPoint)
  if (p == null || f == null || w == null || !(w < f && f < p && p < 1)) return null
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`
  return (
    <div className="flex w-56 items-center gap-2 text-[11px] text-muted" title={`Wilting point ${a.wiltingPoint} · field capacity ${a.fieldCapacity} · porosity ${a.porosity}`}>
      <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-fg/[0.08]">
        <span className="bg-ic-land/70" style={{ width: pct(w) }} />
        <span className="bg-ic-water/50" style={{ width: pct(f - w) }} />
        <span className="bg-ic-water/90" style={{ width: pct(p - f) }} />
      </div>
      <span>drains {(p - f).toFixed(2)}</span>
    </div>
  )
}

function UsedBy({ names, onGo }: { names: string[]; onGo: (s: string) => void }) {
  if (!names.length) return <p className="m-0 mt-2 text-[12px] text-muted">Not under any subcatchment yet.</p>
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
      <span className="text-muted">Under</span>
      {names.slice(0, 10).map((n) => (
        <button key={n} type="button" onClick={() => onGo(n)} className="rounded-md border border-border bg-fg/[0.03] px-1.5 py-0.5 font-mono text-fg hover:border-accent">
          {n}
        </button>
      ))}
      {names.length > 10 && <span className="text-muted">and {names.length - 10} more</span>}
    </div>
  )
}

/**
 * The selected row's flow at the start of a run: the lateral flow equation with
 * its numbers, so a coefficient that is off by orders of magnitude shows up
 * before the run.
 */
function FlowCheck({ g, aquifer, node, area, us, problems }: { g: Groundwater; aquifer?: Aquifer; node?: { name: string; invert: number | null }; area: number; us: boolean; problems: string[] }) {
  const L = us ? 'ft' : 'm'
  const bottom = num(g.bottom) ?? num(aquifer?.bottom)
  const table = num(g.waterTable) ?? num(aquifer?.waterTable)
  const invert = node?.invert ?? null
  const threshold = num(g.threshold) ?? invert
  const c = { a1: num(g.a1) ?? 0, b1: num(g.b1) ?? 0, a2: num(g.a2) ?? 0, b2: num(g.b2) ?? 0, a3: num(g.a3) ?? 0 }
  const ok = bottom != null && table != null && threshold != null && invert != null && !problems.length
  const hgw = ok ? table! - bottom! : 0
  const hcb = ok ? threshold! - bottom! : 0
  const hsw = ok ? invert! + (num(g.dsw) ?? 0) - bottom! : 0
  const q = ok ? lateralFlow(c, hgw, hsw, hcb) : 0
  const flowUnit = us ? 'cfs' : 'm³/s'
  return (
    <section className="mt-4 rounded-[var(--radius-panel)] border border-border bg-elevated px-4 py-3">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-[12px] font-semibold uppercase tracking-wide text-muted">
          {g.sub} at the start of a run
        </h2>
        <code className="text-[11.5px] text-muted">Q = A1 (Hgw − Hcb)^B1 − A2 (Hsw − Hcb)^B2 + A3 · Hgw · Hsw</code>
      </div>
      {ok ? (
        <p className="m-0 text-[12.5px] text-fg-soft">
          Water table {fmt(hgw)} {L} above the aquifer bottom, threshold {fmt(hcb)} {L}, water at node {node!.name} {fmt(hsw)} {L}:{' '}
          <span className={cn('font-medium', q < 0 ? 'text-warning' : 'text-fg')}>
            {fmt(q)} {us ? 'cfs per acre' : 'm³/s per ha'}
            {area > 0 && `, ${fmt(q * area)} ${flowUnit} from ${fmt(area)} ${us ? 'ac' : 'ha'}`}
          </span>
          {q === 0 && hgw <= hcb && ' (the water table starts at or below the threshold, so nothing flows until recharge raises it)'}
          {q < 0 && ' (water flows from the node into the aquifer)'}
          .
        </p>
      ) : (
        <p className="m-0 text-[12.5px] text-muted">{problems[0] ?? 'Needs the aquifer’s bottom and water table and the node’s invert to work this out.'}</p>
      )}
    </section>
  )
}

const fmt = (v: number) => (!Number.isFinite(v) ? '–' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : Number(v.toPrecision(3)).toString())
