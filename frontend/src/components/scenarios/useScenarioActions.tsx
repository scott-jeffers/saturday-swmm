/**
 * What can be done to one scenario (right-click or ⋯ in the Scenarios panel), and the
 * dialogs that ask first.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Crown, GitBranch, GitBranchPlus, Lock, LockOpen, Pencil, Play, StickyNote, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { api, type Scenario, type ScenarioList } from '../../api/client'
import { invalidateProjectQueries } from '../../lib/projectQueries'
import { AlertDialog, Button, Dialog, DialogContent, useToast } from '../ui'

export type ScenarioAction = { label: string; icon: ReactNode; on: () => void; danger?: boolean; hide?: boolean; disabled?: boolean; separator?: boolean }

export function NameDialog({ open, title, description, initial, action, busy, optional, onCancel, onSubmit }: { /** May be left empty. */ optional?: boolean; open: boolean; title: string; description: string; initial: string; action: string; busy: boolean; onCancel: () => void; onSubmit: (v: string) => void }) {
  const [v, setV] = useState(initial)
  useEffect(() => setV(initial), [initial, open])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent title={title} description={description} className="w-[min(26rem,calc(100vw-2rem))]">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (v.trim() || optional) onSubmit(v.trim())
          }}
        >
          <input autoFocus aria-label={optional ? 'Note' : 'Name'} className="field h-9 w-full" value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={(!v.trim() && !optional) || busy}>
              {action}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Every scenario below this one, children first. */
