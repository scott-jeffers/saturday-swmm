import { DiffEditor, Editor, type BeforeMount } from '@monaco-editor/react'
import type * as Monaco from 'monaco-editor'
import { ClipboardPaste, Copy, Crosshair, FoldVertical, ListTree, Scissors, Search, Table2, UnfoldVertical, ZoomIn } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { columnsOf, fieldAt, headerOf, KIND_LABEL, mapKind, sectionAtLine, type InpAnalysis } from '../lib/inpLint'
import { analysisOf, INP_LANGUAGE, registerInpLanguage } from '../lib/inpMonaco'
import { focusOnMap } from '../lib/mapFocus'
import '../lib/monacoSetup'
import { useResolvedTheme } from '../lib/theme'
import { MapContextMenu, type MenuItem } from './map/MapContextMenu'

export type InpEditorCommand = 'find' | 'replace' | 'goto' | 'nextProblem' | 'foldAll' | 'unfoldAll'
export type InpCursor = { line: number; column: number; section: string | null; field: string | null }

interface InpEditorProps {
  value: string
  onChange: (value: string) => void
  readOnly?: boolean
  /** Monaco language; anything but the default is a plain code editor (the Python console). */
  language?: string
  /** Change the nonce to move the cursor to a line. */
  jump?: { line: number; nonce: number } | null
  /** Change the nonce to run a command. */
  command?: { what: InpEditorCommand; nonce: number } | null
  /** Show the text side by side with this one (the parent scenario's), changes highlighted. */
  compareWith?: string | null
  onSave?: () => void
  onCursor?: (c: InpCursor) => void
  onAnalysis?: (a: InpAnalysis) => void
  /** "Open as a table" in the right-click menu. */
  onShowTable?: (section: string) => void
}

type Ed = Monaco.editor.IStandaloneCodeEditor

const ACTIONS: Record<InpEditorCommand, string> = {
  find: 'actions.find',
  replace: 'editor.action.startFindReplaceAction',
  goto: 'editor.action.gotoLine',
  nextProblem: 'editor.action.marker.next',
  foldAll: 'editor.foldAll',
  unfoldAll: 'editor.unfoldAll',
}

const OPTIONS: Monaco.editor.IStandaloneEditorConstructionOptions = {
  ariaLabel: 'INP file text',
  minimap: { enabled: false },
  fontSize: 13,
  wordWrap: 'off',
  scrollBeyondLastLine: false,
  automaticLayout: true,
  padding: { top: 8 },
  contextmenu: false,
  folding: true,
  showFoldingControls: 'mouseover',
  renderWhitespace: 'none',
  stickyScroll: { enabled: true, maxLineCount: 1 },
  glyphMargin: false,
  lineNumbersMinChars: 4,
  // A data file: word suggestions only get in the way of typing numbers and names.
  quickSuggestions: false,
  suggestOnTriggerCharacters: false,
  wordBasedSuggestions: 'off',
  hover: { delay: 400 },
}

