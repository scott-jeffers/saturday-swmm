// Builds the EPA SWMM 5 manuals (Markdown in manual/content) into static pages
// at site/manual, served as https://saturday-swmm.com/manual/.
//
//   cd manual && npm ci && npm run build
//
// Equations are typeset here with MathJax (HTML and its web fonts), so the pages need no script to
// read. The only browser script is assets/manual.js: search, the mobile menu,
// figure zoom and the section list that follows your scroll.
// The build fails if any page links to a page, section or image that doesn't exist.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Marked, Renderer } from 'marked'
import { mathjax } from 'mathjax-full/js/mathjax.js'
import { TeX } from 'mathjax-full/js/input/tex.js'
import { CHTML } from 'mathjax-full/js/output/chtml.js'
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js'
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CONTENT = path.join(HERE, 'content')
const OUT = path.resolve(HERE, process.argv[2] || '../site/manual')
const BASE = '/manual/'
const SITE = 'https://saturday-swmm.com'
const EPA = 'https://www.epa.gov/water-research/storm-water-management-model-swmm'

// ------------------------------------------------------------------ data
const MANUALS = JSON.parse(fs.readFileSync(path.join(HERE, 'manuals.json'), 'utf8'))
const DOCS = []
for (const m of MANUALS) {
  m.url = `${BASE}${m.slug}/`
  for (const c of m.chapters) DOCS.push({ manual: m, ...c, url: `${m.url}${c.slug}/`, index: DOCS.length })
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const decode = (s) => s
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
const textOf = (html) => decode(html.replace(/<mjx-container[\s\S]*?<\/mjx-container>/g, ' ').replace(/<[^>]+>/g, ''))

function makeSlugger() {
  // Same rules as the old Netlify reader, so its ?s= section links still land.
  const seen = new Map()
  return (text) => {
    const base = text.toLowerCase()
      .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
      .replace(/[^\p{L}\p{N}\s.-]/gu, '')
      .trim().replace(/[\s.]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'section'
    const n = seen.get(base) || 0
    seen.set(base, n + 1)
    return n ? `${base}-${n}` : base
  }
}

// --------------------------------------------------------------- MathJax
const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)
const mjDoc = mathjax.document('', {
  InputJax: new TeX({ packages: AllPackages }),
  OutputJax: new CHTML({ fontURL: BASE + 'assets/mathjax', adaptiveCSS: false }),
})
const mathCss = adaptor.textContent(mjDoc.outputJax.styleSheet(mjDoc))
const stats = { equations: 0, mathErrors: [] }
let mathAsText = false // headings are slugged from their text, with TeX left as \( … \)
let currentDoc = null

function tex(src, display) {
  if (mathAsText) return display ? `\\[ ${esc(src)} \\]` : `\\( ${esc(src)} \\)`
  stats.equations++
  const node = mjDoc.convert(src, { display, em: 16, ex: 8, containerWidth: 80 * 16 })
  let html = adaptor.outerHTML(node)
  if (html.includes('data-mjx-error') || html.includes('<mjx-merror') || html.includes('merror')) {
    stats.mathErrors.push(`${currentDoc?.src}: ${src.slice(0, 80)}`)
  }
  html = html.replace('<mjx-container', `<mjx-container role="img" aria-label="${esc(src)}"`)
  return `<span class="math ${display ? 'display' : 'inline'}">${html}</span>`
}

// Math in raw HTML blocks (<figure>, <div>, <p> …) isn't seen by the Markdown
// tokenizer, so it is converted here, in text outside tags and outside code.
const MATH_RE = /\$\$([\s\S]+?)\$\$|(?<!\\)\$(?![\s$])((?:\\[\s\S]|[^\\$])+?)(?<![\s\\])\$(?!\d)/g
function mathInHtml(html) {
  if (!html.includes('$')) return html
  let inCode = 0
  return html.split(/(<[^>]+>)/).map((part) => {
    if (part.startsWith('<')) {
      if (/^<(code|pre)\b/i.test(part)) inCode++
      else if (/^<\/(code|pre)>/i.test(part)) inCode = Math.max(0, inCode - 1)
      return part
    }
    if (inCode) return part
    part = part.replace(/\$\$([\s\S]+?)\$\$\s*\(\s*([A-Za-z]?\d+(?:[-–.]\d+)*[a-z]?|[a-z])\s*\)/g,
      (_, d, n) => `<span class="equation">${tex(decode(d).trim(), true)}<span class="eq-num">(${n})</span></span>`)
    return part.replace(MATH_RE, (_, d, i) => (d !== undefined ? tex(decode(d).trim(), true) : tex(decode(i), false)))
  }).join('')
}

// ---------------------------------------------------------------- images
const images = new Map() // content-relative path -> { url, w, h }
function imageSize(file) {
  const b = fs.readFileSync(file)
  if (b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const marker = b[i + 1]
      const len = b.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }
      i += 2 + len
    }
  }
  return null
}
const missing = []
function image(src) {
  let rel = decodeURI(src.trim()).replace(/^\.\//, '')
  if (!images.has(rel)) {
    const file = path.join(CONTENT, rel)
    if (!fs.existsSync(file)) { missing.push(`${currentDoc?.src}: image ${src}`); return { url: src } }
    images.set(rel, { url: BASE + 'media/' + rel.split('/').map(encodeURIComponent).join('/'), ...imageSize(file) })
  }
  return images.get(rel)
}
function imgTag(src, alt, title) {
  const im = image(src)
  const dims = im.w ? ` width="${im.w}" height="${im.h}"` : ''
  return `<img src="${im.url}" alt="${esc(alt || '')}"${title ? ` title="${esc(title)}"` : ''}${dims} loading="lazy" decoding="async">`
}
function fixHtml(html) {
  return mathInHtml(html)
    .replace(/<img\b([^>]*?)\ssrc=(["'])(.*?)\2([^>]*)>/gi, (all, a, q, src, b) => {
      if (/^(https?:|data:)/.test(src)) return all
      const im = image(src)
      const dims = im.w && !/\bwidth=/.test(a + b) ? ` width="${im.w}" height="${im.h}"` : ''
      return `<img${a} src="${im.url}"${b.replace(/\s*\/$/, '')}${dims} loading="lazy" decoding="async">`
    })
    .replace(/<div style="[^"]*">/g, '<div class="note">')
    .replace(/\sstyle="[^"]*"/g, '')
}

// -------------------------------------------------------------- Markdown
let slug = makeSlugger()
let headings = []
const marked = new Marked({ gfm: true })
marked.use({
  extensions: [
    {
      name: 'mathDisplay',
      level: 'inline',
      start: (src) => { const i = src.indexOf('$$'); return i < 0 ? undefined : i },
      tokenizer(src) {
        const m = /^\$\$([\s\S]+?)\$\$/.exec(src)
        if (m) return { type: 'mathDisplay', raw: m[0], text: m[1].trim() }
      },
      renderer: (t) => tex(t.text, true),
    },
    {
      name: 'mathInline',
      level: 'inline',
      start: (src) => { const m = /(?<!\\)\$/.exec(src); return m ? m.index : undefined },
      tokenizer(src) {
        // Pandoc rules: no space just inside the delimiters, closing $ not followed by a digit.
        const m = /^\$(?![\s$])((?:\\[\s\S]|[^\\$])+?)(?<![\s\\])\$(?!\d)/.exec(src)
        if (m && !/\n\s*\n/.test(m[1])) return { type: 'mathInline', raw: m[0], text: m[1] }
      },
      renderer: (t) => tex(t.text, false),
    },
  ],
  renderer: {
    heading(token) {
      mathAsText = true
      const plain = textOf(this.parser.parseInline(token.tokens))
      mathAsText = false
      const id = slug(plain)
      headings.push({ depth: token.depth, id, label: plain.replace(/\\\(|\\\)|\\\[|\\\]/g, '').replace(/\s+/g, ' ').trim() })
      const inner = this.parser.parseInline(token.tokens)
      return `<h${token.depth} id="${id}">${inner}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${token.depth}>\n`
    },
    paragraph(token) {
      // a line of underscores under a chapter title is a leftover of the PDF conversion
      if (/^\s*(\\?_){5,}\s*$/.test(token.raw)) return ''
      // "$$ … $$ (5-9)" is an equation with its number on the right
      const kids = token.tokens.filter((t) => t.type !== 'br' && !(t.type === 'text' && !t.raw.trim()))
      if (kids.length === 2 && kids[0].type === 'mathDisplay' && kids[1].type === 'text') {
        const m = /^\s*\(\s*([A-Za-z]?\d+(?:[-–.]\d+)*[a-z]?|[a-z])\s*\)\s*$/.exec(kids[1].raw)
        if (m) return `<div class="equation">${tex(kids[0].text, true)}<span class="eq-num">(${esc(m[1])})</span></div>\n`
      }
      if (kids.length === 1 && kids[0].type === 'mathDisplay') return `<div class="equation">${tex(kids[0].text, true)}</div>\n`
      return `<p>${this.parser.parseInline(token.tokens)}</p>\n`
    },
    image(token) { return imgTag(token.href, token.text, token.title) },
    html(token) { return fixHtml(token.text) },
    table(token) {
      // tables from the PDFs often have an empty header row: those are layout, not data
      if (token.header.every((c) => !c.text.trim())) {
        const rows = token.rows.map((r) => `<tr>${r.map((c, i) => {
          const align = token.align[i] ? ` align="${token.align[i]}"` : ''
          return `<td${align}>${this.parser.parseInline(c.tokens)}</td>`
        }).join('')}</tr>`).join('\n')
        return `<div class="table-wrap"><table class="plain">\n<tbody>${rows}</tbody></table></div>\n`
      }
      return `<div class="table-wrap">${Renderer.prototype.table.call(this, token)}</div>\n`
    },
    link(token) {
      const inner = this.parser.parseInline(token.tokens)
      let href = token.href.trim()
      if (/^%20http/.test(href)) href = href.replace(/^%20/, '').replace(/^http:\/(?!\/)/, 'http://')
      return `<a href="${esc(href)}"${token.title ? ` title="${esc(token.title)}"` : ''}>${inner}</a>`
    },
  },
})

// ----------------------------------------------------------- page shell
const ICON = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
}

function sidebar(cur) {
  return `<nav class="side" id="side" aria-label="Manuals">
  <a class="side-home${cur ? '' : ' current'}" href="${BASE}"${cur ? '' : ' aria-current="page"'}>All manuals</a>
  ${MANUALS.map((m) => {
    const open = cur && cur.manual === m
    return `<details class="side-manual"${open ? ' open' : ''}>
    <summary>${esc(m.title.replace(/^Reference Manual /, ''))}</summary>
    <ul>${m.chapters.map((c) => {
      const d = DOCS.find((x) => x.manual === m && x.slug === c.slug)
      const here = cur === d
      return `<li${here ? ' class="here"' : ''}><a href="${d.url}"${here ? ' aria-current="page"' : ''}>${esc(c.title)}</a>${here ? sectionList(d) : ''}</li>`
    }).join('')}</ul>
  </details>`
  }).join('\n  ')}
</nav>`
}

function sectionList(d) {
  const top = d.headings.filter((h) => h.depth <= 2)
  let list = top.length < 4 ? d.headings.filter((h) => h.depth <= 3) : top
  if (list[0] && list[0].depth === 1 && d.firstIsTitle) list = list.slice(1)
  if (list.length < 2) return ''
  return `<ul class="sections" aria-label="On this page">${list.map((h) =>
    `<li${h.depth === 3 ? ' class="l3"' : ''}><a href="#${h.id}">${esc(h.label)}</a></li>`).join('')}</ul>`
}

function page({ title, description, canonical, body, cur }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${SITE}${canonical}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#E7ECEE">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@112,700&family=Inter:wght@400..700&family=JetBrains+Mono:wght@400;600&family=Source+Serif+4:ital,opsz,wght@0,8..60,400..700;1,8..60,400..700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${BASE}assets/manual.css?v=${VERSION}">
<link rel="stylesheet" href="${BASE}assets/mathjax.css?v=${VERSION}">
<script src="${BASE}assets/manual.js?v=${VERSION}" defer></script>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header class="top">
  <button class="icon-btn menu-btn" id="menuBtn" aria-label="Open the list of chapters" aria-controls="side" aria-expanded="false">${ICON.menu}</button>
  <a class="brand" href="/"><img src="/favicon.svg" alt="" width="28" height="28">Saturday-SWMM</a>
  <a class="crumb" href="${BASE}">Manual</a>
  <div class="search" id="search" role="search">
    ${ICON.search}
    <input type="search" id="q" placeholder="Search the manuals" autocomplete="off" spellcheck="false"
           aria-label="Search the manuals" role="combobox" aria-expanded="false" aria-controls="hits" aria-autocomplete="list">
    <kbd aria-hidden="true">/</kbd>
    <div class="hits" id="hits" role="listbox" aria-label="Search results" hidden></div>
  </div>
  <nav class="top-nav" aria-label="Main">
    <a href="/">Home</a>
    <a href="/learn/">Learn</a>
    <a href="https://github.com/scott-jeffers/saturday-swmm">GitHub</a>
    <a class="app" href="/app/">Open the app</a>
  </nav>
</header>
<div class="layout">
${sidebar(cur)}
<div class="scrim" id="scrim" hidden></div>
<main id="content" tabindex="-1">
${body}
</main>
</div>
<footer>
  <div class="foot">
    <p>Content from the U.S. EPA SWMM 5 documentation (public domain), converted for the web. For citations use the <a href="${EPA}">official PDFs at epa.gov</a>.</p>
    <nav aria-label="Footer">
      <a href="/">Saturday-SWMM</a>
      <a href="/app/">Saturday-SWMM Online</a>
      <a href="https://github.com/scott-jeffers/saturday-swmm/issues">Report a problem</a>
    </nav>
  </div>
</footer>
<dialog id="zoom" aria-label="Figure">
  <button class="icon-btn zoom-close" aria-label="Close">${ICON.close}</button>
  <img alt="">
  <p class="zoom-cap"></p>
</dialog>
</body>
</html>
`
}

// --------------------------------------------------------------- build
const VERSION = Date.now().toString(36)
fs.rmSync(OUT, { recursive: true, force: true })
const write = (rel, data) => {
  const f = path.join(OUT, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, data)
}

const searchIndex = []
// Render every chapter first: the sidebar needs every page's headings.
for (const d of DOCS) {
  currentDoc = d
  slug = makeSlugger()
  headings = []
  const md = fs.readFileSync(path.join(CONTENT, d.src), 'utf8')
  d.html = marked.parse(md)
  d.headings = headings
  d.firstIsTitle = /^\s*<h1 /.test(d.html)

  // One search entry per heading, with the plain text under it.
  const parts = d.html.split(/(?=<h[1-6] id=")/)
  for (const part of parts) {
    const m = /^<h([1-6]) id="([^"]+)">([\s\S]*?)<a class="anchor"/.exec(part)
    const body = m ? part.slice(part.indexOf('</h' + m[1] + '>') + 5) : part
    const text = textOf(body).replace(/\s+/g, ' ').trim()
    const t = m ? textOf(m[3]).replace(/\s+/g, ' ').trim() : d.title
    if (!m && !text) continue
    searchIndex.push({ d: d.index, s: m ? m[2] : '', t, x: text })
  }
}

for (const d of DOCS) {
  const prev = DOCS[d.index - 1], next = DOCS[d.index + 1]
  const body = `<article class="doc">
<nav class="breadcrumb" aria-label="Breadcrumb"><a href="${BASE}">Manual</a><span aria-hidden="true">/</span><a href="${d.manual.url}">${esc(d.manual.short)}</a></nav>
${d.firstIsTitle ? '' : `<h1 class="doc-title">${esc(d.title)}</h1>`}
${d.html}
</article>
<nav class="pager" aria-label="Previous and next chapter">
${prev ? `<a class="prev" href="${prev.url}"><small>Previous${prev.manual !== d.manual ? ` · ${esc(prev.manual.short)}` : ''}</small>${esc(prev.title)}</a>` : '<span></span>'}
${next ? `<a class="next" href="${next.url}"><small>Next${next.manual !== d.manual ? ` · ${esc(next.manual.short)}` : ''}</small>${esc(next.title)}</a>` : '<span></span>'}
</nav>`
  write(path.join(d.manual.slug, d.slug, 'index.html'), page({
    title: `${d.title} · ${d.manual.short} · SWMM 5 manual`,
    description: `${d.title}, from the EPA ${d.manual.title}.`,
    canonical: d.url,
    body,
    cur: d,
  }))
}

// One overview page per manual
for (const m of MANUALS) {
  const docs = DOCS.filter((d) => d.manual === m)
  const body = `<article class="doc overview">
<nav class="breadcrumb" aria-label="Breadcrumb"><a href="${BASE}">Manual</a></nav>
<h1>${esc(m.title)}</h1>
<p class="lede">${esc(m.description)}</p>
<p class="meta">U.S. EPA · ${esc(m.ref)}</p>
<ol class="chapter-list">${docs.map((d) => {
    const secs = d.headings.filter((h) => h.depth === 2).slice(0, 8)
    return `<li><a href="${d.url}">${esc(d.title)}</a>${secs.length > 1 ? `<span>${secs.map((h) => esc(h.label)).join(' · ')}</span>` : ''}</li>`
  }).join('')}</ol>
</article>`
  write(path.join(m.slug, 'index.html'), page({
    title: `${m.title} · SWMM 5 manual`,
    description: m.description,
    canonical: m.url,
    body,
    cur: { manual: m },
  }))
}

// Home, which also forwards links in the old Netlify form (#/VolumeII/sections/Chapter5-CrossSection?s=…)
const oldLinks = Object.fromEntries(DOCS.map((d) => [d.src.replace(/\.md$/, ''), d.url]))
write('index.html', page({
  title: 'SWMM 5 manual · Saturday-SWMM',
  description: "The EPA SWMM 5.2 User's Manual and the three-volume Reference Manual, searchable, with every equation and figure.",
  canonical: BASE,
  cur: null,
  body: `<article class="home">
<h1>SWMM 5 manual</h1>
<p class="lede">The EPA Storm Water Management Model User's Manual and the three-volume Reference Manual on one site, with every equation, figure and table. Press <kbd>/</kbd> to search all of them.</p>
<ul class="cards">${MANUALS.map((m) => `
  <li><a class="card" href="${m.url}">
    <h2>${esc(m.title)}</h2>
    <p>${esc(m.description)}</p>
    <small>${m.chapters.length} chapters · ${esc(m.ref)}</small>
  </a></li>`).join('')}
</ul>
<h2 class="quick-title">Often used</h2>
<ul class="quick">
  <li><a href="${BASE}users-manual/appendix-d/">Input file format ([OPTIONS], [JUNCTIONS] and every other section)</a></li>
  <li><a href="${BASE}users-manual/appendix-e/">Error and warning messages</a></li>
  <li><a href="${BASE}users-manual/chapter-8/">Running a simulation and its options</a></li>
  <li><a href="${BASE}hydraulics/chapter-5-cross-section/">Cross-section shapes</a></li>
  <li><a href="${BASE}water-quality-lid/chapter-6-low-impact-development-controls/">Low Impact Development controls</a></li>
</ul>
<script>
(function () {
  var h = location.hash, old = ${JSON.stringify(oldLinks)};
  if (h.indexOf('#/') !== 0) return;
  var qi = h.indexOf('?'), src = decodeURI(h.slice(2, qi < 0 ? undefined : qi));
  var p = new URLSearchParams(qi < 0 ? '' : h.slice(qi + 1));
  if (!old[src]) return;
  location.replace(old[src] + (p.get('q') ? '?q=' + encodeURIComponent(p.get('q')) : '') + (p.get('s') ? '#' + p.get('s') : ''));
})();
</script>
</article>`,
}))

// Search index: chapters [manual short, chapter title, url] and sections [chapter, id, title, text]
write('search-index.json', JSON.stringify({
  docs: DOCS.map((d) => [d.manual.short, d.title, d.url]),
  sections: searchIndex.map((s) => [s.d, s.s, s.t, s.x]),
}))

// Images and assets
for (const [rel] of images) {
  const dest = path.join(OUT, 'media', rel)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(path.join(CONTENT, rel), dest)
}
fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true })
fs.copyFileSync(path.join(HERE, 'assets', 'manual.css'), path.join(OUT, 'assets', 'manual.css'))
fs.writeFileSync(path.join(OUT, 'assets', 'mathjax.css'), mathCss)
const FONTS = path.join(HERE, 'node_modules', 'mathjax-full', 'es5', 'output', 'chtml', 'fonts', 'woff-v2')
fs.cpSync(FONTS, path.join(OUT, 'assets', 'mathjax'), { recursive: true })
fs.copyFileSync(path.join(HERE, 'assets', 'manual.js'), path.join(OUT, 'assets', 'manual.js'))

// -------------------------------------------------------------- checks
// Every /manual/ link and image must exist, and every #section on another page too.
const ids = new Map(DOCS.map((d) => [d.url, new Set(d.headings.map((h) => h.id))]))
const broken = [...missing]
for (const d of DOCS) {
  for (const m of d.html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
    const u = decode(m[1])
    if (u.startsWith('#')) { if (!ids.get(d.url).has(u.slice(1)) && u !== '#') broken.push(`${d.src}: ${u}`); continue }
    if (!u.startsWith(BASE)) continue
    const [p, hash] = u.split('#')
    const file = path.join(OUT, decodeURIComponent(p.slice(BASE.length)), p.endsWith('/') ? 'index.html' : '')
    if (!fs.existsSync(file)) broken.push(`${d.src}: ${u}`)
    else if (hash && ids.has(p) && !ids.get(p).has(hash)) broken.push(`${d.src}: ${u}`)
  }
}

// The app's "read about it in the manual" links (frontend/src/lib/manual.ts) must land too.
const appLinks = path.join(HERE, '..', 'frontend', 'src', 'lib', 'manual.ts')
if (fs.existsSync(appLinks)) {
  const src = fs.readFileSync(appLinks, 'utf8')
  for (const m of src.matchAll(/\$\{BASE\}([^`]*)`/g)) {
    const [p, hash] = (BASE + m[1]).split('#')
    if (!fs.existsSync(path.join(OUT, p.slice(BASE.length), 'index.html')) || (hash && !ids.get(p)?.has(hash))) {
      broken.push(`frontend/src/lib/manual.ts: ${m[1]}`)
    }
  }
}

const kb = (f) => Math.round(fs.statSync(path.join(OUT, f)).size / 1024)
console.log(`${DOCS.length} chapters in ${MANUALS.length} manuals, ${images.size} images, ${stats.equations} equations, ` +
  `${searchIndex.length} search sections (${kb('search-index.json')} KB) -> ${path.relative(process.cwd(), OUT) || '.'}`)
if (stats.mathErrors.length) {
  console.error(`${stats.mathErrors.length} equations MathJax could not read:\n  ` + stats.mathErrors.join('\n  '))
}
if (broken.length) {
  console.error(`${broken.length} broken links or images:\n  ` + broken.join('\n  '))
  process.exit(1)
}
