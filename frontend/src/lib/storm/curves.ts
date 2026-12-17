/**
 * Design storm curves ported from the Purple-Roof simulator (purple-roof-design-storm.js,
 * purple-roof-chicago-hyetograph.js, purple-roof-bui-hyetograph.js), so both apps draw the
 * same storms.
 *
 * Each curve gives the fraction of the storm depth fallen by t hours (0 at the start, 1 at the end).
 *
 * - SCS Type I, IA, II, III 24-hr: the SCS mass-curve polynomials (R. Cronshey, SCS, rev. 7/86
 *   and 8/86) that HydroCAD uses. A table read at fixed points with straight lines between them
 *   cuts the peak intensity by about 10 percent.
 * - SCS Type II and III 6-hr and 12-hr: the centre of the 24-hr curve, rescaled to 0..1, which
 *   is how HydroCAD defines them.
 * - Huff: ISWS Bulletin 75, 0-10 sq mi quartiles, hourly, linear between hours.
 * - City storms: PWD Water Quality storm and Metro Nashville balanced 24-hr storm.
 * - Chicago (Keifer-Chu) storm from an IDF curve i = a / (t + b)^c, and the Bui event storms.
 *   These carry their own depth.
 */

export type Curve = (tHr: number) => number

export interface CurveEntry {
  durationHr: number
  curve: Curve
  /** Storms that set their own depth (inches): Chicago, Bui, PWD Water Quality. */
  fixedDepthIn?: number
  source?: string
}

/** [tEnd (h), c0, c1, c2, c3]: P(t) = c0 + c1 t + c2 t^2 + c3 t^3 for t up to tEnd. */
const SCS_POLY: Record<'I' | 'IA' | 'II' | 'III', number[][]> = {
  I: [
      [2, 0, 0.0174, 0.00005, 0], [4, 0.0056, 0.0118, 0.00145, 0], [6, -0.0088, 0.019, 0.00055, 0],
      [7, 0.1658, -0.0392, 0.0054, 0], [8, -0.0204, 0.014, 0.0016, 0], [8.5, 1.2084, -0.2932, 0.0208, 0],
      [9, 1.0928, -0.266, 0.0192, 0], [9.5, 2.5184, -0.5828, 0.0368, 0], [9.75, 42.3728, -8.9732, 0.4784, 0],
      [10, 10549.745, -3209.867, 325.4784, -10.9984], [10.5, -10.295, 1.981, -0.09, 0],
      [11, -2.798, 0.553, -0.022, 0], [12, -1.104, 0.245, -0.008, 0], [14, -0.672, 0.173, -0.005, 0],
      [24, 0.112, 0.061, -0.001, 0]
  ],
  IA: [
      [1, 0, 0.02333, -0.01, 0.006667], [1.5, 0.00999, -0.013333, 0.03, -0.006665],
      [2, -0.014, 0.038666, -0.005999, 0.00133331], [2.5, 0.005996, 0.007334, 0.009999, -0.001333],
      [3, -0.014, 0.032, 0, 0], [3.5, -0.084015, 0.103337, -0.024, 0.00266679],
      [4, 0.08401, -0.04267, 0.018, -0.00133327], [5, -0.08401, 0.084669, -0.014, 0.0013333],
      [5.5, 0.24599, -0.11466, 0.025999, -0.0013333], [6, -0.63404, 0.36801, -0.062, 0.0039999],
      [6.5, 1.65401, -0.78134, 0.130001, -0.00666671], [7.5, -4.16998, 1.917329, -0.286, 0.0146667],
      [8, 81.825, -31.91367, 4.136001, -0.1773334], [8.5, -39.21493, 13.594989, -1.56, 0.06000004],
      [9, -6.5752, 2.048368, -0.2, 0.00666651], [9.5, -8.51281, 2.695635, -0.272, 0.00933346],
      [10, -0.53301, 0.171001, -0.006, 0], [10.5, -3.19311, 0.970348, -0.086, 0.00266663],
      [11.5, -0.344, 0.132, -0.004, 0], [12.5, -4.39214, 1.18935, -0.096, 0.00266663],
      [13, -2.69238, 0.711776, -0.05201, 0.00133363], [14, -3.39397, 0.817657, -0.055999, 0.0013333],
      [24, 0.11104, 0.05528, -0.00076, 0]
  ],
  II: [
      [4, 0, 0.01, 0.0005, 0], [8, 0.008, 0.006, 0.001, 0], [9, 0.264, -0.058, 0.005, 0],
      [9.5, -0.141, 0.032, 0, 0], [10, 0.581, -0.12, 0.008, 0], [10.5, 0.981, -0.2, 0.012, 0],
      [11, 1.863, -0.368, 0.02, 0], [11.5, 5.251, -0.984, 0.048, 0], [11.75, 155.487, -27.112, 1.184, 0],
      [11.903, 446.7068, -76.68133, 3.293333, 0], [12, -1081.029, 180.081, -7.495, 0],
      [12.5, -18.165, 2.937, -0.114, 0], [13, -4.415, 0.737, -0.026, 0], [13.5, -2.387, 0.425, -0.014, 0],
      [14, -1.658, 0.317, -0.01, 0], [16, -0.384, 0.135, -0.0035, 0], [20, 0.192, 0.063, -0.00125, 0],
      [24, 0.592, 0.023, -0.00025, 0]
  ],
  III: [
      [2, 0, 0.01, 0, 0], [6, 0.003, 0.007, 0.00075, 0], [8, 0.066, -0.014, 0.0025, 0],
      [10, 0.274, -0.066, 0.00575, 0], [11, 0.899, -0.191, 0.012, 0], [11.5, 5.013, -0.939, 0.046, 0],
      [11.9, 57.1195, -10.001, 0.44, 0], [12, 517.352, -87.351, 3.69, 0], [12.1, -545.368, 89.769, -3.69, 0],
      [12.5, -69.5355, 11.119, -0.44, 0], [13, -7.973, 1.269, -0.046, 0], [14, -2.227, 0.385, -0.012, 0],
      [16, -1.002, 0.21, -0.00575, 0], [18, -0.17, 0.106, -0.0025, 0], [20, 0.397, 0.043, -0.00075, 0],
      [24, 0.472, 0.0355, -0.0005625, 0]
  ]
}

