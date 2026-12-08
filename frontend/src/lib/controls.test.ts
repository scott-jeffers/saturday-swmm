import { describe, expect, it } from 'vitest'
import { checkDeclarations, freeName, hoursLabel, insertClause, moveRule, parseControls, parseRule, replacePreamble, replaceRule, rulesByTarget, type KnownIds } from './controls'

const BELLINGE = `RULE VACIADO_ON
IF NODE G71F06R DEPTH < 0.36
AND NODE G72K020 DEPTH < 0.40
AND PUMP P1 TIMECLOSED > 00:02
THEN PUMP P1 STATUS = ON
RULE GATE
; close the gate in rain
IF NODE G72K020 DEPTH > 0.43
OR SIMULATION TIME > 12
THEN ORIFICE OR1 SETTING = 0
AND PUMP P1 STATUS = OFF
ELSE ORIFICE OR1 SETTING = 1
PRIORITY 2`

describe('control rules', () => {
  it('reads rules, conditions and actions', () => {
    const d = parseControls(BELLINGE)
    expect(d.rules.map((r) => r.name)).toEqual(['VACIADO_ON', 'GATE'])
    const [a, b] = d.rules
    expect(a.errors).toEqual([])
    expect(a.conditions[2]).toMatchObject({ join: 'AND', left: { object: 'PUMP', id: 'P1', attr: 'TIMECLOSED' }, op: '>', right: '00:02' })
    expect(b.conditions[1]).toMatchObject({ join: 'OR', left: { object: 'SIMULATION', attr: 'TIME' } })
    expect(b.actions.map((x) => `${x.branch} ${x.target.id} ${x.value}`)).toEqual(['THEN OR1 0', 'THEN P1 OFF', 'ELSE OR1 1'])
    expect(b.priority).toBe(2)
    expect(b.errors).toEqual([])
  })

  it('reports mistakes in plain words', () => {
    const d = parseControls('RULE X\nIF NODE J9 DEPTH 3\nTHEN NODE J1 STATUS = ON', { nodes: new Set(['J1']) })
    expect(d.rules[0].errors.join(' ')).toMatch(/comparison/)
    expect(d.rules[0].errors.join(' ')).toMatch(/actions change a PUMP/)
    const u = parseControls('RULE Y\nIF NODE J9 DEPTH > 3\nTHEN PUMP P1 STATUS = ON', { nodes: new Set(['J1']), links: new Set(['P1']) })
    expect(u.rules[0].errors).toEqual(['Line 2: there is no node J9 in the model.'])
  })

  it('compares two variables and uses declared names', () => {
    const d = parseControls('VARIABLE N1_D = NODE N1 DEPTH\nRULE R\nIF N1_D > NODE N2 DEPTH\nTHEN WEIR W1 SETTING = CURVE C1')
    const r = d.rules[0]
    expect(r.errors).toEqual([])
    expect(r.conditions[0].left.kind).toBe('variable')
    expect(r.conditions[0].right).toMatchObject({ object: 'NODE', id: 'N2', attr: 'DEPTH' })
    expect(r.actions[0].value).toBe('CURVE C1')
    expect(d.preamble).toMatch(/VARIABLE/)
  })

  it('replaces one rule and keeps the rest as written', () => {
    const t = replaceRule(BELLINGE, 0, 'RULE NEW\nIF NODE A DEPTH > 1\nTHEN PUMP P1 STATUS = ON')
    expect(t).toContain('; close the gate in rain')
    expect(parseControls(t).rules.map((r) => r.name)).toEqual(['NEW', 'GATE'])
    expect(parseControls(replaceRule(t, 1, null)).rules.map((r) => r.name)).toEqual(['NEW'])
    expect(parseControls(replaceRule(t, -1, 'RULE Z\nIF NODE A DEPTH > 1\nTHEN PUMP P1 STATUS = ON')).rules.length).toBe(3)
  })

  it('keeps every other line, blank lines included, as written', () => {
    const t = ';; header\n\nRULE A\nIF NODE N DEPTH > 1\nTHEN PUMP P STATUS = ON\n\nRULE B\nIF NODE N DEPTH < 1\nTHEN PUMP P STATUS = OFF'
    expect(replaceRule(t, 0, parseControls(t).rules[0].text)).toBe(t)
    const added = replaceRule(t, -1, 'RULE C\nIF NODE N DEPTH > 2\nTHEN PUMP P STATUS = ON')
    expect(added).toBe(t + '\n\nRULE C\nIF NODE N DEPTH > 2\nTHEN PUMP P STATUS = ON')
    expect(replaceRule(added, 2, null)).toBe(t)
  })

  it('finds what each rule controls', () => {
    expect(rulesByTarget(parseControls(BELLINGE).rules).get('P1')).toEqual(['VACIADO_ON', 'GATE'])
    expect(hoursLabel('00:02')).toBe('2 min')
    expect(hoursLabel('1.5')).toBe('1 h 30 min')
  })
})

