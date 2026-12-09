/**
 * Graphs → files: a report figure (white, titled, with a legend) as PNG or SVG,
 * a slide-sized PNG, the image on the clipboard, and the values as CSV.
 */
import { createElement } from 'react'
import { ChartSvg, PRINT_THEME, type ChartPane, type TimeMode, type XRange } from './GraphChart'
import type { LegendPlace, TimeMark } from '../../../lib/graphs'

export type FigureSize = 'report' | 'slide'
/** Logical size in px (100 per inch) and the scale for the PNG: 6.5 × 4 in at 300 dpi, or 1920 × 1080. */
const SIZES: Record<FigureSize, { w: number; h: number; scale: number; font: number }> = {
  report: { w: 650, h: 400, scale: 3, font: 10 },
  slide: { w: 960, h: 540, scale: 2, font: 13 },
}

export type Figure = {
  panes: ChartPane[]
  view: XRange
  time: TimeMode
  title: string
  subtitle: string
  footer: string
  /** Text size, 1 = the usual. */
  textScale?: number
  grid?: 'both' | 'y' | 'none'
  legend?: LegendPlace
  peaks?: boolean
  marks?: TimeMark[]
  xLabel?: string
  /** The report figure's size in inches and its resolution (default 6.5 × 4 in, 300 dpi). */
  reportSize?: { w: number; h: number; dpi: number }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

type Item = { label: string; color: string; dash: string; bar: boolean; width: number; marker?: string }
function legendItems(f: Figure): Item[] {
  const items: Item[] = []
  for (const p of f.panes)
    for (const l of p.lines) {
      const label = l.run ? `${l.label} · ${l.run}` : l.label
      const bar = (l.kind ?? (p.rain ? 'area' : 'line')) !== 'line'
      if (!items.some((i) => i.label === label)) items.push({ label, color: l.color, dash: l.dash, bar, width: Math.min(3.5, l.width ?? 2.2), marker: l.marker })
    }
  return items
}
const textW = (s: string, font: number) => s.length * font * 0.52

function mark(it: Item, x: number, y: number, font: number): string {
  if (it.bar) return `<rect x="${x}" y="${y - font * 0.7}" width="14" height="${font * 0.75}" fill="${it.color}" fill-opacity="0.55"/>`
  const line = `<line x1="${x}" x2="${x + 16}" y1="${y - font * 0.32}" y2="${y - font * 0.32}" stroke="${it.color}" stroke-width="${it.width}"${it.dash ? ` stroke-dasharray="${it.dash}"` : ''}/>`
  const dot = it.marker && it.marker !== 'none' ? `<circle cx="${x + 8}" cy="${y - font * 0.32}" r="2.6" fill="${it.color}"/>` : ''
  return line + dot
}

/** Legend in rows across (top, bottom) or a column (right). */
function legend(items: Item[], place: LegendPlace, w: number, font: number, x0: number, y0: number) {
  let x = x0, y = y0
  const parts: string[] = []
  for (const it of items) {
    const tw = 22 + textW(it.label, font) + 14
    if (place === 'right') {
      parts.push(`${mark(it, x0, y, font)}<text x="${x0 + 21}" y="${y}" font-size="${font}" fill="${PRINT_THEME.text}">${esc(it.label)}</text>`)
      y += font + 7
      continue
    }
    if (x > x0 && x + tw > x0 + w - 20) {
      x = x0
      y += font + 7
    }
    parts.push(`${mark(it, x, y, font)}<text x="${x + 21}" y="${y}" font-size="${font}" fill="${PRINT_THEME.text}">${esc(it.label)}</text>`)
    x += tw
  }
  return { svg: parts.join(''), bottom: items.length ? y : y0 - font - 7 }
}

/** The whole figure as SVG text. */
export async function figureSvg(f: Figure, size: FigureSize): Promise<{ svg: string; w: number; h: number; scale: number }> {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const custom = size === 'report' && f.reportSize
  const w = custom ? Math.round(f.reportSize!.w * 100) : SIZES[size].w
  const h = custom ? Math.round(f.reportSize!.h * 100) : SIZES[size].h
  const scale = custom ? f.reportSize!.dpi / 100 : SIZES[size].scale
  const font = SIZES[size].font * (f.textScale ?? 1)
  const pad = 16
  const titleSize = font + 4
  const place: LegendPlace = f.legend ?? 'top'
  const items = place === 'none' ? [] : legendItems(f)
  const head = pad + titleSize + (f.subtitle ? font + 4 : 0)
  // Right: a column as wide as the longest label (at most a third of the figure).
  const rightW = place === 'right' && items.length ? Math.min(w / 3, 30 + Math.max(...items.map((i) => textW(i.label, font)))) : 0
  let top = head + 12
  let lgSvg = ''
  let chartBottom = h - 18
  if (place === 'top' && items.length) {
    const lg = legend(items, 'top', w - 2 * pad, font, pad, head + font + 12)
    lgSvg = lg.svg
    top = lg.bottom + 10
  } else if (place === 'bottom' && items.length) {
    // Measure the rows first, then place them above the footer.
    const rows = legend(items, 'bottom', w - 2 * pad, font, pad, 0).bottom / (font + 7) + 1
    const y0 = h - 18 - (rows - 1) * (font + 7) - 4
    lgSvg = legend(items, 'bottom', w - 2 * pad, font, pad, y0).svg
    chartBottom = y0 - font - 8
  } else if (place === 'right' && items.length) {
    lgSvg = legend(items, 'right', rightW, font, w - rightW - pad / 2, top + font + 14).svg
  }
  const chartH = chartBottom - top
  const theme = { ...PRINT_THEME, size: font }
  // Rendered inside an <svg> so React treats it as SVG, then unwrapped.
  const chart = renderToStaticMarkup(
    createElement(
      'svg',
      null,
      createElement(ChartSvg, { panes: f.panes, view: f.view, width: w - pad - rightW, height: chartH, time: f.time, theme, peaks: f.peaks ?? false, grid: f.grid, marks: f.marks, xLabel: f.xLabel }),
    ),
  ).replace(/^<svg>|<\/svg>$/g, '')
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}" font-family="${esc(theme.font)}">`,
    `<rect width="${w}" height="${h}" fill="#ffffff"/>`,
    `<text x="${pad}" y="${pad + titleSize * 0.8}" font-size="${titleSize}" font-weight="600" fill="${theme.text}">${esc(f.title)}</text>`,
    f.subtitle ? `<text x="${pad}" y="${pad + titleSize + font + 4}" font-size="${font}" fill="${theme.muted}">${esc(f.subtitle)}</text>` : '',
    lgSvg,
    `<g transform="translate(0 ${top})">${chart}</g>`,
    f.footer ? `<text x="${pad}" y="${h - 6}" font-size="${font - 1.5}" fill="${theme.muted}">${esc(f.footer)}</text>` : '',
    '</svg>',
  ].join('')
  return { svg, w, h, scale }
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

