/** Level 2: the towers, the hills they stand on, and the valve between the town and the hill. */
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { BigTower, Geyser, Hill, House, LegPiece, Wheel } from '../art'
import { model } from '../kit'
import { Hand, Pin, type Drawn, type Screen, type View } from '../screen'
import { sounds } from '../sound'
import { HILL_PIPE, HILL_VALVE_AT, LEG_FT, play, siteAt, SITES, STAGES, towers as rules, verdictOf, type Play, type SiteId } from '../towers'

const valveAt = model.coords.get(HILL_VALVE_AT)!
/** Screen px for each ft of hill or tower. */
const scale = (spot: View) => Math.max(0.3, Math.min(0.5, spot.h / 1700))
const rise = (id: SiteId, spot: View) => (SITES[id].ground - 235) * scale(spot)
const STEP = 'pointer-events-auto relative flex h-12 w-12 touch-manipulation items-center justify-center rounded-2xl border-2 border-slate-950 shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white disabled:opacity-35'

function Draw({ spot, stage: n, state, run, playing, act, point }: Drawn<Play>) {
  const stage = STAGES[n]
  const { towers, shut } = state.build
  const { burst } = verdictOf(n, run)
  const v = spot.at(valveAt)
  return (
    <>
      {/* The hills, back to front, and the towers on them */}
      {(stage.hills ?? towers.map((t) => t.site)).map((id) => {
        const p = spot.at(siteAt(model, id))
        const i = towers.findIndex((t) => t.site === id)
        const h = rise(id, spot)
        const go = `hill:${id}`
        return (
          <div key={id} className="absolute left-0 top-0" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
            <Hill height={h} />
            {i >= 0 ? (
              <div className="absolute left-0" style={{ bottom: h - 3 }}>
                <div className="absolute bottom-0 left-0 -translate-x-1/2" role="img" aria-label={`Tower at ${SITES[id].name}, ${towers[i].legs * LEG_FT} feet tall`} data-tower={i} data-legs={towers[i].legs}>
                  <BigTower legs={towers[i].legs} piece={LEG_FT * scale(spot)} id={String(i)} />
                </div>
              </div>
            ) : (
              playing && (
                <button type="button" onClick={() => act(go)} aria-label={`Move the tower to ${SITES[id].name}`} data-key={go} className={cn('pointer-events-auto absolute left-0 h-12 w-12 -translate-x-1/2 touch-manipulation rounded-full border-4 border-dashed border-yellow-300 bg-slate-950/60 outline-none hover:bg-slate-800 focus-visible:ring-4 focus-visible:ring-yellow-300', point === go && 'am-pulse')} style={{ bottom: h + 4 }}>
                  <span className="flex justify-center"><LegPiece /></span>
                  {point === go && <Hand />}
                </button>
              )
            )}
          </div>
        )
      })}

      {/* A leg more, a leg less, on the side away from the edge and the valve */}
      {playing &&
        towers.map((t, i) => {
          const p = spot.at(siteAt(model, t.site))
          const left = p.x > spot.w * 0.5
          const [up, down] = [`up:${i}`, `down:${i}`]
          return (
            <div key={i} className="absolute left-0 top-0 flex flex-col gap-1.5" style={{ transform: `translate(${p.x + (left ? -30 : 30)}px, ${p.y + 12}px) translate(${left ? '-100%' : '0'}, -100%)` }}>
              <button type="button" onClick={() => act(up)} disabled={!play(stage, state, { do: 'up', tower: i })} aria-label={`Taller tower at ${SITES[t.site].name}`} data-key={up} className={cn(STEP, 'bg-yellow-300 text-slate-900 hover:bg-yellow-200', point === up && 'am-pulse')}>
                <ChevronUp className="h-9 w-9" strokeWidth={4} />
                {point === up && <Hand />}
              </button>
              {!stage.hills && (
                <button type="button" onClick={() => act(down)} disabled={!play(stage, state, { do: 'down', tower: i })} aria-label={`Shorter tower at ${SITES[t.site].name}`} data-key={down} className={cn(STEP, 'bg-slate-700 text-white hover:bg-slate-600', point === down && 'am-pulse')}>
                  <ChevronDown className="h-9 w-9" strokeWidth={4} />
                  {point === down && <Hand />}
                </button>
              )}
            </div>
          )
        })}

      {stage.hill && (
        <button type="button" onClick={() => act('valve')} aria-label={`Valve between the town and the hill, ${shut ? 'shut' : 'open'}`} aria-pressed={shut} data-key="valve" className="pointer-events-auto absolute left-0 top-0 h-12 w-12 touch-manipulation rounded-full outline-none focus-visible:ring-4 focus-visible:ring-yellow-300 sm:h-14 sm:w-14" style={{ transform: `translate(${v.x}px, ${v.y}px) translate(-50%, -50%)` }}>
          <span className={cn('block h-full w-full rounded-full', point === 'valve' && 'am-pulse')}><Wheel shut={shut} /></span>
          {point === 'valve' && <Hand />}
        </button>
      )}

      {/* A few of the burst pipes, not one on every corner */}
      {burst.filter((_, i) => i % Math.ceil(burst.length / 7) === 0).map((id) => <Pin key={id} at={spot.at(model.coords.get(id)!)}><Geyser /></Pin>)}
    </>
  )
}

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
  room: () => ({ top: 230, bottom: 110 }),
  tanks: false,
  clear: Object.values(SITES).map((s) => s.node),
  left: (n, s) => (STAGES[n].pieces == null ? [] : [{ icon: <LegPiece />, what: 'pieces', n: s.left }]),
  sound: (key, s) => (key === 'valve' ? sounds.valve() : key.startsWith('hill') ? sounds.move() : sounds.leg(s.build.towers[Number(key.split(':')[1])].legs)),
  targets: (_, s, spot) =>
    s.build.towers.map((t) => {
      const p = spot.at(siteAt(model, t.site))
      return { x: p.x, y: p.y - rise(t.site, spot) - t.legs * LEG_FT * scale(spot) - 10 }
    }),
  // The game's hill pipe is drawn as the two pipes either side of the booster it stands in for.
  flowOf: (n, id) => (STAGES[n].hill && (id === 'P741' || id === 'P741B') ? HILL_PIPE : id),
}