// Each case was run through EPA SWMM 5.2 (swmm-toolkit 0.17) against the
// Philadelphia sanitary example: true means the engine opened the model.
const PHILLY: KnownIds = {
  nodes: new Set(['WPCP_WETWELL']),
  links: new Set(['P_WPCP_1', 'P_WPCP_2', 'G_EQ_DRAIN', 'W_RELIEF', 'S0001']),
  gages: new Set(['RG_NORTHEAST']),
  curves: new Set(['EQ_BASIN_CURVE']),
  timeseries: new Set(['RAIN_2YR']),
  linkKinds: new Map([['P_WPCP_1', 'pump'], ['P_WPCP_2', 'pump'], ['G_EQ_DRAIN', 'orifice'], ['W_RELIEF', 'weir'], ['S0001', 'conduit']]),
}
const IF = 'RULE R1\nIF NODE WPCP_WETWELL DEPTH > 1\n'
const ON = '\nTHEN PUMP P_WPCP_2 STATUS = ON'
const ENGINE: [string, string, boolean][] = [
  ['pump on', IF + 'THEN PUMP P_WPCP_1 STATUS = ON', true],
  ['pump open', IF + 'THEN PUMP P_WPCP_1 STATUS = OPEN', false],
  ['pump setting', IF + 'THEN PUMP P_WPCP_1 SETTING = 0.5', true],
  ['orifice status', IF + 'THEN ORIFICE G_EQ_DRAIN STATUS = OPEN', false],
  ['orifice 1.5', IF + 'THEN ORIFICE G_EQ_DRAIN SETTING = 1.5', false],
  ['orifice -1', IF + 'THEN ORIFICE G_EQ_DRAIN SETTING = -1', false],
  ['orifice abc', IF + 'THEN ORIFICE G_EQ_DRAIN SETTING = abc', false],
  ['weir setting', IF + 'THEN WEIR W_RELIEF SETTING = 0.3', true],
  ['weir as orifice', IF + 'THEN ORIFICE W_RELIEF SETTING = 0.3', false],
  ['LINK action', IF + 'THEN LINK P_WPCP_1 STATUS = ON', false],
  ['curve', IF + 'THEN PUMP P_WPCP_1 SETTING = CURVE EQ_BASIN_CURVE', true],
  ['missing curve', IF + 'THEN PUMP P_WPCP_1 SETTING = CURVE NOPE', false],
  ['missing series', IF + 'THEN PUMP P_WPCP_1 SETTING = TIMESERIES NOPE', false],
  ['pid', IF + 'THEN ORIFICE G_EQ_DRAIN SETTING = PID 0.1 0 0', true],
  ['short pid', IF + 'THEN ORIFICE G_EQ_DRAIN SETTING = PID 0.1', false],
  ['pump flow', 'RULE R1\nIF PUMP P_WPCP_1 FLOW > 1' + ON, true],
  ['pump depth', 'RULE R1\nIF PUMP P_WPCP_1 DEPTH > 0' + ON, false],
  ['pump status open', 'RULE R1\nIF PUMP P_WPCP_1 STATUS = OPEN' + ON, true],
  ['link status on', 'RULE R1\nIF LINK P_WPCP_1 STATUS = ON' + ON, true],
  ['orifice timeopen', 'RULE R1\nIF ORIFICE G_EQ_DRAIN TIMEOPEN > 1' + ON, true],
  ['link setting', 'RULE R1\nIF LINK G_EQ_DRAIN SETTING > 0.1' + ON, false],
  ['link maxdepth', 'RULE R1\nIF LINK S0001 MAXDEPTH > 1' + ON, false],
  ['link fulldepth', 'RULE R1\nIF LINK G_EQ_DRAIN FULLDEPTH > 1' + ON, true],
  ['node flow', 'RULE R1\nIF NODE WPCP_WETWELL FLOW > 1' + ON, false],
  ['node fulldepth', 'RULE R1\nIF NODE WPCP_WETWELL FULLDEPTH > 1' + ON, false],
  ['junction word', 'RULE R1\nIF JUNCTION WPCP_WETWELL DEPTH > 1' + ON, false],
  ['subcatch word', 'RULE R1\nIF SUBCATCH S1 RUNOFF > 1' + ON, false],
  ['raingage word', 'RULE R1\nIF RAINGAGE RG_NORTHEAST INTENSITY > 1' + ON, false],
  ['gage 6-hr', 'RULE R1\nIF GAGE RG_NORTHEAST 6-HR_DEPTH > 1' + ON, true],
  ['gage 49-hr', 'RULE R1\nIF GAGE RG_NORTHEAST 49-HR_DEPTH > 1' + ON, false],
  ['gage depth', 'RULE R1\nIF GAGE RG_NORTHEAST DEPTH > 1' + ON, false],
  ['text value', 'RULE R1\nIF NODE WPCP_WETWELL DEPTH > abc' + ON, false],
  ['decimal priority', IF + 'THEN PUMP P_WPCP_1 STATUS = ON\nPRIORITY 1.5', true],
  ['date', 'RULE R1\nIF SIMULATION DATE > 01/01/2020' + ON, true],
  ['day 9', 'RULE R1\nIF SIMULATION DAY > 9' + ON, false],
  ['time abc', 'RULE R1\nIF SIMULATION TIME > abc' + ON, false],
  ['time h:mm', 'RULE R1\nIF SIMULATION TIME > 0:30' + ON, true],
  ['clocktime', 'RULE R1\nIF SIMULATION CLOCKTIME > 10:00:00' + ON, true],
  ['two THEN', IF + 'THEN PUMP P_WPCP_1 STATUS = ON\nTHEN PUMP P_WPCP_2 STATUS = ON', false],
  ['OR then AND', 'RULE R1\nIF NODE WPCP_WETWELL DEPTH > 1\nOR NODE WPCP_WETWELL DEPTH > 2\nAND NODE WPCP_WETWELL DEPTH > 3' + ON, true],
  ['OR first', 'RULE R1\nOR NODE WPCP_WETWELL DEPTH > 1' + ON, false],
  ['variable', 'VARIABLE D1 = NODE WPCP_WETWELL DEPTH\nRULE R1\nIF D1 > 1' + ON, true],
  ['variable after use', 'RULE R1\nIF D1 > 1' + ON + '\nVARIABLE D1 = NODE WPCP_WETWELL DEPTH', false],
  ['lower case', 'rule r1\nif node WPCP_WETWELL depth > 1\nthen pump P_WPCP_2 status = on', true],
]

