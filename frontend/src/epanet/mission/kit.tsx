/** What every level shares: the town map, the solver, and the pieces of the screen. */
import type { Map as MapLibreMap } from 'maplibre-gl'
import { LayoutGrid, Volume2, VolumeX } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { cn } from '../../lib/cn'
import type { Coloring } from '../colors'
import { EpanetMap, type Kind } from '../EpanetMap'
import { runEpanet } from '../engine/run'
import downingtown from '../examples/Downingtown.inp?raw'
import { parseEpanet, type XY } from '../inp'
import { EpanetOut } from '../out'
import { homeWeights } from './alien'
import { Kylie } from './art'
import { MAP_AT } from './levels'
import { isMuted, setMuted, wakeSound } from './sound'

export { downingtown }
export const model = parseEpanet(downingtown)
export const weights = homeWeights(downingtown)
export const PHONE = window.innerWidth < 640
export const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
export const noop = () => {}

/** On a phone the map's credits stay folded behind their (i) button until it's tapped. The map opens them again as it loads, so once isn't enough. */
export function foldCredits(map: MapLibreMap): () => void {
  if (!PHONE) return noop
  const box = map.getContainer()
  const fold = () => box.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show')
  const stop = () => void map.off('data', fold).off('idle', fold)
  fold()
  map.on('data', fold).on('idle', fold)
  const tapped = (e: Event) => (e.target as Element).closest('.maplibregl-ctrl-attrib') && stop()
  box.addEventListener('click', tapped, true)
  return () => (stop(), box.removeEventListener('click', tapped, true))
}

export async function solve(text: string): Promise<EpanetOut> {
  const r = await runEpanet(text)
  if (!r.ok) throw new Error(r.error)
  return new EpanetOut(r.run.outBuf!)
}

const STYLE = PHONE ? { junction: { size: 0.9 }, pipe: { size: 1.3 }, tank: { size: 1.2 } } : { junction: { size: 1.5 }, pipe: { size: 1.5 }, tank: { size: 1.6 } }
/** Under big drawn pipes: no dots, and the streets' small pipes thin and faint. */
const QUIET = { junction: { size: 0.01, opacity: 0 }, pipe: { size: 0.7, opacity: 0.4 }, tank: { size: 0.01, opacity: 0 } }
const same = (xy: XY) => xy
const NO_LAYERS: [] = []

/** The town's pipes and homes on the street map, coloured by a run. Taps go to what's drawn over it. */
export function TownMap({ nodeIds, linkIds, colours, pressure, pipePressure, flows, tanks = true, ground = false, quiet = false, onMap }: {
  nodeIds: string[]
  linkIds: string[]
  colours: Coloring
  pressure: Float32Array | null
  pipePressure: Float32Array | null
  flows: Float32Array | null
  tanks?: boolean
  /** The real hills, from the elevation tiles, stretched so they show on a small screen. */
  ground?: boolean
  /** The level draws the big pipes itself. */
  quiet?: boolean
  onMap: (m: MapLibreMap | null) => void
}) {
  return (
    <div className="am-map pointer-events-none absolute inset-0 flex" aria-hidden>
      <EpanetMap
        model={model}
        toLngLat={same}
        basemap="dark"
        placed
        us
        theme="dark"
        nodeColoring={colours}
        linkColoring={colours}
        nodeValues={pressure}
        linkValues={pipePressure}
        selected={null}
        onSelect={noop}
        nodeOrder={nodeIds}
        linkOrder={linkIds}
        visible={tanks ? SHOWN : NO_TANKS}
        labels={false}
        hillshade={ground}
        relief="earth"
        reliefBox={townSquare}
        terrain3d={ground}
        exaggeration={GROUND_STRETCH}
        buildings
        highlight={null}
        focus={null}
        tool={null}
        onMeasure={noop}
        picking={false}
        haze={false}
        bridges={false}
        flowArrows={!quiet}
        linkFlows={flows}
        extraLayers={NO_LAYERS}
        onMap={onMap}
        fitKey="mission"
        editTool={null}
        draft={null}
        kindStyle={quiet ? QUIET : STYLE}
      />
    </div>
  )
}
/** Southwind Hill is 260 ft above the river in a view three miles wide. */
const GROUND_STRETCH = 7
const townSquare = townBox().flat() as [number, number, number, number]
const SHOWN: Record<Kind, boolean> = { junction: true, tank: true, reservoir: false, pipe: true, pump: false, valve: false }
const NO_TANKS: Record<Kind, boolean> = { ...SHOWN, tank: false }

/** The corners of the part of town with homes. */
export function townBox(): [XY, XY] {
  let [w, s, e, n] = [180, 90, -180, -90]
  for (const id of weights.keys()) {
    const c = model.coords.get(id)
    if (c) [w, s, e, n] = [Math.min(w, c[0]), Math.min(s, c[1]), Math.max(e, c[0]), Math.max(n, c[1])]
  }
  return [[w, s], [e, n]]
}

/** A pipe takes the lower pressure of its two ends. */
export function pipePressures(linkIds: string[], at: (node: string) => number | undefined): Float32Array {
  return Float32Array.from(linkIds, (id) => {
    const l = model.links.get(id)!
    return Math.min(...[l.from, l.to].filter((n) => model.nodes.get(n)?.kind === 'junction').map((n) => at(n) ?? 1e5), 1e5)
  })
}

export const ROUND = 'flex h-11 w-11 items-center justify-center rounded-full bg-slate-950/70 text-white hover:bg-slate-800'
export const BIG = 'inline-flex items-center gap-3 rounded-full bg-yellow-300 px-9 py-4 text-2xl font-black text-slate-900 shadow-lg hover:bg-yellow-200 disabled:opacity-50'

