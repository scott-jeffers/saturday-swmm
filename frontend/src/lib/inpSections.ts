/** SWMM .inp sections: plain names, one-line descriptions, icons and the groups the INP text page lists them in. */

import {
  Activity, ArrowDownToLine, ArrowRightFromLine, CalendarClock, CalendarDays, CalendarRange, ChartLine, Circle, CircleDashed, CircleDot,
  Clock, CloudRain, Crosshair, Cylinder, Droplets, Fan, FileBox, FileText, Filter, FlaskConical, Gauge, Grid2x2, Grid3x3, Hash, Hexagon,
  Image, LandPlot, Layers, LayoutGrid, LineChart, ListChecks, LogIn, LogOut, Map as MapIcon, MapPin, MapPinned, Mountain, Route, Shapes, Sigma,
  SlidersHorizontal, Snowflake, Spline, Split, Sprout, SunDim, Tag, Tags, Thermometer, TrendingDown, TrendingUp, Type, Waves, Waypoints,
  type LucideIcon,
} from 'lucide-react'

export const SECTION_INFO: Record<string, string> = {
  TITLE: 'Free text describing the model.',
  OPTIONS: 'Analysis options: units, routing method, dates and time steps.',
  REPORT: 'What goes into the text report.',
  FILES: 'Interface files to use or save (hotstart, rainfall, runoff).',
  EVAPORATION: 'How evaporation rates are supplied.',
  TEMPERATURE: 'Air temperature, wind speed and snowmelt data.',
  ADJUSTMENTS: 'Monthly adjustments to temperature, evaporation, rain and conductivity.',
  RAINGAGES: 'Rain gages and the rainfall time series or file each one reads.',
  SUBCATCHMENTS: 'Subcatchment area, width, slope, imperviousness and outlet.',
  SUBAREAS: 'Roughness and depression storage of the pervious and impervious parts.',
  INFILTRATION: 'Infiltration parameters for each subcatchment.',
  LID_CONTROLS: 'Low-impact development designs (rain gardens, permeable paving…).',
  LID_USAGE: 'Where LID controls are placed and how much area they take.',
  LID_NODES: 'Storage nodes that carry a layered LID design (OpenSWMM 6).',
  LID_NODE_OUTLETS: 'Which LID layer each link at a storage-node LID connects to (OpenSWMM 6).',
  LID_LAYER_TREATMENT: 'Pollutant removal and decay in each layer of a storage-node LID (OpenSWMM 6).',
  LID_RICHARDS: 'Richards 1D flow and van Genuchten retention for storage-node LID layers (OpenSWMM 6).',
  AQUIFERS: 'Groundwater aquifer properties.',
  GROUNDWATER: 'Which aquifer sits under each subcatchment.',
  GWF: 'Custom groundwater flow equations.',
  SNOWPACKS: 'Snow accumulation and melt parameters.',
  JUNCTIONS: 'Manholes and other junction nodes.',
  OUTFALLS: 'Where water leaves the system, and the boundary condition there.',
  DIVIDERS: 'Nodes that split flow between two links.',
  STORAGE: 'Ponds, tanks and other storage nodes with their depth–area relation.',
  CONDUITS: 'Pipes and channels between nodes.',
  PUMPS: 'Pumps and the curve each one follows.',
  ORIFICES: 'Orifices between nodes.',
  WEIRS: 'Weirs between nodes.',
  OUTLETS: 'Outlets whose flow follows a rating curve or formula.',
  XSECTIONS: 'Cross-section shape and size of every link.',
  TRANSECTS: 'Irregular channel cross-sections.',
  STREETS: 'Street cross-sections for dual-drainage models.',
  INLETS: 'Street inlet designs.',
  INLET_USAGE: 'Where inlets are placed.',
  LOSSES: 'Entrance, exit and average losses, and flap gates, per conduit.',
  CONTROLS: 'Rules that operate pumps, orifices and weirs.',
  INFLOWS: 'External time-series inflows at nodes.',
  DWF: 'Dry-weather (base) flow at nodes.',
  RDII: 'Rainfall-dependent infiltration and inflow at nodes.',
  HYDROGRAPHS: 'Unit hydrographs used by RDII.',
  POLLUTANTS: 'Pollutants to simulate.',
  LANDUSES: 'Land uses and street sweeping.',
  COVERAGES: 'Share of each subcatchment per land use.',
  LOADINGS: 'Initial pollutant buildup.',
  BUILDUP: 'How pollutants build up on each land use.',
  WASHOFF: 'How pollutants wash off each land use.',
  TREATMENT: 'Pollutant removal at nodes.',
  CURVES: 'Curves used by pumps, storage, rating and tidal boundaries.',
  TIMESERIES: 'Time series of rainfall, inflows and other values.',
  PATTERNS: 'Monthly, daily and hourly patterns for dry-weather flow.',
  '2D_OPTIONS': 'Options of the 2D surface: solver, rainfall on the mesh, infiltration and groundwater switches, results file.',
  '2D_MESH_FILE': 'The file holding the 2D mesh: vertices, cells, node links and edge conditions.',
  '2D_INFILTRATION_OPTIONS': 'How often the ground under the mesh is updated.',
  '2D_INFILTRATION_DEFAULTS': 'Infiltration method per cell tag. Cells over a 2D aquifer skip these rows: the aquifer sets their intake.',
  '2D_INFILTRATION': 'Infiltration overrides for single cells.',
  '2D_AQUIFER_OPTIONS': 'Groundwater under the mesh (OpenSWMM 6): soil law, unsaturated-zone closure, clock and conduit seepage.',
  '2D_AQUIFER': 'Groundwater under the mesh: soil conductivity, depth to the aquifer bottom, porosity and starting water table, for the whole mesh, a cell tag or one cell.',
  '2D_AQUIFER_NODE': 'Nodes (creeks, pipes, ponds) that trade water with the aquifer beneath them, through a bed of given conductivity and thickness.',
  '2D_AQUIFER_LINKS': 'Per-conduit seepage between a conduit and the aquifer it crosses.',
  '2D_AQUIFER_BOUNDARIES': 'Fixed groundwater head or flow on outer edges of the mesh aquifer. Edges not listed are no-flow.',
}
export const PRETTY: Record<string, string> = {
  DWF: 'Dry-weather flow',
  RDII: 'RDII',
  GWF: 'Groundwater flow',
  LID_CONTROLS: 'LID controls',
  LID_USAGE: 'LID usage',
  LID_NODES: 'LID storage nodes',
  LID_NODE_OUTLETS: 'LID node outlets',
  LID_LAYER_TREATMENT: 'LID layer treatment',
  LID_RICHARDS: 'LID Richards flow',
  XSECTIONS: 'Cross-sections',
  TIMESERIES: 'Time series',
  RAINGAGES: 'Rain gauges',
  INLET_USAGE: 'Inlet usage',
  '2D_OPTIONS': '2D options',
  '2D_MESH_FILE': '2D mesh file',
  '2D_INFILTRATION_OPTIONS': '2D infiltration options',
  '2D_INFILTRATION_DEFAULTS': '2D infiltration by tag',
  '2D_INFILTRATION': '2D infiltration by cell',
  '2D_AQUIFER_OPTIONS': '2D aquifer options',
  '2D_AQUIFER': '2D aquifer soil',
  '2D_AQUIFER_NODE': '2D aquifer node exchange',
  '2D_AQUIFER_LINKS': '2D aquifer conduit seepage',
  '2D_AQUIFER_BOUNDARIES': '2D aquifer boundaries',
}

