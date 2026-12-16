/**
 * EPANET viewer: open an EPANET .inp, run it with EPANET 2.3 in this browser
 * (or read an .out from EPANET), and look at the network and its results on a
 * map, in tables and in graphs. Lives apart from the SWMM app: see entry.ts and
 * isolation.test.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, FileText, FolderOpen, Map as MapIcon, Pause, Play, Table2, X } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { useResolvedTheme } from '../lib/theme'
import { bounds, nodeCounts, parseEpanet, type EpModel } from './inp'
import { clock, EpanetOut, EpanetOutError, LINK_VARS, NODE_VARS, STATUS_TEXT, type LinkVar, type NodeVar } from './out'
import { runEpanet } from './engine/run'
import { findCrs, looksLikeLngLat, transformFor, type Placement, type ToLngLat } from './geo'
import { EpanetMap, KIND_COLOR, type Basemap, type Selection } from './EpanetMap'
import { fmt, RAMP, type Coloring } from './colors'
import { loadSaved, save } from './store'
import { looksLikeEpanet, takeHandedOff } from './entry'
import net1 from './examples/Net1.inp?raw'
import net2 from './examples/Net2.inp?raw'
import net3 from './examples/Net3.inp?raw'
import exton from './examples/Exton.inp?raw'

const EXAMPLES = [
  { name: 'Exton.inp', title: 'Exton, PA', text: exton, about: 'Real streets and lidar ground in Exton: 289 junctions, a tank, two pumps, three PRVs, chlorine. 3 days.' },
  { name: 'Net1.inp', title: 'Net1', text: net1, about: 'Small looped network with a pump, a tank and chlorine decay.' },
  { name: 'Net2.inp', title: 'Net2', text: net2, about: 'One tank, 35 pipes, fluoride tracer.' },
  { name: 'Net3.inp', title: 'Net3', text: net3, about: 'North Marin water district: 2 sources, 3 tanks, 117 pipes.' },
]

type Loaded = { name: string; text: string; model: EpModel }
type RunState = { status: 'idle' } | { status: 'running' } | { status: 'done'; seconds: number | null; fromFile: boolean } | { status: 'failed'; error: string }

const VAR_LABEL: Record<string, string> = {
  demand: 'Demand',
  head: 'Head',
  pressure: 'Pressure',
  quality: 'Quality',
  flow: 'Flow',
  velocity: 'Velocity',
  headloss: 'Head loss',
  status: 'Status',
  setting: 'Setting',
  reaction: 'Reaction rate',
  friction: 'Friction factor',
}
const COLOUR_NODE: NodeVar[] = ['pressure', 'head', 'demand', 'quality']
const COLOUR_LINK: LinkVar[] = ['flow', 'velocity', 'headloss', 'quality']
const KIND_NAME: Record<string, string> = { junction: 'Junction', reservoir: 'Reservoir', tank: 'Tank', pipe: 'Pipe', pump: 'Pump', valve: 'Valve' }

/** Units of the input attributes the inspector shows. */
function attrUnit(key: string, us: boolean, flow: string): string {
  if (/Elevation|head|level|Length/i.test(key) && !/pattern/i.test(key)) return us ? 'ft' : 'm'
  if (key === 'Diameter') return us ? 'in' : 'mm'
  if (key === 'Tank diameter') return us ? 'ft' : 'm'
  if (key === 'Minimum volume') return us ? 'ft³' : 'm³'
  if (key === 'Base demand') return flow
  return ''
}
const TO_CFS: Record<string, number> = { CFS: 1, GPM: 1 / 448.831169, MGD: 1.5472286, IMGD: 1.8581441, AFD: 0.50416667 }

function qualityLabel(out: EpanetOut | null): string {
  if (!out) return 'Quality'
  return out.qualityKind === 'age' ? 'Water age' : out.qualityKind === 'trace' ? 'Source trace' : out.chemName || 'Chemical'
}

