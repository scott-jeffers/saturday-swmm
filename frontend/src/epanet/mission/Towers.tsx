/**
 * Level 2, "Water towers": the alien shrinks the town's tower and the player builds it back.
 * Easy: make it tall. Medium: put it on the right hill with only a few pieces. Hard: a town
 * tower and a hill tower, with the valve between them shut so neither spoils the other.
 *
 * Opens from #/epanet?mission=towers (&stage=1 to 3), or from the level map. Each tap is a new
 * EPANET run of the Downingtown example; the colours, faces and bars are read from it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { ChevronDown, ChevronUp, Phone, RotateCcw } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn } from '../../lib/cn'
import type { Coloring } from '../colors'
import type { XY } from '../inp'
import { GOOD_PSI, houseNodes, WEAK_PSI, withoutQuality } from './alien'
import { BigTower, Geyser, Hill, House, LegPiece, Operator, Ufo, Wheel } from './art'
import { Banner, BIG, calm, Confetti, Corner, downingtown, Homes, model, PHONE, Pill, pipePressures, Sheet, SMALL_PRINT, solve, Stars, townBox, TownMap, weights } from './kit'
import { MAP_AT, STAGE_NAMES } from './levels'
import type { Line } from './lines'
import { keepStars, readStars, TOWER_STARS, withStars } from './progress'
import { loadVoice, say, sounds, stopSounds, wakeSound } from './sound'
import { BURST_PSI, groupsOf, hintFor, HILL_PIPE, HILL_VALVE_AT, judge, LEG_FT, play, siteAt, SITES, spent, STAGES, startOf, towerless, towerStars, withBuild, type Build, type Move, type Play, type SiteId, type Verdict } from './towers'

/** `scene`: the alien at work before a stage. */
type Phase = 'scene' | 'call' | 'brief' | 'play' | 'solved' | 'lost' | 'done'
/** The alien's visit: when it flies in, zaps, and leaves the stage to the player (seconds). */
const VISIT = { ufo: 1.4, zap: 3.2, done: 6.4 }

const COLOURS: Coloring = {
  range: [0, 150],
  abs: false,
  unit: 'psi',
  label: 'Pressure',
  scale: { mode: 'classes', edges: [-1e6, GOOD_PSI, WEAK_PSI, BURST_PSI, 1e6], colors: ['#ef4444', '#fbbf24', '#38bdf8', '#e879f9'] },
}
const nodeIds = [...model.nodes.keys()]
const linkIds = [...model.links.keys()]
const GROUPS = STAGES.map((s) => groupsOf(downingtown, s))
const houses = houseNodes(model, weights, PHONE ? 26 : 55).filter((id) => Object.values(SITES).every((s) => s.node !== id))
const valveAt = model.coords.get(HILL_VALVE_AT)!

type Look = { node: Map<string, number>; pressure: Float32Array; pipes: Float32Array; flows: Float32Array; verdict: Verdict }

