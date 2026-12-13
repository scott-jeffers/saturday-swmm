import { describe, expect, it } from 'vitest'
import { autoColourBy, fullPipeFlow, groupPanes, keyOf, niceTicks, parseKey, parseStamp, pctChange, referenceLines, sameSeries, styleFor, timeTicks, uniqueKeys, type PaneSeries } from './graphs'
import { indexAt, valueAt, type ChartLine } from '../components/results/graphs/GraphChart'

const ps = (key: string, label: string, unit: string): PaneSeries => ({ key, ref: parseKey(key)!, label, unit, rain: label === 'Rainfall' })

describe('series keys', () => {
  it('reads the old map keys with their usual variable', () => {
    expect(parseKey('node:J1')).toEqual({ kind: 'node', id: 'J1', variable: 'depth' })
    expect(parseKey('link:C1|velocity')).toEqual({ kind: 'link', id: 'C1', variable: 'velocity' })
    expect(parseKey('system:rainfall')).toEqual({ kind: 'system', id: 'rainfall', variable: 'rainfall' })
    expect(parseKey('ts:DESIGN-2')).toEqual({ kind: 'ts', id: 'DESIGN-2', variable: '' })
    expect(parseKey('bad')).toBeNull()
  })
  it('writes the usual variable without a suffix, so both spellings match', () => {
    expect(keyOf({ kind: 'node', id: 'J1', variable: 'depth' })).toBe('node:J1')
    expect(keyOf({ kind: 'node', id: 'J1', variable: 'head' })).toBe('node:J1|head')
    expect(sameSeries('node:J1', 'node:J1|depth')).toBe(true)
    expect(uniqueKeys(['node:J1', 'node:J1|depth', 'node:J1|head'])).toEqual(['node:J1', 'node:J1|head'])
  })
})

describe('panes', () => {
  it('puts each unit in its own pane, rainfall first', () => {
    const panes = groupPanes([ps('node:OF1|total_inflow', 'Total inflow', 'CFS'), ps('node:SU1', 'Depth', 'ft'), ps('system:rainfall', 'Rainfall', 'in/hr'), ps('link:C1', 'Flow', 'CFS')])
    expect(panes.map((p) => p.unit)).toEqual(['in/hr', 'CFS', 'ft'])
    expect(panes[0]!.rain).toBe(true)
    // Two variables share the flow unit: the pane is named for the unit.
    expect(panes[1]!.title).toBe('Flow (cfs)')
    expect(panes[2]!.title).toBe('Depth (ft)')
  })
  it('gives system runoff its own pane next to outfall flow and flooding', () => {
    const panes = groupPanes([ps('system:rainfall', 'Rainfall', 'in/hr'), ps('system:runoff', 'Runoff', 'CFS'), ps('system:outflow', 'Outfall outflow', 'CFS'), ps('system:flooding', 'Flooding', 'CFS')])
    expect(panes.map((p) => p.title)).toEqual(['Rainfall (in/hr)', 'Runoff into the system (cfs)', 'Outfall flow and flooding (cfs)'])
  })
  it('keeps rates that are not rainfall (LID inflow) out of the rain pane', () => {
    const panes = groupPanes([ps('system:rainfall', 'Rainfall', 'in/hr'), ps('lid:S1', 'Total inflow', 'in/hr')])
    expect(panes.map((p) => [p.title, p.rain])).toEqual([['Rainfall (in/hr)', true], ['Total inflow (in/hr)', false]])
  })
  it('colours by run when each pane has one series, by series otherwise', () => {
    const one = groupPanes([ps('node:OF1|total_inflow', 'Total inflow', 'CFS'), ps('node:SU1', 'Depth', 'ft')])
    expect(autoColourBy(one, 2)).toBe('run')
    expect(autoColourBy(one, 1)).toBe('element')
    const two = groupPanes([ps('link:C1', 'Flow', 'CFS'), ps('link:C2', 'Flow', 'CFS')])
    expect(autoColourBy(two, 2)).toBe('element')
  })
  it('keeps a colour with its series, and gives runs line styles', () => {
    expect(styleFor(1, 0, 'element')).toEqual(styleFor(1, 0, 'element'))
    expect(styleFor(1, 0, 'element').color).not.toBe(styleFor(0, 0, 'element').color)
    expect(styleFor(1, 1, 'element').color).toBe(styleFor(1, 0, 'element').color)
    expect(styleFor(1, 1, 'element').dash).not.toBe(styleFor(1, 0, 'element').dash)
    expect(styleFor(0, 1, 'run').color).toBe(styleFor(3, 1, 'run').color)
  })
})

