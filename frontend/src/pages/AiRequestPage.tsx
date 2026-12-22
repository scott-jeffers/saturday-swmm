/**
 * AI model request: say what to model, then hand it to your own AI. Nothing
 * here runs an AI; see lib/aiRequest and the repo's ai-kit/ folder.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, ClipboardCopy, FolderDown, Loader2, Paperclip, TriangleAlert } from 'lucide-react'
import { api } from '../api/client'
import { AreaMap } from '../components/aiRequest/AreaMap'
import { Walkthrough } from '../components/aiRequest/Walkthrough'
import { Button, PageHeader, Panel, useToast } from '../components/ui'
import { cn } from '../lib/cn'
import { getPref, setPref } from '../lib/prefs'
import {
  areaKm2, areaLabel, defaultLayers, depthLabel, depthsFor, DURATIONS, LAYERS, newRequest, patternsFor, readDraft, requestProblems, requestText, RETURN_PERIODS,
  type AiRequest, type Box, type Choice, type LayerId, type ModelKind,
} from '../lib/aiRequest/request'
import { parseNoaaPfds, type NoaaReturnPeriodData } from '../lib/storm'
import { siteProgress } from '../viewer/siteProgress'
import type { StarterItem } from '../viewer/starterData'

const DRAFT = 'ai-request'
/** A first model bigger than this is slow to build and slow to check. */
const BIG_KM2 = 25
const CHOICES: { id: Choice; label: string }[] = [
  { id: 'find', label: 'Find online' },
  { id: 'file', label: 'My file' },
  { id: 'skip', label: 'Skip' },
]

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full shrink-0 rounded-md border border-border-strong bg-surface p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn('h-6 whitespace-nowrap rounded px-2.5 text-[12px]', value === o.id ? 'bg-accent-fill font-medium text-white' : 'text-fg-soft hover:text-fg')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const Label = ({ children }: { children: ReactNode }) => <span className="mb-1 block text-[12px] font-medium text-fg-soft">{children}</span>

