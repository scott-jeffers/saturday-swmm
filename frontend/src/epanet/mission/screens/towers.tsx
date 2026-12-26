/** Level 2: the towers, the hills they stand on, and the valve between the town and the hill. */
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { BigTower, Geyser, Hill, House, LegPiece, Wheel } from '../art'
import { houseNodes } from '../alien'
import { downingtown, model, weights } from '../kit'
import { Hand, Panel, Pin, type Drawn, type Screen, type View } from '../screen'
import { sounds } from '../sound'
import { hasValve, HILL_PIPE, HILL_VALVE_AT, hillNodes, LEG_FT, play, siteAt, SITES, STAGES, towers as rules, verdictOf, type Play, type SiteId } from '../towers'

const valveAt = model.coords.get(HILL_VALVE_AT)!
/** Screen px for each ft of tower. Hills are drawn at about half that, so they don't hide the homes. */
const scale = (spot: View) => Math.max(0.3, Math.min(0.5, spot.h / 1700))
const rise = (id: SiteId, spot: View) => (SITES[id].ground - 235) * scale(spot) * 0.55
const STEP = 'pointer-events-auto relative flex h-14 w-14 touch-manipulation items-center justify-center rounded-2xl border-2 border-slate-950 shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white disabled:opacity-35'
const NAMES = ['TOWN', 'HILL']
const TINT = ['bg-sky-600', 'bg-green-700']
const Tag = ({ i }: { i: number }) => <span className={cn('whitespace-nowrap rounded-full border-2 border-white px-2 text-[11px] font-black leading-snug', TINT[i])}>{NAMES[i]}</span>

/** Where a tower stands or could stand. */
const sitesOf = (n: number, s: Play): SiteId[] => [...new Set([...s.build.towers.map((t) => t.site), ...(STAGES[n].hills ?? [])])]

/** The hills, behind the houses. */
function Under({ spot, stage: n, state }: Drawn<Play>) {
  return sitesOf(n, state).map((id) => {
    const p = spot.at(siteAt(model, id))
    return <div key={id} className="absolute left-0 top-0" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}><Hill height={rise(id, spot)} /></div>
  })
}

