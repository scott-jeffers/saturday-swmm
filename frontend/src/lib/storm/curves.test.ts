import { describe, expect, it } from 'vitest'
import { builtInCurve, DEFAULT_CHICAGO, idfDepthInches } from './curves'
import { calculateHyetograph, stormSubTypesByCategory } from './tr55'

// Reference values printed by the Purple-Roof simulator's own modules
// (purple-roof-design-storm.js, -chicago-hyetograph.js, -bui-hyetograph.js), Dec 17 2026.
const TIMES = [1, 3, 5.5, 8, 9.9, 11.9, 12, 12.1, 14, 20]
const PURPLE_ROOF: [string, string, number, number[]][] = [
  ['SCS', 'Type I', 24, [0.01745, 0.05405, 0.112337, 0.194, 0.463162, 0.67862, 0.684, 0.68925, 0.77, 0.932]],
  ['SCS', 'Type Ia', 24, [0.019997, 0.082, 0.180002, 0.425003, 0.57184, 0.660261, 0.663997, 0.667733, 0.735999, 0.91264]],
  ['SCS', 'Type II', 24, [0.0105, 0.0345, 0.07125, 0.12, 0.17708, 0.567859, 0.663, 0.68196, 0.82, 0.952]],
  ['SCS', 'Type II', 6, [0.048125, 0.730361, 0.97753, 1, 1, 1, 1, 1, 1, 1]],
  ['SCS', 'Type II', 12, [0.022592, 0.079667, 0.241379, 0.879905, 0.948472, 0.997845, 1, 1, 1, 1]],
  ['SCS', 'Type III', 24, [0.01, 0.03075, 0.064187, 0.114, 0.184158, 0.416, 0.5, 0.584, 0.811, 0.957]],
  ['SCS', 'Type III', 6, [0.061044, 0.5, 0.971507, 1, 1, 1, 1, 1, 1, 1]],
  ['Huff', 'Huff Type IV', 24, [0.0231, 0.0712, 0.1388, 0.2033, 0.25152, 0.3096, 0.3125, 0.31515, 0.3633, 0.6919]],
  ['City', 'PWD Water Quality', 9, [0.037, 0.207, 0.464, 0.912, 1, 1, 1, 1, 1, 1]],
  ['City', 'Nashville balanced', 24, [0.001, 0.0065, 0.0325, 0.08, 0.1458, 0.456, 0.5, 0.5432, 0.86, 0.98]],
]

describe('design storm curves match Purple-Roof', () => {
  it.each(PURPLE_ROOF)('%s %s %i-hr', (cat, sub, dur, want) => {
    const e = builtInCurve(cat, sub, dur)
    expect(e).not.toBeNull()
    TIMES.forEach((t, i) => expect(e!.curve(t)).toBeCloseTo(want[i], 5))
  })

  it('Type II 24-hr peak 5-min intensity is the HydroCAD one (1.50 in/hr per inch)', () => {
    const r = calculateHyetograph({ totalDepthInput: 1, durationInput: 24, stormCategory: 'SCS', stormSubType: 'Type II', timeStepMinutes: 5, depthUnit: 'us', durationUnit: 'hours' })
    expect(r.peakIntensity).toBeCloseTo(1.5, 2)
    expect(r.totalDepthActual).toBeCloseTo(1, 6)
  })

  it('Chicago storm: IDF depth and 5-min depths', () => {
    expect(idfDepthInches(2, DEFAULT_CHICAGO)).toBeCloseTo(0.202316, 6)
    const want = [0.002602, 0.002962, 0.003447, 0.00413, 0.005165, 0.006896, 0.01031, 0.019547, 0.040527, 0.02492, 0.015855, 0.01143]
    const r = calculateHyetograph({ totalDepthInput: 0.202316, durationInput: 2, stormCategory: 'Chicago', stormSubType: 'Chicago (IDF)', chicago: DEFAULT_CHICAGO, timeStepMinutes: 5, depthUnit: 'us', durationUnit: 'hours' })
    expect(r.detailedData).toHaveLength(24)
    want.forEach((d, i) => expect(r.detailedData[i].depthStep).toBeCloseTo(d, 5))
  })

  it('Bui storms carry their own depth and length', () => {
    const got = stormSubTypesByCategory.Bui.map((s) => builtInCurve('Bui', s, 24)!)
    expect(got.map((e) => e.fixedDepthIn!)).toEqual([0.779528, 1.15748, 1.405512, 2.755906].map((x) => expect.closeTo(x, 5)))
    expect(got.map((e) => e.durationHr)).toEqual([1, 1, 0.75, 1])
    const r = calculateHyetograph({ totalDepthInput: 35.7, durationInput: 24, stormCategory: 'Bui', stormSubType: 'Bui 10 (T=10)', timeStepMinutes: 5, depthUnit: 'metric', durationUnit: 'hours' })
    expect(r.detailedData.map((s) => +s.intensity.toFixed(1))).toEqual([10.8, 25.2, 39.6, 57.6, 75.6, 75.6, 57.6, 50.4, 36.0])
  })
})

describe('storm tables', () => {
  it('no storm in the CSV tables loses rain to cells written as clock times', () => {
    // Type I 12-hr and Huff IV had cells like "0:48" (an Excel time) that read as 0.
    for (const sub of ['Type I', 'Type Ia']) {
      for (const dur of [6, 12]) {
        const r = calculateHyetograph({ totalDepthInput: 1, durationInput: dur, stormCategory: 'SCS', stormSubType: sub, timeStepMinutes: 1, depthUnit: 'us', durationUnit: 'hours' })
        expect(r.detailedData[0].intensity).toBeGreaterThan(0)
        expect(r.totalDepthActual).toBeCloseTo(1, 4)
      }
    }
  })
})