export default function EpanetPage() {
  const theme = useResolvedTheme()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [out, setOut] = useState<EpanetOut | null>(null)
  const [rpt, setRpt] = useState('')
  const [run, setRun] = useState<RunState>({ status: 'idle' })
  const [notice, setNotice] = useState<string | null>(null)
  const [placement, setPlacement] = useState<Placement>({ kind: 'local' })
  const [toLngLat, setToLngLat] = useState<ToLngLat | null>(null)
  const [basemap, setBasemap] = useState<Basemap>('none')
  const [period, setPeriod] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [nodeVar, setNodeVar] = useState<NodeVar | 'none'>('pressure')
  const [linkVar, setLinkVar] = useState<LinkVar | 'none'>('flow')
  const [selected, setSelected] = useState<Selection>(null)
  const [view, setView] = useState<'map' | 'table'>('map')
  const [showReport, setShowReport] = useState(false)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const us = loaded ? ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD'].includes((loaded.model.options.UNITS ?? 'GPM').toUpperCase()) : true
  const modelFlow = (loaded?.model.options.UNITS ?? 'GPM').toUpperCase()
  const flowUnit = us ? 'cfs' : modelFlow

  const runModel = useCallback(async (text: string) => {
    setRun({ status: 'running' })
    const r = await runEpanet(text)
    setRpt(r.run?.rptText ?? '')
    if (!r.ok) {
      setOut(null)
      setRun({ status: 'failed', error: r.error })
      return
    }
    try {
      setOut(new EpanetOut(r.run.outBuf!))
      setRun({ status: 'done', seconds: r.run.seconds, fromFile: false })
    } catch (e) {
      setOut(null)
      setRun({ status: 'failed', error: (e as Error).message })
    }
  }, [])

  const openModel = useCallback(
    async (name: string, text: string, outBuf: ArrayBuffer | null, crs: string | null) => {
      const model = parseEpanet(text)
      setLoaded({ name, text, model })
      setSelected(null)
      setPeriod(0)
      setPlaying(false)
      setNotice(null)
      const b = bounds(model)
      const pl: Placement = crs?.startsWith('EPSG:') ? { kind: 'epsg', code: crs } : crs === 'local' ? { kind: 'local' } : looksLikeLngLat(b) ? { kind: 'lnglat' } : { kind: 'local' }
      setPlacement(pl)
      setBasemap(pl.kind === 'local' ? 'none' : 'streets')
      void save({ name, inpText: text, crs: pl.kind === 'epsg' ? pl.code : pl.kind, outBuf })
      if (outBuf) {
        try {
          const o = new EpanetOut(outBuf)
          if (o.nNodes !== model.nodes.size || o.nLinks !== model.links.size) throw new EpanetOutError('The results file is for a different network.')
          setOut(o)
          setRpt('')
          setRun({ status: 'done', seconds: null, fromFile: true })
          return
        } catch (e) {
          setNotice(`${(e as Error).message} Running the model here instead.`)
        }
      }
      await runModel(text)
    },
    [runModel],
  )

  const openFiles = useCallback(
    async (files: File[]) => {
      const inp = files.find((f) => /\.inp$/i.test(f.name))
      if (!inp) {
        setNotice('Choose an EPANET .inp file (and, if you have one, the .out from a run in EPANET).')
        return
      }
      const text = await inp.text()
      if (!looksLikeEpanet(text)) {
        setNotice(`${inp.name} isn’t an EPANET model. SWMM models open on the Saturday-SWMM start page.`)
        return
      }
      const outFile = files.find((f) => /\.out$/i.test(f.name))
      await openModel(inp.name, text, outFile ? await outFile.arrayBuffer() : null, null)
    },
    [openModel],
  )

  // First visit: files handed over from the start page, else the model kept from last time.
  useEffect(() => {
    const handed = takeHandedOff()
    if (handed) {
      void openFiles(handed)
      return
    }
    void loadSaved().then((s) => {
      if (s) void openModel(s.name, s.inpText, s.outBuf, s.crs)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Coordinates → longitude/latitude for the map.
  useEffect(() => {
    if (!loaded) return
    let live = true
    void transformFor(placement, bounds(loaded.model)).then((f) => live && setToLngLat(() => f))
    return () => {
      live = false
    }
  }, [loaded, placement])

  // Playback.
  useEffect(() => {
    if (!playing || !out) return
    const t = window.setInterval(() => setPeriod((p) => (p + 1 >= out.periods ? 0 : p + 1)), 400)
    return () => window.clearInterval(t)
  }, [playing, out])

  const nodeOrder = useMemo(() => (out ? out.nodeIds : loaded ? [...loaded.model.nodes.keys()] : []), [out, loaded])
  const linkOrder = useMemo(() => (out ? out.linkIds : loaded ? [...loaded.model.links.keys()] : []), [out, loaded])
  const hasQuality = Boolean(out && out.qualityKind !== 'none')
  const nv = nodeVar === 'quality' && !hasQuality ? 'none' : nodeVar
  const lv = linkVar === 'quality' && !hasQuality ? 'none' : linkVar

  const nodeColoring = useMemo<Coloring | null>(
    () => (out && nv !== 'none' ? { range: out.range('node', nv), abs: false, unit: out.unit('node', nv), label: nv === 'quality' ? qualityLabel(out) : VAR_LABEL[nv] } : null),
    [out, nv],
  )
  const linkColoring = useMemo<Coloring | null>(
    () => (out && lv !== 'none' ? { range: out.range('link', lv, lv === 'flow'), abs: lv === 'flow', unit: out.unit('link', lv), label: lv === 'quality' ? qualityLabel(out) : VAR_LABEL[lv] } : null),
    [out, lv],
  )
  const p = out ? Math.min(period, out.periods - 1) : 0
  const nodeValues = useMemo(() => (out && nv !== 'none' ? out.values('node', nv, p) : null), [out, nv, p])
  const linkValues = useMemo(() => (out && lv !== 'none' ? out.values('link', lv, p) : null), [out, lv, p])

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void openFiles([...e.dataTransfer.files])
  }

  const setCrs = async (code: string) => {
    if (!loaded) return
    const v = code.trim()
    if (!v || /^local$/i.test(v)) {
      setPlacement({ kind: 'local' })
      setBasemap('none')
    } else if (/^(4326|EPSG:4326|lon|lng)/i.test(v)) {
      setPlacement({ kind: 'lnglat' })
      setBasemap((b) => (b === 'none' ? 'streets' : b))
    } else {
      const c = await findCrs(v)
      if (!c) {
        setNotice(`Unknown coordinate system: ${v}. Use an EPSG code such as 2272.`)
        return
      }
      setNotice(null)
      setPlacement({ kind: 'epsg', code: c.code })
      setBasemap((b) => (b === 'none' ? 'streets' : b))
    }
    const crs = !v || /^local$/i.test(v) ? 'local' : /^(4326|EPSG:4326)/i.test(v) ? 'lnglat' : `EPSG:${v.replace(/^EPSG:/i, '')}`
    void save({ name: loaded.name, inpText: loaded.text, crs, outBuf: null })
  }

  const close = () => {
    setLoaded(null)
    setOut(null)
    setRun({ status: 'idle' })
    setSelected(null)
    void save(null)
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface text-fg"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setOver(false)
      }}
      onDrop={onDrop}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-elevated px-3 py-2">
        <Link to="/" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-fg-soft hover:bg-fg/[0.06] hover:text-fg">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Saturday-SWMM
        </Link>
        <span className="mx-1 h-5 w-px bg-border" />
        <span className="text-[14px] font-semibold">EPANET viewer</span>
        <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-accent">Beta</span>
        {loaded && (
          <span className="ml-1 inline-flex items-center gap-1 truncate text-[13px] text-fg-soft" title={loaded.model.title}>
            {loaded.name}
            <button type="button" onClick={close} className="rounded p-0.5 text-muted hover:text-fg" aria-label="Close model">
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          {loaded && (
            <span className="inline-flex rounded-md border border-border-strong p-0.5" role="tablist">
              {(['map', 'table'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={cn('inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[12.5px]', view === v ? 'bg-accent-fill text-white' : 'text-fg-soft hover:text-fg')}
                >
                  {v === 'map' ? <MapIcon className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}
                  {v === 'map' ? 'Map' : 'Table'}
                </button>
              ))}
            </span>
          )}
          {loaded && rpt && (
            <Button variant="ghost" onClick={() => setShowReport(true)}>
              <FileText className="h-4 w-4" /> Report
            </Button>
          )}
          <Button variant="outline" onClick={() => input.current?.click()}>
            <FolderOpen className="h-4 w-4" /> Open
          </Button>
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept=".inp,.out"
          className="hidden"
          onChange={(e) => {
            void openFiles([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </header>

      {notice && (
        <div className="flex items-start gap-2 border-b border-border bg-danger-bg/60 px-4 py-2 text-[12.5px] text-fg" role="alert">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-muted hover:text-fg" aria-label="Dismiss">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!loaded ? (
        <StartPanel over={over} onChoose={() => input.current?.click()} onExample={(e) => void openModel(e.name, e.text, null, null)} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="relative min-w-0 flex-1">
            <div className={cn('absolute inset-0', view !== 'map' && 'invisible')}>
              {toLngLat && (
                <EpanetMap
                  model={loaded.model}
                  toLngLat={toLngLat}
                  basemap={basemap}
                  placed={placement.kind !== 'local'}
                  theme={theme}
                  nodeColoring={nodeColoring}
                  linkColoring={linkColoring}
                  nodeValues={nodeValues}
                  linkValues={linkValues}
                  selected={selected}
                  onSelect={setSelected}
                  nodeOrder={nodeOrder}
                  linkOrder={linkOrder}
                />
              )}
              <MapControls
                placement={placement}
                basemap={basemap}
                setBasemap={setBasemap}
                setCrs={setCrs}
                nodeVar={nv}
                linkVar={lv}
                setNodeVar={setNodeVar}
                setLinkVar={setLinkVar}
                hasResults={Boolean(out)}
                hasQuality={hasQuality}
                qualityName={qualityLabel(out)}
              />
              <Legend nodeColoring={nodeColoring} linkColoring={linkColoring} />
            </div>
            {view === 'table' && <ResultsTable model={loaded.model} out={out} period={p} flowFactor={us ? (TO_CFS[modelFlow] ?? 1) : 1} flowUnit={flowUnit} onPick={(s) => { setSelected(s); setView('map') }} />}
          </div>
          <aside className="flex w-[340px] shrink-0 flex-col overflow-y-auto border-l border-border bg-elevated">
            {selected ? (
              <Inspector model={loaded.model} out={out} sel={selected} period={p} us={us} modelFlow={modelFlow} flowUnit={flowUnit} onClose={() => setSelected(null)} />
            ) : (
              <Summary loaded={loaded} out={out} run={run} us={us} flowUnit={flowUnit} onRun={() => void runModel(loaded.text)} />
            )}
          </aside>
        </div>
      )}

      {loaded && out && (
        <footer className="flex items-center gap-3 border-t border-border bg-elevated px-3 py-2">
          <Button variant="ghost" size="icon" onClick={() => setPlaying((x) => !x)} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <input
            type="range"
            min={0}
            max={out.periods - 1}
            value={p}
            onChange={(e) => setPeriod(Number(e.target.value))}
            className="flex-1 accent-[var(--color-accent)]"
            aria-label="Time"
          />
          <span className="w-24 text-right font-mono text-[12.5px] tabular-nums text-fg-soft">{clock(out.time(p))} h</span>
        </footer>
      )}

      {showReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" onClick={() => setShowReport(false)}>
          <div className="flex max-h-full w-full max-w-4xl flex-col rounded-xl border border-border bg-elevated shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center border-b border-border px-4 py-2">
              <span className="text-[13px] font-semibold">EPANET report</span>
              <button type="button" className="ml-auto text-muted hover:text-fg" onClick={() => setShowReport(false)} aria-label="Close report">
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="m-0 overflow-auto p-4 font-mono text-[11.5px] leading-snug text-fg-soft">{rpt}</pre>
          </div>
        </div>
      )}
    </div>
  )
}

function StartPanel({ over, onChoose, onExample }: { over: boolean; onChoose: () => void; onExample: (e: (typeof EXAMPLES)[number]) => void }) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl px-6 py-12">
        <h1 className="m-0 text-2xl font-semibold tracking-[-0.01em]">Look at an EPANET model</h1>
        <p className="mb-7 mt-2 max-w-2xl text-[13.5px] leading-relaxed text-fg-soft">
          Open a water distribution model from EPANET. It runs with EPANET 2.3 right here in your browser, and you can step through pressure,
          head, demand, flow, velocity and water quality on the map. Flows are shown in cfs. Your files stay on this computer.
        </p>
        <div
          className={cn(
            'flex flex-col items-start gap-3 rounded-2xl border-2 border-dashed p-6 transition-colors',
            over ? 'border-accent bg-accent/10' : 'border-border-strong bg-elevated/40',
          )}
        >
          <span className="text-[15px] font-semibold">Open your files</span>
          <span className="text-[12.5px] leading-relaxed text-fg-soft">
            Drop an EPANET <code>.inp</code> anywhere on this page. Add the <code>.out</code> from a run in EPANET to see those results instead of running here.
          </span>
          <Button variant="outline" onClick={onChoose}>
            <FolderOpen className="h-4 w-4" /> Choose files
          </Button>
        </div>
        <h2 className="mb-3 mt-9 text-[13px] font-semibold uppercase tracking-wide text-muted">Examples from EPANET</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {EXAMPLES.map((e) => (
            <button
              key={e.name}
              type="button"
              onClick={() => onExample(e)}
              className="flex flex-col items-start gap-1 rounded-xl border border-border bg-elevated p-4 text-left transition-colors hover:border-accent"
            >
              <span className="text-[14px] font-semibold">{e.title}</span>
              <span className="text-[12.5px] leading-relaxed text-fg-soft">{e.about}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[12px] text-fg-soft">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="h-7 rounded-md border border-border-strong bg-elevated px-1.5 text-[12px] text-fg">
        {options.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  )
}

function MapControls(props: {
  placement: Placement
  basemap: Basemap
  setBasemap: (b: Basemap) => void
  setCrs: (c: string) => void
  nodeVar: NodeVar | 'none'
  linkVar: LinkVar | 'none'
  setNodeVar: (v: NodeVar | 'none') => void
  setLinkVar: (v: LinkVar | 'none') => void
  hasResults: boolean
  hasQuality: boolean
  qualityName: string
}) {
  const crsText = props.placement.kind === 'epsg' ? props.placement.code : props.placement.kind === 'lnglat' ? 'EPSG:4326' : 'local'
  const [crs, setCrsText] = useState(crsText)
  useEffect(() => setCrsText(crsText), [crsText])
  const geo = props.placement.kind !== 'local'
  const nodeOpts: [NodeVar | 'none', string][] = [['none', 'Type'], ...COLOUR_NODE.filter((v) => v !== 'quality' || props.hasQuality).map((v) => [v, v === 'quality' ? props.qualityName : VAR_LABEL[v]] as [NodeVar, string])]
  const linkOpts: [LinkVar | 'none', string][] = [['none', 'Type'], ...COLOUR_LINK.filter((v) => v !== 'quality' || props.hasQuality).map((v) => [v, v === 'quality' ? props.qualityName : VAR_LABEL[v]] as [LinkVar, string])]
  return (
    <div className="absolute left-3 top-3 z-10 flex w-56 flex-col gap-2 rounded-xl border border-border bg-elevated/95 p-3 shadow-md backdrop-blur">
      {props.hasResults && (
        <>
          <Select label="Nodes" value={props.nodeVar} options={nodeOpts} onChange={props.setNodeVar} />
          <Select label="Links" value={props.linkVar} options={linkOpts} onChange={props.setLinkVar} />
          <span className="h-px bg-border" />
        </>
      )}
      <form
        className="flex items-center justify-between gap-2 text-[12px] text-fg-soft"
        onSubmit={(e) => {
          e.preventDefault()
          props.setCrs(crs)
        }}
        title="EPANET files don’t say what their coordinates are. Give an EPSG code (e.g. 2272) to place the network on a basemap, or 'local'."
      >
        Coordinates
        <input
          value={crs}
          onChange={(e) => setCrsText(e.target.value)}
          onBlur={() => crs !== crsText && props.setCrs(crs)}
          className="h-7 w-24 rounded-md border border-border-strong bg-elevated px-1.5 text-[12px] text-fg"
          aria-label="Coordinate system (EPSG code or local)"
        />
      </form>
      {geo && <Select label="Basemap" value={props.basemap} options={[['none', 'None'], ['streets', 'Grey canvas'], ['aerial', 'Aerial photo']]} onChange={props.setBasemap} />}
    </div>
  )
}

function Legend({ nodeColoring, linkColoring }: { nodeColoring: Coloring | null; linkColoring: Coloring | null }) {
  const ramp = `linear-gradient(to right, ${RAMP.join(', ')})`
  const row = (c: Coloring, what: string) => (
    <div key={what} className="flex flex-col gap-1">
      <span className="text-[11.5px] text-fg-soft">
        {what}: {c.label}
        {c.unit ? ` (${c.unit})` : ''}
      </span>
      <span className="h-2 w-full rounded" style={{ background: ramp }} />
      <span className="flex justify-between font-mono text-[10.5px] tabular-nums text-muted">
        <span>{fmt(c.range[0])}</span>
        <span>{fmt(c.range[1])}</span>
      </span>
    </div>
  )
  return (
    <div className="absolute bottom-8 right-3 z-10 flex w-56 flex-col gap-2 rounded-xl border border-border bg-elevated/95 p-3 shadow-md backdrop-blur">
      {nodeColoring && row(nodeColoring, 'Nodes')}
      {linkColoring && row(linkColoring, linkColoring.abs ? 'Links, either direction' : 'Links')}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {(['junction', 'tank', 'reservoir', 'pump', 'valve'] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1 text-[11px] text-fg-soft">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[k] }} />
            {KIND_NAME[k]}
          </span>
        ))}
      </div>
    </div>
  )
}

function Summary({ loaded, out, run, us, flowUnit, onRun }: { loaded: Loaded; out: EpanetOut | null; run: RunState; us: boolean; flowUnit: string; onRun: () => void }) {
  const c = nodeCounts(loaded.model)
  const m = loaded.model
  const rows: [string, string][] = [
    ['Junctions', String(c.junction)],
    ['Tanks', String(c.tank)],
    ['Reservoirs', String(c.reservoir)],
    ['Pipes', String(c.pipe)],
    ['Pumps', String(c.pump)],
    ['Valves', String(c.valve)],
    ['Flow units', us ? `cfs (model in ${(m.options.UNITS ?? 'GPM').toUpperCase()})` : flowUnit],
    ['Head loss', m.options.HEADLOSS ?? 'H-W'],
    ['Quality', out ? (out.qualityKind === 'none' ? 'None' : out.qualityKind === 'chemical' ? `${out.chemName || 'Chemical'} (${out.chemUnits || 'mg/L'})` : out.qualityKind === 'age' ? 'Water age' : `Trace from ${(m.options.QUALITY ?? '').split(/\s+/)[1] ?? 'source'}`) : (m.options.QUALITY ?? 'None')],
    ['Duration', m.times.DURATION ?? '0'],
  ]
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h2 className="m-0 text-[15px] font-semibold">{m.title || loaded.name}</h2>
        <p className="m-0 mt-1 text-[12px] text-muted">Click a node or link on the map to inspect it.</p>
      </div>
      <div className="rounded-lg border border-border p-3 text-[12.5px]">
        {run.status === 'running' && <span className="text-fg-soft">Running EPANET…</span>}
        {run.status === 'done' && (
          <span className="text-fg-soft">
            {run.fromFile ? 'Results from the .out file.' : `Ran with EPANET 2.3 in ${run.seconds != null && run.seconds < 1 ? `${Math.max(1, Math.round(run.seconds * 1000))} ms` : `${run.seconds?.toFixed(1)} s`}.`}
            {out && ` ${out.periods} report times, every ${clock(out.reportStep)} h.`}
            {out?.warnings && ' EPANET gave warnings: see the Report.'}
          </span>
        )}
        {run.status === 'failed' && (
          <div className="flex flex-col gap-2">
            <span className="font-medium text-danger">The run failed</span>
            <pre className="m-0 whitespace-pre-wrap font-mono text-[11.5px] text-fg-soft">{run.error}</pre>
            <Button variant="outline" size="sm" onClick={onRun}>
              Run again
            </Button>
          </div>
        )}
      </div>
      <table className="w-full text-[12.5px]">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-border last:border-0">
              <td className="py-1 pr-2 text-muted">{k}</td>
              <td className="py-1 text-right tabular-nums">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Inspector(props: { model: EpModel; out: EpanetOut | null; sel: NonNullable<Selection>; period: number; us: boolean; modelFlow: string; flowUnit: string; onClose: () => void }) {
  const { model, out, sel, period, us, modelFlow, flowUnit } = props
  const el = sel.kind === 'node' ? model.nodes.get(sel.id) : model.links.get(sel.id)
  const vars = (sel.kind === 'node' ? NODE_VARS : LINK_VARS).filter((v) => v !== 'quality' || (out && out.qualityKind !== 'none'))
  const [chartVar, setChartVar] = useState<string>(sel.kind === 'node' ? 'pressure' : 'flow')
  useEffect(() => setChartVar(sel.kind === 'node' ? 'pressure' : 'flow'), [sel.kind])
  const index = out ? (sel.kind === 'node' ? out.nodeIds : out.linkIds).indexOf(sel.id) : -1
  const series = useMemo(() => (out && index >= 0 ? out.series(sel.kind, chartVar as NodeVar & LinkVar, index) : []), [out, index, sel.kind, chartVar])
  if (!el) return null
  const flowFactor = us ? (TO_CFS[modelFlow] ?? 1) : 1
  const attrs = Object.entries(el.attrs).map(([k, v]) => {
    const key = el.kind === 'tank' && k === 'Diameter' ? 'Tank diameter' : k
    const val = k === 'Base demand' && typeof v === 'number' ? v * flowFactor : v
    const unit = attrUnit(key, us, flowUnit)
    return [k, typeof val === 'number' ? fmt(val) : val || '—', unit] as const
  })
  const data = series.map((v, i) => ({ t: out!.time(i) / 3600, v }))
  const label = (v: string) => (v === 'quality' ? qualityLabel(out) : VAR_LABEL[v])
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-2">
        <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: KIND_COLOR[el.kind] }} />
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-[15px] font-semibold">
            {KIND_NAME[el.kind]} {el.id}
          </h2>
          {'from' in el && (
            <p className="m-0 mt-0.5 text-[12px] text-muted">
              From {el.from} to {el.to}
            </p>
          )}
        </div>
        <button type="button" onClick={props.onClose} className="text-muted hover:text-fg" aria-label="Close inspector">
          <X className="h-4 w-4" />
        </button>
      </div>

      {out && index >= 0 && (
        <section>
          <h3 className="m-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">At {clock(out.time(period))} h</h3>
          <table className="w-full text-[12.5px]">
            <tbody>
              {vars.map((v) => {
                const x = out.values(sel.kind, v, period)[index]
                const text = v === 'status' ? (STATUS_TEXT[Math.round(x)] ?? fmt(x)) : fmt(x)
                // Pumps and valves report the head they add or take away, not a loss per length.
                const u = v === 'headloss' && el.kind !== 'pipe' ? (us ? 'ft' : 'm') : out.unit(sel.kind, v)
                return (
                  <tr
                    key={v}
                    onClick={() => v !== 'status' && setChartVar(v)}
                    className={cn('cursor-pointer border-b border-border last:border-0 hover:bg-fg/[0.04]', chartVar === v && 'bg-accent/10')}
                  >
                    <td className="py-1 pr-2 text-muted">{label(v)}</td>
                    <td className="py-1 text-right tabular-nums">
                      {text}
                      {u && v !== 'status' ? <span className="ml-1 text-muted">{u}</span> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}

      {out && index >= 0 && chartVar !== 'status' && (
        <section>
          <h3 className="m-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">
            {label(chartVar)} ({chartVar === 'headloss' && el.kind !== 'pipe' ? (us ? 'ft' : 'm') : out.unit(sel.kind, chartVar as NodeVar)})
          </h3>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} tickFormatter={(h: number) => `${h}`} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--color-muted)' }} tickFormatter={(v: number) => (Math.abs(v) < 1e-4 ? '0' : String(Number(v.toPrecision(3))))} width={52} />
                <Tooltip formatter={(v) => fmt(Number(v))} labelFormatter={(h) => `${clock(Number(h) * 3600)} h`} contentStyle={{ fontSize: 12 }} />
                <ReferenceLine x={out.time(period) / 3600} stroke="var(--color-accent)" />
                <Line type="linear" dataKey="v" dot={false} stroke="var(--color-accent)" strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="m-0 mt-1 text-center text-[11px] text-muted">Hours</p>
        </section>
      )}

      <section>
        <h3 className="m-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">Input</h3>
        <table className="w-full text-[12.5px]">
          <tbody>
            {attrs.map(([k, v, u]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-1 pr-2 text-muted">{k}</td>
                <td className="py-1 text-right tabular-nums">
                  {v}
                  {u && v !== '—' ? <span className="ml-1 text-muted">{u}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

const MAX_ROWS = 3000

function ResultsTable({ model, out, period, flowFactor, flowUnit, onPick }: { model: EpModel; out: EpanetOut | null; period: number; flowFactor: number; flowUnit: string; onPick: (s: Selection) => void }) {
  const [kind, setKind] = useState<'node' | 'link'>('node')
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<{ col: number; desc: boolean }>({ col: 0, desc: false })
  const us = flowUnit === 'cfs'
  const len = us ? 'ft' : 'm'
  const cols: { name: string; unit: string }[] =
    kind === 'node'
      ? [{ name: 'ID', unit: '' }, { name: 'Type', unit: '' }, { name: 'Elevation', unit: len }, { name: 'Base demand', unit: flowUnit }, ...(out ? NODE_VARS.filter((v) => v !== 'quality' || out.qualityKind !== 'none').map((v) => ({ name: v === 'quality' ? qualityLabel(out) : VAR_LABEL[v], unit: out.unit('node', v), v })) : [])]
      : [{ name: 'ID', unit: '' }, { name: 'Type', unit: '' }, { name: 'From', unit: '' }, { name: 'To', unit: '' }, { name: 'Length', unit: len }, { name: 'Diameter', unit: us ? 'in' : 'mm' }, ...(out ? (['flow', 'velocity', 'headloss', 'status', ...(out.qualityKind !== 'none' ? ['quality'] : [])] as LinkVar[]).map((v) => ({ name: v === 'quality' ? qualityLabel(out) : VAR_LABEL[v], unit: out.unit('link', v), v })) : [])]

  const rows = useMemo(() => {
    const ids = kind === 'node' ? [...model.nodes.keys()] : [...model.links.keys()]
    const outIds = out ? (kind === 'node' ? out.nodeIds : out.linkIds) : []
    const idx = new Map(outIds.map((id, i) => [id, i]))
    const res = out
      ? (kind === 'node' ? NODE_VARS : (['flow', 'velocity', 'headloss', 'status', 'quality'] as LinkVar[])).filter((v) => v !== 'quality' || out.qualityKind !== 'none').map((v) => out.values(kind, v, period))
      : []
    const q = filter.trim().toLowerCase()
    const all = ids.map((id) => {
      const i = idx.get(id) ?? -1
      if (kind === 'node') {
        const n = model.nodes.get(id)!
        const bd = n.attrs['Base demand']
        return [id, KIND_NAME[n.kind], (n.attrs.Elevation ?? n.attrs['Total head']) as number, typeof bd === 'number' ? bd * flowFactor : null, ...res.map((r) => (i >= 0 ? r[i] : null))] as (string | number | null)[]
      }
      const l = model.links.get(id)!
      // Head loss per 1000 ft is a pipe value; pumps and valves show it in the inspector, in ft.
      return [id, KIND_NAME[l.kind], l.from, l.to, (l.attrs.Length ?? null) as number | null, (l.attrs.Diameter ?? null) as number | null, ...res.map((r, k) => (i < 0 || (k === 2 && l.kind !== 'pipe') ? null : r[i]))] as (string | number | null)[]
    })
    const filtered = q ? all.filter((r) => String(r[0]).toLowerCase().includes(q) || String(r[1]).toLowerCase().includes(q)) : all
    const c = sort.col
    filtered.sort((a, b) => {
      const x = a[c]
      const y = b[c]
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true })
      return sort.desc ? -d : d
    })
    return filtered
  }, [kind, model, out, period, filter, sort, flowFactor])

  const statusCol = kind === 'link' && out ? cols.findIndex((c) => c.name === 'Status') : -1
  return (
    <div className="absolute inset-0 flex flex-col bg-surface">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="inline-flex rounded-md border border-border-strong p-0.5">
          {(['node', 'link'] as const).map((k) => (
            <button key={k} type="button" onClick={() => { setKind(k); setSort({ col: 0, desc: false }) }} className={cn('h-7 rounded px-2.5 text-[12.5px]', kind === k ? 'bg-accent-fill text-white' : 'text-fg-soft hover:text-fg')}>
              {k === 'node' ? 'Nodes' : 'Links'}
            </button>
          ))}
        </span>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by ID or type" className="h-7 w-48 rounded-md border border-border-strong bg-elevated px-2 text-[12.5px]" />
        <span className="ml-auto text-[12px] text-muted">
          {rows.length.toLocaleString()} rows{out ? `, results at ${clock(out.time(period))} h` : ''}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 bg-elevated">
            <tr>
              {cols.map((c, i) => (
                <th
                  key={c.name}
                  onClick={() => setSort((s) => ({ col: i, desc: s.col === i ? !s.desc : false }))}
                  className={cn('cursor-pointer select-none whitespace-nowrap border-b border-border px-3 py-1.5 font-medium text-fg-soft hover:text-fg', i >= 2 ? 'text-right' : 'text-left')}
                >
                  {c.name}
                  {c.unit && <span className="ml-1 font-normal text-muted">{c.unit}</span>}
                  {sort.col === i && <span className="ml-1">{sort.desc ? '▼' : '▲'}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, MAX_ROWS).map((r) => (
              <tr key={String(r[0])} onClick={() => onPick({ kind, id: String(r[0]) })} className="cursor-pointer border-b border-border hover:bg-fg/[0.04]">
                {r.map((v, i) => (
                  <td key={i} className={cn('whitespace-nowrap px-3 py-1', i >= 2 && typeof v !== 'string' ? 'text-right tabular-nums' : i >= 2 ? 'text-right' : '')}>
                    {i === statusCol && typeof v === 'number' ? (STATUS_TEXT[Math.round(v)] ?? fmt(v)) : typeof v === 'number' ? fmt(v) : (v ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > MAX_ROWS && <p className="m-0 p-3 text-[12px] text-muted">Showing the first {MAX_ROWS.toLocaleString()} rows. Filter or sort to find others.</p>}
      </div>
    </div>
  )
}