/** The engine's 2D surface and groundwater sections (OpenSWMM 6), in a sensible reading order. */
const TWO_D_ORDER = [
  '2D_OPTIONS', '2D_MESH_FILE', '2D_INFILTRATION_OPTIONS', '2D_INFILTRATION_DEFAULTS', '2D_INFILTRATION',
  '2D_AQUIFER_OPTIONS', '2D_AQUIFER', '2D_AQUIFER_NODE', '2D_AQUIFER_LINKS', '2D_AQUIFER_BOUNDARIES',
]
export const isTwoDSection = (n: string) => n.startsWith('2D_') || n.startsWith('GW_')
export const twoDOrder = (n: string) => {
  const i = TWO_D_ORDER.indexOf(n)
  return i < 0 ? TWO_D_ORDER.length : i
}
export const prettySection = (n: string) => PRETTY[n] ?? n.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())

export const GROUPS: [string, string[]][] = [
  ['Simulation', ['TITLE', 'OPTIONS', 'REPORT', 'FILES', 'EVAPORATION', 'TEMPERATURE', 'ADJUSTMENTS']],
  ['Hydrology', ['RAINGAGES', 'SUBCATCHMENTS', 'SUBAREAS', 'INFILTRATION', 'LID_CONTROLS', 'LID_USAGE', 'LID_NODES', 'LID_NODE_OUTLETS', 'LID_LAYER_TREATMENT', 'LID_RICHARDS', 'AQUIFERS', 'GROUNDWATER', 'GWF', 'SNOWPACKS']],
  ['Hydraulics', ['JUNCTIONS', 'OUTFALLS', 'DIVIDERS', 'STORAGE', 'CONDUITS', 'PUMPS', 'ORIFICES', 'WEIRS', 'OUTLETS', 'XSECTIONS', 'TRANSECTS', 'STREETS', 'INLETS', 'INLET_USAGE', 'LOSSES', 'CONTROLS']],
  ['Inflows', ['INFLOWS', 'DWF', 'RDII', 'HYDROGRAPHS']],
  ['Water quality', ['POLLUTANTS', 'LANDUSES', 'COVERAGES', 'LOADINGS', 'BUILDUP', 'WASHOFF', 'TREATMENT']],
  ['Curves & series', ['CURVES', 'TIMESERIES', 'PATTERNS']],
  ['Map', ['MAP', 'COORDINATES', 'VERTICES', 'POLYGONS', 'SYMBOLS', 'LABELS', 'BACKDROP', 'TAGS']],
]

