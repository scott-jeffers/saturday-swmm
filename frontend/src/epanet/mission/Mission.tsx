/**
 * "Save Downingtown": a game for all ages on the Downingtown example. A UFO
 * drinks from a fire hydrant until the water towers run dry (the demo), the
 * water operator calls, and the player shuts the valves round the hydrant.
 *
 * Opens from #/epanet?mission=alien. It keeps nothing and never touches the
 * model saved in the viewer. Each valve turned is a new EPANET run from that
 * moment on; the colours, faces, towers and counts are read from it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { Phone, RotateCcw, Volume2, VolumeX, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn } from '../../lib/cn'
import type { Coloring } from '../colors'
import { EpanetMap, type Kind } from '../EpanetMap'
import { runEpanet } from '../engine/run'
import downingtown from '../examples/Downingtown.inp?raw'
import { parseEpanet } from '../inp'
import { EpanetOut } from '../out'
import { attack, BATHTUB_FT3, GOOD_PSI, homesOk, homeWeights, HOURS, houseNodes, morning, PER_HOUR, START_HOUR, starsFor, STOPS, valvesNear, WEAK_PSI, withoutQuality, type Shut, type Stop } from './alien'
import { House, Hydrant, Operator, Tower, Ufo, Wheel, type Mood } from './art'
import { isMuted, say, setMuted, slurp, sounds, stopSounds, wakeSound } from './sound'
import './mission.css'

type Phase = 'demo' | 'call' | 'brief' | 'play' | 'trapped' | 'lost' | 'won'

/** Seconds of play for one model hour, and in the demo. */
const PLAY_S = 3
const DEMO_S = 0.75
/** The demo: when each part starts (seconds). */
const DEMO = { ufo: 3, drink: 6, town: 9, call: 19 }

const SHOWN: Record<Kind, boolean> = { junction: true, tank: true, reservoir: false, pipe: true, pump: false, valve: false }
const PHONE = window.innerWidth < 640
const STYLE = PHONE ? { junction: { size: 0.9 }, pipe: { size: 1.3 }, tank: { size: 1.2 } } : { junction: { size: 1.5 }, pipe: { size: 1.5 }, tank: { size: 1.6 } }
const COLOURS: Coloring = {
  range: [0, 100],
  abs: false,
  unit: 'psi',
  label: 'Pressure',
  scale: { mode: 'classes', edges: [-1e6, GOOD_PSI, WEAK_PSI, 1e6], colors: ['#ef4444', '#fbbf24', '#38bdf8'] },
}
const noop = () => {}
const same = (xy: [number, number]) => xy
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const model = parseEpanet(downingtown)
const weights = homeWeights(downingtown)
const TANKS = ['NORWOOD_TANK', 'BOOT_RD_TANK'].map((id) => {
  const a = model.nodes.get(id)!.attrs
  const floor = Number(a.Elevation) + Number(a['Minimum level'])
  return { id, floor, depth: Number(a['Maximum level']) - Number(a['Minimum level']) }
})

async function solve(text: string): Promise<EpanetOut> {
  const r = await runEpanet(text)
  if (!r.ok) throw new Error(r.error)
  return new EpanetOut(r.run.outBuf!)
}

/** What the screen needs from a run, read once. */
type Attack = { out: EpanetOut; homes: number[]; towers: number[][]; flow: number[] }
function read(out: EpanetOut, stop: Stop): Attack {
  const at = out.nodeIds.indexOf(stop.hydrant)
  return {
    out,
    homes: Array.from({ length: out.periods }, (_, p) => homesOk(out.nodeIds, out.values('node', 'pressure', p), weights)),
    towers: TANKS.map((t) => out.series('node', 'head', out.nodeIds.indexOf(t.id)).map((h) => (h - t.floor) / t.depth)),
    flow: out.series('node', 'demand', at).map((q) => (q > 0.05 ? q : 0)),
  }
}
const lerp = (xs: number[], at: number) => {
  const i = Math.min(xs.length - 1, Math.floor(at))
  const j = Math.min(xs.length - 1, i + 1)
  return xs[i] + (xs[j] - xs[i]) * (at - i)
}