/** ISWS Bulletin 75 Huff 0-10 sq mi quartiles: cumulative fraction every hour of a 24-hr storm. */
const HUFF_B75: Record<string, number[]> = {
  'Huff Type I': [0, 0.0836, 0.1773, 0.2811, 0.3833, 0.4745, 0.555, 0.6225, 0.6722, 0.7082, 0.7417, 0.7697, 0.7981, 0.8255, 0.8518, 0.874, 0.8947, 0.9117, 0.927, 0.9403, 0.9536, 0.9656, 0.9774, 0.9885, 1],
  'Huff Type II': [0, 0.0229, 0.0482, 0.0778, 0.1133, 0.1579, 0.2139, 0.2841, 0.3644, 0.4529, 0.5435, 0.6238, 0.6976, 0.7548, 0.8038, 0.847, 0.8781, 0.9022, 0.9217, 0.9381, 0.9529, 0.9657, 0.9774, 0.9884, 1],
  'Huff Type III': [0, 0.0205, 0.0431, 0.0667, 0.0912, 0.1171, 0.1436, 0.1691, 0.1964, 0.2278, 0.2633, 0.3093, 0.3635, 0.4392, 0.5211, 0.6102, 0.6989, 0.7819, 0.8492, 0.8974, 0.9311, 0.9534, 0.9706, 0.9856, 1],
  'Huff Type IV': [0, 0.0231, 0.0479, 0.0712, 0.0978, 0.1253, 0.1523, 0.1791, 0.2033, 0.2283, 0.2541, 0.2835, 0.3125, 0.339, 0.3633, 0.3861, 0.4124, 0.4508, 0.5129, 0.5931, 0.6919, 0.8005, 0.8971, 0.9604, 1],
}

/** PWD Design Storm (Philadelphia Water Quality): SMGM v3.4 Table 3.4-4, every 15 min over 540 min. */
const PWD_WQ = [
  0, 0, 0.002, 0.012, 0.037, 0.058, 0.079, 0.102, 0.121, 0.141, 0.166, 0.186, 0.207, 0.234, 0.258, 0.283, 0.31, 0.338, 0.364,
  0.389, 0.413, 0.437, 0.464, 0.492, 0.518, 0.543, 0.677, 0.808, 0.828, 0.853, 0.877, 0.892, 0.912, 0.933, 0.953, 0.98, 1,
]

