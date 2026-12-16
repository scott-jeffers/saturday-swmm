// @vitest-environment node
/**
 * Keeps the EPANET viewer apart from the SWMM app, so work on one can't break the other:
 * - SWMM code may import only epanet/entry.ts (App.tsx may also lazy-load the page).
 * - entry.ts imports nothing.
 * - EPANET code may import only the shared building blocks listed in SHARED, never SWMM code.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '..')
const EP = resolve(__dirname)
const SHARED = ['components/ui', 'lib/cn', 'lib/theme', 'lib/projection']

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
})
