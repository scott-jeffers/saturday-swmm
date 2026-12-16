/** Words and units the EPANET viewer's panels share. */
import type { EpanetOut } from './out'

export const VAR_LABEL: Record<string, string> = {
  demand: 'Demand',
  head: 'Head',
  pressure: 'Pressure',
  quality: 'Quality',
  flow: 'Flow',
  velocity: 'Velocity',
  headloss: 'Head loss',
  status: 'Status',
  setting: 'Setting',
  reaction: 'Reaction rate',
  friction: 'Friction factor',
}
export const KIND_NAME: Record<string, string> = { junction: 'Junction', reservoir: 'Reservoir', tank: 'Tank', pipe: 'Pipe', pump: 'Pump', valve: 'Valve' }
export const KIND_PLURAL: Record<string, string> = { junction: 'Junctions', reservoir: 'Reservoirs', tank: 'Tanks', pipe: 'Pipes', pump: 'Pumps', valve: 'Valves' }

/** Multiply a US flow by this to get cfs. */
export const TO_CFS: Record<string, number> = { CFS: 1, GPM: 1 / 448.831169, MGD: 1.5472286, IMGD: 1.8581441, AFD: 0.50416667 }

export function qualityLabel(out: EpanetOut | null): string {
  if (!out) return 'Quality'
  return out.qualityKind === 'age' ? 'Water age' : out.qualityKind === 'trace' ? 'Source trace' : out.chemName || 'Chemical'
}

export function varLabel(v: string, out: EpanetOut | null): string {
  return v === 'quality' ? qualityLabel(out) : (VAR_LABEL[v] ?? v)
}

/** Distances: feet under a mile, then miles (US); metres then km. */
export function distanceText(m: number, us: boolean): string {
  if (us) {
    const ft = m / 0.3048
    return ft < 5280 ? `${Math.round(ft).toLocaleString()} ft` : `${(ft / 5280).toFixed(2)} mi`
  }
  return m < 1000 ? `${Math.round(m).toLocaleString()} m` : `${(m / 1000).toFixed(2)} km`
}

/** Areas: ft² under an acre, then acres (US); m² then hectares. */
export function areaText(m2: number, us: boolean): string {
  if (us) {
    const ft2 = m2 / 0.09290304
    return ft2 < 43560 ? `${Math.round(ft2).toLocaleString()} ft²` : `${(ft2 / 43560).toFixed(2)} acres`
  }
  return m2 < 10000 ? `${Math.round(m2).toLocaleString()} m²` : `${(m2 / 10000).toFixed(2)} ha`
}