export default function Towers({ first }: { first: number }) {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>('scene')
  const [stageNo, setStageNo] = useState(first)
  const [base, setBase] = useState<string | null>(null)
  const [game, setGame] = useState<Play>(() => ({ ...startOf(STAGES[first]), build: STAGES[first].before }))
  const [look, setLook] = useState<Look | null>(null)
  const [ufo, setUfo] = useState<'away' | 'over' | 'zap' | 'angry'>('away')
  const [hint, setHint] = useState(false)
  const [why, setWhy] = useState<'burst' | 'spent'>('burst')
  const [stars, setStars] = useState(() => readStars(STAGES.length, TOWER_STARS))
  const [got, setGot] = useState(3)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [map, setMap] = useState<MapLibreMap | null>(null)
  const stage = STAGES[stageNo]

  // ---- The model ----
  const looks = useRef(new Map<string, Promise<Look>>())
  const lookAt = useCallback((from: string, n: number, b: Build): Promise<Look> => {
    const key = `${n} ${JSON.stringify(b)}`
    let r = looks.current.get(key)
    if (!r) {
      r = solve(withBuild(from, STAGES[n], b)).then((out) => {
        const p = out.values('node', 'pressure', 0)
        const q = out.values('link', 'flow', 0)
        const node = new Map(out.nodeIds.map((id, i) => [id, p[i]]))
        const link = new Map(out.linkIds.map((id, i) => [id, q[i]]))
        return {
          node,
          pressure: Float32Array.from(nodeIds, (id) => node.get(id) ?? NaN),
          pipes: pipePressures(linkIds, (id) => node.get(id)),
          // The game's hill pipe is drawn as the two pipes either side of the booster it stands in for.
          flows: Float32Array.from(linkIds, (id) => link.get(STAGES[n].hill && (id === 'P741' || id === 'P741B') ? HILL_PIPE : id) ?? 0),
          verdict: judge(out.nodeIds, p, GROUPS[n]),
        }
      })
      looks.current.set(key, r)
      r.catch(() => looks.current.delete(key))
    }
    return r
  }, [])
  useEffect(() => {
    let on = true
    void (async () => {
      try {
        const b = towerless(downingtown, model, await solve(withoutQuality(downingtown)))
        if (on) setBase(b)
      } catch (e) {
        if (on) setError((e as Error).message)
      }
    })()
    return () => {
      on = false
      stopSounds()
    }
  }, [])

  // ---- Where things are on the screen: the whole town, with sky above for the towers ----
  const [view, setView] = useState<{ at: (xy: XY) => { x: number; y: number }; w: number; h: number; /** Screen px for each ft of hill or tower. */ ft: number } | null>(null)
  useEffect(() => {
    if (!map) return
    if (PHONE) map.getContainer().querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show')
    const fit = () => {
      const { clientHeight: h, clientWidth: w } = map.getContainer()
      map.fitBounds(townBox(), { padding: { top: Math.min(230, h * 0.32), bottom: Math.min(110, h * 0.15), left: 26, right: w < 640 ? 34 : 80 }, pitch: 20, bearing: 0, duration: 0 })
    }
    const read = () => {
      const { clientHeight: h, clientWidth: w } = map.getContainer()
      setView({ at: (xy) => map.project(xy), w, h, ft: Math.max(0.3, Math.min(0.5, h / 1700)) })
    }
    fit()
    read()
    map.on('move', read)
    map.on('resize', fit)
    return () => {
      map.off('move', read)
      map.off('resize', fit)
    }
  }, [map])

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
      const p = startOf(STAGES[n])
      setGame(p)
      setUfo('away')
      try {
        const l = await lookAt(base, n, p.build)
        if (mine !== seq.current) return
        setLook(l)
        setBusy(false)
        setPhase(call ? 'call' : 'play')
        if (!call) say(`tower${n + 1}` as Line)
      } catch (e) {
        setError((e as Error).message)
      }
    },
    [base, clear, lookAt],
  )
  /** The town as it was, then the alien's visit. The crew calls only the first time. */
  const visit = useCallback(
    async (n: number, call: boolean) => {
      if (!base) return
      clear()
      const mine = ++seq.current
      const s = STAGES[n]
      setStageNo(n)
      setPhase('scene')
      setBusy(true)
      setHint(false)
      setUfo('away')
      setGame({ ...startOf(s), build: s.before })
      try {
        const [was, now] = await Promise.all([lookAt(base, n, s.before), lookAt(base, n, s.start)])
        if (mine !== seq.current) return
        setLook(was)
        later(VISIT.ufo, () => (setUfo('over'), sounds.arrive()))
        later(VISIT.zap, () => {
          setUfo('zap')
          sounds.zap()
          setGame(startOf(s))
          setLook(now)
        })
        later(VISIT.done, () => void handOver(n, call))
      } catch (e) {
        setError((e as Error).message)
      }
    },
    [base, clear, later, lookAt, handOver],
  )
  const begun = useRef(false)
  useEffect(() => {
    if (!base || begun.current) return
    begun.current = true
    void visit(first, first === 0)
  }, [base, visit, first])

  const move = async (m: Move) => {
    if (phase !== 'play' || busy || !base) return
    const next = play(stage, game, m)
    if (!next) return sounds.stuck()
    setGame(next)
    setHint(false)
    setBusy(true)
    if (m.do === 'valve') sounds.valve()
    else if (m.do === 'hill') sounds.move()
    else sounds.leg(next.build.towers[m.tower].legs)
    const mine = ++seq.current
    try {
      const l = await lookAt(base, stageNo, next.build)
      if (mine !== seq.current) return
      setLook(l)
      setBusy(false)
      if (l.verdict.burst.length) {
        setWhy('burst')
        setPhase('lost')
        sounds.burst()
        say('burst')
      } else if (l.verdict.won) {
        const n = towerStars(stage, next)
        setGot(n)
        setStars((x) => {
          const best = withStars(x, stageNo, n)
          keepStars(best, TOWER_STARS)
          return best
        })
        setPhase('solved')
        setUfo('angry')
        sounds.trapped()
        say('got2')
        later(3.4, () => {
          if (stageNo + 1 < STAGES.length) void visit(stageNo + 1, false)
          else {
            setPhase('done')
            sounds.won()
            say('towersWon')
          }
        })
      } else if (spent(stage, next)) {
        setWhy('spent')
        setPhase('lost')
        sounds.lost()
        say('spent')
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }
  // The hand helps after a wait, counted again from each tap.
  useEffect(() => {
    if (phase !== 'play' || busy) return
    const t = window.setTimeout(() => setHint(true), stage.hint * 1000)
    return () => window.clearTimeout(t)
  }, [phase, busy, game, stage])

  const { towers, shut } = game.build
  const point = hint && phase === 'play' ? hintFor(stage, game) : null
  const points = (m: Move) => point != null && JSON.stringify(point) === JSON.stringify(m)
  const psi = (id: string) => look?.node.get(id) ?? 100
  const level = (id: string): 0 | 1 | 2 => (psi(id) < GOOD_PSI ? 2 : psi(id) < WEAK_PSI ? 1 : 0)
  // A few of the burst pipes, not one on every corner.
  const geysers = useMemo(() => {
    const b = look?.verdict.burst ?? []
    return b.filter((_, i) => i % Math.ceil(b.length / 7) === 0)
  }, [look])
  const spot = view && look ? view : null
  const ground = (id: SiteId) => (SITES[id].ground - 235) * (view?.ft ?? 0)
  const top = (i: number) => {
    const t = towers[Math.min(i, towers.length - 1)]
    const p = view!.at(siteAt(model, t.site))
    return { x: p.x, y: p.y - ground(t.site) - t.legs * LEG_FT * view!.ft - 46 }
  }
  const playing = phase === 'play' || phase === 'lost' || phase === 'solved'
  /** Where the alien floats: above the last tower, out of sight, or off in a huff. */
  const ship = (() => {
    if (!spot) return null
    const t = top(1)
    if (ufo === 'away') return { x: spot.w + 160, y: -140 }
    if (ufo === 'angry') return { x: spot.w * 0.25, y: 150 }
    return { x: t.x, y: Math.max(120, Math.min(t.y, spot.h * 0.45) - 90) }
  })()
  const caption = phase === 'scene' ? (ufo === 'away' ? (stageNo ? STAGE_NAMES[stageNo] : 'Downingtown') : ufo === 'over' ? 'Uh-oh…' : 'ZAP!') : null
  const total = stars.reduce((a, b) => a + b, 0)

  return (
    <div className="relative h-full min-h-0 select-none overflow-clip bg-slate-950 text-white" data-testid="towers" data-phase={phase} data-stage={stageNo + 1} data-busy={busy || undefined}>
      {look && <TownMap nodeIds={nodeIds} linkIds={linkIds} colours={COLOURS} pressure={look.pressure} pipePressure={look.pipes} flows={look.flows} tanks={false} onMap={setMap} />}

      {spot && (
        <div className="pointer-events-none absolute inset-0">
          {houses.map((id) => {
            const p = spot.at(model.coords.get(id)!)
            return (
              <div key={id} className="absolute left-0 top-0 origin-bottom" style={{ transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -100%) scale(${PHONE ? 0.5 : 0.66})` }} aria-hidden>
                <House level={level(id)} />
              </div>
            )
          })}

          {/* The hills, back to front, and the towers on them */}
          {(stage.hills ?? towers.map((t) => t.site)).map((id) => {
            const p = spot.at(siteAt(model, id))
            const i = towers.findIndex((t) => t.site === id)
            const h = ground(id)
            const go: Move = { do: 'hill', site: id }
            return (
              <div key={id} className="absolute left-0 top-0" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
                <Hill height={h} />
                {i >= 0 ? (
                  <div className="absolute left-0" style={{ bottom: h - 3 }}>
                    <div className="absolute bottom-0 left-0 -translate-x-1/2" role="img" aria-label={`Tower at ${SITES[id].name}, ${towers[i].legs * LEG_FT} feet tall`} data-tower={i} data-legs={towers[i].legs}>
                      <BigTower legs={towers[i].legs} piece={LEG_FT * spot.ft} id={String(i)} />
                    </div>
                  </div>
                ) : (
                  playing && (
                    <button type="button" onClick={() => void move(go)} aria-label={`Move the tower to ${SITES[id].name}`} data-hill={id} data-key={points(go) || undefined} className={cn('pointer-events-auto absolute left-0 h-12 w-12 -translate-x-1/2 touch-manipulation rounded-full border-4 border-dashed border-yellow-300 bg-slate-950/60 outline-none hover:bg-slate-800 focus-visible:ring-4 focus-visible:ring-yellow-300', points(go) && 'am-pulse')} style={{ bottom: h + 4 }}>
                      <span className="flex justify-center"><LegPiece /></span>
                      {points(go) && <Hand />}
                    </button>
                  )
                )}
              </div>
            )
          })}

          {/* A leg more, a leg less */}
          {playing &&
            towers.map((t, i) => {
              const p = spot.at(siteAt(model, t.site))
              const left = p.x > spot.w * 0.62
              const up: Move = { do: 'up', tower: i }
              const down: Move = { do: 'down', tower: i }
              return (
                <div key={i} className="absolute left-0 top-0 flex flex-col gap-1.5" style={{ transform: `translate(${p.x + (left ? -30 : 30)}px, ${p.y + 12}px) translate(${left ? '-100%' : '0'}, -100%)` }}>
                  <button type="button" onClick={() => void move(up)} disabled={!play(stage, game, up)} aria-label={`Taller tower at ${SITES[t.site].name}`} data-up={i} className={cn(STEP, 'bg-yellow-300 text-slate-900 hover:bg-yellow-200', points(up) && 'am-pulse')}>
                    <ChevronUp className="h-9 w-9" strokeWidth={4} />
                    {points(up) && <Hand />}
                  </button>
                  {!stage.hills && (
                    <button type="button" onClick={() => void move(down)} disabled={!play(stage, game, down)} aria-label={`Shorter tower at ${SITES[t.site].name}`} data-down={i} className={cn(STEP, 'bg-slate-700 text-white hover:bg-slate-600', points(down) && 'am-pulse')}>
                      <ChevronDown className="h-9 w-9" strokeWidth={4} />
                      {points(down) && <Hand />}
                    </button>
                  )}
                </div>
              )
            })}

          {/* The valve between the town and the hill */}
          {stage.hill && (
            <button type="button" onClick={() => void move({ do: 'valve' })} aria-label={`Valve between the town and the hill, ${shut ? 'shut' : 'open'}`} aria-pressed={shut} data-valve className="pointer-events-auto absolute left-0 top-0 h-12 w-12 touch-manipulation rounded-full outline-none focus-visible:ring-4 focus-visible:ring-yellow-300 sm:h-14 sm:w-14" style={{ transform: `translate(${spot.at(valveAt).x}px, ${spot.at(valveAt).y}px) translate(-50%, -50%)` }}>
              <span className={cn('block h-full w-full rounded-full', points({ do: 'valve' }) && 'am-pulse')}>
                <Wheel shut={shut} />
              </span>
              {points({ do: 'valve' }) && <Hand />}
            </button>
          )}

          {geysers.map((id) => {
            const p = spot.at(model.coords.get(id)!)
            return (
              <div key={id} className="absolute left-0 top-0" style={{ transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)` }} aria-hidden>
                <Geyser />
              </div>
            )
          })}

          {ship && (
            <>
              {ufo === 'zap' && towers.map((t, i) => {
                const p = top(i)
                return <svg key={t.site} className="am-zap absolute inset-0 h-full w-full" aria-hidden><polygon points={`${ship.x - 14},${ship.y} ${ship.x + 14},${ship.y} ${p.x + 34},${p.y + 40} ${p.x - 34},${p.y + 40}`} fill="#bef264" opacity=".7" /></svg>
              })}
              <div className="absolute left-0 top-0" style={{ transform: `translate(${ship.x - 100}px, ${ship.y - 70}px) scale(${PHONE ? 0.6 : 0.85})`, transition: calm() ? undefined : 'transform 1.3s cubic-bezier(0.3, 1.2, 0.6, 1)' }} aria-hidden>
                <Ufo mood={ufo === 'angry' ? 'angry' : 'drinking'} />
              </div>
            </>
          )}
        </div>
      )}

      {/* The numbers: homes, and the pieces left */}
      {look && phase !== 'done' && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start gap-2 p-3">
          {look.verdict.homes.map((x, i) => (
            <Homes key={i} icon={i ? '⛰️' : '🏠'} what={i ? 'hill homes' : 'homes'} percent={Math.floor(100 * x + 1e-6)} />
          ))}
          {stage.pieces != null && playing && (
            <Pill label={`${game.left} pieces left`} bad={game.left < 1}>
              <LegPiece /> × {game.left}
            </Pill>
          )}
        </div>
      )}
      <Corner onLeave={() => navigate(MAP_AT)} leave="Back to the level map" />

      {phase === 'play' && game.taps === 0 && <Banner key={stageNo}>{stage.title}</Banner>}
      {caption && look && <Banner key={caption}>{caption}</Banner>}
      {phase === 'scene' && look && (
        <button type="button" onClick={() => void handOver(stageNo, first === 0 && stageNo === 0)} className="absolute left-3 top-[72px] z-20 rounded-full bg-white/15 px-5 py-2.5 font-semibold backdrop-blur hover:bg-white/25 sm:bottom-10 sm:left-auto sm:right-4 sm:top-auto">
          Skip ⏭
        </button>
      )}
      {phase === 'solved' && (
        <Banner>
          Water’s back! <Stars n={got} />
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
              <button type="button" autoFocus onClick={() => (wakeSound(), loadVoice(), setPhase('brief'), say('towers'))} aria-label="Answer the phone" className="am-pulse flex h-24 w-24 items-center justify-center rounded-full bg-green-500 text-white hover:bg-green-400">
                <Phone className="am-shake h-11 w-11" fill="currentColor" />
              </button>
            </>
          ) : (
            <>
              <h1 className="m-0 text-3xl font-black sm:text-4xl">“Build our tower back!”</h1>
              <TallIsStrong />
              <button type="button" autoFocus onClick={() => (setPhase('play'), say('tower1'))} className={BIG}>
                GO!
              </button>
            </>
          )}
        </Sheet>
      )}

      {phase === 'lost' && (
        <Sheet>
          <div className="flex h-20 items-end" aria-hidden>{why === 'burst' ? <Geyser /> : <House level={2} />}</div>
          <h1 className="m-0 text-3xl font-black sm:text-4xl">{why === 'burst' ? 'Too much push!' : 'No more pieces!'}</h1>
          <button type="button" autoFocus onClick={() => void handOver(stageNo, false)} className={BIG}>
            <RotateCcw className="h-8 w-8" /> Try again
          </button>
        </Sheet>
      )}

      {phase === 'done' && (
        <>
          <Confetti />
          <Sheet>
            <h1 className="m-0 text-3xl font-black sm:text-4xl">Taller tower, stronger water!</h1>
            <TallIsStrong />
            <div className="text-3xl font-black">⭐ {total} / {STAGES.length * 3}</div>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" autoFocus onClick={() => navigate(MAP_AT)} className={BIG}>
                Level map ➜
              </button>
              <button type="button" onClick={() => void visit(0, false)} className="rounded-full bg-white/15 px-6 py-3 text-lg font-bold hover:bg-white/25">
                Play again
              </button>
            </div>
            <p className="m-0 max-w-md text-xs text-slate-400">{SMALL_PRINT}</p>
          </Sheet>
        </>
      )}

      {!look && !error && (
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

const STEP = 'pointer-events-auto relative flex h-12 w-12 touch-manipulation items-center justify-center rounded-2xl border-2 border-slate-950 shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white disabled:opacity-35'
const Hand = () => <span className="am-hand pointer-events-none absolute -bottom-7 left-1/2 z-10 -ml-3 text-3xl" aria-hidden>👆</span>

/** The idea in one picture: a short tower and a sad house, a tall tower and a happy one. */
function TallIsStrong() {
  return (
    <div className="flex items-end gap-4" role="img" aria-label="A short tower gives weak water. A tall tower gives strong water.">
      <BigTower legs={1} piece={9} id="s" />
      <House level={2} />
      <span className="self-center text-4xl">➜</span>
      <BigTower legs={7} piece={9} id="t" />
      <House level={0} />
    </div>
  )
}
