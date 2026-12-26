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
      {/* Rust, and the water that still runs through */}
      {rusty && (
        <>
          <circle cx="30" cy="30" r="18" fill="none" stroke="#fdba74" strokeWidth="6" strokeDasharray="3 11" />
          <path className="am-flow" d="M2 30h56" stroke="#7dd3fc" strokeWidth="7" strokeLinecap="round" />
        </>
      )}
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

/** Kylie, the hero of every level: a hard hat, a cape and a wrench. `flying`: fist first. */
export function Kylie({ flying, face }: { flying?: boolean; /** Just her head. */ face?: boolean }) {
  return (
    <svg viewBox={face ? '36 12 88 88' : '0 0 160 180'} className={face ? 'h-full w-full' : 'h-full w-full overflow-visible'} role="img" aria-label="Kylie, the hero">
      <g transform={flying ? 'rotate(38 80 90)' : undefined}>
        <path className="am-cape" d="M56 84C30 104 18 138 22 172c14-8 24-4 34 2 12-8 34-8 48 0 10-6 20-10 34-2 4-34-8-68-34-88Z" fill="#db2777" stroke="#0f172a" strokeWidth="3" strokeLinejoin="round" />
        <path d="M66 134h11v30H64zM83 134h11l2 30H83z" fill="#1d4ed8" stroke="#0f172a" strokeWidth="2.5" />
        <path d="M58 162h20v11H54q0-8 4-11zM82 162h20q4 3 4 11H82z" fill="#fde047" stroke="#0f172a" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M58 90q22-10 44 0l-4 48H62Z" fill="#38bdf8" stroke="#0f172a" strokeWidth="3" strokeLinejoin="round" />
        <path d="M80 100c6 8 10 12 10 18a10 10 0 0 1-20 0c0-6 4-10 10-18Z" fill="#fff" />
        <path d="M61 130h38v7H61z" fill="#fde047" />
        {flying ? (
          <path d="M98 94 112 60" stroke="#e8b48c" strokeWidth="11" strokeLinecap="round" />
        ) : (
          <path d="M99 95 118 78" stroke="#e8b48c" strokeWidth="11" strokeLinecap="round" />
        )}
        <g transform={flying ? 'translate(-6 -20)' : undefined}>
          <path d="m116 82 16-26" stroke="#cbd5e1" strokeWidth="7" strokeLinecap="round" />
          <path d="M126 54a10 10 0 1 1 14 8" fill="none" stroke="#cbd5e1" strokeWidth="6" strokeLinecap="round" />
        </g>
        <path d="M61 95 46 112l14 10" fill="none" stroke="#e8b48c" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M46 52c-10 14-12 34-6 46 8-2 14-6 16-12h48c2 6 8 10 16 12 6-12 4-32-6-46Z" fill="#7c3f1d" />
        <path d="M58 84q22 14 44 0l-6 10q-16 8-32 0z" fill="#be185d" />
        <ellipse cx="80" cy="60" rx="28" ry="29" fill="#f2c39c" />
        <path d="M44 48a36 34 0 0 1 72 0Z" fill="#fde047" stroke="#0f172a" strokeWidth="2.5" />
        <rect x="38" y="44" width="84" height="8" rx="4" fill="#eab308" stroke="#0f172a" strokeWidth="2" />
        <path d="M80 26c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11Z" fill="#0ea5e9" />
        <circle cx="70" cy="63" r="4" fill="#1e293b" />
        <circle cx="90" cy="63" r="4" fill="#1e293b" />
        <circle cx="71.4" cy="61.6" r="1.3" fill="#fff" />
        <circle cx="91.4" cy="61.6" r="1.3" fill="#fff" />
        <circle cx="62" cy="72" r="4.5" fill="#f9a8a8" opacity=".7" />
        <circle cx="98" cy="72" r="4.5" fill="#f9a8a8" opacity=".7" />
        <path d="M70 73q10 10 20 0" fill="#fff" stroke="#7f1d1d" strokeWidth="2.6" strokeLinejoin="round" />
      </g>
    </svg>
  )
}

export function Fire({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 60 72" width={60 * size} height={72 * size} className="am-flame" aria-hidden>
      <path d="M30 2c4 16 24 24 24 46a24 22 0 0 1-48 0C6 34 14 32 16 20c6 4 8 8 8 14 6-8 8-20 6-32Z" fill="#f97316" stroke="#7c2d12" strokeWidth="2" />
      <path d="M31 30c3 9 11 13 11 24a12 13 0 0 1-24 0c0-8 5-10 6-16 3 2 4 4 4 7 3-4 4-9 3-15Z" fill="#fde047" />
    </svg>
  )
}

export function Truck() {
  return (
    <svg viewBox="0 0 64 40" width="58" height="36" aria-hidden>
      <path d="M2 10h38v20H2zM40 14h12l9 9v7H40z" fill="#dc2626" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
      <path d="M44 17h7l6 6H44z" fill="#bae6fd" />
      <path d="M4 7h34" stroke="#e2e8f0" strokeWidth="4" strokeDasharray="4 2" />
      <circle cx="14" cy="31" r="6" fill="#0f172a" stroke="#fff" strokeWidth="2" />
      <circle cx="49" cy="31" r="6" fill="#0f172a" stroke="#fff" strokeWidth="2" />
    </svg>
  )
}

/** A pressure dial: `f` 1 is full pressure, 0 the lowest. */
export function Dial({ f }: { f: number }) {
  const a = -120 + 240 * Math.max(0, Math.min(1, f))
  return (
    <svg viewBox="0 0 60 60" className="h-full w-full" aria-hidden>
      <circle cx="30" cy="30" r="27" fill="#f8fafc" stroke="#0f172a" strokeWidth="3" />
      <path d="M13 40A20 20 0 0 1 17 15" fill="none" stroke="#ef4444" strokeWidth="6" />
      <path d="M17 15A20 20 0 0 1 43 15" fill="none" stroke="#fbbf24" strokeWidth="6" />
      <path d="M43 15A20 20 0 0 1 47 40" fill="none" stroke="#38bdf8" strokeWidth="6" />
      <path className="am-needle" d="M30 33 27.6 30 30 10l2.4 20Z" fill="#0f172a" stroke="#0f172a" strokeWidth="2" style={{ transform: `rotate(${a}deg)` }} />
      <circle cx="30" cy="30" r="4" fill="#0f172a" />
    </svg>
  )
}

/** A glass of water, clear when fresh. */
export function Glass({ stale }: { stale: boolean }) {
  return (
    <svg viewBox="0 0 40 48" className="h-full w-full" aria-hidden>
      <path d="M7 16h26l-3 28H10z" fill={stale ? '#a16207' : '#38bdf8'} />
      <path d="M4 4h32l-4 41H8z" fill="none" stroke="#fff" strokeWidth="3" strokeLinejoin="round" />
      {stale ? <path d="M14 24h.1M24 30h.1M17 37h.1M27 21h.1" stroke="#422006" strokeWidth="4" strokeLinecap="round" /> : <path d="m26 20 2-4M15 30l3-8" stroke="#e0f2fe" strokeWidth="3" strokeLinecap="round" />}
    </svg>
  )
}

/** A slice of pipe seen end on, so its size shows. */
export function PipeEnd({ size, bad }: { size: number; bad?: boolean }) {
  return (
    <svg viewBox="0 0 60 60" className="h-full w-full" aria-hidden>
      <circle cx="30" cy="30" r={size * 28} fill={bad ? '#ef4444' : '#38bdf8'} stroke="#e2e8f0" strokeWidth={4 + size * 4} />
    </svg>
  )
}
