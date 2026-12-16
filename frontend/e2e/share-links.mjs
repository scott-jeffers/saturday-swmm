// Open every frozen share link (e2e/share-links.json) in Chromium and check that the model opens,
// with the run the link shows. Fails (exit 1) if any link doesn't.
//
//   node e2e/share-links.mjs http://localhost:4173/app/          (a served viewer build)
//   node e2e/share-links.mjs https://saturday-swmm.com/app/      (the live site)
//
// Needs the playwright package and its Chromium (npx playwright install chromium).
// Map tiles from other sites are blocked: they don't decide whether a link opens.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

// require, not import: it also finds a Playwright installed globally (NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright')

const base = (process.argv[2] ?? 'http://localhost:4173/app/').replace(/\/?$/, '/')
const only = process.argv[3] ? new RegExp(process.argv[3]) : null
const { links } = JSON.parse(readFileSync(new URL('./share-links.json', import.meta.url), 'utf8'))
const host = new URL(base).host

const browser = await chromium.launch()
const failures = []
for (const link of links.filter((l) => !only || only.test(l.name))) {
  const t0 = Date.now()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()
  // Only the site itself: basemaps, web layers and fonts elsewhere don't decide whether a link opens.
  await page.route((url) => url.host !== host && !/^(blob|data):/.test(url.protocol), (r) => r.abort())
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
  let problem = null
  try {
    await page.goto(base + link.hash)
    // Opened: the link was read, the model is open and the page moved on to the map.
    // Or not: it says so and goes back to the start page.
    await page.waitForFunction(
      () =>
        /Couldn’t open the shared model|isn’t here any more/.test(document.body.innerText) ||
        (location.hash.startsWith('#/map') && !location.hash.includes('share=') && !document.body.innerText.includes('Opening the shared')),
      null,
      { timeout: 240_000, polling: 500 },
    )
    const toast = await page.getByText(/Couldn’t open the shared model|isn’t here any more/).count()
    if (toast) problem = 'the page says it couldn’t open the model'
    // The browser store is written in batches, and a big model (with 2D results) takes a while
    // to write on a busy CI machine: look for it for up to 30 s rather than once.
    const readStore = () => page.evaluate(
      () =>
        new Promise((res) => {
          const r = indexedDB.open('saturday-swmm-viewer')
          r.onerror = () => res(null)
          r.onsuccess = () => {
            try {
              const g = r.result.transaction('files').objectStore('files').get('project')
              g.onsuccess = () => res(g.result ? { inp: g.result.inpName, run: g.result.results?.[0]?.label ?? null, runs: g.result.results?.length ?? 0 } : null)
              g.onerror = () => res(null)
            } catch {
              res(null)
            }
          }
        }),
    )
    let p = null
    for (let waited = 0; !p && waited <= 30_000; waited += 1000) {
      await page.waitForTimeout(1000)
      p = await readStore()
    }
    if (!problem && !p) problem = 'no model in the browser store'
    else if (!problem && p.inp !== link.inp) problem = `opened ${p.inp}, expected ${link.inp}`
    else if (!problem && link.run && p.run !== link.run) problem = `shows run "${p.run}", expected "${link.run}"`
    else if (!problem && p.runs < 1) problem = 'opened without its results'
  } catch (e) {
    problem = `didn’t open: ${String(e).split('\n')[0]}`
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(0)
  if (problem) {
    failures.push(`${link.name}: ${problem}${errors.length ? ` (page errors: ${errors.join(' | ')})` : ''}`)
    console.log(`FAIL ${link.name} (${secs} s): ${problem}`)
  } else console.log(`ok   ${link.name} (${secs} s)`)
  await ctx.close()
}
await browser.close()
if (failures.length) {
  console.log(`\n${failures.length} share link(s) broken:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('\nEvery share link opens.')
