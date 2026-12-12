/**
 * Convert XPSWMM .xp files to SWMM5 .inp with Bob Dickinson's xp-to-swmm-bridge parser and builder
 * (lib/, MIT) plus lib/inp-repair.ts. Usage: npx tsx convert.ts <in dir> <out dir>
 * Writes <name>.inp for each input and report.json with counts and every repair made.
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { XPParser } from './lib/xp-parser'
import { buildINP } from './lib/swmm5-builder'
import { repairINP } from './lib/inp-repair'

const [inDir, outDir] = process.argv.slice(2)
const report: Record<string, unknown> = {}
for (const f of readdirSync(inDir).filter((f) => /\.xp$/i.test(f))) {
  const p = new XPParser().parse(readFileSync(join(inDir, f), 'latin1'))
  const { inp, notes } = repairINP(buildINP(p))
  const stem = f.replace(/\.xp$/i, '')
  writeFileSync(join(outDir, stem + '.inp'), inp)
  report[stem] = { nodes: p.nodes.length, links: p.links.length, inflows: p.timeSeries.length, parserWarnings: p.warnings, repairs: notes }
}
writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2))
