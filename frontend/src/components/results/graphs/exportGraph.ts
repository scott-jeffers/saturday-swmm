/**
 * Graphs → files: a report figure (white, titled, with a legend) as PNG or SVG,
 * a slide-sized PNG, the image on the clipboard, and the values as CSV.
 */
import { createElement } from 'react'
import { ChartSvg, PRINT_THEME, type ChartPane, type TimeMode, type XRange } from './GraphChart'

export type FigureSize = 'report' | 'slide'
/** Logical size in px and the scale for the PNG: 6.5 × 4 in at 300 dpi, or 1920 × 1080. */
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
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Legend entries, one per drawn line (rain as a box), wrapped into rows. */
function legend(f: Figure, w: number, font: number, y0: number) {
  const items: { label: string; color: string; dash: string; bar: boolean }[] = []
  for (const p of f.panes)
    for (const l of p.lines) {
      const label = l.run ? `${l.label} · ${l.run}` : l.label
      if (!items.some((i) => i.label === label)) items.push({ label, color: l.color, dash: l.dash, bar: p.rain })
    }
  let x = 0, y = y0
  const parts: string[] = []
  for (const it of items) {
    const tw = 22 + it.label.length * font * 0.52 + 14
    if (x > 0 && x + tw > w - 40) {
      x = 0
      y += font + 7
    }
    const mark = it.bar
      ? `<rect x="${x}" y="${y - font * 0.7}" width="14" height="${font * 0.75}" fill="${it.color}" fill-opacity="0.55"/>`
      : `<line x1="${x}" x2="${x + 16}" y1="${y - font * 0.32}" y2="${y - font * 0.32}" stroke="${it.color}" stroke-width="2.2"${it.dash ? ` stroke-dasharray="${it.dash}"` : ''}/>`
    parts.push(`${mark}<text x="${x + 21}" y="${y}" font-size="${font}" fill="${PRINT_THEME.text}">${esc(it.label)}</text>`)
    x += tw
  }
  return { svg: parts.join(''), bottom: y }
}

/** The whole figure as SVG text. */
export async function figureSvg(f: Figure, size: FigureSize): Promise<{ svg: string; w: number; h: number; scale: number }> {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { w, h, scale } = SIZES[size]
  const font = SIZES[size].font * (f.textScale ?? 1)
  const pad = 16
  const titleSize = font + 4
  const lg = legend(f, w - 2 * pad, font, pad + titleSize + font + 22)
  const top = lg.bottom + 10
  const chartH = h - top - 18
  const theme = { ...PRINT_THEME, size: font }
  // Rendered inside an <svg> so React treats it as SVG, then unwrapped.
  const chart = renderToStaticMarkup(
    createElement('svg', null, createElement(ChartSvg, { panes: f.panes, view: f.view, width: w - pad, height: chartH, time: f.time, theme, peaks: false })),
  ).replace(/^<svg>|<\/svg>$/g, '')
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}" font-family="${esc(theme.font)}">`,
    `<rect width="${w}" height="${h}" fill="#ffffff"/>`,
    `<text x="${pad}" y="${pad + titleSize * 0.8}" font-size="${titleSize}" font-weight="600" fill="${theme.text}">${esc(f.title)}</text>`,
    `<text x="${pad}" y="${pad + titleSize + font + 4}" font-size="${font}" fill="${theme.muted}">${esc(f.subtitle)}</text>`,
    `<g transform="translate(${pad} 0)">${lg.svg}</g>`,
    `<g transform="translate(0 ${top})">${chart}</g>`,
    `<text x="${pad}" y="${h - 6}" font-size="${font - 1.5}" fill="${theme.muted}">${esc(f.footer)}</text>`,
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