async function pngBlob(f: Figure, size: FigureSize): Promise<Blob> {
  const { svg, w, h, scale } = await figureSvg(f, size)
  const img = new Image()
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok()
      img.onerror = () => fail(new Error('Could not draw the figure'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = w * scale
    canvas.height = h * scale
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not make the PNG'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const safeName = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'graph'

export async function savePng(f: Figure, size: FigureSize) {
  download(await pngBlob(f, size), `${safeName(f.title)}${size === 'slide' ? '_slide' : ''}.png`)
}

export async function saveSvg(f: Figure) {
  const { svg } = await figureSvg(f, 'report')
  download(new Blob([svg], { type: 'image/svg+xml' }), `${safeName(f.title)}.svg`)
}

export async function copyPng(f: Figure) {
  const blob = await pngBlob(f, 'report')
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

/**
 * Values as CSV: one row per time, one column per line. Runs that report at
 * other times leave blanks rather than made-up values.
 */
export function csvText(f: Figure, units: (paneIndex: number) => string): string {
  const cols: { head: string; xs: number[]; ys: (number | null)[] }[] = []
  f.panes.forEach((p, pi) =>
    p.lines.forEach((l) => cols.push({ head: `${l.label}${l.run ? ` · ${l.run}` : ''}${units(pi) ? ` (${units(pi)})` : ''}`, xs: l.xs, ys: l.ys })),
  )
  const key = (x: number) => Math.round(x * 1e6) / 1e6
  const all = [...new Set(cols.flatMap((c) => c.xs.map(key)))].sort((a, b) => a - b)
  const maps = cols.map((c) => new Map(c.xs.map((x, i) => [key(x), c.ys[i]])))
  const clock = f.time.kind === 'clock' ? f.time.t0 : null
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const head = [...(clock != null ? ['time'] : []), 'elapsed_hours', ...cols.map((c) => q(c.head))]
  const rows = all.map((x) => [
    ...(clock != null ? [new Date(Math.round((clock + x * 3_600_000) / 1000) * 1000).toISOString().slice(0, 19).replace('T', ' ')] : []),
    String(Number(x.toFixed(4))),
    ...maps.map((m) => {
      const v = m.get(x)
      return v == null || !Number.isFinite(v) ? '' : String(Number(v.toPrecision(6)))
    }),
  ])
  return [head, ...rows].map((r) => r.join(',')).join('\n')
}

export function saveCsv(f: Figure, units: (paneIndex: number) => string) {
  download(new Blob([csvText(f, units)], { type: 'text/csv' }), `${safeName(f.title)}.csv`)
}
