import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeInp, fieldAt, sectionAtLine, tokenize } from './inpLint'

const EXAMPLES = join(__dirname, '../../../examples')
function inpFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return inpFiles(p)
    return f.toLowerCase().endsWith('.inp') ? [p] : []
  })
}

describe('analyzeInp', () => {
  it('finds no errors in the bundled examples', () => {
    for (const f of inpFiles(EXAMPLES)) {
      const a = analyzeInp(readFileSync(f, 'utf8'))
      expect(a.problems.filter((p) => p.severity === 'error').slice(0, 3), f).toEqual([])
      expect(a.sections.length, f).toBeGreaterThan(3)
    }
  })

  it('lists sections with their lines and rows', () => {
    const a = analyzeInp('[TITLE]\nhello\n\n[JUNCTIONS]\n;;Name Elev\nJ1 10\nJ2 12\n')
    expect(a.sections.map((s) => [s.name, s.line, s.endLine, s.rows])).toEqual([
      ['TITLE', 1, 3, 1],
      ['JUNCTIONS', 4, 8, 2],
    ])
    expect(sectionAtLine(a.sections, 6)?.name).toBe('JUNCTIONS')
    expect(a.defs.get('J2')?.[0]).toMatchObject({ kind: 'node', line: 7 })
  })

  it('flags the mistakes SWMM stops on', () => {
    const text = [
      '[JUNCTIONS]',
      'J1 10 5',
      'J1 11 5',
      'J2 abc',
      '[CONDUITS]',
      'C1 J1 J9 100 0.013 0 0',
      'C2 J1 J2 100',
      '[XSECTIONS]',
      'C1 CIRCULAR 1',
      '[BOGUS]',
      'x',
    ].join('\n')
    const a = analyzeInp(text)
    const msgs = a.problems.map((p) => `${p.line}:${p.severity}:${p.message}`)
    expect(msgs).toEqual([
      expect.stringMatching(/^3:error:J1 is already defined on line 2/),
      expect.stringMatching(/^4:error:Invert elev must be a number/),
      expect.stringMatching(/^6:error:There is no node called “J9”/),
      expect.stringMatching(/^7:error:\[CONDUITS\] rows need at least 7 fields; this one has 4/),
      expect.stringMatching(/^10:warning:EPA SWMM doesn’t know a \[BOGUS\]/),
    ])
    expect(a.errors).toBe(4)
    expect(a.warnings).toBe(1)
  })

  it('reads quoted fields and stops at comments', () => {
    expect(tokenize('S1  "a b" 3 ;note').map((t) => t.text)).toEqual(['S1', '"a b"', '3'])
    expect(fieldAt('J1   10.5  6', 7)?.index).toBe(1)
  })
})
