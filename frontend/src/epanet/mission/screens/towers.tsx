/** Level 2: the tower, the hills it can stand on, and the pump for the homes too high for it. */
import { ChevronDown, ChevronUp, Fan } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../../../lib/cn'
import { BigTower, Geyser, House, LegPiece } from '../art'
import { houseNodes } from '../alien'
import { downingtown, model, weights } from '../kit'
import { endsOf, fillOf, FILLS, flowing, Tube } from '../mains'
import { Hand, Panel, Pin, type Drawn, type Screen, type View } from '../screen'
import { SideView } from '../SideView'
import { sounds } from '../sound'
import { HILL_LINK, hillNodes, keyOf, LEG_FT, MOST_POWER, play, siteAt, SITES, SPOT_IDS, SPOTS, STAGES, towers as rules, verdictOf, type Move, type Play, type SiteId } from '../towers'

/** Screen px for each ft of tower on the map. */
const scale = (spot: View) => Math.max(0.3, Math.min(0.5, spot.h / 1700))
const HERE = 'pointer-events-auto absolute left-0 h-14 w-14 -translate-x-1/2 touch-manipulation rounded-full border-4 border-dashed border-yellow-300 bg-slate-950/70 text-[11px] font-black leading-none outline-none hover:bg-slate-800 focus-visible:ring-4 focus-visible:ring-yellow-300'
const STEP = 'pointer-events-auto relative flex h-14 w-14 touch-manipulation items-center justify-center rounded-2xl border-2 border-slate-950 shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white disabled:opacity-35'

/** Where a pump's place is drawn. The tower's is beside its foot, clear of its legs. */
const spotAt = (spot: View, id: (typeof SPOT_IDS)[number]) => {
  const p = spot.at(model.coords.get(SPOTS[id].node)!)
  return id === 'tower' ? { x: p.x + 48, y: p.y } : p
}
const sitesOf = (n: number, s: Play): SiteId[] => STAGES[n].hills ?? [s.build.site]

function Draw({ spot, stage: n, state, run, playing, open, act, point }: Drawn<Play>) {
  const stage = STAGES[n]
  const { site, legs, pump } = state.build
  const { burst } = verdictOf(n, run)
  /** A round place on the map to put something. */
  const here = (m: Move, label: string, icon: ReactNode, where: string, words = 'HERE?') => {
    const key = keyOf(m)
    return (
      <button type="button" onClick={() => act(key)} disabled={!open} aria-label={label} data-key={key} className={cn(HERE, where, point === key && 'am-pulse')}>
        <span className="flex flex-col items-center">{icon}{words}</span>
        {point === key && <Hand />}
      </button>
    )
  }
  /** A button in the panel. */
  const step = (m: Move, label: string) => {
    const key = keyOf(m)
    const up = m.do === 'up' || m.do === 'more'
    const Icon = up ? ChevronUp : ChevronDown
    return (
      <button type="button" onClick={() => act(key)} disabled={!open || !play(stage, state, m)} aria-label={label} data-key={key} className={cn(STEP, up ? 'bg-yellow-300 text-slate-900 hover:bg-yellow-200' : 'bg-slate-600 text-white hover:bg-slate-500', point === key && 'am-pulse')}>
        <Icon className="h-9 w-9" strokeWidth={4} />
        {point === key && <span className="am-hand pointer-events-none absolute -top-9 left-1/2 z-10 -ml-3 text-3xl" aria-hidden>👇</span>}
      </button>
    )
  }
  return (
    <>
      {sitesOf(n, state).map((id) => {
        const p = spot.at(siteAt(model, id))
        return (
          <div key={id} className="absolute left-0 top-0" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
            {id === site ? (
              <div className="absolute bottom-[-3px] left-0 -translate-x-1/2" role="img" aria-label={`Tower at ${SITES[id].name}, ${legs * LEG_FT} feet tall`} data-legs={legs}>
                <BigTower legs={legs} piece={LEG_FT * scale(spot)} id="0" />
              </div>
            ) : (
              playing && here({ do: 'hill', site: id }, `Move the tower to ${SITES[id].name}`, <LegPiece />, 'bottom-1', `${SITES[id].ground} ft`)
            )}
          </div>
        )
      })}

      {stage.pump && SPOT_IDS.map((id) => {
        const p = spotAt(spot, id)
        return (
          <div key={id} className="absolute left-0 top-0" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
            {pump?.at === id ? (
              <span className="absolute left-0 top-0 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-xl border-2 border-white bg-slate-800" role="img" aria-label={`Pump at ${SPOTS[id].name}`} data-pump={id}><Fan className="am-spin h-9 w-9 text-green-400" /></span>
            ) : (
              playing && here({ do: 'pump', at: id }, `Put the pump at ${SPOTS[id].name}`, <Fan className="h-5 w-5 text-green-400" />, 'top-0 -translate-y-1/2')
            )}
          </div>
        )
      })}

      {/* A few of the burst pipes, not one on every corner */}
      {burst.filter((_, i) => i % Math.ceil(burst.length / 7) === 0).map((id) => <Pin key={id} at={spot.at(model.coords.get(id)!)}><Geyser /></Pin>)}

      <SideView build={state.build} run={run} hill={Boolean(stage.pump)} />

      {/* Everything to tap that isn't a place on the map */}
      {playing && (
        <Panel>
          <div className="flex flex-col items-center gap-1 rounded-3xl bg-slate-950/85 p-2">
            <span className="text-[11px] font-black sm:text-sm">TOWER</span>
            <div className="flex gap-1.5">
              {!stage.hills && step({ do: 'down' }, 'Shorter tower')}
              {step({ do: 'up' }, 'Taller tower')}
            </div>
          </div>
          {stage.pump && (
            <div className="flex flex-col items-center gap-1 rounded-3xl bg-slate-950/85 p-2">
              <span className="flex items-center gap-1 text-[11px] font-black sm:text-sm" role="img" aria-label={`Pump power ${pump?.power ?? 0} of ${MOST_POWER}`}>
                PUMP
                {Array.from({ length: MOST_POWER }, (_, i) => <span key={i} className={cn('h-2.5 w-2 rounded-sm', i < (pump?.power ?? 0) ? 'bg-green-400' : 'bg-slate-600')} />)}
              </span>
              <div className="flex gap-1.5">
                {step({ do: 'less' }, 'Less pump power')}
                {step({ do: 'more' }, 'More pump power')}
              </div>
            </div>
          )}
        </Panel>
      )}
    </>
  )
}

