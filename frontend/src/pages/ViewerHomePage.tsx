/**
 * Start page of the browser viewer: drop a model and its results, or open an
 * example, to edit and run it here. Files stay in this browser (see DataUse).
 */

import { openNewModel } from '../lib/newModel'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, FileText, FolderOpen, LibraryBig, Lock, Sparkles, Upload, X, GitPullRequest } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react'
import { api } from '../api/client'
import { cn } from '../lib/cn'
import { getPref, setPref } from '../lib/prefs'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { EPANET_EXAMPLES, EPANET_PATH, handOffEpanetExample } from '../epanet/entry'
import { Button, useToast } from '../components/ui'
import { DOWNLOAD_URL } from '../lib/mode'
import { closeProject, getProject, subscribe } from '../viewer/store'
import { isExample, openExample as openExampleFiles, PAIRS, type ExampleKey } from '../viewer/examples'
import { openGitHubDialog } from '../lib/githubProject'
import { useViewerOpen } from '../hooks/useViewerOpen'
import { InstallCard } from '../components/AppInstall'
import { DataUseShort, INDEPENDENCE } from '../components/DataUse'
import { onLaunchFiles, takeLaunchFiles, updateIfIdle } from '../lib/pwa'

/** The example cards: a picture of each network (examples/thumbs, drawn from its .inp) and what's in it. */
const EXAMPLE_CARDS: { key: ExampleKey; thumb: string; title: string; place: string; size: string; about: string; tags: string[] }[] = [
  {
    key: 'nlr', thumb: 'northern-liberties-roofs', title: 'Blue/green roofs in Northern Liberties', place: 'Philadelphia, United States', size: 'About 33 MB',
    about: 'A low corner of Philadelphia that floods in cloudbursts, with 117 large roofs as they are today, as green roofs, and as blue/green roofs that hold water in a storage layer. Nine runs: each kind of roof in the 2-, 10- and 100-year storm. In the 10-year storm the storage layer cuts the water on the ground by more than half. Pick a scenario and a storm at the top (the model’s own rainfall is the 10-year), then press play. The streets are meshed from the city’s curb lines, with its 306 inlets. The buildings, streets, inlets and lidar ground are real; the sewers are assumed.',
    tags: ['2D surface mesh', 'Roads of quads', 'Street flooding', 'Blue/green roofs', '9 runs to compare', 'Assumed sewers', 'OpenSWMM 6'],
  },
  {
    key: 'exr', thumb: 'exton-roads', title: 'Exton streets and creeks', place: 'Exton, Pennsylvania, United States', size: 'About 51 MB',
    about: 'Downtown Exton with 4.4 miles of street meshed from curb to curb, Valley Creek and Lionville Run as river channels, and the storm sewers below, in a 10-year storm. It opens on the newest street mesh, where the bigger street’s quads run straight through each corner and the side street’s run into them. Three more runs to compare: open corners, corners with the curbs carried around, and rain straight to the sewers. Pick a scenario at the top and zoom in to an intersection to compare the meshes. The creeks do the flooding: water on the streets is mostly under an inch deep, so it hardly shows in the depth colors.',
    tags: ['Roads of quads', 'River channels of quads', 'Quads through corners', 'Rain on the streets', '2D surface mesh', '4 runs to compare', 'OpenSWMM 6'],
  },
  {
    key: 'bwi', thumb: 'brandywine-ida', title: 'Brandywine Creek in Hurricane Ida', place: 'Downingtown, Pennsylvania, United States', size: 'About 3 MB',
    about: 'Ida’s record flood down nearly two miles of the East Branch Brandywine Creek on 1 September 2021, 21,000 cfs at the USGS gauge below Downingtown. The creek is a river channel: quadrilateral cells that follow its banks, with their own Manning’s n and a bed cut 4 ft below the lidar water surface, inside a 15,000-cell USGS lidar surface. Press play to watch it leave its banks, or open Spill to follow a made-up spill down the channel.',
    tags: ['River channel of quads', '2D surface mesh', 'Gauged inflow', 'Spill tracking', 'Lidar terrain', 'OpenSWMM 6'],
  },
  {
    key: 'ahv', thumb: 'asheville-helene', title: 'Hurricane Helene in Asheville', place: 'Asheville, North Carolina, United States', size: 'About 40 MB',
    about: 'The French Broad and the Swannanoa on 27 September 2024, the worst flood in Asheville’s records, on a 185,000-cell lidar surface from Bent Creek through Biltmore Village and the River Arts District to Woodfin. The rivers come in from the USGS gauges, radar rain falls on the surface and on 66 hillside subcatchments around it, and the peaks are checked against the river gauges. Flip on the post-storm aerial photo to compare.',
    tags: ['2D surface mesh', 'Rain on the mesh', 'Gauged inflows', 'Checked against river gauges', 'Post-storm aerials', 'OpenSWMM 6'],
  },
  {
    key: 'lid', thumb: 'lid', title: 'LID sample', place: 'Philadelphia, United States', size: 'Under 1 MB',
    about: 'A small storm sewer with seven kinds of green infrastructure, run with and without them.',
    tags: ['7 pipes', 'LID controls', '2 runs to compare'],
  },
  {
    key: 'drexel', thumb: 'drexel', title: 'Drexel campus', place: 'Philadelphia, United States', size: 'About 6 MB',
    about: '97 Drexel University parcels with and without green roofs, permeable pavement and bioretention, on assumed pipes.',
    tags: ['114 links', 'LID controls', '2 runs to compare', 'GIS layers'],
  },
  {
    key: 'phl', thumb: 'philly-sanitary', title: 'Northeast Philadelphia sewers', place: 'Philadelphia, United States', size: 'About 20 MB',
    about: 'A separate sanitary system from Bustleton’s streets to the Northeast treatment plant: 144,000 people, dry-weather flow, RDII, pump stations, an equalization basin and control rules.',
    tags: ['780 links', 'Pumps, storage, rules', 'Dry-weather flow, RDII', '2 runs to compare'],
  },
  {
    key: 'ext', thumb: 'exton', title: 'Downtown Exton stormwater', place: 'Exton, Pennsylvania, United States', size: 'About 30 MB',
    about: 'The 8.4-square-mile Valley Creek watershed above downtown, built from public GIS: the township’s real storm sewers, lidar-traced catchments, creek sections and swales, culverts that overtop the roads, 47 detention basins, NLCD and SSURGO. Peaks checked against USGS StreamStats.',
    tags: ['1,800+ links', 'Built from public GIS', 'Checked against USGS', 'Live GIS layers', '2 runs to compare'],
  },
  {
    key: 'ext2d', thumb: 'exton-2d', title: 'Downtown Exton 2D flood', place: 'Exton, Pennsylvania, United States', size: 'About 18 MB',
    about: 'The Exton model with an 11,000-cell MeshKit street and floodplain surface on 2024 USGS lidar. In a 100-year cloudburst Valley Creek leaves its banks through downtown and Lionville Run ponds behind Lincoln Highway. A second run widens the creek channels, and the flooded area drops by more than half.',
    tags: ['2D surface mesh', 'Creek floodplain flooding', 'Lidar terrain', 'OpenSWMM 6', '2 runs to compare'],
  },
  {
    key: 'vc', thumb: 'valley-creek', title: 'Valley Creek 1D-2D flood', place: 'Exton to Downingtown, Pennsylvania, United States', size: 'About 31 MB',
    about: 'The whole 20.6-square-mile Valley Creek watershed in one model: all 2,460 of the county’s published storm pipes (sizes and depths estimated), road culverts and 97 detention basins in 1D, with every creek and swale running on a 130,000-cell MeshKit surface that is finest along Valley Creek. Watch a 100-year 1-hour cloudburst flood the streets, surcharge the pipes and run down the creek to Downingtown.',
    tags: ['Whole watershed', 'All county pipes', 'Creeks in 2D', '2D surface mesh', 'Lidar terrain', 'OpenSWMM 6'],
  },
  {
    key: 'vcs', thumb: 'valley-creek-spill', title: 'Valley Creek tanker spill', place: 'Exton, Pennsylvania, United States', size: 'About 41 MB',
    about: 'A made-up accident on the Valley Creek 1D-2D model. A quarter of an hour into a 100-year cloudburst, a tanker overturns on Lincoln Highway in downtown Exton and its load pours into the creek. Press play to follow 1,000 particles of it down the flooding valley and through the road culverts. A third end up held in a detention basin and a culvert, most of the rest pool where the creek backs up above the US 30 bypass, and the first few slip through by 5 pm.',
    tags: ['Spill tracking', 'Particles on the 2D surface', 'Through culverts in 1D', 'Whole watershed', 'OpenSWMM 6'],
  },
  {
    key: 'phr', thumb: 'philly-rivers', title: 'Philadelphia’s two rivers', place: 'Philadelphia, United States', size: 'About 12 MB',
    about: 'The Delaware from the airport to Torresdale and the Schuylkill from its mouth to Manayunk on a spring tide, built for looks: real channel depths from USGS topobathy, the Philadelphia tide gauge and the Penn’s Landing tidal flow. Press play to watch the flood run up through the whole city, turn at high water and ebb back out, while the Schuylkill pours over the Fairmount Dam.',
    tags: ['2D surface mesh', 'Tidal rivers', 'Water look', 'MeshKit mesh', 'OpenSWMM 6'],
  },
  {
    key: 'phc', thumb: 'philly-citywide', title: 'All of Philadelphia', place: 'Philadelphia, United States', size: 'About 45 MB',
    about: 'The whole 135-square-mile city in one model. Sewers run under its streets in every PWD sewershed to the real outfalls, and the subcatchments are its city blocks grouped around each sewer, with roofs from 546,000 building footprints. Interceptors carry flow to the three plants, with pumps, control rules and 7,700 green stormwater sites. The five creeks and 66 miles of smaller streams run on a fine 2D surface of every street and both tidal rivers.',
    tags: ['Whole city', 'Sewers under every street', 'Creeks and streams in 2D', 'Pumps and control rules', 'Storage-node LIDs', 'OpenSWMM 6'],
  },
  {
    key: 'tpa', thumb: 'tampa-bay-piney-point', title: 'Piney Point release in Tampa Bay', place: 'Tampa Bay, Florida, United States', size: 'About 27 MB',
    about: 'In spring 2021, 28 million ft³ of wastewater from the Piney Point phosphate stacks were pumped into Tampa Bay at Port Manatee. Here the whole bay and 30 km of the Gulf run on the real April tides, a 48,000-cell surface from NOAA topobathy, carrying the release as a pollutant. Press play to watch it spread up the bay and out past the Skyway on every ebb, on a log scale from undiluted down to one part in a million.',
    tags: ['2D surface mesh', 'Water quality on the mesh', 'Tidal boundary', 'Whole bay', 'OpenSWMM 6'],
  },
  {
    key: 'nfk', thumb: 'norfolk-coastal', title: 'Norfolk coastal flooding', place: 'Norfolk, Virginia, United States', size: 'About 16 MB',
    about: 'The Hague and Ghent on a 24,000-cell lidar surface, with the city’s real storm sewers and the Sewells Point tide. Watch the 2024 king tide push up through the drains, Ophelia’s surge meet 4 inches of rain, and what check valves, a tide gate and 2050 and 2100 sea levels change.',
    tags: ['2D surface mesh', 'Tidal boundary', 'Sea level rise', '6 runs to compare', 'OpenSWMM 6'],
  },
  {
    key: 'grt', thumb: 'graettinger-2d', title: 'Graettinger, Iowa: a prairie town in a 100-year downpour', place: 'Graettinger, Iowa, United States', size: 'About 27 MB',
    about: 'Street storm sewers inferred under every town street, on a USGS 3DEP lidar surface. NOAA Atlas 14 6-hour storms (2-, 10-, 100- and 500-year) fall as rain on the 2D surface, plus a run with every pipe 1.5 times larger. Built live for a demo: the sewers are assumed, not the city’s.',
    tags: ['2D surface mesh', 'Rain on grid', 'Lidar terrain', 'Assumed sewers', '5 runs to compare', 'OpenSWMM 6'],
  },
  {
    key: 'gw', thumb: 'exton-groundwater', title: 'Valley Creek groundwater', place: 'Exton, Pennsylvania, United States', size: 'About 21 MB',
    about: 'The Exton valley floor with OpenSWMM 6’s aquifer under the 2D surface. In a 2-year storm rain soaks in, the water table rises, comes back up where it reaches the ground and feeds the creeks for a day after. Colour the map by depth to water table or water table rise.',
    tags: ['2D surface mesh', 'Groundwater under the mesh', 'Lidar terrain', 'OpenSWMM 6'],
  },
  {
    key: '1d', thumb: 'bellinge', title: 'Bellinge', place: 'Odense, Denmark', size: 'About 22 MB',
    about: 'A real suburban network of about 1,000 pipes and 700 subcatchments, with results from a 24-hour EPA SWMM 5 run.',
    tags: ['1,044 links', 'Pumps, weirs, storage', 'Results'],
  },
  {
    key: 'bss', thumb: 'bellinge-streets', title: 'Bellinge streets and streams', place: 'Odense, Denmark', size: 'About 28 MB',
    about: 'The Bellinge sewers under 20 miles of street, meshed curb to curb from surveyed street edges and lidar. Each street is a strip of quads, side streets run into main streets, and the Lettebæk’s quads run into the Odense River’s. It opens on the Copenhagen cloudburst of 2011, 5.3 inches in two hours: the sewers back up, and the water comes out of the manholes, follows the gutters and fills the low spots. A demonstration, not calibrated.',
    tags: ['2D surface mesh', 'Streets with curbs', 'River and stream channels', 'Lidar terrain', '3 storms to compare', 'OpenSWMM 6'],
  },
  {
    key: '2d', thumb: 'bellinge-2d', title: 'Bellinge 2D flood', place: 'Odense, Denmark', size: 'About 14 MB',
    about: 'The same network with a 156,000-cell street surface mesh and flood depths from an OpenSWMM 6 run of the 29 June 2012 storm.',
    tags: ['2D surface mesh', 'Street flooding', 'OpenSWMM 6'],
  },
  {
    key: 'bgr', thumb: 'blue-green-roof', title: 'Blue-green roofs vs green roofs', place: 'Synthetic city block', size: 'About 4 MB',
    about: 'Three identical streets over an undersized sewer in the 100-year 24-hour storm: conventional roofs, green roofs and blue-green roofs with smart outlets. Play it to watch the first two streets flood. Click the square in the middle of a roof, then its LID tab, to watch the roof’s layers fill and drain.',
    tags: ['2D street flooding', 'Storage-node LIDs', 'Smart outlets', 'Roof layers over time', 'OpenSWMM 6'],
  },
  {
    key: 'tour', thumb: 'tools-tour', title: 'Tools tour', place: 'Philadelphia, United States', size: 'About 12 MB',
    about: 'The Drexel campus sewers set up to show the analysis tools: four undersized pipes for Design checks → Fix, a pipe that goes unstable for Runs → Problems, the 2-, 10- and 100-year storms for Runs → Worst case, a synthetic rain year for Results → Statistics (pick the Rain year run), and proposed manholes and pipes to add from Map → Layers.',
    tags: ['Design checks', 'Worst case', 'Statistics', 'Add a GIS layer', '4 runs'],
  },
  {
    key: 'slid', thumb: 'storage-lid', title: 'Bioretention cell on a storage node', place: 'Synthetic site', size: 'Under 1 MB',
    about: 'A parking lot and roof draining to one bioretention cell, modelled as a storage node with ponding, media, stone and a seeping bottom. A smart underdrain valve holds water for 30 hours; compare it with a passive underdrain and a plain detention pond.',
    tags: ['Storage-node LID', 'Control rules', '3 runs to compare', 'OpenSWMM 6'],
  },
  {
    key: 'gr', thumb: 'green-roof', title: 'Green roof: Richards 1D vs layered', place: 'Synthetic site', size: 'Under 1 MB',
    about: 'An extensive green roof on a storage node, next to a bare roof, run with OpenSWMM 6’s new Richards 1D soil physics and with the layered model SWMM 5 uses.',
    tags: ['Storage-node LID', 'Richards 1D', '2 runs to compare', 'OpenSWMM 6'],
  },
]


