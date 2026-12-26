/** The mission's drawings. */

export type Mood = 'drinking' | 'angry' | 'gone'

export function Ufo({ mood }: { mood: Mood }) {
  return (
    <svg viewBox="0 0 200 120" width="200" height="120" aria-hidden className="overflow-visible">
      <defs>
        <linearGradient id="ufo-hull" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e2e8f0" />
          <stop offset="1" stopColor="#64748b" />
        </linearGradient>
      </defs>
      <path d="M58 62a42 46 0 0 1 84 0Z" fill="#a5f3fc" opacity=".35" />
      <g>
        <path d="M84 24 76 8M116 24l8-16" stroke="#65a30d" strokeWidth="4" strokeLinecap="round" />
        <circle cx="75" cy="7" r="5" fill="#bef264" />
        <circle cx="125" cy="7" r="5" fill="#bef264" />
        <path d="M72 62c-4-24 8-42 28-42s32 18 28 42Z" fill="#84cc16" />
        <ellipse cx="89" cy="42" rx="8" ry="10" fill="#0f172a" />
        <ellipse cx="111" cy="42" rx="8" ry="10" fill="#0f172a" />
        <circle cx="92" cy="38" r="3" fill="#fff" />
        <circle cx="114" cy="38" r="3" fill="#fff" />
        {mood === 'angry' ? (
          <>
            <path d="m78 28 16 7M122 28l-16 7" stroke="#3f6212" strokeWidth="4" strokeLinecap="round" />
            <path d="M91 60q9-8 18 0" stroke="#3f6212" strokeWidth="3.5" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <ellipse cx="100" cy="57" rx="5" ry="4" fill="#3f6212" />
        )}
      </g>
      <path d="M58 62a42 46 0 0 1 84 0" fill="none" stroke="#cffafe" strokeWidth="3" opacity=".8" />
      <ellipse cx="100" cy="76" rx="92" ry="24" fill="url(#ufo-hull)" />
      <ellipse cx="100" cy="68" rx="62" ry="10" fill="#334155" opacity=".45" />
      {[24, 60, 100, 140, 176].map((x, i) => (
        <circle key={x} cx={x} cy={[78, 88, 91, 88, 78][i]} r="6" fill={mood === 'angry' ? '#f87171' : '#fde047'} className="am-light" style={{ animationDelay: `${i * 0.15}s` }} />
      ))}
      <path d="M78 98h44l-8 12H86Z" fill="#475569" />
    </svg>
  )
}

export function Hydrant() {
  return (
    <svg viewBox="0 0 40 52" width="40" height="52" aria-hidden>
      <path d="M12 18h16v26H12Z" fill="#dc2626" />
      <path d="M10 18a10 11 0 0 1 20 0Z" fill="#ef4444" />
      <rect x="17" y="2" width="6" height="6" rx="1" fill="#fca5a5" />
      <rect x="8" y="16" width="24" height="5" rx="2" fill="#b91c1c" />
      <rect x="3" y="25" width="9" height="9" rx="2" fill="#fca5a5" />
      <rect x="28" y="25" width="9" height="9" rx="2" fill="#fca5a5" />
      <circle cx="20" cy="29" r="5" fill="#fecaca" stroke="#991b1b" strokeWidth="1.5" />
      <rect x="7" y="43" width="26" height="7" rx="2" fill="#991b1b" />
    </svg>
  )
}

/** A valve wheel. Shut, it turns red with a bar across. */
export function Wheel({ shut, rusty }: { shut: boolean; rusty?: boolean }) {
  const c = rusty ? '#b45309' : shut ? '#ef4444' : '#38bdf8'
  return (
    <svg viewBox="0 0 60 60" className="h-full w-full" aria-hidden>
      <circle cx="30" cy="30" r="28" fill="#0f172a" stroke="#fff" strokeWidth="2.5" />
      <g className="am-wheel" style={{ transform: `rotate(${shut ? 270 : 0}deg)` }}>
        <circle cx="30" cy="30" r="18" fill="none" stroke={c} strokeWidth="6" />
        <path d="M30 12v36M12 30h36" stroke={c} strokeWidth="5" />
        <circle cx="30" cy="30" r="6" fill="#fff" />
      </g>
      {rusty && <path d="M12 12l36 36M48 12L12 48" stroke="#fff" strokeWidth="5" strokeLinecap="round" />}
      {shut && <rect x="4" y="25" width="52" height="10" rx="3" fill="#fff" stroke="#991b1b" strokeWidth="3" />}
    </svg>
  )
}

