/**
 * Editors for OpenSWMM storage-node (NODE) LIDs on the LID controls page: the
 * layer stack of a design, its per-layer treatment, and the storage nodes that
 * carry each design.
 */
import { ArrowDown, ArrowUp, MoreHorizontal, Plus, Trash2, Wrench } from 'lucide-react'
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { Button } from '../ui'
import { cn } from '../../lib/cn'
import {
  NODE_LAYER_LABEL,
  NODE_LAYER_PARAMS,
  insertNodeLayer,
  newNodeLayer,
  nodeStackIssues,
  physicalLayers,
  stackHeights,
  unitLabel,
  type LidDesign,
  type NodeLayer,
  type NodeLayerKind,
} from '../../lib/lid'
import { BOTTOM_MODES, type BottomMode, type LidNode, type LidTreatment } from '../../lib/lidNodes'

const ic = 'h-3.5 w-3.5'

/* ------------------------------------------------------------ layer stack */

export function NodeLayerForm({
  design,
  us,
  active,
  onPick,
  onChange,
}: {
  design: LidDesign
  us: boolean
  active: number | null
  onPick: (i: number) => void
  onChange: (fn: (d: LidDesign) => LidDesign) => void
}) {
  const stack = design.nodeLayers ?? []
  const issues = nodeStackIssues(design)
  const phys = physicalLayers(design)
  const numberOf = new Map(phys.map((p) => [p.index, p.n]))
  const i = active != null && active < stack.length ? active : 0
  const layer = stack[i]
  const setStack = (next: NodeLayer[]) => onChange((d) => ({ ...d, nodeLayers: next }))
  const add = (kind: NodeLayerKind) => {
    const next = insertNodeLayer(stack, newNodeLayer(kind, us), kind === 'MEDIA' || kind === 'AGGREGATE' ? i + 1 : undefined)
    setStack(next)
    const at = kind === 'SURFACE' ? 0 : kind === 'BOTTOM' ? next.length - 1 : next.findIndex((l, j) => l !== stack[j])
    onPick(at < 0 ? next.length - 1 : at)
  }
  const movable = (j: number) => stack[j] && stack[j]!.kind !== 'SURFACE' && stack[j]!.kind !== 'BOTTOM'
  const move = (dir: -1 | 1) => {
    const j = i + dir
    if (!movable(i) || !movable(j)) return
    const next = [...stack]
    ;[next[i], next[j]] = [next[j]!, next[i]!]
    setStack(next)
    onPick(j)
  }
  const remove = () => {
    const next = stack.filter((_, j) => j !== i)
    setStack(next)
    onPick(Math.max(0, i - 1))
  }
  const set = (p: number, v: string) =>
    onChange((d) => {
      const s = [...(d.nodeLayers ?? [])]
      const cur = [...(s[i]?.values ?? [])]
      while (cur.length < p) cur.push(NODE_LAYER_PARAMS[s[i]!.kind][cur.length]?.def ?? '0')
      cur[p] = v
      s[i] = { ...s[i]!, values: cur }
      return { ...d, nodeLayers: s }
    })
  const has = (k: NodeLayerKind) => stack.some((l) => l.kind === k)

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label="Layers">
        {stack.map((l, j) => (
          <button
            key={j}
            role="tab"
            type="button"
            aria-selected={j === i}
            onClick={() => onPick(j)}
            className={cn('rounded-md px-2.5 py-1 text-[12px]', j === i ? 'bg-accent/15 font-medium text-fg' : 'text-muted hover:bg-fg/[0.05] hover:text-fg')}
          >
            {numberOf.has(j) ? `${numberOf.get(j)}. ` : ''}
            {l.kind === 'SURFACE' ? 'Ponding' : l.kind === 'BOTTOM' ? 'Bottom' : NODE_LAYER_LABEL[l.kind]}
            {Object.keys(issues.layers[j] ?? {}).length > 0 && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-danger align-middle" aria-label="has a problem" />}
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap gap-1">
        {(['SURFACE', 'MEDIA', 'AGGREGATE', 'BOTTOM'] as const)
          .filter((k) => (k === 'SURFACE' || k === 'BOTTOM' ? !has(k) : true))
          .map((k) => (
            <button
              key={k}
              type="button"
              title={k === 'MEDIA' || k === 'AGGREGATE' ? `Add a ${NODE_LAYER_LABEL[k].toLowerCase()} layer below the selected one` : `Add the ${NODE_LAYER_LABEL[k].toLowerCase()}`}
              onClick={() => add(k)}
              className="rounded-md border border-dashed border-border px-2.5 py-1 text-[12px] text-muted hover:text-fg"
            >
              + {k === 'SURFACE' ? 'Ponding' : k === 'BOTTOM' ? 'Bottom' : NODE_LAYER_LABEL[k]}
            </button>
          ))}
      </div>
      {issues.design.map((m) => (
        <p key={m} className="m-0 mb-2 text-[12px] text-danger">
          {m}
        </p>
      ))}
      {layer && (
        <>
          {issues.layers[i]?.[-1] && <p className="m-0 mb-2 text-[12px] text-danger">{issues.layers[i]![-1]}</p>}
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {NODE_LAYER_PARAMS[layer.kind].map((p, j) => {
              const unit = unitLabel(p.unit, us)
              const issue = issues.layers[i]?.[j]
              return (
                <label key={j} className="block">
                  <span className="mb-1 flex items-baseline justify-between gap-2 text-[12px] text-fg-soft">
                    {p.label}
                    {unit && <span className="text-[11px] text-muted">{unit}</span>}
                  </span>
                  <input
                    className={cn('field h-8 text-[12px] tabular-nums', issue && 'border-danger')}
                    inputMode="decimal"
                    value={layer.values[j] ?? ''}
                    placeholder={p.def}
                    aria-label={p.label}
                    aria-invalid={issue ? true : undefined}
                    onChange={(e) => set(j, e.target.value.trim())}
                  />
                  {issue ? <span className="mt-0.5 block text-[11px] text-danger">{issue}</span> : p.help && <span className="mt-0.5 block text-[11px] text-muted">{p.help}</span>}
                </label>
              )
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-[12px]">
            {movable(i) && (
              <>
                <button type="button" disabled={!movable(i - 1)} onClick={() => move(-1)} className="inline-flex items-center gap-1 text-muted hover:text-fg disabled:opacity-40">
                  <ArrowUp className={ic} /> Move up
                </button>
                <button type="button" disabled={!movable(i + 1)} onClick={() => move(1)} className="inline-flex items-center gap-1 text-muted hover:text-fg disabled:opacity-40">
                  <ArrowDown className={ic} /> Move down
                </button>
              </>
            )}
            <button type="button" onClick={remove} className="text-muted underline-offset-2 hover:text-danger hover:underline">
              Remove this layer
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/* ---------------------------------------------------------- layer treatment */

export function LayerTreatmentTable({
  design,
  rows,
  pollutants,
  onChange,
}: {
  design: LidDesign
  rows: LidTreatment[]
  pollutants: string[]
  onChange: (next: LidTreatment[]) => void
}) {
  const phys = physicalLayers(design)
  const mine = rows.map((t, i) => ({ t, i })).filter(({ t }) => t.lid === design.name)
  const edit = (i: number, patch: Partial<LidTreatment>) => onChange(rows.map((t, j) => (j === i ? { ...t, ...patch } : t)))
  const taken = new Set(mine.map(({ t }) => `${t.layer}|${t.pollutant}`))
  const free = phys.flatMap((p) => pollutants.filter((pol) => !taken.has(`${p.n}|${pol}`)).map((pol) => ({ layer: String(p.n), pol })))
  const cell = 'h-7 w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 text-[12px] tabular-nums text-fg placeholder:text-muted/60 hover:border-border focus:border-accent focus:bg-surface focus:outline-none'
  if (!pollutants.length) return <p className="m-0 text-[12px] text-muted">This model has no pollutants. Add them under Water quality to treat them layer by layer.</p>
  return (
    <div>
      {mine.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-border text-left text-[11.5px] text-muted">
                <th className="px-2 py-1.5 font-medium">Layer</th>
                <th className="px-2 py-1.5 font-medium">Pollutant</th>
                <th className="px-2 py-1.5 text-right font-medium" title="Share removed from water leaving the layer">Removal %</th>
                <th className="px-2 py-1.5 text-right font-medium" title="First-order decay of pollutant held in the layer">Decay /day</th>
                <th className="px-2 py-1.5 font-medium" title="Optional: R = removal fraction of what's left, or C = outflow concentration">Expression</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {mine.map(({ t, i }) => {
                const n = Number(t.layer)
                const p = phys.find((x) => x.n === n)
                const badRemoval = !(Number(t.removal) >= 0 && Number(t.removal) <= 100)
                return (
                  <tr key={i} className="border-b border-border/60 last:border-0">
                    <td className="px-2 py-0.5 whitespace-nowrap">
                      <select className="field h-7 w-36 text-[12px]" aria-label="Layer" value={t.layer} onChange={(e) => edit(i, { layer: e.target.value })}>
                        {phys.map((x) => (
                          <option key={x.n} value={String(x.n)}>
                            {x.n}. {x.layer.kind === 'SURFACE' ? 'Ponding' : NODE_LAYER_LABEL[x.layer.kind]}
                          </option>
                        ))}
                        {!p && <option value={t.layer}>{t.layer} (not in design)</option>}
                      </select>
                    </td>
                    <td className="px-2 py-0.5">
                      <select className="field h-7 w-28 text-[12px]" aria-label="Pollutant" value={t.pollutant} onChange={(e) => edit(i, { pollutant: e.target.value })}>
                        {[...new Set([...pollutants, t.pollutant])].map((x) => (
                          <option key={x} value={x}>
                            {x}
                            {pollutants.includes(x) ? '' : ' (not in model)'}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1 py-0.5">
                      <input className={cn(cell, 'w-16 text-right', badRemoval && 'border-danger')} aria-label="Removal %" value={t.removal} onChange={(e) => edit(i, { removal: e.target.value.trim() })} />
                    </td>
                    <td className="px-1 py-0.5">
                      <input className={cn(cell, 'w-16 text-right')} aria-label="Decay per day" value={t.decay} onChange={(e) => edit(i, { decay: e.target.value.trim() })} />
                    </td>
                    <td className="px-1 py-0.5">
                      <input className={cn(cell, 'w-40')} aria-label="Expression" placeholder="none" value={t.expression} onChange={(e) => edit(i, { expression: e.target.value })} />
                    </td>
                    <td className="px-1 py-0.5 text-right">
                      <button type="button" className="grid h-6 w-6 place-items-center rounded text-muted hover:bg-fg/[0.08] hover:text-danger" aria-label={`Remove ${t.pollutant} treatment on layer ${t.layer}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                        <Trash2 className={ic} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="m-0 text-[12px] text-muted">No treatment yet: water leaves every layer as it came in.</p>
      )}
      {free.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2"
          onClick={() => onChange([...rows, { lid: design.name, layer: free[0]!.layer, pollutant: free[0]!.pol, removal: '0', decay: '0', expression: '', comment: '' }])}
        >
          <Plus className={ic} /> Add treatment
        </Button>
      )}
    </div>
  )
}

/* ------------------------------------------------------------ storage nodes */

export type StorageRow = { id: string; maxDepth: number }

export function StorageNodesTable({
  rows,
  designs,
  storage,
  us,
  onChange,
  onMenu,
  onShow,
  onFixDepth,
}: {
  rows: { n: LidNode; i: number }[]
  designs: LidDesign[]
  storage: Map<string, number>
  us: boolean
  onChange: (i: number, patch: Partial<LidNode>) => void
  onMenu: (e: ReactMouseEvent, n: LidNode, i: number) => void
  onShow: (id: string) => void
  onFixDepth: (node: string, depth: number) => void
}) {
  const len = us ? 'ft' : 'm'
  const cell = 'h-7 w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 text-right text-[12px] tabular-nums text-fg hover:border-border focus:border-accent focus:bg-surface focus:outline-none'
  const nodeDesigns = designs.filter((d) => d.type === 'NODE')
  return (
    <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr className="border-b border-border text-left text-[11.5px] text-muted">
            <th className="px-3 py-2 font-medium">Storage node</th>
            <th className="px-2 py-2 font-medium">Design</th>
            <th className="px-2 py-2 text-right font-medium" title="How full the media and stone are when the run starts">Initially full %</th>
            <th className="px-2 py-2 font-medium" title="What happens at the bottom of the cell">Bottom</th>
            <th className="px-2 py-2 text-right font-medium" title="The storage node's maximum depth must equal the layers' total thickness">Max depth ({len})</th>
            <th className="w-9" />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ n, i }) => {
            const d = designs.find((x) => x.name === n.lid)
            const need = d?.type === 'NODE' ? stackHeights(d, us).total : null
            const have = storage.get(n.node)
            const off = need != null && have != null && Math.abs(have - need) > 1e-3 * Math.max(1, need)
            return (
              <tr key={i} className="group border-b border-border/60 last:border-0" onContextMenu={(e) => onMenu(e, n, i)}>
                <td className="px-3 py-0.5">
                  <button type="button" onClick={() => onShow(n.node)} className="font-medium text-fg hover:text-accent hover:underline" title="Show on the map">
                    {n.node}
                  </button>
                  {have == null && <span className="ml-1.5 text-[11px] text-danger">not a storage node</span>}
                </td>
                <td className="px-1 py-0.5">
                  <select className="field h-7 w-40 text-[12px]" aria-label="Design" value={n.lid} onChange={(e) => onChange(i, { lid: e.target.value })}>
                    {[...new Set([...nodeDesigns.map((x) => x.name), n.lid])].map((x) => (
                      <option key={x} value={x}>
                        {x}
                        {designs.some((y) => y.name === x) ? '' : ' (missing)'}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-1 py-0.5">
                  <input className={cn(cell, 'w-16')} aria-label="Initially full %" value={n.initSat} onChange={(e) => onChange(i, { initSat: e.target.value.trim() })} />
                </td>
                <td className="px-1 py-0.5">
                  <select className="field h-7 w-44 text-[12px]" aria-label="Bottom" value={n.bottom} onChange={(e) => onChange(i, { bottom: e.target.value as BottomMode })}>
                    {BOTTOM_MODES.map((m) => (
                      <option key={m.id} value={m.id} title={m.help}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={cn('whitespace-nowrap px-2 py-0.5 text-right tabular-nums', off ? 'text-danger' : 'text-fg-soft')}>
                  {have == null ? '—' : fmtLen(have)}
                  {off && need != null && (
                    <button type="button" className="ml-2 inline-flex items-center gap-1 rounded border border-danger/40 px-1.5 text-[11px] text-danger hover:bg-danger/10" title={`The layers add up to ${fmtLen(need)} ${len}`} onClick={() => onFixDepth(n.node, need)}>
                      <Wrench className="h-3 w-3" /> Set {fmtLen(need)}
                    </button>
                  )}
                </td>
                <td className="px-1 py-0.5 text-right">
                  <button type="button" onClick={(e) => onMenu(e, n, i)} className="grid h-6 w-6 place-items-center rounded text-muted opacity-0 hover:bg-fg/[0.08] hover:text-fg focus-visible:opacity-100 group-hover:opacity-100" aria-label={`More for ${n.node}`}>
                    <MoreHorizontal className={ic} />
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export const fmtLen = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })

export function AddNodeLid({ storage, designs, lid, taken, onAdd }: { storage: string[]; designs: string[]; lid: string; taken: Set<string>; onAdd: (node: string, lid: string) => void }) {
  const [node, setNode] = useState('')
  const [pick, setPick] = useState(lid || designs[0] || '')
  useEffect(() => setPick((p) => lid || (designs.includes(p) ? p : designs[0] || '')), [lid, designs])
  const free = storage.filter((s) => !taken.has(s))
  if (!designs.length) return null
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <select className="field h-8 w-44 text-[12.5px]" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Design to put on a storage node">
        {designs.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>
      <span className="text-[12px] text-muted">on</span>
      <select className="field h-8 w-48 text-[12.5px]" value={node} onChange={(e) => setNode(e.target.value)} aria-label="Storage node">
        <option value="">{free.length ? 'Choose a storage node…' : 'No free storage nodes'}</option>
        {free.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <Button
        variant="outline"
        size="sm"
        disabled={!node || !pick}
        onClick={() => {
          onAdd(node, pick)
          setNode('')
        }}
      >
        <Plus className={ic} /> Add
      </Button>
    </div>
  )
}
