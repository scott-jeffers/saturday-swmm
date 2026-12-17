/**
 * The Save menu (with the unsaved dot) and the Earlier versions dialog.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download, FilePlus2, FileText, GitBranch, History, Package, RotateCcw, Save } from 'lucide-react'
import { Button, Dialog, DialogContent } from '../components/ui'
import { cn } from '../lib/cn'
import { parseEpanet } from './inp'
import { inputChanges } from './scenarios'
import { loadVersions, whenText, type Version } from './saving'

export type SaveAction = 'save' | 'saveAs' | 'project' | 'scenario' | 'results' | 'versions'

export function SaveMenu(props: { name: string; dirty: number; canWriteBack: boolean; hasScenario: string | null; hasResults: boolean; versions: number; onAction: (a: SaveAction) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const act = (a: SaveAction) => {
    setOpen(false)
    props.onAction(a)
  }
  const item = (a: SaveAction, icon: React.ReactNode, label: string, keys?: string, extra?: React.ReactNode) => (
    <button type="button" role="menuitem" onClick={() => act(a)} className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-fg/[0.05]">
      <span className="mt-0.5 text-fg-soft">{icon}</span>
      <span className="flex-1">
        {label}
        {extra}
      </span>
      {keys && <span className="mt-0.5 font-mono text-[11px] text-muted">{keys}</span>}
    </button>
  )
  return (
    <div className="relative" ref={box}>
      <Button variant="outline" size="sm" onClick={() => setOpen((x) => !x)} aria-haspopup="menu" aria-expanded={open} title={props.dirty ? 'Changes not saved to a file' : 'Save'}>
        <Save className="h-4 w-4" /> Save
        {props.dirty > 0 && <span className="h-2 w-2 rounded-full bg-amber-500" aria-label="Changes not saved" />}
        <ChevronDown className="h-3.5 w-3.5 text-muted" />
      </Button>
      {open && (
        <div role="menu" aria-label="Save" className="absolute right-0 top-full z-50 mt-1 w-[330px] rounded-xl border border-border bg-elevated p-1.5 shadow-lg">
          <div className="px-2.5 pb-1 pt-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
            {props.name} · {props.dirty ? `${props.dirty} change${props.dirty === 1 ? '' : 's'} not saved` : 'saved'}
          </div>
          {item('save', <Save className="h-4 w-4" />, props.canWriteBack ? `Save to ${props.name}` : `Save ${props.name}`, 'Ctrl S')}
          {item('saveAs', <FilePlus2 className="h-4 w-4" />, 'Save as a new .inp…', 'Ctrl ⇧ S')}
          <div className="my-1 border-t border-border" />
          {item(
            'project',
            <Package className="h-4 w-4" />,
            'Save the whole project',
            undefined,
            <span className="mt-0.5 block text-[11.5px] text-muted">One file with the model, scenarios, saved graphs and profiles, problem limits and map layers. Open it with Open.</span>,
          )}
          {props.hasScenario && item('scenario', <GitBranch className="h-4 w-4" />, `Save this scenario (${props.hasScenario}) as .inp`)}
          {props.hasResults && item('results', <FileText className="h-4 w-4" />, 'Save the results (.rpt and .out)')}
          <div className="my-1 border-t border-border" />
          {item('versions', <History className="h-4 w-4" />, 'Earlier versions', `${props.versions} kept`)}
        </div>
      )}
    </div>
  )
}

export function VersionsDialog(props: { open: boolean; onClose: () => void; name: string; text: string; onRestore: (v: Version) => void; onDownload: (v: Version) => void }) {
  const [list, setList] = useState<Version[] | null>(null)
  useEffect(() => {
    if (!props.open) return
    setList(null)
    void loadVersions(props.name).then(setList)
  }, [props.open, props.name])
  const now = parseEpanet(props.text)
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent
        title="Earlier versions"
        description="Copies kept in this browser: one when you save, and one every 10 minutes while you edit. The newest 15 are kept."
        className="w-[min(620px,calc(100vw-2rem))]"
      >
        <div className="max-h-[60vh] overflow-y-auto" data-testid="versions">
          {!list ? (
            <p className="m-0 text-[12.5px] text-muted">Loading…</p>
          ) : list.length === 0 ? (
            <p className="m-0 text-[12.5px] text-muted">None yet. A copy is kept when you save, and every 10 minutes while you edit.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {list.map((v) => {
                const same = v.text === props.text
                const diff = same ? null : inputChanges(parseEpanet(v.text), now, 2)
                return (
                  <li key={v.at} className={cn('flex items-center gap-3 border-b border-border py-2 text-[12.5px] last:border-0')}>
                    <span className="w-[130px] shrink-0 text-fg">{whenText(v.at)}</span>
                    <span className="min-w-0 flex-1 text-fg-soft">
                      <span className="text-muted">{v.note}. </span>
                      {same ? 'Same as now.' : diff && diff.count ? `Since then: ${diff.lines.join('; ')}` : 'Only comments or layout differ.'}
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => props.onDownload(v)} aria-label="Download this version">
                      <Download className="h-3.5 w-3.5" />
                    </Button>
                    {!same && (
                      <Button variant="outline" size="sm" onClick={() => props.onRestore(v)}>
                        <RotateCcw className="h-3.5 w-3.5" /> Restore
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