function Draw({ spot, stage: n, state, run, playing, open, act, point }: Drawn<Play>) {
  const stage = STAGES[n]
  const { towers, shut } = state.build
  const { burst } = verdictOf(n, run)
  const v = spot.at(valveAt)
  const can = (what: 'up' | 'down', tower: number) => Boolean(play(stage, state, { do: what, tower }))
  const down = <span className="am-hand pointer-events-none absolute -top-9 left-1/2 z-10 -ml-3 text-3xl" aria-hidden>👇</span>
  return (
    <>
      {sitesOf(n, state).map((id) => {
        const p = spot.at(siteAt(model, id))
        const i = towers.findIndex((t) => t.site === id)
        const go = `hill:${id}`
        return (
          <div key={id} className="absolute left-0 top-0" style={{ transform: `translate(${p.x}px, ${p.y - rise(id, spot)}px)` }}>
            {i >= 0 ? (
              <div className="absolute bottom-[-3px] left-0 flex -translate-x-1/2 flex-col items-center" role="img" aria-label={`Tower at ${SITES[id].name}, ${towers[i].legs * LEG_FT} feet tall`} data-tower={i} data-legs={towers[i].legs}>
                {stage.hill && <Tag i={i} />}
                <BigTower legs={towers[i].legs} piece={LEG_FT * scale(spot)} id={String(i)} />
              </div>
            ) : (
              playing && (
                <button type="button" onClick={() => act(go)} disabled={!open} aria-label={`Put the hill tower on ${SITES[id].name}`} data-key={go} className={cn('pointer-events-auto absolute bottom-1 left-0 h-14 w-14 -translate-x-1/2 touch-manipulation rounded-full border-4 border-dashed border-yellow-300 bg-slate-950/70 text-[11px] font-black leading-none outline-none hover:bg-slate-800 focus-visible:ring-4 focus-visible:ring-yellow-300', point === go && 'am-pulse')}>
                  <span className="flex flex-col items-center"><LegPiece />HERE?</span>
                  {point === go && <Hand />}
                </button>
              )
            )}
          </div>
        )
      })}

      {hasValve(stage) && (
        <button type="button" onClick={() => act('valve')} disabled={!open} aria-hidden tabIndex={-1} className="pointer-events-auto absolute left-0 top-0 h-11 w-11 touch-manipulation" style={{ transform: `translate(${v.x}px, ${v.y}px) translate(-50%, -50%)` }}>
          <Wheel shut={shut} />
          <span className="absolute left-1/2 top-full -translate-x-1/2 rounded-full bg-slate-950 px-1.5 text-[10px] font-black">VALVE</span>
        </button>
      )}

      {/* A few of the burst pipes, not one on every corner */}
      {burst.filter((_, i) => i % Math.ceil(burst.length / 7) === 0).map((id) => <Pin key={id} at={spot.at(model.coords.get(id)!)}><Geyser /></Pin>)}

      {/* Everything to tap that isn't a place on the map */}
      {playing && (
        <Panel>
          {(stage.hills ? [1] : towers.map((_, i) => i)).map((i) => {
            const [up, less] = [`up:${i}`, `down:${i}`]
            const name = stage.hill ? `${NAMES[i]} TOWER` : 'TOWER'
            return (
              <div key={i} className={cn('flex flex-col items-center gap-1 rounded-3xl bg-slate-950/85 p-2', i && 'order-3')}>
                <span className="text-[11px] font-black sm:text-sm">{name}</span>
                <div className="flex gap-1.5">
                  {!stage.hills && (
                    <button type="button" onClick={() => act(less)} disabled={!open || !can('down', i)} aria-label={`Shorter ${name.toLowerCase()}`} data-key={less} className={cn(STEP, 'bg-slate-600 text-white hover:bg-slate-500', point === less && 'am-pulse')}>
                      <ChevronDown className="h-9 w-9" strokeWidth={4} />
                      {point === less && down}
                    </button>
                  )}
                  <button type="button" onClick={() => act(up)} disabled={!open || !can('up', i)} aria-label={`Taller ${name.toLowerCase()}`} data-key={up} className={cn(STEP, 'bg-yellow-300 text-slate-900 hover:bg-yellow-200', point === up && 'am-pulse')}>
                    <ChevronUp className="h-9 w-9" strokeWidth={4} />
                    {point === up && down}
                  </button>
                </div>
              </div>
            )
          })}
          {hasValve(stage) && (
            <button type="button" onClick={() => act('valve')} disabled={!open} aria-label={`Valve between the town and the hill, ${shut ? 'shut' : 'open'}`} aria-pressed={shut} data-key="valve" className={cn('pointer-events-auto relative order-2 flex touch-manipulation flex-col items-center gap-1 rounded-3xl bg-slate-950/85 p-2 outline-none focus-visible:ring-4 focus-visible:ring-yellow-300', point === 'valve' && 'am-pulse')}>
              <span className="text-[11px] font-black sm:text-sm">VALVE {shut ? 'SHUT' : 'OPEN'}</span>
              <span className="h-14 w-14"><Wheel shut={shut} /></span>
              {point === 'valve' && down}
            </button>
          )}
        </Panel>
      )}
    </>
  )
}

const onHill = hillNodes(downingtown)
const hillHouses = houseNodes(model, new Map([...weights].filter(([id]) => onHill.has(id))), 5)

export const towers: Screen<Play> = {
  rules,
  opening: 'Downingtown',
  zapped: 'ZAP!',
  ask: 'Build our tower back!',
  lesson: 'Taller tower, stronger water!',
  Lesson: () => (
    <div className="flex items-end gap-4" role="img" aria-label="A short tower gives weak water. A tall tower gives strong water.">
      <BigTower legs={1} piece={9} id="s" />
      <House level={2} />
      <span className="self-center text-4xl">➜</span>
      <BigTower legs={7} piece={9} id="t" />
      <House level={0} />
    </div>
  ),
  Draw,
  Under,
  room: (n) => ({ top: STAGES[n].hill ? 290 : 230, bottom: 170 }),
  panel: () => true,
  show: (n) => (STAGES[n].hill ? hillHouses : []),
  tanks: false,
  clear: Object.values(SITES).map((s) => s.node),
  left: (n, s) => (STAGES[n].pieces == null ? [] : [{ icon: <LegPiece />, name: 'Pieces left', what: 'pieces', n: s.left }]),
  sound: (key, s) => (key === 'valve' ? sounds.valve() : key.startsWith('hill') ? sounds.move() : sounds.leg(s.build.towers[Number(key.split(':')[1])].legs)),
  targets: (n, s, spot) =>
    (n === 1 ? STAGES[1].before.towers.slice(1) : s.build.towers).map((t) => {
      const p = spot.at(siteAt(model, t.site))
      return { x: p.x, y: p.y - rise(t.site, spot) - t.legs * LEG_FT * scale(spot) - 10 }
    }),
  // The game's hill pipe is drawn as the two pipes either side of the booster it stands in for.
  flowOf: (n, id) => (STAGES[n].hill && (id === 'P741' || id === 'P741B') ? HILL_PIPE : id),
}
