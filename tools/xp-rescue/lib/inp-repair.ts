/**
 * Last-pass repairs so a converted .inp passes SWMM5's input checks. Each fix is logged in the
 * returned notes so nothing is changed silently.
 */
export function repairINP(inp: string): { inp: string; notes: string[] } {
  const notes: string[] = []
  const lines = inp.split('\n')
  type Sec = { name: string; start: number; end: number }
  const secs: Sec[] = []
  lines.forEach((l, i) => {
    const m = /^\[([A-Z_]+)\]/.exec(l.trim())
    if (m) {
      if (secs.length) secs[secs.length - 1].end = i
      secs.push({ name: m[1], start: i, end: lines.length })
    }
  })
  const sec = (n: string) => secs.find(s => s.name === n)
  const rows = (n: string) => {
    const s = sec(n)
    if (!s) return [] as number[]
    const r: number[] = []
    for (let i = s.start + 1; i < s.end; i++) {
      const t = lines[i].trim()
      if (t && !t.startsWith(';')) r.push(i)
    }
    return r
  }
  const tok = (i: number) => lines[i].trim().split(/\s+/)
  const drop = new Set<number>()
  const adds: Record<number, string[]> = {}

  // 1. Links with an unknown end ('?') cannot be placed: drop them and their cross-section lines.
  const linkSecs = ['CONDUITS', 'WEIRS', 'ORIFICES', 'PUMPS', 'OUTLETS']
  const dropped = new Set<string>()
  for (const s of linkSecs)
    for (const i of rows(s)) {
      const t = tok(i)
      if (t[1] === '?' || t[2] === '?' || t[1] === t[2]) { drop.add(i); dropped.add(t[0]) }
    }
  if (dropped.size) {
    notes.push(`Dropped ${dropped.size} link(s) whose end nodes the .xp file does not give: ${[...dropped].join(', ')}`)
    for (const s of ['XSECTIONS', 'LOSSES', 'VERTICES']) for (const i of rows(s)) if (dropped.has(tok(i)[0])) drop.add(i)
  }

  // 2. Nodes that links use but nobody defined: add them as junctions.
  const nodes = new Set<string>()
  for (const s of ['JUNCTIONS', 'OUTFALLS', 'STORAGE', 'DIVIDERS']) for (const i of rows(s)) nodes.add(tok(i)[0])
  const missing: string[] = []
  for (const s of linkSecs)
    for (const i of rows(s)) {
      if (drop.has(i)) continue
      const t = tok(i)
      for (const n of [t[1], t[2]]) if (!nodes.has(n) && !missing.includes(n)) missing.push(n)
    }
  if (missing.length) {
    const j = sec('JUNCTIONS')
    if (j) adds[j.start + 2] = missing.map(n => `${n.padEnd(16)} 0          10         0          0          0`)
    notes.push(`Added ${missing.length} junction(s) that links connect to but the .xp file never defines: ${missing.join(', ')}`)
  }

  // 3. Closed shapes need a size: zero-size pipes get a 1 ft placeholder.
  let zero = 0
  for (const i of rows('XSECTIONS')) {
    const t = tok(i)
    if (drop.has(i) || ['IRREGULAR', 'CUSTOM', 'DUMMY', 'STREET'].includes(t[1])) continue
    if (!(parseFloat(t[2]) > 0)) {
      t[2] = '1.0'
      lines[i] = `${t[0].padEnd(16)} ${t.slice(1).map(x => x.padEnd(10)).join(' ')}`
      zero++
    }
  }
  if (zero) notes.push(`${zero} cross-section(s) had no size in the .xp file; given a 1 ft placeholder height`)

  // 4. Transects with fewer than 2 stations: switch the links that use them to a placeholder open channel.
  const tr = sec('TRANSECTS')
  if (tr) {
    const bad = new Set<string>()
    let cur = ''
    let stations = 0
    const flush = () => { if (cur && stations < 2) bad.add(cur) }
    for (let i = tr.start + 1; i < tr.end; i++) {
      const t = lines[i].trim().split(/\s+/)
      if (t[0] === 'X1') { flush(); cur = t[1]; stations = 0 }
      else if (t[0] === 'GR') {
        for (let k = 1; k + 1 < t.length; k += 2) if (!(parseFloat(t[k]) === 0 && parseFloat(t[k + 1]) === 0)) stations++
      }
    }
    flush()
    if (bad.size) {
      let inBad = false
      for (let i = tr.start + 1; i < tr.end; i++) {
        const t = lines[i].trim().split(/\s+/)
        if (t[0] === 'NC') {
          const x1 = lines.slice(i, i + 3).find(l => l.trim().startsWith('X1'))
          inBad = !!x1 && bad.has(x1.trim().split(/\s+/)[1])
        }
        if (inBad) drop.add(i)
      }
      let n = 0
      for (const i of rows('XSECTIONS')) {
        const t = tok(i)
        if (t[1] === 'IRREGULAR' && bad.has(t[2])) {
          lines[i] = `${t[0].padEnd(16)} TRAPEZOIDAL  5          20         2          2          1`
          n++
        }
      }
      notes.push(`${bad.size} river cross-section(s) in the .xp file have no station data SWMM can read; ${n} channel(s) use a placeholder 5 ft deep, 20 ft wide trapezoid`)
    }
  }

  // 5. Unit hydrographs need a rain gage: point '*' rows at the first gage, or drop RDII if there is none.
  const gages = rows('RAINGAGES').map(i => tok(i)[0])
  const hy = rows('HYDROGRAPHS')
  if (hy.some(i => tok(i)[1] === '*')) {
    if (gages.length) {
      for (const i of hy) { const t = tok(i); if (t[1] === '*') lines[i] = `${t[0].padEnd(16)} ${gages[0]}` }
      notes.push(`Unit hydrographs had no rain gage; pointed at ${gages[0]}`)
    } else {
      for (const s of ['HYDROGRAPHS', 'RDII']) { const x = sec(s); if (x) for (let i = x.start; i < x.end; i++) drop.add(i) }
      notes.push('Removed RDII unit hydrographs: the model has no rain gage to drive them')
    }
  }

  // 7. Conduits need a length and roughness: use the distance between the end nodes, and n = 0.013.
  const xy = new Map<string, [number, number]>()
  for (const i of rows('COORDINATES')) { const t = tok(i); xy.set(t[0], [parseFloat(t[1]), parseFloat(t[2])]) }
  let fixedLen = 0, fixedN = 0
  for (const i of rows('CONDUITS')) {
    if (drop.has(i)) continue
    const t = tok(i)
    if (!(parseFloat(t[3]) > 0)) {
      const a = xy.get(t[1]), b = xy.get(t[2])
      const d = a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0
      t[3] = (d > 1 ? d : 100).toFixed(2); fixedLen++
    }
    if (!(parseFloat(t[4]) > 0)) { t[4] = '0.0130'; fixedN++ }
    if (fixedLen || fixedN) lines[i] = `${t[0].padEnd(16)} ${t[1].padEnd(16)} ${t[2].padEnd(16)} ${t.slice(3).map(x => x.padEnd(10)).join(' ')}`
  }
  if (fixedLen) notes.push(`${fixedLen} conduit(s) had no length; used the straight-line distance between their nodes (100 ft if unknown)`)
  if (fixedN) notes.push(`${fixedN} conduit(s) had no roughness; used Manning's n = 0.013`)

  // 8. Node depths: a negative maximum depth becomes 0 (SWMM then uses the highest pipe crown), and
  //    an initial depth can't exceed the maximum.
  let depthFix = 0
  for (const s of ['JUNCTIONS', 'STORAGE']) for (const i of rows(s)) {
    const t = tok(i)
    let ch = false
    if (parseFloat(t[2]) < 0) { t[2] = '0'; ch = true }
    if (parseFloat(t[2]) > 0 && parseFloat(t[3]) > parseFloat(t[2])) { t[3] = t[2]; ch = true }
    if (parseFloat(t[2]) === 0 && parseFloat(t[3]) > 0) { t[3] = '0'; ch = true }
    if (ch) { lines[i] = `${t[0].padEnd(16)} ${t.slice(1).map(x => x.padEnd(10)).join(' ')}`; depthFix++ }
  }
  if (depthFix) notes.push(`${depthFix} node(s) had a negative maximum depth or an initial depth above it; reset to 0`)

  // 9. V-notch weirs need a triangular opening.
  const vnotch = new Set(rows('WEIRS').filter(i => tok(i)[3] === 'V-NOTCH').map(i => tok(i)[0]))
  let vn = 0
  for (const i of rows('XSECTIONS')) { const t = tok(i); if (vnotch.has(t[0]) && t[1] !== 'TRIANGULAR') { t[1] = 'TRIANGULAR'; lines[i] = `${t[0].padEnd(16)} ${t.slice(1).map(x => x.padEnd(10)).join(' ')}`; vn++ } }
  if (vn) notes.push(`${vn} V-notch weir(s) given a triangular opening, as SWMM requires`)

  // 11. An outfall can take only one inlet and no outlet link: turn any that break this into junctions.
  {
    const inl = new Map<string, number>(), outl = new Set<string>()
    for (const s of linkSecs) for (const i of rows(s)) if (!drop.has(i)) { const t = tok(i); outl.add(t[1]); inl.set(t[2], (inl.get(t[2]) || 0) + 1) }
    const bad = rows('OUTFALLS').filter(i => { const n = tok(i)[0]; return outl.has(n) || (inl.get(n) || 0) > 1 })
    if (bad.length) {
      const j = sec('JUNCTIONS')
      for (const i of bad) drop.add(i)
      if (j) adds[j.start + 2] = [...(adds[j.start + 2] || []), ...bad.map(i => { const t = tok(i); return `${t[0].padEnd(16)} ${t[1].padEnd(10)} 0          0          0          0` })]
      notes.push(`${bad.length} outfall(s) had more than one inlet or an outlet link; made them junctions: ${bad.map(i => tok(i)[0]).join(', ')}`)
    }
  }

  // 10. Every network needs an outlet: if there is none, make each node with no outgoing link a free outfall.
  if (!rows('OUTFALLS').filter(i => !drop.has(i)).length) {
    const up = new Set<string>(), down = new Map<string, number>()
    for (const s of linkSecs) for (const i of rows(s)) if (!drop.has(i)) { const t = tok(i); up.add(t[1]); down.set(t[2], (down.get(t[2]) || 0) + 1) }
    // SWMM lets an outfall have only one inlet link.
    const ends = rows('JUNCTIONS').filter(i => { const n = tok(i)[0]; return down.get(n) === 1 && !up.has(n) && !drop.has(i) })
    if (ends.length) {
      const names: string[] = []
      for (const i of ends) { const t = tok(i); names.push(t[0]); drop.add(i); adds[i] = [] }
      const outs = ends.map(i => { const t = tok(i); return `${t[0].padEnd(16)} ${t[1].padEnd(10)} FREE                        NO` })
      const o = sec('OUTFALLS')
      if (o) adds[o.start + 2] = [...(adds[o.start + 2] || []), ...outs]
      else { const j = sec('JUNCTIONS')!; adds[j.end - 1] = [...(adds[j.end - 1] || []), '', '[OUTFALLS]', ';;Name           Elevation  Type       Stage Data       Gated    Route To', ...outs] }
      notes.push(`The .xp file has no outfall; made the ${names.length} downstream end node(s) free outfalls: ${names.join(', ')}`)
    }
  }

  // 6. A run needs an end after its start.
  const op = sec('OPTIONS')
  if (op && !rows('OPTIONS').some(i => tok(i)[0] === 'END_DATE')) {
    adds[op.start] = [
      ...(adds[op.start] || []),
      'START_DATE           01/01/2000', 'START_TIME           00:00:00',
      'REPORT_START_DATE    01/01/2000', 'REPORT_START_TIME    00:00:00',
      'END_DATE             01/02/2000', 'END_TIME             00:00:00',
    ]
    notes.push('No simulation dates in the .xp file; set a 24-hour run starting 01/01/2000')
  }

  const out: string[] = []
  lines.forEach((l, i) => { if (!drop.has(i)) out.push(l); if (adds[i]) out.push(...adds[i]) })
  return { inp: out.join('\n'), notes }
}
