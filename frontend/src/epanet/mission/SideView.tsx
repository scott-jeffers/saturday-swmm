/** The town from the side: the real ground, the tower's water level across it, and which homes it reaches. */
import { model, downingtown, weights } from './kit'
import { ALONG, groundAlong, junctionsAlong, WALK } from './ground'
import { WEAK_PSI } from './alien'
import type { Run } from './rules'
import { hillNodes, LEG_FT, SITES, type Build } from './towers'

const [LOW, HIGH] = [205, 640]
const [W, H, SIDE] = [600, 200, 26]
const onHill = hillNodes(downingtown)
const TOWN = junctionsAlong(model, ALONG.norwood + 500, ALONG.foot - 400, 7, (id) => weights.has(id) && !onHill.has(id))
const HILL = junctionsAlong(model, ALONG.foot + 500, ALONG.top, 3, (id) => weights.has(id) && onHill.has(id))
const LEVEL = ['#38bdf8', '#fbbf24', '#ef4444']

/** `hill`: Southwind Hill is part of the story, so the walk goes on to its top. */
export function SideView({ build, run, hill }: { build: Build; run: Run; hill: boolean }) {
  const end = hill ? ALONG.top : ALONG.foot
  const x = (feet: number) => SIDE + (feet / end) * (W - 2 * SIDE)
  const y = (ft: number) => H - ((ft - LOW) / (HIGH - LOW)) * H
  const steps = WALK.filter((s) => s.feet <= end)
  const homes = hill ? [...TOWN, ...HILL] : TOWN
  const ground = steps.map((s) => `${x(s.feet).toFixed(1)},${y(s.ground).toFixed(1)}`).join(' ')
  const under = steps.map((s) => `${x(s.feet).toFixed(1)},${(y(s.ground) + 9).toFixed(1)}`).join(' ')
  const foot = SITES[build.site].ground
  const top = foot + build.legs * LEG_FT
  const tx = x(ALONG[build.site])
  // The water level as the run has it: from the tower both ways, and up a step at a pump.
  const reach = [{ feet: 0, head: top }, ...homes.map((h) => ({ feet: h.feet, head: run.node(h.id, 'head') })), { feet: ALONG[build.site], head: top }]
  if (hill) reach.push({ feet: ALONG.foot, head: run.node('SOUTHWIND_S', 'head') }, { feet: ALONG.foot + 60, head: run.node('SOUTHWIND_D', 'head') })
  reach.sort((a, b) => a.feet - b.feet)
  const last = reach[reach.length - 1]
  const line = [...reach, { feet: end, head: last.head }].map((r) => `${x(r.feet).toFixed(1)},${y(Math.min(HIGH - 8, r.head)).toFixed(1)}`).join(' ')
  const dry = homes.filter((h) => run.node(h.id) < WEAK_PSI).length
  return (
    <div className="pointer-events-none absolute bottom-[118px] left-2 right-14 overflow-hidden rounded-2xl border-2 border-slate-950 bg-sky-950/90 shadow-lg sm:bottom-[136px] sm:left-1/2 sm:right-auto sm:w-[420px] sm:-translate-x-1/2 lg:bottom-3 lg:left-3 lg:translate-x-0" role="img" aria-label={`The town from the side. The water reaches ${Math.round(top)} feet. ${dry ? 'Some homes are too high for it.' : 'Every home is below it.'}`} data-level={Math.round(top)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" aria-hidden>
        <polygon points={`0,${H} 0,${y(steps[0].ground)} ${ground} ${W},${y(steps[steps.length - 1].ground)} ${W},${H}`} fill="#4d7c42" />
        <polyline points={ground} fill="none" stroke="#a3c585" strokeWidth="3" />
        {/* The pipe down to town */}
        <polyline points={under} fill="none" stroke="#38bdf8" strokeWidth="5" strokeLinejoin="round" />
        {/* The tower, as tall as it is beside the hills */}
        <path d={`M${tx - 9} ${y(foot)}V${y(top)}M${tx + 9} ${y(foot)}V${y(top)}`} stroke="#fff" strokeWidth="4" />
        <rect x={tx - 16} y={y(top) - 4} width="32" height="20" rx="7" fill="#38bdf8" stroke="#fff" strokeWidth="3" />
        <polyline points={line} fill="none" stroke="#7dd3fc" strokeWidth="4" strokeDasharray="10 7" className="transition-all" />
        <text x={(x(ALONG.park) + x(ALONG.foot)) / 2} y={Math.max(22, y(Math.max(320, top)) - 10)} textAnchor="middle" fill="#bae6fd" fontSize="22" fontWeight="800">💧 water level</text>
        {homes.map((h) => {
          const psi = run.node(h.id)
          const level = psi >= WEAK_PSI ? 0 : psi > 5 ? 1 : 2
          return (
            <g key={h.id} transform={`translate(${x(h.feet)} ${y(groundAlong(h.feet))}) scale(1.35)`}>
              <path d="M-11 -14 0 -25 11 -14V0H-11Z" fill={LEVEL[level]} stroke="#0f172a" strokeWidth="2.5" strokeLinejoin="round" />
              <path d={['M-5 -8Q0 -2 5 -8', 'M-5 -6H5', 'M-5 -4Q0 -10 5 -4'][level]} fill="none" stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round" />
            </g>
          )
        })}
        {build.pump && (
          <g transform={`translate(${x(build.pump.at === 'hill' ? ALONG.foot : ALONG[build.site]) + (build.pump.at === 'hill' ? 0 : 30)} ${y(build.pump.at === 'hill' ? groundAlong(ALONG.foot) : foot) - 6}) scale(1.2)`}>
            <circle r="14" fill="#1e293b" stroke="#fff" strokeWidth="3" />
            <path d="M0 -8V8M-8 0H8" stroke="#4ade80" strokeWidth="5" strokeLinecap="round" />
          </g>
        )}
      </svg>
    </div>
  )
}
