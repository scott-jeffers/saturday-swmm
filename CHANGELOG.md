# Changelog

All notable changes to Saturday-SWMM. Versions follow [Semantic Versioning](https://semver.org/);
the version lives in `VERSION` (see `docs/RELEASING.md`).

## [Unreleased]

**What is sent where**
- The start page and About now say exactly when a model leaves your computer (Run in NEER, Save to GitHub, or a share link) and what the public map and data services receive.
- Releases carry `hydrocouple-component.json`, a short description that the HydroCouple Registry reads.

**Credits and licenses**
- The start page, About and the website say whose software this is: an independent project, not affiliated with or endorsed by EPA, the PySWMM developers, HydroCouple or OpenSWMM.
- Removed the bundled music track, whose license wasn't confirmed. The music button now starts on Groove Salad and plays live radio only.
- OpenSWMM is credited under Apache-2.0, the license of the version shipped. It said MIT, which is right only up to 6.0.0a3.
- `NOTICE.md` lists the public data behind every example, with each publisher's terms.
- The README and website agree on engines: EPA SWMM 5.2 is the default for 1D models, OpenSWMM 6 runs 2D models, and PySWMM is used only in Desktop.

**Bellinge streets and streams**
- New 2D example: Bellinge, Denmark, with 20 miles of street meshed as strips of quads from surveyed curb lines, the Odense River and the Lettebæk as channels, and the whole Bellinge sewer network below. It has three storms to compare: a 10-year storm, a 100-year cloudburst, and the cloudburst that hit Copenhagen in 2011. The older Bellinge examples and their links are unchanged.
- Meshing a town's streets is much faster. Laying out Bellinge's 170 streets wasn't done after 10 minutes, and the whole mesh now takes about half a minute. Meshes are unchanged.
- Fixed: the link to the Bellinge article went to a different paper.

**MeshKit 0.4.2**
- 2D meshing now uses HydroCouple MeshKit 0.4.2 (was 0.4.1). Meshes are unchanged. The release fixes only MeshKit's own replace-a-mesh check for `[2D_SUBCATCHMENT_CELL_MAP]` rows, which Saturday-SWMM doesn't use.

**Kylie Saves Downingtown: a water game for all ages**
- `#/epanet?mission=water` opens a level map with eight levels on the Downingtown EPANET example, each about one part of a water system, with an easy, a medium and a hard stage: valves, water towers, pumps, pipe size, loops, firefighting, hidden leaks and fresh water. Before each stage an alien breaks something and the water crew calls Kylie, the hero. Every tap is a real EPANET run in the browser. Hardly any reading, recorded voices, and stars kept in the browser.
- `#/epanet?mission=alien` opens level 1 by itself. A UFO drinks from a fire hydrant until both water towers run dry, and you shut the valves around the hydrant to trap it. Eight scenes that get harder: more valves, emptier towers, two UFOs, a school that has to keep its water, a UFO that moves.
- The voice now speaks from the first moment: the intro and each alien visit have recorded lines, and a game opened from a link starts with a Play button, because browsers keep a page silent until the first tap.
- Kylie now tells you what to do next in one short line that changes as you play, with a Show me button that points to it. The counters and buttons have names.
- The three water tower stages now tell one story: a tower on flat ground in the park, then the same tower on higher ground, then homes too high for that tower, which need a pump at the foot of their hill.
- The tower stages show the real hills of Downingtown in 3D, from free elevation data, and a side view of the ground with the water level drawn across it: homes above the line go dry.
- The town map is far easier to read. Big pipes are bold tubes, blue with moving water or dark when empty, small streets are faint, houses no longer pile up, and the water tower stands at the top. Each stage zooms in on its problem. In the loops level the pipes you can build are drawn from end to end, and in the pipe size level squeezed pipes are threads and new ones are fat. You can tap anywhere along a pipe. The water tower stages have the same clear pipes, on the real hills.
- A Levels button is on every screen of the game. It goes back to the level map, which opens at the level you were playing.
- The Downingtown example has an eighth scenario, Thirsty alien at a hydrant.
- A link can open one scenario of an example by name: `#/epanet?ex=downingtown&open=thirsty-alien-at-a-hydrant`. Scenarios you already saved for that example are kept.

**2D options are kept**
- Fixed: saving the 2D solver settings or rebuilding the mesh erased the 2D options the app doesn't show, such as rain on the mesh, infiltration, cell closure and `COUPLING_EQUALIZE`. That could change results without a warning. They now stay as written. If you did either on a model with those options, compare its `[2D_OPTIONS]` section with an earlier copy.

**License and disclaimer**
- The first time Saturday-SWMM or its EPANET viewer opens in a browser, it shows the license (GPL-3.0 or later) and a disclaimer: no warranty, use at your own risk, have an engineer check the results. One click closes it for good. Share links open their model behind it, and models embedded in other pages don't show it. The same text is on the About page.

**Scenarios in one place**
- One Scenarios panel at the right of every page, like the EPANET viewer's. Click the scenario button at the top to open it. It lists every scenario with its flooding under the picked storm. Click one to open it.
- New scenario asks only for a name and copies the open one. A Run button runs just the ones that need it.
- Pick another scenario under Compare and the numbers for both show side by side, with the change on the map. Opening the one you compare with swaps the two. Switching storms now moves both to the new storm.
- The button at the top says which scenario is open and what it is compared with. The project has its own menu beside it.
- This replaces the long menu at the top, the Scenarios page and the Manage scenarios window. What they did (what a scenario changes, taking or keeping a parent's values, duplicate, rename, lock, make it the Base, delete) is under ⋯ beside each scenario, along with a new one-line note. The full grid is now Model setup → Scenarios and storms.
- Fixed: in the examples with storm runs, the alternatives' storm runs said "Out of date" when they were not.
- Switching scenario or storm Online is much faster. It used to start the model editor and read every scenario's model again just to show another one. Now the page switches by itself, and the editor catches up only when you edit. Scenario lists are also quicker on Desktop with big models.
- A scenario with no results under the picked storm is grey.
- Online, opening a scenario or storm that hasn't run now shows the plain model. The map used to keep the water of the one open before.
- Fixed: opening a scenario in the Exton streets example marked its finished results "Out of date".

**Have your AI build a model (Online)**
- A model request form: draw the area on a map, pick 1D, 2D or both, choose Find online, My file or Skip for each layer, check the NOAA Atlas 14 design storms, and add comments. Then hand it to Claude Code, Codex or an AI chat. Saturday-SWMM doesn't run an AI and never receives the files.
- Download starter folder packs the request, your files, a rain file for each storm, and the public data the page can fetch: terrain, land cover, soils, and streets, creeks, culverts and buildings from OpenStreetMap. Anything that didn't download is listed for the AI to look for.
- The AI sends back a project .zip. Its layers open on the map before there is a model, with a review list beside them: mark each layer as right or needing a fix, answer the AI's questions, and copy the review back.
- Step by step instructions for the whole thing, and the builder kit the AI follows in `ai-kit/` (instructions, project format, data sources, and `check_project.py`, which checks a project before it is handed over).
- Opening a project .zip now shades terrain that comes as a GeoTIFF only, and fills in what a hand-written `gis/layers.json` leaves out.

**Flags: mark what is measured and what is estimated**
- The inspector has a Flags tab for nodes, links and subcatchments. Mark where each value came from (measured, from records, estimated, or filled in because the data was missing), and the mark shows beside the value under Properties. Make flags of your own too: yes/no, a number or text.
- Select several elements to mark them all at once. Map ⋯ → Checks, cost and flags → Flags counts what is marked, colors the map by it and selects those elements. Flags are also columns in the Elements table.
- They are OpenSWMM 6's own user flags, saved in the model file under `[USER_FLAGS]` and `[USER_FLAG_VALUES]`, so other OpenSWMM programs read them. The engine keeps one value per object and flag, so the source of a field is a text flag named after it, such as `ROUGHNESS_SOURCE`. Flags never change results.
- Fixed: a model with these sections could not run with EPA SWMM 5.2 (ERROR 205). They are now left out of the copy EPA SWMM runs. EPA SWMM opened on its own still stops on them.
- Splitting, merging and deleting elements keep their flags in step, and the model check reports flags that OpenSWMM would misread.

**Roads in the 2D mesh**
- Settings → 2D meshing has a Roads section. Roads become rows of quads along the street, two cells across by default (the fewest that still give the right gutter depth, which keeps models of whole cities small; four or more can be picked for closer work), with the pavement crowned and a curb on each side, so water runs along the gutter instead of spreading over an even surface. The triangles beside a street grow quickly away from its curbs, and cells along a street are up to 40 ft long, shorter where one would fall more than 0.8 ft.
- Add them from map layers (road centerlines, with the pavement edges when a layer has them, otherwise a width) or draw a centerline on the map with the new Road tool (W). Width, cells across, curb height, crown and pavement roughness can be changed for each road.
- Where a side street meets a bigger one, the bigger street's quads run straight through and the side street's quads run into them. Where they can't (a Y, a crossing at a slant), small triangles fill the pavement, with the curbs carried around each corner. Streets read from pavement outlines run on through the wider pavement at an intersection. Corners with no room, very wide intersections with turn lanes, cul-de-sac bulbs and tight bends stay ordinary mesh. Junctions that sit in a road connect to the nearest gutter. Works in Desktop and Online, along with river channels.

**River channels that meet**
- Where one river channel runs into another, the bigger one's quads now run straight through and the side channel's quads end on its bank, as streets do at a corner. Before, the side channel had to stop short, and large triangles filled the gap and could dam it. It works for channels that meet square, at a slant, from both sides, or straight across, in Desktop and Online.
- Draw the side channel up to the other one, into it or right across it: that used to be refused as an overlap. One that stops a little short (up to three of the smallest cells) is run on to the bank, with a note in the mesh's warnings.
- The side channel's bed and banks carry on level to the main channel, through any berm or track the DEM shows between them. A side channel with a higher bed keeps its drop.
- Each channel has Join at start and Join at end. Turn one off where a levee, gate or culvert keeps the two apart.
- Two channels that make a corner end to end join too. A short hook at the end of a mapped centerline, which used to stop the mesh ("banks cross each other"), is dropped, and a bend too sharp for the channel's cells is rounded just enough to fit them.
- Two side channels almost opposite one another, and channels that meet at a very sharp angle, still leave triangles in the gap, and the mesh's warnings name them. Find USGS streams now brings each stream right into the one it joins.

**The map stays as you left it**
- Fixed: going from the map to Model setup and back rebuilt the whole map each time. That also left "Draw on the map" for river channels on the Select tool, so clicks drew nothing. On Desktop the button did not go to the map at all.

**New example: Exton streets and creeks**
- Downtown Exton with 4.4 miles of street as rows of quads, Valley Creek and Lionville Run as river channels, and the township's storm sewers below, in the 10-year, 24-hour storm. Four scenarios: rain to the sewers, and rain on the streets with open corners, curbed corners, and quads that run through the corners. It opens on the last, which has 36% fewer cells than the curbed corners.

**New example: blue/green roofs in Northern Liberties, Philadelphia**
- 173 acres around N American and Wildey streets, a low spot that floods in cloudbursts, with 117 buildings over 2,500 ft² under three kinds of roof: as they are, green roofs, and blue/green roofs with a storage layer. Each runs in the 2-, 10- and 100-year 24-hour storm, so nine runs to compare, with street flooding on a 26,000-cell lidar surface.
- The streets are strips of quads with a crown and curbs, made with the new Roads option from the city's curb lines, and the city's 306 street inlets carry water between the streets and the sewers. The roofs start each storm with their soil halfway from wilting point to field capacity and the storage empty.
- In the 10-year storm the storage layer cuts the most water on the surface at one time by 60% (129,000 to 52,000 ft³). It ends the little street flooding there is in the 2-year storm and takes off 16% in the 100-year.
- Real buildings, streets, curbs, inlet locations, ground and rainfall; every sewer is assumed, and it is a demonstration, not a design. Built by `scripts/build_northern_liberties_roofs_example.py`.

**2D results follow the storm (Desktop)**
- Fixed: with a storm from the library picked, the map kept showing the 2D flooding from the model's own rainfall. It now shows that storm's own 2D results, or none until it has run.
- Online examples can hold a scenario's run under a library storm, not only the base model's.

**MeshKit 0.4.1**
- 2D meshing now uses HydroCouple MeshKit 0.4.1 (was 0.3.3). Region and channel spacing now refines only the cells that touch the region, not its whole bounding box, so meshes come out a little coarser away from creeks (Exton at 20 to 60 ft: 74,091 triangles, was 77,039, with the same 226 manholes on vertices). MeshKit's own notes, such as "this looks like longitude and latitude", now show with the other mesh warnings. The release also fixes quad channel corners that failed with "constraint crosses another constraint" and DEM edges that gave a "nonfinite height" error.
- River channels now mesh with terrain sizing on. Before, a terrain tolerance above 0 failed on real lidar ("Mapped cell exceeds the terrain error tolerance") because the lidar shows the water, not the bed. Channel quads are now left out of the terrain check (the bed is cut in after meshing), so they keep their spacing. With tolerance 0, channel meshes are unchanged (Brandywine: the same 1,452 quads at the same places).

**MeshKit 0.3.3**
- 2D meshing now uses HydroCouple MeshKit 0.3.3 (was 0.3.2). Meshes are unchanged; the release adds groundwork for the engine's adaptive mesh refinement that Saturday-SWMM doesn't use yet.

**EPANET viewer: Gwinnett County example**
- A county-sized example on the start page's EPANET tab, built from Gwinnett County's own public GIS: about 2,000 miles of real mains (every main 12 inches and up plus the 8 and 10 inch mains that close loops, with the county's size, material and install year; pipe IDs are county facility numbers), the Lanier (150 MGD) and Shoal Creek (75 MGD) plants on Lake Lanier, nine tanks at seven real sites with their listed capacities, and 80 MGD of demand spread over 291,341 county meter locations (size and premise type only). USGS 3DEP ground.
- Assumed and labelled so: three pressure zone grades and their edges, a PRV wherever a main drops into a lower zone, tank heights, the pump-back stations at the Grayson, Rockbridge Road and Norcross ground tanks, pump curves and controls. Runs 3 days clean with chlorine.
- Opens with its own tour: 7 scenarios (a 100 MGD summer day, a fire at Collins Hill High School, Shoal Creek down for 12 hours, the Lanier Mountain tanks out, a break on the 78 inch Lanier main, the Grayson pump station off), 5 graphs, 2 profiles and the county's PRV and facility points as layers. Share link `#/epanet?ex=gwinnett`.
- At about 3 MB it loads only when its card is opened. Built by `scripts/build_gwinnett_epanet_example.py` and `scripts/build_gwinnett_showcase.ts`.

**EPANET viewer: hideable Scenarios panel, and the showcases explain themselves**
- The Scenarios panel has a close button and the same pin as the inspector. Closed, the map gets its full width back; the scenario button at the top brings it back. Comparing no longer forces it open.
- The Downingtown, Philadelphia and Drexel showcases open with an "About this model" card: what the place is, what in the model is real public data and what is guessed. It folds away and stays folded.
- Each tour scenario has one plain line on what to look at, and a Show me button that loads it, colours the map by its change from the base where that tells the story, moves the slider to the moment that matters and zooms to the spot for the fires.
- The change list, notes and how-to text fold under Details for engineers who want them. Models without a story look as before.

**EPANET viewer: example cards open the one you click**
- Fixed: on the start page's EPANET tab, only the first card (the Philadelphia showcase) opened. Any other card reopened the last model instead, so the Drexel card jumped to the Manayunk showcase.

**EPANET viewer: Drexel campus showcase example**
- A second showcase on the start page's EPANET tab: Drexel, Powelton Village and Mantua, from the towers by the Schuylkill up to Haverford Avenue. Real city streets, USGS 3DEP lidar ground and 1,800 city building footprints; the same every-tool water system, invented for teaching (the campus as a low zone on PRVs, Powelton Village as the main zone, Mantua on a booster, and a campus chiller plant behind a backflow preventer).
- Its ground is clean in the 3D view (the AWS terrain tiles have a bad strip in Roxborough, under the Manayunk showcase).
- Opens with its own tour: 7 scenarios (booster power failure, plant pump out, a fire at Drexel's Main Building, a trunk main break, 2050 demand, renewing Powelton's 1890s cast iron), 4 graphs and 2 profiles. Share link `#/epanet?ex=drexel`.
- Built by `scripts/build_drexel_epanet_example.py` and `scripts/build_drexel_showcase.ts`.

**EPANET viewer: Philadelphia showcase example**
- A new example on the start page's EPANET tab: Manayunk and Roxborough, from the Schuylkill up to Ridge Avenue. Real city street centerlines, USGS 3DEP lidar ground and 10,000 city building footprints for demand; the water system on them is invented to show every tool.
- Uses every EPANET element and option: three pressure zones, a river plant with three high-service pumps (one standby on a rule, one on clock-time controls, one rated by power only), a variable-speed booster with a lag pump, a standpipe with a throttle valve and two-compartment mixing, a bowl tank with a volume curve, PRV, PSV, FCV, TCV, GPV and PBV valves, check-valve pipes, closed zone-boundary valves, isolation valves at every intersection, an emitter, background leakage, four demand categories, energy prices, chlorine with bulk and wall decay and a booster dose, map labels.
- Opens with a tour the first time: 7 scenarios (booster power failure, plant pump out, school fire, trunk main break, 2050 demand, cast-iron renewal), 4 saved graphs, 2 profiles and the morning peak on the map. Share link `#/epanet?ex=philly`.
- Scenarios now say when they change status, controls, rules, demands, patterns and other non-element sections, instead of "no changes".
- Built by `scripts/build_philly_epanet_example.py` and `scripts/build_philly_showcase.ts`.

**EPANET viewer: Surge (water hammer)**
- Tools → Surge: what a pump losing power, a valve or pipe closing, or a hydrant opening or shutting does to pressures in the first seconds to minutes. Runs in the browser from any EPANET time (Exton's pump trip, 60 s, in about 2 s).
- The map shows the lowest or highest pressure of the surge, or plays the wave; a graph shows pressure at any clicked junction, and the pump's spin-down.
- Says which junctions fall below 0 psi or go over the pipe rating, and warns when the water column splits (vapour).
- Valve types (gate, butterfly, ball) close as real valves do: a gate valve cuts most of the flow in the last tenth of its stroke.
- Method of characteristics, started from EPANET's own heads and flows; checked against Joukowsky's a·V/g and against EPANET for slow closures.
- Try a fix: close slower (2×, 4×, 8× the time), a flywheel on the pump (3×, 10×, 30× inertia) or an air vessel at any junction. Each re-runs the same event and lines up in a table; click a row to see it on the map and graph it against the original.
- The Profile tab draws the surge envelope (highest and lowest grade along the path, every point inside each pipe) and the vapour line.
- The Report gets a Surge section: the event, its worst numbers and the fixes tried.

**Design storms: HydroCAD's SCS curves, Chicago, Bui and city storms (from Purple-Roof)**
- SCS Type I, IA, II and III 24-hr storms, and Type II and III 6-hr and 12-hr, now follow the SCS mass-curve formulas HydroCAD uses. The Type II 24-hr 5-minute peak rose from 1.37 to 1.50 in/hr per inch of rain (about 9 percent), the same as Purple-Roof and HydroCAD.
- Huff storms use the ISWS Bulletin 75 hourly tables.
- Fix: Huff Type IV (its first 6 hours) and SCS Type I 12-hr (its first hour) had cells stored as clock times that read as no rain. Both storms now have their full shape.
- New distributions: City storm (PWD Water Quality 1.7 in 9-hr, Nashville balanced 24-hr), Chicago storm from IDF coefficients, and the four Bui event storms. Chicago, Bui and the PWD storm set their own depth.
- The hyetograph draws the storm's last time step, which short storms were missing.

**EPANET viewer: Graphs stacked like SWMM's**
- Charts stack full width, one under the other, sharing the height, with the numbers table under them.
- The table says when the lowest and highest values happened ("Day 1, 7:00"), and a zoomed window reads in the same clock.

**SWMM Online: more ways to share**
- The Share dialog can leave out the view (layers, camera, run, time) for a short link that opens the model as published.
- QR code for the link, for a slide or a printed plan.
- Embed: an iframe snippet for a web page. The map opens without the app's bars, with an "Open in Saturday-SWMM" button. Old share links open as before.

**EPANET viewer: Profile opens on a useful path**
- After a run, Profile opens from the source (the reservoir, else a tank) to the junction with the lowest pressure over the whole run, so there's a profile to read straight away.
- Quick buttons beside the ends: From the source, To the tank, To the lowest pressure.
- The profile's "lowest pressure" note skips pump suction junctions, like the Report.

**SWMM: Results summary says where and when**
- Under each summary number, the element behind it: when the flooding peaks, which manhole floods most and when, which manhole and pipe stayed surcharged longest.
- A new "What happened when" list on the Summary tab: the first and last flooding peaks, the fastest flooding, the fullest storage, the biggest flow and the outfall peaks, in time order. Click one to see it on the map.

**EPANET viewer: results first in the inspector**
- Selecting an element after a run opens with a verdict in words, like SWMM's inspector: "Drops to 30 psi at Day 1, 7:00, under 35", "Ends 15 ft lower than it starts", "Runs 6 of 24 h", coloured by how bad it is.
- Under it, the numbers over the whole run with when they happened: lowest and highest pressure and the swing, tank levels, pump hours and head, peak flow and fastest water.

**SWMM: Problems tab in Results**
- Results has a Problems tab like the EPANET viewer's: flooding, manholes close to the rim, pipes over capacity, fast and slow pipes, continuity errors and engine warnings, each with a count, a hint and its elements worst first with when it peaked. Click one to see it on the map.
- Limits come in presets (Typical, New design, Existing system) or your own numbers, kept between visits.

**SWMM: Table rules and footer**
- A Where box on the Table toolbar takes a rule on any column, like `max_depth > 8` or `[Max depth] > 8`. Keep only shows just the rows that match (a chip says how many, × clears it); Select selects them.
- Results columns are tinted so they stand apart from inputs.
- A footer row gives min · mean · max of each number column over the rows shown.

**EPANET viewer: one top bar like SWMM's**
- Tabs, Model setup, scenario picker, Edit, Scenarios, Report, Share, Save and Open now sit in one bar, with the tabs underlined like SWMM's.
- The map uses the full width after a run until you select something or open a panel.
- The timeline has step back and forward buttons and reads "Day 1, 6:00", like SWMM's.

**SWMM: small fixes from the SWMM and EPANET design review**
- Elements table: report volumes (Total flood volume and others the report prints in Mgal or 1000 ft³) now show in ft³.
- Graphs opens on the ready-made System flows graph when you have results and haven't picked a graph yet.
- The system Flooding series is now called "Flooding out of the network": ponded water that returns isn't counted, which is why it can read 0 while Results shows a flood volume above the rims.

**EPANET viewer: Report**
- Report is a full run report instead of the raw engine text: a summary (lowest and highest pressure, fastest water, peak demand, each tank and pump, out of range counts, a supply and demand balance in ft³), a supply and demand chart, what happened when (tank and pump changes from the engine log), pressure and pipe tables, tanks, pumps and valves, the problems picked in Problems, a scenario compare table, and the model inputs.
- Click any row to see that element on the map at that time. Tables has min, mean and max for every element, with CSV per table or every table as one Excel file. Engine log keeps the .rpt with a filter.
- Print or PDF prints just the report. The Report button shows whenever there are results.

**EPANET viewer: Share**
- Share opens a panel: the link, Copy link, a QR code for short links, and an embed snippet (read only, without the top bar's tools).
- Choose what the link opens besides the model: this view (tab, time, colours, selection, profile, map position), scenarios (each as its changes, so the link stays small), saved graphs and problem limits, and read only (Edit a copy turns editing back on).
- A size bar shows how much of what a link can hold is used. Only new optional parts are added to links: every old link opens exactly as before.

**EPANET viewer: Save**
- A Save menu with a dot while there are changes not saved to a file, and a warning before closing the tab. Ctrl S saves (back to the same file where the browser allows, Chrome and Edge), Ctrl Shift S saves as a new .inp.
- Save the whole project: one .epanet.json file with the model, scenarios, saved graphs and profiles, problem limits and map layers; Open reads it back.
- Save this scenario as .inp, and save the results (.rpt and .out).
- Earlier versions: a copy kept in this browser on every save and every 10 minutes while editing (newest 15), each with what changed since, to restore or download.

**EPANET viewer: Model setup**
- One dialog with a sidebar: General, Hydraulics, Times, Patterns, Curves, Controls, Rules, Units and Defaults. Changes collect in a draft and the footer says what changed; Apply and run commits them as one edit (Undo takes it back).
- Patterns: drag bars or type values, paste a column from a spreadsheet, scale to average 1, duplicate, add or remove steps, make one from a CSV of readings, and see how many elements use each.
- Curves: pump, efficiency, tank volume and valve curves as a point table with a chart (the curve EPANET draws for one- and three-point pump curves), what uses each, and checks EPANET would stop on.
- Controls as rows (link, open, close or set, when a node is above or below a value, or at a time) with plain-words descriptions; Rules with a template and checks for missing IF/THEN and unknown IDs.
- Units: convert the flow units and every flow in the file with them (demands, curves, FCV settings, emitters), US to US or metric to metric.

**EPANET viewer: many species (EPANET-MSX)**
- Water quality → Many species: load a .msx chemistry, or start from chlorine reacting with organic carbon and forming THMs (it carries over the model's own starting chlorine), edit it, and run it in the browser with EPA's EPANET-MSX 2.0.
- Colour the map by any species at a time, or its highest or lowest over the run; lowest and highest junctions, a graph over time at any junction, and CSV per species. Dead ends with no water moving are grey.
- The MSX engine is its own 2.2 MB WebAssembly file, fetched only when you run species (tools/wasm/build-epanetmsx-wasm.sh).

**EPANET viewer: Scenarios**
- A scenario tree: each new scenario is a child of the one you are on and keeps its parent's changes plus its own. When a parent changes, its children show "out of date"; one click brings them up to date and keeps their own changes.
- Run all, a status dot per scenario, and tick two or more to compare them side by side in a table over the map (lowest pressure, junctions under and over the limits, fastest water, tank range, pump time on, peak demand), with Difference map for any two.
- Notes, Lock (a locked scenario can't be edited), Make base, and .inp or a link for any one scenario.

**EPANET viewer: Problems**
- Checks grouped down the side with counts: negative, low and high pressure, pressure swings, fast water, steep head loss, tanks that empty or fill to the top, pumps outside their curve, valves that can't hold their setting, EPANET warnings from the report, and hydrants short after a fire flow run.
- Limit presets (Typical service, New design, Existing system) or your own limits, kept with each model.
- A "What to look at" hint on every finding, and per check Show all on the map, CSV and Add to report.

**EPANET viewer: Graphs**
- A sidebar: New graph, Ready made (System demand and supply, Tanks and pumps, Pump curves, Pressure at selected or at the five junctions that get lowest), graphs Saved with this model, and Pinned elements.
- Two axes: tank levels on the left and pump flows on the right, or any series on either axis in a saved graph.
- Each pump on its head curve (EPANET's own curve from one design point, a power fit from three) with a dot for every report time it ran.
- While comparing scenarios, the other scenario draws dashed beside each line. Field readings (CSV or EPANET .dat) show as points on matching lines.
- Drag across any chart to zoom them all; a table gives the lowest, average and highest of each line in the window, and volumes in ft³ for flows. PNG, SVG and CSV.

**EPANET viewer: Profile**
- Via nodes: add as many stops as you like between From and To; the path goes through each in turn.
- Pumps and valves on the path are labelled with what they do to the grade (Pump PUMP1 adds 274 ft, PRV PRV2 drops 50 ft at its 73.7 psi setting).
- Strips under the chart, lined up with it: pressure at the slider time (coloured against 35 and 100 psi), pipe size, velocity and head loss.
- Saved profiles kept with the model in this browser, a Table of every node on the path, and Export as a picture (PNG or SVG, strips included) or CSV.

**EPANET viewer: ask the model**
- Tools → Ask the model a question: plain-English questions answered in the browser from the network and its results (no AI service): lowest, highest, average, total, how many; below, above, between; at 7 am or over the run; or an element's ID ("Where is the lowest pressure?", "Which pipes are faster than 3 ft/s at 7 am?", "How long are the pipes?"). What it finds is outlined on the map, with each ID a click away.

**EPANET viewer: Edit**
- Select many (drag a loop with Area, Shift or Ctrl click, or Edit together from the selection bar) and the panel edits them all: type a value to set it on every one, or +10, -5, *1.1, +10% to change each one's own. Mixed fields show their range. Tabs split a mixed selection by type.
- Lengths from the map for pipes, elevations from the ground (USGS 3DEP) for nodes, reverse links, delete many.
- A second edit bar: Bends (click a pipe to add a bend, click a bend to take it out), Reverse, Copy (beside the originals, new IDs like J5_c), Join pipes at a junction where two same-size pipes meet, and New element defaults (pipe size and C, junction demand and pattern, valve type and setting) kept in this browser.
- Delete in the edit bar works on the whole selection; one undo takes back each change.

**EPANET viewer: chlorine decay and flushing**
- Tools → Chlorine decay and flushing. Fit chlorine decay: load readings (CSV or EPANET .dat: id, hours, mg/L) and it finds the bulk rate (and the wall rate if asked) that match best, with the error curve and Use these rates; "Try with made-up readings" makes a set to see it work.
- Flushing plan: at the quietest hour, each hydrant is test-flowed at the flush rate; the plan opens the ones that scour the most new main (at or above the scour velocity, mains up to a size) first, keeping pressure up everywhere (spots already low may not get worse). Pipes are coloured by the flush that scours them; plan as CSV. Exton: 44 flushes scour 69% of main up to 12 in.

**EPANET viewer: Map**
- Show: Now, Worst or Range. Worst colours each element by its worst value over the whole run (lowest pressure, biggest flow either way); Range shows how much each value swings. The legend says which.
- Values as labels next to each node and pipe once zoomed in, and filled contours of the node colouring over the junctions.
- Right-click menu on any node or pipe: open it, add it to Graphs, start or end a profile, show it in the Table, select everything up- or downstream by the flow, pipes of the same size, edit it, or try a change in a new scenario. On the map it copies coordinates.
- Select an area (L, or Tools): drag a loop around what you want; Shift adds. Shift or Ctrl click adds or drops one element. A bar shows what's selected, with Table, Graph and Copy IDs, and the Table ticks the same rows.

**EPANET viewer: pump schedules at least cost**
- Tools → Pump schedules at least cost: pick the pumps, set a $/kWh price for each hour (a typical time-of-use day to start), a pressure to keep and the most starts a day, and it finds the on/off hours that cost least while tanks stay in range and end the day where they started (junctions already below the pressure today may not get worse). Shows cost and kWh a day before and after, a 24-hour grid per pump and tank levels; Apply writes clock-time controls (replacing that pump's old controls, undoable). Exton: $141 → $112 a day.

**EPANET viewer: Table**
- One tab per element type (Junctions, Tanks, Reservoirs, Pipes, Pumps, Valves), each with its own inputs: C and minor loss for pipes, levels for tanks, type and setting for valves, curve and speed for pumps.
- Inputs are white and editable: click a cell and type (Enter goes down, Tab across), or paste a block from a spreadsheet. Edits go into the .inp like the inspector's and the model runs again; Undo and Redo sit in the table bar (Ctrl Z).
- Results at the slider time or the lowest, highest or average over the whole run, plus each junction's pressure swing. Flow over the run is by size, either way.
- Expressions: Select where (Pressure < 35 and Elevation > 400), Keep only where, and Set a column (Roughness - 10, Base demand * 1.3) on the selected rows or all rows shown.
- A min · mean · max footer for every number column, columns you can hide (remembered), and CSV of what is shown.

**EPANET viewer: big models**
- The EPANET engine sets up big looped networks much faster: its symbolic factorization asked "are these two nodes joined?" by walking a list that grows with fill-in; a hash set answers it at once (tools/wasm/epanet-fast-factorize.py, applied at build). Same matrix, same order, byte-identical results on every example. A 50,880-pipe grid's 24-hour run went from 25 s to 9 s, and each single-hour solve (fire flow, criticality, sizing) from about 13 s to 1 s.
- Changing the time step on big models only updates the map features whose colour changes (about twice as fast on 75,000 features).
- "Running EPANET…" counts the seconds on long runs, and fire flow and criticality show the time left.

**EPANET viewer: check, simplify, export to GIS**
- Tools → Check, simplify, export to GIS. Check: unconnected nodes (with a one-click remove), nodes cut off from every tank and reservoir, very short pipes, pipes sharing both ends, odd sizes and roughness, missing or spiky elevations, stacked nodes, lengths far from the drawn length, tank levels that don't fit, pumps without a curve, and patterns or curves named but not defined; they're outlined on the map and each goes to its element.
- Simplify: merge pipes in a row through junctions without customers (same size only, or a Hazen-Williams equivalent size) and trim small dead ends (their demand moves up the branch). The preview runs both models and shows the largest pressure difference at the junctions that stay; Apply is undoable. Exton: 298 → 214 nodes, within 0.09 psi.
- Export nodes and pipes as GeoJSON or zipped shapefiles (WGS84 with .prj when the model is placed), with inputs and results over the run (lowest, mean, highest pressure; highest flow and velocity).

**EPANET viewer: pipe sizing at least cost**
- Tools → Pipe sizing at least cost: set a goal (minimum pressure at every junction, top pipe velocity, demand growth, an optional fire flow in cfs at a junction) and it finds the cheapest pipe upsizes at the busiest hour from an editable cost table ($ per ft by size; rough ductile iron prices to start). Junctions that miss the goal even with near-lossless pipes are named and left out (they need a booster or a zone change). Upsized pipes show on the map; a capital plan spreads them over years by budget, exports as CSV, and Apply writes the sizes into the model (undo puts them back).

**EPANET viewer: pressure-driven demand and leakage**
- Tools → Pressure and leakage: the run's flow balance in cfs (supplied, to customers, leaked, unmet demand), a switch to pressure-driven demand with minimum and full pressures, a leak size fitted to a target share of water lost (EPANET 2.3 [LEAKAGE] on every pipe), and a what-if that lowers PRV settings (or reservoir heads) and compares leakage and unmet demand on a copy.

**EPANET viewer: demands from customer data**
- Tools → Demands from customer data: load meter, parcel or billing points (GeoJSON, shapefile, GeoPackage, KML; parcels use their centre). Each point's use (ft³/day, cfs, billing gallons per day or month, m³/day, L/s, or a rate per point) goes to the nearest pipe's two ends (more to the nearer) or the nearest junction, within a distance you set. Replace or add to existing demands, apply growth, and set a daily pattern (a typical residential day is added if missing). Results are written in the model's flow units and shown in cfs.

**EPANET viewer: isolation valves and shutdown plans**
- Tools → Isolation valves: place them at every tee (on every leg, or every leg but the largest) or from your GIS layer of valve points (each snapped to the nearest pipe end). They're kept in the .inp's [TAGS] section, which EPANET carries along, and drawn on the map from zoom 14.
- With valves, a main break shuts what crews would actually shut: the segment between valves. The panel lists the valves to close and prints a shutdown plan (valves with check boxes, pipes shut, junctions without water). Criticality ranks every valve segment, and the panel flags a segment that holds a big share of the system.

**EPANET viewer fixes**
- Going back to Saturday-SWMM from the EPANET viewer (the header link or the browser's Back) left a blank page: the flow arrows tried to tidy up a map that was already gone. Fixed.
- The map legend folds away to a small "Legend" button, and stays folded until you open it again.

**How to get a NEER API key, as a video**
- A 37-second how-to (NEER's workspace menu › Workspace settings › API keys › New key) plays inside the Run in NEER key dialog when you click its thumbnail, and is on the Learn page under Running in NEER. The key shown in the recording is blurred. The dialog's steps now follow NEER's own menus.

**EPANET viewer: calibration**
- Tools → Calibrate to field readings: load a CSV (`ID, time, value`, optionally the variable) or an EPANET calibration file of pressures, heads, tank levels, flows (cfs) or water quality. Each place shows its mean and RMS error and a chart of the run against the readings; the map colours the places by mean error; CSV out.
- Fit roughness: scales the Hazen-Williams C of pipes under 8 in, 8 to 12 in and over 12 in (all together first, then each group) to bring the run closest to the readings, on several engines at once, then Apply (undoable). "Try with made-up readings" makes a sample from the model with smoother pipes to see it work.

**EPANET viewer: build from GIS and streets**
- Start a new model from a GIS layer of mains (GeoJSON, zipped shapefile, GeoPackage, KML, DXF) or from the streets of a place (OpenStreetMap). Line ends and shared points become junctions (snapped within 3 ft by default), the rest stay pipe bends; lengths are measured on the ground; diameter and Hazen-Williams C come from the file's fields (PVC 150, ductile iron 130, cast iron 100…) or defaults; junction elevations come from USGS 3DEP. New models get a UTM coordinate system so they sit on the map.
- Tools → Add pipes from a GIS file / Add pipes along streets in view: the same into the open model, joining its nodes. Undo takes them out.

**EPANET viewer: tanks, pumps and water age**
- Tools → Tanks, pumps and water age. Tanks: level over the run against the min and max lines, how much of the range each cycles, when it empties or fills, and whether it ends lower than it started. Pumps: hours on, starts, efficiency, average and peak kW, kWh a day and kWh per 1,000 ft³ pumped, and cost when the model has an energy price; CSV.
- Water age or the share of water from any tank or reservoir: runs a copy of the model for a chosen number of days (7 by default, your model isn't changed) and colours each junction by its last-day average. Oldest first, with junctions that have no water moving through them listed apart. Exton's 7-day age run takes about 3 s.

**EPANET viewer: main breaks and criticality**
- Main break here (pipe inspector): the pipe is shut back to the nearest tees (EPANET files have no isolation valves), the network is re-solved at the chosen hour (peak demand by default), and the map shows junctions left without water in red and below 35 psi in amber, with the demand affected in cfs.
- Tools → Criticality of every pipe: every segment between tees is broken in turn (Exton's 254 in about 5 s), the map colours each pipe by the demand its break affects, and the list ranks them most critical first with a CSV. Click a row to see that break.

**EPANET viewer: fire flow**
- Tools → Fire flow at every junction: give the flow needed (cfs) and the residual pressure (20 psi), pick the hour (peak demand by default), and every junction is tested in a few seconds (Exton's 296 in about 5 s, several engines side by side).
- Each hydrant's available flow keeps every junction at or above the residual (the hydrant flow-test relation from one static and one test solve, with tank levels and demands as at that hour). The map colours junctions short of the target in reds; the list shows the lowest first and which junction limits each, with a CSV.

**EPANET viewer: scenarios and compare**
- Scenarios: copy the model as a named scenario (2040 growth, a main break…), edit it, and switch between them from the header. Kept per model in this browser.
- Compare any two: the map colours the change (this scenario minus the other, reds down, blues up, grey within 1 psi), and a Compare panel lists what changed in the inputs (e.g. "Base demand ×1.25 at 3 junctions", "Pipe 111: initial status Open → Closed") and in the results (junctions below 35 psi, lowest pressure, negative pressures, whether a tank empties, peak demand).

**EPANET viewer: edit, save and share models**
- Edit on the map: add junctions, tanks and reservoirs (elevation from the ground where terrain is loaded), draw pipes with bends, pumps and valves, split a pipe by dropping a junction on it, drag nodes to move them, delete (with the links and every line that names them). Undo and redo (Ctrl Z, Ctrl Shift Z). EPANET re-runs after each change, in a fraction of a second.
- Edit any element's inputs in the inspector (demands shown and typed in cfs for US models), with pattern and curve pickers.
- Model setup: title, flow units, head loss formula, quality, demand multiplier and model, times, and the controls, rules, patterns and curves as text.
- Edits change only the lines they must in the .inp, so comments and sections the viewer doesn't show are kept. Save .inp downloads it; the model is also kept in this browser.
- Share: copies a link. An unedited example links to the example; anything else carries the whole model in the link (frozen link tests keep both forms working).

**EPANET viewer: the rest of the SWMM map features**
- Add a layer: web services (tiles, WMS, ArcGIS REST) and GIS files (GeoJSON, zipped shapefile, KML, GPX, GeoPackage, DXF), kept per model with show/hide, order, opacity and remove.
- 3D bridges, haze and depth blur, animated flow arrows sized by flow, and a colour editor for results (ramps, classes by natural breaks, quantile, equal or pretty, or a smooth gradient), with the classes in the legend.
- Map buttons for north, 2D/3D, the whole network and saved views (bookmarks), plus Go to a place and Record a video of the map in the Tools menu.
- The EPANET engine and page are no longer stored for offline use by the installed app, so SWMM users never download them.

**EPANET viewer: the map tools from the SWMM side**
- A Layers panel: show or hide junctions, tanks, reservoirs, pipes, pumps and valves (with counts), IDs as labels, colour by, terrain shading, 3D terrain and 3D buildings, and the same basemaps as the SWMM map (light and dark grey, streets, topo with contours, aerial, aerial with roads).
- Find by ID (Ctrl F), a Tools menu (measure distance and area, profile between two nodes, trace downstream of a node, print or export the map), and the ground elevation and coordinates under the pointer.
- New tabs: Profile (hydraulic grade against the ground along the shortest pipe path, with its lowest and highest over the run), Graphs (pin several nodes or links and compare them on one chart) and Problems (negative, low and high pressure and fast water, with limits you can change; click a row to see it on the map at its worst time).
- CSV download for the table, graphs and problems, and a play speed.
- These reuse the SWMM map's own measure, labels, terrain, buildings, basemap and print code as it is. The isolation test now also checks that none of those shared pieces reaches SWMM project, results or share-link code.

**Run in NEER, with your own NEER API key**
- The arrow next to Run now offers Run in NEER: the model (with the storm, rain files and 2D mesh it reads) goes to NEER's servers, runs there, and the report and output come back as a run, like any other. 2D models run on NEER's OpenSWMM 6 preview; their 2D surface results stay in NEER for now. Power runs on the Runs page go to NEER too, all cells at once.
- A key dialog explains how to get a free key (a free account at app.neer.ai comes with about 5 hours of simulation a month; workspace menu › Workspace settings › API keys), checks the key with NEER, and says how it is kept: in this browser only (this tab, or this device if you tick Remember), sent only to NEER, never in a project, share link or GitHub save. Saturday-SWMM has no server and never sees it. Forget key removes it.
- NEER's API only answers its own website for now, so from saturday-swmm.com the requests go through the Saturday-SWMM Runner on your computer, which passes the key to NEER for each request and keeps nothing. It only reaches NEER's API and the upload addresses NEER hands out.
- The new Graettinger 2D example has its share links in the frozen list.

**Share links keep working**
- A frozen list of share links (`frontend/e2e/share-links.json`: every example on the site, plain and with a run, comparison, map view and layers, plus the old `#/?share=` form) is checked on every pull request: a fast test that each still reads and that every file its example opens is still there, and a browser test that opens each one and checks the model and run it shows. The website is not published if any of them stops opening, and the live site is checked every morning and after each deploy. A new example needs a link in the list (the test says so). Entries are never edited, only added.

**Run 2D models from Saturday-SWMM Online, on your own computer**
- Run has an arrow next to it with three places to run: this browser (EPA SWMM 5.2, as before), this computer, and NEER. The choice is remembered.
- "This computer" uses the new Saturday-SWMM Runner: the desktop app started in Runner mode (`Saturday-SWMM Runner` in the Windows download, or `saturday-swmm-runner` after a pipx install on Mac and Linux). It runs OpenSWMM 6 with the 2D surface, on the computer's own cores, and the results come back into the page, 2D included. Nothing goes to a server.
- A setup dialog in the page walks through it: install for your system, start it, pair. Pairing shows a code that you allow on the Runner's own page, once, so no other website can use it. Only saturday-swmm.com is allowed by default.
- The Runner's page (http://127.0.0.1:8765/runner) lists pairing requests, runs with progress, and allowed websites.
- Power runs (the Runs page's scenario × storm grid) go to the Runner too when Run is set to This computer: the model is sent once, and cells run side by side (half the cores, up to 4 at once; `SATURDAY_SWMM_RUNNER_PARALLEL` to change), each with its share of the cores so OpenSWMM's 2D threads don't fight. Two Exton 2D cells took 71 s together instead of about 110 s one after the other. Each cell's results come back as soon as it finishes.
- The Exton 2D example Online now carries its storm library, so its model rainfall (the cloudburst) runs in the browser and on the Runner.

**A tidier project folder that also opens in SWMMVis**
- The project's settings (CRS, engine, active scenario and storm, map style) now live in `saturday-swmm-project.json` at the top of the folder, the same file a project .zip has always carried. The folder and its .zip are now the same thing. The old hidden `.saturday-swmm.json` is still read and is retired the first time a project is opened; every example in the repository has been moved over.
- Runs of a scenario under a storm are kept in a visible `storm-runs/<storm>/` folder beside that scenario's .inp instead of a hidden `.storms/`. Each holds the exact .inp that ran next to its .out and .rpt, so it opens in EPA SWMM as it is. Old `.storms/` folders are moved on first use.
- Every saved run in `runs/<id>/` now also keeps the exact .inp that ran (its rain, time-series and mesh paths pointed at the same files), the engine version, the storm, and the SHA-256 of the model and every file it read. Two runs with the same hashes and engine ran the same thing, wherever they ran.
- Coordinates are shared with Caleb Buahin's SWMMVis (OpenSWMM GUI) through its `<model>.oswp` sidecar: setting the CRS here writes it there (everything else SWMMVis saved is kept), and a project that only has a SWMMVis CRS opens here in the right place. The examples now ship with one.
- Bellinge examples: the engine setting "hybrid" (not a valid value) is now "auto".

**Install Saturday-SWMM Online as an app, and one-click updates**
- Install it from the start page, the ☰ menu or the website: it gets its own window and a Start menu or Dock icon, with no installer or admin rights. Chrome and Edge install in one click; other browsers get the steps for that browser.
- The installed app opens .inp files (and saved project .zip files) from the computer: double-click one, or use Open with.
- It works offline once loaded: the app and both engines (about 12 MB) are kept, and examples are kept once opened. The basemap still needs a connection.
- New versions go in on their own when nothing would be disturbed: just after opening, with no model open, or while the app is in the background. Otherwise a green Update button shows in the top bar. The model, its runs and the page you were on come back after the update, with a note and a link to what's new.
- saturday-swmm.com: the hero now offers three ways to run it (in the browser, as an app, Desktop for Windows), and the top bar has an Install button.

**EPANET viewer (beta)**
- Open an EPANET water distribution model (.inp) and it opens in its own EPANET viewer, Online and on the desktop. It runs with EPANET 2.3 (OWA, MIT licence) compiled to WebAssembly, right in the browser, in milliseconds for typical networks. Drop the .out from EPANET with it to see those results instead.
- Map coloured by pressure, head, demand or water quality at nodes and flow, velocity, head loss or quality in links, with a time slider and playback. Click anything for its results, a graph over time and its input values. Tables of nodes and links at the current time, sortable and filterable. EPANET's report is one click away.
- Flows are shown in cfs for US models (converted from GPM, MGD and so on); pressure in psi, head in ft.
- Coordinates: longitude/latitude is recognised; type an EPSG code to put a projected network on a basemap; otherwise it's drawn as a local plan.
- New example: Exton, PA. Pipes follow the real streets (Chester County road centerlines), ground from USGS lidar, demands from 1,042 building footprints; an elevated tank, a supply pump, a hilltop booster, three PRVs for the low end of town, chlorine decay, 3 days. Built by `scripts/build_exton_epanet_example.py`; the water system itself is invented.
- The start page's Examples have a SWMM / EPANET switch. EPANET shows Exton, Net1, Net2 and Net3, and a card opens straight in the viewer. The choice is remembered.
- The viewer is kept apart from the SWMM app: it has its own page, bundle, engine file and browser storage, and a test fails the build if either side imports the other's code. Viewing only for now: no editing.

**Save to GitHub, and open projects from GitHub**
- Save → Save to GitHub… keeps the project in a GitHub repository you choose, online or on the desktop. Each save is one commit with a message you write, and only the files that changed are sent. The model, scenarios, storms, rain files, saved graphs and profiles, background layers, site data tables and the map view go up, with a short README. Results, restore points (GitHub keeps every save instead) and elevation rasters stay out.
- The first time, you connect with a GitHub fine-grained token. The dialog walks through making one (about 2 minutes). The token is kept in this browser or app only.
- If someone else saved to the same branch since your last save, nothing is overwritten. You can save to a new branch and open a pull request, or save over the folder with their version kept in the history. Files in the folder that the app didn't write, and a README you wrote yourself, are never touched.
- Open from GitHub (start page online, Open from GitHub… on the desktop) lists the projects in a repository and opens one. On the desktop it's copied into Documents/Saturday-SWMM.

**Site data (US) works in Saturday-SWMM Online**
- Elevation (USGS 3DEP), impervious cover (NLCD 2021) and soils (SSURGO) now download and fill the model online, the same as in the desktop app: the page fetches them straight from USGS, MRLC and USDA, works out each subcatchment's values, shows them beside the model's own, and Use / Use for all changes the model as one edit that Ctrl+Z undoes.
- The files stay with the model in the browser, under the same names the desktop app uses (site-data/ and gis/), so reopening the model shows them again with no new download, and the project download carries them to the desktop app.
- Elevation lists each cell size with its download size; sizes too big for a browser tab can't be picked. A bar shows each download's progress, and a service that drops a request is asked twice more.
- Add a layer › DEM… (and Use my own DEM file… in Site data) reads a GeoTIFF from the computer online, up to 200 MB, and shows it as a hillshade. DEMs in a project .zip now open online too.
- 2D roughness from land cover works online too. The page downloads NLCD 2021 land cover for the mesh, shows a small map of each cell's Manning's n now and after (hover a cell to read it), and Apply to the mesh writes the new n into the model's 2D mesh. 2D runs still need the desktop app: save the project (.zip), open it there, and its next run uses the new values. Put back the previous n works in either app.
- The 2D mesh file (.2dm) now travels with the project online: in a project .zip, dropped in beside the .inp, or, for the examples, fetched from the website when a tool first needs it. A project with a mesh file saves as a .zip so the mesh isn't left behind.
- The "works in Saturday-SWMM Desktop" note no longer squeezes its text into a column one word wide in narrow panels.
**One project file that reopens exactly as you left it, online or on the desktop**
- Saving the project (.zip) now keeps the results too: every run with its .out and .rpt, LID reports and 2D results, and the map as you left it (camera, layers, run shown, run compared with, time step). Opening the .zip again, in Saturday-SWMM Online or on the desktop, brings all of it back with no rerun. Online, Save → Include results turns them off for a smaller file, and the menu shows how big they are. The .zip is compressed (Exton 2D with two runs: 10 MB, was 30 MB uncompressed).
- Desktop: History → Project (.zip) now includes results, site data and the map view, and Model only leaves the results out. The start page has Open project file…, which unpacks a project .zip into a new folder beside it and opens it. Pasting the path of a .zip into Open works too.
- Each project .zip has a small manifest (saturday-swmm-project.json) that says which app saved it and what it holds. Both apps write the same layout, so a project moves between them unchanged.
- Online, the browser is now asked to keep the app's storage when the disk runs low, so the open project isn't cleared.

**Adding GIS files and web layers: fixes from a full test pass**
- Desktop: a zipped shapefile whose files end in capitals (.SHP, .DBF, as some Windows tools write them) was "not found" in the zip. A zip holding several shapefiles now adds each one as its own layer (it used to add only the first), as Online already did.
- Desktop: GeoJSON written in State Plane or UTM without saying so landed nowhere on the map. It is now read in the project's coordinate system with a note, as Online already did.
- Desktop: a CAD drawing (DXF) with a fit-point spline in it failed as a whole. The drawing is now read without the splines, and the note says how many were skipped.
- Desktop: a damaged or wrong file (a cut-off GeoJSON, a web page saved as .kml, a broken zip, a .shp without its .shx and .dbf) said only "Internal Server Error". It now says what is wrong, and no copy of the failed file is left in the project.
- Online: a cut-off GeoJSON, a web page saved as .kml and a broken zip now get a plain message instead of a JavaScript parse error.
- Web layers: for a WMS server, the dialog lists the server's layers to pick from and won't add one with no layer chosen (that drew nothing, silently).
- Web layers: an ArcGIS map or image service address is checked first, so a wrong folder or service name says so instead of adding an empty layer.
- Web layers: ArcGIS feature layers whose server fails on big pages (FEMA's flood hazard zones) now load: the app asks for smaller, simplified pages (about 1 m) and says so. The "Loaded the first 10,000 features" note now shows; it used to be hidden when the dialog closed.

**Opening big models is lighter on the computer**
- Saturday-SWMM Online keeps your project in the browser so it's there next visit. It used to write the whole project again (40+ MB for the big examples) after every change, up to two dozen times while an example opened; changes are now gathered for a moment and written once (Philadelphia citywide: 3 writes → 1, Norfolk: 24 → 4).
- Turning a model's coordinates into map positions is about 5× faster (Philadelphia citywide: 1.8 s → 0.3 s), and the 2D mesh is prepared for the map in about half the time.

**Quieter on the computer: the map stops redrawing when nothing is happening**
- The moving water ripples and flow lines used to redraw the whole map 60 times a second for as long as it was open, which kept the processor and graphics busy (and laptop fans running) even with nobody touching it. They now redraw at most 30 times a second, and hold still once nothing has happened on the map or the page for 30 seconds. They move again as soon as you move or hover over the map, click, press a key, or step or play the time bar.
- Colouring the water for a new time step is twice as fast.
- The water ripples drift less than 2 pixels a second, so they now redraw the map 10 times a second instead of 30, which looks the same and does a third of the work while they move. Flow lines still move at 30.
- A model's report (.rpt) is read once while it opens instead of three times.
- Opening Graphs or Profile online no longer starts the in-browser Python editor (a large download and several seconds of work) just to look for review notes.
- The map no longer animates water or flow lines while Table, Results, Graphs or Profile is open, or while the tab is in the background.
- Stepping or playing through results recolours the pipes, nodes and subcatchments in place instead of rebuilding those map layers every step: about half the work per step on Philadelphia citywide.
- The 2D surface draws only the part of the mesh that's on screen. Zoomed in to a neighbourhood of Philadelphia citywide, drawing the mesh takes about a third of the time it did.
- Zoomed out, the 2D surface draws a simpler copy of the mesh, merging corners that would land on the same screen pixel (about 40% fewer triangles on the Philadelphia overview). It looks the same.
- With WebGL2 (every current browser), the graphics chip now colours the 2D surface for each time step, with the same colours, instead of the processor working out a colour for each of the mesh's 1.4 million corners (Philadelphia citywide: about 45% less script work per step).
- On high-DPI screens (most laptops and phones), the map draws at half sharpness while you pan, zoom, tilt or play results, a quarter of the pixels at 2×, and goes back to full sharpness a quarter of a second after it stops or when you pause. Screens at 1× and video recordings are left at full sharpness.

**Smoother playback on big models, smaller downloads**
- Playing results on a large 2D model does about a third less work per time step: the flood surface is recoloured once per step instead of three times, and pipes, nodes and subcatchments get only their changed result values instead of the whole network being sent to the map again. Philadelphia citywide: ~450 → ~270 ms of work per step in our test browser.
- Saturday-SWMM Online downloads the examples' .inp, .rpt and .out files gzipped. Opening Philadelphia citywide fetches 40 MB instead of 57 MB.
- Spill tracking skips the dry part of the mesh when it updates the flow, with the same results: 1.2–1.7× faster depending on how much of the mesh is wet.

**Fixes: choosing a coordinate system, and reopening an example with a saved spill**
- On the map, Apply in the Coordinate system dialog now closes it. It used to stay open, so the next click (often Terrain shading in Layers) only closed the dialog and the box didn't tick.
- Online, reopening a share link to an example with a saved spill (Norfolk's "King tide up the storm drain") over the last visit's copy of that example showed "No 2D mesh or results in this browser" on the spill card and no particles. The spill now loads once the example has finished opening.
- In Map → Layers, the Add a layer… menu now opens where you can see all of it: below the button when there's room, otherwise above or beside it. It used to open inside the Layers panel under the button, partly hidden, so you had to scroll to reach it. It also closes on Escape or a click elsewhere.

**Spill trails are easier to read**
- Spill paths are drawn thin and see-through, so where many particles went the trails add up to a strong line and a lone straggler stays faint (they used to merge into one solid orange band that hid the particles and the creek). Each stretch is coloured by time since release, light where the spill had just been released to dark red where it got to last, with a legend on the spill card.
- The spill card's Paths menu can show only the recent part of each path while it plays, like a comet tail; at the last time step the whole paths come back. The choice is remembered. Works the same in the desktop app and on the saved spills in Saturday-SWMM Online.

**A new example: a tanker spill on Valley Creek; spills now pass through culverts**
- Saturday-SWMM Online and the desktop library have **Valley Creek tanker spill**: a made-up accident on the Valley Creek 1D-2D model, run on to 17:00. A quarter of an hour into the 100-year cloudburst a tanker's load pours into the creek at Lincoln Highway in downtown Exton, and the example opens over Exton on the aerial photo with 1,000 tracked particles ready to play. The start page has a Spills filter (this example and Piney Point).
- Spill tracking passes through culverts and other nodes tied to a single mesh vertex. OpenSWMM leaves their exchange with the mesh out of the saved coupling flows, so particles used to pile up at the first road: the tracker now takes those flows from the 1D results (a culvert inlet drains the cells around it at the node's inflow from outside the pipes, and an outfall onto the mesh pours its inflow back onto them).
- A particle reaching an outfall that discharges onto the 2D surface carries on across the mesh instead of leaving the model.

**Saved profiles travel with the project**
- Saved profiles are kept in the project folder (`profiles.json`), like saved graphs, so they come with the project .zip and open on another computer or browser. Profiles this browser saved before are moved into the project the first time you open it. Online, a model with saved profiles is saved as a project .zip.
- Opening another project now reloads its saved graphs and profiles instead of showing the previous project's.

**Results shows the water spilled onto the 2D surface; graph lines carry their names; a sparkline in the inspector**
- On 1D-2D models the Results summary adds "Spilled onto the 2D surface" (the report's 2D Coupling Outflow) and renames the old figure "Flood volume above rims". The two answer different questions, which is why Graphs' system flooding volume (the spill to 2D) was much larger than Results' flood volume.
- Graph panes with two to six series name each line at its right end, in the line's colour. Peak numbers near the right edge move below the line so they don't collide with those names.
- After a run, the inspector draws the element's depth, flow or runoff over the run, with the rim as a dashed line when the water gets near it. Clicking it opens the element in Graphs.
- Layers panel: group headers are easier to read, and long layer names show in full on hover.

**Graphs: runoff on its own scale, a line-style key, less chrome**
- System flows draws runoff in its own panel (“Runoff into the system”) above outfall flow and flooding, so the smaller flows are no longer squashed flat under the runoff peak.
- When runs are told apart by line style, the Runs button shows which is solid and which is dashed.
- The extra “Graphs” bar above the page is gone (the Map tab goes back to the map), and the text size picker lives only in Format.
- The quick graph is named “Flooded manholes”.

**A compact start page, and a tidier Profile band**
- Saturday-SWMM Online's examples are a three-column gallery with filter chips (2D flooding, Pipe networks, Tides and coasts, Green infrastructure); each card keeps a short description and its first three tags. The intro now says 1D models run with EPA SWMM 5.2 in the browser and 2D results come from OpenSWMM 6.
- Profile: zoomed out, when the pipes are too narrow for the numbers under the profile, the band keeps one row of pipe names instead of rows of empty cells.

**Model setup in one sidebar; plainer Results tables and Runs**
- Model setup has one sidebar in three groups: Simulation (Options, which opens to General, Dates, Time steps and the rest, then Rainfall, Groundwater and Water quality), Model data (Scenarios, LID controls, Transects, Control rules, Series and curves, INP text) and Runs. The Options page no longer has a second list of its own on desktop, and its forms keep to a readable width.
- Results tables use the whole page width. Table and column names read in sentence case (“Node depth”, “Max HGL”), numbers line up on the right, units sit on a second header line, volumes are in ft³, element types read “Junction”, and an all-zero Days column is left out.
- Runs: each run has a coloured bar down its left edge (green with no flooding, amber to red as it gets worse) instead of a tinted background, and a scenario shows how it compares with the one it was copied from (“−44% vs Existing creek”).
- Section headings across the app are in sentence case instead of capitals.

**The inspector leads with how the element did**
- After a run, the inspector opens with a one-line verdict (“Floods ≈802 ft³, for 0.50 h, peak 4 cfs”, “Stays below the rim (12% of its depth at most)”, “Flows at most 70% full”), coloured by how serious it is, then the numbers behind it: max depth against the manhole's depth, max water level, peak inflow and inflow volume in ft³; peak flow, velocity and how full for pipes; peak and total runoff for subcatchments.
- Graph, Profile (to the outfall) and Trace buttons sit right under it, with All results for the full report rows.
- Properties are a compact two-column list: the label on the left, the value right-aligned on the right.

**A quieter map, one Tools menu and a shorter right-click menu**
- With results on the map, subcatchments are pale land with white edges, manholes are small grey dots that turn amber and then red (and grow) as they fill, and pipes use one blue that deepens and widens with flow. The fullest manholes draw on top.
- The results legend is titled with the time it shows (or “Highest of the run”), shows manhole depth as growing dots and pipe flow as a tapering ramp.
- The map's Measure button became a Tools menu: cross-section, measure distance or area, lasso select, trace flow, and (desktop, 2D) track the water in an area. The same tools are in search (Ctrl K) under Map tools.
- The right-click menu is about half as long. Graph, Profile, Trace and Edit open to the side, the header shows how deep a manhole is (or the flow in a pipe) at the time shown, and the menu opens up or to the left near the edges of the screen so it never runs off.
- The Exton examples no longer turn on the detention basins reference layer by default.

**A lighter, calmer look, with cubic feet and cfs everywhere**
- The app now opens in the light theme (the dark theme is still in the ≡ menu and in Preferences). The light palette is quieter: a soft grey-green page, white panels, one blue accent (#0A62C2) and a softer panel shadow.
- Volumes read in cubic feet everywhere: Problems, Graphs, Runs and the worst-case summary show “1.05 million ft³” or “164,000 ft³” instead of Mgal or acre-feet. Units read as cfs, ft, ft/s, in and h instead of CFS, Feet and hours.
- Top bar: the tab icons are grey, with blue only on the open tab. The project, scenario and storm picker is an outlined box, and a comparison (“vs Wider creek”) sits inside it instead of in a separate purple chip. Save moved into the top bar.
- The bottom status bar is gone. Check model, the coordinate system and the engine are in the ≡ menu; “No coordinate system” and “Unsaved edits” still show in the top bar when they apply.
- Section names in Model setup are in sentence case, and its page icons are grey.

**Zoom and layer toggles in the cross-section**
- Scroll on the cross-section to zoom in around the pointer, drag to move along the line, and double-click (or Show all) to see the whole line again. The height scale fits what is in view.
- Click a legend entry to hide or show it: the water now, the highest water of the run, the DEM ground and the 2D mesh ground. The ground fill follows the ground line shown: the DEM's, or the mesh's when the DEM is hidden, and none with both hidden.
- The new Bigger button widens the card across the map for a close look. Smaller puts it back.

**Cross-section on Saturday-SWMM Online shows the 2D mesh and water**
- On the online 2D examples, a cross-section now draws the ground the mesh holds (green) next to the DEM, and the water at the time on the slider and the highest water of the run, as on the desktop. The mesh heights ship as a small file per mesh (`examples/meshz/`, 1.4 MB for all ten, from `scripts/build_viewer_mesh_z.py`). A 2D package without them still shows the water, standing on the DEM ground.

**Enter finishes distance and area too**
- The Measure bar now says Enter finishes, for distance and area as well as the cross-section. Clicking a tab no longer leaves focus on it, so Enter finishes the line instead of pressing the tab again and clearing it.

**Cross-section on any model**
- Draw a cross-section on any model, not only after a 2D run: right-click the map and pick "Draw a cross-section", or use the new Cross-section tab in the Measure tool. It always shows the ground from the elevation tiles (DEM). On a model with a 2D mesh it also shows the mesh's own ground, so you can see where the mesh smooths or misses the terrain, and after a 2D run the water now and the highest water of the run.

**Lighter 3D pipes**
- 3D pipes draw in a handful of calls instead of one per pipe, shaft and water column (Exton: 7,147 draw calls down to 6, frame time about 48 ms to 1 ms in software rendering). Stepping through time only reshapes the water in place (about 40 ms to 3 ms a step), and zooming no longer re-reads the network.

**The map stays put when the inspector opens**
- Clicking a junction, conduit or other element no longer slides the map left. The inspector now floats over the map's right edge instead of taking width from it, and the map controls on that edge (Edit, Legend, readouts) step aside. If what you clicked ends up under the panel, the map pans just far enough to show it. Pin the inspector to dock it beside the map as before. Phones keep the bottom sheet.

**Water quality on the 2D surface**
- When an OpenSWMM 6 run carries a pollutant across the 2D mesh (a `[POLLUTANTS]` entry with `[2D_BOUNDARY_QUALITY]` or `[2D_INITIAL_QUALITY]` rows), the surface can be coloured by it: pick the pollutant's name in the Layers panel, where Flood depth is. It shows on a log scale, six powers of ten from the legend max (rounded up to a power of ten) down to one millionth of it, blue to red, as dye and tracer studies usually draw it. Click a cell for its concentration over the run. Saturday-SWMM Online shows it too.

**New example: Piney Point release in Tampa Bay**
- The whole of Tampa Bay and about 30 km of the Gulf on the real tides of April 2021, from NOAA topobathy, a 48,000-cell MeshKit surface and the Clearwater Beach tide. The wastewater pumped from the Piney Point stacks into Port Manatee from 30 March to 9 April (about 30 million ft³ in the model, close to the reported 28.7 million) rides the tides as a pollutant, so the map shows how much of the water anywhere came from Piney Point. It opens over the aerial photo, coloured by the release. The model's tide is within a few tenths of a foot of NOAA's gauges at Port Manatee, St. Petersburg, Old Port Tampa and East Bay. Built by `scripts/build_tampa_bay_piney_point_example.py`; the run takes about two hours on four cores, reporting hourly; Saturday-SWMM Online shows every third hour.

**EPA SWMM 5 runs match EPA SWMM run directly**
- EPA SWMM 5 runs now take every routing step as swmm5 does. Before, the app advanced the engine in chunks of about 43 seconds of simulated time to update its progress bar, and SWMM shortened its time step to land on each chunk's end. That changed peak depths where the hydraulics oscillate: on Bellinge, G70S010 peaked at 3.34 m in the app vs 2.95 m in EPA SWMM run directly, and G64F070 at 5.37 m vs 2.38 m. Results are now identical, byte for byte. On Bellinge a run takes about 8% longer.

**3D pipes show how full they are**
- With **3D pipes** on, the water inside each pipe is now cut flat at its level, so a half-full pipe shows a half-circle of water, and the surface slopes from one end to the other as the depths at the two manholes differ. Before, every wet pipe was drawn full with a fainter colour for less water.
- After the OpenSWMM GUI's (SWMMVis) 3D pipe fullness.

**Measured data from USGS stream gauges**
- **Results → Calibration → From a USGS stream gauge**: **Find gauges near** the chosen pipe, node or subcatchment lists the USGS gauges within 15 km, nearest first. **Load** fetches that gauge's readings for the run's dates (flow in the model's flow unit, or gage height in ft or m) straight into the measured data, ready for the fit numbers and **Save with project**.
- After the OpenSWMM GUI's (SWMMVis) USGS gauge download.

**All rain gages on one chart**
- **Model setup → Rainfall → Rain gages → All gages on one chart** (when the model has two or more) draws every gage's rain together, lined up on real time, with each gage's peak and total in a table. Click a gage in the table to hide or show it. Reads time series and rain files, as each gage reads them.
- After the OpenSWMM GUI's (SWMMVis) rain gage overlay.

**Lasso select**
- Shift+Alt-drag on the map, or right-click and pick **Select with a lasso**, then drag a loop around what you want. Nodes inside it, pipes whose middle is inside, and subcatchments whose centre is inside are selected, ready for **Change all at once**. Hold Ctrl to add to what's already selected.
- After the OpenSWMM GUI's (SWMMVis) lasso and polygon select.

**2D flood hazard, water speed, contours and arrows**
- After a 2D run, **Layers → 2D surface → Colour by** now offers **Flood hazard (H1–H6)**, **Water speed** and **Depth × velocity**. The hazard classes are the Australian AIDR curves, from "generally safe" (H1) to "buildings can fail" (H6), worked out from depth and speed together; the legend names each class. **Peak** shows each cell's worst over the run. Works in the web viewer too.
- New switches under the 2D surface: **Depth contours** (lines of equal flood depth, in ft or m, labelled when zoomed in) and **Velocity arrows** (which way the water runs over the ground; bigger is faster). Both follow the time slider.
- After the OpenSWMM GUI's (SWMMVis) 2D contour and vector layers; the hazard map is our own addition.

**Strips under the profile**
- Right-click a profile and pick strips under **Strips under the profile**: flow in each pipe, velocity, how full each pipe is (%) and the water depth at each node. Each strip shares the profile's distance axis and zoom, follows the time slider, shows the run's highest value as a dashed line, and reads out the value under the pointer. Your choice is remembered.
- After the OpenSWMM GUI's (SWMMVis) profile attribute tracks.

**Water in an area over time**
- Right-click the map after a 2D run and pick **Track the water in an area**, then click around a parking lot, a block or a basin (double-click to finish). A card shows how much water is stored there (ft³ or m³), how much ground is flooded (acres or hectares) and the deepest water, at the time on the slider and at their peaks, with a chart of each over the run. Click a chart to jump to that time.
- After the OpenSWMM GUI's (SWMMVis) 2D region aggregates.

**2D cross-section**
- Right-click the map on a 2D model and pick **Draw a 2D cross-section**, then click across the surface (double-click to finish). A chart under the map shows the ground along the line from the mesh, the water on it at the time on the slider, and the highest water of the run as a dashed line. It follows the slider and play, so you can watch a street or a floodplain fill and drain. Hover the chart for the ground, water level and depth at any point. **Redraw** draws another line.
- After the OpenSWMM GUI's (SWMMVis) 2D mesh profile.

**Fixed**
- Opening a project folder could open the app's hidden run copy (`.<model>.run.inp`) instead of the model, when the folder's name differed from the model's. Hidden `.inp` files are now skipped.

**2D roughness from land cover**
- New in the GIS panel's **Site data**, for models with a 2D surface: **2D roughness from land cover** downloads NLCD 2021 land cover for the mesh and sets each cell's Manning's n from the land cover under it, instead of one n for the whole surface. A table lists each class (developed, forest, wetland, open water…) with its share of the area, the cells' n now and the new n, which you can change before you press **Apply to the mesh**. Leave a box empty to keep those cells as they are.
- The starting values treat developed land as rough (0.05 to 0.08) because buildings slow the water where the mesh doesn't draw them; the note under the table says when to use about 0.015 to 0.02 instead. **Put back the previous n** undoes the last apply, also when the mesh is in its own `.2dm` file.
- After the HydroCouple GUI's **Assign 2D Cell Data from a raster**.

**Where does the flow come from, and how long does it take?**
- Right-click a node after a run and pick **Where does the flow here come from?** The pipes upstream that feed it light up, as wide as their share of its flow and coloured by how long the water takes to get there (blue quick, red slow). A card lists the biggest sources (the nodes where runoff and inflows enter) with their share and travel time. **Where does the flow from here go?** does the same downstream and lists the outfalls and flooded nodes it leaves through. Switch the colour to **Share** on the card, or flip between the two directions there.
- These are averages over the whole run, not one moment: each pipe's mean net flow, and its length over its flow-weighted mean speed (so dry spells don't slow it down). Storage units add their mean volume over their mean outflow. Widths add up at confluences like the flow does. Pipes that ran backwards for part of the run are counted, and the card says so.
- Works in Saturday-SWMM Online too. The idea is the OpenSWMM GUI's (SWMMVis) Flow Balance and Travel Time tools by Caleb Buahin.

**Right-click menu**
- "Add junction / outfall / storage unit here" now only shows with **Edit** on.

**Spill tracking on the 2D surface**
- Right-click anywhere on a 2D model's surface (on open ground, a subcatchment, a pipe or a manhole) after a run and pick **Release a spill here**. Choose how many particles (500 to 5,000), whether they go in all at once or over 10 minutes to an hour, and whether turbulence spreads them, then **Track the spill**. The particles and the paths they took show on the map and move with the time slider, so you can play the spill like the flood.
- The card says where the spill is at the time on the slider: on the water, stranded on dry ground or gone out of the model edge, and how long after release the first particles left. The spill is released at the time on the slider when you right-click.
- The particles ride the flow the run saved across each cell edge, so they can't cross a wall, and they follow the water both ways: on the Norfolk king-tide example a spill drifts north-east, then comes back past where it started when the tide turns. Spreading is a random walk scaled by depth, speed and roughness (Elder).
- This is Caleb Buahin's Particle Tracking from the OpenSWMM GUI (SWMMVis), ported to the app's backend. On Exton, 2,000 particles take about 4 seconds.
- Particles go into the pipes where an inlet drains the surface and ride the pipe flow to the outfall, or come back up where a manhole overflows onto the street. In the pipes they show violet, and the card adds **In the pipes**, **Left through an outfall** and which outfalls they reached. Right-click a manhole, inlet or other node and pick **Release a spill into this node** to start a spill in the pipes. In a pipe a particle moves at the saved velocity and, with spreading on, spreads along it by Taylor dispersion; at a junction it takes a way out in proportion to the flow leaving; a storage unit or flooded node holds it as a mixed tank.
- Saturday-SWMM Online plays a spill tracked on the desktop: the Norfolk example opens with **King tide up the storm drain**, seawater pushing in at outfall E143250 that rides the pipes inland, bubbles out of the inlets onto the street and drains back as the tide falls. Close the card to hide it; right-click the map and pick **Show the tracked spill** to bring it back. Other examples get one with `scripts/build_viewer_spill.py`.
- A **Spill** button next to Peak, All peaks and Record shows or hides the spill (online, it brings back the example's spill after you close its card).
- Click a dot on the spill card (On the water, Stranded, In the pipes, Paths) to hide or show that group on the map.
- **Colour → by time since release** shades each particle from blue (just released) through green to yellow (oldest), like the OpenSWMM GUI's particle tracer; the choice is remembered.
- A spill that reaches an outfall from the street, or starts there, now follows the flow: up the pipe when the tide is pushing in, out to sea otherwise. Only a particle that comes down a pipe to the outfall leaves at once.
- To follow water between the pipes and the surface, a 2D run now also saves the flow between each cell and the pipes (OpenSWMM's COUPLING output, unless the model picks its own 2D outputs) and which node each mesh point is tied to. Run a 2D model again to track spills through its pipes; older results keep the spill on the surface and the card says why.

**Colour for terrain shading**
- Terrain shading can now colour the ground by height: pick Terrain, Earth, Viridis or Blue to red next to "Terrain shading" in the Layers panel (Grey, the plain shading, stays the default). The ramp stretches over the heights in view and stretches again after a big zoom or a move elsewhere. The choice is remembered and goes into share links.
- The colours now stay put: by default the ramp runs from the lowest to the highest ground of the model's area, so a colour means the same height wherever you look and nothing rescales or reloads as you pan and zoom. The heights show under the Terrain shading row and in the map legend. **Fit to view** brings back the old stretch over whatever is on screen.

**Faster web map layers**
- ArcGIS image and map services that keep a tile cache (like Buncombe County's aerial photos in the Helene example) are now drawn from those ready-made tiles instead of asking the server to draw every tile. On the Helene example the after-Helene aerial photo moved about 6 times less data (50 MB to 8 MB over four views) and loaded about 30 to 50% faster.
- Layers that must be drawn on demand (a picked sublayer, like the FEMA flood zones) ask for 512-pixel images, a quarter of the requests, and aerial photos come as JPEG where opaque.
- Web layers only ask for tiles inside the service's extent and stop at the cache's deepest level, enlarging those tiles past it instead of asking for tiles that don't exist (the USGS lidar hillshade stops at zoom 16).

**3D bridges**
- New **Bridges** switch under **3D buildings** in Layers (off to start). It raises OpenStreetMap's bridges into decks on piers, so when you tilt the map you see the 2D water and flow lines passing underneath instead of a road painted on the river. Works on the flat map and on 3D terrain; zoom in to neighbourhood level to see them.
- Where the model has a ROADWAY weir at the crossing, its crest sets the road height. Elsewhere the deck is estimated from the ground at the bridge's ends and kept a few metres clear of the ground under it, so those heights are approximate.
- Bridges now have the same options as 3D buildings: click **Bridges** for Opacity, Draw distance, Colour (Plain, By height, Glass) and Height. **Link to 3D buildings** is on to start, so bridges follow whatever the 3D buildings are set to; turn it off to set bridges on their own. The choice is remembered and goes into share links.

**New example: Hurricane Helene in Asheville**
- The French Broad and the Swannanoa on 27 September 2024, on a 185,000-cell MeshKit surface built from USGS 3DEP lidar. It runs from the rural French Broad above Bent Creek, through the Swannanoa confluence, Biltmore Village and the River Arts District, to Woodfin. Cells are about 24 ft in the Swannanoa and Biltmore Village, about 40 ft in the French Broad and up to 220 ft up the slopes.
- The rivers come in from the USGS gauges (French Broad near Fletcher, Swannanoa at Biltmore, Hominy Creek). Stage IV radar rain falls on the surface and on 66 hillside subcatchments (35 sq mi) that drain onto it. The French Broad leaves at normal depth.
- Checked against the gauges: peak water level +1.0 ft at the French Broad at Asheville and −0.4 ft at the Swannanoa at Biltmore. The Wendy's on Biltmore Avenue is about 11 ft under at the peak. There is no storm-sewer network, because Asheville's stormwater GIS isn't public, and USGS has no Helene high-water marks near Asheville.
- Map layers: Buncombe County's aerial photos from before and after Helene, FEMA flood zones, building footprints, lidar hillshade, the gauges and places. `scripts/build_asheville_helene_example.py` rebuilds it from the cached public data in `examples/Asheville_Helene/site-data` (`--test` makes a coarse mesh for quick checks).

**Faster tables on big models**
- The Elements table (and the attribute table under the map) now only puts the rows in view on the page. On the citywide Philadelphia model, opening a tab went from 5 to 12 seconds to about a quarter of a second, and sorting, filtering, ticking a row and typing in a cell are now instant. Column widths stay put while you scroll. Small models (150 rows or fewer) draw every row as before.
- The report's summary tables on **Results → Tables** do the same, and switching between them on a big model is about four times faster.
- The table's header row no longer slides under the ID column when you scroll down.

**Share links open straight on the map**
- A share link now goes to the map: a short "Opening the shared model" screen covers the app while the model downloads, then the map appears with the sender's view. The start page no longer shows first. Links are now `#/map?share=…`; older `#/?share=…` links open the same way.

**MeshKit 0.3.2**
- 2D meshing now uses HydroCouple MeshKit 0.3.2 (was 0.3.0). New meshes come out in Hilbert order, so neighbouring cells sit close together in the file; the cells themselves are the same.

**Peak jumps to the flood peak on 2D models**
- On a model with 2D results, **Peak** on the time bar now jumps to the moment the most ground is flooded (deeper than 0.15 m, about half a foot). It used to jump to the moment of the single deepest 1D node, which on a big model can be far from the flood. Models without a 2D surface keep the deepest-node peak. **All peaks** is unchanged: it still shows every element's own maximum.

**New example: Valley Creek 1D-2D flood**
- The whole 20.6-square-mile Valley Creek watershed, from Exton to its mouth at Downingtown, in one 1D-2D model built from public GIS. All 2,460 storm pipes the county publishes (sizes and depths estimated, and labelled so), 248 road culverts and 97 detention basins run in 1D, with every creek and lidar-traced swale on the 2D surface, coupled at 4,354 points to a MeshKit surface that is finer along the creeks and main roads.
- One storm: the 100-year 1-hour cloudburst (2.83 in), run from 11:00 to 14:30. About 470 acres flood more than 6 inches deep at some point, and about 310 acres at once at the 13:10 peak.
- The creeks run in 2D, not 1D. Every creek and swale channel left the 1D network, so creek flow is no longer counted twice and the flood draws as one continuous creek from the headwaters to the mouth. The mesh is finer along the creeks (25 ft along Valley Creek, 35 ft along its tributaries; 130,000 cells), and its creek cells take the channel bed from the lidar.
- 16 culverts that the county data doesn't have were found by walking each creek along the lidar and stopping at road and rail embankments with no pipe through them (the US 30 bypass and the railway among them). They are in the model, sized like their neighbours, and on the map as a layer.
- Valley Creek no longer ponds above Downingtown. Filling the quarry pit in the lidar had buried about 9,000 ft of the creek under a flat; the channel is now cut back through it.
- Where pipes and culverts end, their water goes onto the mesh through outfalls. The 1D water balance closes to about 3%. A run takes about 10 minutes on a 4-core machine.
- Build it with `scripts/build_valley_creek_example.py` and `scripts/build_valley_creek_2d.py`. The shared Exton builder now copes with braided creek reaches, creek beds below the outlet (a lidar quarry pit is filled), self-loop reaches and repeated basin curve depths.

**Share a model as a link (Saturday-SWMM Online)**
- A **Share** button next to Save copies a link that opens the same example or library model with the map as you left it: element layers on or off, their sizes, colours and graduated colours, labels, basemap, 3D buildings, terrain, haze, water look, flow lines, the camera (centre, zoom, tilt, turn), the run shown and the run compared with, the time step (or peaks) and the background layers.
- The link holds no model data, only where to fetch the model and the view, deflated into the address (`#/?share=…`, usually under 1,000 characters). A link from an older or newer version still opens the model and keeps what it understands.
- A model opened from your computer can't be reached by a link, so for it the button is greyed out with "Feature pending". If you've edited an example, the link opens it as published and the share box says so.
- Opening a link when you have your own model open asks first, so it isn't replaced by surprise.

**Flow lines: pick pipes, 2D surface or both**
- On a model with a 2D surface, the Flow lines row has a small menu: **Pipes + 2D**, **Pipes** or **2D surface**. It is remembered.
- Pipe droplets are easier to see: a little larger, with a darker rim so they show on pale pipes. Every pipe with flow animates again from street level out to about a neighbourhood view; only the citywide view keeps to the busier pipes.
- Pipe geometry is laid out once per model, and each period only updates the flows, instead of rebuilding the pipe lines for every period during playback.

**Lighter, calmer flow lines**
- Flow lines now run on the graphics card. Pipe droplets and the 2D surface tracers are each one draw call, and the computer does no per-droplet work, so they cost about the same on all of Philadelphia as on a small model. On the citywide model's tilted Center City view they used to take about 80% of the browser's time and dropped the map from 7 to 1 frame per second. They now take about 0.1 ms a frame.
- A new look that suits the water: slim white streaks with sky-blue tails. The pipes lose the blurred glow under every pipe, and their droplets get a faint dark rim so they read on pale pipes. Zoomed out, only the busiest pipes carry droplets. Surface tracers are spread evenly over the wet, moving water and point downstream.
- 3D buildings now hide the flow lines behind them.

**2D boundary conditions on the right edges**
- Boundary conditions set under Settings → 2D boundaries were saved against the wrong side of each triangle: OpenSWMM numbers a triangle's edges by the vertex opposite them, and the app numbered them corner to corner. Most rows landed on interior sides, which OpenSWMM ignores, so water couldn't leave the mesh there and the edge stayed a wall.
- Models saved before the fix are recognised and show their boundaries where they were drawn. **Check model** warns about them, and **Settings → 2D boundaries → Fix edge numbering** rewrites the file (one step to undo).
- The Bellinge 2D, Exton groundwater and blue-green roof examples are fixed, and the groundwater and blue-green runs are redone.

**Downtown Exton 2D example remeshed with MeshKit**
- The Downtown Exton 2D flood example now uses a HydroCouple MeshKit mesh in place of the regular 20 ft grid. It has 11,000 cells instead of 90,000: fine along the creeks and at every storm-sewer structure, and coarse on open ground. The run window is now 11:00 to 14:30, ending after the 13:45 peak. A run takes under a minute (47 s, or 29 s for Wider creek), where it used to take 2.5 minutes. The flooded area (38 vs 36 acres over 0.5 ft) and peak water levels (median difference 0.02 ft) match the old grid. The online example is now about 18 MB to download instead of 26 MB.
- Fixed outflow at the edges of the Exton 2D mesh. The build numbered each triangle's edges v1-v2, v2-v3, v3-v1, but OpenSWMM numbers them by the opposite vertex, so most of the normal-depth outflow edges landed on interior edges and were ignored (only 112 of 1,140 worked). With all of them working, water leaves the downstream end of the valley as intended. Exton Groundwater shares this code and picks up the fix the next time it is rebuilt.

**Terrain on the map**
- Two new rows under Layers → Reference layers, both off every time a model opens:
  - **Terrain shading**: soft shaded relief of the ground under the model, like a terrain map. Tuned for light and dark basemaps.
  - **3D terrain**: tilt the map and the ground rises. Pipes, nodes, subcatchments, the 2D flood water and the flow lines all sit on it. A height setting (1×, 1.5×, 2×, 3×) lifts flat towns so the slopes read; it is remembered. 3D terrain is off while 3D pipes are shown.
- Both stream free elevation tiles (Mapzen Terrarium on AWS Open Data) for the area on screen only, so nothing is preloaded and the model files don't change. Needs the coordinate system set.

**Saturday-SWMM Online: Philadelphia's two rivers example**
- A new start-page example built for looks: the Delaware from Tinicum, past the airport, to Torresdale and the Schuylkill from its mouth to Manayunk, through the whole city on the 24 April 2024 spring tide, drawn with the water look and flow particles. Press play to watch the flood run up both rivers, turn at high water and ebb back out, while the Schuylkill comes over the Fairmount Dam. It's one light run with no sewers, about 12 MB to download.
- Built from public data by `scripts/build_philly_rivers_example.py`: USGS CoNED topobathy (the Delaware's real shipping channel), the NOAA Philadelphia tide gauge, the USGS Penn's Landing tidal discharge and the Schuylkill's flow at the Fairmount Dam. The mesh is made with HydroCouple MeshKit, with the water's edge as a break line. It is also in the desktop app's Model → Examples.
- The map now fits a 2D mesh that loads after the model: a model with few nodes and a large mesh used to open zoomed in on its nodes.

**2D meshes from HydroCouple MeshKit**
- Settings → 2D meshing now uses [MeshKit](https://github.com/HydroCouple/Meshkit), Caleb Buahin's mesher from the OpenSWMM GUI instead of a regular triangle grid. The mesh follows the drawn area exactly (no jagged edge), keeps cell edges along creeks, ditches and other open channels, and sizes cells from the DEM: small where the ground bends, growing to the largest size on flat open ground.
- Set a **largest** and a **smallest** cell. Cells are smallest along the channels and any line layers you pick under **Also follow lines from** (streets, curbs, walls). **Terrain tolerance** sets how closely the mesh follows the DEM.
- **Manholes on the mesh**: every junction inside the area gets its own vertex and is coupled to the surface ([2D_VERTEX_NODE_MAP]), so water can surcharge out of the sewers onto the streets and drain back in. Turn it off to mesh the surface alone, as before.
- The preview reports the cell sizes, how many nodes sit on the mesh and the MeshKit version. The old 100,000-triangle limit is now 250,000 cells.
- Example builders can call the same generator: `mesh_generate_service.build(polygon=…, max_size=…, breaklines=…, fixed_points=…, dem_path=…)`. The examples already shipped keep their meshes.
- MeshKit is pinned to 0.3.0. `backend/app/services/meshkit_adapter.py` is the only code that talks to it and says how to take a new release.

**Saturday-SWMM Online: Norfolk coastal flooding example**
- A new start-page example of The Hague in Norfolk, Virginia, built from USGS lidar, the City of Norfolk's storm sewers and the NOAA Sewells Point tide gauge. Six runs, ready to compare: a king tide with no rain, where the sea backs up through the drains; the same tide with check valves on the outfalls; the king tide on 2050 and 2100 sea levels; Hurricane Ophelia's surge with rain; and Ophelia with a tide gate and check valves.

**Water look for 2D flood depths**
- 2D depths can now be drawn as water: colour by depth from shallow turquoise to deep blue, small moving ripples with sun glints, light caustics in the shallows and foam where the water runs fast or meets the shore. Turn it on or off with **Water look** under the 2D surface layer when it is coloured by depth. Falls back to the colour ramp on older graphics, and stops moving when the system asks for reduced motion.

**Design checks are easier to find**
- The map toolbar has a **Design checks** button next to Edit. Before, it was only in the ⋯ menu as Design checks and cost, which is still there.
- Runs → Problems says how many pipes are over capacity in the run you're viewing and links to **Resize them in Design checks**, which opens the panel with the pipe capacity Fix ready. With none over capacity it links to Open Design checks.

**New example: Tools tour**
- The Drexel campus sewers set up so each analysis tool has something to show: four pipes two sizes too small (Design checks → Pipe capacity → **Fix**), a 10-ft pipe on a fixed 30-second step that goes unstable (Runs → Problems), runs under the 2-, 10- and 100-year storms (Runs → **Worst case**), a synthetic year of hourly rain (Results → **Statistics**, with return periods) and proposed manholes and pipes to add from Map → Layers → **Add to the model**.
- On the start page as **Tools tour**, with all four runs, and in the desktop app's Model → Examples (run the 2- and 100-year storms from Runs). Built by `scripts/build_tools_tour_example.py`.
- Results → Statistics lists only the elements the run reported, so a long run that reports a few elements no longer opens on one it doesn't have.

**Graphs: Format panel**
- **Format** (beside Export, or click a line's swatch in the table) opens a panel next to the chart. Changes show as you make them and are saved with the graph.
- **Series**: colour (palette or any colour), draw as line, steps, area or bars, line width, line style (solid, dashed, dotted, dash-dot), markers (circle, square, triangle, diamond), hide a series without removing it, and **own pane** to give a series its own y-axis when it is much smaller than another in the same unit.
- **Chart**: export title and subtitle, text size, gridlines (across, both, none), legend on exports (top, right, bottom, none), peak labels on or off, and for each pane an axis title, fixed minimum and maximum, and a log scale. You can also set a time axis title.
- **Your own lines and marks**: draw a horizontal line at a value on any pane (an alarm level, a design flow), with a label and colour, and vertical marks at times ("Jun 1 11:45" or hours since the start).
- **Export size**: set the report figure's width and height in inches and its DPI (96 to 600) for PNG and SVG.

**Playback speed**
- The time bar has a speed button next to the step arrows: click it for ½×, 1×, 2× or 4× (Shift+click or right-click goes back). The choice is remembered.
- At 2× and 4×, a model that can't draw every step in time (a large 2D mesh) skips steps to hold the speed. At 1× and ½× every step is shown. The 2D depth fade shortens to match.

**Exton 2D: a before and after**
- The Downtown Exton 2D example has a second scenario, **Wider creek**: the creek channels on the mesh widened 2.5 times at bank-full (benched, same depth and slope). In the 100-year cloudburst the flooded area drops from about 47 to 23 acres and the deepest water from 2.2 to 1.5 m.
- In the browser viewer the example opens with both runs, ready to compare. Each run shows its own 2D flood depths, so switching between them on the map shows the flooding shrink.
- The browser viewer can now hold 2D results for each run, not just one set per model.
- Fixed: the map kept showing the previous run's 2D depths for a large mesh after switching to another scenario or run.

**New example: blue-green roofs vs green roofs**
- A synthetic city block with three identical streets: conventional roofs, green roofs and blue-green roofs (storage-node LIDs with a smart, rule-run restrictor), each over an undersized sewer coupled to a 2D street surface. Play the 100-year storm and watch the conventional and green streets flood while the blue-green street stays almost dry.
- Scenarios for contributing area (1:1, 2:1, 4:1, 8:1), a passive outlet, Richards 1D and SWMM 5 style subcatchment LIDs; three storms each. On the start page as **Blue-green roofs vs green roofs**.

**Storage-node LIDs: watch the layers through the run**
- OpenSWMM 6 runs now record each storage-node LID's layers at every report step. In the inspector's LID tab, **Through the run** draws the roof or cell as a cutaway (ponding, media tinted by moisture, crates or stone as a tank level) with a play button, a slider and a sparkline of the water held. Archived runs keep the record.

## [0.64.0] - 2026-12-09

**Turn off map hover info**
- The menu at the top right now has Hide map hover info, which stops the box with the element's name, type and value from following the cursor on the map. Show map hover info turns it back on. The choice is remembered between sessions, on the desktop and in Saturday-SWMM Online.

**Smoother 2D flood playback**
- Flood depths on the 2D surface now fade from one report step to the next during playback instead of jumping. Cells that wet or dry fade in and out. Turned off when the system asks for reduced motion.
- Flow particles on the 2D surface now come on by themselves the first time a model's 2D depths are shown, if the run saved velocities. The Flow lines toggle still turns them off.

**Map flies to a model when you open it**
- Opening another model while one is open now moves the map to the new model with the same fly-over animation as Zoom to model extent, so there's no need to press it yourself. Before, Saturday-SWMM Online stayed on the old model's view and the desktop jumped with no transition. A model with a saved start view flies to that view instead. Reloading still opens in place, and the flight is skipped when the system asks for reduced motion.

**Saturday-SWMM Online: three new examples on the start page**
- **Bioretention cell on a storage node**: the storage-node LID example's three OpenSWMM 6 runs (smart valve, passive underdrain, plain pond), opened as scenarios and ready to compare.
- **Green roof: Richards 1D vs layered**: both runs of the green roof example, ready to compare.
- **Valley Creek groundwater**: the 2D aquifer example with its run. Colour the 2D surface by depth to water table, water table rise, groundwater surfacing or soaking into the ground, as on the desktop. (2D packages for the browser now carry these groundwater variables.)
- The online Model → Examples menu now lists every start-page example.

**Runs → Problems: the elements behind them**
- Under the problem runs, a table of every node and link that any run's status report names: highest continuity errors, flow instability indexes, time-step critical elements and nodes that don't converge. Elements named by the most runs come first, each with its worst value, the run it was in (hover) and how many runs name it. Click one to see it on the map, or right-click for Show in Graphs. Works online and on the desktop.

**Design checks: resize pipes that are over capacity**
- In Design checks and cost, a failing **Pipe capacity** check has a **Fix** link. It lists each pipe over the limit with its size, max/full flow and the next standard size (inches or millimetres) that should bring it under, keeping its inverts. A size that would cut cover below the minimum-cover rule is flagged. Untick any you want to leave, then **Resize**: one edit, one Undo. Run again to check.

**Build the model from GIS layers**
- A vector layer (shapefile, GeoPackage, GeoJSON, KML, DXF, a feature service…) can now become model elements: right-click it in Layers, or open its options, and pick **Add to the model**. Points become junctions, outfalls or storage units; lines become conduits; polygons become subcatchments.
- Map the layer's fields to SWMM attributes (name, invert, rim, depth; from/to node, diameter in the model's unit or in inches/millimetres, inverts, roughness, length; outlet, % impervious, slope, width). Fields are guessed from their names.
- Conduit ends snap to the nearest node within a distance you set; ends with no node nearby get a new junction (or are skipped). With upstream and downstream inverts mapped, new junctions take the invert, existing nodes get the difference as the conduit's offset, and lines drawn uphill are turned round. Subcatchments without an outlet field drain to the node nearest their middle.
- The whole import is one edit: one Undo takes it back. Features whose name is already in the model are skipped and listed.

**Transects: natural channel cross-sections**
- New **Model setup → Transects** page. Pick a transect to see its cross-section with banks, overbanks and a water-depth slider that reads out area, top width, wetted perimeter and hydraulic radius. Edit stations in a grid you can paste into, set Manning's n for the left overbank, channel and right overbank, choose banks (or **Find banks**), and set the station, elevation and width modifiers. Problems such as stations out of order, too many stations, or banks off the section are listed under the chart.
- A **Conduits** view lists every irregular conduit with its transect and full depth. Assign a transect to one conduit or to many at once.
- **Draw a transect from the DEM**: right-click a conduit on the map, click one bank and then the other, and the ground is sampled from the project's DEM. Stations are oriented left to right looking downstream, banks are guessed, and Save writes the transect and assigns it to the conduit.
- The inspector shows an irregular conduit's transect as a list of the model's transects.
- Saving changes only the transects you edited. The rest of the [TRANSECTS] section stays byte for byte as it was, and conduit assignments edit only their own [XSECTIONS] lines.

**Groundwater: aquifers and subcatchment groundwater**
- New **Model setup → Groundwater** page. **Aquifers** gives each aquifer a form grouped into soil, water movement, and levels and evaporation, with **Fill from soil texture** (Rawls values) and a list of the subcatchments that sit on it.
- **Subcatchments** is a table of every subcatchment's groundwater: aquifer, receiving node, surface elevation and the lateral and deep flow coefficients, with optional aquifer overrides. **Add groundwater** gives many subcatchments groundwater at once, draining to their outlet nodes, with starting levels taken from the node's invert and rim. A panel shows the lateral flow equation and what each row will send to its node at the start of a run.
- A banner shows when the simulation options ignore groundwater, with a button to turn it back on.

**Statistics**
- New **Statistics** tab in Results, as EPA SWMM 5's Statistics report: pick any node, link, subcatchment or system series, set an event threshold and inter-event time, and the run is split into events. Rank them by peak, total (volume or rain depth), mean, duration or time since the last event, with exceedance frequency and, for runs of a year or more, return period. A frequency chart and a duration curve (share of time each value is exceeded) sit above the table; save the events as CSV.
- **Scatter plot**: any series against any other over the run, with a least-squares line and R² (for example a pipe's flow against its upstream depth).

**Worst case across storms**
- New section in Runs: **Worst case**. Pick a scenario and the storms it has run under, and every node, link, storage unit and subcatchment shows its worst result over those storms (max depth and HGL, flooding, surcharge, max/full flow, velocity, storage % full, peak runoff) with the storm that gave it.
- Each storm says how many links and nodes it governs, and the four headline numbers (flood volume, flooded and surcharged nodes, surcharged conduits) name their storm too. Tick storms off to leave them out.
- Click an element to see it on the map, right-click for Show in Graphs, find one by name, or save the table as CSV. Works online and on the desktop.

**Fixes**
- Radio: the station button in the status bar now opens the station list above it. It used to open below the bottom of the window, so no stations showed. Clicking the button again now closes the list instead of reopening it.
- Saturday-SWMM Online: the "Drag to pan, scroll to zoom, click an element to see its properties" hint is gone from the bottom of the map.

**Storage-node LIDs (OpenSWMM 6)**
- OpenSWMM 6 can put a layered LID on a storage node: a ponding surface, any number of media and aggregate layers, and a seeping or sealed bottom. Ordinary pipes, orifices and weirs connect to it at any layer, so control rules can run valves and each outlet drains its own layer. Saturday-SWMM now reads, edits and saves these models (`[LID_NODES]`, `[LID_NODE_OUTLETS]`, `[LID_LAYER_TREATMENT]` and NODE designs in `[LID_CONTROLS]`). Before, the LID page dropped NODE designs when it saved.
- **LID controls → Designs**: New design → Storage node LID gives a layer-stack editor. Add, reorder and remove media and aggregate layers, with a to-scale section drawing numbered the way OpenSWMM counts layers, and **Treatment by layer** for each pollutant (removal %, decay and an optional R = or C = expression).
- **LID controls → Storage nodes**: which storage nodes carry which design, how full they start, and whether the bottom seeps, is sealed or exchanges with a 2D mesh aquifer. A node whose max depth doesn't equal the layers' total gets a one-click fix.
- **Inspector → LID** on a storage node: pick the design (the node's max depth follows the layers), and anchor each connected link to the top or bottom of a layer. The link's offset moves to that height, and the drawing shows every link at its height.
- **Check model** catches what OpenSWMM would reject: a max depth that doesn't match the layers, routing other than dynamic wave, layers out of order, media with field capacity above porosity, an LID on a node that isn't storage, and anchors on links with no LID end or a layer the design doesn't have.
- Running: with the engine on Automatic, a model with storage-node LIDs runs with OpenSWMM 6. EPA SWMM 5 has no LIDs on nodes, so for an EPA run they are left out (those nodes run as plain storage) and the run message says so. OpenSWMM-only options such as `QUALITY_SOLVER` are left out of EPA runs too.
- OpenSWMM 6.0.0a4 stops on comment lines in `[LID_LAYER_TREATMENT]`; the app leaves them out of the copy it runs, and writes the section without them.
- Deleting a storage node or a link also removes its `[LID_NODES]` or `[LID_NODE_OUTLETS]` row, and scenario comparisons show those rows under the element.

**New example: Storage-node LID (bioretention cell)**
- A synthetic 2-acre parking lot and roof drain to a 6,000 ft² bioretention cell on a storage node: 12 in of ponding, 18 in of media, 12 in of stone and a seeping bottom. Its underdrain orifice is anchored to the bottom of the stone and a control rule holds it nearly closed for 30 hours. The NOAA Atlas 14 2-year 24-hour storm (3.26 in) is the same as the Drexel example's.
- Three scenarios: **Smart valve** (base), **Passive underdrain** and **Plain detention pond**. Against the pond, the smart valve cuts the peak outflow from 0.55 to 0.44 cfs, the runoff volume by 32 % and TSS by 61 %. The passive underdrain removes the most TSS but peaks at 1.19 cfs. Illustrative values, not a design.
- Rebuild and re-run with `python scripts/build_storage_lid_example.py`.

**Model library**
- The 78 models in Bob Dickinson's library whose stored results (.out) come from a failed SWMM run are greyed out with a "Can't open" button, and hovering one says which SWMM error the run hit. The catalog builder now reads the last 8 bytes of each .out to find them. The "Only models with results" filter leaves them out.

**Groundwater under the 2D mesh (OpenSWMM 6)**
- OpenSWMM 6's new groundwater kernel, a two-zone aquifer under every 2D cell (`[2D_AQUIFER]` and its sections; hydrology reference chapter 9), now shows in the app. Rain that soaks in raises the water table, water moves cell to cell by Darcy's law, a full aquifer pushes water back onto the surface, and creeks and pipes trade water with the aquifer beneath them.
- Map: when a run has an aquifer under the mesh, the 2D surface's Layers panel gets **Colour by**: Flood depth, Depth to water table, Water table rise, Groundwater surfacing and Soaking into the ground, each with its own colours and legend, in the model's units. Playback and All peaks work for each (for depth to water table, All peaks is the shallowest it got).
- Click a 2D cell: its graph lists the groundwater variables too, including water table elevation, saturated thickness and seepage into creeks and pipes.
- Run report: the 2D surface and 2D aquifer continuity blocks are in the status details. "Saturation Excess Return ." (one dot) is read correctly.
- Model data: the 2D sections are listed together under **2D surface & groundwater**, with names and descriptions of the aquifer sections.
- The engine runs coupled groundwater on the CPU only: its GPU plugin doesn't implement it yet, and says so in the report.

**New example: Valley Creek groundwater**
- Downtown Exton's valley floor (the Exton 2D terrain, on a 100 ft mesh) with rain on the mesh and an aquifer under it, the water table starting shallow beside the creeks and deeper on the terraces, and Valley Creek and Lionville Run trading water with it through their beds. NOAA Atlas 14 2-year 24-hour storm, run for two days (about 5 minutes).
- A second scenario, **Classic infiltration**, switches the aquifer off, so infiltrated water is lost as in a 2D model without the new kernel. Compare the two in Graphs.
- In the app it's in the examples list as "Valley Creek groundwater (2D aquifer)". Rebuild with `python scripts/build_exton_groundwater_example.py`.

**Richards 1D flow for storage-node LIDs (OpenSWMM 6)**
- **LID controls → Designs → Flow model** on a storage-node design: switch between **Layered (SWMM style)**, OpenSWMM's default, and **Richards 1D**, which moves water by the Richards equation so suction between layers and the capillary barrier over a stone layer are modelled. Saturday-SWMM reads, edits and saves `[LID_RICHARDS]`.
- With Richards on, each media and aggregate layer gets van Genuchten retention values (θr, α, n, l, Ss), filled with typical values to start. A **Holds after draining** column shows the moisture each layer keeps once it stops draining, next to the media's field capacity, so a thin layer with too small an α (one that would stay nearly saturated) stands out. Cells per layer, tolerances and the internal step are under **Numerical settings**.
- Switching back to Layered keeps the retention values. Renaming, duplicating or deleting a design carries its Richards rows along, and inserting or moving a layer keeps each row on its layer.
- **Check model** catches what OpenSWMM would reject in `[LID_RICHARDS]`: rows for designs that aren't storage-node LIDs or for layers that aren't media or aggregate, θr not below the wilting point or porosity, α, n, l or Ss out of range, bad numerical settings, and porous layers with no retention row.
- Hardware: OpenSWMM's Richards solver runs on the CPU, in batches of up to 64 LID columns; it has no GPU version.

**New example: Green roof, Richards 1D vs layered**
- Two identical 10,000 ft² roofs in the 2-year 24-hour storm (3.26 in). One carries an extensive green roof on a storage node: 1 in of ponding, 4 in of media and a 1 in drainage layer, with a roof drain at the bottom and a scupper above the media. The other is a bare roof for reference.
- Two scenarios: **Layered (SWMM style)** (base) and **Richards 1D**. The layered roof passes 2.86 in of the storm and peaks at 0.90 cfs (the bare roof: 3.08 in and 0.97 cfs). The Richards roof keeps more water in its media and passes 2.21 in, but peaks at 0.93 cfs, because of the engine issue below.
- Known engine issue in OpenSWMM 6.0.0a4: with Richards flow, a link anchored in a porous layer drains only about one cell of water per routing step. The Richards roof drain is throttled (0.51 in), the media fills, and 1.70 in leaves over the scupper. The scenario says so; re-run the example once the engine is fixed.
- Rebuild and re-run with `python scripts/build_green_roof_example.py` (the Richards run takes about 2 minutes).

## [0.63.0] - 2026-12-08

A redesigned Graphs tab, quick graphs and profiles on the map, scenario delete, a simpler Rainfall page with design storms and climate adjustments, a Profile and LID upgrade, the Downtown Exton 2D flood example, and fixes from an end-to-end check of the whole app.

**Fixes from the final check**
- Saturday-SWMM Online: opening another model after working in one (adding a scenario, a storm, an edit) no longer brings back the first model's scenarios. The in-browser file system kept a replaced file under its name, so deleting it uncovered the old one; files are now replaced cleanly.
- Drexel campus example on the desktop: the building footprints and storm inlets layers failed to load, because empty attribute cells were saved as `NaN`, which browsers can't read. They're written as null now, layers added before are cleaned when they're shown, and the example's files are fixed.
- The map no longer logs "Layer … already exists" errors every time it draws.

**New example: Downtown Exton 2D flood**
- A 1D-2D model of Valley Creek through downtown Exton, Pennsylvania: the Exton stormwater model with a 90,000-cell street and floodplain surface on 2024 USGS 3DEP 1 m lidar, run with OpenSWMM 6 under the NOAA Atlas 14 100-year 1-hour cloudburst (2.83 in).
- Creek cross-sections stop at their banks on the mesh, so water that leaves the channel runs out over the floodplain in 2D, and every storm sewer structure and creek node on the mesh trades water with the surface in both directions. Manning's n on the surface follows NLCD 2021 imperviousness.
- In the browser viewer it's on the start page and in Model → Examples, with peak depths, playback and the flow tracers (about 16 MB). In the app it's in the examples list as "Downtown Exton 2D flooding"; press Run (about 2 minutes) for the 2D results.
- Rebuild with `python scripts/build_exton_2d_example.py`, then `python scripts/build_viewer_2d_example.py examples/Exton_2D frontend/public/examples/exton-2d exton-2d`.

**Quick graphs and profiles on the map**
- Right-click an element, or anything in a selection, for **Quick graph**: a small card on the map with depth, flow or runoff for up to 8 elements. Drag it by its title bar; **Open in Graphs** puts the same series on the Current graph.
- Click a node, then **Shift-click** another: the route between them (found as Profile finds it) is selected and drawn on the map. Shift-click more nodes to extend it. Ctrl-click still adds single elements, and Shift-drag still box-selects.
- Right-click the path for **Quick profile**, a compact profile at the map's time step with **Open in Profile**, or Open in Profile directly.
- Right-clicking part of a multi-selection now offers **Show N in Graphs** too.

**Scenarios: delete, rename and more from the page**
- Right-click a scenario in the Scenarios page's list, or use the **⋯** next to Open this scenario, for Open, New child, Duplicate, Add a parent above, Rename, Lock, Make this the Base and **Delete**. These are the same actions as the Scenarios dialog, which still has them.
- Delete asks first and names what goes with it: the scenarios below it and how many runs' results. Its folders move to scenarios/.deleted, so they can be recovered. If it was open, its parent opens.
- Base can't be deleted; its menu says so. Base can now be renamed.

**Graphs, redesigned**
- A graph is now a list of series (element × variable) drawn for one or more runs. Series that share a unit share a pane, and the panes stack on one time axis with rainfall hanging from the top, so a hyetograph, a hydrograph and a storage level line up without a second y-axis.
- Graphs has a left column: the **Current graph**, your **saved graphs**, **quick graphs** for system flows, outfall inflows, flooded nodes, surcharged pipes, LID units and the map selection, and under them **Model elements**: every junction, outfall, conduit, subcatchment, LID unit and time series with a tick box. Tick one to put it on the graph; each group picks the variable a tick adds.
- **Show in Graphs** (right-click on the map, in the Table, in Profile, or from the inspector) opens the Current graph with just that element on it, even when a saved or quick graph was open. **Add to the current graph** in the map's right-click menu keeps what is there. Show in Graphs from the Table page now works when the map hasn't been opened yet.
- **Saved graphs travel with the project**: they are kept in the project folder (`graphs.json`), so they come with the project .zip and open on another computer or browser. Graphs this browser saved before are moved into the project the first time you open it. Online, a model with saved graphs is saved as a project .zip.
- **Colours and text size**: click a line's swatch in the table to pick its colour, and pick the text size (four steps) under the chart. Both are saved with the graph and used in exports.
- **Runs**: tick any scenario × storm runs in a grid and pick the baseline. The table gives each run's % change in peak and volume from it. Colours follow the run when each pane has one series, and the series otherwise; the other one gets line styles.
- One **series table** is the legend and the numbers: peak, time of peak, mean and volume (or rain depth) for the window shown, with a variable picker on each row.
- **Reference lines** from the model: max depth, rim (for head), full depth, full-pipe flow (Manning, circular pipes) and "Full" for fraction full.
- **Export** a white report figure with a title, run caption and legend (PNG at 300 dpi, slide size, or SVG), copy it as an image, or save the values as CSV with time and elapsed hours.
- Time reads as date and clock or as hours since the start; "Zoom to the storm" frames the rain and what follows it.

**Subcatchment flow length**
- New preference in Simulation options → Preferences: **Subcatchment flow length instead of width**. With it on, the inspector, the Elements table and "Change all at once" show and edit overland flow length (area ÷ width, in ft or m) in Width's place. The model still stores Width: a new flow length is saved as the Width that gives it on that subcatchment's area, and nothing changes in the .inp until you edit a value.
- Flow length is also a derived value for colouring the map and for queries.

**Profile: see the route while picking**
- After you pick a profile's start on the map, the route it will take is drawn as you move over the nodes, through any Shift-clicked via nodes, so you can see the path before you click the end.

**Scenarios, storms and runs**
- A run is one scenario under one storm, and it's named for both ("No LID · 100-yr 24-hr"). Running the same pair again replaces that run, so there are no more "Run at 05:31 AM" duplicates.
- Online, the top-bar menu has the same Scenario, Storm and Compare with groups as the desktop app. Results loaded from .rpt/.out files sit under "Imported results" and are marked "from a file" in Compare with.
- The menu's last item, All runs (scenario × storm), opens the run grid.

- Scenarios page uses the Model setup section list. Each scenario is an item with its number of runs, under a "Compare" group with a side-by-side view. A picked scenario shows its runs and what differs from its parent. Online, run results still show if the editor can't load.

**Runs**
- The page uses the Model setup section list: **Scenarios × storms** (the grid), **Run log** (every run, newest first, with when it ran, flood volume, both continuity errors and warnings) and **Problems** (failed runs, continuity over 1%, warnings and out-of-date results).
- Each run shows its continuity error when it is over 1% (red over 10%, where EPA SWMM's results can't be trusted) and how many warnings its status report has. Hover a run for when it ran and both continuity errors.
- A run that fails says so in its cell, with EPA SWMM's reason, until it is run again, instead of only in a passing message.
- Runs not made yet have their own **Run** button. Right-click a run, or use its ⋯ button, to view it on the map, open its status report, run it again or compare it with the results you're viewing.
- Storm columns keep a steady width instead of stretching across the page, and an **Add scenario** row sits under the scenarios like **Add storm** beside the storms.

**Rainfall**
- Climate adjustments make a scenario: Create climate scenario adds a child ("Climate 2060 · Central") with the monthly changes, so it runs next to its parent in Runs. Apply to this scenario is still there, and each projected 24-hour depth can be added as a storm.
- Design storm is laid out like Rain record: 1 Where, 2 Return periods, 3 Shape on the left; the hyetograph, Add as storms, More options and Write into the .inp on the right.
- Rainfall is down to Storms, Rain gage and Climate adjustments. Storms shows the model’s rain gage on one line and makes new storms from one New storm menu (Design storm, Rain record). The rain gage is a plain form with EPA SWMM’s own fields; a model with several gages lists them in a read-only table beside the same form.
- Design storm is one step: pick return periods (24-hour SCS Type II with NOAA depths by default), see the hyetograph, and press Add or Add and run. Location, duration, distribution, uplift, your own depth and writing into the .inp sit under Customize. Rain gages only show when the model has more than one, and a single-gage model never asks which gage to use.
- Every group in the Rainfall section list is labelled (Storms, Make a storm, Model rain), Climate change shows how many adjustments the model has, and each view links to its part of the manual, as on Simulation options and Water quality.
- The page now starts on **Storms**: the model's own rain first, then each storm, with which scenarios have run under each and whether those results are out of date. **Run scenarios × storms** is the one main button. Making a storm (design storm, rain record) comes next, and the rain gages and climate adjustments sit under "Model rain (advanced)".
- Design storm is laid out as steps: where, how much rain, shape, add. NOAA Atlas 14 depths load by themselves into a table; click a depth to use it. **Add storm** takes you to the new storm. Writing a storm into the .inp is still there, as "Write it into the .inp instead".
- Rain gages: set a gage's snow catch factor and, for a rain file holding several stations, which station it reads (the fields EPA SWMM's gage editor has). Right-click a gage or a rain file for its actions.
- Fixed: saving a gage that reads a rain file in a subfolder dropped the folder from its path. Removing or renaming a gage now also removes or renames its map symbol and tag.
- The rain preview reads intervals written in decimal hours, cumulative rain files and dry gaps in a file correctly, and shows the station the gage reads.
- Storms: right-click a storm to run under it, rename it or delete it, and set how long runs keep going after it.
- Climate change shows the adjustments already in the model and can remove them.
- Design storm starts on SCS Type II, and NOAA depths show in mm when the storm is in mm. Shorter helper text throughout the page.
- The browser viewer is now **Saturday-SWMM Online**, at [saturday-swmm.com/app](https://saturday-swmm.com/app/). Old /viewer links, including deep links, forward there. The download is called Saturday-SWMM Desktop where the two are compared.
- Online: the open scenario keeps its own name (for example "With LID") in the Results subtitle and the printed report, instead of "Base".
**Move and reshape on the map (Edit mode)**
- Right-click a node or subcatchment and choose **Move**: it follows the pointer and a click places it. A moved node takes its links' ends with it.
- Right-click a link or subcatchment and choose **Edit vertices**: drag a bend, drag a segment to add one, right-click a bend or press Del to remove it. Bends snap to nodes and to neighbouring subcatchment corners (hold Alt to place freely). Enter, **Done** or a click on empty map finishes; Esc cancels.
- Right-click a link for **Reconnect upstream end** or **Reconnect downstream end**, then click the node to attach it to.
- Each edit is written to the model's coordinates, vertices and polygons and saved as one undo step.

**INP text page**
- The Text view now reads like a SWMM editor: section headers, comments, numbers, dates and keywords each have their own colour, and every section folds.
- Problems are marked as you type, with a count under the editor: unknown sections, rows missing fields, words where numbers go, names that point at nothing, and duplicate names. Saving with errors asks first.
- Hover a value to see its field name (Length, Roughness…); F12 or Ctrl+click jumps to where a name is defined, and Shift+F12 lists every use.
- A right-click menu: go to definition, find every use, zoom to the object on the map, open the section as a table, copy and paste.
- Compare a scenario with its parent side by side, with changes highlighted and unchanged stretches folded away.
- Ctrl+S saves the text (it used to open the browser's save dialog), and saving or discarding keeps your place.
- The section list follows the cursor, shows problem counts, works again when you pick the section you're already in, and lists sections it didn't know about under "Other". The page follows the Rainfall layout: one header with Save and a ⋯ menu in place of the Find, Replace and Go to line buttons.
- The section list now matches Simulation options and Water quality: an icon, name and row count on every section under uppercase group labels, and the Sections / Text / Report switch sits in the header.
- Unsaved text typed in one scenario is flagged if you switch to another, so it isn't saved into the wrong one by accident.

**Results**
- The summary tables are now a list on the left with one table at a time on the right, under a new **Tables** tab, as in SWMM's own Summary Results window. A dot marks tables with flooding, surcharge or pipes over capacity.
- New tables from the report: LID Performance, Groundwater, Flow Classification, Subcatchment Washoff and Link Pollutant Load. Outfall Loading now shows each pollutant's load, and Subcatchment Runoff and Outfall Loading show their units (so they convert to SI).
- The run summary has a **Continuity and routing details** fold: every continuity balance from the status report in full, the time-step critical elements, unstable links, non-converging nodes and the routing time-step summary.
- Problems, worst first: pipes full for under 3 minutes are listed apart, so the ones that matter come first.
- Fixed: Compare runs ranked the "biggest changes" by mixing columns in different units (hours with volumes), so a node that flooded less could come first. It now ranks by the first column (flood volume, max depth, max flow, peak runoff).
- The report file (.rpt) is now a view of the Report tab. Shorter helper text, an empty state with a Run button, and one Print button.
**Simulation options, laid out like EPA SWMM**
- A section list on the left like Rainfall: General, Dates, Time steps, Dynamic wave, Reporting and files, Climate (and Engine and 2D in the desktop app). The duplicate Run tab is gone; every option has one home and one Save bar.
- Plain names instead of raw keywords (Dynamic wave, Hazen-Williams, Dampen), SWMM's default shown in each empty field, process models as switches, and an Apply defaults button for Dynamic wave.
- New: report file options ([REPORT]: input summary, control actions, averages, which elements) and hotstart and interface files ([FILES]).
- Fixed: saving the run window always reset the report start to the start; now it only follows the start when it was the same.

**Water quality page**
- Laid out like Rainfall: a section list on the left (Pollutants, Treatment, Land uses, Coverage, Initial buildup) with one section at a time, and a list-and-details view for pollutants and land uses.
- New: **Treatment** edits node treatment expressions ([TREATMENT]), checking each one and the names it uses before saving. **Initial buildup** edits the pollutant already on each subcatchment at the start ([LOADINGS]).
- Fixed: the pollutant table's dropdowns were too narrow to read. Renaming a pollutant or land use now happens when you finish typing, so a half-typed or duplicate name no longer breaks its buildup, washoff, coverage or treatment links; renaming a pollutant also updates treatment expressions.
- Right-click (or ⋯) a pollutant or land use to duplicate or delete it, a Coverage column to make every shown subcatchment that land use, or a row to clear it. Buildup from a time series picks from the model's time series.

**Graphs**
- The legend under each graph is gone: the chips above it are the legend, and when comparing runs a small key says which is solid and which is dashed. Hover a chip to pick its line out; right-click it for the element menu.
- A graph draws up to 40 elements (was 12), each in its own colour. Past 16 the chips fold into "+N more".
- The hover readout lists values largest first and stops at ten.
- Time can read as dates or as elapsed hours, as in EPA SWMM. The CSV has both.
- Values, when comparing runs, adds the change in peak and volume.
- Save any graph as a PNG.
- The empty page offers "Graph outfall inflow".

**Scenarios**
- Online, the example models open with their alternative as a real scenario (for example drexel's "No LID (campus today)"), with its run attached, instead of only as a second set of results. The Scenarios and Runs pages now list it.
- The Scenarios page lists the scenario tree with each one's run results. Pick one to see its runs under every storm and what differs from its parent or any other scenario. The page no longer says "0 differences" when the comparison fails.
- Online, the scenario list appears without waiting for the editor to load.
- Model setup: Scenarios is now listed above Rainfall.

**SWMM manual on saturday-swmm.com**
- The EPA SWMM 5.2 User's Manual and the three-volume Reference Manual now live at [saturday-swmm.com/manual](https://saturday-swmm.com/manual/), in the site's own design: every chapter, figure, table and equation, a sidebar that follows your place, and search across all five manuals (press <kbd>/</kbd>).
- The manual is set for long reading: Source Serif text at a comfortable size and line length, Inter for headings and tables, JetBrains Mono for code and input-file lines.
- Every manual link in the app points there, and the Control rules link now opens the control rule format itself (Appendix C).

**Design pass on Model setup, Table, Profile, Graphs and Results**
- Simulation options shows one section at a time under tabs (Run, All options, Climate, Appearance) instead of one long scroll; online, the greyed desktop-only engine and 2D cards are gone.
- Shorter helper text on Simulation options, Runs, Table and Graphs; duplicate titles removed inside Simulation options and Profile.

**Saving the project (.zip) in the browser**
- Fixed: saving while a scenario was open wrote that scenario's model in place of the base model, so the base was lost from the .zip (and from this browser after a reload). The base model is now always kept, and a project that already lost it gets it back from its scenarios where it can.
- The .zip now keeps the project's coordinate system and map colours, so both come back when it's opened again.
- Background layers are saved in the .zip (in the desktop app's `gis/` layout) and come back when it's opened, here or in the desktop app. Untick **Include background layers** in the Save menu to leave them out.
- Opening a desktop project .zip now shows its vector and web background layers too.
- Save warns when a model reads a rain or time-series file that isn't in the project, which SWMM would fail to find.
- Saving a scenario's model on its own (.inp, or in a review package) points its rain files at the same folder instead of two folders up.
- Desktop: empty values in background-layer attributes are written as `null` instead of `NaN`, which isn't valid JSON.

**Fixes and a tidy pass**
- Layer style panel: it has a ✕ and a Done button, and Esc closes it.
- Table: the grid fills the page, so its scrollbars stay on screen and you can scroll sideways to every column. The ID column stays pinned.
- Graphs: the time bar is gone. Right-click an element in the list and choose **Select in inspector**.
- Results: the icon has its own colour. The Graphs sub-tab is gone, since Graphs is a top tab.
- Simulation options uses the same page width as the other Model setup pages.

**Full-page tabs and a cleaner map**
- The top bar now reads Map, Model setup, Table, Profile, Graphs and Results.
  - Table, Profile and Graphs are full pages. Profile and Graphs have a **Show on map** button that keeps the selection, and the Table's "Show on map" does the same.
  - Rainfall, Scenarios and Runs moved under Model setup. Elements is the Table tab.
- The map has no tool row:
  - **Edit** is a single toggle in a small group at the map's top right, next to Measure and ⋯. With Edit off, the map shows results.
  - Run summary and Flow lines moved to the ⋯ menu.
  - The bottom panel is gone.

**Simpler layer colours, and a taller inspector**
- A layer's colour is either **Single** or **Graduated**. Graduated can use any value: the results as they play with the time bar (depth, flow or runoff, the default), result summaries such as maximum flow or velocity, and inputs such as length, diameter or slope.
- The inspector shows every property down the full height of the right side, without a small scrolling box.

**No more map modes**
- Edit / Results / Review is replaced by two toggles on the map bar:
  - **Edit** turns the drawing tools on and off.
  - **Results** shows depths, flows and the time bar. It's on by default when the scenario has results, and it comes on by itself after a run.
- Review's jobs moved:
  - Colouring the map is now graduated colours in Layers.
  - Find by property is **Select by…** in the ⋯ menu.
  - Design checks and the cost estimate are **Design checks and cost** in the ⋯ menu.

**One bottom panel for Table, Profile and Graphs**
- Table, Profile and Graphs share one panel under the map, with one set of tabs. When it's collapsed, the tabs stay as a thin strip; click a tab to open it, and click it again to collapse.
- ⤢ fills the window with the panel. This replaces the full-page views and the beside-the-map option.
- The Table, Profile and Graphs buttons leave the map bar. Pop out moves to the panel's header, and the time bar's ✕ is gone.

**Elements table: every SWMM input, and mass editing**
- Every tab shows all of its SWMM inputs, in column groups (for example Subcatchment, Subareas and Infiltration). New columns include subarea n and depression storage, % routed, infiltration parameters (named for the model's method), snow pack, conduit initial and max flow, Geom1 to Geom4 and barrels, storage curve coefficients, orifice open/close time and weir end contractions.
- The Columns menu is grouped: show or hide a whole group at once, or "Show all".
- Keyword fields (flap gate, shapes, outfall type, route to…) are dropdowns.
- Tick rows to select them. Shift-click selects a range, and the header box selects every row shown.
- Edit tools:
  - Select by expression, such as `area > 0.5 and pct_imperv < 50`, to start, add to, remove from or narrow the selection.
  - Select the rows that are selected on the map, or send the selection to the map. "Sync with map" keeps both in step.
  - Set a column of the selected rows (or all rows shown) to a value or a formula, such as `=round(width * 1.1, 1)`, with a preview.
  - Fill down copies the first row's value to the rest. Ctrl+D in a cell does the same for a selection.
  - Paste from Excel or Google Sheets. With a header row and an ID column, rows are matched by ID.
  - Each change is one undo step.

**A tidier Rainfall tab**
- Rainfall has a section list on the left, like Model setup: Rain gages and Storms (what the model has), then Design storm, Rain record and Climate change (ways to make rain). Each opens on its own instead of one long page.
- Rain gages opens first and shows the hyetograph of the first gage's rain, with the running total.
- New Storms view lists the project's storms with their depth, duration and step. Pick one to see its hyetograph, or delete it.
- Design storm and Rain record share one layout: a single form column (location, depths, storm or period) and a large preview beside it. The location map is smaller and recentres on the model. NOAA depths are buttons that fill in the depth and duration.
- Less common steps (save into the model, use temperatures for evaporation) are folded away until opened.

**Compare shows the difference**
- While comparing with "vs …", the map shows only the change between the two runs. The Show switch is gone; to look at either run on its own, switch scenarios in the scenario menu.

**Graduated colours by attribute**
- Any SWMM layer (conduits, junctions, subcatchments and more) and any GIS reference layer can be coloured by a value, the way QGIS does it. In Layers, open a layer's style and set Colour to Graduated.
- Pick the value, a colour ramp (with Flip), and either Classes (3 to 9, with natural breaks, equal interval or quantile) or a smooth Gradient.
- Links can also get wider lines for higher values.
- A legend shows the classes in the style panel and under the layer in the tree.

**One scenario menu and a clearer map bar**
- The project, scenario, storm and compare dropdowns are now one button ("drexel · With LID · 100-yr storm"). It opens one menu with Project, Scenario, Storm (or Results, online) and Compare with, top to bottom. While comparing, a "vs …" chip with a ✕ stays in the bar.
- Map bar:
  - Edit, Results and Review are one switch with icons, on the left.
  - Only the current mode's tools show, each with a label.
  - Table, Profile and Graphs sit on the right.
  - Results gains Flow lines, and its time bar no longer needs a button.
  - While comparing, "Show: With LID | No LID | Difference" replaces the line symbols.

**Layers panel and map polish**
- Each SWMM layer has an arrow that lists its elements, with a search box for long lists. Click one to select it and zoom to it.
- Right-click any layer for its actions:
  - SWMM layers: show/hide, style and labels, list elements, select all and zoom, attribute table.
  - GIS layers: show/hide, style, zoom to, move up/down, remove.
  - Elements in a list: select or open in the table.
- Flow lines are back as a row in the Layers panel.
- The legend starts folded.
- The browser's own right-click menu is off. Text boxes and the code editor still have it for copy and paste.
- The getting-started checklist is gone.

## [0.62.0] - 2026-12-08

A cleaner workspace (one top bar, workspace tabs, one Layers tree and one dock under the map), accessibility fixes, and engine updates that ship only tested versions by default.

**Engine updates you can trust**
- OpenSWMM 6.0.0a4.dev3 (from 6.0.0a4.dev1).
- About → Updates now offers each engine at the version the latest Saturday-SWMM release was tested with. Newer engine releases are shown as untested; turn on **Offer untested engine releases** to get them as soon as they're out.
- A weekly check flags new OpenSWMM, PySWMM, EPA SWMM and Pyodide releases in a GitHub issue.
- The browser viewer's About page shows the commit it was built from and its EPA SWMM and Pyodide versions, since the website updates between releases.
- The website's example run uses the same PySWMM and EPA SWMM toolkit versions as the desktop release.

**One dock under the map**
- Attribute table, Profile and Graphs now share one dock with tabs, and only one is open at a time. It opens from the three icons at the left of the map toolbar.
- The dock sits under the map by default. One click moves it beside the map. The map/split switches are gone.
- The attribute table in the dock hides element types the model doesn't have.

**A shorter map toolbar**
- The map toolbar keeps the view and mode switchers, the Results tools, Measure and a ⋯ menu.
- The ⋯ menu holds 3D pipes, Animate flow, Changes vs parent, Select by…, Print or export… and Keep the inspector open.

**One Layers tree for SWMM and GIS layers**
- The Layers panel is a tree in the style of desktop GIS, with three groups. SWMM model has a checkbox, symbol and count for each element type, plus Labels. Reference layers holds 3D buildings, the floodplain and your GIS files and web layers. Basemap is a single dropdown.
- Click a layer to set its style and what its label shows. The table icon appears on hover.
- The separate GIS panel and the Layers and GIS toolbar buttons are gone. "Add a layer…" holds files, web layers, DEMs and Site data (US).
- Fold the panel to a thin strip with its button. The strip's Layers icon brings it back.

**One top bar and a status bar (desktop)**
- The tabs, project, scenario, storm and comparison, undo and redo, Run, Search and a single menu now share one bar. The second header row is gone.
- Overview leaves the tabs. Open it from the project menu.
- The coordinate system, simulation engine, Check model and save state move to a thin status bar along the bottom.
- History, Python console, Projects, theme, Radio, shortcuts, the SWMM manual, About and Quit are in the ☰ menu.

**Workspace tabs instead of the sidebar (desktop)**
- Six tabs across the top: Overview, Map, Model setup, Rainfall, Scenarios, Results. The flooded-node count sits on Results.
- Model setup lists Simulation options, Elements, LID controls, Water quality, Control rules, Series & curves and INP text down the left; Scenarios lists Scenarios and Runs.
- History and the Python console are icons on the right of the top bar; keyboard shortcuts, the SWMM manual and About are under one Help menu.
- Every page keeps its address, so bookmarks and links still work. Phones keep the slide-in menu.

**Layers panel on the Map (desktop)**
- Layers sit in a panel docked on the left of the map, like a GIS: SWMM layers first (show, hide, size, opacity, colour), then labels, 3D buildings and floodplain, then the background map.
- The Layers button in the map toolbar shows and hides the panel; it stays as you left it. While it is open, the map legend leaves out the element types the panel already lists.
- Each layer has a table button that opens its attribute table under the map, the same editable table as Model setup → Elements. Switch element types in its tabs; Close hides it.

**Accessibility**
- Filled buttons (Run, Open project, Add this storm…) use a darker blue so white labels meet 4.5:1 contrast.
- Links inside sentences are underlined, not told apart by colour alone.
- Every editable cell in Elements has a name for screen readers ("Invert elev. for J1").
- The map's Element types legend lists junctions, outfalls, storage and subcatchments, not only links.
- A "Skip to content" link is the first thing the Tab key reaches.
- Sidebar group headings, empty element tabs and the Rainfall map marker pass the automated accessibility check.

## [0.61.0] - 2026-12-02

The Downtown Exton example, reviewed like an engineering model and checked against USGS.

**Checked against USGS StreamStats**
- Watershed outline from USGS StreamStats (8.42 sq mi): the lidar tracing had pulled in 750 acres that drain elsewhere.
- Outlet peaks vs the Pennsylvania regression (SIR 2019-5094): 10-year 1,697 vs 1,620 cfs (+5 %), 100-year 3,830 vs 3,260 cfs (+17 %), 2-year 897 vs 715 cfs (+25 %). Recorded in `validation.json` and ATTRIBUTION.md.

**Fixed in the app: NLCD imperviousness was about double (Site data and delineation)**
- MRLC's files declare 0 as "no data", but 0 % impervious is a real value; those cells were dropped from the average. Now masked by the polygon only, with cell centres inside (or touched cells for a sliver). Exton's area-weighted imperviousness went from 31.8 % to 21.7 %, in line with NLCD.

**A model that makes sense**
- Unmapped swales traced on the lidar wherever 35 acres or more drain (13.8 mi), so headwater areas no longer run overland for a mile and a half.
- Creek sections end 15 ft above the bed (no more 60 ft deep creek nodes on steep valley walls).
- Drop manholes on steep ground: pipes at most 10 % (a few hillside pipes steeper), 2 ft cover kept, at most a 6 ft drop.
- Outfalls that sit below the creek bed: the system is raised as far as cover allows, then the outlet channel runs down along the creek to where it can drain.
- Outlet channels and basin outlets go down the land to just above the creek bed.
- Looped pipes run from the higher end to the lower; no pipe end below its manhole.
- Rational sizing with C = 0.30 + 0.65 × imperviousness for the C/D soils.
- Result: no SWMM warnings, routing continuity 0.38 %, flooding 0.8 million gallons in the 10-year storm (from 3.5).

**New scenario: upsized culverts**
- The 15 culverts whose roads overtop in the 10-year storm rebuilt 2.5 times as wide: roads overtopping drop from 15 to 2 (1,107 to 38 cfs), and the outlet peak rises 3.6 %, the downstream trade-off.

`scripts/audit_exton.py` reviews the model (cover, slopes, sizes, velocities, depths, subcatchments, continuity, flooding).

## [0.60.0] - 2026-12-02

The Downtown Exton stormwater example, rebuilt over the whole watershed, with its GIS data online.

**A cleaner, more realistic model**
- The whole 9.5-square-mile Valley Creek watershed above the outlet, traced from USGS 3DEP lidar: no more rectangular detail area or lumped upstream blocks.
- 1,122 real inlets, 1,105 pipes and 52 detention basins (Chester County inventory); 1,374 subcatchments, each the land that drains to its inlet, basin or creek reach, with smoothed outlines.
- 218 lidar creek cross-sections, culverts and road-overtopping weirs at every crossing.
- Outlet channels follow the terrain to the creek instead of straight lines.
- Inlets take sheet flow up to 10 acres; bigger concentrated flows pass by to the creek.
- Detention basins sized for everything that reaches them; basins below their creek keep dead storage under the outlet.
- Storm systems raised where their outfalls sat below the creek bed.
- Flooding in the 10-year storm is down to what the system really can't carry (3.5 million gallons, from 27); routing continuity 0.6 %.

**GIS layers**
- Shipped with the example: the traced watershed, NHD streams, detention basins, the county's storm pipes, inlets and MS4 outfalls as published, and SSURGO soils.
- Live from the public servers: USGS lidar hillshade, NLCD 2021 imperviousness, FEMA flood hazard zones, and Chester County parcels and buildings.

**Map layers**
- ArcGIS web layers keep extra parameters in the address (for example `?layers=show:11`), so one layer of a map service can be shown.

## [0.59.0] - 2026-12-02

New example: **Downtown Exton stormwater** (Exton, Pennsylvania), built entirely from public GIS, in the browser viewer and the desktop app.

- West Whiteland Township's real storm sewer inventory (Chester County): 570 pipes, inlets, manholes, 85 outfalls (recorded outfall pipe sizes and materials) and 27 detention basins.
- Valley Creek and Lionville Run through the Lincoln Highway / Pottstown Pike crossroads as open channels, with 112 cross-sections cut from USGS 3DEP lidar, culverts at every road crossing and road-overtopping weirs.
- Inlet drainage areas traced over the lidar terrain; the 9-square-mile watershed above downtown lumped by where it enters.
- Imperviousness from NLCD 2021 and Green-Ampt soils from NRCS SSURGO, applied with the app's own Site data tools; detention stage-storage from the lidar surface.
- NOAA Atlas 14 rainfall: 10-year 24-hour design storm, plus 2- and 100-year storms and a 100-year 1-hour cloudburst in the storm library.
- Two runs to compare: existing culverts (the 10-year storm overtops Lincoln Highway and Pottstown Pike, where flooding is reported) and wider crossroads culverts.
- GIS layers: streams, detention basins, building footprints and soils.

Pipe sizes (except outfall pipes), inverts, culverts and basin outlets are assumed; see examples/Exton_Stormwater/ATTRIBUTION.md. Rebuild with `python scripts/build_exton_example.py`.

## [0.58.0] - 2026-11-29

Zooming the profile now shows on the map what the profile is showing.

- Scroll or drag-zoom in the profile and the stretch in view is drawn bold on the map, with its manholes ringed and the rest of the route dimmed.
- Pipes cut by the edges of the zoom are trimmed to the visible part, so the map matches the profile exactly.
- The highlight follows as you zoom in and out, and clears when you reset the zoom (double-click or the reset button) or close the profile.
- Works in the docked profile and the popped-out profile window.

## [0.57.1] - 2026-11-24

Fixes from a full debug sweep of every page at desktop, laptop and phone widths, in dark and light themes, plus end-to-end workflows (run, storm matrix, scenarios, edits, undo).

- Phone layouts: page header actions wrap; the Elements table search, Console picker and Series & curves tabs fit narrow screens.
- Tab bars scroll sideways instead of spilling off the page.
- Elements table: editable cells are sized to their values, so IDs and numbers aren't cut off.
- No more 404 noise in the console when a model has no impervious or soils data.
- Run summaries don't request a summary before a run exists.
- Results → Graphs opens on the busiest element (deepest node, highest-flow link, or peak-runoff subcatchment).
- Runs shows "No flooding" instead of "0 MG".

## [0.57.0] - 2026-11-24

### Added
- **Northeast Philadelphia sanitary sewer example** (in the app's examples and on the viewer's start page): a separate sanitary system from Bustleton's streets to the Northeast Water Pollution Control Plant in Bridesburg, serving about 144,000 people. It includes:
  - About 780 pipes on the city's street centrelines and the Pennypack Creek valley, with ground from USGS lidar.
  - Dry-weather flow from the city's parcels, with weekday, weekend, daily and monthly patterns, plus groundwater infiltration.
  - RDII unit hydrographs, wetter in spring.
  - A creek-crossing pump station, and the plant's four-pump influent station.
  - A wet-weather equalization basin with a controlled drain gate, and an emergency relief overflow.
  - 14 control rules.
  - Holmesburg, Tacony and Mayfair as lumped trunks.
  - A Bustleton I/I reduction scenario, 10- and 100-year design storms, and Pennypack Creek and the 1842 buried streams as map layers.
  - The pipes and works are assumed for the demo, not PWD's system (see ATTRIBUTION.md).

### Changed
- **The report is part of Results:** Results has Summary, Report (print or save as PDF), Graphs, Compare runs, Calibration and Report file (the engine's .rpt) tabs, and the tab is in the address. Report is no longer a separate sidebar item; old links open the Report tab.

### Fixed
- Models with `LINK_OFFSETS ELEVATION`: the profile, the 3D view, slope and cover (in design checks and colours) treated offsets as heights above the invert, putting pipes far too high and failing cover checks. They now use the offsets as elevations.
- Force mains are no longer listed as problems for running full.
- The printable report says "SWMM model results" rather than "Stormwater", so it fits sanitary models.

## [0.56.0] - 2026-11-24

### Fixed
- The Layers button opens again. Its panel was being cut off by the map toolbar since v0.54.3.
- 3D buildings show on every basemap. They were drawn underneath the basemap when buildings were on from the start, so streets and satellite tiles covered them.

### Added
- **Map colours, fully adjustable** (Review → Color):
  - Engineering classes to start from for capacity (max/full flow and depth), velocity (self-cleansing and scour limits, US or SI), flooding and surcharge duration, slope, cover, imperviousness and runoff coefficient. Each comes with a note saying what the classes mean.
  - Natural breaks, quantile, equal interval, rounded intervals, standard deviation or manual limits, with 2 to 9 classes.
  - 14 palettes, most of them colour-blind safe, any of which can be reversed. You can also pick any class's colour yourself and type its limits.
  - Thicker lines for higher classes, a colour for "no value" (for example "Not flooded"), and a count of elements in each class.
  - Changes show on the map as you make them, and the choices are remembered for each property.
- **Rainfall as a hyetograph:** rainfall in Graphs and on the Rainfall page is drawn as bars. The Rainfall page also shows the running total, and the Values table gives the total depth that fell (in or mm) for the window shown.
- **The profile has its own player:** with the profile open, play, Peak, All peaks and Record sit under the profile, and Record saves a video of the profile itself.
- **GitHub, coming later:** a preview on the History page (and "Save to GitHub" in the Save menu) of planned features: saving projects to GitHub, opening projects from it, working together, and reviewing changes as pull requests.

### Changed
- The sidebar fits without scrolling: shortcuts, theme, manual, about, quit and collapse share one row of icons, and the menu tightens on shorter screens.

## [0.55.0] - 2026-11-24

### Added
- **Series & curves**, a new page in the sidebar under Rainfall, for the data the model shares between elements:
  - **Time series:** grouped by what uses them (rainfall, inflows, outfall stage, climate), with a graph, totals, and a table you can type in or paste spreadsheet cells into. Import from SWMM time series and rain files, CSV, TSV or cells copied from Excel; files with several value columns make one series per column. Scale every value at once, or point a series at an external file. Rows with times out of order are highlighted.
  - **Curves:** every SWMM curve type, with axes in the model's units, a plain explanation of each type, and a warning when X values don't increase.
  - **Time patterns** (new): monthly, day-of-week, hourly and weekend-hourly multipliers. Drag the bars or type the factors, make them average 1, or start from example residential or commercial shapes.
  - **Dry-weather flow** (new): every node's average flow and patterns in one table, with the whole system's flow over a week and its peaking factor. Add nodes, set flows from population and water use per person, and give many nodes the same patterns at once.
  - **Unit hydrographs (RDII)** (new): RTK unit hydrographs with a rain gage, short, medium and long responses, optional initial abstraction, values for each month, a graph of the triangles, and the sewersheds (nodes and areas) that use each one.
  - Each item shows what uses it. Renaming one updates every use (gages, inflows, pumps, storage, dry-weather flow and so on), and names used but not defined are listed with a button to create them.

### Changed
- Curves are no longer a tab on the map; they're on the new page.
- When the inspector is too narrow for all its tabs, the last ones move into a "More" menu instead of being cut off.

## [0.54.3] - 2026-11-24

### Fixed
- The top bar and the map toolbar no longer cut off on smaller screens. As space runs out they tighten in steps: the coordinate system and engine show as icons, then the storm, results and comparison, then the scenario and project names are capped. On the map toolbar, the tools on the right drop their names first, then the rest. Every item keeps its name in its tooltip, and the menus still show the full names. If the map toolbar still can't fit, it scrolls, with a fade at the edge. "Saved to computer" shortens to "Saved" (and then to its check mark) on narrower screens.

## [0.54.2] - 2026-11-24

## Online fixes: blank screen, Run after switching storm

- **Fixed a blank screen online** when opening the scenario manager before the in-page editor had started (for example just after reloading). The scenario list used then was missing a field the manager reads. The header now also has its own error catcher, so a problem there shows a small "Try again" instead of blanking the app.
- **The Run button after switching storm or scenario:** it no longer says "Up to date" when the results shown are from another storm or scenario. It says Run, and its tooltip says that pair hasn't been run yet.
- **Scenario lists refresh** once the in-page editor has started, instead of keeping the short list read before it. While it starts, the scenario menu says "Loading the scenarios…".
- The scenario menu shows one results dot per row (it showed two), and online the dot now reflects runs made in the browser.

## [0.54.1] - 2026-11-24

## Online: "Saved to computer"

The online Save button now says what it means. Every change is always kept in the browser; the button is about the copy on your computer.

- "Saved to computer" when the copy on your computer matches; "Save to computer" (with a dot) when it is out of date.
- A project with scenarios or storms is saved as the project .zip (every scenario, storm and saved version): Ctrl+S and the button save the .zip. A single model is saved as its .inp, as before.
- The Save menu explains this, and offers both: "Save the project (.zip)" and "Save this model (.inp)".
- A project .zip opened from your computer counts as saved; one saved from History counts too.

## [0.54.0] - 2026-11-24

## The online version looks and works like the desktop app

Everything in the desktop app is now in the online version too. Most of it works there; what needs the desktop is shown greyed out with a "Desktop app" tag, so the two look the same.

**Now working online** (the desktop's own Python code, running in the page):
- **Scenarios that inherit**: the scenario menu and breadcrumb, the scenario manager (tree, drag to move, lock, push to parent, make Base…), "Changes vs parent" on the map, changed values marked in the inspector and tables. Base edits flow down to every scenario.
- **Design storms**: the project's storm list and the storm menu; runs use the chosen storm.
- **Runs**: the scenario × storm grid, and running several cells one after another in the page. Every run is kept with its scenario and storm, and switching scenario shows its results.
- **History**: saved versions (one kept automatically before each run), what changed since, restore.
- **Python console**: scripts run in the page (Pyodide) against MODEL_INP; pyswmm still needs the desktop.
- **Simulation options**: the desktop's page, including the simulation window and climate.
- **Notes**, observed data for calibration, sensitivity runs, "Add to storms", the run and check shortcuts (Ctrl+Enter, Ctrl+Shift+K) and every command in search.
- **Project .zip files**: Save → "Download the project (.zip)" and History → Project (.zip) / Review package. A project .zip from the desktop app (with scenarios and storms) opens online, and the other way round.
- Save names the file after the scenario that is open, so a scenario is never saved over the base model.
- Everything (scenarios, storms, versions, notes) stays in the browser between visits.

**Shown greyed out online** (needs the desktop app): choosing and updating engines, 2D surface flow (OpenSWMM 6, meshing, boundaries), USGS / NLCD / SSURGO site data, DEMs, Git, pinning runs, online EPSG search, a project folder on disk, Quit.

Desktop app: switching scenario or storm no longer depends on the run service being importable (needed by the online version).

## [0.53.0] - 2026-11-24

## Website: the real app, recorded

The landing page now shows the app itself instead of drawings and mock-ups.

- **Hero:** the Drexel University campus in 3D, with buildings, pipes coloured by flow and moving flow particles as a design storm passes, recorded in the browser viewer.
- **"See it working" tour:** four chapters, each a recording of the real app, played one after another, with a progress line under each chapter title. Edit, then run (change a pipe, run EPA SWMM 5.2 in the page, see the new peaks); Follow the water down the line (a profile played through the storm); Compare two runs (peaks with green infrastructure, then the change from the campus as it is today); Scenarios that inherit (the scenario manager and the map's changes overlay).
- Videos play only while on screen, can be paused, and don't start on their own for people who turn off animation.

## App

- "Changes vs parent" on the map marks changed elements in amber instead of blue, so they stand out against the blue pipes of Edit mode.
- The scenario changes list shows numbers without trailing zeros (4 → 6, not 4.00 → 6.0), and a conduit's size is labelled "Diameter or height" instead of "Geom1".

## [0.52.3] - 2026-11-23

## Website: see it working

The landing page has a new "See it working" section: small live copies of the app's own screens that animate and respond to clicks.

- Check the model, then run it: the pre-run checks, a run colouring pipes by capacity, and an error that explains itself.
- Scenarios that inherit: a fix in Base flowing down the scenario tree, with the changed value marked and a reset to the parent.
- Results on the map through the storm: a time bar that plays the run back, with a hydrograph and a moving cursor.
- Runs in your browser: opening an .inp and running EPA SWMM 5.2 in the page, with nothing uploaded.

## [0.52.2] - 2026-11-23

## Website: engines table

- The website and README no longer list flow accumulation as an engine; the engines table shows EPA SWMM 5.2 and OpenSWMM 6.

## [0.52.1] - 2026-11-23

## Map labels start off, on IDs

- Map labels are off by default. When you turn them on (Layers → On the map → Labels), every element type shows its ID.
- Earlier label settings are reset once to this default; pick other values per element type in Layers.

## [0.52.0] - 2026-11-23

## A GIS view by default for models that have a location

The map's background and 3D buildings are now remembered for each model instead of for the whole app.

- A model with a coordinate system (the Drexel campus and LID examples, or any of your own with a CRS set) opens with the streets background and 3D buildings (tilt the map to see them).
- A brand-new model from New model opens on the plain grid with 3D buildings off, ready for drawing.
- A model with no coordinate system stays on the plain grid, as before.
- Changing the background or 3D buildings in Layers is remembered for that model only.

## [0.51.0] - 2026-11-23

## Labels per element type

In Layers → On the map, labels now have a choice for each kind of element in the model, not just "nodes" and "links":

- Junctions and storage: ID, invert elevation, rim/top elevation or depth.
- Outfalls: ID, invert elevation or outfall type.
- Conduits: ID, size, length, slope or Manning's n.
- Pumps: ID, pump curve or initial status. Orifices and weirs: ID, type, size/height, offset or crest height. Outlets: ID or inlet offset.
- Subcatchments (new): ID, area, % impervious, width, slope, outlet or rain gage, drawn at the middle of each area.
- Any type can be set to "No labels".

Only the element types in the model are listed. An earlier "Nodes show" / "Links show" choice carries over.

## [0.50.0] - 2026-11-23

## Scenarios that inherit

Scenarios now follow their parent, field by field, the way the scenario review proposed.

- **Changes flow down on their own.** Edit Base and the change reaches every scenario below it, through any depth, except where a scenario has its own value for that field. There is no "Update from parent" step any more. Undo and redo flow down too, and edits made to the .inp outside the app are picked up.
- **When a parent changes something you also changed**, the scenario keeps your value and shows a note: take the parent's value or keep yours.
- **See what is inherited and what is changed.** The inspector says "1 value changed here; the rest come from Growth 2040", marks each changed field and offers a one-click reset to the parent's value. The Elements table has a "Changed here" filter and marks changed cells. The map has a "Changes vs parent" overlay: green for added, blue for changed, dashed grey for removed.
- **The scenario manager is a tree.** Drag a scenario onto another to move it; its own changes come along. Right-click for Switch, New child, Duplicate, Add a parent above, Rename, Lock, Make this the Base, and Delete (or Delete with its children). The detail pane lists every change with before → after values, and lets you reset it, push it up to the parent, or apply it to the siblings, one at a time or in bulk.
- **Lock a scenario** to freeze it (for a submitted design, say). It skips parent changes and shows how many are waiting until you unlock it.
- **Runs follow the tree.** A scenario whose model changed because its parent changed is marked out of date, and "Run the N out-of-date scenarios" runs them all.
- The header's scenario menu shows the path (Base › Growth 2040 › Bigger pipes) and each scenario's changes, notes and lock.

## [0.49.0] - 2026-11-23

## Rename results

In the browser viewer's results menu, right-click a name (or double-click it, or use the pencil) to rename it, and press Enter to keep the new name. The × removes a result from the list. New browser runs are named by time, for example "Run at 15:04 (EPA SWMM 5.2)", so repeated runs can be told apart.

## [0.48.0] - 2026-11-23

## Run says when the results are up to date

The Run button now shows whether the results match the model:
- **Up to date** (outlined, with a tick): nothing has changed since the results were made. Clicking it says so and offers **Run anyway**, instead of running the same model again.
- **Run again** (with an amber dot): you changed the model after the last run, so the results shown are from before. The tooltip says so.
- **Run**: there are no results yet.

This works in the desktop app and in the browser viewer. In the viewer, results you add from files count as matching the model they were added with.

## [0.47.0] - 2026-11-23

## A clear Save button, and no failed runs in the results list

**Save.**
- **Browser viewer:** a Save button sits next to Run. It's highlighted, with a dot, while there are changes not yet saved to your computer, and shows Saved with a tick once they are. Save (Ctrl+S) writes the .inp. In Chrome and Edge, later saves go to the same file; in other browsers it downloads. The arrow next to it has Save as… (Ctrl+Shift+S). A new model counts as unsaved until you save it.
- **Desktop:** the header shows Saved, because every change is already written to the .inp. Its menu explains that and has Save a copy (.inp). Ctrl+S confirms it's saved.

**Failed runs.** A failed browser run no longer adds a "Browser run (failed)" entry to the results list, and any already there are cleared. Its report, with SWMM's errors, opens from the error message's "Open the report", and in INP text → Report.

## [0.46.0] - 2026-11-23

## Edits save as you go, and errors say what to do

**No more Apply changes.**
- **Inspector:** a field saves when you leave it, press Enter or pick from a list. A line under the fields shows Saving… and then Saved, and Undo (Ctrl+Z) takes it back. Esc puts a field back to its saved value. Only the fields you changed are sent.
- **Elements tables:** a cell saves when you leave it or press Enter. Fill and paste save straight away too. A row that can't be saved keeps your edit, with Retry and Discard.

**Errors you can act on.**
- **In the inspector,** a value that can't be saved is marked in red at its field, with what's wrong and how to fix it. Text in a number field is caught before saving. "Show me" jumps to the field.
- **The model refuses values SWMM would stop on** and says which field and why: zero or negative lengths, roughness, sizes and areas; % impervious over 100; links to nodes that don't exist, or that start and end at the same node; outlets and rain gages that don't exist; an initial depth above the max depth (SWMM error 138); and a pump's startup depth not above its shutoff (error 122).
- **Error notifications can be clicked.** They open what happened and how to fix it, with the original message and a copy button. Errors from tables have "Show me", which goes to the cell. Common SWMM error codes (103–213, 317–319) and problems like a lost connection, a file open in another program or a duplicate ID now come with a plain-language fix.

## [0.45.0] - 2026-11-23

## Subcatchment outlets on the map

A fine dotted line now runs from the centre of each subcatchment to its outlet, a node or another subcatchment, so you can see where each one drains. It shows once you zoom in, so large models stay uncluttered, and it is hidden with subcatchments.

## [0.44.1] - 2026-11-23

## New models open without 3D buildings

Creating a new model turns 3D buildings off, even if you had them on for another model. Turn them back on from the 3D menu on the map.

## [0.44.0] - 2026-11-23

## Climate in Simulation options, and the status report beside the INP

**Climate and evaporation** is a new panel in Simulation options, grouped like EPA SWMM's Climatology editor:
- **Evaporation:** a constant rate, monthly averages, a time series, from temperatures (Hargreaves) or from the climate file with pan coefficients. Optionally only in dry periods, and an optional soil recovery pattern.
- **Temperature:** a time series or a climate file, with an optional start date.
- **Wind speed:** monthly averages, or from the climate file.
- **Snowmelt:** rain/snow temperature, ATI weight, negative melt ratio, elevation, latitude and longitude correction.
- **Areal depletion:** for impervious and pervious areas.
- **Monthly adjustments:** temperature, evaporation, rainfall and soil conductivity.

Units follow the model (US or SI). Lines the panel doesn't cover are kept. A warning shows when a setting is missing what it needs, for example evaporation from temperature with no temperatures set.

**Rainfall → Continuous record** has a new **Temperature for evaporation** panel. It writes the record's daily highs and lows to climate.dat and sets the model to read them, with evaporation from temperature at the location's latitude. "Save to the model" has a switch for the same. Wind speed, snowmelt and areal depletion lines already in the model are kept.

**INP text → Report** shows SWMM's status report (.rpt) from the last run:
- Its sections are listed in the sidebar.
- Errors and warnings are highlighted, with counts at the top.
- Continuity errors are coloured: green under 1 %, amber to 5 %, red above.
- Find in report, with next and previous.
- Copy and download.

## [0.43.1] - 2026-11-23

## Example pictures on the start page

The network pictures on the browser viewer's example cards were missing from 0.43.0. They're included now.

## [0.43.0] - 2026-11-23

## A clearer start page, and new models drawn at a usable scale

**New models start at a usable scale.** Elements in a new model were drawn tiny, kilometres apart, because the map opened zoomed out to the whole coordinate system, or to the whole world on a plain grid.
- A new model on a plain grid now opens at street scale.
- A new model with a coordinate system shows **Find your site**, a place search (OpenStreetMap Nominatim) that moves the map there.
- Clicking to place an element while zoomed far out zooms in on that spot first, so elements land at a sensible size and spacing.
- New pipe lengths and subcatchment areas are in the model's own units (ft and acres, or m and hectares), even when the map's coordinate system uses other units.
- New pipes default to 12 in, or 300 mm in a metric model.

**Browser viewer start page.**
- **New model** and **Open your files** are two clear cards at the top. You can drop files anywhere on the page.
- The examples are cards, each with a picture of its network, where it is, its size, a short description and what's in it.
- **Model library** has moved from the Project menu to the start page. The library has a **Back to start** button.

## [0.42.0] - 2026-11-23

## Map first, and choose where a model opens

- **Sidebar order.** Map is now the first item under Model, and INP text the last.
- **Where a model opens.** A model opens zoomed to fit all of it. To open it somewhere else, move the map there, click the new bookmark button under the zoom buttons and choose **This view**. The button turns blue while a saved view is set. Choose **The whole model** to go back. The view is saved per project in this browser. The extent button and Home still zoom to the whole model.
- In Edit mode, zooming to the whole model leaves room for the tools dock at the bottom.
- **Profile.** The Tune button (the depth melody) is gone from the time bar.

## [0.41.0] - 2026-11-23

## A cleaner Rain gages section

The rain gage and rain file panels at the bottom of the Rainfall page are now one **Rain gages** section, and you can edit gages right there:

- **One row per gage.** Choose what it reads (any time series in the model or rain file in the project), how its values are recorded (intensity, depth per step or cumulative), how often, and the units for a file. Changes save to the model straight away and can be undone.
- **Rename a gage** by clicking its name. The subcatchments that use it and its map symbol follow.
- **Add gage** makes a new one, and a rain file no gage reads offers "Add a gage for it".
- **See the rain** a gage reads with the eye button, for time series as well as files. The chart is in rain rate with units, and follows the light or dark theme.
- **Subcatchments** shows at a glance whether every subcatchment uses the gage, with "Use for all" next to it when not.
- Deleting a rain file now asks first and says which gages read it.

**Save to the model instead** (under Add to storms) now lets you pick an existing gage or a new one, with switches to use it for every subcatchment and to match the simulation dates.

On phones and tablets each gage stacks into a short form, with its actions beside the name.

New gages go straight after the existing ones in [RAINGAGES] rather than after a blank line.

## [0.40.0] - 2026-11-23

## New model, and the edit tools move onto the map

**New model.** You can now start an empty model from the Project menu, the Project page, the welcome page, the viewer's home page, or the command palette (Ctrl K → "New model"). Pick a name, US or SI units, flow units, infiltration method, routing and a start date, and optionally a coordinate system. The model opens on the map in Edit mode, ready to draw. On the desktop it goes in a folder you choose; in the browser viewer it stays in the browser.

**Edit tools dock.** In Edit mode the drawing tools now sit in a dock at the bottom of the map, with an icon and a label for each, grouped as Select · Junction / Outfall / Storage · Link · Subcatchment / 2D area · Delete. They were small buttons in the crowded row above the map. On phones the dock shows icons only.

Each tool has a key, listed in the tooltips and the ? sheet: V select, J junction, O outfall, S storage, L link, A subcatchment, M 2D area, D delete.

The legend, the Getting started card and the viewer's loading note move up out of the dock's way.

Also fixed: a new model's start date could be yesterday after midnight outside UTC.

## [0.39.2] - 2026-11-23

Split view, steadier.

- **The Map / Profile / Graphs / Curves tabs no longer jump across the screen in split view.** They stay at the start of the map's tool row whether the map or a pane is showing. The pane beside or below the map gets a plain title. In a full-screen Profile or Graphs view the tabs sit in the same place too.
- **The Profile never opens empty.** With nothing selected, it shows the network's longest run to an outfall (the main line), highlighted on the map. Selecting a node or pipe changes it, as before.

## [0.39.1] - 2026-11-23

A lighter comparison switch, and every page checked on phones, tablets and laptops.

- **The map's "Show" switch is now three small icons** while comparing: a solid line (this run), a dashed line (the other) and Δ (the change). Hover names each, and the header's "vs …" already says which runs these are. The other map tools keep their labels.
- **Tested every page at 390 px (phone), 768 px and 1024 px (tablet) and 1280 px (laptop)**, in the browser viewer and the desktop app. Fixes:
  - **Header on phones:** project and scenario (or results) only, readable in full. Storm, comparison, coordinate system, Redo and the edit-history menu are hidden there; they're on their own pages.
  - **Header on tablets:** the coordinate system, engine, Check model and Add files show as icons below 1024 px, named on hover. The comparison chip shrinks to "vs ┄", and breadcrumb names never collapse to a single letter.
  - **INP text on phones:** the section list is a dropdown above the content, so the text gets the full width.
  - **A stray "© OpenStreetMap" badge** from the hidden map no longer floats over other pages on phones.
  - **The "Starting the editor" note** stays on one line on narrow screens.

## [0.39.0] - 2026-11-22

Comparison moves into the header, and the Rainfall page works in the browser.

- **Comparing is now part of the header breadcrumb.** It reads "drexel / With LID / Model rainfall **vs ┄ No LID**", with the same dashed line used for the other run on the map, in Graphs and in the Profile.
  - When you aren't comparing, a small **Compare** sits there instead. Its menu has the scenarios and earlier runs, "Make … the current one" and "Stop comparing".
  - It shows on every page, not just over the map. The floating bar is gone.
  - Labels drop what both runs share ("· Model rainfall"), so the breadcrumb stays readable.
- **What the map shows while comparing** is a "Show" switch on the map's Results row: this run, the other one, or the change. The other tools shrink to icons meanwhile, so the row fits.
- **Rainfall in the browser viewer**: the full page, not just the rain gage list.
  - **NOAA Atlas 14 loads without any server.** NOAA blocks other websites from fetching its data, but its own map loads the numbers as a script. The viewer loads that script in a sandboxed frame that can't touch the page and reads the depth table from it, in about a second. No proxy and no dependency on another site.
  - Open-Meteo rain records and forecasts are fetched by the browser directly.
  - **Put it in the model** saves the rain file and points a rain gage at it; the browser run then uses it.
- **Design storms start when the model does** (in the app too), so a saved storm falls inside the simulation window without a second step.
- **Fixed: browser runs now include the project's rain files.** Before, a model reading a rain file failed in the browser with SWMM error 317.

## [0.38.0] - 2026-11-22

History: saved versions of the model, what changed, and Git.

- **History** (new page under Model):
  - **Every saved version in one timeline**: one is kept automatically before each run, and you can save your own with a name ("30 % design, pipes upsized on Market St").
  - **What changed**: element by element, from any version to the model now or to another version, with each line before and after. **On the map** jumps to the element.
  - **Restore** any version. What's there now is saved first, and Ctrl+Z undoes it. Download any version as an .inp, and rename one to keep it for good.
- **Git, if you use it**: "Track this project with Git" makes the folder a repository, with results, caches and restore points ignored. Saving a version can then commit the model, scenarios, storms and rain files too. Saturday-SWMM never pushes or pulls.
- **Share the whole project**: Project (.zip) packs the model, scenarios, storms, rain files, GIS layers and named versions, without results. The review package (model and results for the browser viewer) is still next to it.
- The Overview's version list is now called Versions and links to History.

## [0.37.0] - 2026-11-22

Delineate subcatchments from the DEM.

- **Right-click the map → "Delineate the area draining here"** (desktop app, with a DEM layer).
  - The point snaps to the strongest flow path nearby, and every DEM cell that drains to it is traced.
  - The area shows on the map with its size, mean slope, longest flow path and SWMM width (area ÷ flow path).
  - Imperviousness comes from NLCD land cover if it has been downloaded under GIS → Site data; otherwise 50 % is assumed and labelled as such.
- **Create subcatchment** adds it with that outline, area, width, slope and imperviousness, draining to the nearest node. Rename it or change its outlet first if you like; Ctrl+Z undoes it.
- It uses the same pit filling and D8 flow directions as flow accumulation, on the DEM in the project's coordinate system. It never resamples finer than the DEM itself, and repeat clicks reuse the grid, so each takes well under a second.

## [0.36.0] - 2026-11-22

Water quality, CAD drawings, property labels and printable maps.

- **Water quality** (new page under Model):
  - **Pollutants**: units, concentrations in rain, groundwater, RDII and dry-weather flow, decay and co-pollutants.
  - **Land uses**: street sweeping, plus buildup and washoff for each pollutant. Pick a function and its coefficients are named for you ("Max buildup, lb per acre", "Rate constant, 1/day", "Concentration, mg/L").
  - **Coverage**: a grid of subcatchments by land use, with totals. Save is held back while any subcatchment adds up to more than 100 %. Pasting from Excel works.
  - Renaming a pollutant or land use updates everything that refers to it. If the model tracks nothing yet, **Add TSS** gets you started.
  - Works in the browser too: the edits run with EPA SWMM 5.2 and the report gains its washoff and quality tables.
- **CAD and GPS files as map layers:**
  - **DXF drawings** (AutoCAD, Civil 3D, MicroStation) open in the app and the browser: lines, polylines, points, circles, arcs and text, by CAD layer. DXF has no coordinate system, so it's read in the project's; blocks and hatches are skipped, and the import says how many.
  - **GPX** tracks, routes and waypoints.
  - In the app, **MapInfo** (.tab, .mif) too. A DWG gets a clear "save it as DXF" message.
- **Labels can show properties, not just IDs** (Layers → Labels):
  - Nodes: invert (IE), rim (RIM) or depth.
  - Pipes: size (18 in, 450 mm), length, slope (worked out from the end inverts and offsets) or Manning's n.
- **Print the map** (Print on the map's tool row):
  - A page with title, subtitle, notes, the map as on screen (labels included), its legend, a scale bar, a north arrow, the date and a basemap credit.
  - Print it, save it as a PDF, or download a PNG, in Letter, Tabloid, A4 or A3 landscape.

## [0.35.0] - 2026-11-22

Power-user tools for bulk work, and more room for the map.

- **Elements table, made for bulk edits:**
  - **Filters**: a filter under every column. Type `> 5`, `<= 0.5`, `!= 0`, a range like `0.1-0.5`, or words (contains, or `=MH1` for exact).
  - **Set every shown value**: pick a column, type a value, Set. Everything shown changes, ready to review and save.
  - **Excel-style editing**: Ctrl+D copies the value from the row above, and pasting a block from Excel fills across rows and columns.
  - **Columns**: choose which show, per tab.
  - **Compact rows**: about twice as many on screen.
  - **Save N changes** now saves every row in one step, so one Undo takes it all back.
  - An empty filter result says so ("Nothing matches the filters. Show all"), not "No conduits in this model yet".
- **Select by property, in any map mode:** "Select by…" on the map's tool row (or "Select property" in Ctrl K search) finds elements such as pipes with diameter < 12 in and slope < 0.5 %.
  - Edit the selection all at once in the inspector.
  - Or use **Open in table** to see just those rows in the Elements table.
- **Zoom to selection fits everything selected**, not just the last element picked.
- **One row of map tools:**
  - Map / Profile / Graphs / Curves and the split-view buttons now sit at the start of the tool row.
  - The scenario comparison floats over the map.
  - Profile and Graphs have their own header for switching back.

## [0.34.0] - 2026-11-22

Split view: work on the map, the long section and the graphs at the same time, the everyday layout in desktop modelling tools.

- **Two new buttons beside the Map / Profile / Graphs / Curves tabs**: put the view you pick beside the map or below it, instead of over it. Click the button again for one view at a time.
- **The pane follows the map:**
  - Select a node or pipe and the profile runs from there to the outfall.
  - On Graphs, the selection is graphed, with the comparison run if one is set.
  - "Pick on map" works without leaving the profile.
- **Drag the pane's edge to resize it.** The size is remembered for each layout. By default the pane takes a fair share of the space, so the map never disappears.
- **The time bar under the map drives the pane too.** In a narrow pane, the Graphs element list sits above the graphs.
- The map now redraws whenever its space changes (a pane opening, the sidebar collapsing), not only when the window is resized.

## [0.33.0] - 2026-11-22

Interface fixes from the review, so the app reads as consistently as it works.

- **One name for each thing**, in the app and the browser viewer alike: Projects, Rainfall, Check model, and INP text (it's an editor now, not a viewer).
- **The engine shown is the one that produced the results.** The viewer's Overview no longer says OpenSWMM 6 for EPA SWMM 5.2 results.
- **Flood volumes say how precise they are.** SWMM's report gives them to the nearest 1,000 gal (or L):
  - Small volumes show as approximate (≈4,000 gal).
  - A flooded node reported as 0 shows as "< 500 gal".
  - The run summary shows flooded nodes and flood volume as two separate numbers.
- **Unknown addresses go to the Overview** (or the start page), not a blank page.
- **Radio has moved out of the sidebar.** Turn it back on in Settings → Appearance, or play it from search (Ctrl K).
- **The viewer's start page says it edits and runs models.**
- **One Undo**, in the header; the copy in the map toolbar is gone.
- **Results opened from files no longer cover the map with the run summary.** It still opens after a run.

## [0.32.0] - 2026-11-22

The browser viewer can now edit models, not only view them. It runs the desktop app's own Python code in the browser tab (Pyodide), so edits behave exactly as they do in the app.

- **Edit online**: on the map (draw, move, delete, reverse, set lengths), in the Elements table, Simulation options, LID controls, Control rules and the INP text.
  - Undo and redo, in the header and on the map, with the same history as the app.
  - Run the edited model with EPA SWMM 5.2 in the browser, as before.
- **How it works**: the first edit starts the editor (about 4 seconds; a note shows while it loads). After that, edits take tens of milliseconds.
  - Python and its packages load from the jsDelivr CDN and are cached by the browser.
  - The model never leaves the browser.
- Model check and its error count now show on the viewer's Overview.
- Still desktop-only: scenarios and the storm grid, NOAA rainfall, 2D flooding and site data.
- For developers:
  - `backend/app/browser.py` serves the editing routes without threads.
  - `scripts/build_browser_backend.py` bundles them into `frontend/public/pyodide/`.
  - A test fails if the bundle is older than the backend.

## [0.31.0] - 2026-11-22

Scenarios and storms are now separate, the way InfoWorks ICM, TUFLOW and HEC-RAS work. This replaces the mix of scenarios, run history and batch storm runs that rewrote the model.

- **Storms**: a project library of rainfall. On the Rainfall page, "Add to storms" saves the design storm on screen, or one per NOAA return period ("Add and run every scenario" does both). The Continuous record tab can add a downloaded rain record too.
  - Running under a storm never edits the model: the run uses a copy in which the rain gages read the storm and the simulation window fits it.
- **Runs** (new page under Analysis): every scenario × storm in a grid, showing flood volume, flooded nodes or surcharge.
  - Run whatever is missing or out of date in the background.
  - Click a cell to see it on the map; "Compare" sets it as the comparison.
- **Header breadcrumb** says what you're looking at, and each part switches it:
  - App: Project ▾ / Scenario ▾ / Storm ▾. The Project menu has recent projects, examples and Open.
  - Viewer: Model ▾ / Results ▾, with examples and the model library.
- The sidebar's Open and Scenarios dropdowns are gone; Projects / Open files is a plain link again.
- The Drexel example comes with 10- and 100-year storms ready to run.

## [0.30.0] - 2026-11-22

- **Open** in the sidebar is now a dropdown: files and examples and the model library in the viewer; projects and your recent projects (one click to reopen) in the app. It folds away once a model is open.
- **Scenarios** sits right below it: the model's scenarios as a tree in the app, or the result sets you've opened in the viewer, each marked when it has results.
  - Click one to work in it.
  - The ⇄ toggle on a row picks what the map, graphs and profile compare against.
  - Rename, start a new scenario from any of them, or delete; "Compare & details" opens the full comparison.
  - With the sidebar collapsed, Open and Scenarios open as flyouts.
- **GIS** has its own button on the map toolbar, opening a docked panel:
  - Background layers (files, web services, DEMs).
  - In the app, the US site data (USGS elevation, NLCD impervious cover, SSURGO soils), which replaces the Site data page. Click a subcatchment in its tables to select it on the map.

## [0.29.0] - 2026-11-22

- **Drexel University campus example (with and without LID).** 97 Drexel-owned parcels in University City, Philadelphia, are the subcatchments. Their impervious cover comes from the city's building footprints, and slopes from USGS 1 m lidar. The storm sewer under the streets is assumed: sized for a 5-year peak, routed to the lowest point. The storm is NOAA Atlas 14's 2-year, 24-hour (3.26 in).
  - With LID: green roofs, permeable pavement on parking lots and bioretention. Runoff falls from 2.8 to 1.5 in, and surcharged manholes from 62 to 17.
  - Opens ready to compare, with parcels, building footprints and PWD inlets as GIS layers. In the app it's under examples; in the viewer it's "Drexel campus LID example".
- **GIS layers, in the app and now the browser viewer** (Layers → GIS layers → Add):
  - Files: shapefile, GeoPackage, GeoJSON, KML/KMZ, FlatGeobuf, GML and GeoTIFF DEMs in the app; GeoJSON, zipped shapefiles and KML/KMZ in the viewer.
  - Web layers: XYZ tiles, WMS, and ArcGIS map, image and feature services, with a few ready-made imagery and topo options.
  - Per layer: colour, opacity, fill, line width, point size and labels; move layers up and down; click a feature to see its attributes.
  - Point layers are now drawn, and a .shp brings its .dbf/.prj with it.

## [0.28.0] - 2026-11-21

- **Climate change (SWMM-CAT)** on the Rainfall page (app) and the Rain gages page (viewer). Pick a location, and for the nearest of 2,667 US climate stations see monthly temperature, rainfall and evaporation changes for 2035 or 2060 under hot/dry, central and warm/wet scenarios, plus 24-hour design storm changes for stormy and less stormy futures.
  - In the app, write the changes to the model's [ADJUSTMENTS] section (other adjustment rows are kept), or use a design storm change as the design storm's climate uplift.
  - In the viewer, download the model as an .inp with the adjustments added.
  - Data from EPA's SWMM-CAT 1.1 (CREAT 3.1, CMIP5) via SWMM-CAT Online; only about 70 KB downloads per lookup.
- The Rainfall page no longer places its location pin using a guessed coordinate system; it asks you to place it.

## [0.27.1] - 2026-11-21

- The "None" map background now follows the theme: light in light mode, dark in dark mode, and it switches as soon as you change themes. The Layers swatch matches.
- Fixed pipes and junctions sometimes opening with first-time-step colours (e.g. the LID example) while the time bar showed a later step.

## [0.27.0] - 2026-11-21

### Fixed
- 3D pipes now line up with the map. They were mirrored north–south around the network's centre, so a pipe heading north-east was drawn heading south-east. This affected every model in 3D. In 3D pipe view each pipe also keeps a thin dashed trace on the ground with its manholes, the shafts drop from there to the pipe, 3D buildings fade right back, and pipes hang a little less deep so they stay close under their streets.
- The run summary no longer covers the Layers panel.

### Added
- Graphs → System: the whole model over time: rainfall, runoff, losses, lateral and other inflows, flooding, outfall outflow, stored volume, snow and temperature. Values with the same units share a graph, so runoff, outfall outflow and flooding read as one water balance. They compare with another scenario like every other graph.
- Graphs → LID units: each LID unit's own time series (inflow, evaporation, infiltration, percolation, exfiltration, surface runoff, drain outflow, surface, pavement and storage levels, soil moisture), with zoom, Values, CSV and comparison. Runs now write an LID report for every unit, in a run copy of the model (in the app, the browser and EPA SWMM 5.2), so nothing in your .inp changes. Report files your model names itself are read where it puts them, and the viewer accepts dropped LID report files.
- The LID sample ships with its LID reports, in the app and the viewer.

### Changed
- The compare control is one compact row: ⇄ [— With LID] [╌ No LID] [Change] ▾. On the map those choices pick what the map is coloured by; on Graphs and Profile they're the line key. Comparing with something else, swapping and stopping are in the ▾ menu.

## [0.26.0] - 2026-11-21

### Changed
- saturday-swmm.com on phones: the animated storm profile is laid out for a narrow screen. You see all six manholes and the whole storm at once, with readable labels, instead of a wide drawing you scroll sideways. It re-lays itself out when the phone is turned.
- Viewer (and app) on phones:
  - Navigation moves into a slide-in menu behind a ☰ button, and the header is slimmer, so nothing overlaps.
  - The map gets the screen: the run summary and the legend start folded (one tap to open), and the getting-started card and mouse hints stay out of the way. On touch screens the hint says to pinch to zoom and tap an element.
  - Tapping an element opens its properties in a bottom sheet over the map.
  - The view tabs and the map tool bar scroll sideways instead of spilling off the screen, and Layers opens as a full-width panel.
  - Graphs and Curves stack the element list above the charts.
  - The coordinate-system panel opens full screen.

## [0.25.2] - 2026-11-21

### Fixed
- 3D pipe view: the pipes no longer look like they float over the ground. They're drawn under the subcatchment fills, which become more see-through in 3D, so pipes read as below ground. Manhole shafts are easier to see.

## [0.25.1] - 2026-11-21

### Changed
- Map: the Contents panel is gone. Measure and Layers are now buttons in the map's tab bar, next to Inspector. They used to float over the map.
- What only Contents had moved into Layers: background GIS layers (DEM and shapefile import, app only), the floodplain toggle, and 2D mesh boundaries (in the 2D surface row). The "Types / Results" colour switch was a duplicate of the Edit / Results tabs and is removed, along with the 2D meshing hint panel; meshing is in Settings.
- The run summary sits back in the map's top corner.

## [0.25.0] - 2026-11-21

### Added
- LID sample with two scenarios: "With LID" (the base model) and "No LID (fully impervious)". The second removes every LID and makes every subcatchment 100 % impervious. Both come with results, in the app and in the viewer, so the example opens ready to compare. Rebuild them with `scripts/build_lid_scenarios.py`.
- Compare with another scenario from anywhere in the map workspace. A Compare control sits next to the Map / Profile / Graphs / Curves tabs; with one other scenario it's a single click ("Compare with No LID…"). One choice drives every view:
  - **Graphs:** each series gets a dashed line from the other scenario in the same colour. The legend names both, and Values and CSV export include both.
  - **Profile:** the other scenario's water level (solid violet) and highest level (dotted) along the same path, in the hover readout and the legend.
  - **Map:** show this scenario, the other one (on the same colour scale), or the Change between them: blue where this scenario is lower, red where it is higher, with its own legend. Choosing Change shows the peaks.
  - **Swap (⇄)** makes the other scenario current and compares with the one you left. Picking a comparison switches the map from Edit to Results.
- In the viewer, each result set you add (.rpt/.out) can be compared the same way.
- API: `/api/runs/targets`, and envelope, snapshot and periods for any run, plus `scen-<id>` for a scenario's latest results wherever a run id is accepted.

### Fixed
- The map turns its results colours back on after the results reload, for example after switching scenario. Before, it stayed in Results mode with plain colours.
- The header shows a renamed Base scenario's own name.

## [0.24.0] - 2026-11-21

### Added
- Control rules page (Model → Control rules), in the app and the viewer. Each rule from [CONTROLS] reads as IF / AND / THEN / ELSE, with:
  - element chips coloured like the map; clicking one shows the element on the map;
  - values with units, and times like "has been closed for more than 2 min";
  - priorities shown on the rule;
  - OR conditions grouped under "any of", the way SWMM evaluates them (A AND B OR C means A AND (B OR C)).
- The rule list can be searched by rule or element name and switched to a "Controlled elements" view: each pump, orifice or weir with the rules that move it.
- "Show in Graphs" charts every element a rule watches and moves, when there are results. "Show the SWMM text" shows the rule as written.
- In the app, edit a rule's SWMM text with a live preview and plain-language checks: unknown elements, a missing THEN, wrong keywords, duplicate names. Add a rule from a template or delete one. Saving changes only that rule; every other line of the section stays as written.
- Map panel: a pump, gate or other link shows the rules that control it, and a node shows the rules that watch it, linked to the rule.

## [0.23.0] - 2026-11-21

### Added
- Right-click an element in the Graphs list or the Elements table: zoom to it on the map, copy its ID, and from Elements, show it in Graphs (when there are results).
- Map: a "Zoom to model extent" button under N and 2D, the Home key, and "Zoom to model extent" on the map's right-click menu.

### Fixed
- Zooming to an element from another page (Elements, report tables, model check) now moves the map there. Before, it selected the element but the map went back to where it was.
- After a zoom request from another page, the map switches back from Graphs or Profile to the map view.

## [0.22.1] - 2026-11-21

### Fixed
- Viewer and app: a tab left open while the site was updated no longer goes blank when you open a page such as Report. It reloads once to pick up the new version, and your open model stays loaded.
- A page that hits an error now shows the error with a Reload button instead of blanking the whole app. The sidebar keeps working.

## [0.22.0] - 2026-11-21

### Added
- Viewer: a Rain gages page. Each gage shows its format, interval and source, a hyetograph (intensity per interval) with cumulative depth, total depth, peak intensity, how long it rained and the subcatchments it feeds (click one to find it on the map). Drag or Ctrl+wheel to zoom; long records are binned so they stay quick.
- Rainfall comes from the model's time series, from a rain file, or from the run's results. When there are both input data and results, a switch picks which one to show.
- Viewer: rain files (.dat, .txt, .rain, .prn, .tsf) can be dropped with the model, added from the Rain gages page, or included in a review .zip. They stay in this browser with the model. Station files are matched to each gage's station.

## [0.21.1] - 2026-11-21

### Fixed
- Model library on the website: the catalog of Bob Dickinson's models now ships with the viewer, so the library loads instead of saying the catalog is not available.
- 3D buildings no longer have subcatchments and pipes painted over them; they stand above the flat map layers and are more see-through in 3D pipe view so pipes stay visible.
- The run summary card sits below the Measure and Layers buttons instead of covering them.

### Added
- Profile pick: after you click the start junction it gets an amber ring (via points too) until you pick the end.

## [0.21.0] - 2026-11-21

## Model library in the browser viewer
- A new **Model library** page in the viewer: search Bob Dickinson's library of about 4,500 public-domain EPA SWMM5 models on GitHub (SWMMBobSWMM6/1729-SWMM5-Models-2030) and open any of them in one click.
- **Search** by name, title, folder or feature. Every word must match, in any order.
- **Filter** by topic folder, features (LID, water quality, control rules, groundwater, pumps, storage, weirs, orifices, outlets), flow units, routing method, network size, last-run status, and "only models with results".
- **Cards** show each model's title, size, units, routing and a run-status dot, with links to its summary and to the file on GitHub.
- **Nothing ships with the site.** The website build makes a small catalog (about 90 KB compressed) from the models' summaries, refreshed weekly. Opening a model fetches its `.inp`, `.rpt` and `.out` straight from GitHub. Results over 120 MB are left on GitHub, and the model opens with its report only.
- **Add any GitHub library:** paste `owner/repo` or a github.com link. Its `.inp` files are listed live through GitHub's public API, and the viewer remembers it.

## Fix
- The viewer's header no longer shows a placeholder coordinate system (EPSG:25832) for models that don't have one. It says "No coordinate system".

## [0.20.4] - 2026-11-21

## Radio is back
- A **Radio** button in the sidebar footer, between Dark theme and SWMM manual, in both the app and the browser viewer. It opens the station picker and mute control in the header, with or without a model open. The Simulation options setting is gone.
- The built-in Forecast track now plays on the website too.

## [0.20.3] - 2026-11-20

## Fix: the network drew late on fast connections
- After opening a model, the map now draws the network as soon as the map style is ready. Before, it waited until every background tile had downloaded, which on a large or high-resolution screen could take 10 to 15 seconds. This came in with 0.17.1.

## [0.20.2] - 2026-11-20

## LID sample follows the real street grid
- Manholes now sit on the actual Market Street and 20th Street intersections, and each subcatchment is drawn from its four corner intersections. Philadelphia's grid is rotated about 9 degrees, which the first version did not follow.
- Areas, widths and pipe lengths are recalculated from the new layout. The model still runs cleanly in EPA SWMM 5.2.

## [0.20.1] - 2026-11-20

## LID sample lines up with the city
- The LID sample now sits on real Center City Philadelphia streets. The main sewer runs under Market Street from 22nd to 17th, a branch comes down 20th Street from Arch, and each subcatchment is a real city block.
- Subcatchment areas, widths and pipe lengths are recalculated from the new layout. The model still runs cleanly in EPA SWMM 5.2.

## [0.20.0] - 2026-11-20

## 2D surface flow animation
- With 2D results showing, the **Flow** button also animates the surface: tracers start on wet cells, drift with each cell's simulated velocity and leave short fading trails. Faster water is brighter and moves faster on screen. It's a time-lapse, not to scale, so slow ponds still visibly drift.
- Works in the app and in the browser viewer. The Bellinge 2D example now includes velocities (about 14 MB in all).

## Layers: 2D surface
- The Layers panel has a **2D surface** row when the model has a mesh: show or hide, opacity, mesh outline and flood depth.

## LID sample model
- A new **LID sample** example: the small Philadelphia sewer with seven kinds of green infrastructure across its five subcatchments.
  - Rain garden and rain barrels (S1)
  - Permeable pavement (S2)
  - Green roof and bio-retention cell (S3)
  - Infiltration trench (S4)
  - Vegetative swale (S5)
- It runs cleanly in EPA SWMM 5.2. It's in the app's example list and is a third example on the viewer home page.

## [0.19.1] - 2026-11-20

## Fix
- The viewer home page now shows both Bellinge examples even when a model is open. Opening one replaces the open model.

## [0.19.0] - 2026-11-20

## Browser viewer: Bellinge 2D flood example
- A second example on the viewer home page: the Bellinge network with a 156,000-cell 2D street surface and flood depths from an OpenSWMM 6 run of the storm of 29 June 2012 (rain gauges rg5425 and rg5427, 03:00–21:00). About 12 MB to download.
- The viewer can now show 2D meshes and flood depths, with playback, peak depths and depth over time for a cell. They come from a compact `.ss2d.gz` package made by `scripts/build_viewer_2d_example.py`.
- Based on the `bellinge_2d` example of HydroCouple's OpenSWMM GUI, with one fix. Its rain-gauge lines end in `* 30`, which isn't SWMM 5.2 syntax, and with it OpenSWMM read about 30 times too much rain (616 mm instead of 20.6 mm). The standard form is used here.

## Navigation
- **Simulation options** has its own item in the sidebar. The viewer shows it too, as a read-only summary.
- **Model data** and the **INP editor** are now one page, the **INP viewer**, with *Sections* and *Text* views that share the same section list. Old links to the editor still work.
- A **SWMM manual** link (the searchable online EPA manuals). There are also links from the INP viewer (input format), the LID page, Simulation options and run errors.

## Inputs you could not see before
- Node panel: a new **Inflows** tab with dry-weather flow (average, peak hour, patterns and a daily profile), external inflows and RDII.
- Subcatchment panel: a new **LID** tab listing the LID controls placed there.
- Graphs: new **Dry-weather inflow** (a typical weekday per node), **External inflows** and **Patterns** groups next to Time series.

## Graphs: zoom and values
- Drag across a graph to zoom in, use Ctrl/⌘ + scroll to zoom around the pointer or the +/− buttons, and double-click or press Reset to see everything. The y-axis fits what's shown.
- **Values** (off by default): peak, time of peak, minimum, mean and, for flows, volume, for each series over the visible window. They update as you zoom.

## [0.18.1] - 2026-11-20

## Fix: Light and Dark backgrounds
- Light and Dark now use Esri's free Light Gray and Dark Gray canvas maps. CARTO had started stamping "API key required" over its tiles.

## [0.18.0] - 2026-11-20

## Map: Layers button
- A **Layers** button in the top-right corner of the map:
  - **Background:** Streets, Light, Dark, Satellite, None or Custom, chosen from small previews. Your choice is remembered.
  - **Elements:** show or hide each element type. Click a row to set its size, opacity and colour (saved per project; one click resets it).
  - **ID labels:** show element IDs once you're zoomed in. Overlapping labels are dropped.
  - **3D buildings:** OpenStreetMap buildings, extruded by height (via OpenFreeMap). Tilt the map to see them.
- **Measure:** distance or area with a geodesic ruler. Double-click to finish, Esc to clear.
- A **scale bar** in the bottom-left corner, in the model's units.

## Edit: Fill from map
- **Pipe lengths:** measured along each pipe's drawn route, for the selection or all conduits.
- **Rim elevations from DEM:** sets each rim to the ground level under the node and keeps its invert. Applies to the selection or all junctions and storage. Nodes where the ground is below the invert are skipped and listed.
- Both are a single undo step.

## LID controls
- A new **LID controls** page, in both the app and the browser viewer:
  - every design with a drawn cross-section of its layers (surface, pavement, soil, storage, drainage mat, underdrain)
  - labelled parameters with units
  - a "Where it's used" table showing how much of each subcatchment it covers
- In the app you can add a design from any of the eight SWMM types, rename or delete it, add optional layers, and place it in subcatchments. The viewer shows it all read-only.

## [0.17.1] - 2026-11-20

## Fix: flow animation flicker
- The droplets are now drawn on a light overlay that slides them smoothly along each pipe. The old method rebuilt MapLibre's dash pattern about 30 times a second, which flickered.
- Speed now scales smoothly with flow, instead of in three bands.
- The halo under the pipes is a static map layer, so the map style no longer changes from frame to frame.
- Droplets fade out on very wide views, stay still with the system "reduce motion" setting, and hide link types you've turned off.

## [0.17.0] - 2026-11-20

## Flow animation, restyled
- Water now moves as droplets with a soft halo, drawn over each pipe without hiding its results colour.
- Pipes carrying more flow have brighter, wider droplets that move faster (three speed bands, measured against the run's peak).
- Colours adapt to light and dark basemaps.
- Respects the system "reduce motion" setting.
- Fix: turning on Flow while map tiles were still loading sometimes did nothing.

## Graphs
- The tree starts collapsed, with groups in A–Z order.
- Right-click any element on the map → **Show in Graphs** (or **Show N in Graphs** for a multi-selection). The element is ticked, its group opens and the row scrolls into view.
- Ticked items always show in long groups, even past the first 200 rows.

## Colours
- Elements tab icons and Graphs tree groups use the same colours as the map (one shared colour list).

## [0.16.1] - 2026-11-20

- **Curves list uses the whole panel.** It used to stop at a fixed height and scroll even with room to spare; now it scrolls only when the list is longer than the window. The column is a little wider, so long curve names are no longer cut off.
- The website deploy now waits and retries once when GitHub cannot find the build it just uploaded, which failed two releases in a row.

## [0.16.0] - 2026-11-20

- **Graphs tab.** One place for every hydrograph and input time series, replacing the Hydrograph and Time series tabs.
  - The tree on the left lists Junctions, Outfalls, Storage units, Dividers, Conduits, Pumps, Orifices, Weirs, Outlets, Subcatchments and Time series, with a search box and counts per group.
  - Tick as many items as you like. Each element type gets one graph with everything ticked overlaid, a variable picker (flow, depth, velocity, head…) and a CSV download.
  - Time series are drawn without running the model.
  - **Add map selection** ticks what is selected on the map, and each row has a "show on map" button.
- **Empty projects no longer open in the ocean.** A new or empty model used to centre the map on coordinate (0, 0): for UTM 32N, open water off West Africa at street zoom. Dragging seemed to do nothing because every view was the same water. The map now opens over the area the CRS is meant for (UTM 32N: Europe), or the world.
- **Colour in the icons.** Sidebar and tab icons get a colour by kind of work: water and rain in blue, maps and land in green, results in orange, scenarios in violet, reports in rose, code in amber. The drawing tools match the colours their elements have on the map. Both themes are covered.

## [0.15.2] - 2026-11-19

- **Review is a proper side panel.** It docks beside the map and pushes it over, instead of floating on top of the zoom buttons.
- **Tabs fit on one line:** Checks, Find, Color, Cost, with a tooltip on each.
- **Find reads like a sentence:** "Where Length (m) is more than 0" (the comparisons were symbols squeezed so tight that ">" showed as ":"). The count reads "1,015 of 1,044 links match".
- The Color tab's Classes box is no longer clipped, and Review uses the same US spelling ("color") as the rest of the app.

## [0.15.1] - 2026-11-19

- **Long-section is now called Profile**: the tab, its title, the map right-click menu ("Profile to outfall", "Profile from here to…"), tooltips, exported file names (`profile_J1_OF1.csv`), the website and the README.

## [0.15.0] - 2026-11-19

- **Views as tabs along the top**, the way desktop modelling tools work: **Map, Long-section, Hydrograph, Time series and Curves**. Each one is full size. The map stays loaded behind the other tabs, so switching back is instant and keeps your zoom and selection.
- **The time bar follows you** onto the Long-section and Hydrograph tabs, so you can play a run from any of them. On the Map tab it is a slim strip under the map.
- **Pick on map** from the Long-section tab switches to the map and comes back once both ends are picked (or you press Escape).
- **Select from anywhere:** clicking a pipe or manhole in the long-section selects it, and the Hydrograph tab shows that element.
- The Long-section and Inputs buttons on the map toolbar are gone; the tabs replace them.

## [0.14.0] - 2026-11-19

Saturday-SWMM is alpha software, and the version numbers now say so. The releases published as 1.0.0 to 1.3.1 are 0.10.0 to 0.13.1; this is 0.14.0.

- **Bottom panel as tabs.** Long-section, Hydrograph, Time series and Curves now share one panel below the map, one at a time, with the time bar above them.
- **Time series viewer.** Plots the model's `[TIMESERIES]` input (rainfall, inflows, tides), with no run needed. Open it with **Inputs** on the map toolbar.
- **Curve viewer.** Plots `[CURVES]` (storage, pump, rating, tidal, …) with axes named for each curve type, in the model's units.
- **Long-section restyled** to match the animation on saturday-swmm.com: hatched soil, a bold ground line, open manhole shafts, water only inside pipes and shafts, a dashed hydraulic grade line, and orange ponding where it floods.
- **No more flicker** when playing a run with the long-section open: the last time step stays drawn while the next one loads.
- **Calmer run summary.** The numbers come first; engine warnings fold into one line you can open.
- **Fewer 2D warnings.** Mesh generation no longer writes `MIN_TIMESTEP`, `REL_TOLERANCE` and `ABS_TOLERANCE`, which OpenSWMM 6 has retired; Simulation settings no longer shows them.
- **Legend minimises** to a small "Legend" button, and stays that way.
- **Fewer version numbers** on screen: engines read "EPA SWMM 5.2" and "OpenSWMM 6 (pre-release)"; full versions stay on About > Updates. The app shows "alpha" next to its version.
- The inspector no longer shows the previous element's values while a new one loads.
- Update checks treat old 1.x installs as 0.10–0.13, so they are still offered this release.
- The website's engine table now shows EPA SWMM 5.2 as the default for 1D models.

## [0.13.1] - 2026-11-19

- **Update everything.** When more than one update is waiting, About > Updates offers one button that updates every engine (OpenSWMM 6, PySWMM, the EPA SWMM 5.2 solver) and then the app. Each engine is checked after installing and rolled back on its own if it won't start, so one bad release never blocks the others. The app goes last and restarts once.
- **No updates during a run.** Updating an engine while a simulation is running is now refused, so a run's results can't be corrupted mid-way.

## [0.13.0] - 2026-11-19

Everything on the review's next-steps list, plus a new logo.

- **Models run in the browser.** The website viewer now runs 1D models with EPA SWMM 5.2.4 compiled to WebAssembly, in a background worker. Nothing is uploaded. Results open in the same map, charts and report views. Build script: `tools/wasm/build-swmm-wasm.sh`.
- **EPA SWMM 5.2 is the default engine for 1D work.** A new "Automatic" setting runs EPA SWMM 5.2.4, the reference engine, unless the model has a 2D mesh, which only OpenSWMM 6 runs. You can still pick an engine by hand. Every result now says which engine made it.
- **Problems first on Results.** Flooded nodes, then pipes that ran full, worst first, each a click from the map. The full report tables follow.
- **One home for simulation options.** Model data points to Simulation settings instead of offering a second options grid.
- **INP editor opens at the section you came from** ("Edit as text" on Model data), and loads big files faster: 36 MB went from 1.6 s to 0.36 s, then 0.08 s.
- **`*` (2D surface) outlets explained correctly.** OpenSWMM 6 does not accept them even with a 2D mesh. The check and the run error now say so and point to EPA SWMM 5.2, which runs these models.
- **New logo and favicon.** A pipe cross-section flowing part full, the same in the browser tab, the app and the website, with PNG and Apple touch icons.
- **Tagline:** "Open, edit and run SWMM models".
- Empty tabs on Elements are dimmer; the OpenSWMM card no longer claims to be the default.

## [0.12.2] - 2026-11-19

Fixes from a full QA pass: every API action on the sample and the 36 MB West Whiteland model, plus a robot that clicked every control on every page.

- **Undo history is per editing session.** Switching to another project drops the old project's undo stack, so it can never be replayed onto a file opened later from the same path.
- **Rainfall starts at your model.** The NOAA Atlas 14 location now defaults to the centre of the model instead of Washington DC.
- **1D-2D models with `*` outlets explain themselves.** The input check flags subcatchments that drain to `*` (the 2D surface) when there is no 2D mesh, and a failed run shows the engine's own error lines and a hint instead of a Python traceback.
- **Run status stays with its project.** "Run failed" no longer follows you into the next project.
- **Faster map loads on big models.** The network is compressed once and cached: repeat loads on a 9,000-node model went from 0.91 s to 0.065 s.
- **No more 500 from results with no run.** Missing files answer 404 everywhere.
- **Readable volumes and counts.** "8,000 gal" or "1.26 Mgal" instead of "0.008 10^6 gal"; "1 outfall" instead of "1 outfalls".
- **Quieter console.** Review notes and calibration data no longer log a 404 when the file does not exist yet.
- **Scenarios page** leads with a "New scenario" button; the overview names the input check clearly.

## [0.12.1] - 2026-11-18

### Fixed
- **Undo and redo are much faster on large models.** Parsed models and the map's network data are now kept by file content. Undoing back to a recent version reuses them instead of re-reading the whole file, and an unchanged network answers instantly. On a 36 MB, 640,000-line model, undo plus map refresh went from about 4.9 s to about 0.45 s.
- Reading models is about 3.5 times faster: lines without quotes skip the slow tokenizer. Edits on large models are faster as a result.
- Edit-history bookkeeping runs off the server's main loop and uses faster compression.
- Quick repeated Ctrl+Z presses queue instead of being dropped. The undo button shows a spinner while it works, and the map refreshes once after a burst.
- **Browser viewer:** "Show on the map" did nothing when you returned to the viewer and your files were restored from an earlier visit.

## [0.12.0] - 2026-11-18

### Changed
- **New map layout**, from a design review of the old side-arrow panels:
  - A **tab bar across the top of the map**: Edit, Results and Review. Each tab shows its own labelled tools (the drawing tools live in Edit), followed by Long-section, 3D and Flow, then **Contents** and **Inspector** on the right. It replaces the floating drawing toolbar and the mode switch.
  - **No more arrow handles.** The inspector opens when you select something and closes when you clear the selection; pin it to keep it open. Layers, basemap and 2D tools open from **Contents**, with a close button.
  - The **bottom panel** appears only when it has something to show: the time bar and charts in Results, or a long-section. It has Taller and close buttons; reopen it from Time bar.
  - **Pop-out windows** for charts and the long-section: drag and resize them over the map, or open them in their own browser window for a second monitor (up to four).

## [0.11.0] - 2026-11-18

### Added
- **Site data** page (US): download data for the model's area and use it in the model.
  - **USGS 3DEP elevation**: the best available DEM (lidar-based 1 m where flown) at 1–30 m, in the model's coordinate system and length unit, added to the map layers.
  - **NLCD 2021 impervious cover** (30 m, lower 48 states): the average per subcatchment next to the model's value, applied to all or chosen subcatchments.
  - **USDA SSURGO soils** from Soil Data Access: map units, hydrologic soil group and surface Ksat, added to the map, and area-weighted into Green-Ampt, Horton or curve-number parameters per subcatchment.
  - Every change to the model is one undo step; downloads are kept in the project's `site-data` folder.
- Rainfall: choose the NOAA Atlas 14 partial-duration or annual-maximum series.

## [0.10.0] - 2026-11-18

### Added
- **Network tools** on the map's right-click menu: reverse a link's direction, split a conduit in the middle (new junction with interpolated invert and rim), set lengths from the drawn geometry (one link, a selection, or every conduit from Ctrl+K), merge one node into another, and grade junction inverts in a straight line along the current long-section. Each is one undo step.
- **Calibration** (Results → Calibration and sensitivity): paste or load measured flow or depth for any element, see it over the modelled series, and get Nash–Sutcliffe efficiency, peak error, peak timing, volume error, RMSE and bias. Measured data can be saved with the project.
- **Sensitivity runs**: scale Manning's n, % impervious, width or slope across the model by several percentages, run each case, and restore the model; each run is kept and named.
- **Review packages**: Overview → Share for review downloads one .zip with the model, results and coordinate system; drop it on saturday-swmm.com/viewer to open everything at once.
- **Record the map** as a WebM video while the run plays (Record on the time bar).
- **Notes on elements** (inspector Notes tab), saved in the project folder and listed on the Overview and in the report.
- **Pin charts**: right-click an element → Pin its chart in the dock, up to four side by side.
- **Custom background tiles**: any XYZ or WMS tile URL as the basemap.
- **Climate uplift** on design storms and storm sets.
- **Cost estimate** (Review → Cost): pipe cost by size band and per manhole with editable rates, and the map coloured by cost.
- **Rain forecast**: the hourly Open-Meteo forecast for the next 7 days as a rain file (Rainfall → Continuous record → Forecast).
- **Python console**: run scripts against the open model with pyswmm available; edits a script makes are one undo step.
- **Display units**: show report tables, the inspector's results and the report in US or SI units whatever the model uses.
- **Languages**: Danish, Spanish, French and German for the navigation and main controls (Simulation settings → Appearance).
- A design-system reference page (About → For developers).

### Fixed
- Collapsed sidebar items lost their styling and the active marker ran the full height of the sidebar.

## [0.9.0] - 2026-11-18

### Added
- **Overview page**: a home for each model. It shows the one next thing to do (fix errors, run, re-run stale results, review failing checks, or write the report), a network plan coloured by pipe capacity, model counts, the last run, design-check failures, scenarios and snapshots.
- **Report page**: a printable results report (Print, then Save as PDF) with a summary, network plan, design-check table, flooded nodes, the most heavily loaded links, subcatchment runoff and engine messages in plain language.
- **Scenarios page**: the scenario tree, and a comparison of any two scenarios listing every changed element with its before and after rows, plus a plan with added, removed and changed elements highlighted.
- **Run a set of return periods** (Rainfall): pick 2-, 10-, 100-year (any NOAA return period) and the app builds each storm, runs the model and keeps each run, named and pinned, ready for Results → Compare runs.
- Results: one filter bar for every table (element type, ID search, only flooding, surcharge and over-capacity rows) and a Report (PDF) button.

### Fixed
- Minimum cover is no longer flagged at outfalls, which have no manhole above the pipe.

## [0.8.0] - 2026-11-18

### Added
- **Map modes**: Edit (drawing tools), Results (playback and results colours) and Review, switched at the top right of the map. After a run the map moves to Results on its own.
- **Design checks** (Review mode): self-cleansing and maximum velocity, pipe capacity, minimum and adverse slope, minimum cover, flooding and surcharge, each with an editable limit. "Show" selects the failing elements and colours them on the map.
- **Find by property**: build conditions on any model value, derived value (slope, cover, rim elevation) or result (every number in the report) and select the matches on the map.
- **Colour the map by any property or result**, with quantile or equal-interval classes, four colour ramps and a legend.
- **Command palette** (Ctrl+K, or Search in the sidebar): go to any page, run, check, undo, save a snapshot, switch map mode, or jump to an element by ID.
- **Inspector tabs**: Properties, Results (the element's rows from the report) and Connections (upstream and downstream links and nodes, clickable). With nothing selected it shows a model overview and the run summary.

## [0.7.0] - 2026-11-18

### Added
- **Snapshots**: name and save versions of the model from the edit-history menu (the arrow next to undo/redo) and restore any of them; restoring can be undone. A snapshot is taken automatically before every run when the model changed (last 15 kept).
- **Results out of date**: the header turns amber when the model changed after the last run. Hovering the status shows continuity errors, flooding, surcharge and run time.
- **Plain-language engine errors**: SWMM error codes are explained in a sentence with a hint and a Show button that finds the element on the map.
- **Map hover tooltip**: ID, type and the value at the current time step (depth, flow or runoff).
- **"Saved: …" notices with Undo** after every edit, naming what changed.
- Sidebar badge on Results with the number of flooded nodes.
- Header notice when the INP editor has unsaved text; the draft survives visiting other pages.
- INP editor toolbar: Find, Replace, Go to line, and Discard.

### Changed
- Elements: units in column headers, numbers right-aligned, a sticky ID column, sortable columns and red flags on values SWMM would reject (for example negative depth, zero length, unknown from/to node).
- Model data: plain section names with a one-line description; empty sections hidden behind "Show empty sections".
- Rainfall: the hyetograph updates as you change the storm; NOAA depths load when you move the pin.
- Results tables highlight flooding, surcharge and pipes over capacity.
- Simulation settings: routing methods explained, inline checks (end after start, routing step ≤ report step) and an Apply/Discard bar only when something changed.
- Map: the Find box sits above the zoom buttons; the results legend shows units; Getting started folds to a small pill after the first run; time reads "Jun 1, 00:55 +0:55".
- Clear keyboard focus rings everywhere, and friendlier empty states.

## [0.6.1] - 2026-11-18

### Changed
- Simulation settings and Rainfall forms use the shared field style: smaller, consistent inputs
  and readable labels.
- Rainfall: rain files and gages now scroll with the page instead of sitting in a fixed strip
  that cut off the storm parameters; "Save rain file and gage" is the primary action.

## [0.6.0] - 2026-11-18

### Changed
- **A cleaner, calmer interface.** New colour tokens for dark and light themes, one type scale
  (13–14 px body, 19 px page titles) and one set of buttons, fields, tabs and panels everywhere.
- **Labelled sidebar** grouped into Model and Analysis, with a collapse button (remembered). The
  rainbow icon rail is gone.
- **Simpler header**: model name, scenario, coordinate system and engine on the left; undo/redo,
  Check and Run on the right. Run status is a single item ("Running 42%", "Results ready",
  "Run failed"), a thin progress line runs under the header during a run, and Stop only
  appears while a run is going.
- **Elements**: plain-language column names (Invert elev., Max depth…), borderless cells you
  click to edit, Enter saves the row, and Save/Discard for all changes in the page header
  instead of a Save button on every row.
- **Simulation settings** has a section list on the left; Appearance moved to the end.
- **Map**: one compact time bar (play, step, slider, time, Peak, All peaks), every floating
  panel shares one style, and the permanent hint pill is gone (press ? for shortcuts).
- **INP editor**: compact sections and project-file list beside the editor.
- Rainfall, Results, About and Model data headers match the rest of the app.

### Fixed
- Text-size and padding utilities on buttons and fields were overridden by unlayered base CSS.

## [0.5.0] - 2026-11-18

### Added
- **Undo and redo for every edit** (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, header buttons and an edit
  history menu): map moves, the inspector, section tables, options, the INP editor and deletes
  with everything they removed. History is kept per model file and refuses to overwrite a file
  changed outside the app.
- **Right-click menus** on the map. Nodes: long-section to the outfall, from the top of the
  branch or to a picked node; select everything upstream or downstream; draw a link from here.
  Links: long-section along the link or to the outfall, jump to either end. Empty map: add a
  junction, outfall or storage unit there, copy coordinates. Plus properties, zoom, copy ID and
  delete everywhere.
- **Selections**: Shift- or Ctrl-click to add or remove, Shift-drag to box-select, Ctrl+A,
  Ctrl+Shift+A (all of one kind), Ctrl+C to copy IDs, Esc to clear. Change a field on the whole
  selection (set, add or multiply) or delete it, each as one undo step. Shift-click selects a
  range of rows in Model data.
- **Long-section viewer, redone**: search the start and end nodes, end at the outfall in one
  click, route through via nodes (Shift-click while picking), swap ends. Draws ground, manholes,
  pipes, water now, the highest level over the run, surcharge and flooding, in the model's units
  and in light or dark. A crosshair reads ground, invert, cover, water level, depth and flow at
  any chainage; a table lists every node and pipe; export CSV or PNG.

### Fixed
- **3D view**: pipes and manholes were drawn at their absolute elevation times up to 40, so
  networks floated far above the map or vanished, and feet were treated as metres. Manhole rims
  now sit on the map with pipes at their real depth below, sized to stay visible at any zoom,
  with a Depth control, lit shapes, every link type, and colours for water, surcharge and
  flooding.
- Undo on the map often did nothing.

### Changed
- The browser viewer's example is now the Bellinge network (Odense, Denmark) with results from
  a full 24-hour EPA SWMM 5 run, made when the website is published.

## [0.4.0] - 2026-11-18

### Added
- **Browser viewer** at [saturday-swmm.com/viewer](https://saturday-swmm.com/viewer/). Open an
  `.inp` with the `.rpt` and `.out` from any EPA SWMM 5, OpenSWMM, Saturday-SWMM or other SWMM 5 program run:
  the map with peak colours and playback, properties, report tables, charts, long-sections,
  every section of the model, Check model, run comparison and CSV/GeoJSON export. Files are
  read in the browser and never uploaded. Running and editing stay in the desktop app.
- The coordinate-system search works offline from a bundled EPSG list.

### Fixed
- Results colours now switch on reliably after a run, even when the results take a moment to load.
- Find by ID labels outfalls as outfalls rather than by their outfall type.

## [0.3.0] - 2026-11-18

### Added
- **Scenarios.** Make a child scenario from Base (or from another scenario) from the header menu.
  Each scenario is a complete, standard SWMM `.inp` in `scenarios/<name>/`, so it opens in any
  SWMM tool. See what it changed from its parent, and pull in later parent edits without losing
  your own; clashes are listed and your version is kept.
- **Updates in the app.** About → Updates checks Saturday-SWMM, OpenSWMM, PySWMM and the EPA SWMM
  toolkit. Install an engine update in one click, undo it if a model behaves differently, and
  download the next portable release and restart into it.
- **Model data.** Every SWMM section as an editable table: curves, time series, patterns,
  inflows, dry-weather flow, controls, LID, water quality and more. Paste from Excel, add and
  delete rows, set a column on many rows at once.
- **All simulation options**, grouped like EPA SWMM (Settings).
- **Check model.** Finds duplicate IDs, missing nodes and cross-sections, disconnected nodes,
  uphill pipes and networks with no outfall. Runs before every Run and only stops you for errors;
  each item jumps to the map.
- **Run summary and report tables.** Continuity, flooding and surcharge at a glance after a run;
  sortable report tables whose IDs select the object on the map.
- **Compare runs.** Every completed run is saved per engine and scenario. Compare two for the
  change in flooding, depth and flow, overlay hydrographs with observed data from a CSV, and
  export CSV or GeoJSON.
- **Find by ID** on the map (Ctrl+F), dropdowns and units in the inspector, light theme,
  keyboard shortcuts (press ?), and a short getting-started checklist.
- Welcome page with recent projects and example models; models without a coordinate system open
  on the plain grid and ask for one.

### Changed
- The launcher opens your browser by itself once the app is ready (with a fallback for
  locked-down Windows setups).
- Map keyboard shortcuts no longer act while another page is showing.

### Fixed
- Results no longer error while a run is still writing its output file.

### Removed
- The hybrid EPA SWMM + Basilisk 2D engine and its bundled solver. Use OpenSWMM 6 for 2D
  overland flow. Projects that were set to the hybrid engine run with OpenSWMM 6.

## [0.2.0] - 2026-11-18

### Added
- **EPA SWMM 5 engine (PySWMM).** Run any model with the reference EPA SWMM 5.2 engine alongside
  OpenSWMM 6. Pick the engine in Settings; progress, cancel, live map colouring and all result
  views work the same for both.
- **Portable Windows release.** Unzip and double-click `Saturday-SWMM.cmd` — no Python, Node or
  installer needed. The app runs on this computer and opens in your browser on one local port.
- **Version & updates.** Version shown in About; the app tells you when a newer release is out.
  Quit button in the portable build.
- The Projects page lists the example projects that come with your copy of the app (sample
  model, Bellinge 1D and 2D); the portable download includes them.
- Hybrid EPA SWMM + Basilisk 2D engine, DEM flow accumulation, 3D network view (from 0.1.x work).

### Fixed
- Deleting a node, link or subcatchment now also removes it from every section that refers to it
  (inflows, dry-weather flow, RDII, losses, tags, coverages, loadings, LID usage, groundwater …),
  so the model still runs afterwards. Deleting a node that subcatchments drain to is blocked with
  an explanation; upstream subcatchments are re-routed when a subcatchment is deleted.
- Editing a field keeps the line's spacing and any `;` comment, and values in quotes
  (file paths with spaces) are read correctly.
- Model files are saved atomically — a crash mid-save can no longer leave a truncated `.inp`.
- The model can't be edited, and the project can't be switched, while a simulation is running;
  two quick clicks on Run can't start two simulations.
- The INP editor no longer needs an internet connection (Monaco is bundled).

### Security
- The local server only answers to `localhost` / `127.0.0.1` and requires an app header on every
  change, so other websites can't drive it from your browser.

## [0.1.0] - 2026-08-07

- First local OpenSWMM web app: map editing, runs, results, profiles, 2D mesh results, GIS
  background layers, storms.