/** 0 plenty of water, 1 weak, 2 none. */
export function House({ level }: { level: 0 | 1 | 2 }) {
  const wall = ['#bae6fd', '#fde68a', '#fecaca'][level]
  return (
    <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden>
      <path d="M22 3 2 21h5v20h30V21h5Z" fill={wall} stroke="#0f172a" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M22 3 2 21h40Z" fill={['#0284c7', '#d97706', '#dc2626'][level]} stroke="#0f172a" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="16" cy="28" r="2.6" fill="#0f172a" />
      <circle cx="28" cy="28" r="2.6" fill="#0f172a" />
      <path d={['M14 33q8 7 16 0', 'M16 35h12', 'M15 37q7-7 14 0'][level]} fill="none" stroke="#0f172a" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  )
}

/** A water tower filled to `f` (0 to 1). */
export function Tower({ f, id }: { f: number; id: string }) {
  const h = 34 * Math.max(0, Math.min(1, f))
  const c = f > 0.5 ? '#38bdf8' : f > 0.2 ? '#fbbf24' : '#ef4444'
  return (
    <svg viewBox="0 0 48 68" width="42" height="60" aria-hidden>
      <clipPath id={`am-${id}`}>
        <rect x="6" y="6" width="36" height="34" rx="9" />
      </clipPath>
      <path d="M13 40 9 66M35 40l4 26M24 40v26M12 53h24" stroke="#94a3b8" strokeWidth="3" />
      <rect x="6" y="6" width="36" height="34" rx="9" fill="#1e293b" />
      <rect x="6" y={40 - h} width="36" height={h} fill={c} clipPath={`url(#am-${id})`} />
      <rect x="6" y="6" width="36" height="34" rx="9" fill="none" stroke="#e2e8f0" strokeWidth="2.5" />
    </svg>
  )
}

/** The water operator who calls. */
export function Operator() {
  return (
    <svg viewBox="0 0 160 160" className="h-full w-full" aria-hidden>
      <circle cx="80" cy="80" r="78" fill="#0ea5e9" />
      <path d="M22 156c4-34 28-46 58-46s54 12 58 46a78 78 0 0 1-116 0Z" fill="#f97316" />
      <path d="M52 114v44M108 114v44" stroke="#fef08a" strokeWidth="9" />
      <rect x="68" y="96" width="24" height="24" rx="8" fill="#b9794f" />
      <ellipse cx="80" cy="76" rx="32" ry="35" fill="#c98a5e" />
      <path d="M42 62a38 36 0 0 1 76 0Z" fill="#fde047" />
      <rect x="34" y="58" width="92" height="9" rx="4.5" fill="#eab308" />
      <path d="M80 26v34" stroke="#eab308" strokeWidth="8" strokeLinecap="round" />
      <circle cx="68" cy="80" r="4.5" fill="#1e293b" />
      <circle cx="92" cy="80" r="4.5" fill="#1e293b" />
      <path d="m60 71 11 3M100 71l-11 3" stroke="#5b3a21" strokeWidth="3" strokeLinecap="round" />
      <ellipse cx="80" cy="97" rx="8" ry="6" fill="#7f1d1d" className="am-talk" />
      <path d="M112 78c8 0 8 20-14 24" stroke="#1e293b" strokeWidth="4" fill="none" />
      <rect x="107" y="68" width="12" height="20" rx="5" fill="#1e293b" />
    </svg>
  )
}

