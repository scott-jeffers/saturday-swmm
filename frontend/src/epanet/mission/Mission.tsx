/**
 * "Save Downingtown": a game for all ages on the Downingtown example. A UFO
 * drinks from a fire hydrant until the water towers run dry (the demo), the
 * water operator calls, and the player shuts the valves round the hydrant.
 * Eight scenes, each harder than the last (see SCENES in alien.ts).
 *
 * Opens from #/epanet?mission=alien. It keeps only the stars won, and never
 * touches the model saved in the viewer. Each valve turned is a new EPANET run from that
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
import { attack, BATHTUB_FT3, firstDrinks, GOOD_PSI, homesOk, homeWeights, HOURS, houseNodes, morning, PER_HOUR, SCENES, START_HOUR, starsFor, trapFor, valvesOf, WEAK_PSI, withoutQuality, withTowers, type Drink, type Scene, type Shut } from './alien'
import { House, Hydrant, Operator, School, Tower, Ufo, Wheel } from './art'
import { frameSpots } from './camera'
import type { Line } from './lines'
import { keepStars, nextScene, readStars, withStars } from './progress'
import { isMuted, loadVoice, say, setMuted, slurp, sounds, stopSounds, wakeSound } from './sound'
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

/** What the screen needs from a run, read once. `flow`: what each hydrant loses to a UFO. */
type Attack = { out: EpanetOut; homes: number[]; towers: number[][]; flow: Map<string, number[]> }
function read(out: EpanetOut, drinks: Drink[]): Attack {
  return {
    out,
    homes: Array.from({ length: out.periods }, (_, p) => homesOk(out.nodeIds, out.values('node', 'pressure', p), weights)),
    towers: TANKS.map((t) => out.series('node', 'head', out.nodeIds.indexOf(t.id)).map((h) => (h - t.floor) / t.depth)),
    flow: new Map(drinks.map((d) => [d.hydrant, out.series('node', 'demand', out.nodeIds.indexOf(d.hydrant)).map((q) => (q > 0.05 ? q : 0))])),
  }
}
/** The most UFOs in any scene. */
const UFOS = Math.max(...SCENES.map((s) => s.ufos.length))
/** How far above its hydrant a UFO hangs (px), lower when the scene has more than one hydrant to fit in. */
const hover = (s: Scene, height: number) => (s.ufos.flat().length > 1 ? Math.min(150, height * 0.2) : Math.min(250, height * 0.33))
const GOT: Line[] = ['got1', 'got2', 'got3']
const lerp = (xs: number[], at: number) => {
  const i = Math.min(xs.length - 1, Math.floor(at))
  const j = Math.min(xs.length - 1, i + 1)
  return xs[i] + (xs[j] - xs[i]) * (at - i)
}