/** The way to the level map, from every screen of every level. */
export function ToLevels() {
  const navigate = useNavigate()
  return (
    <button type="button" aria-label="All levels" onClick={() => navigate(MAP_AT)} className="flex h-[54px] w-[54px] touch-manipulation flex-col items-center justify-center gap-0.5 rounded-2xl border-2 border-sky-300 bg-slate-950/90 text-[11px] font-bold leading-none text-white shadow-lg hover:bg-slate-800 focus-visible:ring-4 focus-visible:ring-yellow-300">
      <LayoutGrid className="h-6 w-6 text-sky-300" aria-hidden />
      Levels
    </button>
  )
}

/** The level map, and sound on or off. `up`: a card is open, so they move to the top edge, over it. */
export function Corner({ up }: { up?: boolean }) {
  const [quiet, setQuiet] = useState(isMuted)
  return (
    <div className={cn('absolute right-3 flex gap-2', up ? 'top-3 z-40 flex-row-reverse items-center' : 'top-[84px] z-20 flex-col items-center')}>
      <ToLevels />
      <button type="button" className={ROUND} aria-label={quiet ? 'Sound on' : 'Sound off'} onClick={() => (wakeSound(), setMuted(!quiet), setQuiet(!quiet))}>
        {quiet ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>
    </div>
  )
}

/** A pill's name, small and over two lines at most. */
export const Small = ({ children }: { children: React.ReactNode }) => <span className="w-min text-left text-[11px] font-bold leading-[1.1] text-slate-200 sm:text-xs">{children}</span>

/** Kylie says what to do now. The button shows it with the hand. */
export function Coach({ children, onShow }: { children: string; onShow?: () => void }) {
  return (
    <div className="am-pop pointer-events-auto flex w-[calc(100%-56px)] max-w-lg items-center gap-2 rounded-3xl border-2 border-pink-400 bg-slate-950/90 py-1.5 pl-2 pr-2 shadow-lg" data-coach>
      <span className="h-12 w-12 shrink-0 overflow-hidden rounded-full bg-sky-700 sm:h-14 sm:w-14"><Kylie face /></span>
      <span className="min-w-0 flex-1 text-[15px] font-bold leading-tight sm:text-lg" role="status">{children}</span>
      {onShow && (
        <button type="button" onClick={onShow} aria-label="Show me what to tap" className="flex h-11 shrink-0 touch-manipulation flex-col items-center justify-center rounded-2xl bg-yellow-300 px-2 text-[11px] font-black leading-none text-slate-900 hover:bg-yellow-200">
          <span className="text-lg leading-none">👆</span>Show me
        </button>
      )}
    </div>
  )
}

export function Pill({ children, label, bad }: { children: React.ReactNode; label: string; bad?: boolean }) {
  return (
    <span role="img" aria-label={label} className={cn('flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-slate-950/70 px-3 sm:gap-2 text-base font-bold tabular-nums sm:px-4 sm:text-lg', bad && 'bg-red-950/90')}>
      {children}
    </span>
  )
}

/** Homes with good water, as a bar. */
export function Homes({ icon, what, percent, name }: { icon: string; what: string; percent: number; /** Shown over the bar. */ name?: string }) {
  return (
    <Pill label={`${percent}% of ${what}`} bad={percent < 98}>
      <span aria-hidden>{icon}</span>
      {name && <Small>{name}</Small>}
      <span className="h-3 w-8 overflow-hidden rounded-full bg-white/20 max-[380px]:hidden sm:w-28">
        <span className={cn('block h-full rounded-full transition-[width]', percent < 50 ? 'bg-red-500' : percent < 98 ? 'bg-amber-400' : 'bg-sky-400')} style={{ width: `${percent}%` }} />
      </span>
      {percent >= 98 && name ? '✅' : `${percent}%`}
    </Pill>
  )
}

/** Big words near the bottom; `up` clears a row of buttons there. */
export function Banner({ children, up }: { children: React.ReactNode; up?: boolean }) {
  return (
    <div className={cn('pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4', up ? 'bottom-[210px]' : 'bottom-[7%]')} role="status">
      <span className="am-pop flex items-center gap-3 rounded-3xl bg-slate-950/85 px-7 py-3 text-center text-3xl font-black sm:text-5xl">{children}</span>
    </div>
  )
}

export function Stars({ n }: { n: number }) {
  return (
    <span role="img" aria-label={`${n} of 3 stars`} className="whitespace-nowrap">
      {'⭐'.repeat(n)}
      <span className="opacity-25 grayscale">{'⭐'.repeat(3 - n)}</span>
    </span>
  )
}

export function Sheet({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex overflow-auto bg-slate-950/60 p-4">
      <div className="am-pop m-auto flex max-w-xl flex-col items-center gap-5 rounded-[32px] border-4 border-sky-400 bg-slate-900 px-6 py-7 text-center shadow-2xl sm:px-10">{children}</div>
    </div>
  )
}

/** Falling paper for a win. */
export function Confetti() {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden>
      {Array.from({ length: 36 }, (_, i) => (
        <span key={i} className="am-fall absolute top-0 h-3 w-2 rounded-sm" style={{ left: `${(i * 37) % 100}%`, background: ['#38bdf8', '#fde047', '#84cc16', '#f472b6'][i % 4], animationDelay: `${-(i % 11) * 0.3}s` }} />
      ))}
    </div>
  )
}

export const SMALL_PRINT = 'A made-up story on a teaching model of Downingtown, not the water authority’s own. The water is worked out by EPANET, the program engineers use. Free software, no warranty.'
