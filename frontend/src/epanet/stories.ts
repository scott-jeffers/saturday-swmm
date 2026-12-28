/**
 * The story that goes with each showcase example: what the model is, what in
 * it is real and what is guessed, and for each tour scenario one plain line on
 * what to look at plus the moment "Show me" jumps to.
 *
 * Scenarios are matched by name, so a renamed or new scenario simply has no line.
 * The numbers in the lines were read from runs of the examples (Dec 2026); if a
 * model is rebuilt, check them again.
 */
import type { LinkVar, NodeVar } from './out'

/** Where "Show me" takes the map. `p` is the report period (hours from the start on these 3-day runs). */
export type StoryShow = {
  p: number
  n?: NodeVar
  l?: LinkVar
  /** Colour by the change from the base scenario instead of the value itself. */
  vsBase?: boolean
  /** A node to zoom to. */
  at?: string
}
export type StoryLine = { look: string; show: StoryShow }
export type ExampleStory = {
  /** The first (base) scenario's name: the story shows only while the tour is the one loaded. */
  base: string
  title: string
  about: string
  real: string
  guessed: string
  lines: Record<string, StoryLine>
}

const STORIES: Record<string, ExampleStory> = {
  'Gwinnett.inp': {
    base: 'Average day',
    title: 'Gwinnett County, Georgia',
    about: 'A big county system built from the county’s own public map: two filter plants on Lake Lanier feed 2,000 miles of main, three pressure zones and nine tanks on an average 80 MGD day.',
    real: 'Every main 12 inches and up plus the smaller loops between them (county size, material and year), the plants and tank sites with their listed sizes, 291,000 meter locations, the ground (USGS 3DEP), roads, schools and city limits.',
    guessed: 'Zone grades and edges, the PRVs at zone edges, tank heights, the pump-back stations, pump curves and controls. It is a teaching model, not the county’s own.',
    lines: {
      'Average day': {
        look: 'Press play: Lanier and Shoal Creek fill the floating tanks overnight; the Grayson, Rockbridge and Norcross ground tanks fill at night and pump back by day.',
        show: { p: 31, n: 'pressure', l: 'flow' },
      },
      'Hot summer day (1.25x)': {
        look: 'About 100 MGD. Pressure sags up to 38 psi around Lawrenceville by the evening peak and about 200 more junctions fall below 35 psi.',
        show: { p: 40, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Fire at Collins Hill High School': {
        look: '7.8 cfs (3,500 gpm) for four hours. Pressure at the school falls about 16 psi, from 59 to 42 psi; the big mains keep it local.',
        show: { p: 39, n: 'pressure', l: 'flow', vsBase: true, at: 'J2590' },
      },
      'Shoal Creek plant down for 12 hours': {
        look: 'Lanier carries the county alone from 6 am to 6 pm. Pressure near the plants sags up to 29 psi and the Bogan Road tank drops about 13 ft.',
        show: { p: 40, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Lanier Mountain tanks out of service': {
        look: 'Three 5 MG tanks valved off, yet pressure changes under 6 psi: the plants and the other tanks cover them on an average day.',
        show: { p: 45, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Break on the 78 inch Lanier main': {
        look: 'Lanier’s water has to go round through the 54 inch interconnect: pressure near the plant falls up to 45 psi, but the county stays in water.',
        show: { p: 31, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Grayson pump station off': {
        look: 'The Grayson tanks fill but never pump back. The east side loses up to 15 psi through the day.',
        show: { p: 36, n: 'pressure', l: 'flow', vsBase: true },
      },
    },
  },
  'Downingtown.inp': {
    base: 'Average day',
    title: 'Downingtown, Pennsylvania',
    about: 'A small water system built from public data: one plant on the Brandywine, two standpipes and about 850 pipes serving the borough and its neighbours on an average 1.6 MGD day.',
    real: 'Hydrant locations (Chester County), the ground (USGS 3DEP), streets, buildings, the DEP service area, the plant and tank sites, and the average day’s demand.',
    guessed: 'Pipe sizes and ages, tank heights, pump curves and the two booster zones. It is a teaching model, not the Authority’s own.',
    lines: {
      'Average day': {
        look: 'Press play: the plant fills the Norwood Road and Boot Road standpipes overnight and the town draws them down at the morning and evening peaks.',
        show: { p: 31, n: 'pressure', l: 'flow' },
      },
      'Hot summer day (1.5x)': {
        look: 'About 2.4 MGD, right at the plant’s limit. Both plant pumps run and pressure sags 5 to 9 psi at the morning peaks.',
        show: { p: 32, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Fire at Downingtown High School West': {
        look: '3.34 cfs from one hydrant, 2 to 5 pm. Pressure at the school falls about 40 psi; a few blocks away it hardly moves.',
        show: { p: 39, n: 'pressure', l: 'flow', vsBase: true, at: 'J157' },
      },
      'Plant down for 12 hours': {
        look: 'Nothing leaves the plant from 6 am to 6 pm. The two standpipes carry the town and pressure sags up to 5 psi by late afternoon.',
        show: { p: 41, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Norwood Road tank out for painting': {
        look: 'With one standpipe gone, streets near Norwood Road lose up to 18 psi at the peaks and about a dozen junctions fall below 35 psi.',
        show: { p: 32, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Break on the 16 inch main from the plant': {
        look: 'Under 1 psi of change: the street mains carry the water round the break. That back-up path is the point.',
        show: { p: 31, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Finish replacing the old cast iron': {
        look: 'Pressure barely moves on an average day. Chlorine at the far ends holds a little better, about 0.1 mg/L on average.',
        show: { p: 63, n: 'quality', l: 'flow', vsBase: true },
      },
      'Thirsty alien at a hydrant': {
        look: 'Just for fun: a UFO drinks up to 12 cfs by Kerr Park. Nobody notices until both towers run dry, then by 6 pm only about 4% of homes have 20 psi. Shut the pipe on each side of the hydrant to trap it.',
        show: { p: 42, n: 'pressure', l: 'flow', at: 'HDNGTWN_62' },
      },
    },
  },
  'Philly.inp': {
    base: 'As built',
    title: 'Manayunk and Roxborough, Philadelphia',
    about: 'A made-up but realistic system: a river plant and standpipe in Manayunk, and a booster station that lifts water up the ridge to a Roxborough tank. Built to show every tool in the viewer.',
    real: 'Streets and building footprints (City of Philadelphia) and the ground (USGS 3DEP).',
    guessed: 'The pipes, pumps, tanks and demands. This is not the Philadelphia Water Department’s system.',
    lines: {
      'As built': { look: 'Press play: the plant fills the standpipe and the booster lifts water up the ridge to the Roxborough tank.', show: { p: 31, n: 'pressure', l: 'flow' } },
      'Booster station loses power': { look: 'The big one. The ridge loses its lift: about 325 junctions fall below 35 psi and some go negative.', show: { p: 31, n: 'pressure', l: 'flow' } },
      'Plant pump 1 out for repair': {
        look: 'The standby pump picks up on its rule, but the standpipe runs lower: pressure drops up to 11 psi at the morning peak.',
        show: { p: 32, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Fire at Roxborough High School': { look: '3.3 cfs at the school, 2 to 5 pm: pressure nearby drops about 6 psi by 5 pm.', show: { p: 41, n: 'pressure', l: 'flow', vsBase: true, at: 'J60' } },
      'Main break on the Roxborough trunk': {
        look: 'Water goes round through the 8 and 12 inch streets: pressure on the ridge drops about 5 psi at the morning peak.',
        show: { p: 32, n: 'pressure', l: 'flow', vsBase: true },
      },
      '2050 demand (+25%)': { look: 'A quarter more demand: pressure dips up to 4 psi at the peaks and the tanks still keep up.', show: { p: 32, n: 'pressure', l: 'flow', vsBase: true } },
      'Replace the 1890s cast iron': {
        look: 'Pressure hardly changes on an ordinary day. The case for it is fewer leaks and breaks, not pressure.',
        show: { p: 32, n: 'pressure', l: 'flow', vsBase: true },
      },
    },
  },
  'Drexel.inp': {
    base: 'As built',
    title: 'Drexel, Powelton Village and Mantua, Philadelphia',
    about: 'A made-up but realistic system around the Drexel campus: a river plant and standpipe, and a booster station that keeps the Mantua tank full.',
    real: 'Streets and building footprints (City of Philadelphia) and the ground (USGS 3DEP).',
    guessed: 'The pipes, pumps, tanks and demands. This is not the Philadelphia Water Department’s system.',
    lines: {
      'As built': { look: 'Press play: the plant fills the standpipe and the booster keeps the Mantua tank topped up.', show: { p: 31, n: 'pressure', l: 'flow' } },
      'Booster station loses power': {
        look: 'The Mantua tank drains instead of filling and pressure in its zone falls about 10 psi, but nobody drops below 35 psi.',
        show: { p: 41, n: 'pressure', l: 'flow', vsBase: true },
      },
      'Plant pump 1 out for repair': { look: 'The standby pump starts on its rule; pressure drops up to 8 psi at the peaks.', show: { p: 31, n: 'pressure', l: 'flow', vsBase: true } },
      'Fire at Drexel Main Building': {
        look: '3.3 cfs from 2 to 5 pm barely registers, about 2 psi: the campus grid is short and well looped.',
        show: { p: 39, n: 'pressure', l: 'flow', vsBase: true, at: 'J190' },
      },
      'Main break on the Mantua trunk': {
        look: 'No measurable change in pressure: Mantua’s 8 inch streets carry the water round the shut trunk. Watch the flows move.',
        show: { p: 31, n: 'pressure', l: 'flow', vsBase: true },
      },
      '2050 demand (+25%)': { look: 'A quarter more demand: pressure dips up to 5 psi at the peaks and the plant and tanks keep up.', show: { p: 32, n: 'pressure', l: 'flow', vsBase: true } },
      'Replace the 1890s cast iron': {
        look: 'Pressure barely moves on an ordinary day. The case for it is fewer leaks and breaks, not pressure.',
        show: { p: 30, n: 'pressure', l: 'flow', vsBase: true },
      },
    },
  },
}

/** The story for a model, when it is a showcase example whose tour is loaded (its base scenario keeps the tour's name). */
export function storyFor(modelName: string | null | undefined, baseName: string | null | undefined): ExampleStory | null {
  const s = modelName ? STORIES[modelName] : undefined
  return s && s.base === baseName ? s : null
}

export const STORY_NAMES = Object.keys(STORIES)
export const storyByName = (name: string): ExampleStory | undefined => STORIES[name]
