/**
 * Plays a level: the town as it was, the alien's visit, the crew's call to Kylie, then its
 * easy, medium and hard stages. The rules are in the level's own file (rules.ts says what they
 * are) and what's drawn over the map is in ./screens. Each tap is a new EPANET run of the
 * Downingtown example; the colours, faces and bars are read from it.
 *
 * Opens from #/epanet?mission=<level> (&stage=1 to 3), or from the level map.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { Phone, RotateCcw } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Coloring } from '../colors'
import type { XY } from '../inp'
import { GOOD_PSI, houseNodes, SCENES, WEAK_PSI, withoutQuality } from './alien'
import { Geyser, House, Kylie, Operator, Tower, Ufo } from './art'
import { cn } from '../../lib/cn'
import { Banner, BIG, calm, Coach, Confetti, Corner, downingtown, foldCredits, Homes, model, PHONE, Pill, pipePressures, Sheet, Small, SMALL_PRINT, solve, Stars, townBox, TownMap, weights } from './kit'
import { along, MAIN_PIPES, Mains } from './mains'
import { allWon, LEVELS, MAP_AT, STAGE_NAMES, stageAt, starsByLevel } from './levels'
import { LINES, type Line } from './lines'
import { keepStars, readStars, starsKey, withStars } from './progress'
import { lineOf, Run, type Loss, type Status } from './rules'
import type { Point, Screen, View } from './screen'
import { loadVoice, say, soundReady, sounds, stopSounds, wakeSound } from './sound'
import { PER_HOUR } from './pumps'

/** `scene`: the alien at work before a stage. `ending`: a last look at what went wrong. */
type Phase = 'scene' | 'call' | 'brief' | 'play' | 'ending' | 'solved' | 'lost' | 'done'
/** The alien's visit: when it flies in, zaps, and leaves the stage to the player (seconds). */
const VISIT = { ufo: 1.4, zap: 3.2, done: 6.4 }
/** How long a lost try stays in view before the "try again" sheet (seconds). */
const LAST_LOOK = 1.6

const PRESSURE: Coloring = {
  range: [0, 150],
  abs: false,
  unit: 'psi',
  label: 'Pressure',
  scale: { mode: 'classes', edges: [-1e6, GOOD_PSI, WEAK_PSI, 120, 1e6], colors: ['#ef4444', '#fbbf24', '#38bdf8', '#e879f9'] },
}
const AGE: Coloring = {
  range: [0, 72],
  abs: false,
  unit: 'h',
  label: 'Water age',
  scale: { mode: 'classes', edges: [-1e6, 24, 48, 1e6], colors: ['#38bdf8', '#a3e635', '#b45309'] },
}
const LOST: Record<Loss, { words: string; sad: React.ReactNode }> = {
  burst: { words: 'Too much push!', sad: <Geyser /> },
  spent: { words: 'Still thirsty!', sad: <House level={2} /> },
  low: { words: 'The tower ran low!', sad: <House level={2} /> },
  over: { words: 'Too full! It spilled!', sad: <Geyser /> },
  coins: { words: 'Out of power money!', sad: <span className="text-6xl">🪙</span> },
  late: { words: 'The fire got too big!', sad: <span className="text-6xl">🔥</span> },
  dug: { words: 'No more digs!', sad: <span className="text-6xl">🕳️</span> },
}

/** Homes to pick from, the most spread out first. */
const MANY_HOMES = houseNodes(model, weights, 200)
/** The one tower that feeds the town in most levels. */
const tankAt = (view: View) => view.at(model.coords.get('NORWOOD_TANK')!)
const nodeIds = [...model.nodes.keys()]
const linkIds = [...model.links.keys()]

