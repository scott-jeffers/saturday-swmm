/**
 * Flow model of a storage-node (NODE) LID design: the layered model OpenSWMM
 * uses by default, or a Richards 1D column ([LID_RICHARDS]) with van Genuchten
 * retention values for each media and aggregate layer.
 */
import { cn } from '../../lib/cn'
import { NODE_LAYER_LABEL, physicalLayers, type LidDesign } from '../../lib/lid'
import {
  RICHARDS_OPTION_DEFAULTS,
  RICHARDS_PARAMS,
  RICHARDS_TYPICAL,
  drainedMoisture,
  richardsIssues,
  type RichardsDesign,
  type RichardsMaterial,
  type RichardsOptions,
} from '../../lib/lidRichards'

type Props = {
  design: LidDesign
  us: boolean
  rd: RichardsDesign | undefined
  onToggle: (richards: boolean) => void
  onChange: (next: RichardsDesign) => void
}

const cell =
  'h-7 w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 text-right text-[12px] tabular-nums text-fg placeholder:text-muted/60 hover:border-border focus:border-accent focus:bg-surface focus:outline-none'

export function RichardsFlow({ design, us, rd, onToggle, onChange }: Props) {
  const on = !!rd?.options
  const phys = physicalLayers(design).filter((p) => p.layer.kind === 'MEDIA' || p.layer.kind === 'AGGREGATE')
  const issues = richardsIssues(design, rd)
  const per = us ? 12 * 3.28084 : 1000 // design thickness units per metre
  const opts = rd?.options ?? { ...RICHARDS_OPTION_DEFAULTS, comment: '' }

  const setMaterial = (layer: string, patch: Partial<RichardsMaterial>) => {
    if (!rd) return
    const has = rd.materials.some((m) => m.layer === layer)
    const kind = phys.find((p) => String(p.n) === layer)?.layer.kind === 'AGGREGATE' ? 'AGGREGATE' : 'MEDIA'
    const materials = has ? rd.materials.map((m) => (m.layer === layer ? { ...m, ...patch } : m)) : [...rd.materials, { layer, ...RICHARDS_TYPICAL[kind], comment: '', ...patch }]
    onChange({ ...rd, materials })
  }
  const setOption = (patch: Partial<RichardsOptions>) => rd && onChange({ ...rd, options: { ...opts, ...patch } })
  const removeStray = (layer: string) => rd && onChange({ ...rd, materials: rd.materials.filter((m) => m.layer !== layer) })
  const fieldIssue = (layer: string, field: string) => issues.find((x) => x.layer === layer && x.field === field)

  return (
    <div>
      <div className="mb-2 inline-flex rounded-md border border-border p-0.5 text-[12px]" role="radiogroup" aria-label="Flow model">
        {([false, true] as const).map((k) => (
          <button
            key={String(k)}
            type="button"
            role="radio"
            aria-checked={on === k}
            onClick={() => on !== k && onToggle(k)}
            className={cn('rounded px-2.5 py-0.5', on === k ? 'bg-fg/[0.08] font-medium text-fg' : 'text-muted hover:text-fg')}
          >
            {k ? 'Richards 1D' : 'Layered (SWMM style)'}
          </button>
        ))}
      </div>
      <p className="m-0 mb-3 max-w-2xl text-[12px] text-muted">
        {on
          ? 'Water moves through the media and aggregate by the Richards equation: suction pulls it between layers, a fine layer over a coarse one holds water until it is nearly saturated (a capillary barrier), and the layers drain as their retention curves say. Field capacity, conductivity slope and suction head are not used.'
          : 'Each layer drains above its field capacity at a rate set by its conductivity, as in SWMM 5 LIDs. Suction between layers and capillary barriers are not modelled. Switch to Richards 1D to model them.'}
      </p>

      {on && (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-border text-left text-[11.5px] text-muted">
                  <th className="px-2 py-1.5 font-medium">Layer</th>
                  {RICHARDS_PARAMS.map((p) => (
                    <th key={p.key} className="px-2 py-1.5 text-right font-medium" title={p.help}>
                      {p.label}
                      {p.unit && <span className="ml-1 font-normal">{p.unit}</span>}
                    </th>
                  ))}
                  <th className="px-2 py-1.5 text-right font-medium" title="Average moisture this layer keeps once it stops draining onto a free outlet below it (0 suction at its bottom)">
                    Holds after draining
                  </th>
                </tr>
              </thead>
              <tbody>
                {phys.map((p) => {
                  const m = rd!.materials.find((x) => x.layer === String(p.n))
                  const por = Number(p.layer.values[1])
                  const fc = p.layer.kind === 'MEDIA' ? Number(p.layer.values[2]) : NaN
                  const held = m ? drainedMoisture((Number(p.layer.values[0]) || 0) / per, Number(m.thetaR), por, Number(m.alpha), Number(m.n)) : NaN
                  const wet = Number.isFinite(fc) && held > fc + 0.05
                  return (
                    <tr key={p.n} className="border-b border-border/60 last:border-0">
                      <td className="whitespace-nowrap px-2 py-0.5">
                        {p.n}. {NODE_LAYER_LABEL[p.layer.kind]}
                      </td>
                      {RICHARDS_PARAMS.map((f) => {
                        const bad = fieldIssue(String(p.n), f.key)
                        return (
                          <td key={f.key} className="px-1 py-0.5">
                            <input
                              className={cn(cell, 'w-20', bad && 'border-danger')}
                              inputMode="decimal"
                              aria-label={`${f.label}, layer ${p.n}`}
                              aria-invalid={bad ? true : undefined}
                              title={bad?.text ?? f.help}
                              value={m?.[f.key] ?? ''}
                              placeholder={RICHARDS_TYPICAL[p.layer.kind as 'MEDIA' | 'AGGREGATE'][f.key]}
                              onChange={(e) => setMaterial(String(p.n), { [f.key]: e.target.value.trim() })}
                            />
                          </td>
                        )
                      })}
                      <td
                        className={cn('whitespace-nowrap px-2 py-0.5 text-right tabular-nums', wet ? 'text-warning' : 'text-muted')}
                        title={wet ? `Wetter than the layer's field capacity (${fc}): with these values it stays close to saturated and drains slowly.` : undefined}
                      >
                        {Number.isFinite(held) ? held.toFixed(2) : '–'}
                        {Number.isFinite(fc) && <span className="ml-1 text-[11px] text-muted">FC {fc}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="m-0 mt-1.5 text-[11.5px] text-muted">
            α and Ss are per metre in {us ? 'US and SI' : 'SI and US'} projects alike. A thin layer needs a large α to drain: compare “Holds after draining” with the field capacity you expect.
          </p>

          {issues.length > 0 && (
            <ul className="m-0 mt-2 list-none p-0">
              {issues.map((x, i) => (
                <li key={i} className="text-[12px] text-danger">
                  {x.text}
                  {x.layer && !phys.some((p) => String(p.n) === x.layer) && (
                    <button type="button" onClick={() => removeStray(x.layer!)} className="ml-2 text-accent-soft hover:underline">
                      Remove it
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <details className="mt-3 text-[12px]">
            <summary className="cursor-pointer text-muted hover:text-fg">Numerical settings</summary>
            <div className="mt-2 grid max-w-2xl gap-x-4 gap-y-3 sm:grid-cols-4">
              {(
                [
                  ['cells', 'Cells per layer', 'Numerical cells in each media and aggregate layer, 1 to 256'],
                  ['atol', 'Absolute tolerance', 'Of stored water over the cell volume'],
                  ['rtol', 'Relative tolerance', 'Of stored water over the cell volume'],
                  ['maxStep', 'Max internal step (s)', 'Longest step the column solver takes inside a routing step'],
                ] as const
              ).map(([k, label, help]) => {
                const bad = issues.find((x) => x.field === k && !x.layer)
                return (
                  <label key={k} className="block">
                    <span className="mb-1 block text-[12px] text-fg-soft">{label}</span>
                    <input
                      className={cn('field h-8 text-[12px] tabular-nums', bad && 'border-danger')}
                      inputMode="decimal"
                      value={opts[k]}
                      placeholder={RICHARDS_OPTION_DEFAULTS[k]}
                      aria-invalid={bad ? true : undefined}
                      onChange={(e) => setOption({ [k]: e.target.value.trim() })}
                    />
                    <span className="mt-0.5 block text-[11px] text-muted">{help}</span>
                  </label>
                )
              })}
            </div>
            <p className="m-0 mt-2 max-w-2xl text-[11.5px] text-muted">
              Check results at two cell counts and two routing steps before relying on them. The column runs on the CPU; OpenSWMM batches up to 64 columns at a time.
            </p>
          </details>
        </>
      )}
    </div>
  )
}