describe('reference lines', () => {
  const nodes = new Map<string, Record<string, unknown>>([
    ['A', { id: 'A', elevation: 100, max_depth: 6 }],
    ['B', { id: 'B', elevation: 99, max_depth: 5 }],
  ])
  const features = new Map<string, Record<string, unknown>>([
    ['node:A', { object_type: 'node', id: 'A', elevation: 100, max_depth: 6 }],
    ['link:C', { object_type: 'link', id: 'C', link_kind: 'conduit', shape: 'CIRCULAR', diameter: 2, roughness: 0.013, length: 100, from_node: 'A', to_node: 'B', in_offset: 0, out_offset: 0 }],
  ])
  it('gives max depth, rim and full-pipe flow', () => {
    const [depth] = groupPanes([ps('node:A', 'Depth', 'ft')])
    expect(referenceLines(depth!, features, nodes, 'CFS')).toEqual([{ value: 6, label: 'Max depth' }])
    const [head] = groupPanes([ps('node:A|head', 'Head', 'ft')])
    expect(referenceLines(head!, features, nodes, 'CFS')).toEqual([{ value: 106, label: 'Rim' }])
    const [flow] = groupPanes([ps('link:C', 'Flow', 'CFS')])
    const q = referenceLines(flow!, features, nodes, 'CFS')[0]!
    expect(q.label).toBe('Full-pipe flow')
    // 2 ft pipe at 1 % slope, n = 0.013: about 22.6 cfs.
    expect(q.value).toBeCloseTo(22.6, 0)
  })
  it('gives no full-pipe flow for a pipe that runs uphill', () => {
    expect(fullPipeFlow({ shape: 'CIRCULAR', diameter: 1, roughness: 0.013, length: 10, from_node: 'B', to_node: 'A' }, nodes, 'CFS')).toBeNull()
  })
})

describe('axes', () => {
  it('makes round ticks', () => {
    expect(niceTicks(0, 226, 4)).toEqual([0, 100, 200, 300])
    expect(niceTicks(0, 5.6, 4)).toEqual([0, 2, 4, 6])
  })
  it('puts time ticks on the clock', () => {
    // A run starting at 00:05 still gets ticks on the hour.
    const t = timeTicks(0, 12, 7, 5 / 60)
    expect(t[0]! + 5 / 60).toBeCloseTo(2)
    expect(t.length).toBeLessThanOrEqual(7)
  })
  it('reads report times as UTC', () => {
    expect(parseStamp('2024-06-01 00:05:00')).toBe(Date.UTC(2024, 5, 1, 0, 5, 0))
    expect(parseStamp('2024-06-01T13:00')).toBe(Date.UTC(2024, 5, 1, 13, 0, 0))
  })
  it('says the change from the baseline', () => {
    expect(pctChange(172, 226)).toBe('−24%')
    expect(pctChange(1, 0)).toBe('—')
  })
})

describe('reading a line', () => {
  const line = (step: ChartLine['step']): ChartLine => ({ id: 'x', label: 'x', color: '', dash: '', xs: [1, 2, 3], ys: [10, 20, 40], step })
  it('finds the last point at or before a time', () => {
    expect(indexAt([1, 2, 3], 0.5)).toBe(-1)
    expect(indexAt([1, 2, 3], 2.5)).toBe(1)
  })
  it('joins lines and holds steps', () => {
    expect(valueAt(line('line'), 2.5)).toBe(30)
    expect(valueAt(line('after'), 2.5)).toBe(20)
    // Reported rainfall covers the step that ends at it.
    expect(valueAt(line('before'), 2.5)).toBe(40)
    expect(valueAt(line('before'), 0.5)).toBe(10)
    expect(valueAt(line('line'), 3.5)).toBeNull()
  })
})

describe('format helpers', () => {
  it('log ticks run over whole decades', async () => {
    const { logTicks } = await import('./graphs')
    expect(logTicks(0.01, 10)).toEqual([0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10])
    expect(logTicks(1, 1e6)).toEqual([1, 10, 100, 1000, 10000, 100000, 1e6])
  })
  it('a series in its own pane gets a pane of its own', async () => {
    const { groupPanes, parseKey } = await import('./graphs')
    const a = { key: 'node:A', ref: parseKey('node:A')!, label: 'Depth', unit: 'ft' }
    const b = { key: 'node:B', ref: parseKey('node:B')!, label: 'Depth', unit: 'ft', own: true }
    const panes = groupPanes([a, b])
    expect(panes.map((p) => p.key)).toEqual(['ft', 'own:node:B'])
    expect(panes[1]!.title).toBe('B depth (ft)')
  })
})
