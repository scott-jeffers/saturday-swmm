/**
 * The SWMM .inp language for the Monaco editor: colours for section headers,
 * comments, numbers and keywords; folding and an outline by section; hovers
 * that name the field under the pointer; go to definition and find references
 * for any object name. Registered once, shared by every INP editor.
 */
import type * as Monaco from 'monaco-editor'
import { analyzeInp, columnsOf, fieldAt, headerOf, KIND_LABEL, sectionAtLine, tokenize, type InpAnalysis } from './inpLint'
import { prettySection, SECTION_INFO } from './inpSections'

export const INP_LANGUAGE = 'swmm-inp'

type Model = Monaco.editor.ITextModel
const cache = new WeakMap<Model, { version: number; analysis: InpAnalysis }>()

/** The analysis of a model's current text, worked out once per edit. */
export function analysisOf(model: Model): InpAnalysis {
  const v = model.getVersionId()
  const hit = cache.get(model)
  if (hit && hit.version === v) return hit.analysis
  const analysis = analyzeInp(model.getValue())
  cache.set(model, { version: v, analysis })
  return analysis
}

const KEYWORDS = [
  'YES', 'NO', 'ON', 'OFF', 'NONE', 'ALL',
  'FREE', 'NORMAL', 'FIXED', 'TIDAL', 'TIMESERIES', 'FILE', 'TABULAR', 'FUNCTIONAL', 'CONSTANT', 'MONTHLY', 'DAILY', 'HOURLY', 'WEEKEND',
  'CIRCULAR', 'FORCE_MAIN', 'FILLED_CIRCULAR', 'RECT_CLOSED', 'RECT_OPEN', 'TRAPEZOIDAL', 'TRIANGULAR', 'HORIZ_ELLIPSE', 'VERT_ELLIPSE',
  'ARCH', 'PARABOLIC', 'POWER', 'RECT_TRIANGULAR', 'RECT_ROUND', 'MODBASKETHANDLE', 'EGG', 'HORSESHOE', 'GOTHIC', 'CATENARY',
  'SEMIELLIPTICAL', 'BASKETHANDLE', 'SEMICIRCULAR', 'IRREGULAR', 'CUSTOM', 'DUMMY', 'STREET',
  'INTENSITY', 'VOLUME', 'CUMULATIVE', 'IMPERVIOUS', 'PERVIOUS', 'OUTLET',
  'HORTON', 'MODIFIED_HORTON', 'GREEN_AMPT', 'MODIFIED_GREEN_AMPT', 'CURVE_NUMBER',
  'KINWAVE', 'DYNWAVE', 'STEADY', 'DEPTH', 'ELEVATION', 'BOTH', 'PARTIAL', 'FULL', 'EXTRAN', 'SLOT',
  'CFS', 'GPM', 'MGD', 'CMS', 'LPS', 'MLD', 'IN', 'MM', 'FLOW', 'CONCEN', 'MASS',
  'TRANSVERSE', 'SIDEFLOW', 'V-NOTCH', 'ROADWAY', 'SIDE', 'BOTTOM',
  'PUMP1', 'PUMP2', 'PUMP3', 'PUMP4', 'PUMP5', 'IDEAL', 'STORAGE', 'DIVERSION', 'PUMP', 'RATING', 'CONTROL', 'SHAPE', 'WEIR', 'CUTOFF', 'OVERFLOW',
  'RULE', 'IF', 'THEN', 'ELSE', 'AND', 'OR', 'PRIORITY', 'NODE', 'LINK', 'CONDUIT', 'ORIFICE', 'SIMULATION', 'SETTING', 'STATUS',
  'BC', 'RG', 'GR', 'IT', 'BR', 'PP', 'RD', 'RB', 'VS', 'GREEN_ROOF', 'ROOFTOP_DISCONNECTION',
  'SURFACE', 'SOIL', 'PAVEMENT', 'DRAIN', 'DRAINMAT', 'REMOVALS', 'NC', 'X1',
  'EXP', 'EXT', 'POW', 'SAT', 'EMC', 'RC', 'CBUILDUP', 'LINEAR', 'NONLINEAR',
]

let registered = false

