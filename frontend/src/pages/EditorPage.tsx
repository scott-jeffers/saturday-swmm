/**
 * The Text view of the INP text page: the whole .inp in a code editor, with
 * SWMM colours, problems marked as you type, field names on hover, go to
 * definition, and a side-by-side comparison with the parent scenario.
 */
import * as DM from '@radix-ui/react-dropdown-menu'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, GitCompare, MoreHorizontal, Save, XCircle } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { InpEditor, type InpCursor, type InpEditorCommand } from '../components/InpEditor'
import { ManualLink } from '../components/ManualLink'
import { ViewHeader } from '../components/storm/RainParts'
import { AlertDialog, Button, useToast } from '../components/ui'
import { cn } from '../lib/cn'
import { editorDraft, setEditorDirty } from '../lib/editorDirty'
import { analyzeInp, type InpAnalysis } from '../lib/inpLint'
import { MANUAL } from '../lib/manual'

interface EditorPageProps {
  /** Section to open at; a new `jumpNonce` jumps there again. */
  section: string | null
  jumpNonce: number
  /** The section the cursor is in, as it moves. */
  onSection?: (name: string) => void
  onAnalysis?: (a: InpAnalysis) => void
  onShowTable?: (section: string) => void
  /** The Sections / Text / Report switch, shown first among the header's actions. */
  viewSwitch?: ReactNode
}

const MENU_ITEM = 'flex min-h-8 cursor-default items-center justify-between gap-6 rounded-md px-2 outline-none data-[highlighted]:bg-fg/[0.06] data-[disabled]:opacity-40'