/** Metro Nashville balanced storm: Stormwater Management Manual Vol. 2 (2021) Table 2-2, P/P24 every 15 min. */
const NASHVILLE_24 = [
  0, 0.0003, 0.0005, 0.0008, 0.001, 0.0015, 0.002, 0.0025, 0.003, 0.0039, 0.0048, 0.0056, 0.0065, 0.0074, 0.0083, 0.0091, 0.01, 0.0138, 0.0175, 0.0213,
  0.025, 0.0288, 0.0325, 0.0363, 0.04, 0.045, 0.05, 0.055, 0.06, 0.065, 0.07, 0.075, 0.08, 0.087, 0.094, 0.101, 0.108, 0.1185, 0.129, 0.1395,
  0.15, 0.1675, 0.185, 0.2025, 0.22, 0.245, 0.28, 0.39, 0.5, 0.608, 0.715, 0.757, 0.79, 0.8075, 0.825, 0.8425, 0.86, 0.8688, 0.8775, 0.8863,
  0.895, 0.9008, 0.9065, 0.9123, 0.918, 0.9226, 0.9273, 0.9319, 0.9365, 0.9411, 0.9458, 0.9504, 0.955, 0.9581, 0.9613, 0.9644, 0.9675, 0.9706, 0.9738, 0.9769,
  0.98, 0.9819, 0.9837, 0.9856, 0.9875, 0.9894, 0.9912, 0.9931, 0.995, 0.9956, 0.9963, 0.9969, 0.9975, 0.9981, 0.9987, 0.9994, 1,
]

/** Bui event storms: 5-minute intensities in mm/hr. */
const BUI: Record<string, number[]> = {
  'Bui 08 (T=2)': [3.6, 7.2, 10.8, 14.4, 18.0, 25.2, 32.4, 39.6, 39.6, 25.2, 14.4, 7.2],
  'Bui 09 (T=5)': [7.2, 14.4, 57.6, 57.6, 39.6, 32.4, 28.8, 25.2, 21.6, 18.0, 14.4, 36.0],
  'Bui 10 (T=10)': [10.8, 25.2, 39.6, 57.6, 75.6, 75.6, 57.6, 50.4, 36.0],
  /** DPRA T=100 climate stress test (Blokbui): uniform 70 mm/hr for 60 min. */
  'Bui 100 (T=100)': [70, 70, 70, 70, 70, 70, 70, 70, 70, 70, 70, 70],
}

/** City design storms and the depth each one fixes (null: use Atlas 14 or a typed depth). */
const CITY: Record<string, { durationHr: number; values: number[]; fixedDepthIn?: number; source: string }> = {
  'PWD Water Quality': {
    durationHr: 9,
    values: PWD_WQ,
    fixedDepthIn: 1.7,
    source: 'Philadelphia Stormwater Management Guidance Manual v3.4, Table 3.4-4',
  },
  'Nashville balanced': {
    durationHr: 24,
    values: NASHVILLE_24,
    source: 'Metro Nashville Stormwater Management Manual Vol. 2 (2021), Table 2-2',
  },
}

export const EXTRA_SUBTYPES = {
  City: Object.keys(CITY),
  Chicago: ['Chicago (IDF)'],
  Bui: Object.keys(BUI),
} as const

function scsPoly(type: keyof typeof SCS_POLY): Curve {
  const segs = SCS_POLY[type]
  return (t) => {
    if (t <= 0) return 0
    if (t >= 24) return 1
    for (const s of segs) if (t <= s[0] + 1e-9) return s[1] + t * (s[2] + t * (s[3] + t * s[4]))
    return 1
  }
}

/** Centre `hours` of a 24-hr curve, rescaled to 0..1 (HydroCAD's 6-hr and 12-hr SCS storms). */
function centreWindow(p24: Curve, hours: number): Curve {
  const a = 12 - hours / 2
  const lo = p24(a)
  const span = p24(12 + hours / 2) - lo
  return (t) => (t <= 0 ? 0 : t >= hours ? 1 : (p24(a + t) - lo) / span)
}

/** Cumulative fractions at even steps over `hours`, linear between points. */
function tabular(values: number[], hours: number): Curve {
  const step = hours / (values.length - 1)
  return (t) => {
    if (t <= 0) return 0
    if (t >= hours) return 1
    const f = t / step
    const i = Math.floor(f)
    const w = f - i
    return values[i] * (1 - w) + values[i + 1] * w
  }
}

/** Cumulative fractions from equal blocks of intensity. */
function blocksToCumulative(intensities: number[]): number[] {
  const total = intensities.reduce((a, b) => a + b, 0)
  const out = [0]
  let run = 0
  for (const v of intensities) {
    run += v
    out.push(run / total)
  }
  return out
}

// --- Chicago (Keifer-Chu) ---