export default function LevelGame<S>({ screen, first }: { screen: Screen<S>; first: number }) {
  const { rules } = screen
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>('scene')
  const [stageNo, setStageNo] = useState(first)
  const [base, setBase] = useState<string | null>(null)
  const [state, setState] = useState<S>(rules.stages[first].before)
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [hour, setHour] = useState(0)
  const [ufo, setUfo] = useState<'away' | 'over' | 'zap' | 'angry'>('away')
  const [hint, setHint] = useState(false)
  const [why, setWhy] = useState<Loss>('spent')
  const [tries, setTries] = useState(1)
  /** The last tap was the one the hand showed, so it shows the next one sooner. */
  const [led, setLed] = useState(false)
  const [stars, setStars] = useState(() => readStars(3, starsKey(rules.id)))
  const [got, setGot] = useState(3)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [map, setMap] = useState<MapLibreMap | null>(null)
  const stage = rules.stages[stageNo]

  // ---- The model ----
  const kept = useRef(new Map<string, Promise<Run[]>>())
  const runsOf = useCallback(
    (from: string, n: number, s: S): Promise<Run[]> => {
      const key = `${n} ${JSON.stringify(rules.key ? rules.key(n, s) : s)}`
      let r = kept.current.get(key)
      if (!r) {
        r = Promise.all(rules.runs(from, n, s).map(solve)).then((outs) => outs.map((o) => new Run(o)))
        kept.current.set(key, r)
        r.catch(() => kept.current.delete(key))
      }
      return r
    },
    [rules],
  )
  useEffect(() => {
    let on = true
    // The start button's tap, or the level map's, unlocked it.
    if (soundReady()) wakeSound()
    void (async () => {
      try {
        const b = rules.prepare(downingtown, model, await solve(withoutQuality(downingtown)))
        if (on) setBase(b)
      } catch (e) {
        if (on) setError((e as Error).message)
      }
    })()
    return () => {
      on = false
      stopSounds()
    }
  }, [rules])

  // ---- Where things are on the screen: the whole town, or the part a stage needs ----
  useEffect(() => (map ? foldCredits(map) : undefined), [map])
  const [view, setView] = useState<View | null>(null)
  useEffect(() => {
    if (!map) return
    const fit = () => {
      const { clientHeight: h, clientWidth: w } = map.getContainer()
      const { top, bottom } = screen.room(stageNo)
      map.fitBounds(boxOf(screen.look?.(stageNo)), { padding: { top: Math.min(Math.max(top, 190), h * 0.44), bottom: Math.min(bottom, h * 0.42), left: 34, right: w < 640 ? 60 : 90 }, pitch: screen.ground ? 50 : 20, bearing: 0, maxZoom: 16, duration: 0 })
    }
    const read = () => {
      const { clientHeight: h, clientWidth: w } = map.getContainer()
      setView({ at: (xy) => map.project(xy), w, h })
    }
    fit()
    read()
    map.on('move', read)
    // The ground under things rises as its tiles load.
    map.on('terrain', read)
    map.on('idle', read)
    map.on('resize', fit)
    return () => {
      map.off('move', read)
      map.off('terrain', read)
      map.off('idle', read)
      map.off('resize', fit)
    }
  }, [map, screen, stageNo])

  // ---- Playing ----
  const seq = useRef(0)
  const timers = useRef<number[]>([])
  const later = useCallback((s: number, f: () => void) => void timers.current.push(window.setTimeout(f, s * 1000)), [])
  const clear = useCallback(() => {
    timers.current.forEach(window.clearTimeout)
    timers.current = []
  }, [])
  useEffect(() => clear, [clear])

  /** Hand a stage to the player, as the alien left it. */
  const handOver = useCallback(
    async (n: number, call: boolean) => {
      if (!base) return
      clear()
      const mine = ++seq.current
      const s = rules.stages[n].start
      setState(s)
      setHour(0)
      setLed(false)
      setHint(false)
      setUfo('away')
      try {
        const r = await runsOf(base, n, s)
        if (mine !== seq.current) return
        setRuns(r)
        setBusy(false)
        setPhase(call ? 'call' : 'play')
      } catch (e) {
        setError((e as Error).message)
      }
    },
    [base, clear, rules, runsOf],
  )
  /** The town as it was, then the alien's visit. The crew calls only the first time. */
  const visit = useCallback(
    async (n: number, call: boolean) => {
      if (!base) return
      clear()
      const mine = ++seq.current
      const s = rules.stages[n]
      setStageNo(n)
      setTries(1)
      setPhase('scene')
      setBusy(true)
      setHint(false)
      setHour(0)
      setUfo('away')
      setState(s.before)
      try {
        const [was, now] = await Promise.all([runsOf(base, n, s.before), runsOf(base, n, s.start)])
        if (mine !== seq.current) return
        setRuns(was)
        later(VISIT.ufo, () => (setUfo('over'), sounds.arrive(), say('back')))
        later(VISIT.zap, () => {
          setUfo('zap')
          sounds.zap()
          say(`${rules.id}Zap` as Line)
          setState(s.start)
          setRuns(now)
        })
        later(VISIT.done, () => void handOver(n, call))
      } catch (e) {
        setError((e as Error).message)
      }
    },
    [base, clear, later, rules, runsOf, handOver],
  )
  const begun = useRef(false)
  useEffect(() => {
    if (!base || begun.current) return
    begun.current = true
    void visit(first, first === 0)
  }, [base, visit, first])

  /** After a tap or a tick of the clock: won, lost, or carry on. */
  const settle = (s: S, now: Status) => {
    if (now.lost) {
      const lost = now.lost
      setWhy(lost)
      setPhase('ending')
      ;(lost === 'burst' || lost === 'over' ? sounds.burst : sounds.lost)()
      say(lost)
      later(LAST_LOOK, () => setPhase('lost'))
    } else if (now.won) {
      const n = rules.stars(stageNo, s, tries)
      setGot(n)
      setStars((x) => {
        const best = withStars(x, stageNo, n)
        keepStars(best, starsKey(rules.id))
        return best
      })
      setPhase('solved')
      setUfo('angry')
      sounds.trapped()
      later(3.6, () => {
        if (stageNo + 1 < rules.stages.length) void visit(stageNo + 1, false)
        else {
          setPhase('done')
          sounds.won()
          say(`${rules.id}Won` as Line)
          // The whole town saved: once more, for the hero.
          if (allWon(starsByLevel(readStars(SCENES.length), (id) => readStars(3, starsKey(id))))) later(6, () => say('heroWon'))
        }
      })
    }
  }
  const act = async (key: string) => {
    if (phase !== 'play' || busy || !base) return
    const next = rules.tap(stageNo, state, key, hour)
    if (!next) return sounds.no()
    setState(next)
    setLed(point === key)
    setHint(false)
    setBusy(true)
    screen.sound(key, next)
    const mine = ++seq.current
    try {
      const r = await runsOf(base, stageNo, next)
      if (mine !== seq.current) return
      setRuns(r)
      setBusy(false)
      settle(next, rules.status(stageNo, next, r, hour))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  // The hand helps after a wait, counted again from each tap.
  useEffect(() => {
    if (phase !== 'play' || busy) return
    const t = window.setTimeout(() => setHint(true), (led ? Math.min(3, stage.hint) : stage.hint) * 1000)
    return () => window.clearTimeout(t)
  }, [phase, busy, state, stage, led])
  // The clock, where a stage has one. It waits while a tap is worked out.
  const tick = useRef<(dt: number) => void>(() => {})
  tick.current = (dt) => {
    if (!stage.clock || !runs) return
    const h = Math.min(stage.clock.hours, hour + dt / stage.clock.sec)
    setHour(h)
    settle(state, rules.status(stageNo, state, runs, h))
  }
  const ticking = phase === 'play' && !busy && Boolean(stage.clock)
  useEffect(() => {
    if (!ticking) return
    let last = performance.now()
    const t = window.setInterval(() => {
      const now = performance.now()
      // A tab left in the background picks up where it was.
      tick.current(Math.min(0.3, (now - last) / 1000))
      last = now
    }, 100)
    return () => window.clearInterval(t)
  }, [ticking])

  // ---- What the map shows ----
  const run = runs ? runs[rules.shown?.(stageNo, runs) ?? 0] : null
  const period = !run ? 0 : rules.shows === 'age' ? run.last : Math.min(run.last, Math.floor(hour * PER_HOUR + 1e-6))
  const shown = useMemo(() => {
    if (!run) return null
    const at = (id: string) => (rules.shows === 'nothing' ? 60 : run.node(id, rules.shows === 'age' ? 'quality' : 'pressure', period))
    return {
      at,
      nodes: Float32Array.from(nodeIds, at),
      pipes: rules.shows === 'age' ? Float32Array.from(linkIds, (id) => Math.max(at(model.links.get(id)!.from) || 0, at(model.links.get(id)!.to) || 0)) : pipePressures(linkIds, at),
      flows: Float32Array.from(linkIds, (id) => run.flow(screen.flowOf?.(stageNo, id) ?? id, period)),
    }
  }, [run, period, rules, screen, stageNo])
  const houses = useMemo(() => {
    if (!screen.mains) return [...new Set(houseNodes(model, weights, PHONE ? 26 : 55).filter((id) => !screen.clear?.includes(id)).concat(screen.show?.(stageNo) ?? []))]
    // As many as fit with room between them, off the pipes and buttons.
    if (!view) return []
    const buttons = screen.keep?.(stageNo, view) ?? []
    const off = [...MAIN_PIPES.flatMap((id) => along(lineOf(model, id).map(view.at))).map((p) => ({ ...p, r: 25 })), ...buttons.map((p) => ({ ...p, r: 40 })), ...(screen.ownTower ? [] : [{ ...tankAt(view), r: 60 }])]
    const kept: Point[] = []
    // The homes a stage is about only need to be clear of each other and of the buttons.
    const must = new Set(screen.show?.(stageNo))
    return [...new Set([...must, ...MANY_HOMES])].filter((id) => {
      if (screen.clear?.includes(id)) return false
      const p = view.at(model.coords.get(id)!)
      const mid = { x: p.x, y: p.y - 16 }
      if (p.x < 24 || p.x > view.w - 24 || p.y < 190 || p.y > view.h - 20) return false
      if (must.has(id) ? kept.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < 34) || buttons.some((o) => Math.hypot(o.x - mid.x, o.y - mid.y) < 40) : off.some((o) => Math.hypot(o.x - mid.x, o.y - mid.y) < o.r) || kept.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < (PHONE ? 56 : 84))) return false
      kept.push(p)
      return true
    })
  }, [screen, stageNo, view])
  const level = (id: string): 0 | 1 | 2 => {
    const x = shown?.at(id) ?? 60
    if (rules.shows === 'age') return x > 48 ? 1 : 0
    return x < GOOD_PSI ? 2 : x < WEAK_PSI ? 1 : 0
  }
  // Kylie's advice, worked out again after each tap's run and as the clock goes. It's also said aloud.
  const now = phase === 'play' && !busy && runs ? rules.tell(stageNo, state, runs, hour) : null
  const [advice, setAdvice] = useState<Line | null>(null)
  if (now && now !== advice) setAdvice(now)
  if (phase !== 'play' && advice) setAdvice(null)
  useEffect(() => {
    if (advice) say(advice)
  }, [advice])
  const status = runs && rules.status(stageNo, state, runs, hour)
  const point = hint && phase === 'play' && runs ? rules.hint(stageNo, state, runs, hour) : null
  const playing = phase === 'play' || phase === 'ending' || phase === 'lost' || phase === 'solved'
  const spot = view && runs ? view : null
  const zapped = spot ? (screen.targets?.(stageNo, state, spot) ?? rules.zaps(stageNo).map((id) => spot.at(model.coords.get(id)!))) : []
  /** Where the alien floats: above what it zaps, out of sight, or off in a huff. */
  const ship = (() => {
    if (!spot) return null
    if (ufo === 'away') return { x: spot.w + 160, y: -140 }
    if (ufo === 'angry') return { x: spot.w * 0.25, y: 150 }
    const t = zapped.at(-1) ?? { x: spot.w / 2, y: spot.h * 0.55 }
    return { x: Math.max(70, Math.min(spot.w - 70, t.x)), y: Math.max(120, Math.min(t.y, spot.h * 0.45) - 90) }
  })()
  const place = LEVELS.findIndex((l) => l.id === rules.id)
  const next = LEVELS[place + 1]
  const caption = phase === 'scene' ? (ufo === 'away' ? (stageNo ? STAGE_NAMES[stageNo] : screen.opening) : ufo === 'over' ? 'Uh-oh…' : screen.zapped) : null
  const total = stars.reduce((a, b) => a + b, 0)
  const drawn = spot && runs && run ? { spot, stage: stageNo, state, runs, run, period, hour, playing, open: phase === 'play', act: (k: string) => void act(k), point } : null

  return (
    <div className={cn('relative h-full min-h-0 select-none overflow-clip bg-slate-950 text-white', /* the map's credits, clear of the buttons */ screen.panel?.(stageNo) && 'max-sm:[&_.maplibregl-ctrl-bottom-right]:!bottom-28')} data-testid="level" data-level={rules.id} data-phase={phase} data-stage={stageNo + 1} data-busy={busy || undefined} data-hour={hour.toFixed(1)}>
      {shown && <TownMap nodeIds={nodeIds} linkIds={linkIds} colours={rules.shows === 'age' ? AGE : PRESSURE} pressure={shown.nodes} pipePressure={shown.pipes} flows={shown.flows} tanks={screen.tanks} ground={screen.ground} quiet={Boolean(screen.mains)} onMap={setMap} />}

      {spot && (
        <div className="pointer-events-none absolute inset-0">
          {screen.mains && run && <Mains spot={spot} run={run} period={period} skip={screen.mains(stageNo, state)} shows={rules.shows} />}
          {drawn && screen.Under && <screen.Under {...drawn} />}
          {houses.map((id) => {
            const p = spot.at(model.coords.get(id)!)
            return (
              <div key={id} className="absolute left-0 top-0 origin-bottom" style={{ transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -100%) scale(${screen.mains ? (PHONE ? 0.8 : 1) : PHONE ? 0.5 : 0.66})` }} aria-hidden>
                <House level={level(id)} />
              </div>
            )
          })}
          {screen.mains && !screen.ownTower && <div className="absolute left-0 top-0 origin-bottom" style={{ transform: `translate(${tankAt(spot).x}px, ${tankAt(spot).y}px) translate(-50%, -92%) scale(1.15)` }} role="img" aria-label="The water tower"><Tower f={screen.water && run ? screen.water(run, hour) : 0.85} id="town" /></div>}
          {drawn && <screen.Draw {...drawn} />}
          {ship && (
            <>
              {ufo === 'zap' && zapped.map((p, i) => (
                <svg key={i} className="am-zap absolute inset-0 h-full w-full" aria-hidden><polygon points={`${ship.x - 14},${ship.y} ${ship.x + 14},${ship.y} ${p.x + 34},${p.y} ${p.x - 34},${p.y}`} fill="#bef264" opacity=".7" /></svg>
              ))}
              <div className="absolute left-0 top-0" style={{ transform: `translate(${ship.x - 100}px, ${ship.y - 70}px) scale(${PHONE ? 0.6 : 0.85})`, transition: calm() ? undefined : 'transform 1.3s cubic-bezier(0.3, 1.2, 0.6, 1)' }} aria-hidden>
                <Ufo mood={ufo === 'angry' ? 'angry' : 'drinking'} />
              </div>
            </>
          )}
        </div>
      )}

      {/* The numbers: homes, and what's left to spend */}
      {status && drawn && phase !== 'done' && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start gap-2 p-3">
          {status.meters.map((m) => (
            <Homes key={m.what} icon={m.icon} name={m.label} what={m.what} percent={Math.floor(100 * m.share + 1e-6)} />
          ))}
          {playing && screen.left?.(stageNo, state, hour).map((x) => (
            <Pill key={x.what} label={`${x.n} ${x.what} left`} bad={x.n < 1}>
              {x.icon} <Small>{x.name}</Small> {x.n}
            </Pill>
          ))}
          {phase === 'play' && advice && <Coach key={advice} onShow={() => setHint(true)}>{LINES[advice]}</Coach>}
        </div>
      )}
      <Corner up={Boolean(error) || ['call', 'brief', 'lost', 'done'].includes(phase)} />
      {caption && runs && <Banner key={caption}>{caption}</Banner>}
      {phase === 'scene' && runs && (
        <button type="button" onClick={() => void handOver(stageNo, first === 0 && stageNo === 0)} className="absolute left-3 top-[116px] z-20 rounded-full bg-white/15 px-5 py-2.5 font-semibold backdrop-blur hover:bg-white/25 sm:bottom-10 sm:left-auto sm:right-4 sm:top-auto">
          Skip ⏭
        </button>
      )}
      {phase === 'solved' && (
        <>
          <HeroPass />
          <Banner up={screen.panel?.(stageNo)}>
            You did it! <Stars n={got} />
          </Banner>
        </>
      )}

      {(phase === 'call' || phase === 'brief') && (
        <Sheet>
          {phase === 'call' ? (
            <>
              <div className="am-ring h-36 w-36 sm:h-44 sm:w-44"><Operator /></div>
              <h1 className="m-0 text-3xl font-black sm:text-4xl">The water crew is calling!</h1>
              <button type="button" autoFocus onClick={() => (wakeSound(), loadVoice(), setPhase('brief'), say(rules.id as Line))} aria-label="Answer the phone" className="am-pulse flex h-24 w-24 items-center justify-center rounded-full bg-green-500 text-white hover:bg-green-400">
                <Phone className="am-shake h-11 w-11" fill="currentColor" />
              </button>
            </>
          ) : (
            <>
              <div className="flex items-end gap-2">
                <div className="h-24 w-24 sm:h-32 sm:w-32"><Operator /></div>
                <div className="h-36 w-32 sm:h-44 sm:w-40"><Kylie /></div>
              </div>
              <h1 className="m-0 text-3xl font-black sm:text-4xl">“{screen.ask}”</h1>
              <screen.Lesson />
              <button type="button" autoFocus onClick={() => setPhase('play')} className={BIG}>
                LET’S GO!
              </button>
            </>
          )}
        </Sheet>
      )}

      {phase === 'lost' && (
        <Sheet>
          <div className="flex h-20 items-end" aria-hidden>{LOST[why].sad}</div>
          <h1 className="m-0 text-3xl font-black sm:text-4xl">{LOST[why].words}</h1>
          <button type="button" autoFocus onClick={() => (setTries((t) => t + 1), void handOver(stageNo, false))} className={BIG}>
            <RotateCcw className="h-8 w-8" /> Try again
          </button>
        </Sheet>
      )}

      {phase === 'done' && (
        <>
          <Confetti />
          <Sheet>
            <div className="h-36 w-32"><Kylie /></div>
            <h1 className="m-0 text-3xl font-black sm:text-4xl">{screen.lesson}</h1>
            {screen.Learned ? <screen.Learned /> : <screen.Lesson />}
            <div className="text-3xl font-black">⭐ {total} / {rules.stages.length * 3}</div>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" autoFocus onClick={() => navigate(next ? stageAt(next.id, 0) : MAP_AT)} className={BIG}>
                {next ? `${next.name} ➜` : 'Level map ➜'}
              </button>
              {next && (
                <button type="button" onClick={() => navigate(MAP_AT)} className="rounded-full bg-white/15 px-6 py-3 text-lg font-bold hover:bg-white/25">
                  Level map
                </button>
              )}
              <button type="button" onClick={() => void visit(0, false)} className="rounded-full bg-white/15 px-6 py-3 text-lg font-bold hover:bg-white/25">
                Play again
              </button>
            </div>
            <p className="m-0 max-w-md text-xs text-slate-400">{SMALL_PRINT}</p>
          </Sheet>
        </>
      )}

      {!runs && !error && (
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

/** Kylie flying past, after a win. */
export function HeroPass() {
  return (
    <div className="am-hero pointer-events-none absolute left-0 top-1/3 z-20 h-44 w-40 sm:h-56 sm:w-52">
      <Kylie flying />
    </div>
  )
}

/** The corners round some junctions, or the whole town. */
function boxOf(ids?: string[]): [XY, XY] {
  if (!ids) return townBox()
  const at = ids.map((id) => model.coords.get(id)!)
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])]
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]
}