export function EditorPage({ section, jumpNonce, onSection, onAnalysis, onShowTable, viewSwitch }: EditorPageProps) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject, retry: false })
  const path = project.data?.inp_path ?? null
  const inp = useQuery({ queryKey: ['inp', path], queryFn: api.getInp, retry: false, enabled: project.isSuccess })
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios, retry: false })

  const [text, setText] = useState(editorDraft.text ?? '')
  const [dirty, setDirtyState] = useState(editorDraft.text != null)
  const setDirty = (v: boolean) => {
    setDirtyState(v)
    setEditorDirty(v)
  }
  const [analysis, setAnalysis] = useState<InpAnalysis | null>(null)
  const [cursor, setCursor] = useState<InpCursor | null>(null)
  const [jump, setJump] = useState<{ line: number; nonce: number } | null>(null)
  const [command, setCommand] = useState<{ what: InpEditorCommand; nonce: number } | null>(null)
  const [compare, setCompare] = useState(false)
  const [confirmSave, setConfirmSave] = useState(false)
  const run = (what: InpEditorCommand) => setCommand({ what, nonce: Date.now() })

  // Unsaved text belongs to the model it was typed in; say so if another scenario is open now.
  const draftElsewhere = dirty && editorDraft.path != null && path != null && editorDraft.path !== path

  useEffect(() => {
    if (inp.data && !dirty) setText(inp.data.text)
  }, [inp.data, dirty])

  const active = scenarios.data?.scenarios.find((s) => s.id === (project.data?.scenario_id ?? scenarios.data?.active))
  const parent = active?.parent ? scenarios.data?.scenarios.find((s) => s.id === active.parent) : undefined
  const parentInp = useQuery({
    queryKey: ['scenario-inp', parent?.id],
    queryFn: () => api.getScenarioInp(parent!.id),
    enabled: compare && !!parent,
    retry: false,
  })
  useEffect(() => {
    if (!parent) setCompare(false)
  }, [parent])

  // Open at the section picked in the list (again on each pick), once the text is in.
  const sectionsReady = analysis != null
  useEffect(() => {
    if (!section || !sectionsReady) return
    const a = analysis ?? analyzeInp(text)
    const hit = a.sections.find((s) => s.name === section.toUpperCase())
    if (hit) setJump({ line: hit.line, nonce: Date.now() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpNonce, sectionsReady])

  const lastSection = useRef<string | null>(null)
  useEffect(() => {
    const s = cursor?.section
    if (s && s !== lastSection.current) {
      lastSection.current = s
      onSection?.(s)
    }
  }, [cursor?.section, onSection])

  const save = useMutation({
    mutationFn: () => api.saveInp(text),
    onSuccess: () => {
      setDirty(false)
      editorDraft.path = null
      for (const k of ['inp', 'network', 'sections', 'section', 'object', 'project', 'model-check', 'scenarios']) void queryClient.invalidateQueries({ queryKey: [k] })
      toast({ title: 'INP saved', tone: 'success' })
    },
    onError: (err) => toast({ title: 'Couldn’t save the INP', description: (err as Error).message, tone: 'danger' }),
  })
  const trySave = () => {
    if (!dirty || save.isPending) return
    if (analysis && analysis.errors > 0) setConfirmSave(true)
    else save.mutate()
  }
  const discard = () => {
    setDirty(false)
    editorDraft.path = null
    if (inp.data) setText(inp.data.text)
  }

  const lines = useMemo(() => (text ? text.split('\n').length : 0), [text])
  const fileName = project.data?.inp_name ?? 'Model'
  const scenarioName = project.data?.scenario_name ?? active?.name

  const problems = analysis ? analysis.errors + analysis.warnings : 0
  const comparing = compare && parent != null

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHeader
        title={fileName}
        actions={
          <>
            {viewSwitch}
            <ManualLink href={MANUAL.inputFormat}>Input format</ManualLink>
            {dirty && (
              <Button variant="ghost" onClick={discard}>
                Discard
              </Button>
            )}
            <Button variant="primary" disabled={!dirty || save.isPending} onClick={trySave} title="Save (Ctrl+S)">
              <Save className="h-3.5 w-3.5" />
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
            <DM.Root>
              <DM.Trigger asChild>
                <button type="button" aria-label="More" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg">
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </DM.Trigger>
              <DM.Portal>
                <DM.Content align="end" sideOffset={4} className="z-50 min-w-[14rem] rounded-lg border border-border bg-elevated p-1 text-[13px] shadow-[var(--shadow-panel)]">
                  {(
                    [
                      ['Find', 'Ctrl+F', () => run('find')],
                      ['Replace', 'Ctrl+H', () => run('replace')],
                      ['Go to line', 'Ctrl+G', () => run('goto')],
                    ] as const
                  ).map(([l, k, on]) => (
                    <DM.Item key={l} onSelect={on} className={MENU_ITEM}>
                      {l}
                      <span className="text-[11.5px] text-muted">{k}</span>
                    </DM.Item>
                  ))}
                  <DM.Separator className="my-1 h-px bg-border" />
                  <DM.Item onSelect={() => run('foldAll')} className={MENU_ITEM}>
                    Fold all sections
                  </DM.Item>
                  <DM.Item onSelect={() => run('unfoldAll')} className={MENU_ITEM}>
                    Unfold all
                  </DM.Item>
                  <DM.Separator className="my-1 h-px bg-border" />
                  <DM.Item disabled={!parent} onSelect={() => setCompare((v) => !v)} className={MENU_ITEM}>
                    {comparing ? 'Stop comparing' : parent ? `Compare with “${parent.name}”` : 'Compare with parent (base has none)'}
                  </DM.Item>
                </DM.Content>
              </DM.Portal>
            </DM.Root>
          </>
        }
      >
        {scenarioName ? `Scenario “${scenarioName}”` : 'The model'} · {lines.toLocaleString()} lines
        {dirty && <span className="ml-2 font-medium text-warning">Unsaved changes</span>}
      </ViewHeader>

      {draftElsewhere && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-fg-soft">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">These unsaved edits were made in another scenario. Saving puts them in “{scenarioName}”.</span>
          <Button size="sm" variant="outline" onClick={discard}>
            Discard them
          </Button>
        </div>
      )}

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-panel)] border border-border bg-elevated">
        {comparing && (
          <div className="grid grid-cols-2 border-b border-border text-[11.5px] text-muted max-lg:hidden">
            <div className="px-3 py-1.5">“{parent!.name}” (parent, read-only)</div>
            <div className="border-l border-border px-3 py-1.5">“{scenarioName}” (this scenario)</div>
          </div>
        )}
        <div className="min-h-0 flex-1">
          {inp.isLoading && !text ? (
            <p className="m-0 p-4 text-[13px] text-muted">Loading…</p>
          ) : inp.isError && !text ? (
            <p className="m-0 p-4 text-[13px] text-danger">{(inp.error as Error).message}</p>
          ) : comparing && !parentInp.data ? (
            <p className={cn('m-0 p-4 text-[13px]', parentInp.isError ? 'text-danger' : 'text-muted')}>
              {parentInp.isError ? (parentInp.error as Error).message : 'Loading…'}
            </p>
          ) : (
            <InpEditor
              key={comparing ? 'diff' : 'text'}
              value={text}
              compareWith={comparing ? parentInp.data!.text : null}
              onChange={(v) => {
                if (v === text) return
                setText(v)
                editorDraft.text = v
                editorDraft.path = editorDraft.path ?? path
                setDirty(true)
              }}
              jump={jump}
              command={command}
              onSave={trySave}
              onCursor={setCursor}
              onAnalysis={(a) => {
                setAnalysis(a)
                onAnalysis?.(a)
              }}
              onShowTable={onShowTable}
            />
          )}
        </div>
        <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-border px-3 text-[11.5px] text-muted">
          {cursor ? (
            <span className="min-w-0 truncate tabular-nums">
              Ln {cursor.line}, Col {cursor.column}
              {cursor.section && <span className="ml-2 font-mono">[{cursor.section}]</span>}
              {cursor.field && <span className="ml-2 text-fg-soft">{cursor.field}</span>}
            </span>
          ) : (
            <span className="truncate">Hover a value to see its field; F12 jumps to where a name is defined.</span>
          )}
          <span className="ml-auto" />
          {parent && (
            <button type="button" onClick={() => setCompare((v) => !v)} className={cn('inline-flex items-center gap-1 rounded px-1.5 hover:bg-fg/[0.06] hover:text-fg', comparing && 'text-accent-soft')}>
              <GitCompare className="h-3.5 w-3.5" aria-hidden />
              {comparing ? 'Comparing with parent' : 'Compare with parent'}
            </button>
          )}
          {analysis &&
            (problems ? (
              <button type="button" onClick={() => run('nextProblem')} title="Go to the next problem (F8)" className="inline-flex items-center gap-2 rounded px-1.5 hover:bg-fg/[0.06]">
                {analysis.errors > 0 && (
                  <span className="inline-flex items-center gap-1 text-danger">
                    <XCircle className="h-3.5 w-3.5" aria-hidden />
                    {analysis.errors} error{analysis.errors > 1 ? 's' : ''}
                  </span>
                )}
                {analysis.warnings > 0 && (
                  <span className="inline-flex items-center gap-1 text-warning">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                    {analysis.warnings} warning{analysis.warnings > 1 ? 's' : ''}
                  </span>
                )}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden />
                No problems
              </span>
            ))}
        </footer>
      </section>

      <AlertDialog
        open={confirmSave}
        onOpenChange={setConfirmSave}
        title={`Save with ${analysis?.errors ?? 0} error${(analysis?.errors ?? 0) > 1 ? 's' : ''}?`}
        description="EPA SWMM will stop on these when the model runs. You can save now and fix them later."
        confirmLabel="Save anyway"
        cancelLabel="Keep editing"
        danger={false}
        onConfirm={() => {
          setConfirmSave(false)
          save.mutate()
        }}
      />
    </div>
  )
}
