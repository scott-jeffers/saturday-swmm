/**
 * Which part of Simulation options is open. The page shows it; on desktop the
 * Model setup sidebar lists the parts under "Simulation options" and switches them.
 */
import { useSyncExternalStore } from 'react'
import { CalendarDays, Cpu, FileText, Grid3x3, Palette, Settings2, Thermometer, Timer, Waves } from 'lucide-react'

/** The parts of Simulation options, in order. `desktop`: not in Saturday-SWMM Online. */
export const SETTINGS_SECTIONS: { id: string; label: string; group: string; icon: typeof Settings2; desktop?: boolean; blurb: string }[] = [
  { id: 's-general', label: 'General', group: 'In the model', icon: Settings2, blurb: 'Units, infiltration and routing models, and which processes run.' },
  { id: 's-dates', label: 'Dates', group: 'In the model', icon: CalendarDays, blurb: 'When the run starts, when reporting starts and when it ends.' },
  { id: 's-steps', label: 'Time steps', group: 'In the model', icon: Timer, blurb: 'How often SWMM computes runoff and routing, and reports results.' },
  { id: 's-dynwave', label: 'Dynamic wave', group: 'In the model', icon: Waves, blurb: 'Solver settings for Dynamic wave routing.' },
  { id: 's-report', label: 'Reporting and files', group: 'In the model', icon: FileText, blurb: 'What the text report lists, and hotstart or interface files.' },
  { id: 's-climate', label: 'Climate', group: 'In the model', icon: Thermometer, blurb: 'Temperature, evaporation, wind and snowmelt.' },
  { id: 's-engine', label: 'Engine', group: 'Engine and 2D', icon: Cpu, desktop: true, blurb: 'Which engine runs the model.' },
  { id: 's-2d', label: '2D solver', group: 'Engine and 2D', icon: Grid3x3, desktop: true, blurb: 'Written to [2D_OPTIONS]. Does not rebuild the mesh.' },
  { id: 's-bc', label: '2D boundaries', group: 'Engine and 2D', icon: Grid3x3, desktop: true, blurb: 'Where water can leave the 2D surface.' },
  { id: 's-mesh', label: '2D meshing', group: 'Engine and 2D', icon: Grid3x3, desktop: true, blurb: 'How the surface mesh is built, with HydroCouple MeshKit. Draw the mesh area on the Map.' },
  { id: 's-app', label: 'Preferences', group: 'App', icon: Palette, blurb: 'Theme, language, subcatchment flow length and what the map shows while a run goes.' },
]


let current = ''
const subs = new Set<() => void>()

export function setSettingsSection(id: string) {
  if (id === current) return
  current = id
  subs.forEach((f) => f())
}
export const getSettingsSection = () => current
export function useSettingsSection(): string {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => current,
  )
}
