/**
 * Hydraulic profile between two nodes, optionally through via nodes:
 * ground, manholes, pipes, water at the shown time, the hydraulic and energy
 * grade lines, the highest water level over the run, another scenario's
 * levels, surcharge and flooding. A crosshair reads values at any distance;
 * the table and CSV/PNG export give the numbers.
 */

import { ArrowLeftRight, Bookmark, BookmarkCheck, BookmarkPlus, ChartLine, ImageDown, Trash2, Rows3, Download, Flag, FlagTriangleRight, Info, MapPin, Maximize2, Minimize2, MousePointerClick, Mountain, MousePointer2, RotateCcw, Table2, X, ZoomIn } from 'lucide-react'
import { flushSync } from 'react-dom'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import type { ProfileLink, ProfileNode, ProfileResponse } from '../../api/client'
import { cn } from '../../lib/cn'
import { downloadText, safeName, toCsv } from '../../lib/exportFiles'
import { setPref, usePref } from '../../lib/prefs'
import { useResolvedTheme } from '../../lib/theme'
import { MapContextMenu, type MenuItem } from '../map/MapContextMenu'
import { Button, Dialog, DialogContent, Tooltip } from '../ui'

type Sel = { object_type: 'node' | 'link'; id: string }

interface ProfileViewerProps {
  profile: ProfileResponse | undefined
  start: string
  end: string
  via?: string[]
  onStartChange: (id: string) => void
  onEndChange: (id: string) => void
  onViaChange?: (via: string[]) => void
  onPickMode: (mode: 'start' | 'end' | null) => void
  pickMode: 'start' | 'end' | null
  /** Node IDs for the start/end search. */
  nodeIds?: string[]
  /** Fill in the end as the outfall downstream of the start. */
  onToOutfall?: () => void
  /** The outfall downstream of a node, for "Profile to outfall from here". */
  outfallOf?: (id: string) => string | null
  /** The node at the top of the branch above a node, for "Profile from the top of this branch". */
  topOfBranch?: (id: string) => string | null
  /** Where saved profiles are kept (the project's path); no saving without it. */
  savedKey?: string | null
  loading?: boolean
  error?: string | null
  /** Fill the parent's height (full-size Profile tab). The parent must be a sized flex item. */
  fill?: boolean
  embedded?: boolean
  timeLabel?: string | null
  onSelect?: (sel: Sel) => void
  onShowOnMap?: (sel: Sel) => void
  onShowInGraphs?: (sel: Sel) => void
  /** The shown scenario's name, for exported figures. */
  scenarioLabel?: string | null
  /** Another scenario's water levels at the same nodes, drawn for comparison. */
  compare?: { label: string; currentLabel?: string; levels: Map<string, { hgl: number | null; max: number | null }> } | null
  /** The distance range zoomed to (null = the whole length), so the map can mark it. */
  onWindowChange?: (window: [number, number] | null) => void
}