export default function Mission() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>('demo')
  const [stopAt, setStopAt] = useState(0)
  const [start, setStart] = useState<string | null>(null)
  const [data, setData] = useState<Attack | null>(null)
  const [hour, setHour] = useState(0)
  const [demoAt, setDemoAt] = useState(0)
  const [shuts, setShuts] = useState<Shut[]>([])
  const [busy, setBusy] = useState(false)
  const [stars, setStars] = useState<number[]>([])
  const [baths, setBaths] = useState(0)
  const [hint, setHint] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [quiet, setQuiet] = useState(isMuted)
  const [map, setMap] = useState<MapLibreMap | null>(null)

  const stop = STOPS[stopAt]
  const valves = useMemo(() => valvesNear(model, stop.hydrant, stop.extra), [stop])
  const houses = useMemo(() => houseNodes(model, weights, PHONE ? 26 : 55), [])
  const isShut = (pipe: string) => {
    const last = shuts.filter((s) => s.pipe === pipe).at(-1)
    return Boolean(last && !last.open)
  }

  // The clock and the numbers the frame loop reads.
  const live = useRef({ hour: 0, demo: 0, demoOn: true, phase, busy, data, stop, stopAt, baths: 0, trappedAt: 0, since: 0 })
  Object.assign(live.current, { phase, busy, data, stop, stopAt })
  const seq = useRef(0)

  // Read the morning once, then the first attack (the demo's).
  useEffect(() => {
    let on = true
    void (async () => {
      try {
        const text = withoutQuality(downingtown)
        const m = morning(text, model, await solve(text))
        const first = read(await solve(attack(m, STOPS[0], [])), STOPS[0])
        if (!on) return
        setStart(m)
        setData(first)
      } catch (e) {
        if (on) setError((e as Error).message)
      }
    })()
    return () => {
      on = false
      stopSounds()
    }
  }, [])

  // ---- Camera ----
  const flyTown = useCallback(
    (ms: number) => {
      if (!map) return
      let [w, s, e, n] = [180, 90, -180, -90]
      for (const id of weights.keys()) {
        const c = model.coords.get(id)
        if (c) [w, s, e, n] = [Math.min(w, c[0]), Math.min(s, c[1]), Math.max(e, c[0]), Math.max(n, c[1])]
      }
      map.fitBounds([[w, s], [e, n]], { padding: { top: 90, bottom: 90, left: 24, right: 24 }, pitch: 25, bearing: 0, duration: calm() ? 0 : ms })
    },
    [map],
  )
  const flyStop = useCallback(
    (s: Stop, ms: number) => {
      if (!map) return
      const box = map.getContainer()
      const narrow = Math.min(box.clientWidth, box.clientHeight * 0.75)
      // The hydrant sits below the middle, so the UFO has the sky above it.
      map.flyTo({ center: model.coords.get(s.hydrant)!, zoom: narrow < 520 ? 16.7 : 17.2, pitch: 35, offset: [0, box.clientHeight * 0.16], duration: calm() ? 0 : ms, essential: true })
    },
    [map],
  )
  useEffect(() => {
    // On a phone the map's credits start folded behind their (i) button, clear of the valves.
    if (map && PHONE) map.getContainer().querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show')
    if (map) flyTown(0)
  }, [map, flyTown])

  // ---- Playing ----
  const begin = useCallback(
    async (i: number) => {
      if (!start) return
      const s = STOPS[i]
      const mine = ++seq.current
      setStopAt(i)
      setShuts([])
      setHint(false)
      setBusy(true)
      setPhase('play')
      live.current.hour = 0
      setHour(0)
      sounds.arrive()
      say(i === 0 ? 'Shut the valves!' : `It's back! At ${s.place}!`)
      flyStop(s, 2200)
      try {
        const r = read(await solve(attack(start, s, [])), s)
        if (mine !== seq.current) return
        setData(r)
        // Let the UFO land before the clock starts.
        window.setTimeout(() => {
          if (mine !== seq.current) return
          live.current.since = performance.now()
          setBusy(false)
        }, calm() ? 300 : 1900)
      } catch (e) {
        setError((e as Error).message)
      }
    },
    [start, flyStop],
  )

  const turn = async (pipe: string) => {
    if (phase !== 'play' || !start || !data || (busy && !shuts.length)) return
    const h = Math.min(HOURS, Math.ceil(live.current.hour * PER_HOUR) / PER_HOUR)
    const next = [...shuts, { pipe, hour: h, ...(isShut(pipe) ? { open: true } : {}) }]
    setShuts(next)
    setHint(false)
    live.current.since = performance.now()
    sounds.valve()
    const mine = ++seq.current
    setBusy(true)
    try {
      const [r] = await Promise.all([solve(attack(start, stop, next)).then((o) => read(o, stop)), new Promise((ok) => setTimeout(ok, 450))])
      if (mine !== seq.current) return
      setData(r)
      live.current.hour = h
      const p = Math.min(r.flow.length - 1, Math.round(h * PER_HOUR) + 1)
      if (r.flow[p] === 0) {
        const shut = new Set<string>()
        for (const s of next) s.open ? shut.delete(s.pipe) : shut.add(s.pipe)
        const got = starsFor(h, Math.min(...r.homes.slice(0, p + 1)), valves.filter((v) => !v.key && shut.has(v.pipe)).length)
        setStars((x) => [...x.slice(0, stopAt), got])
        setPhase('trapped')
        sounds.trapped()
        say('Got it!')
      }
      setBusy(false)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // After a catch: a moment to enjoy it, then the next stop or the end.
  useEffect(() => {
    if (phase !== 'trapped') return
    const t = window.setTimeout(() => {
      if (stopAt + 1 < STOPS.length) void begin(stopAt + 1)
      else {
        setPhase('won')
        flyTown(2500)
        sounds.won()
        say('You saved Downingtown!')
      }
    }, 3600)
    return () => window.clearTimeout(t)
  }, [phase, stopAt, begin, flyTown])

  const toCall = useCallback(() => {
    live.current.demoOn = false
    setPhase('call')
  }, [])

  // ---- Every frame: the clock, and the things drawn over the map ----
  const ufo = useRef<HTMLDivElement>(null)
  const beam = useRef<SVGPolygonElement>(null)
  const drops = useRef<(SVGCircleElement | null)[]>([])
  const hydrant = useRef<HTMLDivElement>(null)
  const pins = useRef(new Map<string, HTMLElement>())
  const pin = (key: string) => (el: HTMLElement | null) => void (el ? pins.current.set(key, el) : pins.current.delete(key))
  const pinAt = useMemo(() => {
    const at = new Map<string, [number, number]>()
    for (const id of houses) at.set(`h:${id}`, model.coords.get(id)!)
    for (const v of valves) at.set(`v:${v.pipe}`, v.at)
    return at
  }, [houses, valves])
  useEffect(() => {
    if (!map) return
    let raf = 0
    let last = performance.now()
    let shown = 0
    let moved: Partial<Record<'ufo' | 'drink' | 'town', boolean>> = {}
    const spot = { x: 0, y: -400, s: 0.6 }
    let first = true
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const L = live.current
      const d = L.data
      const end = d ? (d.out.periods - 1) / PER_HOUR : HOURS
      if (!document.hidden && d) {
        const was = L.hour
        if (L.phase === 'demo' && L.demoOn) {
          L.demo += dt
          if (L.demo > DEMO.ufo && !moved.ufo) {
            moved.ufo = true
            flyStop(L.stop, 2600)
          }
          if (L.demo > DEMO.town && !moved.town) {
            moved.town = true
            flyTown(2600)
          }
          if (L.demo > DEMO.drink) L.hour = Math.min(end, L.hour + dt / DEMO_S)
          if (L.demo > DEMO.call) {
            L.demoOn = false
            setPhase('call')
          }
        } else if (L.phase === 'play' && !L.busy) {
          L.hour = Math.min(end, L.hour + dt / PLAY_S)
          if (now - L.since > (L.stopAt === 0 ? 3500 : 8000)) setHint(true)
          if (L.hour >= end) {
            setPhase('lost')
            sounds.lost()
            say('Oh no! Try again!')
          }
        } else if (L.phase === 'trapped') L.hour = Math.min(end, L.hour + dt / 1.2)
        if (L.phase !== 'demo') L.baths += (lerp(d.flow, was * PER_HOUR) * (L.hour - was) * 3600) / BATHTUB_FT3
      }
      const here = L.phase !== 'won' && (L.phase !== 'demo' || L.demo > DEMO.ufo)
      const drinking = here && L.phase !== 'trapped' && (L.phase !== 'demo' || L.demo > DEMO.drink) && !(L.phase === 'play' && L.hour === 0)
      const q = d && drinking ? lerp(d.flow, L.hour * PER_HOUR) / 14 : 0
      slurp(L.phase === 'play' || L.phase === 'lost' ? Math.min(1, q) : 0)

      // Over the map.
      const h = map.project(model.coords.get(L.stop.hydrant)!)
      const near = Math.max(0, Math.min(1, (map.getZoom() - 14) / 3))
      const box = map.getContainer()
      const lift = (0.5 + 0.5 * near) * Math.min(270, box.clientHeight * 0.36)
      const bob = calm() ? 0 : Math.sin(now / 420) * 6
      const mad = L.phase === 'trapped' && !calm() ? Math.sin(now / 35) * 5 : 0
      const goal = here ? { x: h.x, y: h.y - lift, s: 0.5 + 0.5 * near } : { x: box.clientWidth * 0.8, y: -260, s: 0.5 }
      if (first && here) Object.assign(spot, { x: box.clientWidth * 0.9, y: -200 })
      if (here) first = false
      const k = 1 - Math.exp(-dt * 4)
      spot.x += (goal.x - spot.x) * k
      spot.y += (goal.y - spot.y) * k
      spot.s += (goal.s - spot.s) * k
      if (ufo.current) ufo.current.style.transform = `translate(${spot.x + mad - 100}px, ${spot.y + bob - 60}px) scale(${spot.s})`
      if (hydrant.current) {
        const hs = 0.55 + 0.65 * near
        hydrant.current.style.transform = `translate(${h.x - 20}px, ${h.y - 48}px) scale(${hs})`
        hydrant.current.style.opacity = near > 0.05 || here ? '1' : '0'
      }
      const top = spot.y + bob + 48 * spot.s
      const hy = h.y - 26 * (0.55 + 0.65 * near)
      if (beam.current) {
        beam.current.style.opacity = q > 0.01 ? '1' : '0'
        const w = 20 * spot.s
        const b = 34 * spot.s
        beam.current.setAttribute('points', `${spot.x - w},${top} ${spot.x + w},${top} ${h.x + b},${hy + 10} ${h.x - b},${hy + 10}`)
      }
      drops.current.forEach((c, i) => {
        if (!c) return
        const f = (now / 900 + i / drops.current.length) % 1
        c.style.opacity = q > 0.01 ? String(Math.min(1, 4 * f, 4 * (1 - f) + 0.2)) : '0'
        c.setAttribute('cx', String(h.x + (spot.x - h.x) * f + Math.sin(i * 2.4 + f * 9) * 14 * spot.s * (1 - f * 0.6)))
        c.setAttribute('cy', String(hy + (top - hy) * f))
        c.setAttribute('r', String((3 + 6 * Math.min(1, q)) * spot.s))
      })
      for (const [key, el] of pins.current) {
        const at = pinAt.get(key)
        if (!at) continue
        const p = map.project(at)
        el.style.transform = key[0] === 'v' ? `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)` : `translate(${p.x}px, ${p.y}px) translate(-50%, -100%) scale(${0.62 + 0.5 * near})`
      }
      if (now - shown > 90) {
        shown = now
        setHour(L.hour)
        setBaths(L.baths)
        if (L.phase === 'demo') setDemoAt(L.demo)
      }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [map, pinAt, flyStop, flyTown])

  // ---- Values for the map, by quarter hour ----
  const out = data?.out ?? null
  const p = out ? Math.min(out.periods - 1, Math.floor(hour * PER_HOUR + 1e-6)) : 0
  const pressure = useMemo(() => out?.values('node', 'pressure', p) ?? null, [out, p])
  const flows = useMemo(() => out?.values('link', 'flow', p) ?? null, [out, p])
  const nodeAt = useMemo(() => new Map(out?.nodeIds.map((id, i) => [id, i])), [out])
  // A pipe takes the lower pressure of its two ends.
  const pipePressure = useMemo(() => {
    if (!out || !pressure) return null
    return Float32Array.from(out.linkIds, (id) => {
      const l = model.links.get(id)!
      return Math.min(...[l.from, l.to].filter((n) => model.nodes.get(n)?.kind === 'junction').map((n) => pressure[nodeAt.get(n)!]), 1e5)
    })
  }, [out, pressure, nodeAt])
  const level = (id: string): 0 | 1 | 2 => {
    const x = pressure?.[nodeAt.get(id) ?? -1] ?? 100
    return x < GOOD_PSI ? 2 : x < WEAK_PSI ? 1 : 0
  }

  const homes = data ? Math.round(100 * data.homes[p]) : 100
  const clock = (START_HOUR + hour) % 24
  const mood: Mood = phase === 'trapped' ? 'angry' : 'drinking'
  const night = Math.max(0, Math.min(1, (clock - 16) / 4))
  const caption =
    phase !== 'demo'
      ? null
      : demoAt < DEMO.ufo
        ? 'Downingtown'
        : demoAt < DEMO.drink
          ? 'Uh-oh…'
          : demoAt < DEMO.town
            ? 'SLUUURP!'
            : homes > 60
              ? 'The towers are running dry!'
              : 'No water!'

  const answer = () => {
    wakeSound()
    setPhase('brief')
    say('Help! An alien is drinking our water! Shut the valves around it!')
  }
  const again = () => {
    wakeSound()
    setStars([])
    live.current.baths = 0
    void begin(0)
  }
  const explore = () => navigate('/epanet?ex=downingtown&open=thirsty-alien-at-a-hydrant')
  const total = stars.reduce((a, b) => a + b, 0)

  return (
    <div className="relative h-full min-h-0 select-none overflow-hidden bg-slate-950 text-white" data-testid="mission" data-phase={phase} data-hour={hour.toFixed(2)}>
      {out && (
        <div className="am-map pointer-events-none absolute inset-0 flex" aria-hidden>
          <EpanetMap
            model={model}
            toLngLat={same}
            basemap="dark"
            placed
            us
            theme="dark"
            nodeColoring={COLOURS}
            linkColoring={COLOURS}
            nodeValues={pressure}
            linkValues={pipePressure}
            selected={null}
            onSelect={noop}
            nodeOrder={out.nodeIds}
            linkOrder={out.linkIds}
            visible={SHOWN}
            labels={false}
            hillshade={false}
            terrain3d={false}
            buildings
            highlight={null}
            focus={null}
            tool={null}
            onMeasure={noop}
            picking={false}
            haze={false}
            bridges={false}
            flowArrows
            linkFlows={flows}
            extraLayers={NO_LAYERS}
            onMap={setMap}
            fitKey="mission"
            editTool={null}
            draft={null}
            kindStyle={STYLE}
          />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-indigo-950/80 to-transparent transition-opacity duration-1000" style={{ opacity: 0.35 + 0.65 * night }} />

      {/* Houses, the hydrant, the beam and the UFO */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        {out && houses.map((id) => (
          <div key={id} ref={pin(`h:${id}`)} className="absolute left-0 top-0 origin-bottom">
            <House level={level(id)} />
          </div>
        ))}
        <svg className="absolute inset-0 h-full w-full">
          <defs>
            <linearGradient id="am-beam" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#a7f3d0" stopOpacity=".75" />
              <stop offset="1" stopColor="#38bdf8" stopOpacity=".25" />
            </linearGradient>
          </defs>
          <polygon ref={beam} fill="url(#am-beam)" style={{ opacity: 0 }} />
          {Array.from({ length: 12 }, (_, i) => (
            <circle key={i} ref={(el) => void (drops.current[i] = el)} fill="#7dd3fc" stroke="#e0f2fe" strokeWidth="1.5" style={{ opacity: 0 }} />
          ))}
        </svg>
        <div ref={hydrant} className="absolute left-0 top-0" style={{ opacity: 0, transformOrigin: '20px 48px' }}>
          <Hydrant />
        </div>
        <div ref={ufo} className="absolute left-0 top-0" style={{ transform: 'translate(-400px, -400px)' }}>
          <Ufo mood={mood} />
        </div>
      </div>

      {/* The valves */}
      {(phase === 'play' || phase === 'trapped') &&
        valves.map((v, i) => {
          const shut = isShut(v.pipe)
          const show = hint && v.key && !shut
          return (
            <button
              key={v.pipe}
              ref={pin(`v:${v.pipe}`)}
              type="button"
              onClick={() => void turn(v.pipe)}
              data-pipe={v.pipe}
              data-key={v.key || undefined}
              aria-label={`Valve ${i + 1}, ${shut ? 'shut' : 'open'}`}
              aria-pressed={shut}
              className="absolute left-0 top-0 h-14 w-14 touch-manipulation rounded-full outline-none focus-visible:ring-4 focus-visible:ring-yellow-300"
            >
              <span className={cn('block h-full w-full rounded-full', show && 'am-pulse')}>
                <Wheel shut={shut} />
              </span>
              {show && <span className="am-hand pointer-events-none absolute -bottom-7 left-1/2 -ml-3 text-3xl">👆</span>}
            </button>
          )
        })}

      {/* The numbers: time, homes, towers */}
      {out && phase !== 'won' && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-3">
          <Pill label={`Time ${clockText(clock)}`}>
            <span aria-hidden>{night > 0.7 ? '🌙' : '☀️'}</span> {clockText(clock)}
          </Pill>
          <Pill label={`${homes}% of homes have water`} bad={homes < 98}>
            <span aria-hidden>🏠</span>
            <span className="h-3 w-14 overflow-hidden rounded-full bg-white/20 sm:w-28">
              <span className={cn('block h-full rounded-full transition-[width]', homes < 50 ? 'bg-red-500' : homes < 98 ? 'bg-amber-400' : 'bg-sky-400')} style={{ width: `${homes}%` }} />
            </span>
            {homes}%
          </Pill>
          {(phase === 'play' || phase === 'trapped') && (
            <span className="hidden sm:block">
              <Pill label={`The alien drank ${Math.round(baths)} bathtubs`}>
                <span aria-hidden>🛸 🛁</span> {Math.round(baths).toLocaleString('en-US')}
              </Pill>
            </span>
          )}
          <span className="ml-auto flex gap-1 rounded-2xl bg-slate-950/70 px-2 pb-1 pt-2" role="img" aria-label={`Water towers ${TANKS.map((_, i) => `${Math.round(100 * Math.max(0, lerp(data!.towers[i], hour * PER_HOUR)))}%`).join(' and ')} full`}>
            {TANKS.map((t, i) => (
              <Tower key={t.id} id={t.id} f={lerp(data!.towers[i], hour * PER_HOUR)} />
            ))}
          </span>
        </div>
      )}
      <div className="absolute right-3 top-[92px] z-20 flex flex-col gap-2">
        <button type="button" className={ROUND} aria-label={quiet ? 'Sound on' : 'Sound off'} onClick={() => (wakeSound(), setMuted(!quiet), setQuiet(!quiet))}>
          {quiet ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
        <button type="button" className={ROUND} aria-label="Leave the game and open the real model" onClick={explore}>
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Words, as few as possible */}
      {phase === 'play' && hour < 0.7 && !shuts.length && (
        <Banner key={stopAt}>
          {stop.place}!
        </Banner>
      )}
      {caption && out && <Banner key={caption}>{caption}</Banner>}
      {phase === 'demo' && out && (
        <button type="button" onClick={toCall} className="absolute left-3 top-[72px] z-20 sm:bottom-10 sm:left-auto sm:right-4 sm:top-auto rounded-full bg-white/15 px-5 py-2.5 font-semibold backdrop-blur hover:bg-white/25">
          Skip ⏭
        </button>
      )}
      {phase === 'trapped' && (
        <Banner>
          Trapped! <Stars n={stars[stopAt] ?? 1} />
        </Banner>
      )}

      {(phase === 'call' || phase === 'brief') && (
        <Sheet>
          <div className={cn('h-36 w-36 sm:h-44 sm:w-44', phase === 'call' && 'am-ring')}>
            <Operator />
          </div>
          {phase === 'call' ? (
            <>
              <h1 className="m-0 text-3xl font-black sm:text-4xl">The water crew is calling!</h1>
              <button type="button" autoFocus onClick={answer} aria-label="Answer the phone" className="am-pulse flex h-24 w-24 items-center justify-center rounded-full bg-green-500 text-white hover:bg-green-400">
                <Phone className="am-shake h-11 w-11" fill="currentColor" />
              </button>
            </>
          ) : (
            <>
              <h1 className="m-0 text-3xl font-black sm:text-4xl">“Help! Trap the alien!”</h1>
              <div className="flex items-center gap-3 text-4xl" role="img" aria-label="Tap a valve to shut it">
                <span className="h-16 w-16"><Wheel shut={false} /></span>
                <span className="am-hand">👆</span>
                <span>➜</span>
                <span className="h-16 w-16"><Wheel shut /></span>
              </div>
              <button type="button" autoFocus onClick={again} disabled={!start} className={BIG}>
                GO!
              </button>
            </>
          )}
        </Sheet>
      )}

      {phase === 'lost' && (
        <Sheet>
          <House level={2} />
          <h1 className="m-0 text-3xl font-black sm:text-4xl">All dried up!</h1>
          <button type="button" autoFocus onClick={() => void begin(stopAt)} className={BIG}>
            <RotateCcw className="h-8 w-8" /> Try again
          </button>
        </Sheet>
      )}

      {phase === 'won' && (
        <>
          <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden>
            {Array.from({ length: 36 }, (_, i) => (
              <span key={i} className="am-fall absolute top-0 h-3 w-2 rounded-sm" style={{ left: `${(i * 37) % 100}%`, background: ['#38bdf8', '#fde047', '#84cc16', '#f472b6'][i % 4], animationDelay: `${-(i % 11) * 0.3}s` }} />
            ))}
          </div>
          <Sheet>
            <h1 className="m-0 text-3xl font-black sm:text-5xl">You saved Downingtown!</h1>
            <div className="flex items-center gap-3 text-3xl font-black">
              ⭐ {total} / {STOPS.length * 3}
            </div>
            <ul className="m-0 grid list-none grid-cols-3 gap-3 p-0 text-sm font-semibold text-slate-200 sm:text-base">
              <li className="flex flex-col items-center gap-1"><span className="flex h-14 items-center"><Tower id="fact" f={0.6} /></span>Towers save water for later</li>
              <li className="flex flex-col items-center gap-1"><span className="h-14 w-14"><Wheel shut /></span>Valves stop a leak</li>
              <li className="flex flex-col items-center gap-1"><span className="flex h-14 items-center text-4xl" aria-hidden>🔁</span>Loops send water around</li>
            </ul>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" autoFocus onClick={again} className={BIG}>
                <RotateCcw className="h-7 w-7" /> Play again
              </button>
              <button type="button" onClick={explore} className="rounded-full bg-white/15 px-6 py-3 text-lg font-bold hover:bg-white/25">
                See the real model
              </button>
            </div>
            <p className="m-0 max-w-md text-xs text-slate-400">A made-up story on a teaching model of Downingtown, not the water authority’s own. The water is worked out by EPANET, the program engineers use. Free software, no warranty.</p>
          </Sheet>
        </>
      )}

      {!out && !error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3" role="status" aria-label="Loading">
          <Ufo mood="drinking" />
        </div>
      )}
      {error && (
        <Sheet>
          <h1 className="m-0 text-2xl font-black">The game couldn’t start here.</h1>
          <p className="m-0 text-sm text-slate-300">{error}</p>
        </Sheet>
      )}
    </div>
  )
}

const NO_LAYERS: [] = []
const ROUND = 'flex h-11 w-11 items-center justify-center rounded-full bg-slate-950/70 text-white hover:bg-slate-800'
const BIG = 'inline-flex items-center gap-3 rounded-full bg-yellow-300 px-9 py-4 text-2xl font-black text-slate-900 shadow-lg hover:bg-yellow-200 disabled:opacity-50'

const clockText = (h: number) => `${Math.floor(h) % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`

function Pill({ children, label, bad }: { children: React.ReactNode; label: string; bad?: boolean }) {
  return (
    <span role="img" aria-label={label} className={cn('flex h-11 items-center gap-2 whitespace-nowrap rounded-full bg-slate-950/70 px-3 text-base font-bold tabular-nums sm:px-4 sm:text-lg', bad && 'bg-red-950/90')}>
      {children}
    </span>
  )
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <div className={cn('pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4', 'bottom-[7%] sm:bottom-[7%]')} role="status">
      <span className="am-pop flex items-center gap-3 rounded-3xl bg-slate-950/85 px-7 py-3 text-center text-3xl font-black sm:text-5xl">{children}</span>
    </div>
  )
}

function Stars({ n }: { n: number }) {
  return (
    <span role="img" aria-label={`${n} of 3 stars`} className="whitespace-nowrap">
      {'⭐'.repeat(n)}
      <span className="opacity-25 grayscale">{'⭐'.repeat(3 - n)}</span>
    </span>
  )
}

function Sheet({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center overflow-auto bg-slate-950/60 p-4">
      <div className="am-pop flex max-w-xl flex-col items-center gap-5 rounded-[32px] border-4 border-sky-400 bg-slate-900 px-6 py-7 text-center shadow-2xl sm:px-10">{children}</div>
    </div>
  )
}