describe('control rules as EPA SWMM reads them', () => {
  it.each(ENGINE)('%s', (_name, text, ok) => {
    const d = parseControls(text, PHILLY)
    const errors = [...d.rules.flatMap((r) => r.errors), ...checkDeclarations(d.preamble, PHILLY)]
    expect(errors.length === 0, errors.join(' ')).toBe(ok)
  })

  it('checks VARIABLE and EXPRESSION lines', () => {
    expect(checkDeclarations('VARIABLE D1 = NODE WPCP_WETWELL DEPTH\nEXPRESSION E1 = abs(D1) - 2', PHILLY)).toEqual([])
    expect(checkDeclarations('VARIABLE D1 = NODE NOPE DEPTH', PHILLY).join(' ')).toMatch(/no node NOPE/)
    expect(checkDeclarations('VARIABLE DEPTH = NODE WPCP_WETWELL DEPTH', PHILLY).join(' ')).toMatch(/attribute name/)
    expect(checkDeclarations('VARIABLE D1 = NODE WPCP_WETWELL DEPTH\nEXPRESSION E1 = D1 + NOPE', PHILLY).join(' ')).toMatch(/NOPE isn’t a variable/)
  })

  it('moves rules and edits the preamble without touching the rest', () => {
    const t = 'VARIABLE A = NODE N DEPTH\n\nRULE A1\nIF A > 1\nTHEN PUMP P STATUS = ON\n\nRULE B1\nIF A < 1\nTHEN PUMP P STATUS = OFF'
    expect(parseControls(moveRule(t, 1, -1)).rules.map((r) => r.name)).toEqual(['B1', 'A1'])
    expect(moveRule(moveRule(t, 1, -1), 0, 1)).toBe(t)
    expect(replacePreamble(t, 'VARIABLE A = NODE N DEPTH')).toBe(t)
    expect(replacePreamble(t, '')).toBe(t.slice(t.indexOf('RULE')))
    expect(freeName('A1', ['A1', 'A1_2'])).toBe('A1_3')
  })
})

describe('insertClause', () => {
  it('puts each clause where SWMM expects it', () => {
    let t = 'RULE R'
    t = insertClause(t, 'then', 'PUMP P STATUS = ON')
    t = insertClause(t, 'condition', 'NODE N DEPTH > 1')
    t = insertClause(t, 'priority', '2')
    t = insertClause(t, 'else', 'PUMP P STATUS = OFF')
    t = insertClause(t, 'condition', 'SIMULATION TIME > 1', 'OR')
    t = insertClause(t, 'then', 'ORIFICE O SETTING = 0.5')
    t = insertClause(t, 'priority', '3')
    expect(t).toBe(
      'RULE R\nIF NODE N DEPTH > 1\nOR SIMULATION TIME > 1\nTHEN PUMP P STATUS = ON\nAND ORIFICE O SETTING = 0.5\nELSE PUMP P STATUS = OFF\nPRIORITY 3',
    )
    expect(parseRule(t).errors).toEqual([])
  })
})