export function AiRequestPage() {
  const { toast } = useToast()
  const [search, setSearch] = useSearchParams()
  const guide = search.get('view') === 'steps'
  const [r, setR] = useState<AiRequest>(() => readDraft(getPref(DRAFT, '')))
  const [own, setOwn] = useState<Partial<Record<LayerId, File[]>>>({})
  const [building, setBuilding] = useState(false)
  const [items, setItems] = useState<StarterItem[] | null>(null)
  const [copied, setCopied] = useState(false)
  const patch = (p: Partial<AiRequest>) => {
    setR((x) => ({ ...x, ...p }))
    setCopied(false)
    setItems(null)
  }
  const patchStorm = (p: Partial<AiRequest['storm']>) => setR((x) => ({ ...x, storm: { ...x.storm, ...p } }))
  useEffect(() => setPref(DRAFT, JSON.stringify(r)), [r])

  const progress = useSyncExternalStore(siteProgress.subscribe, siteProgress.get)
  const now = progress.get('starter') ?? progress.get('soils')

  // ---- rainfall: NOAA's table at the pin, read again when the pin moves
  const [table, setTable] = useState<{ at: string; data: NoaaReturnPeriodData[] } | null>(null)
  const [rain, setRain] = useState<'idle' | 'busy' | string>('idle')
  const at = r.pin ? `${r.pin.lat.toFixed(4)},${r.pin.lon.toFixed(4)}` : ''
  const typed = r.storm.source?.kind === 'typed'
  const asked = useRef('')
  const useNoaa = async (force: boolean) => {
    if (!r.pin || (!force && asked.current === at)) return
    asked.current = at
    const pin = r.pin
    setRain('busy')
    try {
      const data = parseNoaaPfds(await api.getNoaaPfds(pin.lat, pin.lon))
      if (asked.current !== at) return
      if (!data) throw new Error('NOAA sent something unexpected. Type the depths in instead.')
      setTable({ at, data })
      setR((x) => (!force && x.storm.source?.kind === 'typed' ? x : { ...x, storm: { ...x.storm, depths: depthsFor(data, x.storm.hours), source: { kind: 'noaa', lat: pin.lat, lon: pin.lon } } }))
      setRain('idle')
    } catch (e) {
      if (asked.current !== at) return
      // Depths read at another place would be wrong here.
      setR((x) => (x.storm.source?.kind === 'typed' ? x : { ...x, storm: { ...x.storm, depths: {}, source: null } }))
      setRain((e as Error).message)
    }
  }
  useEffect(() => {
    if (!at || typed) return
    const t = window.setTimeout(() => void useNoaa(false), 500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, typed])

  const setHours = (hours: number) => {
    const pattern = patternsFor(hours).includes(r.storm.pattern) ? r.storm.pattern : 'Type II'
    // Depths belong to a duration: take the new one's from the table, or ask again.
    const depths = table && table.at === at ? depthsFor(table.data, hours) : {}
    const have = Object.keys(depths).length > 0
    patchStorm({ hours, pattern, depths, source: have && r.pin ? { kind: 'noaa', lat: r.pin.lat, lon: r.pin.lon } : null })
    if (!have) asked.current = ''
    setCopied(false)
  }
  useEffect(() => {
    if (at && !typed && !Object.keys(r.storm.depths).length && asked.current === '') void useNoaa(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.storm.hours])

  const setArea = (area: Box) => patch({ area, pin: { lat: (area.south + area.north) / 2, lon: (area.west + area.east) / 2 } })
  const setKind = (kind: ModelKind) => {
    const layers = defaultLayers(kind)
    for (const l of LAYERS) if (r.layers[l.id].choice === 'file') layers[l.id] = r.layers[l.id]
    patch({ kind, layers })
  }
  const setLayer = (id: LayerId, choice: Choice) => patch({ layers: { ...r.layers, [id]: { ...r.layers[id], choice } } })
  const setFiles = (id: LayerId, files: File[]) => {
    setOwn((o) => ({ ...o, [id]: files }))
    patch({ layers: { ...r.layers, [id]: { choice: 'file', files: files.map((f) => f.name) } } })
  }

  // One line for each reason, not one for each layer it stopped.
  const missed = useMemo(() => {
    const by = new Map<string, string[]>()
    for (const i of items ?? []) if (!i.ok) by.set(i.note, [...(by.get(i.note) ?? []), i.label])
    return [...by]
  }, [items])
  const problems = useMemo(() => requestProblems(r), [r])
  const [tried, setTried] = useState(false)
  const depthOf = (y: number) => r.storm.depths[String(y)]

  const download = async () => {
    setTried(true)
    if (problems.length) return
    setBuilding(true)
    setItems(null)
    try {
      const { buildStarter } = await import('../viewer/starterData')
      const s = await buildStarter(r, own)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(s.blob)
      a.download = s.name
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 60000)
      setItems(s.items)
    } catch (e) {
      toast({ title: 'Couldn’t make the starter folder', description: (e as Error).message, tone: 'danger' })
    } finally {
      setBuilding(false)
    }
  }
  const copy = async () => {
    setTried(true)
    if (problems.length) return
    try {
      await navigator.clipboard.writeText(requestText(r, { starter: items !== null }))
      setCopied(true)
    } catch {
      toast({ title: 'Couldn’t copy', description: 'Open “Read the request” and copy the text from there.', tone: 'danger' })
    }
  }
  const text = requestText(r, { starter: items !== null })

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-6xl px-6 py-5">
        <PageHeader
          title="Have your AI build a model"
          description="Describe the model here, hand it to your own AI, then check its work on the map."
          actions={
            <Segmented
              label="What to show"
              value={guide ? 'steps' : 'form'}
              options={[
                { id: 'form', label: 'Request' },
                { id: 'steps', label: 'Step by step' },
              ]}
              onChange={(v) => setSearch(v === 'steps' ? { view: 'steps' } : {}, { replace: true })}
            />
          }
        />
        {guide ? (
          <Walkthrough onStart={() => setSearch({}, { replace: true })} />
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="grid min-w-0 gap-4">
              <Panel title="1. Where">
                <AreaMap area={r.area} pin={r.pin} onArea={setArea} onPin={(pin) => patch({ pin })} onPlace={(place) => patch({ place, name: r.name || place.split(',')[0]! })} />
                {r.area && (
                  <p className={cn('m-0 mt-2 text-[12px]', areaKm2(r.area) > BIG_KM2 ? 'text-warning' : 'text-muted')}>
                    {areaLabel(r.area, r.units)}
                    {areaKm2(r.area) > BIG_KM2 ? '. That’s a lot for a first model: streets and buildings won’t be downloaded here, and terrain will be coarser.' : ''}
                  </p>
                )}
              </Panel>

              <Panel title="2. What kind of model">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <Label>Model name</Label>
                    <input className="field h-8 w-full" value={r.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} placeholder="Mill Creek" />
                  </label>
                  <label className="block">
                    <Label>Coordinate system (optional)</Label>
                    <input className="field h-8 w-full" value={r.crs} maxLength={80} onChange={(e) => patch({ crs: e.target.value })} placeholder={r.units === 'us' ? 'AI picks State Plane, or type EPSG:2272' : 'AI picks UTM, or type EPSG:32618'} />
                  </label>
                  <div>
                    <Label>Model</Label>
                    <Segmented
                      label="Kind of model"
                      value={r.kind}
                      options={[
                        { id: '1d', label: '1D pipes' },
                        { id: '2d', label: '2D surface' },
                        { id: 'both', label: '1D and 2D' },
                      ]}
                      onChange={setKind}
                    />
                  </div>
                  <div>
                    <Label>Units</Label>
                    <Segmented
                      label="Units"
                      value={r.units}
                      options={[
                        { id: 'us', label: 'US (ft, cfs)' },
                        { id: 'si', label: 'SI (m, m³/s)' },
                      ]}
                      onChange={(units) => patch({ units })}
                    />
                  </div>
                </div>
              </Panel>

              <Panel title="3. What goes in it">
                <ul className="m-0 list-none p-0">
                  {LAYERS.map((l) => {
                    const { choice, files } = r.layers[l.id]
                    return (
                      <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border py-2 first:border-t-0 first:pt-0">
                        <span className="min-w-[11rem] flex-1">
                          <span className={cn('block text-[13px]', choice === 'skip' ? 'text-muted' : 'text-fg')}>{l.label}</span>
                          {choice === 'find' && <span className="block text-[11.5px] text-muted">{l.hint}</span>}
                          {choice === 'file' && (
                            <label className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] text-accent hover:underline">
                              <Paperclip className="h-3 w-3 shrink-0" aria-hidden />
                              <span className="break-all">{files.length ? files.join(', ') : 'Choose files'}</span>
                              <input type="file" multiple className="sr-only" aria-label={`Files for ${l.label}`} onChange={(e) => e.target.files?.length && setFiles(l.id, [...e.target.files])} />
                            </label>
                          )}
                        </span>
                        <Segmented label={l.label} value={choice} options={CHOICES} onChange={(c) => setLayer(l.id, c)} />
                      </li>
                    )
                  })}
                  <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border pt-3">
                    <span className="min-w-[11rem] flex-1 text-[13px] text-fg">If something can’t be found</span>
                    <Segmented
                      label="If something can’t be found"
                      value={r.missing}
                      options={[
                        { id: 'estimate', label: 'Estimate and flag it' },
                        { id: 'ask', label: 'Ask me' },
                      ]}
                      onChange={(missing) => patch({ missing })}
                    />
                  </li>
                </ul>
                <p className="m-0 mt-2 text-[11.5px] text-muted">For a shapefile, choose the .shp, .dbf, .shx and .prj together, or a .zip of them.</p>
              </Panel>

              <Panel title="4. Design storms">
                <div className="flex flex-wrap gap-x-5 gap-y-3">
                  <div>
                    <Label>Duration</Label>
                    <Segmented label="Duration" value={String(r.storm.hours)} options={DURATIONS.map((h) => ({ id: String(h), label: `${h} hr` }))} onChange={(h) => setHours(Number(h))} />
                  </div>
                  <label className="block">
                    <Label>Rainfall pattern</Label>
                    <select className="field h-8" value={r.storm.pattern} onChange={(e) => { patchStorm({ pattern: e.target.value }); setCopied(false) }}>
                      {patternsFor(r.storm.hours).map((p) => (
                        <option key={p} value={p}>SCS {p}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {RETURN_PERIODS.map((y) => {
                    const on = r.storm.years.includes(y)
                    const d = depthOf(y)
                    return (
                      <div key={y} className={cn('rounded-lg border p-2', on ? 'border-accent bg-accent/[0.07]' : 'border-border')}>
                        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-fg">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => {
                              patchStorm({ years: RETURN_PERIODS.filter((x) => (x === y ? !on : r.storm.years.includes(x))) })
                              setCopied(false)
                              setItems(null)
                            }}
                          />
                          {y}-year
                        </label>
                        {on ? (
                          <span className="mt-1 flex items-center gap-1 text-[12px] text-muted">
                            <input
                              key={`${y}-${r.units}-${d ?? ''}`}
                              className="field h-7 w-full min-w-0 text-[12px]"
                              inputMode="decimal"
                              aria-label={`${y}-year depth`}
                              defaultValue={d ? (r.units === 'si' ? (d * 25.4).toFixed(0) : d.toFixed(2)) : ''}
                              placeholder="depth"
                              onBlur={(e) => {
                                const v = Number(e.target.value)
                                const shown = d ? (r.units === 'si' ? (d * 25.4).toFixed(0) : d.toFixed(2)) : ''
                                if (e.target.value.trim() === shown) return
                                const depths = { ...r.storm.depths }
                                if (e.target.value.trim() && Number.isFinite(v) && v > 0) depths[String(y)] = r.units === 'si' ? v / 25.4 : v
                                else delete depths[String(y)]
                                patchStorm({ depths, source: Object.keys(depths).length ? { kind: 'typed' } : null })
                                setCopied(false)
                                setItems(null)
                              }}
                            />
                            {r.units === 'si' ? 'mm' : 'in'}
                          </span>
                        ) : (
                          <span className="mt-1 block text-[12px] text-muted">{d ? depthLabel(d, r.units) : '\u00a0'}</span>
                        )}
                      </div>
                    )
                  })}
                </div>
                <p className={cn('m-0 mt-2 text-[12px]', rain !== 'idle' && rain !== 'busy' ? 'text-warning' : 'text-muted')} role="status">
                  {rain === 'busy' ? 'Reading NOAA Atlas 14…'
                    : rain !== 'idle' ? `${rain} You can type the depths in.`
                    : typed ? 'Depths typed in by you.'
                    : r.storm.source?.kind === 'noaa' ? 'NOAA Atlas 14 at the red pin. Drag the pin to read it somewhere else, or type over a depth.'
                    : 'Choose the study area and the depths fill in from NOAA Atlas 14.'}{' '}
                  {r.pin && rain !== 'busy' && (typed || rain !== 'idle') && (
                    <button type="button" className="text-accent hover:underline" onClick={() => void useNoaa(true)}>
                      {typed ? 'Use NOAA depths' : 'Try again'}
                    </button>
                  )}
                </p>
              </Panel>

              <Panel title="5. Anything else the AI should know">
                <textarea
                  className="field min-h-24 w-full py-2 leading-relaxed"
                  aria-label="Comments for the AI"
                  maxLength={4000}
                  value={r.comments}
                  onChange={(e) => patch({ comments: e.target.value })}
                  placeholder="The culvert under Main St was replaced in 2023, use my file. Keep mesh cells near 20 ft downtown."
                />
              </Panel>
            </div>

            <div className="grid gap-4 lg:sticky lg:top-0">
              <Panel title="6. Send it to your AI">
                <ol className="m-0 list-none space-y-3 p-0">
                  <li>
                    <Button variant="primary" className="w-full justify-center" disabled={building} onClick={() => void download()}>
                      {building ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FolderDown className="h-4 w-4" aria-hidden />} Download starter folder
                    </Button>
                    <p className="m-0 mt-1 text-[11.5px] text-muted" role="status">
                      {building ? (now?.label ?? 'Working…') : 'Your request, your files and the public data we can fetch.'}
                    </p>
                  </li>
                  <li>
                    <Button variant="outline" className="w-full justify-center" disabled={building} onClick={() => void copy()}>
                      {copied ? <Check className="h-4 w-4 text-success" aria-hidden /> : <ClipboardCopy className="h-4 w-4" aria-hidden />} {copied ? 'Copied' : 'Copy request'}
                    </Button>
                    <p className="m-0 mt-1 text-[11.5px] text-muted">
                      {copied ? 'Paste it into your AI, with the starter folder open or attached.' : 'Paste it into Claude Code, Codex or your AI chat.'}
                    </p>
                  </li>
                </ol>
                {tried && problems.length > 0 && (
                  <ul className="m-0 mt-3 list-none space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-[12px] text-fg-soft" role="alert">
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
                {items && (
                  <ul className="m-0 mt-3 list-none space-y-1 border-t border-border pt-3 text-[12px]" aria-label="In the starter folder">
                    {items.filter((i) => i.ok).map((i) => (
                      <li key={i.label} className="flex items-start gap-1.5 text-fg">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden /> {i.label}
                      </li>
                    ))}
                    {missed.map(([note, labels]) => (
                      <li key={note} className="flex items-start gap-1.5">
                        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
                        <span className="min-w-0">
                          <span className="text-fg">{labels.join(', ')}</span>
                          <span className="block text-[11.5px] text-muted">Not included, so your AI will look for it. {note}</span>
                        </span>
                      </li>
                    ))}
                    {!items.length && <li className="text-muted">Your request, rain files and the AI’s instructions.</li>}
                  </ul>
                )}
                <details className="mt-3 border-t border-border pt-3 text-[12px]">
                  <summary className="cursor-pointer text-fg-soft hover:text-fg">Read the request</summary>
                  <pre className="m-0 mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-2.5 text-[11px] leading-relaxed text-fg-soft">{text}</pre>
                </details>
              </Panel>
              <Panel title="What happens next">
                <p className="m-0 text-[12.5px] leading-relaxed text-fg-soft">
                  Your AI collects the layers and gives you a .zip. Drop it on the start page to check each layer on the map before the model is built.
                </p>
                <button type="button" className="mt-2 text-[12.5px] text-accent hover:underline" onClick={() => setSearch({ view: 'steps' })}>
                  See every step
                </button>
                <p className="m-0 mt-3 border-t border-border pt-3 text-[11.5px] text-muted">
                  Saturday-SWMM doesn’t run an AI and never receives your files.{' '}
                  <button type="button" className="text-accent hover:underline" onClick={() => { setR(newRequest()); setOwn({}); setItems(null); setCopied(false); setTried(false); setTable(null); asked.current = ''; setRain('idle') }}>
                    Start over
                  </button>
                </p>
              </Panel>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