export function InpEditor({ value, onChange, readOnly = false, language = INP_LANGUAGE, jump = null, command = null, compareWith = null, onSave, onCursor, onAnalysis, onShowTable }: InpEditorProps) {
  const edRef = useRef<Ed | null>(null)
  const monacoRef = useRef<typeof Monaco | null>(null)
  const theme = useResolvedTheme()
  const navigate = useNavigate()
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  // Latest callbacks, so editor listeners set once at mount never go stale.
  const cb = useRef({ onChange, onSave, onCursor, onAnalysis, onShowTable })
  cb.current = { onChange, onSave, onCursor, onAnalysis, onShowTable }

  const beforeMount: BeforeMount = (monaco) => {
    registerInpLanguage(monaco)
    monacoRef.current = monaco
  }

  /** Error markers and the outline, refreshed a moment after typing stops. */
  const lintTimer = useRef<number | undefined>(undefined)
  const lint = (ed: Ed) => {
    const monaco = monacoRef.current
    const model = ed.getModel()
    if (!monaco || !model) return
    const a = analysisOf(model)
    monaco.editor.setModelMarkers(
      model,
      'swmm',
      a.problems.map((p) => ({
        startLineNumber: p.line,
        endLineNumber: p.line,
        startColumn: p.start,
        endColumn: p.end,
        message: p.message,
        severity: p.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
        source: 'SWMM',
      })),
    )
    cb.current.onAnalysis?.(a)
  }

  const cursorInfo = (ed: Ed, pos: Monaco.Position): InpCursor => {
    const model = ed.getModel()
    if (!model) return { line: pos.lineNumber, column: pos.column, section: null, field: null }
    const sec = sectionAtLine(analysisOf(model).sections, pos.lineNumber)
    const line = model.getLineContent(pos.lineNumber)
    const at = headerOf(line) || !sec || sec.name === 'TITLE' ? null : fieldAt(line, pos.column)
    const field = at ? (columnsOf(sec!.name)[at.index] ?? `Field ${at.index + 1}`) : null
    return { line: pos.lineNumber, column: pos.column, section: sec?.name ?? null, field }
  }

  const contextMenu = (ed: Ed, e: Monaco.editor.IEditorMouseEvent) => {
    const model = ed.getModel()
    const pos = e.target.position
    if (!model || !pos) return
    e.event.preventDefault()
    const sel = ed.getSelection()
    if (!sel || !sel.containsPosition(pos)) ed.setPosition(pos)
    const hasSel = !!sel && !sel.isEmpty() && sel.containsPosition(pos)
    const a = analysisOf(model)
    const line = model.getLineContent(pos.lineNumber)
    const at = fieldAt(line, pos.column)
    const sec = sectionAtLine(a.sections, pos.lineNumber)
    const defs = at ? (a.defs.get(at.token.text) ?? []) : []
    const onMap = defs.map((d) => ({ d, kind: mapKind(d) })).find((x) => x.kind)
    const run = (id: string) => () => {
      ed.focus()
      void ed.getAction(id)?.run()
    }
    const icon = (I: typeof Copy) => <I className="h-3.5 w-3.5" />
    const items: MenuItem[] = []
    if (at && defs.length) {
      items.push({ kind: 'header', label: `${KIND_LABEL[defs[0].kind]} ${at.token.text}` })
      items.push({ label: 'Go to definition', hint: 'F12', icon: icon(Crosshair), onSelect: run('editor.action.revealDefinition') })
      items.push({ label: 'Find every use', hint: 'Shift+F12', icon: icon(ListTree), onSelect: run('editor.action.goToReferences') })
      if (onMap?.kind)
        items.push({
          label: 'Zoom to on the map',
          icon: icon(ZoomIn),
          onSelect: () => {
            focusOnMap({ object_type: onMap.kind!, id: at.token.text })
            navigate('/map')
          },
        })
      items.push({ kind: 'separator' })
    }
    if (sec && cb.current.onShowTable && sec.name !== 'OPTIONS') items.push({ label: `Open [${sec.name}] as a table`, icon: icon(Table2), onSelect: () => cb.current.onShowTable!(sec.name) })
    if (items.length && items[items.length - 1].kind !== 'separator') items.push({ kind: 'separator' })
    const clip = navigator.clipboard
    if (!readOnly) items.push({ label: 'Cut', hint: 'Ctrl+X', icon: icon(Scissors), disabled: !hasSel, onSelect: () => {
      const s = ed.getSelection()
      if (!s) return
      void clip?.writeText(model.getValueInRange(s)).then(() => ed.executeEdits('menu', [{ range: s, text: '' }]))
    } })
    items.push({ label: 'Copy', hint: 'Ctrl+C', icon: icon(Copy), disabled: !hasSel, onSelect: () => {
      const s = ed.getSelection()
      if (s) void clip?.writeText(model.getValueInRange(s))
    } })
    if (!readOnly) items.push({ label: 'Paste', hint: 'Ctrl+V', icon: icon(ClipboardPaste), onSelect: () => {
      void clip?.readText().then((t) => {
        const s = ed.getSelection()
        if (s) ed.executeEdits('menu', [{ range: s, text: t, forceMoveMarkers: true }])
        ed.focus()
      })
    } })
    items.push({ kind: 'separator' })
    items.push({ label: 'Find', hint: 'Ctrl+F', icon: icon(Search), onSelect: run(ACTIONS.find) })
    items.push({ label: 'Fold all sections', icon: icon(FoldVertical), onSelect: run(ACTIONS.foldAll) })
    items.push({ label: 'Unfold all', icon: icon(UnfoldVertical), onSelect: run(ACTIONS.unfoldAll) })
    const be = e.event.browserEvent
    setMenu({ x: be.clientX, y: be.clientY, items })
  }

  const isInp = language === INP_LANGUAGE
  const wire = (ed: Ed) => {
    const monaco = monacoRef.current
    edRef.current = ed
    if (!isInp) return
    if (monaco) ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => cb.current.onSave?.())
    ed.onDidChangeModelContent(() => {
      window.clearTimeout(lintTimer.current)
      lintTimer.current = window.setTimeout(() => lint(ed), 250)
    })
    ed.onDidChangeCursorPosition((e) => cb.current.onCursor?.(cursorInfo(ed, e.position)))
    ed.onContextMenu((e) => contextMenu(ed, e))
    lint(ed)
  }

  useEffect(() => () => window.clearTimeout(lintTimer.current), [])

  // Text replaced from outside (saved, discarded, reloaded): keep the cursor and scroll where they were.
  useEffect(() => {
    const ed = edRef.current
    const model = ed?.getModel()
    if (!ed || !model || compareWith != null || model.getValue() === value) return
    const view = ed.saveViewState()
    ed.executeEdits('replace', [{ range: model.getFullModelRange(), text: value }])
    ed.pushUndoStop()
    if (view) ed.restoreViewState(view)
  }, [value, compareWith])

  useEffect(() => {
    const ed = edRef.current
    if (!jump || !ed) return
    ed.setScrollTop(ed.getTopForLineNumber(jump.line))
    ed.setPosition({ lineNumber: jump.line, column: 1 })
    ed.focus()
  }, [jump])

  useEffect(() => {
    const ed = edRef.current
    if (!command || !ed) return
    ed.focus()
    void ed.getAction(ACTIONS[command.what])?.run()
  }, [command])

  const monacoTheme = theme === 'light' ? 'swmm-light' : 'swmm-dark'

  return (
    <div className="editor-shell h-full min-h-[360px] overflow-hidden">
      {compareWith != null ? (
        <DiffEditor
          height="100%"
          language={INP_LANGUAGE}
          theme={monacoTheme}
          original={compareWith}
          modified={value}
          beforeMount={beforeMount}
          onMount={(d) => {
            const ed = d.getModifiedEditor()
            wire(ed)
            ed.onDidChangeModelContent(() => cb.current.onChange(ed.getValue()))
          }}
          options={{ ...OPTIONS, readOnly, originalEditable: false, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true, hideUnchangedRegions: { enabled: true } }}
        />
      ) : (
        <Editor
          height="100%"
          language={language}
          theme={monacoTheme}
          defaultValue={value}
          beforeMount={beforeMount}
          onMount={wire}
          onChange={(v) => cb.current.onChange(v ?? '')}
          options={isInp ? { ...OPTIONS, readOnly } : { ...OPTIONS, ariaLabel: 'Code', contextmenu: true, wordWrap: 'on', stickyScroll: { enabled: false }, readOnly }}
        />
      )}
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}