/** The place that must keep its water. */
export function School({ dry }: { dry: boolean }) {
  return (
    <svg viewBox="0 0 72 64" width="72" height="64" aria-hidden>
      <path d="M36 4v14" stroke="#fff" strokeWidth="2.5" />
      <path d="M37 4h13l-4 4 4 4H37z" fill="#fde047" />
      <path d="M22 32l14-14 14 14z" fill="#b91c1c" stroke="#fff" strokeWidth="2" />
      <path d="M3 34h66v27H3z" fill={dry ? '#fecaca' : '#fed7aa'} stroke="#fff" strokeWidth="2" />
      <path d="M9 40h9v8H9zM54 40h9v8h-9zM22 40h7v8h-7zM43 40h7v8h-7z" fill={dry ? '#64748b' : '#38bdf8'} />
      <path d="M31 46h10v15H31z" fill="#7c2d12" />
      <circle cx="36" cy="27" r="3.5" fill="#fff" />
      {dry && <path d="M56 6c5 7 7 9 7 13a7 7 0 01-14 0c0-4 2-6 7-13zM47 7l19 17" fill="#38bdf8" stroke="#ef4444" strokeWidth="3" />}
    </svg>
  )
}

/** One piece of a tower's legs. */
export function LegPiece() {
  return (
    <svg viewBox="0 0 32 26" width="28" height="23" aria-hidden>
      <path d="M5 2v22M27 2v22M5 3h22M5 23h22M5 3l22 20M27 3 5 23" stroke="#fde047" strokeWidth="3.4" strokeLinecap="round" fill="none" />
    </svg>
  )
}

/** A water tower on `legs` pieces, each `piece` px tall. */
export function BigTower({ legs, piece, id }: { legs: number; piece: number; id: string }) {
  const h = Math.max(4, legs * piece)
  return (
    <div className="flex w-[60px] flex-col items-center">
      <svg viewBox="0 0 60 46" width="60" height="46" className="relative z-10 -mb-px block shrink-0" aria-hidden>
        <clipPath id={`bt-${id}`}><rect x="6" y="10" width="48" height="34" rx="12" /></clipPath>
        <path d="M8 16 30 2l22 14Z" fill="#0284c7" stroke="#0f172a" strokeWidth="2.5" strokeLinejoin="round" />
        <rect x="6" y="10" width="48" height="34" rx="12" fill="#e2e8f0" />
        <path d="M0 24q7.5-5 15 0t15 0 15 0 15 0v24H0Z" fill="#38bdf8" clipPath={`url(#bt-${id})`} />
        <rect x="6" y="10" width="48" height="34" rx="12" fill="none" stroke="#0f172a" strokeWidth="3" />
      </svg>
      <div className="am-legs w-10 shrink-0 overflow-hidden" style={{ height: h }}>
        <svg width="40" height={12 * piece} viewBox={`0 0 40 ${12 * piece}`} className="block" aria-hidden>
          {Array.from({ length: 12 }, (_, i) => (
            <path key={i} d={`M4 ${i * piece}L36 ${(i + 1) * piece}M36 ${i * piece}L4 ${(i + 1) * piece}M4 ${(i + 1) * piece}H36`} stroke="#94a3b8" strokeWidth="2" />
          ))}
          <path d={`M4 0V${12 * piece}M36 0V${12 * piece}`} stroke="#f8fafc" strokeWidth="4" />
        </svg>
      </div>
    </div>
  )
}

/** A hill `height` px tall, standing on the point it's placed at. */
export function Hill({ height }: { height: number }) {
  if (height < 8) return null
  const w = 70 + height * 1.1
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" width={w} height={height} className="absolute bottom-0 max-w-none" style={{ left: -w / 2 }} aria-hidden>
      <path d="M0 100C18 96 26 0 40 0H60C74 0 82 96 100 100Z" fill="#3f7d3a" opacity=".92" />
      <path d="M40 0H60C74 0 82 96 100 100H70C66 70 62 20 40 0Z" fill="#2f6130" opacity=".9" />
    </svg>
  )
}

/** Water shooting from a burst pipe. */
export function Geyser() {
  return (
    <svg viewBox="0 0 60 70" width="54" height="63" className="am-geyser" aria-hidden>
      <path d="M26 66C27 40 22 26 8 22M34 66C33 40 38 26 52 22M30 66V12" stroke="#7dd3fc" strokeWidth="7" strokeLinecap="round" fill="none" />
      <path d="M30 66V14M24 30 16 12M36 30l8-18" stroke="#e0f2fe" strokeWidth="3.5" strokeLinecap="round" fill="none" />
      <path d="M12 68q18-10 36 0Z" fill="#e879f9" stroke="#fff" strokeWidth="2" />
    </svg>
  )
}
