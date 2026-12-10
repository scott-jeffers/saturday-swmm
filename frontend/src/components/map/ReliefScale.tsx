import type { ReliefFit } from './layers/colorRelief'

/** A height (m) in the model's units, rounded for a scale label. */
export function formatHeight(m: number, feet: boolean): string {
  const v = feet ? m / 0.3048 : m
  return `${Math.round(v).toLocaleString()} ${feet ? 'ft' : 'm'}`
}

/** The terrain colour ramp with the heights it runs between. */
export function ReliefScale({ gradient, range, feet, fit }: { gradient: string; range: [number, number] | null; feet: boolean; fit: ReliefFit }) {
  return (
    <div title={fit === 'model' ? "Fixed over the model's area: a colour is the same height wherever you look" : 'Stretched over the heights in view'}>
      <div className="h-2 rounded-full" style={{ background: gradient }} />
      <div className="mt-0.5 flex justify-between text-[10px] tabular-nums text-muted">
        <span>{range ? formatHeight(range[0], feet) : '…'}</span>
        <span>{range ? formatHeight(range[1], feet) : '…'}</span>
      </div>
    </div>
  )
}
