import { describe, expect, it } from 'vitest'
import { parseInp } from '../viewer/inp'
import { checkModel } from '../viewer/tools'
import { flagKey, flagName, flagProblem, groupByFlag, parseFlags, SOURCE_FIELDS, sourceDef, sourceField, withoutFlags } from './flags'

const row = (...values: string[]) => ({ values, comment: '' })
const flags = parseFlags(
  [row('inspected', 'boolean', 'Seen on site?'), row('ROUGHNESS_SOURCE', 'STRING'), row('PRIORITY', 'INTEGER')],
  [row('LINK', 'C1', 'INSPECTED', 'true'), row('link', 'c2', 'Inspected', '0'), row('LINK', 'C1', 'ROUGHNESS_SOURCE', 'ESTIMATED'), row('SUBCATCH', 'S1', 'LOOSE', 'x'), row('NODE', 'J1')],
)

describe('parseFlags', () => {
  it('reads names in any case, booleans as YES/NO, and undeclared flags as text', () => {
    expect(flags.defs.map((d) => [d.name, d.type])).toEqual([['INSPECTED', 'BOOLEAN'], ['ROUGHNESS_SOURCE', 'STRING'], ['PRIORITY', 'INTEGER'], ['LOOSE', 'STRING']])
    expect(flags.values.get(flagKey('link', 'C1'))).toEqual({ INSPECTED: 'YES', ROUGHNESS_SOURCE: 'ESTIMATED' })
    expect(flags.values.get(flagKey('link', 'C2'))).toEqual({ INSPECTED: 'NO' })
    expect(flags.values.get(flagKey('subcatchment', 'S1'))).toEqual({ LOOSE: 'x' })
  })
})

it('groups elements by value, not marked last', () => {
  const g = groupByFlag(flags, flags.defs[0]!, 'link', ['C1', 'C2', 'C3'])
  expect(g.map((x) => [x.label, x.ids])).toEqual([['Yes', ['C1']], ['No', ['C2']], ['Not marked', ['C3']]])
})

it('groups the least used of many values together, losing none', () => {
  const ids = Array.from({ length: 30 }, (_, i) => `J${i}`)
  const f = parseFlags([row('N', 'INTEGER')], ids.map((id, i) => row('NODE', id, 'N', String(i % 12))))
  const g = groupByFlag(f, f.defs[0]!, 'node', ids)
  expect(g).toHaveLength(8)
  expect(g.at(-1)!.label).toBe('Other values')
  expect(g.flatMap((x) => x.ids).sort()).toEqual([...ids].sort())
})

it('names a source flag after its field, and knows it again', () => {
  for (const [f] of Object.values(SOURCE_FIELDS).flat()) expect(sourceField(sourceDef(f))).toBe(f)
  expect(sourceField({ name: 'WATER_SOURCE', type: 'STRING' })).toBeNull()
  expect(flagName(' Field checked? ')).toBe('FIELD_CHECKED')
})

it('says what a value has to be', () => {
  expect(flagProblem('INTEGER', '1.5')).toMatch(/whole/)
  expect(flagProblem('REAL', '1.5')).toBeNull()
  expect(flagProblem('STRING', 'a "b"')).toMatch(/quotes/)
})

it('leaves the flags out of what EPA SWMM runs, and nothing else', () => {
  const text = '[TITLE]\r\nx\r\n\r\n[USER_FLAGS]\r\nA BOOLEAN\r\n\r\n[user_flag_values]\r\nNODE J1 A YES\r\n\r\n[MAP]\r\nUNITS None'
  expect(withoutFlags(text)).toBe('[TITLE]\r\nx\r\n\r\n[MAP]\r\nUNITS None')
  expect(withoutFlags('[TITLE]\nUSER_FLAGS\n')).toBe('[TITLE]\nUSER_FLAGS\n')
})

it('the model check reports flags OpenSWMM would misread', () => {
  const m = parseInp('[JUNCTIONS]\nJ1 0 5\n\n[USER_FLAGS]\nN INTEGER\n\n[USER_FLAG_VALUES]\nNODE J1 N lots\nNODE GONE N 1\nPIPE C1 N 1\nNODE J1 M x\n')
  const said = checkModel(m).issues.map((i) => i.message).join(' ')
  for (const part of ['isn’t INTEGER', 'GONE, which doesn’t exist', '“PIPE”', 'M has values but isn’t declared']) expect(said).toContain(part)
})