const onHill = hillNodes(downingtown)
/** The pipes up on the hill. They're too small to count as mains, but the last stage is about them. */
const HILL_PIPES = ['P741', ...[...model.links].filter(([, l]) => l.kind === 'pipe' && onHill.has(l.from) && onHill.has(l.to)).map(([id]) => id)]

function Under({ spot, stage: n, run }: Drawn<Play>) {
  if (!STAGES[n].pump) return null
  return (
    <svg className="absolute inset-0 h-full w-full" aria-hidden>
      {(['empty', 'weak', 'full'] as const).map((f) => {
        const some = HILL_PIPES.filter((id) => fillOf(run, endsOf(id)) === f)
        return some.length > 0 && <Tube key={f} spot={spot} lines={flowing(run, some)} width={5} fill={FILLS[f]} moving={f !== 'empty'} />
      })}
    </svg>
  )
}

const hillHouses = houseNodes(model, new Map([...weights].filter(([id]) => onHill.has(id))), 5)

export const towers: Screen<Play> = {
  rules,
  opening: 'Downingtown',
  zapped: 'ZAP!',
  ask: 'Build our tower back!',
  lesson: 'Towers push down. Pumps push up!',
  Lesson: () => (
    <div className="flex items-end gap-4" role="img" aria-label="A short tower gives weak water. A tall tower gives strong water.">
      <BigTower legs={1} piece={9} id="s" />
      <House level={2} />
      <span className="self-center text-4xl">➜</span>
      <BigTower legs={7} piece={9} id="t" />
      <House level={0} />
    </div>
  ),
  Learned: () => (
    <div className="flex items-end gap-4" role="img" aria-label="A tower on a hill pushes water down to homes. A pump pushes it up to homes that are higher.">
      <BigTower legs={4} piece={9} id="l" />
      <span className="self-center text-4xl">➘</span>
      <House level={0} />
      <Fan className="am-spin h-12 w-12 text-green-400" />
      <span className="self-center text-4xl">➚</span>
      <span className="self-start"><House level={0} /></span>
    </div>
  ),
  Draw,
  Under,
  room: () => ({ top: 205, bottom: 235 }),
  panel: () => true,
  show: (n) => (STAGES[n].pump ? hillHouses : []),
  tanks: false,
  ownTower: true,
  look: (n) => (STAGES[n].pump ? ['J1', 'J272', 'HECALN_40', 'J478'] : [n ? 'J3' : 'J15', 'J27', 'J193', 'HDNGTWN_71']),
  // The real tower's pipe shows once the game's tower stands there.
  mains: (_, s) => (s.build.site === 'norwood' ? [] : ['NORWOOD_TANK_RISER']),
  keep: (n, spot) => [
    ...(STAGES[n].hills ?? [STAGES[n].start.site]).flatMap((id) => {
      const p = spot.at(siteAt(model, id))
      return [0, 40, 80].map((up) => ({ x: p.x, y: p.y - up }))
    }),
    ...(STAGES[n].pump ? SPOT_IDS.map((id) => spotAt(spot, id)) : []),
  ],
  ground: true,
  clear: [...Object.values(SITES), ...Object.values(SPOTS)].map((s) => s.node),
  left: (n, s) => (STAGES[n].pieces == null ? [] : [{ icon: <LegPiece />, name: 'Pieces left', what: 'pieces', n: s.left }]),
  sound: (key, s) => (key === 'more' || key === 'less' ? sounds.leg(2 * (s.build.pump?.power ?? 1)) : key === 'up' || key === 'down' ? sounds.leg(s.build.legs) : sounds.move()),
  targets: (n, s, spot) => {
    if (STAGES[n].pump) return [spot.at(model.coords.get(SPOTS.hill.node)!)]
    const p = spot.at(siteAt(model, s.build.site))
    return [{ x: p.x, y: p.y - s.build.legs * LEG_FT * scale(spot) - 10 }]
  },
  // The hill's pipe carries what goes through the game's pump.
  flowOf: (n, id) => (STAGES[n].pump && (id === 'P741' || id === 'P741B') ? HILL_LINK : id),
}
