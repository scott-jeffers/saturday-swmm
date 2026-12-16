/**
 * The only EPANET module the rest of Saturday-SWMM may import (isolation.test.ts
 * enforces it). It is tiny and imports nothing, so the SWMM app never pulls the
 * EPANET viewer into its own bundles: the page itself loads on first visit.
 */
export const EPANET_PATH = '/epanet'

/** Sections only EPANET files have; a file with any SWMM-only section is SWMM. */
export function looksLikeEpanet(text: string): boolean {
  const s = new Set([...text.matchAll(/^[ \t]*\[([A-Za-z_]+)\]/gm)].map((m) => m[1].toUpperCase()))
  const ep = ['PIPES', 'RESERVOIRS', 'TANKS', 'VALVES', 'DEMANDS', 'EMITTERS', 'ENERGY', 'MIXING', 'REACTIONS'].some((k) => s.has(k))
  const swmm = ['CONDUITS', 'SUBCATCHMENTS', 'OUTFALLS', 'XSECTIONS', 'RAINGAGES', 'STORAGE', 'SUBAREAS'].some((k) => s.has(k))
  return ep && !swmm
}

/** EPANET files picked on a SWMM page, waiting for the EPANET page to take them. */
let pending: File[] | null = null
export function handOffToEpanet(files: File[]): void {
  pending = files
}
export function takeHandedOff(): File[] | null {
  const f = pending
  pending = null
  return f
}

/** Of these files, the ones that make an EPANET model (an EPANET .inp and any .out), or null. */
export async function epanetFilesIn(files: File[]): Promise<File[] | null> {
  const inps = files.filter((f) => /\.inp$/i.test(f.name))
  for (const f of inps) {
    if (looksLikeEpanet(await f.text())) return files.filter((g) => g === f || /\.out$/i.test(g.name))
  }
  return null
}