export function descendants(list: Scenario[], id: string): Scenario[] {
  const out: Scenario[] = []
  const walk = (p: string) => {
    for (const s of list.filter((x) => x.parent === p)) {
      out.push(s)
      walk(s.id)
    }
  }
  walk(id)
  return out
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

type Ask = { kind: 'child' | 'duplicate' | 'insert' | 'rename' | 'note'; s: Scenario } | null
type Confirm = { kind: 'delete' | 'base'; s: Scenario } | null

export function useScenarioActions({
  onCreated,
  onDeleted,
}: {
  /** A scenario was made (new child, duplicate, parent above): the new one is open now. */
  onCreated?: (id: string) => void
  /** A scenario (and anything below it) was deleted. */
  onDeleted?: (s: Scenario) => void
} = {}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios, retry: false })
  const matrix = useQuery({ queryKey: ['run-matrix'], queryFn: api.runMatrix, retry: false })
  const data = scenarios.data
  const list = data?.scenarios ?? []
  const byId = (id: string | null | undefined) => list.find((s) => s.id === id)
  const [ask, setAsk] = useState<Ask>(null)
  const [confirm, setConfirm] = useState<Confirm>(null)

  const after = (d: ScenarioList, title?: string, description?: string) => {
    qc.setQueryData(['scenarios'], d)
    void qc.invalidateQueries({ queryKey: ['inheritance'] })
    void qc.invalidateQueries({ queryKey: ['run-matrix'] })
    invalidateProjectQueries(qc)
    if (title) toast({ title, description, tone: 'success' })
  }
  const fail = (title: string) => (e: Error) => toast({ title, error: e, description: e.message, tone: 'danger' })

  const activate = useMutation({ mutationFn: (id: string) => api.setActiveScenario(id), onSuccess: (d) => after(d), onError: fail('Couldn’t switch scenario') })
  const made = (d: ScenarioList, title: string, description?: string) => {
    after(d, title, description)
    setAsk(null)
    onCreated?.(d.active)
  }
  const create = useMutation({
    mutationFn: ({ name, parent }: { name: string; parent: string }) => api.createScenario(name, parent),
    onSuccess: (d) => made(d, `Created “${d.scenarios.find((s) => s.id === d.active)?.name}” and switched to it`, 'Change the model, then run it.'),
    onError: fail('Couldn’t create the scenario'),
  })
  const duplicate = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api.duplicateScenario(id, name), onSuccess: (d) => made(d, 'Duplicated, with the same changes and the same parent'), onError: fail('Couldn’t duplicate') })
  const insert = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api.insertParentScenario(id, name), onSuccess: (d) => made(d, 'Added a scenario above it', 'Changes made there reach everything below.'), onError: fail('Couldn’t add the parent') })
  const rename = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api.updateScenario(id, { name }), onSuccess: (d) => (after(d), setAsk(null)), onError: fail('Couldn’t rename') })
  const note = useMutation({ mutationFn: ({ id, description }: { id: string; description: string }) => api.updateScenario(id, { description }), onSuccess: (d) => (after(d), setAsk(null)), onError: fail('Couldn’t save the note') })
  const lock = useMutation({
    mutationFn: ({ id, locked }: { id: string; locked: boolean }) => api.lockScenario(id, locked),
    onSuccess: (d, v) => after(d, v.locked ? 'Locked' : 'Unlocked', v.locked ? 'It can’t be changed, and waits for its parent’s changes until unlocked.' : 'It has taken any changes its parent made meanwhile.'),
    onError: fail('Couldn’t change the lock'),
  })
  const reparent = useMutation({
    mutationFn: ({ id, parent }: { id: string; parent: string }) => api.reparentScenario(id, parent),
    onSuccess: (d, v) => after(d, `Moved under “${byId(v.parent)?.name ?? v.parent}”`, 'Its own changes came along; everything else now comes from its new parent. Undo in its History if needed.'),
    onError: fail('Couldn’t move it'),
  })
  const makeBase = useMutation({
    mutationFn: (id: string) => api.makeBase(id),
    onSuccess: (d) => (after(d, 'Base updated', 'Base’s previous model is kept in scenarios/.deleted. Every other scenario has taken the change.'), setConfirm(null)),
    onError: fail('Couldn’t make it the Base'),
  })
  const remove = useMutation({
    mutationFn: ({ s, branch }: { s: Scenario; branch: boolean }) => api.deleteScenario(s.id, branch),
    onSuccess: (d, v) => {
      after(d, `Deleted “${v.s.name}”`, 'Its folder was moved to scenarios/.deleted, so it can still be recovered.')
      setConfirm(null)
      onDeleted?.(v.s)
    },
    onError: fail('Couldn’t delete'),
  })

  const actions = (s: Scenario): ScenarioAction[] => {
    const kids = descendants(list, s.id)
    return [
      { label: 'Open', icon: <Play className="h-3.5 w-3.5" />, on: () => activate.mutate(s.id), hide: s.id === data?.active },
      { label: 'New scenario from this…', icon: <GitBranchPlus className="h-3.5 w-3.5" />, on: () => setAsk({ kind: 'child', s }) },
      { label: 'Duplicate…', icon: <Copy className="h-3.5 w-3.5" />, on: () => setAsk({ kind: 'duplicate', s }), hide: !s.parent },
      { label: 'Rename…', icon: <Pencil className="h-3.5 w-3.5" />, on: () => setAsk({ kind: 'rename', s }) },
      { label: s.description ? 'Edit the note…' : 'Add a note…', icon: <StickyNote className="h-3.5 w-3.5" />, on: () => setAsk({ kind: 'note', s }) },
      { label: s.locked ? 'Unlock' : 'Lock', icon: s.locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />, on: () => lock.mutate({ id: s.id, locked: !s.locked }), hide: !s.parent, separator: true },
      { label: 'Add a scenario above…', icon: <GitBranch className="h-3.5 w-3.5" />, on: () => setAsk({ kind: 'insert', s }), hide: !s.parent },
      { label: 'Make this the Base…', icon: <Crown className="h-3.5 w-3.5" />, on: () => setConfirm({ kind: 'base', s }), hide: !s.parent },
      s.parent
        ? { label: kids.length ? 'Delete with what’s below…' : 'Delete…', icon: <Trash2 className="h-3.5 w-3.5" />, on: () => setConfirm({ kind: 'delete', s }), danger: true, separator: true }
        : // Base is the project's own model: say why it can't go rather than hide it.
          { label: 'Base can’t be deleted', icon: <Trash2 className="h-3.5 w-3.5" />, on: () => {}, disabled: true, separator: true },
    ]
  }

  // What a delete takes with it: the scenarios below and every run's results.
  const gone = confirm?.kind === 'delete' ? [confirm.s, ...descendants(list, confirm.s.id)] : []
  const goneIds = new Set(gone.map((s) => s.id))
  const goneRuns = (matrix.data?.cells ?? []).filter((c) => goneIds.has(c.scenario) && c.has_results).length
  const kids = gone.slice(1)
  const deleteDescription = (
    <>
      {kids.length > 0 && `${kids.map((k) => `“${k.name}”`).join(', ')} ${kids.length === 1 ? 'goes' : 'go'} too. `}
      {goneRuns > 0 ? `The results of ${plural(goneRuns, 'run')} go with ${kids.length ? 'them' : 'it'}. ` : ''}
      {gone.some((s) => s.id === data?.active) ? `It’s open now, so “${byId(confirm?.s.parent)?.name ?? 'Base'}” opens instead. ` : ''}
      The {kids.length ? 'folders are' : 'folder is'} moved to scenarios/.deleted inside the project, so {kids.length ? 'they' : 'it'} can still be recovered from there.
    </>
  )

  const dialogs = (
    <>
      <NameDialog
        open={ask?.kind === 'child'}
        title="New scenario"
        description={`It starts as a copy of “${ask?.s.name}”. Later changes to “${ask?.s.name}” carry over, except where you changed it here.`}
        initial={ask ? `${ask.s.name} – option` : ''}
        action="Create"
        busy={create.isPending}
        onCancel={() => setAsk(null)}
        onSubmit={(name) => ask && create.mutate({ name, parent: ask.s.id })}
      />
      <NameDialog
        open={ask?.kind === 'duplicate'}
        title="Duplicate scenario"
        description={`A copy of “${ask?.s.name}” with the same changes.`}
        initial={ask ? `${ask.s.name} copy` : ''}
        action="Duplicate"
        busy={duplicate.isPending}
        onCancel={() => setAsk(null)}
        onSubmit={(name) => ask && duplicate.mutate({ id: ask.s.id, name })}
      />
      <NameDialog
        open={ask?.kind === 'insert'}
        title="Add a scenario above"
        description={`A new scenario between “${ask?.s.name}” and “${byId(ask?.s.parent)?.name}”. It starts as a copy of “${byId(ask?.s.parent)?.name}”; changes made in it reach “${ask?.s.name}”.`}
        initial={ask ? `${byId(ask.s.parent)?.name ?? 'Base'} – shared` : ''}
        action="Add"
        busy={insert.isPending}
        onCancel={() => setAsk(null)}
        onSubmit={(name) => ask && insert.mutate({ id: ask.s.id, name })}
      />
      <NameDialog
        open={ask?.kind === 'rename'}
        title="Rename scenario"
        description="Only the name changes; its folder stays where it is."
        initial={ask?.s.name ?? ''}
        action="Rename"
        busy={rename.isPending}
        onCancel={() => setAsk(null)}
        onSubmit={(name) => ask && rename.mutate({ id: ask.s.id, name })}
      />
      <NameDialog
        open={ask?.kind === 'note'}
        title={`Note for “${ask?.s.name}”`}
        description="One line on what this scenario tries. It shows under the name."
        initial={ask?.s.description ?? ''}
        action="Save"
        optional
        busy={note.isPending}
        onCancel={() => setAsk(null)}
        onSubmit={(description) => ask && note.mutate({ id: ask.s.id, description })}
      />
      <AlertDialog
        open={Boolean(confirm)}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === 'base' ? `Make “${confirm.s.name}” the Base?` : kids.length ? `Delete “${confirm?.s.name}” and the ${plural(kids.length, 'scenario')} below it?` : `Delete “${confirm?.s.name}”?`}
        description={
          confirm?.kind === 'base'
            ? 'Base’s model becomes this scenario’s, and every other scenario takes that change, keeping its own values. Base’s current model is saved in scenarios/.deleted, and Undo in Base takes it back.'
            : deleteDescription
        }
        confirmLabel={confirm?.kind === 'base' ? 'Make it the Base' : kids.length ? `Delete ${gone.length} scenarios` : 'Delete'}
        danger={confirm?.kind !== 'base'}
        confirming={remove.isPending || makeBase.isPending}
        onConfirm={() => {
          if (!confirm) return
          if (confirm.kind === 'base') makeBase.mutate(confirm.s.id)
          else remove.mutate({ s: confirm.s, branch: kids.length > 0 })
        }}
      />
    </>
  )

  return { actions, dialogs, activate, create, reparent }
}
