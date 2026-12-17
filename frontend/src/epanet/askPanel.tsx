/**
 * Ask the model: type a question in plain English, get an answer from the
 * network and its results, with the elements shown on the map.
 */
import { useEffect, useState } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { Button } from '../components/ui'
import type { EpModel } from './inp'
import type { EpanetOut } from './out'
import type { Overlay } from './critPanel'
import { ask, EXAMPLES, type Answer } from './ask'

export function AskPanel(props: {
  model: EpModel
  out: EpanetOut | null
  period: number
  us: boolean
  setOverlay: (o: Overlay) => void
  onPick: (s: { kind: 'node' | 'link'; id: string }) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const [log, setLog] = useState<{ q: string; a: Answer }[]>([])
  useEffect(() => () => props.setOverlay(null), []) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (question: string) => {
    if (!question.trim()) return
    const a = ask(question, { model: props.model, out: props.out, period: props.period, us: props.us })
    setLog((l) => [{ q: question, a }, ...l].slice(0, 20))
    setQ('')
    props.setOverlay(a.nodes.length || a.links.length ? { outline: { nodes: new Set(a.nodes), links: new Set(a.links) } } : null)
  }
  return (
    <div className="flex flex-col gap-3 p-4" data-testid="ask-panel">
      <div className="flex items-start gap-2">
        <MessageCircleQuestion className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Ask the model</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">Questions about the network and its results, answered right here in the browser. What it finds is outlined on the map.</p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          go(q)
        }}
      >
        <input
          className="h-8 flex-1 rounded-md border border-border-strong bg-elevated px-2 text-[13px]"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Where is the lowest pressure?"
          aria-label="Question"
          autoFocus
        />
        <Button size="sm" type="submit">
          Ask
        </Button>
      </form>
      {!log.length && (
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" className="rounded-full border border-border px-2 py-0.5 text-[12px] text-fg-soft hover:bg-fg/[0.04]" onClick={() => go(e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-3" data-testid="ask-log">
        {log.map(({ q: question, a }, i) => (
          <div key={log.length - i} className="flex flex-col gap-1 text-[12.5px]">
            <span className="font-semibold">{question}</span>
            <span className="text-fg-soft">{a.text}</span>
            {a.nodes.length + a.links.length > 0 && (
              <span className="flex flex-wrap gap-1">
                {[...a.nodes.map((id) => ({ kind: 'node' as const, id })), ...a.links.map((id) => ({ kind: 'link' as const, id }))].slice(0, 12).map((s) => (
                  <button key={`${s.kind}:${s.id}`} type="button" className="rounded border border-border px-1.5 text-[11.5px] hover:bg-fg/[0.04]" onClick={() => props.onPick(s)}>
                    {s.id}
                  </button>
                ))}
              </span>
            )}
          </div>
        ))}
      </div>
      {log.length > 0 && <p className="m-0 text-[11.5px] text-muted">Try: lowest, highest, average, total, how many; below, above, between; at 7 am or over the run; or an element’s ID.</p>}
    </div>
  )
}
