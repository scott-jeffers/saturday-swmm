/** Level 3: one big tower gauge with its lines, the clock, and a switch for each pump. */
import { Fan } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { House, Tower } from '../art'
import { model, Pill } from '../kit'
import { BREAKFAST, BRIM, DAYS, FLOOR, isOn, levelAt, price, pumps as rules, spentBy, type Pumping } from '../pumps'
import { Panel, Pin, Switch, type Drawn, type Screen } from '../screen'
import { sounds } from '../sound'

const PLANT = model.coords.get('PLANT_DISCH')!
const TOP = BRIM + 1.5
const share = (level: number) => Math.max(0, Math.min(1, (level - FLOOR + 1) / (TOP - FLOOR + 1)))
const clockText = (h: number) => `${Math.floor(h % 12) || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`

/** The tower's water, with the lines to stay between. */
function Gauge({ n, level }: { n: number; level: number }) {
  const d = DAYS[n]
  const bad = level < d.low + 1.5 || level > d.high - 1
  const line = (at: number, colour: string) => <span className="absolute inset-x-[-10px] h-1.5 rounded-full" style={{ bottom: `calc(${100 * share(at)}% - 3px)`, background: colour }} />
  return (
    <div className="mx-2 flex flex-col items-center" role="img" aria-label={`Water in the tower: ${Math.round(100 * share(level))}% full`} data-water={level.toFixed(1)}>
      <div className="h-0 w-0 border-x-[46px] border-b-[18px] border-x-transparent border-b-sky-600" />
      <div className={cn('relative h-36 w-20 rounded-b-2xl border-4 bg-slate-950/90 sm:h-44 sm:w-24', bad ? 'border-red-400' : 'border-slate-100')}>
        <span className={cn('absolute inset-x-0 bottom-0 rounded-b-xl transition-[height] duration-200', bad ? 'bg-red-400' : 'bg-sky-400')} style={{ height: `${100 * share(level)}%` }} />
        {n === 0 ? line(BREAKFAST, '#a3e635') : line(d.low, '#fde047')}
        {n === 1 && line(d.high, '#fde047')}
      </div>
    </div>
  )
}

function Draw({ spot, stage: n, state, run, hour, playing, open, act, point }: Drawn<Pumping>) {
  const d = DAYS[n]
  const night = price(hour) === 1
  const any = d.gangs.some((_, k) => isOn(state, k, hour + 0.01))
  return (
    <>
      <Pin at={spot.at(PLANT)} middle>
        <span className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-white bg-slate-800" role="img" aria-label="Pump station"><Fan className={cn('h-8 w-8', any ? 'am-spin text-green-400' : 'text-slate-400')} /></span>
      </Pin>
      <Panel>
        <div className="flex flex-col items-center gap-2">
          <Pill label={`Time ${clockText(hour)}`}>
            <span aria-hidden>{hour % 24 < 6 || hour % 24 >= 19 ? '🌙' : '☀️'}</span> {clockText(hour)}
          </Pill>
          {/* The day so far; night is dark */}
          <span className="relative h-3 w-24 overflow-hidden rounded-full bg-amber-300 sm:w-36" aria-hidden>
            {d.hours === 24 && <><span className="absolute inset-y-0 left-0 w-1/4 bg-indigo-700" /><span className="absolute inset-y-0 right-0 w-[12.5%] bg-indigo-700" /></>}
            <span className="absolute inset-y-0 w-1.5 bg-white" style={{ left: `${(100 * hour) / d.hours}%` }} />
          </span>
          {d.coins != null && <Pill label={`Power costs ${night ? 1 : 3} coins an hour now`} bad={!night}>{night ? '🌙 🪙' : '☀️ 🪙🪙🪙'}</Pill>}
        </div>
        <Gauge n={n} level={levelAt(run, hour)} />
        {playing && d.gangs.map((_, k) => (
          <Switch key={k} k={`pump:${k}`} on={isOn(state, k, Math.ceil(hour * 4 - 1e-6) / 4)} name={d.gangs.length > 1 ? `Pump ${k + 1}` : 'Pumps'} icon={<Fan className="h-9 w-9 sm:h-11 sm:w-11" />} act={act} open={open} point={point} />
        ))}
      </Panel>
    </>
  )
}

export const pumps: Screen<Pumping> = {
  rules,
  opening: 'Downingtown at night',
  zapped: 'SLUUURP!',
  ask: 'Fill our tower by breakfast!',
  lesson: 'Pumps lift it, towers save it!',
  Lesson: () => (
    <div className="flex items-center gap-4 text-4xl" role="img" aria-label="Pumps push water up into the tower, and the tower feeds the homes.">
      <Fan className="am-spin h-14 w-14 text-green-400" />
      <span>➜</span>
      <Tower f={0.8} id="lesson" />
      <span>➜</span>
      <House level={0} />
    </div>
  ),
  Draw,
  room: () => ({ top: 215, bottom: 240 }),
  panel: () => true,
  tanks: false,
  look: () => ['J15', 'J25', 'J185', 'HDNGTWN_71'],
  mains: () => [],
  water: (run, hour) => share(levelAt(run, hour)),
  keep: (_, spot) => [spot.at(PLANT)],
  left: (n, s, hour) => (DAYS[n].coins == null ? [] : [{ icon: '🪙', name: 'Coins left', what: 'coins', n: Math.max(0, Math.floor(DAYS[n].coins! - spentBy(n, s, hour))) }]),
  sound: () => sounds.valve(),
}