/** Chips over the examples: what kind of model to show. */
const EXAMPLE_FILTERS: { id: string; label: string; test: (tags: string[]) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: '2d', label: '2D flooding', test: (t) => t.some((x) => /2D/.test(x)) },
  { id: '1d', label: 'Pipe networks', test: (t) => !t.some((x) => /2D/.test(x)) },
  { id: 'coast', label: 'Tides and coasts', test: (t) => t.some((x) => /Tidal|Sea level/.test(x)) },
  { id: 'spill', label: 'Spills', test: (t) => t.some((x) => /Spill|Water quality/.test(x)) },
  { id: 'lid', label: 'Green infrastructure', test: (t) => t.some((x) => /LID|roof/i.test(x)) },
]

function fmtSize(n: number) {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`
}

export function ViewerHomePage({ onOpen }: { onOpen: (path: string | null) => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const openFiles = useViewerOpen(onOpen)
  const project = useSyncExternalStore(subscribe, getProject)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [opening, setOpening] = useState<ExampleKey | null>(null)
  const [filter, setFilter] = useState('all')
  // Which family of examples shows: SWMM (stormwater and sewers) or EPANET (water distribution).
  const [family, setFamily] = useState<'swmm' | 'epanet'>(() => (getPref('examples-family', 'swmm') === 'epanet' ? 'epanet' : 'swmm'))
  const pickFamily = (f: 'swmm' | 'epanet') => {
    setFamily(f)
    setFilter('all')
    setPref('examples-family', f)
  }
  const input = useRef<HTMLInputElement>(null)

  // A model kept from an earlier visit counts as open, so the map and every page work straight away.
  useEffect(() => {
    if (project) onOpen('browser')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(project)])

  const take = (incoming: File[], crs?: string) => openFiles(incoming, crs, setBusy)

  // Back at the start page with nothing open: a waiting update goes in now.
  useEffect(() => {
    if (!project) updateIfIdle()
  }, [project])

  // Files the installed app was asked to open (double-click an .inp, Open with).
  const takeRef = useRef(take)
  takeRef.current = take
  useEffect(() => {
    const open = () => {
      const files = takeLaunchFiles()
      if (files.length) void takeRef.current(files)
    }
    open()
    return onLaunchFiles(open)
  }, [])
  const [search, setSearch] = useSearchParams()

  const openExample = async (kind: ExampleKey): Promise<boolean> => {
    setBusy(true)
    try {
      const ok = await openExampleFiles(kind, take, qc)
      const on = PAIRS[kind]?.opensOn
      if (ok && on) {
        await api.setActiveScenario(on)
        await qc.invalidateQueries()
      }
      return ok
    } catch (e) {
      toast({ title: 'Couldn’t open the example', description: (e as Error).message, tone: 'danger' })
      setBusy(false)
      return false
    }
  }

  // Header → Model → Examples: /?example=<kind>
  const exampleParam = search.get('example')
  useEffect(() => {
    if (!exampleParam || !isExample(exampleParam) || busy) return
    setSearch({}, { replace: true })
    void openExample(exampleParam as ExampleKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exampleParam])

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void take([...e.dataTransfer.files])
  }

  const startExample = (k: ExampleKey) => {
    setOpening(k)
    void openExample(k).finally(() => setOpening(null))
  }

  return (
    <div
      className="h-full overflow-y-auto"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setOver(false)
      }}
      onDrop={onDrop}
    >
      <div className="mx-auto max-w-6xl px-5 py-10 sm:px-6 sm:py-12">
        <h1 className="m-0 text-2xl font-semibold tracking-[-0.01em] text-fg">Edit and run a SWMM model in your browser</h1>
        <p className="mb-7 mt-2 max-w-2xl text-[13.5px] leading-relaxed text-fg-soft">
          Draw a model on a map or open your own, run 1D models with EPA SWMM 5.2 right here, and review the results,
          including 2D flooding from OpenSWMM 6. <DataUseShort />
        </p>

        <InstallCard />

        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={busy}
            onClick={openNewModel}
            className="group flex flex-col items-start gap-3 rounded-2xl border border-accent/40 bg-accent/[0.07] p-5 text-left transition-colors hover:border-accent hover:bg-accent/[0.12] disabled:opacity-60"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
              <Plus className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <span className="block text-[15px] font-semibold text-fg">New model</span>
              <span className="mt-1 block text-[12.5px] leading-relaxed text-fg-soft">
                Start empty, choose units and where it is, then draw junctions, pipes and subcatchments on the map.
              </span>
            </span>
            <span className="mt-auto inline-flex h-8 items-center rounded-md bg-accent-fill px-3 text-[12.5px] font-medium text-white group-hover:bg-accent-fill-hover">
              Create a model
            </span>
          </button>
          <div
            className={`flex flex-col items-start gap-3 rounded-2xl border-2 border-dashed p-5 transition-colors ${
              over ? 'border-accent bg-accent/10' : 'border-border-strong bg-elevated/40'
            }`}
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/[0.06] text-fg-soft">
              <Upload className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <span className="block text-[15px] font-semibold text-fg">{project ? 'Add files' : 'Open your files'}</span>
              <span className="mt-1 block text-[12.5px] leading-relaxed text-fg-soft">
                {project
                  ? 'Drop results (.rpt, .out), rain files (.dat) or a different model anywhere on this page.'
                  : <>Drop an <code>.inp</code> anywhere on this page, with the <code>.rpt</code> and <code>.out</code> from a run in EPA SWMM, OpenSWMM or another SWMM 5 program, or a saved project (.zip).</>}
              </span>
            </span>
            <span className="mt-auto flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
                <FolderOpen className="h-4 w-4" /> Choose files
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => openGitHubDialog('open')} title="A project saved to GitHub from Saturday-SWMM">
                <GitPullRequest className="h-4 w-4" /> Open from GitHub
              </Button>
            </span>
            <input
              ref={input}
              type="file"
              multiple
              accept=".inp,.rpt,.out,.zip,.ss2d,.gz,.2dm,.dat,.txt,.rain,.prn,.tsf"
              className="hidden"
              onChange={(e) => {
                void take([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-border bg-elevated/60 p-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-fg/[0.06] text-accent">
            <Sparkles className="h-5 w-5" aria-hidden />
          </span>
          <span className="min-w-[14rem] flex-1">
            <span className="block text-[14px] font-semibold text-fg">Have your AI build a model</span>
            <span className="mt-0.5 block text-[12.5px] leading-relaxed text-fg-soft">
              Say where and what to model, hand the request to Claude Code, Codex or your AI chat, and check each layer on the map before it’s built.
            </span>
          </span>
          <span className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => navigate('/ai-request')}>Fill in a request</Button>
            <Button variant="ghost" onClick={() => navigate('/ai-request?view=steps')}>See the steps</Button>
          </span>
        </div>
        <p className="m-0 mt-3 text-[12.5px] text-fg-soft">
          Have an EPANET water distribution model? <Link to={EPANET_PATH} className="text-accent hover:underline">Open it in the EPANET viewer</Link> (beta).
        </p>

        {project && (
          <section className="mt-8 rounded-xl border border-border bg-elevated/60 p-4" aria-label="Open files">
            <div className="mb-3 flex items-center justify-between gap-2">
              {project.locked ? (
                <h2 className="m-0 flex min-w-0 items-center gap-2 text-sm font-semibold text-fg">
                  <Lock className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                  <span className="truncate">{project.locked.title}</span>
                  <span className="shrink-0 rounded bg-accent/15 px-1.5 text-[10px] font-medium text-accent-soft">Private · encrypted</span>
                </h2>
              ) : (
                <h2 className="m-0 text-sm font-semibold text-fg">{project.inpName}</h2>
              )}
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    // Files saved in the browser from an earlier visit: mark the model open, then show it.
                    onOpen('browser')
                    navigate('/map')
                  }}
                >
                  Show on the map
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void closeProject().then(() => {
                      onOpen(null)
                      qc.clear()
                    })
                  }}
                >
                  <X className="h-3.5 w-3.5" /> Close
                </Button>
              </div>
            </div>
            {project.locked && (
              <div className="mb-3 rounded-lg border border-accent/30 bg-accent/[0.06] px-3 py-2 text-[12px] leading-relaxed text-fg-soft">
                <p className="m-0">
                  This model came from a private link. It was sent to this browser encrypted (AES-256) and unlocked here with the username and password you typed. Saturday-SWMM never receives the model, the results or the password, and nothing is uploaded.
                </p>
                <p className="m-0 mt-1 text-muted">
                  It stays saved in this browser only, so you can come back to it. Close removes it from this browser; open the link again to get it back.
                </p>
              </div>
            )}
            {project.results.length === 0 ? (
              <p className="m-0 text-xs text-muted">No results yet. Drop the .rpt and .out from a run to add them.</p>
            ) : (
              <ul className="m-0 list-none space-y-1 p-0 text-xs">
                {project.results.map((r, i) => (
                  <li key={r.id} className="flex items-center gap-2 text-fg-soft">
                    <FileText className="h-3.5 w-3.5 text-muted" aria-hidden />
                    <span>{[r.rptName, r.outName].filter(Boolean).join(' + ')}</span>
                    {r.outBuf && <span className="text-muted">{fmtSize(r.outBuf.byteLength)}</span>}
                    {i === 0 && <span className="rounded bg-accent/15 px-1.5 text-[10px] text-accent-soft">shown</span>}
                  </li>
                ))}
              </ul>
            )}
            {project.results.length > 1 && (
              <p className="mb-0 mt-2 text-[11px] text-muted">The newest results are shown. Compare any two under Results → Compare runs.</p>
            )}
          </section>
        )}

        <section className="mt-10" aria-labelledby="examples-h">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 id="examples-h" className="m-0 text-[15px] font-semibold text-fg">Examples</h2>
            {project && <span className="text-[11.5px] text-muted">Opening one replaces the model open now</span>}
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <span className="inline-flex rounded-lg border border-border-strong bg-elevated p-0.5" role="tablist" aria-label="Kind of model">
              {([
                ['swmm', 'SWMM', 'Stormwater and sewers'],
                ['epanet', 'EPANET', 'Water distribution'],
              ] as const).map(([id, name, sub]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={family === id}
                  onClick={() => pickFamily(id)}
                  className={cn('flex h-9 items-center gap-2 rounded-md px-3 text-[13px]', family === id ? 'bg-accent-fill text-white shadow-sm' : 'text-fg-soft hover:text-fg')}
                >
                  <span className="font-semibold">{name}</span>
                  <span className={cn('text-[12px]', family === id ? 'text-white/80' : 'text-muted')}>{sub}</span>
                </button>
              ))}
            </span>
            <span className="text-[12px] text-muted">
              {family === 'epanet' ? 'Opens in the EPANET viewer (beta). Runs with EPANET 2.3 in your browser.' : `${EXAMPLE_CARDS.length} examples`}
            </span>
          </div>
          {family === 'epanet' ? (
            <EpanetExamples filter={filter} setFilter={setFilter} onOpen={(key) => { handOffEpanetExample(key); navigate(EPANET_PATH) }} />
          ) : (
          <>
          <div role="group" aria-label="Filter the examples" className="mb-3 flex flex-wrap gap-1.5">
            {EXAMPLE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn(
                  'h-7 rounded-full border px-3 text-[12px] transition-colors',
                  filter === f.id ? 'border-accent bg-accent/10 font-medium text-accent-soft' : 'border-border bg-elevated text-fg-soft hover:border-border-strong hover:text-fg',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {EXAMPLE_CARDS.filter((x) => EXAMPLE_FILTERS.find((f) => f.id === filter)!.test(x.tags)).map((x) => (
              <li key={x.key}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => startExample(x.key)}
                  className="group flex h-full w-full flex-col overflow-hidden rounded-xl border border-border bg-elevated text-left transition-[border-color,box-shadow] hover:border-accent/60 hover:shadow-[var(--shadow-panel)] disabled:opacity-60"
                >
                  <span className="relative block aspect-[5/2] w-full overflow-hidden border-b border-border bg-[#eef2f5]">
                    <img src={`${import.meta.env.BASE_URL}examples/thumbs/${x.thumb}.svg`} alt="" className="example-thumb h-full w-full object-cover" loading="lazy" />
                    {opening === x.key && (
                      <span className="absolute inset-0 flex items-center justify-center bg-elevated/70 text-[12.5px] font-medium text-fg">Opening…</span>
                    )}
                  </span>
                  <span className="flex flex-1 flex-col p-3.5">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-[14px] font-semibold text-fg group-hover:text-accent-soft">{x.title}</span>
                      <span className="shrink-0 text-[11.5px] text-muted">{x.size}</span>
                    </span>
                    <span className="text-[11.5px] text-muted">{x.place}</span>
                    <span className="mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed text-fg-soft" title={x.about}>{x.about}</span>
                    <span className="mt-auto flex flex-wrap gap-1.5 pt-2.5">
                      {x.tags.slice(0, 3).map((t) => (
                        <span key={t} className="rounded-full bg-fg/[0.06] px-2 py-0.5 text-[11px] text-fg-soft">{t}</span>
                      ))}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="m-0 mt-2 text-[11px] text-muted">
            Bellinge data: <a className="underline hover:text-fg" href="https://doi.org/10.11583/DTU.c.5029124">Pedersen et al. (2021)</a>, CC BY 4.0.
          </p>
          </>
          )}
        </section>

        <section className="mt-6 flex flex-wrap items-center gap-4 rounded-xl border border-border bg-elevated p-4" aria-label="Model library">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fg/[0.06] text-fg-soft">
            <LibraryBig className="h-5 w-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-fg">Model library</span>
            <span className="block text-[12.5px] text-fg-soft">Search SWMM models kept on GitHub, including your own collections, and open one here.</span>
          </span>
          <Button variant="outline" onClick={() => navigate('/library')}>
            Browse the library
          </Button>
        </section>

        <section className="mt-10 grid gap-6 text-sm sm:grid-cols-2">
          <div>
            <h2 className="m-0 mb-1 text-sm font-semibold text-fg">In Saturday-SWMM Online</h2>
            <p className="m-0 text-fg-soft">
              Edit the model on the map, in tables or as text, with undo; scenarios that inherit, design storms and the
              scenario × storm run grid; run with EPA&nbsp;SWMM&nbsp;5.2; then peak results and playback, report tables,
              charts, profiles, run comparisons, saved versions, the Python console and project .zip files.
            </p>
          </div>
          <div>
            <h2 className="m-0 mb-1 text-sm font-semibold text-fg">In Saturday-SWMM Desktop</h2>
            <p className="m-0 text-fg-soft">
              2D flooding with OpenSWMM&nbsp;6, DEM and land-cover site data, Git, and models kept as files on your computer.
              Everything else works here too; what needs the desktop is shown greyed out. Free for Windows, or run it from source.{' '}
              <a href={DOWNLOAD_URL} className="text-accent-soft hover:underline">
                Get it
              </a>
            </p>
          </div>
        </section>

        <p className="m-0 mt-8 max-w-2xl text-[12px] leading-relaxed text-muted">{INDEPENDENCE}</p>
      </div>
    </div>
  )
}

/** The EPANET tab of the examples: cards that open in the EPANET viewer. */
const EPANET_FILTERS: { id: string; label: string; test: (e: (typeof EPANET_EXAMPLES)[number]) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'real', label: 'Real places', test: (e) => e.real },
  { id: 'tutorial', label: 'EPANET tutorials', test: (e) => e.key.startsWith('net') },
]

function EpanetExamples({ filter, setFilter, onOpen }: { filter: string; setFilter: (f: string) => void; onOpen: (key: string) => void }) {
  const f = EPANET_FILTERS.find((x) => x.id === filter) ?? EPANET_FILTERS[0]
  return (
    <>
      <div role="group" aria-label="Filter the EPANET examples" className="mb-3 flex flex-wrap gap-1.5">
        {EPANET_FILTERS.map((x) => (
          <button
            key={x.id}
            type="button"
            aria-pressed={f.id === x.id}
            onClick={() => setFilter(x.id)}
            className={cn(
              'h-7 rounded-full border px-3 text-[12px] transition-colors',
              f.id === x.id ? 'border-accent bg-accent/10 font-medium text-accent-soft' : 'border-border bg-elevated text-fg-soft hover:border-border-strong hover:text-fg',
            )}
          >
            {x.label}
          </button>
        ))}
      </div>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {EPANET_EXAMPLES.filter(f.test).map((x) => (
          <li key={x.key}>
            <button
              type="button"
              onClick={() => onOpen(x.key)}
              className="group flex h-full w-full flex-col overflow-hidden rounded-xl border border-border bg-elevated text-left transition-[border-color,box-shadow] hover:border-accent/60 hover:shadow-[var(--shadow-panel)]"
            >
              <span className="relative block aspect-[5/2] w-full overflow-hidden border-b border-border bg-[#eef2f5]">
                <img src={`${import.meta.env.BASE_URL}examples/thumbs/${x.thumb}.svg`} alt="" className="example-thumb h-full w-full object-cover" loading="lazy" />
              </span>
              <span className="flex flex-1 flex-col p-3.5">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-[14px] font-semibold text-fg group-hover:text-accent-soft">{x.title}</span>
                  <span className="shrink-0 text-[11.5px] text-muted">{x.size}</span>
                </span>
                <span className="text-[11.5px] text-muted">{x.place}</span>
                <span className="mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed text-fg-soft" title={x.about}>{x.about}</span>
                <span className="mt-auto flex flex-wrap gap-1.5 pt-2.5">
                  {x.tags.map((t) => (
                    <span key={t} className="rounded-full bg-fg/[0.06] px-2 py-0.5 text-[11px] text-fg-soft">{t}</span>
                  ))}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="m-0 mt-2 text-[11px] text-muted">
        Net1, Net2 and Net3 ship with EPANET (MIT licence). Exton’s water system is invented for teaching; its streets, ground and buildings are real.
      </p>
    </>
  )
}