export function registerInpLanguage(monaco: typeof Monaco) {
  if (registered) return
  registered = true
  monaco.languages.register({ id: INP_LANGUAGE, extensions: ['.inp'], aliases: ['SWMM input'] })
  monaco.languages.setLanguageConfiguration(INP_LANGUAGE, {
    comments: { lineComment: ';' },
    brackets: [['[', ']']],
    wordPattern: /[^\s;"]+/,
  })
  monaco.languages.setMonarchTokensProvider(INP_LANGUAGE, {
    ignoreCase: true,
    keywords: KEYWORDS,
    tokenizer: {
      root: [
        // The title is free text: no comments, numbers or keywords in it.
        [/^\s*\[TITLE\]/, { token: 'section', next: '@title' }],
        [/^\s*\[[^\]]*\]/, 'section'],
        [/;;.*$/, 'comment.header'],
        [/;.*$/, 'comment'],
        [/"[^"]*"?/, 'string'],
        [/\d{1,2}\/\d{1,2}\/\d{2,4}(?=[\s;]|$)/, 'number.date'],
        [/\d{1,2}:\d{2}(:\d{2})?(?=[\s;]|$)/, 'number.date'],
        [/[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?(?=[\s;]|$)/, 'number'],
        [/[^\s;"]+/, { cases: { '@keywords': 'keyword', '@default': 'identifier' } }],
        [/\s+/, 'white'],
      ],
      title: [
        [/^\s*\[[^\]]*\]/, { token: '@rematch', next: '@pop' }],
        [/.+/, 'identifier'],
      ],
    },
  })

  monaco.editor.defineTheme('swmm-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'section', foreground: '7ab2fa', fontStyle: 'bold' },
      { token: 'comment', foreground: '6a7383', fontStyle: 'italic' },
      { token: 'comment.header', foreground: '6a7383' },
      { token: 'number', foreground: 'b5cea8' },
      { token: 'number.date', foreground: 'd7ba7d' },
      { token: 'keyword', foreground: 'c586c0' },
      { token: 'string', foreground: 'ce9178' },
      { token: 'identifier', foreground: 'd4d4d4' },
    ],
    colors: {},
  })
  monaco.editor.defineTheme('swmm-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'section', foreground: '1f6fe0', fontStyle: 'bold' },
      { token: 'comment', foreground: '8a8f98', fontStyle: 'italic' },
      { token: 'comment.header', foreground: '8a8f98' },
      { token: 'number', foreground: '098658' },
      { token: 'number.date', foreground: '795e26' },
      { token: 'keyword', foreground: 'af00db' },
      { token: 'string', foreground: 'a31515' },
      { token: 'identifier', foreground: '1f2328' },
    ],
    colors: {},
  })

  monaco.languages.registerFoldingRangeProvider(INP_LANGUAGE, {
    provideFoldingRanges: (model) =>
      analysisOf(model)
        .sections.filter((s) => s.endLine > s.line)
        .map((s) => ({ start: s.line, end: trimEnd(model, s.endLine, s.line), kind: monaco.languages.FoldingRangeKind.Region })),
  })

  monaco.languages.registerDocumentSymbolProvider(INP_LANGUAGE, {
    displayName: 'Sections',
    provideDocumentSymbols: (model) =>
      analysisOf(model).sections.map((s) => {
        const end = trimEnd(model, s.endLine, s.line)
        const range = new monaco.Range(s.line, 1, end, model.getLineMaxColumn(end))
        return {
          name: `[${s.name}]`,
          detail: `${prettySection(s.name)} · ${s.rows} rows`,
          kind: monaco.languages.SymbolKind.Namespace,
          tags: [],
          range,
          selectionRange: new monaco.Range(s.line, 1, s.line, model.getLineMaxColumn(s.line)),
        }
      }),
  })

  monaco.languages.registerHoverProvider(INP_LANGUAGE, {
    provideHover: (model, pos) => {
      const line = model.getLineContent(pos.lineNumber)
      const a = analysisOf(model)
      const head = headerOf(line)
      if (head) {
        const info = SECTION_INFO[head]
        const s = a.sections.find((x) => x.line === pos.lineNumber)
        return {
          range: new monaco.Range(pos.lineNumber, 1, pos.lineNumber, line.length + 1),
          contents: [{ value: `**${prettySection(head)}** · ${s?.rows ?? 0} rows` }, ...(info ? [{ value: info }] : [])],
        }
      }
      const at = fieldAt(line, pos.column)
      if (!at) return null
      const sec = sectionAtLine(a.sections, pos.lineNumber)
      if (!sec || sec.name === 'TITLE') return null
      const col = columnsOf(sec.name)[at.index]
      const parts: { value: string }[] = []
      const where = `[${sec.name}] field ${at.index + 1}`
      parts.push({ value: col ? `**${col}** · ${where}` : where })
      const defs = a.defs.get(at.token.text)?.filter((d) => d.line !== pos.lineNumber)
      if (defs?.length) parts.push({ value: defs.map((d) => `${KIND_LABEL[d.kind]} in [${d.section}], line ${d.line}`).join('  \n') + '  \n_F12 or Ctrl+click to go there_' })
      return {
        range: new monaco.Range(pos.lineNumber, at.token.start + 1, pos.lineNumber, at.token.end + 1),
        contents: parts,
      }
    },
  })

  monaco.languages.registerDefinitionProvider(INP_LANGUAGE, {
    provideDefinition: (model, pos) => {
      const at = fieldAt(model.getLineContent(pos.lineNumber), pos.column)
      if (!at) return null
      const defs = analysisOf(model).defs.get(at.token.text) ?? []
      return defs.map((d) => ({ uri: model.uri, range: new monaco.Range(d.line, d.start, d.line, d.end) }))
    },
  })

  monaco.languages.registerReferenceProvider(INP_LANGUAGE, {
    provideReferences: (model, pos) => {
      const at = fieldAt(model.getLineContent(pos.lineNumber), pos.column)
      if (!at) return null
      return findUses(model, at.token.text).map((r) => ({ uri: model.uri, range: new monaco.Range(r.line, r.start, r.line, r.end) }))
    },
  })
}

/** Every place a name is used as a whole field (comments and the title left out). */
export function findUses(model: Model, id: string): { line: number; start: number; end: number }[] {
  const out: { line: number; start: number; end: number }[] = []
  const n = model.getLineCount()
  let inTitle = false
  for (let i = 1; i <= n; i++) {
    const line = model.getLineContent(i)
    const h = headerOf(line)
    if (h) {
      inTitle = h === 'TITLE'
      continue
    }
    if (inTitle || !line.includes(id)) continue
    for (const t of tokenize(line)) if (t.text === id) out.push({ line: i, start: t.start + 1, end: t.end + 1 })
  }
  return out
}

/** A section's last line, not counting blank lines before the next header. */
function trimEnd(model: Model, end: number, start: number): number {
  let e = Math.min(end, model.getLineCount())
  while (e > start && !model.getLineContent(e).trim()) e--
  return e
}
