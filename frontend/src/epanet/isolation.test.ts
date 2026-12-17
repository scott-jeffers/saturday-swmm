// @vitest-environment node
/**
 * Keeps the EPANET viewer apart from the SWMM app, so work on one can't break the other:
 * - SWMM code may import only epanet/entry.ts (App.tsx may also lazy-load the page).
 * - entry.ts imports nothing.
 * - EPANET code may import only the shared building blocks listed in SHARED, never SWMM code.
 * - Those shared blocks (and everything they pull in) never reach SWMM project, viewer, share-link
 *   or results state, so a change to SWMM data code can't leak into the EPANET viewer, and the
 *   EPANET viewer can't change what SWMM pages load.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '..')
const EP = resolve(__dirname)
const SHARED = [
  'components/ui',
  'lib/cn',
  'lib/theme',
  'lib/projection',
  'lib/crsCatalog',
  // Engine-neutral map tools, shared with the SWMM map as they are (no copies).
  'components/map/MeasureTool',
  'components/map/cursorReadout',
  'components/map/MapLabels',
  'components/map/MapCanvas',
  'components/map/PrintMapDialog',
  'components/map/layers/terrain',
  'components/map/layers/buildings',
  'components/map/layers/topo',
  'lib/mapRegistry',
  'components/map/layers/haze',
  'components/map/layers/bridges',
  'components/map/layers/PipeFlowLayer',
  'components/map/layers/GisBackgroundLayer',
  'components/map/layers/demSampler',
  'components/map/PlaceSearch',
  'components/map/GraduatedEditor',
  'components/map/MapContextMenu',
  'lib/graduated',
  'lib/gisSources',
  'lib/mapRecorder',
  'lib/zip',
]
/** What a shared block must never pull in, even indirectly: SWMM model, project, results and share-link code. */
const SWMM_STATE = [
  'epanet/',
  'viewer/',
  'pages/',
  'hooks/',
  'store/',
  'lib/shareLink',
  'lib/networkCache',
  'lib/projectQueries',
  'lib/elementAttributes',
  'lib/resultsSymbology',
  'components/map/NetworkMap',
  'components/results/',
]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return files(p)
    return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : []
  })
}
function imports(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const out: string[] = []
  for (const m of text.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g)) out.push(m[1] ?? m[2] ?? m[3])
  return out.filter((s) => s.startsWith('.'))
}
/** Runtime imports only: `import type` is erased at build time, so it can't pull code in. */
function runtimeImports(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const out: string[] = []
  for (const m of text.matchAll(/^(?:import|export)\s+(?!type\s)[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^import\s+['"]([^'"]+)['"]/gm)) out.push(m[1] ?? m[2] ?? m[3])
  return out.filter((s) => s.startsWith('.'))
}
function sourceFile(r: string): string | null {
  for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const p = join(SRC, r + ext)
    try {
      if (statSync(p).isFile()) return p
    } catch {
      /* try the next */
    }
  }
  return null
}
const rel = (p: string) => relative(SRC, p).replace(/\\/g, '/').replace(/\.(tsx?|js)$/, '').replace(/\/index$/, '')
const target = (file: string, spec: string) => rel(resolve(dirname(file), spec.replace(/\?.*$/, '')))

describe('EPANET viewer isolation', () => {
  it('SWMM code reaches EPANET only through epanet/entry', () => {
    const bad: string[] = []
    for (const f of files(SRC).filter((f) => !f.startsWith(EP))) {
      for (const s of imports(f)) {
        const t = target(f, s)
        if (!t.startsWith('epanet/')) continue
        if (t === 'epanet/entry') continue
        if (rel(f) === 'App' && t === 'epanet/EpanetPage') continue
        bad.push(`${rel(f)} → ${t}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('entry.ts imports nothing', () => {
    expect(imports(join(EP, 'entry.ts'))).toEqual([])
  })

  it('EPANET code uses only shared building blocks, never SWMM code', () => {
    const bad: string[] = []
    for (const f of files(EP)) {
      for (const s of imports(f)) {
        const t = target(f, s)
        if (t.startsWith('epanet/')) continue
        if (SHARED.some((ok) => t === ok || t.startsWith(`${ok}/`))) continue
        bad.push(`${rel(f)} → ${t}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('shared building blocks never reach SWMM model, results or share-link code', () => {
    const bad: string[] = []
    for (const start of SHARED) {
      const first = sourceFile(start)
      expect(first, `${start} exists`).not.toBeNull()
      const seen = new Set<string>()
      const stack: [string, string[]][] = [[first!, [start]]]
      while (stack.length) {
        const [f, path] = stack.pop()!
        if (seen.has(f)) continue
        seen.add(f)
        for (const s of runtimeImports(f)) {
          const t = target(f, s)
          if (SWMM_STATE.some((x) => t === x || t.startsWith(x.endsWith('/') ? x : `${x}/`) || (x.endsWith('/') && t.startsWith(x)))) {
            bad.push([...path, t].join(' → '))
            continue
          }
          const next = sourceFile(t)
          if (next) stack.push([next, [...path, t]])
        }
      }
    }
    expect(bad).toEqual([])
  })
})