export interface ChicagoParams {
  a: number
  b: number
  c: number
  /** Peak position as a share of the storm (0..1). */
  r: number
  /** Units of t and b in the IDF equation. */
  timeUnits: 'min' | 'hr'
  /** Units of the IDF intensity i. */
  intensityUnits: 'inhr' | 'mmhr'
}

/** Purple-Roof's defaults. */
export const DEFAULT_CHICAGO: ChicagoParams = { a: 120, b: 13, c: 0.786, r: 0.35, timeUnits: 'min', intensityUnits: 'mmhr' }

/** Total depth (in) of a storm lasting `durationHr` from the IDF curve: average intensity x duration. */
export function idfDepthInches(durationHr: number, p: ChicagoParams): number {
  if (!(durationHr > 0)) return 0
  const T = p.timeUnits === 'hr' ? durationHr : durationHr * 60
  const denom = T + p.b
  if (!(denom > 0)) return NaN
  const i = p.a / Math.pow(denom, p.c)
  return (p.intensityUnits === 'mmhr' ? i / 25.4 : i) * durationHr
}

/** Chicago cumulative fraction: depth before the peak from the IDF curve run backwards, after it forwards. */
function chicagoCurve(durationHr: number, p: ChicagoParams): Curve {
  const r = p.r
  const total = idfDepthInches(durationHr, p)
  const tp = r * durationHr
  return (t) => {
    if (t <= 0) return 0
    if (t >= durationHr) return 1
    const cum = t <= tp ? r * total - r * idfDepthInches((tp - t) / r, p) : r * total + (1 - r) * idfDepthInches((t - tp) / (1 - r), p)
    return cum / total
  }
}

export function chicagoError(p: ChicagoParams): string | null {
  if (![p.a, p.b, p.c, p.r].every(Number.isFinite)) return 'Fill in a, b, c and r.'
  if (!(p.r > 0 && p.r < 1)) return 'The peak ratio r must be between 0 and 1.'
  if (!(p.a > 0)) return 'a must be above 0.'
  return null
}

// --- Lookup ---

const scsCache = new Map<string, Curve>()

/**
 * The analytic or tabular curve for a storm, or null to use the 1-minute CSV tables
 * (NRCS regional storms, SCS Type I and Ia 6-hr and 12-hr).
 */
export function builtInCurve(category: string, subType: string, durationHr: number, chicago?: ChicagoParams): CurveEntry | null {
  if (category === 'SCS') {
    const type = ({ 'Type I': 'I', 'Type Ia': 'IA', 'Type II': 'II', 'Type III': 'III' } as const)[subType as 'Type I']
    if (!type) return null
    // HydroCAD has no Type I or IA 6-hr or 12-hr storm: those keep the tables.
    if (durationHr !== 24 && (type === 'I' || type === 'IA')) return null
    if (![6, 12, 24].includes(durationHr)) return null
    const key = `${type}-${durationHr}`
    let curve = scsCache.get(key)
    if (!curve) {
      const p24 = scsPoly(type)
      curve = durationHr === 24 ? p24 : centreWindow(p24, durationHr)
      scsCache.set(key, curve)
    }
    return { durationHr, curve, source: 'SCS mass-curve polynomials (as in HydroCAD)' }
  }
  if (category === 'Huff') {
    const v = HUFF_B75[subType]
    return v ? { durationHr: 24, curve: tabular(v, 24), source: 'ISWS Bulletin 75, 0-10 sq mi' } : null
  }
  if (category === 'City') {
    const c = CITY[subType]
    return c ? { durationHr: c.durationHr, curve: tabular(c.values, c.durationHr), fixedDepthIn: c.fixedDepthIn, source: c.source } : null
  }
  if (category === 'Bui') {
    const v = BUI[subType]
    if (!v) return null
    const hours = (v.length * 5) / 60
    const depthMm = v.reduce((s, i) => s + (i * 5) / 60, 0)
    return { durationHr: hours, curve: tabular(blocksToCumulative(v), hours), fixedDepthIn: depthMm / 25.4, source: 'Bui design storms (5-min blocks)' }
  }
  if (category === 'Chicago') {
    const p = chicago ?? DEFAULT_CHICAGO
    if (chicagoError(p) || !(durationHr > 0)) return null
    const depth = idfDepthInches(durationHr, p)
    if (!(depth > 0)) return null
    return { durationHr, curve: chicagoCurve(durationHr, p), fixedDepthIn: depth, source: `Chicago storm, i = ${p.a} / (t + ${p.b})^${p.c}, r = ${p.r}` }
  }
  return null
}
