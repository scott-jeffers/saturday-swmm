/** Results → Summary: "What happened when", a few moments of the run in time order. Click one to see it on the map. */
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import type { RptSummary } from '../../api/client'
import { focusOnMap } from '../../lib/mapFocus'
import { runStory } from '../../lib/runStory'
import { cn } from '../../lib/cn'

export function RunStory({ summary }: { summary: RptSummary }) {
  const navigate = useNavigate()
  const events = useMemo(() => runStory(summary), [summary])
  if (!events.length) return <p className="m-0 text-[13px] text-muted">The report has no times to tell the story from.</p>
  return (
    <ol className="m-0 list-none p-0">
      {events.map((e) => (
        <li key={`${e.id}@${e.minutes}`} className="relative border-l border-border pl-4 last:pb-0">
          <span className={cn('absolute -left-[5px] top-2.5 h-2.5 w-2.5 rounded-full', e.tone === 'bad' ? 'bg-danger' : e.tone === 'warn' ? 'bg-warning' : 'bg-accent')} />
          <button
            type="button"
            title="Show on the map"
            onClick={() => {
              focusOnMap({ object_type: e.objectType, id: e.id })
              navigate('/map')
            }}
            className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left hover:bg-fg/5"
          >
            <span className="w-28 shrink-0 text-[12px] tabular-nums text-muted">{e.when}</span>
            <span className="min-w-0 flex-1 text-[13px] text-fg">{e.text}</span>
          </button>
        </li>
      ))}
    </ol>
  )
}