const PAD = { top: 34, right: 18, bottom: 40, left: 62 }
/** Room above and below the drawing in an exported figure, for the title and legend. */
const FIG_TOP = 50
const FIG_BOTTOM = 30
const FIG_SIZES = { screen: null, slide: [1600, 900], page: [1400, 760], wide: [2000, 800] } as const
type FigSize = keyof typeof FIG_SIZES
const BAND_ROW = 15
/** Rows of the data band under the drawing; node rows first, then pipe rows. */
const NODE_ROWS = ['Rim', 'Invert'] as const
const PIPE_ROWS = ['Link', 'Size', 'Slope (%)', 'Length', 'Full (%)'] as const
/** Rough text width at the band's font size, to skip values that don't fit. */
const textW = (s: string) => s.length * 5.6 + 6
const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v * 100)}`)

/** "2024-06-01T01:15:00" → "Jun 1, 01:15", the way the time bar shows it. */
function prettyTime(t: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(t)
  if (!m) return t
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]
  return `${month} ${Number(m[3])}, ${m[4]}:${m[5]}`
}

type Palette = Record<
  'bg' | 'grid' | 'axis' | 'text' | 'muted' | 'soil' | 'soilLine' | 'ground' | 'interior' | 'outline' | 'water' | 'hgl' |
  'egl' | 'surcharge' | 'maxHgl' | 'flood' | 'hover' | 'receiving' | 'compare',
  string
>

// Same drawing language as the animated profile on saturday-swmm.com:
// hatched soil, a bold ground line, open manhole shafts, water that fills
// only the pipes and shafts, a dashed grade line, and orange ponding.
const LIGHT: Palette = {
  bg: '#E7ECEE', grid: '#D3DBDF', axis: '#B8C3C8', text: '#18252D', muted: '#4E5E67', soil: '#CFC7B4', soilLine: '#A89C83',
  ground: '#18252D', interior: '#F4F7F8', outline: '#18252D', water: '#2F80C8', hgl: '#0B4F8A', egl: '#0f766e', surcharge: '#C0392B',
  maxHgl: '#8E8169', flood: '#D9861A', hover: '#0B4F8A', receiving: '#2F80C8', compare: '#7c3aed',
}
const DARK: Palette = {
  bg: '#111c23', grid: '#1d2a32', axis: '#2c3b44', text: '#E7ECEE', muted: '#93a3ab', soil: '#2e2a22', soilLine: '#4d4536',
  ground: '#E7ECEE', interior: '#172229', outline: '#C9D3D8', water: '#3B8FE0', hgl: '#9fd0ff', egl: '#5eead4', surcharge: '#ef6b5b',
  maxHgl: '#B9AE98', flood: '#E39A35', hover: '#9fd0ff', receiving: '#3B8FE0', compare: '#c4a4ff',
}

function niceStep(span: number, target = 6) {
  if (!(span > 0)) return 1
  const raw = span / target
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}
function ticks(min: number, max: number, step: number) {
  const out: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toFixed(10)))
  return out
}
/** Tick text with as many decimals as the step needs: 0, 500, 1000 or 0.5, 1.0. */
function tickText(v: number, step: number) {
  const d = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step)))
  return v.toFixed(d)
}
const f = (v: number | null | undefined, d = 2) =>
  v == null || !Number.isFinite(v) ? '—' : (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d)

/** Value of a piecewise-linear node series at distance x. */
function interpNodes(nodes: ProfileNode[], x: number, pick: (n: ProfileNode) => number | null | undefined) {
  for (let i = 0; i + 1 < nodes.length; i++) {
    const a = nodes[i]
    const b = nodes[i + 1]
    if (x >= a.distance - 1e-9 && x <= b.distance + 1e-9) {
      const va = pick(a)
      const vb = pick(b)
      if (va == null || vb == null) return null
      const t = b.distance > a.distance ? (x - a.distance) / (b.distance - a.distance) : 0
      return va + (vb - va) * t
    }
  }
  return null
}
function linkAt(links: ProfileLink[], x: number) {
  return links.find((l) => x >= l.start_distance - 1e-9 && x <= l.end_distance + 1e-9) ?? null
}
const slopePct = (l: ProfileLink) => (l.length > 0 ? ((l.invert_us - l.invert_ds) / l.length) * 100 : null)

export function ProfileViewer({
  profile,
  start,
  end,
  via = [],
  onStartChange,
  onEndChange,
  onViaChange,
  onPickMode,
  pickMode,
  nodeIds = [],
  onToOutfall,
  outfallOf,
  topOfBranch,
  savedKey = null,
  loading,
  error,
  fill = false,
  embedded = false,
  timeLabel,
  onSelect,
  onShowOnMap,
  onShowInGraphs,
  compare = null,
  scenarioLabel = null,
  onWindowChange,
}: ProfileViewerProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const theme = useResolvedTheme()
  // A figure being exported: drawn once at its own size, in the print style.
  const [fig, setFig] = useState<{ w: number; h: number; title: string; sub: string; light: boolean } | null>(null)
  const [figOpen, setFigOpen] = useState(false)
  const [figTitle, setFigTitle] = useState('')
  const [figSize, setFigSize] = useState<FigSize>('slide')
  const [figLight, setFigLight] = useState(true)
  const C = (fig ? fig.light || theme === 'light' : theme === 'light') ? LIGHT : DARK
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(800)
  const [boxHeight, setBoxHeight] = useState(0)
  const [tall, setTall] = useState(false)
  const [showTable, setShowTable] = useState(false)
  const [show, setShow] = useState({ max: true, egl: false, compare: true })
  const [band, setBand] = useState(fill)
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>())
  const [xDomain, setXDomain] = useState<[number, number] | null>(null)
  const [drag, setDrag] = useState<[number, number] | null>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; target: Sel | null } | null>(null)
  const [savedMenu, setSavedMenu] = useState<{ x: number; y: number } | null>(null)
  const savedPref = savedKey ? `profiles:${savedKey}` : 'profiles:'
  const savedRaw = usePref(savedPref, '[]')
  const saved = useMemo<{ name: string; start: string; end: string; via: string[] }[]>(() => {
    try {
      const v = JSON.parse(savedRaw)
      return Array.isArray(v) ? v.filter((s) => s && typeof s.start === 'string' && typeof s.end === 'string') : []
    } catch {
      return []
    }
  }, [savedRaw])
  const writeSaved = (list: typeof saved) => savedKey && setPref(savedPref, JSON.stringify(list))
  const routeName = (a: string, b: string, v: string[]) => `${a} → ${b}${v.length ? ` via ${v.join(', ')}` : ''}`
  const currentSaved = saved.find((s) => s.start === start && s.end === end && (s.via ?? []).join(',') === via.join(','))
  const dragging = useRef(false)
  const windowCb = useRef(onWindowChange)
  windowCb.current = onWindowChange
  const winLo = xDomain?.[0]
  const winHi = xDomain?.[1]
  useEffect(() => {
    windowCb.current?.(winLo != null && winHi != null ? [winLo, winHi] : null)
  }, [winLo, winHi])
  // Closing the profile clears the mark on the map.
  useEffect(() => () => windowCb.current?.(null), [])
  const unit = profile?.length_unit ?? 'm'
  const flowUnit = profile?.flow_unit ?? ''
  const velUnit = unit === 'ft' ? 'ft/s' : 'm/s'
  const g = unit === 'ft' ? 32.174 : 9.80665
  const diaText = (d: number | null | undefined) =>
    d == null ? '' : unit === 'ft' ? `${Math.round(d * 12)} in` : `${Math.round(d * 1000)} mm`

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver((e) => {
      const r = e[0]?.contentRect
      if (r?.width && r.width > 120) setWidth(r.width)
      if (r?.height) setBoxHeight(r.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const pathKey = profile ? `${profile.path_node_ids.join(',')}` : ''
  useEffect(() => {
    setXDomain(null)
    setCursor(null)
  }, [pathKey])

  const screenH = fill ? Math.max(240, Math.floor(boxHeight)) : tall ? 460 : embedded ? 300 : 340
  const svgW = fig ? fig.w : width
  const svgH = fig ? fig.h : screenH
  const height = fig ? fig.h - FIG_TOP - FIG_BOTTOM : screenH
  const drawW = svgW
  const total = Math.max(profile?.total_length ?? 1, 1e-6)
  const [x0, x1] = xDomain ?? [0, total]
  const comparing = Boolean(compare && show.compare)

  const plot = useMemo(() => {
    if (!profile || !profile.nodes.length) return null
    const { nodes, links } = profile
    const nodeById = new Map(nodes.map((n) => [n.id, n]))
    // Energy grade line per link: the head at each end plus v²/2g.
    const eglOf = links.map((l) => {
      const a = nodeById.get(l.from_node)?.hgl
      const b = nodeById.get(l.to_node)?.hgl
      if (l.velocity == null || a == null || b == null) return null
      const hv = (l.velocity * l.velocity) / (2 * g)
      return { us: a + hv, ds: b + hv, hv }
    })
    const vis = (d: number) => d >= x0 - 1e-6 && d <= x1 + 1e-6
    const ys: number[] = []
    for (const n of nodes) {
      if (!vis(n.distance)) continue
      ys.push(n.elevation, n.ground ?? n.elevation)
      if (n.hgl != null) ys.push(n.hgl)
      if (show.max && n.max_hgl != null) ys.push(n.max_hgl)
      const c = comparing ? compare?.levels.get(n.id) : undefined
      if (c?.hgl != null) ys.push(c.hgl)
      if (show.max && c?.max != null) ys.push(c.max)
    }
    links.forEach((l, i) => {
      if (l.end_distance < x0 || l.start_distance > x1) return
      ys.push(l.invert_us, l.invert_ds, l.crown_us ?? l.invert_us, l.crown_ds ?? l.invert_ds)
      const e = eglOf[i]
      if (show.egl && e) ys.push(Math.min(e.us, (nodeById.get(l.from_node)?.ground ?? e.us) + 3), e.ds)
    })
    if (!ys.length) nodes.forEach((n) => ys.push(n.elevation, n.ground ?? n.elevation))
    const lo = Math.min(...ys)
    const hi = Math.max(...ys)
    const pad = Math.max((hi - lo) * 0.1, unit === 'ft' ? 1 : 0.3)
    const yMin = lo - pad * 0.6
    const yMax = hi + pad
    const iw = Math.max(drawW - PAD.left - PAD.right, 60)
    const hasCap = links.some((l) => l.capacity != null)
    const pipeRows = PIPE_ROWS.filter((r) => r !== 'Full (%)' || hasCap)
    const bandH = band ? (NODE_ROWS.length + pipeRows.length) * BAND_ROW + 6 : 0
    // Difference strip: this run's HGL minus the compared run's, per node.
    const deltas = comparing && compare
      ? nodes.map((n) => {
          const c = compare.levels.get(n.id)
          return { d: n.hgl != null && c?.hgl != null ? n.hgl - c.hgl : null, dm: n.max_hgl != null && c?.max != null ? n.max_hgl - c.max : null }
        })
      : null
    const hasDelta = Boolean(deltas?.some((x) => x.d != null || x.dm != null))
    const stripH = hasDelta ? 64 : 0
    const ih = Math.max(height - PAD.top - PAD.bottom - bandH - (stripH ? stripH + 10 : 0), 60)
    const sx = (d: number) => PAD.left + ((d - x0) / Math.max(x1 - x0, 1e-9)) * iw
    const sy = (e: number) => PAD.top + ((yMax - e) / (yMax - yMin || 1)) * ih
    const path = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')
    const cap = (v: number, n: ProfileNode) => Math.min(v, (n.ground ?? n.elevation) + (yMax - yMin) * 0.02)

    const ground = path(nodes.map((n) => [sx(n.distance), sy(n.ground ?? n.elevation)]))
    const soil = `${ground} L${sx(nodes[nodes.length - 1].distance)} ${PAD.top + ih} L${sx(nodes[0].distance)} ${PAD.top + ih} Z`

    const pipes = links.map((l) => {
      const cu = l.crown_us ?? l.invert_us + (l.diameter ?? 0.3)
      const cd = l.crown_ds ?? l.invert_ds + (l.diameter ?? 0.3)
      const a = sx(l.start_distance)
      const b = sx(l.end_distance)
      const n0 = nodeById.get(l.from_node)
      const n1 = nodeById.get(l.to_node)
      const surcharged = n0?.hgl != null && n1?.hgl != null && (n0.hgl > cu + 1e-6 || n1.hgl > cd + 1e-6)
      // Flow direction along the drawing: +1 runs left to right.
      const dir = l.flow != null && Math.abs(l.flow) > 1e-4 ? Math.sign(l.flow) * (l.reversed ? -1 : 1) : 0
      const mid = (a + b) / 2
      const yMid = (sy((l.invert_us + l.invert_ds) / 2) + sy((cu + cd) / 2)) / 2
      const pipeH = sy((l.invert_us + l.invert_ds) / 2) - sy((cu + cd) / 2)
      const arrow = dir && b - a > 26 && pipeH >= 6
        ? `M${mid - 3 * dir} ${yMid - Math.min(3.5, pipeH / 2 - 1)} L${mid + 3 * dir} ${yMid} L${mid - 3 * dir} ${yMid + Math.min(3.5, pipeH / 2 - 1)}`
        : null
      return {
        l, a, b, surcharged, arrow,
        shell: `M${a} ${sy(l.invert_us)} L${b} ${sy(l.invert_ds)} L${b} ${sy(cd)} L${a} ${sy(cu)} Z`,
      }
    })
    const mhW = Math.max(5, Math.min(12, iw / Math.max(nodes.length * 4, 1)))
    const manholes = nodes.map((n) => {
      const gr = n.ground ?? n.elevation
      const cx = sx(n.distance)
      const flooded = (n.flooding ?? 0) > 1e-6 || (n.hgl != null && n.hgl >= gr - 1e-3 && (n.max_depth ?? 0) > 0)
      return { n, cx, w: mhW, x: cx - mhW / 2, yInv: sy(n.elevation), yRim: sy(gr), flooded, outfall: n.node_kind === 'outfall', storage: n.node_kind === 'storage' }
    })
    const withHgl = nodes.filter((n) => n.hgl != null)
    // The grade line can't sit far above the street: cap it just over the rim.
    const hglPts: [number, number][] = withHgl.map((n) => [sx(n.distance), sy(cap(n.hgl!, n))])
    const hgl = hglPts.length > 1 ? path(hglPts) : null
    const bottom = PAD.top + ih
    // One water body under the grade line, clipped to pipes + shafts below.
    const water = hglPts.length > 1
      ? `${path(hglPts)} L${hglPts[hglPts.length - 1][0]} ${bottom} L${hglPts[0][0]} ${bottom} Z`
      : null
    const withMax = nodes.filter((n) => n.max_hgl != null)
    const maxHgl = withMax.length > 1 ? path(withMax.map((n) => [sx(n.distance), sy(n.max_hgl!)])) : null
    const egl = eglOf.some(Boolean)
      ? links
          .map((l, i) => {
            const e = eglOf[i]
            const n0 = nodeById.get(l.from_node)
            const n1 = nodeById.get(l.to_node)
            return e && n0 && n1 ? path([[sx(l.start_distance), sy(cap(e.us, n0))], [sx(l.end_distance), sy(cap(e.ds, n1))]]) : ''
          })
          .join(' ')
      : null
    // The compared scenario's levels, capped like the grade line.
    const cmpLine = (pick: (c: { hgl: number | null; max: number | null }) => number | null) => {
      if (!compare) return null
      const pts = nodes
        .map((n) => {
          const v = pick(compare.levels.get(n.id) ?? { hgl: null, max: null })
          return v == null ? null : ([sx(n.distance), sy(cap(v, n))] as [number, number])
        })
        .filter((p): p is [number, number] => p != null)
      return pts.length > 1 ? path(pts) : null
    }
    let minGap = Infinity
    for (let i = 1; i < manholes.length; i++) minGap = Math.min(minGap, manholes[i].cx - manholes[i - 1].cx)
    const labelEvery = minGap < 18 ? Math.ceil(18 / Math.max(minGap, 1)) : 1
    const xStep = niceStep(x1 - x0, Math.max(3, Math.round(iw / 110)))
    const yStep = niceStep(yMax - yMin, Math.max(3, Math.round(ih / 45)))
    return {
      iw, ih, sx, sy, yMin, yMax, ground, soil, pipes, manholes, hgl, maxHgl, egl, eglOf, water, labelEvery, rotate: minGap < 46, bottom,
      cmpHgl: cmpLine((c) => c.hgl),
      cmpMax: cmpLine((c) => c.max),
      xStep, yStep,
      xTicks: ticks(x0, x1, xStep),
      yTicks: ticks(yMin, yMax, yStep),
      hasResults: withHgl.length > 0,
      // Horizontal units per pixel over vertical units per pixel.
      ve: ((x1 - x0) / iw) / ((yMax - yMin) / ih),
      bandTop: PAD.top + ih + 40 + (stripH ? stripH + 10 : 0),
      strip: (() => {
        if (!hasDelta || !deltas) return null
        const top = PAD.top + ih + 44
        let r = 0
        nodes.forEach((n, i) => {
          if (n.distance < x0 - 1e-6 || n.distance > x1 + 1e-6) return
          const { d, dm } = deltas[i]
          if (d != null) r = Math.max(r, Math.abs(d))
          if (show.max && dm != null) r = Math.max(r, Math.abs(dm))
        })
        r = r > 0 ? niceStep(r, 1) : unit === 'ft' ? 0.5 : 0.1
        const y0 = top + stripH / 2
        const yd = (v: number) => y0 - (v / r) * (stripH / 2 - 3)
        const line = (pick: (k: { d: number | null; dm: number | null }) => number | null) => {
          const pts = nodes.map((n, i) => [n, pick(deltas[i])] as const).filter((p): p is readonly [ProfileNode, number] => p[1] != null)
          return pts.length > 1 ? pts.map(([n, v], i) => `${i ? 'L' : 'M'}${sx(n.distance).toFixed(1)} ${yd(v).toFixed(1)}`).join(' ') : null
        }
        const now = line((k) => k.d)
        const pts = nodes.map((n, i) => [n, deltas[i].d] as const).filter((p): p is readonly [ProfileNode, number] => p[1] != null)
        const area = now && pts.length > 1 ? `${now} L${sx(pts[pts.length - 1][0].distance).toFixed(1)} ${y0} L${sx(pts[0][0].distance).toFixed(1)} ${y0} Z` : null
        return { top, h: stripH, y0, r, now, area, max: line((k) => k.dm) }
      })(),
      deltas,
      bandH,
      pipeRows,
      nodeRoom: manholes.map((m, i) => Math.min(i > 0 ? m.cx - manholes[i - 1].cx : 2 * (m.cx - PAD.left) + 40, i + 1 < manholes.length ? manholes[i + 1].cx - m.cx : 2 * (PAD.left + iw - m.cx) + 40)),
      anySurcharge: pipes.some((p) => p.surcharged),
      anyFlood: manholes.some((m) => m.flooded),
    }
  }, [profile, drawW, height, x0, x1, unit, compare, comparing, show.max, show.egl, g, band])
  const LOWER = '#16a34a'

  const distAt = useCallback(
    (clientX: number) => {
      if (!plot || !wrapRef.current) return null
      const r = wrapRef.current.getBoundingClientRect()
      const t = (clientX - r.left - PAD.left) / plot.iw
      if (t < -0.01 || t > 1.01) return null
      return x0 + Math.min(1, Math.max(0, t)) * (x1 - x0)
    },
    [plot, x0, x1],
  )

  // wheel zoom around the pointer
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const c = distAt(e.clientX)
      if (c == null) return
      e.preventDefault()
      const span = x1 - x0
      const next = Math.min(total, Math.max(total * 0.01, span * (e.deltaY > 0 ? 1.25 : 0.8)))
      if (next >= total) return setXDomain(null)
      const r = (c - x0) / span
      let lo = c - next * r
      let hi = lo + next
      if (lo < 0) [lo, hi] = [0, next]
      if (hi > total) [lo, hi] = [total - next, total]
      setXDomain([lo, hi])
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [distAt, x0, x1, total])

  const readout = useMemo(() => {
    if (cursor == null || !profile || !plot) return null
    const { nodes, links } = profile
    const l = linkAt(links, cursor)
    const t = l && l.end_distance > l.start_distance ? (cursor - l.start_distance) / (l.end_distance - l.start_distance) : 0
    const invert = l ? l.invert_us + (l.invert_ds - l.invert_us) * t : null
    const crown = l ? (l.crown_us ?? l.invert_us) + ((l.crown_ds ?? l.invert_ds) - (l.crown_us ?? l.invert_us)) * t : null
    const ground = interpNodes(nodes, cursor, (n) => n.ground ?? n.elevation)
    const hgl = interpNodes(nodes, cursor, (n) => n.hgl)
    const maxHgl = interpNodes(nodes, cursor, (n) => n.max_hgl)
    const e = l ? plot.eglOf[links.indexOf(l)] : null
    const egl = e ? e.us + (e.ds - e.us) * t : null
    const cmpHgl = compare ? interpNodes(nodes, cursor, (n) => compare.levels.get(n.id)?.hgl ?? null) : null
    const cmpMax = compare ? interpNodes(nodes, cursor, (n) => compare.levels.get(n.id)?.max ?? null) : null
    const near = nodes.reduce((b, n) => (Math.abs(n.distance - cursor) < Math.abs(b.distance - cursor) ? n : b), nodes[0])
    const dHgl = hgl != null && cmpHgl != null ? hgl - cmpHgl : null
    const dMax = maxHgl != null && cmpMax != null ? maxHgl - cmpMax : null
    return { l, invert, crown, ground, hgl, maxHgl, egl, cmpHgl, cmpMax, dHgl, dMax, near }
  }, [cursor, profile, compare, plot])

  // Keep the hovered pipe's row in view in the table.
  const hoverIdx = readout?.l && profile ? profile.links.indexOf(readout.l) : -1
  useEffect(() => {
    const row = showTable && hoverIdx >= 0 ? rowRefs.current.get(hoverIdx) : undefined
    const box = row?.closest<HTMLElement>('[data-profile-table]')
    if (!row || !box) return
    // Scroll only the table, never the page around it.
    const head = 26
    if (row.offsetTop - head < box.scrollTop) box.scrollTop = row.offsetTop - head
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight
  }, [hoverIdx, showTable])

  const exportCsv = () => {
    if (!profile) return
    const rows = [
      ...profile.nodes.map((n) => ['node', n.id, n.node_kind ?? '', n.distance, n.elevation, n.ground, n.hgl, n.max_hgl, n.max_hgl != null && n.ground != null ? n.ground - n.max_hgl : null, '', '', '', '', '', '', '', '']),
      ...profile.links.map((l) => ['link', l.id, l.link_kind ?? '', l.start_distance, l.invert_us, '', '', '', '', l.length, l.diameter, slopePct(l) ?? '', l.flow ?? '', l.velocity ?? '', l.max_flow ?? '', l.capacity != null ? l.capacity * 100 : '', l.max_capacity != null ? l.max_capacity * 100 : '']),
    ]
    downloadText(
      `profile_${safeName(profile.start)}_${safeName(profile.end)}.csv`,
      toCsv(
        ['Type', 'ID', 'Kind', `Distance (${unit})`, `Invert (${unit})`, `Rim (${unit})`, `HGL (${unit})`, `Max HGL (${unit})`, `Freeboard at max (${unit})`, `Length (${unit})`, `Diameter (${unit})`, 'Slope (%)', `Flow (${flowUnit})`, `Velocity (${velUnit})`, `Peak flow (${flowUnit})`, 'Full (%)', 'Max full (%)'],
        rows,
      ),
    )
  }

  const fileBase = profile ? `profile_${safeName(profile.start)}_${safeName(profile.end)}` : 'profile'
  const download = (blob: Blob, name: string) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const toPng = (xml: string, w: number, h: number, scale: number, name: string) => {
    const img = new Image()
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }))
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = w * scale
      c.height = h * scale
      const ctx = c.getContext('2d')!
      ctx.scale(scale, scale)
      ctx.drawImage(img, 0, 0, w, h)
      URL.revokeObjectURL(url)
      c.toBlob((b) => b && download(b, name))
    }
    img.src = url
  }
  /** The drawing as it is on screen. */
  const exportPng = () => {
    const svg = svgRef.current
    if (!svg || !profile) return
    toPng(new XMLSerializer().serializeToString(svg), svg.clientWidth, svg.clientHeight, 2, `${fileBase}.png`)
  }
  const defaultTitle = profile ? `Profile ${profile.start} to ${profile.end}` : 'Profile'
  /** A report-ready figure: title, scenario and time, legend, own size and style. Drawn synchronously, so the screen never shows it. */
  const exportFigure = (fmt: 'png' | 'svg') => {
    if (!profile || !plot) return
    const size = FIG_SIZES[figSize]
    const w = size ? size[0] : width
    const h = size ? size[1] : screenH + FIG_TOP + FIG_BOTTOM
    const subParts = [scenarioLabel, timeLabel && plot.hasResults ? prettyTime(timeLabel) : null, `${profile.total_length.toFixed(unit === 'ft' ? 0 : 1)} ${unit}`]
    setCursor(null)
    flushSync(() => setFig({ w, h, title: figTitle.trim() || defaultTitle, sub: subParts.filter(Boolean).join(' · '), light: figLight }))
    const svg = svgRef.current
    const xml = svg ? new XMLSerializer().serializeToString(svg) : null
    flushSync(() => setFig(null))
    if (!xml) return
    const name = `${safeName(figTitle.trim() || fileBase)}`
    if (fmt === 'svg') download(new Blob([xml], { type: 'image/svg+xml' }), `${name}.svg`)
    else toPng(xml, w, h, 2, `${name}.png`)
    setFigOpen(false)
  }

  /** Zoom to a stretch with a little room either side. */
  const zoomTo = (lo: number, hi: number) => {
    const m = Math.max((hi - lo) * 0.25, total * 0.01)
    const a = Math.max(0, lo - m)
    const b = Math.min(total, hi + m)
    setXDomain(a <= 0 && b >= total ? null : [a, b])
  }

  const menuItems = (target: Sel | null): MenuItem[] => {
    const items: MenuItem[] = []
    if (target && profile) {
      const node = target.object_type === 'node' ? profile.nodes.find((n) => n.id === target.id) : undefined
      const link = target.object_type === 'link' ? profile.links.find((l) => l.id === target.id) : undefined
      items.push({ kind: 'header', label: `${node ? (node.node_kind ?? 'node') : (link?.link_kind ?? 'link')} ${target.id}`.replace(/^./, (c) => c.toUpperCase()) })
      if (onSelect) items.push({ label: 'Select', icon: <MousePointer2 className="h-3.5 w-3.5" />, onSelect: () => onSelect(target) })
      if (onShowOnMap) items.push({ label: 'Show on map', icon: <MapPin className="h-3.5 w-3.5" />, onSelect: () => onShowOnMap(target) })
      if (onShowInGraphs) items.push({ label: 'Show in Graphs', icon: <ChartLine className="h-3.5 w-3.5" />, onSelect: () => onShowInGraphs(target) })
      if (link) items.push({ label: 'Zoom to this link', icon: <ZoomIn className="h-3.5 w-3.5" />, onSelect: () => zoomTo(link.start_distance, link.end_distance) })
      if (node) {
        items.push({ kind: 'separator' })
        items.push({
          label: 'Start the profile here',
          icon: <Flag className="h-3.5 w-3.5" />,
          disabled: node.id === start || node.id === end,
          onSelect: () => {
            onViaChange?.([])
            onStartChange(node.id)
          },
        })
        items.push({
          label: 'End the profile here',
          icon: <FlagTriangleRight className="h-3.5 w-3.5" />,
          disabled: node.id === start || node.id === end,
          onSelect: () => {
            onViaChange?.([])
            onEndChange(node.id)
          },
        })
        const top = topOfBranch?.(node.id)
        if (topOfBranch)
          items.push({
            label: 'Profile from the top of this branch',
            icon: <Mountain className="h-3.5 w-3.5" />,
            disabled: !top || top === node.id,
            onSelect: () => {
              if (!top) return
              onViaChange?.([])
              onStartChange(top)
              onEndChange(node.id)
            },
          })
        const of = outfallOf?.(node.id)
        if (outfallOf)
          items.push({
            label: of ? `Profile from here to ${of}` : 'Profile from here to outfall',
            icon: <Mountain className="h-3.5 w-3.5" />,
            disabled: !of,
            onSelect: () => {
              if (!of) return
              onViaChange?.([])
              onStartChange(node.id)
              onEndChange(of)
            },
          })
      }
      items.push({ kind: 'separator' })
    }
    if (xDomain) items.push({ label: 'Show the whole length', icon: <RotateCcw className="h-3.5 w-3.5" />, onSelect: () => setXDomain(null) })
    items.push({ label: showTable ? 'Hide the table' : 'Show the table', icon: <Table2 className="h-3.5 w-3.5" />, onSelect: () => setShowTable((s) => !s) })
    items.push({ label: 'Download CSV', icon: <Download className="h-3.5 w-3.5" />, onSelect: exportCsv })
    items.push({ label: 'Download PNG', icon: <Download className="h-3.5 w-3.5" />, onSelect: exportPng })
    items.push({ label: 'Export figure…', icon: <ImageDown className="h-3.5 w-3.5" />, onSelect: () => setFigOpen(true) })
    return items
  }
  const savedItems = (): MenuItem[] => {
    const items: MenuItem[] = [{ kind: 'header', label: saved.length ? 'Saved profiles' : 'No saved profiles yet' }]
    for (const sv of saved)
      items.push({
        label: sv.name,
        icon: sv === currentSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />,
        onSelect: () => {
          onViaChange?.(sv.via ?? [])
          onStartChange(sv.start)
          onEndChange(sv.end)
        },
      })
    items.push({ kind: 'separator' })
    if (currentSaved)
      items.push({ label: `Remove “${currentSaved.name}”`, icon: <Trash2 className="h-3.5 w-3.5" />, onSelect: () => writeSaved(saved.filter((x) => x !== currentSaved)) })
    else
      items.push({
        label: 'Save this profile',
        icon: <BookmarkPlus className="h-3.5 w-3.5" />,
        disabled: !profile || !start || !end,
        onSelect: () => writeSaved([...saved, { name: routeName(start, end, via), start, end, via }]),
      })
    return items
  }

  const openMenu = (e: ReactMouseEvent, target: Sel | null) => {
    e.preventDefault()
    e.stopPropagation()
    setCursor(null)
    setMenu({ x: e.clientX, y: e.clientY, target })
  }

  const listId = `${uid}-node-ids`
  const input = 'field h-8 w-28 font-mono text-xs'
  const controls = (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <datalist id={listId}>
        {nodeIds.slice(0, 5000).map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
      <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fg-soft">
        From
        <input value={start} list={listId} onChange={(e) => onStartChange(e.target.value.trim())} className={input} aria-label="Start node" />
      </label>
      {via.map((v, i) => (
        <span key={`${v}-${i}`} className="inline-flex h-7 items-center gap-0.5 rounded-md border border-border bg-elevated px-1.5 font-mono text-[11px] text-fg-soft">
          via {v}
          <button type="button" aria-label={`Remove via ${v}`} className="text-muted hover:text-fg" onClick={() => onViaChange?.(via.filter((_, j) => j !== i))}>
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fg-soft">
        To
        <input value={end} list={listId} onChange={(e) => onEndChange(e.target.value.trim())} className={input} aria-label="End node" />
      </label>
      <Tooltip content="Swap start and end">
        <Button
          size="sm"
          variant="ghost"
          disabled={!start || !end}
          onClick={() => {
            onStartChange(end)
            onEndChange(start)
            onViaChange?.([...via].reverse())
          }}
          aria-label="Swap start and end"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </Button>
      </Tooltip>
      <Tooltip content="Click the start node, then the end node. Shift-click nodes in between to route through them.">
        <Button size="sm" variant={pickMode ? 'primary' : 'outline'} onClick={() => onPickMode(pickMode ? null : 'start')}>
          <MousePointerClick className="h-3.5 w-3.5" /> {pickMode ? `Click the ${pickMode} node…` : 'Pick on map'}
        </Button>
      </Tooltip>
      {onToOutfall && (
        <Tooltip content="End at the outfall downstream of the start node">
          <Button size="sm" variant="outline" disabled={!start} onClick={onToOutfall}>
            To outfall
          </Button>
        </Tooltip>
      )}
      {profile && (
        <span className="ml-1 text-[12px] text-muted">
          {profile.total_length.toFixed(unit === 'ft' ? 0 : 1)} {unit} · {profile.links.length} links
          {profile.links.some((l) => l.reversed) && <span className="text-warning"> · runs against the flow on some links</span>}
        </span>
      )}
      <span className="ml-auto inline-flex items-center gap-0.5">
        {savedKey && (
          <Tooltip content="Saved profiles for this model">
            <Button
              size="sm"
              variant="ghost"
              className={cn(currentSaved && 'text-fg')}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setSavedMenu({ x: r.left, y: r.bottom + 4 })
              }}
              aria-label="Saved profiles"
            >
              {currentSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
              {saved.length > 0 && <span className="tabular-nums">{saved.length}</span>}
            </Button>
          </Tooltip>
        )}
        {xDomain && (
          <Tooltip content="Show the whole length">
            <Button size="sm" variant="ghost" onClick={() => setXDomain(null)} aria-label="Show the whole length">
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
        )}
        <Tooltip content={band ? 'Hide the data band under the drawing' : 'Show pipe and manhole data under the drawing'}>
          <Button size="sm" variant="ghost" className={cn(band && 'bg-fg/[0.08] text-fg')} disabled={!profile} onClick={() => setBand((b) => !b)} aria-label="Data band" aria-pressed={band}>
            <Rows3 className="h-3.5 w-3.5" />
          </Button>
        </Tooltip>
        <Tooltip content={showTable ? 'Hide the table' : 'Show the values in a table'}>
          <Button size="sm" variant="ghost" active={showTable} className={cn(showTable && 'bg-fg/[0.08] text-fg')} disabled={!profile} onClick={() => setShowTable((s) => !s)} aria-label="Table" aria-pressed={showTable}>
            <Table2 className="h-3.5 w-3.5" />
          </Button>
        </Tooltip>
        <Tooltip content="Download the profile as CSV">
          <Button size="sm" variant="ghost" disabled={!profile} onClick={exportCsv}>
            <Download className="h-3.5 w-3.5" /> CSV
          </Button>
        </Tooltip>
        <Tooltip content="Download the drawing as PNG">
          <Button size="sm" variant="ghost" disabled={!profile} onClick={exportPng}>
            <Download className="h-3.5 w-3.5" /> PNG
          </Button>
        </Tooltip>
        <Tooltip content="Export a figure for a report: title, legend, size and print style">
          <Button size="sm" variant="ghost" disabled={!profile} onClick={() => setFigOpen(true)}>
            <ImageDown className="h-3.5 w-3.5" /> Figure
          </Button>
        </Tooltip>
        {!fill && (
          <Tooltip content={tall ? 'Smaller' : 'Taller'}>
            <Button size="sm" variant="ghost" onClick={() => setTall((t) => !t)} aria-label={tall ? 'Make the drawing smaller' : 'Make the drawing taller'}>
              {tall ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </Button>
          </Tooltip>
        )}
      </span>
    </div>
  )

  const swatch = (color: string, kind: 'fill' | 'line' | 'dash' | 'dot') => (
    <svg width="16" height="8" aria-hidden>
      {kind === 'fill' ? <rect width="16" height="8" rx="1.5" fill={color} /> : <line x1="0" y1="4" x2="16" y2="4" stroke={color} strokeWidth="2" strokeDasharray={kind === 'dash' ? '5 3' : kind === 'dot' ? '2 2' : undefined} />}
    </svg>
  )
  const legendItem = (color: string, label: string, kind: 'fill' | 'line' | 'dash' | 'dot' = 'line') => (
    <span key={label} className="inline-flex items-center gap-1">
      {swatch(color, kind)}
      {label}
    </span>
  )
  /** A legend entry that turns its line on and off. */
  const legendToggle = (key: keyof typeof show, color: string, label: string, kind: 'line' | 'dash' | 'dot', hint: string) => (
    <Tooltip key={key} content={hint}>
      <button
        type="button"
        aria-pressed={show[key]}
        onClick={() => setShow((s) => ({ ...s, [key]: !s[key] }))}
        className={cn('inline-flex items-center gap-1 rounded px-1 -mx-1 hover:bg-fg/[0.06] hover:text-fg', !show[key] && 'opacity-45 line-through')}
      >
        {swatch(color, kind)}
        {label}
      </button>
    </Tooltip>
  )

  const shortCmp = compare?.label ?? ''
  const row = (label: ReactNode, value: ReactNode, cls?: string) => (
    <>
      <dt className={cn('min-w-0 truncate', cls)}>{label}</dt>
      <dd className="m-0 whitespace-nowrap text-right text-fg-soft">{value}</dd>
    </>
  )

  const legendEntries: { color: string; label: string; kind: 'fill' | 'line' | 'dash' | 'dot' }[] = plot
    ? [
        { color: C.ground, label: 'Ground', kind: 'line' as const },
        ...(plot.hasResults ? [{ color: C.water, label: 'Water', kind: 'fill' as const }] : []),
        ...(plot.hasResults ? [{ color: C.hgl, label: compare?.currentLabel ? `HGL · ${compare.currentLabel}` : 'HGL', kind: 'dash' as const }] : []),
        ...(comparing && plot.cmpHgl ? [{ color: C.compare, label: `HGL · ${compare?.label}`, kind: 'line' as const }] : []),
        ...(show.max && plot.maxHgl ? [{ color: C.maxHgl, label: 'Max HGL', kind: 'dot' as const }] : []),
        ...(show.egl && plot.egl ? [{ color: C.egl, label: 'EGL', kind: 'dash' as const }] : []),
        ...(plot.anySurcharge ? [{ color: C.surcharge, label: 'Surcharged', kind: 'line' as const }] : []),
        ...(plot.anyFlood ? [{ color: C.flood, label: 'Flooding', kind: 'fill' as const }] : []),
      ]
    : []

  const empty = !profile && !loading && !error

  const chart = (
    <div ref={wrapRef} className={cn('relative w-full select-none', fill && 'min-h-0 flex-1')}>
      {error && (
        <div className="rounded-[var(--radius-panel)] border border-danger/40 bg-danger-bg/40 px-4 py-3 text-[13px] text-danger">{error}</div>
      )}
      {loading && !profile && !error && <p className="m-0 py-3 text-[13px] text-muted">Loading…</p>}
      {empty && (
        <div className="flex flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
          <Mountain className="h-6 w-6 text-ic-results" aria-hidden />
          <p className="m-0 text-[13px] text-muted">Pick a start and end node to draw the profile, or right-click a node on the map.</p>
          <Button size="sm" variant="primary" onClick={() => onPickMode('start')}>
            <MousePointerClick className="h-3.5 w-3.5" /> Pick on map
          </Button>
        </div>
      )}
      {plot && profile && (
        <svg
          ref={svgRef}
          width={svgW}
          height={svgH}
          className="absolute inset-x-0 top-0 block max-w-full"
          style={fill ? undefined : { position: 'static' }}
          xmlns="http://www.w3.org/2000/svg"
          role="img"
          aria-label={`Profile from ${profile.start} to ${profile.end}`}
          fontFamily="ui-sans-serif, system-ui, sans-serif"
          onContextMenu={(e) => openMenu(e, null)}
          onMouseDown={(e) => {
            if (e.button !== 0 || (e.target as Element).closest?.('[data-el]')) return
            const d = distAt(e.clientX)
            if (d == null) return
            dragging.current = true
            setDrag([d, d])
          }}
          onMouseMove={(e) => {
            if (menu) return
            const d = distAt(e.clientX)
            setCursor(d)
            if (dragging.current && d != null) setDrag((gg) => (gg ? [gg[0], d] : gg))
          }}
          onMouseUp={() => {
            if (!dragging.current) return
            dragging.current = false
            if (drag && Math.abs(drag[1] - drag[0]) > total * 0.01) setXDomain([Math.min(...drag), Math.max(...drag)])
            setDrag(null)
          }}
          onMouseLeave={() => {
            dragging.current = false
            setDrag(null)
            setCursor(null)
          }}
          onDoubleClick={() => setXDomain(null)}
        >
          <defs>
            <clipPath id={`${uid}-clip`}>
              <rect x={PAD.left} y={PAD.top} width={plot.iw} height={plot.ih} />
            </clipPath>
            <clipPath id={`${uid}-conduits`}>
              {plot.pipes.map((p) => (
                <path key={p.l.id} d={p.shell} />
              ))}
              {plot.manholes.map((m) =>
                m.outfall ? null : <rect key={m.n.id} x={m.x} y={m.yRim - plot.ih} width={m.w} height={Math.max(m.yInv - m.yRim, 1) + plot.ih} />,
              )}
            </clipPath>
            <pattern id={`${uid}-soil`} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="12" height="12" fill={C.soil} />
              <line x1="0" y1="0" x2="0" y2="12" stroke={C.soilLine} strokeWidth="2" />
            </pattern>
          </defs>
          <rect x="0" y="0" width={svgW} height={svgH} fill={fig ? (fig.light ? '#ffffff' : C.bg) : C.bg} />
          {fig && (
            <g>
              <text x={PAD.left} y={24} fill={C.text} fontSize="17" fontWeight="650">
                {fig.title}
              </text>
              {fig.sub && (
                <text x={PAD.left} y={42} fill={C.muted} fontSize="11.5">
                  {fig.sub}
                </text>
              )}
            </g>
          )}
          <g transform={fig ? `translate(0 ${FIG_TOP})` : undefined}>
          {plot.yTicks.map((v) => (
            <g key={`y${v}`}>
              <line x1={PAD.left} x2={PAD.left + plot.iw} y1={plot.sy(v)} y2={plot.sy(v)} stroke={C.grid} strokeWidth="0.75" />
              <text x={PAD.left - 7} y={plot.sy(v)} textAnchor="end" dominantBaseline="middle" fill={C.muted} fontSize="10">
                {tickText(v, plot.yStep)}
              </text>
            </g>
          ))}
          {plot.xTicks.map((v) => (
            <g key={`x${v}`}>
              <line x1={plot.sx(v)} x2={plot.sx(v)} y1={PAD.top + plot.ih} y2={PAD.top + plot.ih + 4} stroke={C.axis} />
              <text x={plot.sx(v)} y={PAD.top + plot.ih + 14} textAnchor="middle" fill={C.muted} fontSize="10">
                {tickText(v, plot.xStep)}
              </text>
            </g>
          ))}
          <text x={14} y={PAD.top + plot.ih / 2} transform={`rotate(-90 14 ${PAD.top + plot.ih / 2})`} textAnchor="middle" fill={C.muted} fontSize="10.5">
            Elevation ({unit})
          </text>
          <text x={PAD.left + plot.iw / 2} y={PAD.top + plot.ih + 32} textAnchor="middle" fill={C.muted} fontSize="10.5">
            Distance ({unit})
          </text>

          <g clipPath={`url(#${uid}-clip)`}>
            <path d={plot.soil} fill={`url(#${uid}-soil)`} opacity="0.6" />
            {/* empty conduit interiors, cut out of the soil */}
            {plot.pipes.map((p) => (
              <path key={`bg${p.l.id}`} d={p.shell} fill={C.interior} />
            ))}
            {plot.manholes.map((m) =>
              m.outfall ? null : (
                <rect key={`bg${m.n.id}`} x={m.x} y={m.yRim} width={m.w} height={Math.max(m.yInv - m.yRim, 1)} fill={C.interior} />
              ),
            )}
            {/* water: one body under the grade line, only inside pipes and shafts */}
            {plot.water && (
              <path d={plot.water} fill={C.water} opacity="0.88" clipPath={`url(#${uid}-conduits)`} pointerEvents="none" />
            )}
            {/* receiving water past the outfall */}
            {plot.manholes.length > 0 && plot.manholes[plot.manholes.length - 1].outfall && (() => {
              const o = plot.manholes[plot.manholes.length - 1]
              const top = plot.hgl ? Math.min(o.yInv - 2, o.yRim) : o.yInv - 2
              return <rect x={o.cx} y={top} width={Math.max(PAD.left + plot.iw - o.cx, 0)} height={Math.max(plot.bottom - top, 0)} fill={C.receiving} opacity="0.3" />
            })()}
            {/* pipe outlines, drawn over the water */}
            {plot.pipes.map((p) => (
              <g
                key={p.l.id}
                data-el="link"
                style={{ cursor: onSelect ? 'pointer' : undefined }}
                onClick={() => onSelect?.({ object_type: 'link', id: p.l.id })}
                onContextMenu={(e) => openMenu(e, { object_type: 'link', id: p.l.id })}
              >
                <path d={p.shell} fill="transparent" stroke={p.surcharged ? C.surcharge : C.outline} strokeWidth={p.surcharged ? 2 : 1.6} strokeLinejoin="round" />
                <title>{p.l.id}{p.surcharged ? ' (surcharged)' : ''}</title>
              </g>
            ))}
            {/* flow direction at the shown time */}
            {plot.pipes.map((p) => p.arrow && <path key={`fd${p.l.id}`} d={p.arrow} stroke={C.ground} strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" pointerEvents="none" />)}
            <path d={plot.ground} stroke={C.ground} strokeWidth="2.5" fill="none" strokeLinejoin="round" />
            {plot.manholes.map((m) => (
              <g
                key={m.n.id}
                data-el="node"
                style={{ cursor: onSelect ? 'pointer' : undefined }}
                onClick={() => onSelect?.({ object_type: 'node', id: m.n.id })}
                onContextMenu={(e) => openMenu(e, { object_type: 'node', id: m.n.id })}
              >
                {m.outfall ? (
                  <path d={`M${m.cx} ${m.yInv - 16} V${m.yInv + 5} M${m.cx - 5} ${m.yInv + 5} H${m.cx + 9}`} stroke={C.outline} strokeWidth="2.5" fill="none" />
                ) : (
                  <>
                    <rect x={m.x} y={m.yRim} width={m.w} height={Math.max(m.yInv - m.yRim + 3, 1)} fill="transparent" />
                    <path d={`M${m.x} ${m.yRim} V${m.yInv + 3} H${m.x + m.w} V${m.yRim}`} stroke={m.storage ? C.maxHgl : C.outline} strokeWidth="1.6" fill="none" />
                    <path d={`M${m.x - 3} ${m.yRim} H${m.x + m.w + 3}`} stroke={C.outline} strokeWidth="2.5" />
                  </>
                )}
                {m.flooded && (
                  <g pointerEvents="none">
                    <path d={`M${m.cx - m.w * 3} ${m.yRim + 1.5} Q${m.cx} ${m.yRim - 7} ${m.cx + m.w * 3} ${m.yRim + 2.5} Z`} fill={C.flood} opacity="0.92" />
                    <title>Flooding at {m.n.id}</title>
                  </g>
                )}
              </g>
            ))}
            {show.max && plot.maxHgl && <path d={plot.maxHgl} stroke={C.maxHgl} strokeWidth="1.4" strokeDasharray="2 3" fill="none" pointerEvents="none" />}
            {comparing && show.max && plot.cmpMax && <path d={plot.cmpMax} stroke={C.compare} strokeWidth="1.3" strokeDasharray="2 3" strokeOpacity="0.8" fill="none" pointerEvents="none" />}
            {comparing && plot.cmpHgl && <path d={plot.cmpHgl} stroke={C.compare} strokeWidth="2.2" fill="none" pointerEvents="none" />}
            {show.egl && plot.egl && <path d={plot.egl} stroke={C.egl} strokeWidth="1.6" strokeDasharray="10 3 2 3" fill="none" pointerEvents="none" />}
            {plot.hgl && <path d={plot.hgl} stroke={C.hgl} strokeWidth="2" strokeDasharray="7 5" fill="none" pointerEvents="none" />}
            {drag && (
              <rect x={plot.sx(Math.min(...drag))} y={PAD.top} width={Math.abs(plot.sx(drag[1]) - plot.sx(drag[0]))} height={plot.ih} fill={C.hover} opacity="0.12" />
            )}
            {cursor != null && !drag && <line x1={plot.sx(cursor)} x2={plot.sx(cursor)} y1={PAD.top} y2={PAD.top + plot.ih} stroke={C.hover} strokeWidth="1" strokeDasharray="3 3" pointerEvents="none" />}
          </g>
          <path d={`M${PAD.left} ${PAD.top} V${PAD.top + plot.ih} H${PAD.left + plot.iw}`} fill="none" stroke={C.axis} />
          {plot.strip && (() => {
            const st = plot.strip
            return (
              <g pointerEvents="none">
                <clipPath id={`${uid}-strip`}>
                  <rect x={PAD.left} y={st.top} width={plot.iw} height={st.h} />
                </clipPath>
                <clipPath id={`${uid}-up`}>
                  <rect x={PAD.left} y={st.top} width={plot.iw} height={st.y0 - st.top} />
                </clipPath>
                <clipPath id={`${uid}-down`}>
                  <rect x={PAD.left} y={st.y0} width={plot.iw} height={st.top + st.h - st.y0} />
                </clipPath>
                <rect x={PAD.left} y={st.top} width={plot.iw} height={st.h} fill="none" stroke={C.grid} />
                <line x1={PAD.left} x2={PAD.left + plot.iw} y1={st.y0} y2={st.y0} stroke={C.axis} />
                <text x={PAD.left - 7} y={st.top + 6} textAnchor="end" dominantBaseline="middle" fill={C.muted} fontSize="9.5">+{st.r}</text>
                <text x={PAD.left - 7} y={st.y0} textAnchor="end" dominantBaseline="middle" fill={C.muted} fontSize="9.5">Δ HGL</text>
                <text x={PAD.left - 7} y={st.top + st.h - 6} textAnchor="end" dominantBaseline="middle" fill={C.muted} fontSize="9.5">−{st.r}</text>
                <g clipPath={`url(#${uid}-strip)`}>
                  {st.area && <path d={st.area} fill={C.surcharge} opacity="0.35" clipPath={`url(#${uid}-up)`} />}
                  {st.area && <path d={st.area} fill={LOWER} opacity="0.35" clipPath={`url(#${uid}-down)`} />}
                  {st.now && <path d={st.now} stroke={C.text} strokeWidth="1.3" fill="none" />}
                  {show.max && st.max && <path d={st.max} stroke={C.maxHgl} strokeWidth="1.3" strokeDasharray="2 3" fill="none" />}
                  {cursor != null && <line x1={plot.sx(cursor)} x2={plot.sx(cursor)} y1={st.top} y2={st.top + st.h} stroke={C.hover} strokeDasharray="3 3" />}
                </g>
                <text x={PAD.left + 6} y={st.top + 11} fill={C.muted} fontSize="9.5">
                  Δ = {compare?.currentLabel ?? 'this run'} − {compare?.label} ({unit}). Green is lower.
                </text>
              </g>
            )
          })()}
          {band && plot.bandH > 0 && (() => {
            const top = plot.bandTop
            const rows = [...NODE_ROWS, ...plot.pipeRows]
            const yOf = (r: number) => top + r * BAND_ROW
            const cur = readout?.l ? profile.links.indexOf(readout.l) : -1
            const pipeTop = yOf(NODE_ROWS.length)
            return (
              <g fontSize="9.5" pointerEvents="none">
                <clipPath id={`${uid}-band`}>
                  <rect x={PAD.left} y={top} width={plot.iw} height={plot.bandH} />
                </clipPath>
                {rows.map((r, i) => (
                  <g key={r}>
                    <line x1={PAD.left} x2={PAD.left + plot.iw} y1={yOf(i)} y2={yOf(i)} stroke={C.grid} />
                    <text x={PAD.left - 7} y={yOf(i) + BAND_ROW / 2} textAnchor="end" dominantBaseline="middle" fill={C.muted}>
                      {r}
                    </text>
                  </g>
                ))}
                <line x1={PAD.left} x2={PAD.left + plot.iw} y1={yOf(rows.length)} y2={yOf(rows.length)} stroke={C.grid} />
                <g clipPath={`url(#${uid}-band)`}>
                  {cur >= 0 && (
                    <rect x={plot.pipes[cur].a} y={pipeTop} width={plot.pipes[cur].b - plot.pipes[cur].a} height={plot.pipeRows.length * BAND_ROW} fill={C.hover} opacity="0.1" />
                  )}
                  {plot.manholes.map((m, i) => {
                    if (m.cx < PAD.left - 40 || m.cx > PAD.left + plot.iw + 40) return null
                    const room = plot.nodeRoom[i]
                    const vals = [f(m.n.ground), f(m.n.elevation)]
                    return (
                      <g key={`bn${m.n.id}`}>
                        <line x1={m.cx} x2={m.cx} y1={pipeTop} y2={yOf(rows.length)} stroke={C.grid} />
                        {vals.map((v, r) =>
                          textW(v) < room ? (
                            <text
                              key={r}
                              x={m.cx - textW(v) / 2 < PAD.left ? PAD.left + 2 : m.cx + textW(v) / 2 > PAD.left + plot.iw ? PAD.left + plot.iw - 2 : m.cx}
                              y={yOf(r) + BAND_ROW / 2}
                              textAnchor={m.cx - textW(v) / 2 < PAD.left ? 'start' : m.cx + textW(v) / 2 > PAD.left + plot.iw ? 'end' : 'middle'}
                              dominantBaseline="middle"
                              fill={C.text}
                            >
                              {v}
                            </text>
                          ) : null,
                        )}
                      </g>
                    )
                  })}
                  {plot.pipes.map((p) => {
                    const w = p.b - p.a
                    if (p.b < PAD.left || p.a > PAD.left + plot.iw) return null
                    const l = p.l
                    const s0 = slopePct(l)
                    const cells: Record<string, string> = {
                      Link: l.id,
                      Size: diaText(l.diameter),
                      'Slope (%)': s0 == null ? '—' : s0.toFixed(2),
                      Length: l.length.toFixed(unit === 'ft' ? 0 : 1),
                      'Full (%)': pct(l.capacity),
                    }
                    const cap = l.capacity
                    const heat = cap == null ? null : cap >= 0.999 ? [C.surcharge, 0.4] : cap >= 0.8 ? [C.flood, 0.35] : cap >= 0.5 ? [C.flood, 0.15] : null
                    const mx = (Math.max(p.a, PAD.left) + Math.min(p.b, PAD.left + plot.iw)) / 2
                    return (
                      <g key={`bp${l.id}`}>
                        {plot.pipeRows.map((r, k) => {
                          const y = yOf(NODE_ROWS.length + k)
                          const txt = cells[r]
                          return (
                            <g key={r}>
                              {r === 'Full (%)' && heat && <rect x={p.a + 0.5} y={y + 1} width={Math.max(w - 1, 0)} height={BAND_ROW - 2} fill={heat[0] as string} opacity={heat[1] as number} />}
                              {textW(txt) < Math.min(w, p.b - PAD.left, PAD.left + plot.iw - p.a) && (
                                <text x={mx} y={y + BAND_ROW / 2} textAnchor="middle" dominantBaseline="middle" fill={r === 'Link' ? C.text : C.muted} fontFamily={r === 'Link' ? 'ui-monospace, monospace' : undefined}>
                                  {txt}
                                </text>
                              )}
                            </g>
                          )
                        })}
                      </g>
                    )
                  })}
                </g>
              </g>
            )
          })()}
          {/* node labels: on leader lines above each rim when there is room, else along the top */}
          {plot.manholes.map((m, i) => {
            if (!(i % plot.labelEvery === 0 || i === plot.manholes.length - 1)) return null
            if (m.cx < PAD.left - 1 || m.cx > PAD.left + plot.iw + 1) return null
            if (!plot.rotate) {
              const y0 = Math.max(m.yRim - 6, PAD.top + 14)
              const y1 = Math.max(y0 - 14, PAD.top + 2)
              return (
                <g key={`l${m.n.id}`} pointerEvents="none">
                  <line x1={m.cx} y1={y0} x2={m.cx} y2={y1} stroke={C.text} strokeWidth="1" />
                  <text x={m.cx} y={y1 - 4} fill={C.text} fontSize="11" fontWeight="600" textAnchor="middle">
                    {m.n.id}
                  </text>
                </g>
              )
            }
            return (
              <text key={`l${m.n.id}`} x={m.cx} y={PAD.top - 6} fill={C.text} fontSize="9.5" fontWeight="600" textAnchor="start" transform={`rotate(-35 ${m.cx} ${PAD.top - 6})`}>
                {m.n.id}
              </text>
            )
          })}
          {timeLabel && plot.hasResults && !fig && (
            <text x={PAD.left + plot.iw - 6} y={PAD.top + 16} textAnchor="end" fill={C.text} fontSize="13" fontWeight="650">
              {prettyTime(timeLabel)}
            </text>
          )}
          {!plot.hasResults && (
            <text x={PAD.left + 8} y={PAD.top + 16} fill={C.muted} fontSize="10.5">
              No results yet. Run the model to see water levels.
            </text>
          )}
          <text x={PAD.left + plot.iw} y={PAD.top + plot.ih + 32} textAnchor="end" fill={C.muted} fontSize="10">
            V.E. {plot.ve >= 10 ? Math.round(plot.ve) : plot.ve.toFixed(1)}×
          </text>
          </g>
          {fig && (() => {
            let x = PAD.left
            const y = svgH - 12
            return legendEntries.map((e) => {
              const gx = x
              x += 26 + e.label.length * 6.2 + 14
              return (
                <g key={e.label} transform={`translate(${gx} ${y})`}>
                  {e.kind === 'fill' ? (
                    <rect x="0" y="-5" width="18" height="9" rx="1.5" fill={e.color} />
                  ) : (
                    <line x1="0" y1="0" x2="18" y2="0" stroke={e.color} strokeWidth="2" strokeDasharray={e.kind === 'dash' ? '5 3' : e.kind === 'dot' ? '2 2' : undefined} />
                  )}
                  <text x="24" y="0" dominantBaseline="middle" fill={C.text} fontSize="11">
                    {e.label}
                  </text>
                </g>
              )
            })
          })()}
        </svg>
      )}
      {/* Without fill the svg sits in the flow; with fill it is absolute, so the box needs no height of its own. */}

      {readout && plot && cursor != null && (
        <div
          className="pointer-events-none absolute z-10 w-60 rounded-lg border border-border bg-elevated/95 px-2.5 py-2 text-[11px] shadow-[var(--shadow-panel)] backdrop-blur"
          style={{ left: plot.sx(cursor) + 252 > width ? plot.sx(cursor) - 252 : plot.sx(cursor) + 12, top: PAD.top + 6 }}
        >
          <div className="mb-1 flex items-baseline justify-between gap-2 font-medium text-fg">
            <span>
              {readout.l ? <span className="font-mono">{readout.l.id}</span> : <span className="font-mono">{readout.near.id}</span>}
              <span className="ml-1.5 font-normal text-muted">at {cursor.toFixed(unit === 'ft' ? 0 : 1)} {unit}</span>
            </span>
            <span className="text-[10px] font-normal text-muted">elevations in {unit}</span>
          </div>
          <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 tabular-nums text-muted">
            {readout.l && row('Size · slope', `${diaText(readout.l.diameter)}${readout.l.shape && readout.l.shape !== 'CIRCULAR' ? ` ${readout.l.shape.toLowerCase()}` : ''} · ${slopePct(readout.l) != null ? `${slopePct(readout.l)!.toFixed(2)} %` : '—'}`)}
            {row('Ground', f(readout.ground))}
            {row('Invert', f(readout.invert))}
            {readout.ground != null && readout.crown != null && row('Cover', f(readout.ground - readout.crown))}
            {readout.hgl != null && row(<span style={{ color: C.hgl }}>HGL</span>, f(readout.hgl))}
            {readout.hgl != null && readout.invert != null && row('Depth', f(readout.hgl - readout.invert))}
            {show.egl && readout.egl != null && row(<span style={{ color: C.egl }}>EGL</span>, f(readout.egl))}
            {show.max && readout.maxHgl != null && row(<span style={{ color: C.maxHgl }}>Max HGL</span>, f(readout.maxHgl))}
            {comparing && readout.cmpHgl != null && row(<span style={{ color: C.compare }} title={shortCmp}>HGL · {shortCmp}</span>, f(readout.cmpHgl))}
            {comparing && show.max && readout.cmpMax != null && row(<span style={{ color: C.compare }} title={shortCmp}>Max · {shortCmp}</span>, f(readout.cmpMax))}
            {comparing && readout.dHgl != null && row('Δ HGL', <span style={{ color: readout.dHgl < -0.005 ? LOWER : readout.dHgl > 0.005 ? C.surcharge : undefined }}>{readout.dHgl > 0 ? '+' : ''}{f(readout.dHgl)}</span>)}
            {comparing && show.max && readout.dMax != null && row('Δ max HGL', <span style={{ color: readout.dMax < -0.005 ? LOWER : readout.dMax > 0.005 ? C.surcharge : undefined }}>{readout.dMax > 0 ? '+' : ''}{f(readout.dMax)}</span>)}
            {readout.l?.flow != null && row('Flow', `${f(readout.l.flow, 2)} ${flowUnit}`)}
            {readout.l?.velocity != null && row('Velocity', `${f(readout.l.velocity, 2)} ${velUnit}`)}
            {readout.l?.max_flow != null && row('Peak flow', `${f(readout.l.max_flow, 2)} ${flowUnit}`)}
            {readout.l?.capacity != null && row('Full', `${pct(readout.l.capacity)} %${readout.l.max_capacity != null ? ` · max ${pct(readout.l.max_capacity)} %` : ''}`)}
          </dl>
        </div>
      )}
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menuItems(menu.target)} onClose={() => setMenu(null)} />}
      {savedMenu && <MapContextMenu x={savedMenu.x} y={savedMenu.y} items={savedItems()} onClose={() => setSavedMenu(null)} />}
    </div>
  )

  const legend = plot && profile && (
    <div className="mt-1.5 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
      {legendItem(C.ground, 'Ground')}
      {plot.hasResults && legendItem(C.water, 'Water', 'fill')}
      {plot.hasResults && legendItem(C.hgl, compare?.currentLabel ? `HGL · ${compare.currentLabel}` : 'HGL', 'dash')}
      {compare && (plot.cmpHgl || plot.cmpMax) && legendToggle('compare', C.compare, `HGL · ${shortCmp}`, 'line', `The water level in ${shortCmp} at the same time`)}
      {plot.maxHgl && legendToggle('max', C.maxHgl, 'Max HGL', 'dot', 'The highest water level over the run')}
      {plot.egl && legendToggle('egl', C.egl, 'EGL', 'dash', 'Energy grade line: the HGL plus the velocity head v²/2g')}
      {plot.anySurcharge && legendItem(C.surcharge, 'Surcharged')}
      {plot.anyFlood && legendItem(C.flood, 'Flooding', 'fill')}
      <Tooltip content="Scroll or drag to zoom, double-click to reset. Click a pipe or manhole to select it; right-click for more.">
        <span className="ml-auto inline-flex cursor-help items-center gap-1" tabIndex={0}>
          <Info className="h-3.5 w-3.5" aria-hidden /> <span className="sr-only">How to use the profile</span>
        </span>
      </Tooltip>
    </div>
  )

  const hoverRow = readout?.l && profile ? profile.links.indexOf(readout.l) : -1
  const table = showTable && profile && (
    <div data-profile-table className={cn('relative mt-2 overflow-auto rounded-lg border border-border', fill ? 'max-h-[32%] shrink-0' : 'max-h-64')}>
      <table className="w-full text-[11px] tabular-nums">
        <thead className="sticky top-0 bg-elevated text-left text-muted">
          <tr>
            {['Node', `Distance (${unit})`, `Invert (${unit})`, `Rim (${unit})`, `HGL (${unit})`, `Max HGL (${unit})`, `Freeboard at max (${unit})`, 'Next link', 'Size', 'Slope (%)', `Flow (${flowUnit})`, `Peak flow (${flowUnit})`, 'Full (%)', 'Max full (%)', ...(comparing ? [`Δ HGL (${unit})`, `Δ max HGL (${unit})`] : [])].map((h) => (
              <th key={h} className="whitespace-nowrap px-2 py-1 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {profile.nodes.map((n, i) => {
            const l = profile.links[i]
            const fb = n.max_hgl != null && n.ground != null ? n.ground - n.max_hgl : null
            return (
              <tr
                key={n.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(i, el)
                  else rowRefs.current.delete(i)
                }}
                className={cn('cursor-pointer border-t border-border/50 hover:bg-fg/[0.04]', hoverRow === i && 'bg-accent/10')}
                onMouseEnter={() => l && setCursor((l.start_distance + l.end_distance) / 2)}
                onMouseLeave={() => setCursor(null)}
                onClick={(e) => {
                  if ((e.target as Element).closest('button')) return
                  if (l) zoomTo(l.start_distance, l.end_distance)
                }}
                title={l ? `Click to zoom to ${l.id}` : undefined}
              >
                <td className="px-2 py-1 font-mono">
                  <button type="button" className="text-accent-soft hover:underline" onClick={() => onSelect?.({ object_type: 'node', id: n.id })}>
                    {n.id}
                  </button>
                </td>
                <td className="px-2 py-1">{f(n.distance, 1)}</td>
                <td className="px-2 py-1">{f(n.elevation)}</td>
                <td className="px-2 py-1">{f(n.ground)}</td>
                <td className="px-2 py-1">{f(n.hgl)}</td>
                <td className="px-2 py-1">{f(n.max_hgl)}</td>
                <td className={cn('px-2 py-1', fb != null && fb < 0.001 && n.node_kind !== 'outfall' && 'text-danger')}>{f(fb)}</td>
                <td className="px-2 py-1 font-mono">
                  {l && (
                    <button type="button" className="text-accent-soft hover:underline" onClick={() => onSelect?.({ object_type: 'link', id: l.id })}>
                      {l.id}
                    </button>
                  )}
                </td>
                <td className="px-2 py-1">{l ? diaText(l.diameter) : ''}</td>
                <td className="px-2 py-1">{l && slopePct(l) != null ? slopePct(l)!.toFixed(2) : ''}</td>
                <td className="px-2 py-1">{l?.flow != null ? f(l.flow, 2) : ''}</td>
                <td className="px-2 py-1">{l?.max_flow != null ? f(l.max_flow, 2) : ''}</td>
                <td className={cn('px-2 py-1', l?.capacity != null && l.capacity >= 0.999 && 'text-danger')}>{l?.capacity != null ? pct(l.capacity) : ''}</td>
                <td className={cn('px-2 py-1', l?.max_capacity != null && l.max_capacity >= 0.999 && 'text-danger')}>{l?.max_capacity != null ? pct(l.max_capacity) : ''}</td>
                {comparing && plot?.deltas && (
                  <>
                    <td className="px-2 py-1">{plot.deltas[i]?.d != null ? `${plot.deltas[i].d! > 0 ? '+' : ''}${f(plot.deltas[i].d)}` : ''}</td>
                    <td className="px-2 py-1">{plot.deltas[i]?.dm != null ? `${plot.deltas[i].dm! > 0 ? '+' : ''}${f(plot.deltas[i].dm)}` : ''}</td>
                  </>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  const figDialog = (
    <Dialog open={figOpen} onOpenChange={setFigOpen}>
      <DialogContent title="Export figure" description="A titled figure with its legend, ready for a report or slide.">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[12px] font-medium text-fg-soft">
            Title
            <input className="field text-[13px]" value={figTitle} placeholder={defaultTitle} onChange={(e) => setFigTitle(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-[12px] font-medium text-fg-soft">
            Size
            <select className="field text-[13px]" value={figSize} onChange={(e) => setFigSize(e.target.value as FigSize)}>
              <option value="slide">Slide, 16:9 (1600 × 900)</option>
              <option value="page">Report page, landscape (1400 × 760)</option>
              <option value="wide">Long profile (2000 × 800)</option>
              <option value="screen">As on screen</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-[12px] text-fg-soft">
            <input type="checkbox" checked={figLight} onChange={(e) => setFigLight(e.target.checked)} />
            Print style (white background)
          </label>
          <p className="m-0 text-[11.5px] text-muted">Uses the current zoom, time, lines and data band. PNG is saved at twice the size.</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => exportFigure('svg')}>
              SVG
            </Button>
            <Button size="sm" variant="primary" onClick={() => exportFigure('png')}>
              <Download className="h-3.5 w-3.5" /> Download PNG
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )

  if (fill) {
    // Full page: no card around it (the page is the frame), and the drawing takes the room left.
    return (
      <div className="flex h-full min-h-0 flex-col gap-2">
        {controls}
        {chart}
        {legend}
        {table}
        {figDialog}
      </div>
    )
  }
  return (
    <div className={cn(!embedded && 'rounded-xl border border-border bg-surface/40 p-2.5')}>
      <div className="mb-2">{controls}</div>
      {chart}
      {legend}
      {table}
      {figDialog}
    </div>
  )
}