const ICONS: Record<string, LucideIcon> = {
  TITLE: Type, OPTIONS: SlidersHorizontal, REPORT: FileText, FILES: FileBox, EVAPORATION: SunDim, TEMPERATURE: Thermometer,
  ADJUSTMENTS: CalendarRange, EVENTS: CalendarClock,
  RAINGAGES: Gauge, SUBCATCHMENTS: Shapes, SUBAREAS: LayoutGrid, INFILTRATION: ArrowDownToLine, LID_CONTROLS: Sprout, LID_USAGE: MapPin, LID_NODES: Cylinder, LID_NODE_OUTLETS: ArrowRightFromLine, LID_LAYER_TREATMENT: Filter, LID_RICHARDS: Droplets,
  AQUIFERS: Layers, GROUNDWATER: Droplets, GWF: Sigma, SNOWPACKS: Snowflake,
  JUNCTIONS: Circle, OUTFALLS: LogOut, DIVIDERS: Split, STORAGE: Cylinder, CONDUITS: Spline, PUMPS: Fan, ORIFICES: CircleDot, WEIRS: Waves,
  OUTLETS: ArrowRightFromLine, XSECTIONS: CircleDashed, TRANSECTS: Activity, STREETS: Route, INLETS: Grid2x2, INLET_USAGE: MapPinned,
  LOSSES: TrendingDown, CONTROLS: ListChecks,
  INFLOWS: LogIn, DWF: Clock, RDII: CloudRain, HYDROGRAPHS: LineChart,
  POLLUTANTS: FlaskConical, LANDUSES: LandPlot, COVERAGES: Grid3x3, LOADINGS: Layers, BUILDUP: TrendingUp, WASHOFF: Waves, TREATMENT: Filter,
  CURVES: Spline, TIMESERIES: ChartLine, PATTERNS: CalendarDays,
  '2D_OPTIONS': SlidersHorizontal, '2D_MESH_FILE': Grid3x3, '2D_INFILTRATION_OPTIONS': ArrowDownToLine, '2D_INFILTRATION_DEFAULTS': ArrowDownToLine,
  '2D_INFILTRATION': ArrowDownToLine, '2D_AQUIFER_OPTIONS': SlidersHorizontal, '2D_AQUIFER': Layers, '2D_AQUIFER_NODE': Droplets,
  '2D_AQUIFER_LINKS': Spline, '2D_AQUIFER_BOUNDARIES': Hexagon,
  MAP: MapIcon, COORDINATES: Crosshair, VERTICES: Waypoints, POLYGONS: Hexagon, SYMBOLS: MapPin, LABELS: Tag, BACKDROP: Image, TAGS: Tags, PROFILES: Mountain,
}

/** The icon for a section in the INP text page's list. */
export const sectionIcon = (n: string): LucideIcon => ICONS[n] ?? Hash