export default function Mission() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>('demo')
  const [sceneAt, setSceneAt] = useState(0)
  const [start, setStart] = useState<string | null>(null)
  const [data, setData] = useState<Attack | null>(null)
  const [hour, setHour] = useState(0)
  const [demoAt, setDemoAt] = useState(0)
  const [shuts, setShuts] = useState<Shut[]>([])
  const [busy, setBusy] = useState(false)
  /** Rusty valves the player has found. */
  const [stuck, setStuck] = useState<string[]>([])
  /** Where each UFO is now. */
  const [at, setAt] = useState<string[]>(() => SCENES[0].ufos.map((u) => u[0]))
  const [alert, setAlert] = useState<string | null>(null)
  const [stars, setStars] = useState<number[]>(() => readStars(SCENES.length))
  const [got, setGot] = useState(1)
  const [baths, setBaths] = useState(0)
  const [hint, setHint] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [quiet, setQuiet] = useState(isMuted)
  const [map, setMap] = useState<MapLibreMap | null>(null)

  const scene = SCENES[sceneAt]
  const valves = useMemo(() => valvesOf(model, scene), [scene])
  /** The valves that would trap the UFOs where they are. */
  const trap = useMemo(() => trapFor(model, valves, at) ?? [], [valves, at])
  const houses = useMemo(() => houseNodes(model, weights, PHONE ? 26 : 55), [])
  const isShut = (pipe: string) => {
    const last = shuts.filter((s) => s.pipe === pipe).at(-1)
    return Boolean(last && !last.open)
  }

  // The clock and the numbers the frame loop reads.
  const live = useRef({ hour: 0, demo: 0, demoOn: true, phase, busy, data, scene, at, baths: 0, since: 0 })
  Object.assign(live.current, { phase, busy, data, scene, at })
  const drinks = useRef<Drink[]>([])
  const seq = useRef(0)

  // Read the morning once, then the first attack (the demo's).
  useEffect(() => {
    let on = true
    void (async () => {
      try {
        const text = withoutQuality(downingtown)
        const m = morning(text, model, await solve(text))
        const d = firstDrinks(SCENES[0])
        const first = read(await solve(attack(m, SCENES[0], d, [])), d)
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
  const flyScene = useCallback(
    (s: Scene, ms: number) => {
      if (!map) return
      const { clientWidth: width, clientHeight: height } = map.getContainer()
      // Everything to tap in view, clear of the words at the bottom, with sky for each UFO above its hydrant.
      const sky = hover(s, height) + 40
      const spots = [
        ...valvesOf(model, s).map((v) => ({ at: v.at, up: 0 })),
        ...s.ufos.flat().map((n) => ({ at: model.coords.get(n)!, up: sky })),
        ...(s.keep ? [{ at: model.coords.get(s.keep)!, up: 0 }] : []),
      ]
      const pitch = 30
      const pad = width < 640 ? { top: 80, bottom: 150, left: 34, right: 34 } : { top: 20, bottom: 0.07 * height + 100, left: 60, right: 100 }
      map.flyTo({ ...frameSpots(spots, { width, height, pitch, pad, maxZoom: Math.min(width, height * 0.75) < 520 ? 16.7 : 17.2 }), pitch, duration: calm() ? 0 : ms, essential: true })
    },
    [map],
  )
  useEffect(() => {
    // On a phone the map's credits start folded behind their (i) button, clear of the valves.
    if (map && PHONE) map.getContainer().querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show')
    if (map) flyTown(0)
  }, [map, flyTown])

  // ---- Playing ----
  const flash = useRef(0)
  const shout = useCallback((words: string, line: Line) => {
    setAlert(words)
    say(line)
    window.clearTimeout(flash.current)
    flash.current = window.setTimeout(() => setAlert(null), 2200)
  }, [])
  const morningOf = useCallback((s: Scene) => withTowers(start!, model, s.towers), [start])
  const begin = useCallback(
    async (i: number) => {
      if (!start) return
      const s = SCENES[i]
      const mine = ++seq.current
      drinks.current = firstDrinks(s)
      setSceneAt(i)
      setAt(s.ufos.map((u) => u[0]))
      setShuts([])
      setStuck([])
      setAlert(null)
      setHint(false)
      setBusy(true)
      setPhase('play')
      live.current.hour = 0
      setHour(0)
      sounds.arrive()
      say(`scene${i + 1}` as Line)
      flyScene(s, 2200)
      try {
        const r = read(await solve(attack(morningOf(s), s, drinks.current, [])), drinks.current)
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
    [start, flyScene, morningOf],
  )

  const turn = async (pipe: string) => {
    if (phase !== 'play' || !start || !data || (busy && !shuts.length)) return
    live.current.since = performance.now()
    setHint(false)
    if (scene.rusty?.includes(pipe)) {
      if (!stuck.includes(pipe)) setStuck([...stuck, pipe])
      sounds.stuck()
      return shout('Stuck!', 'stuck')
    }
    const h = Math.min(HOURS, Math.ceil(live.current.hour * PER_HOUR) / PER_HOUR)
    const next = [...shuts, { pipe, hour: h, ...(isShut(pipe) ? { open: true } : {}) }]
    setShuts(next)
    sounds.valve()
    const mine = ++seq.current
    setBusy(true)
    const run = async () => read(await solve(attack(morningOf(scene), scene, drinks.current, next)), drinks.current)
    try {
      const [r] = await Promise.all([run(), new Promise((ok) => setTimeout(ok, 450))])
      if (mine !== seq.current) return
      setData(r)
      live.current.hour = h
      const p = Math.min(r.out.periods - 1, Math.round(h * PER_HOUR) + 1)
      const at = live.current.at
      const dry = at.map((n) => r.flow.get(n)![p] === 0)
      if (dry.every(Boolean)) {
        const places = at.map((n, k) => scene.ufos[k][scene.ufos[k].indexOf(n) + 1] ?? n)
        if (places.some((n, k) => n !== at[k])) {
          // Caught here, so it hops to its next hydrant.
          const from = Math.min(HOURS, h + 1 / PER_HOUR)
          drinks.current = [
            ...drinks.current.map((d) => (d.to == null && at.includes(d.hydrant) && !places.includes(d.hydrant) ? { ...d, to: from } : d)),
            ...places.filter((n) => !at.includes(n)).map((hydrant) => ({ hydrant, from })),
          ]
          // Before the run, so a valve tapped while it's working counts at the new hydrant.
          setAt(places)
          live.current.at = places
          sounds.arrive()
          shout('It moved!', 'moved')
          const moved = await run()
          if (mine !== seq.current) return
          setData(moved)
        } else if (scene.keep && r.out.values('node', 'pressure', p)[r.out.nodeIds.indexOf(scene.keep)] < GOOD_PSI) shout('The school needs water!', 'school')
        else {
          const shut = new Set<string>()
          for (const s of next) s.open ? shut.delete(s.pipe) : shut.add(s.pipe)
          // Every valve that was needed at any hydrant along the way.
          const needed = new Set(scene.ufos[0].flatMap((_, leg) => trapFor(model, valves, scene.ufos.map((u) => u[leg] ?? u.at(-1)!)) ?? []))
          const n = starsFor(h, scene.quick, Math.min(...r.homes.slice(0, p + 1)), [...shut].filter((x) => !needed.has(x)).length)
          setGot(n)
          setStars((x) => {
            const best = withStars(x, sceneAt, n)
            keepStars(best)
            return best
          })
          setAlert(null)
          setPhase('trapped')
          sounds.trapped()
          say(GOT[sceneAt % GOT.length])
        }
      }
      setBusy(false)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // After a catch: a moment to enjoy it, then the next scene or the end.
  useEffect(() => {
    if (phase !== 'trapped') return
    const t = window.setTimeout(() => {
      if (sceneAt + 1 < SCENES.length) void begin(sceneAt + 1)
      else {
        setPhase('won')
        flyTown(2500)
        sounds.won()
        say('won')
      }
    }, 3600)
    return () => window.clearTimeout(t)
  }, [phase, sceneAt, begin, flyTown])

  const toCall = useCallback(() => {
    live.current.demoOn = false
    setPhase('call')
  }, [])

  // ---- Every frame: the clock, and the things drawn over the map ----
  const ufos = useRef<(HTMLDivElement | null)[]>([])
  const beams = useRef<(SVGPolygonElement | null)[]>([])
  const drops = useRef<(SVGCircleElement | null)[][]>(Array.from({ length: UFOS }, () => []))
  const hydrants = useRef<(HTMLDivElement | null)[]>([])
  const pins = useRef(new Map<string, HTMLElement>())
  const pin = (key: string) => (el: HTMLElement | null) => void (el ? pins.current.set(key, el) : pins.current.delete(key))
  const pinAt = useMemo(() => {
    const at = new Map<string, [number, number]>()
    for (const id of houses) at.set(`h:${id}`, model.coords.get(id)!)
    for (const v of valves) at.set(`v:${v.pipe}`, v.at)
    if (scene.keep) at.set('school', model.coords.get(scene.keep)!)
    return at
  }, [houses, valves, scene])
  useEffect(() => {
    if (!map) return
    let raf = 0
    let last = performance.now()
    let shown = 0
    let moved: Partial<Record<'ufo' | 'drink' | 'town', boolean>> = {}
    const spots = Array.from({ length: UFOS }, () => ({ x: 0, y: -400, s: 0.6, first: true }))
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
            flyScene(L.scene, 2600)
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
          if (now - L.since > L.scene.hint * 1000) setHint(true)
          if (L.hour >= end) {
            setPhase('lost')
            sounds.lost()
            say('lost')
          }
        } else if (L.phase === 'trapped') L.hour = Math.min(end, L.hour + dt / 1.2)
        if (L.phase !== 'demo') for (const flow of d.flow.values()) L.baths += (lerp(flow, was * PER_HOUR) * (L.hour - was) * 3600) / BATHTUB_FT3
      }
      const here = L.phase !== 'won' && (L.phase !== 'demo' || L.demo > DEMO.ufo)
      const drinking = here && L.phase !== 'trapped' && (L.phase !== 'demo' || L.demo > DEMO.drink) && !(L.phase === 'play' && L.hour === 0)
      const near = Math.max(0, Math.min(1, (map.getZoom() - 14) / 3))
      const box = map.getContainer()
      let loud = 0
      for (let u = 0; u < UFOS; u++) {
        const spot = spots[u]
        const node = L.at[u]
        const on = here && node != null
        const flow = d && node != null ? d.flow.get(node) : undefined
        const q = flow && drinking ? lerp(flow, L.hour * PER_HOUR) / 14 : 0
        loud += q
        // A UFO this scene doesn't have waits above the screen.
        const h = map.project(model.coords.get(node ?? L.at[0])!)
        const lift = (0.5 + 0.5 * near) * hover(L.scene, box.clientHeight)
        const bob = calm() ? 0 : Math.sin(now / 420 + u * 2) * 6
        const caught = L.phase === 'trapped' || (L.phase === 'play' && L.hour > 0 && q === 0)
        const mad = caught && !calm() ? Math.sin(now / 35) * 5 : 0
        const size = (0.5 + 0.5 * near) * (L.scene.ufos.flat().length > 1 ? 0.75 : 1)
        const goal = on ? { x: h.x, y: h.y - lift, s: size } : { x: box.clientWidth * (u ? 0.2 : 0.8), y: -260, s: 0.5 }
        if (spot.first && on) Object.assign(spot, { x: box.clientWidth * (u ? 0.1 : 0.9), y: -200, first: false })
        const k = 1 - Math.exp(-dt * 4)
        spot.x += (goal.x - spot.x) * k
        spot.y += (goal.y - spot.y) * k
        spot.s += (goal.s - spot.s) * k
        const ship = ufos.current[u]
        if (ship) ship.style.transform = `translate(${spot.x + mad - 100}px, ${spot.y + bob - 60}px) scale(${spot.s})`
        const tap = hydrants.current[u]
        if (tap) {
          tap.style.transform = `translate(${h.x - 20}px, ${h.y - 48}px) scale(${0.55 + 0.65 * near})`
          tap.style.opacity = node != null && (near > 0.05 || here) ? '1' : '0'
        }
        const top = spot.y + bob + 48 * spot.s
        const hy = h.y - 26 * (0.55 + 0.65 * near)
        const beam = beams.current[u]
        if (beam) {
          beam.style.opacity = q > 0.01 ? '1' : '0'
          const w = 20 * spot.s
          const b = 34 * spot.s
          beam.setAttribute('points', `${spot.x - w},${top} ${spot.x + w},${top} ${h.x + b},${hy + 10} ${h.x - b},${hy + 10}`)
        }
        drops.current[u].forEach((c, i) => {
          if (!c) return
          const f = (now / 900 + i / DROPS) % 1
          c.style.opacity = q > 0.01 ? String(Math.min(1, 4 * f, 4 * (1 - f) + 0.2)) : '0'
          c.setAttribute('cx', String(h.x + (spot.x - h.x) * f + Math.sin(i * 2.4 + f * 9) * 14 * spot.s * (1 - f * 0.6)))
          c.setAttribute('cy', String(hy + (top - hy) * f))
          c.setAttribute('r', String((3 + 6 * Math.min(1, q)) * spot.s))
        })
      }
      slurp(L.phase === 'play' || L.phase === 'lost' ? Math.min(1, loud) : 0)
      for (const [key, el] of pins.current) {
        const at = pinAt.get(key)
        if (!at) continue
        const p = map.project(at)
        if (key === 'school') el.style.transform = `translate(${p.x}px, ${p.y + 6}px) translate(-50%, 0) scale(${0.45 + 0.5 * near})`
        else el.style.transform = key[0] === 'v' ? `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)` : `translate(${p.x}px, ${p.y}px) translate(-50%, -100%) scale(${0.62 + 0.5 * near})`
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
  }, [map, pinAt, flyScene, flyTown])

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
  const caught = (u: number) => phase === 'trapped' || (phase === 'play' && hour > 0 && at[u] != null && data?.flow.get(at[u])?.[p] === 0)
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
    loadVoice()
    say('help')
  }
  const upTo = nextScene(stars, SCENES.length)
  const playFrom = (i: number) => {
    wakeSound()
    live.current.baths = 0
    void begin(i)
  }
  const explore = () => navigate('/epanet?ex=downingtown&open=thirsty-alien-at-a-hydrant')
  const total = stars.reduce((a, b) => a + b, 0)

  return (
    <div className="relative h-full min-h-0 select-none overflow-clip bg-slate-950 text-white" data-testid="mission" data-phase={phase} data-hour={hour.toFixed(2)}>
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
          {Array.from({ length: UFOS }, (_, u) => (
            <g key={u}>
              <polygon ref={(el) => void (beams.current[u] = el)} fill="url(#am-beam)" style={{ opacity: 0 }} />
              {Array.from({ length: DROPS }, (_, i) => (
                <circle key={i} ref={(el) => void (drops.current[u][i] = el)} fill="#7dd3fc" stroke="#e0f2fe" strokeWidth="1.5" style={{ opacity: 0 }} />
              ))}
            </g>
          ))}
        </svg>
        {scene.keep && (phase === 'play' || phase === 'trapped') && (
          <div ref={pin('school')} className="absolute left-0 top-0 origin-top">
            <School dry={level(scene.keep) === 2} />
          </div>
        )}
        {Array.from({ length: UFOS }, (_, u) => (
          <div key={u} ref={(el) => void (hydrants.current[u] = el)} className="absolute left-0 top-0" style={{ opacity: 0, transformOrigin: '20px 48px' }}>
            <Hydrant />
          </div>
        ))}
        {Array.from({ length: UFOS }, (_, u) => (
          <div key={u} ref={(el) => void (ufos.current[u] = el)} className="absolute left-0 top-0" style={{ transform: 'translate(-400px, -400px)' }}>
            <Ufo mood={caught(u) ? 'angry' : 'drinking'} />
          </div>
        ))}
      </div>

      {/* The valves */}
      {(phase === 'play' || phase === 'trapped') &&
        valves.map((v, i) => {
          const shut = isShut(v.pipe)
          const key = trap.includes(v.pipe)
          const rusty = stuck.includes(v.pipe)
          const show = hint && key && !shut
          return (
            <button
              key={v.pipe}
              ref={pin(`v:${v.pipe}`)}
              type="button"
              onClick={() => void turn(v.pipe)}
              data-pipe={v.pipe}
              data-key={key || undefined}
              data-rusty={v.rusty || undefined}
              aria-label={`Valve ${i + 1}, ${rusty ? 'stuck open' : shut ? 'shut' : 'open'}`}
              aria-pressed={shut}
              className="absolute left-0 top-0 h-12 w-12 touch-manipulation rounded-full outline-none sm:h-14 sm:w-14 focus-visible:ring-4 focus-visible:ring-yellow-300"
            >
              <span className={cn('block h-full w-full rounded-full', show && 'am-pulse', rusty && 'am-stuck')}>
                <Wheel shut={shut} rusty={rusty} />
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
      {phase === 'play' && hour < 0.7 && !shuts.length && !alert && (
        <Banner key={sceneAt}>
          <span className="text-xl text-yellow-300 sm:text-3xl">
            {sceneAt + 1}/{SCENES.length}
          </span>
          {scene.place}!
        </Banner>
      )}
      {phase === 'play' && alert && <Banner key={alert}>{alert}</Banner>}
      {caption && out && <Banner key={caption}>{caption}</Banner>}
      {phase === 'demo' && out && (
        <button type="button" onClick={toCall} className="absolute left-3 top-[72px] z-20 sm:bottom-10 sm:left-auto sm:right-4 sm:top-auto rounded-full bg-white/15 px-5 py-2.5 font-semibold backdrop-blur hover:bg-white/25">
          Skip ⏭
        </button>
      )}
      {phase === 'trapped' && (
        <Banner>
          Trapped! <Stars n={got} />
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
              <button type="button" autoFocus onClick={() => playFrom(upTo % SCENES.length)} disabled={!start} className={BIG}>
                GO!
              </button>
              {upTo > 0 && <Levels stars={stars} upTo={upTo} onPick={playFrom} />}
            </>
          )}
        </Sheet>
      )}

      {phase === 'lost' && (
        <Sheet>
          <House level={2} />
          <h1 className="m-0 text-3xl font-black sm:text-4xl">All dried up!</h1>
          <button type="button" autoFocus onClick={() => void begin(sceneAt)} className={BIG}>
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
              ⭐ {total} / {SCENES.length * 3}
            </div>
            <Levels stars={stars} upTo={upTo} onPick={playFrom} />
            <ul className="m-0 grid list-none grid-cols-3 gap-3 p-0 text-sm font-semibold text-slate-200 sm:text-base">
              <li className="flex flex-col items-center gap-1"><span className="flex h-14 items-center"><Tower id="fact" f={0.6} /></span>Towers save water for later</li>
              <li className="flex flex-col items-center gap-1"><span className="h-14 w-14"><Wheel shut /></span>Valves stop a leak</li>
              <li className="flex flex-col items-center gap-1"><span className="flex h-14 items-center text-4xl" aria-hidden>🔁</span>Loops send water around</li>
            </ul>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" autoFocus onClick={() => playFrom(0)} className={BIG}>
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
/** Drops in each beam. */
const DROPS = 12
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

/** The scenes as buttons: the stars won in each, and a lock on those not reached yet. */
function Levels({ stars, upTo, onPick }: { stars: number[]; upTo: number; onPick: (i: number) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
      {SCENES.map((s, i) => (
        <button
          key={s.place}
          type="button"
          disabled={i > upTo}
          onClick={() => onPick(i)}
          aria-label={`Scene ${i + 1}, ${s.place}${i > upTo ? ', locked' : stars[i] ? `, ${stars[i]} of 3 stars` : ''}`}
          className={cn('flex h-14 w-14 flex-col items-center justify-center rounded-2xl text-xl font-black leading-tight', i > upTo ? 'bg-white/5 text-slate-500' : 'bg-sky-600 text-white hover:bg-sky-500')}
        >
          {i > upTo ? '🔒' : i + 1}
          {i <= upTo && <span className="text-[10px] leading-none">{'⭐'.repeat(stars[i] ?? 0) || '·'}</span>}
        </button>
      ))}
    </div>
  )
}

function Sheet({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex overflow-auto bg-slate-950/60 p-4">
      <div className="am-pop m-auto flex max-w-xl flex-col items-center gap-5 rounded-[32px] border-4 border-sky-400 bg-slate-900 px-6 py-7 text-center shadow-2xl sm:px-10">{children}</div>
    </div>
  )
}
