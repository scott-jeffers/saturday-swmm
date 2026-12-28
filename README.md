# Saturday-SWMM

A local web app for urban drainage modelling. Open a folder with a SWMM `.inp`, edit the network
on a map, design storms, run the simulation **on your own computer**, and explore results — time
series, profiles, live map colouring and 2D surface flooding — in your browser.

Saturday-SWMM is an independent project by Scott Jeffers. It is not affiliated with or endorsed by the U.S. EPA, the PySWMM developers, HydroCouple or the OpenSWMM project.

Engines:

| Engine | What it is | Use it for |
|---|---|---|
| **EPA SWMM 5.2** (default for 1D models) | The reference engine, in the browser in Saturday-SWMM Online and through [PySWMM](https://github.com/pyswmm/pyswmm) in Desktop | Design and permit work, 1D models |
| **OpenSWMM 6** (used for models with a 2D mesh, Desktop) | [OpenSWMM Engine](https://github.com/HydroCouple/openswmm.engine) by Caleb Buahin, pre-release | Built-in 2D overland flow, cross-checking 1D results |

In Desktop, choose the engine per project in **Settings → Simulation engine**.

## Just looking? Use Saturday-SWMM Online

[Saturday-SWMM Online](https://saturday-swmm.com/app/) opens a SWMM `.inp`, `.rpt` and
`.out` in your browser with nothing to install: map, results, tables, charts, profiles and
run comparison. You can edit the model (map, tables, options, LID, controls, text, with undo)
and run it with EPA SWMM 5.2 there too. Your files stay in your browser unless you run them
in NEER, save them to GitHub or share them in a link (see its About page). 2D flooding, site
data and Git need Saturday-SWMM Desktop below.

## Get started with Saturday-SWMM Desktop (Windows, no install)

1. Download `Saturday-SWMM-<version>-win64.zip` from
   [Releases](https://github.com/scott-jeffers/saturday-swmm/releases).
2. Unzip it somewhere you can write to (e.g. `Documents`), then double-click **`Saturday-SWMM.cmd`**.
3. Your browser opens the app by itself (`http://127.0.0.1:8765/`). Keep the console window open
   while you work; close it (or use **Quit** in the sidebar) to stop.

Everything stays on your machine — the server listens on `127.0.0.1` only. The release bundles its
own Python and exact, hash-verified dependencies, so it doesn't touch any Python you already have.
**About → Updates** shows whether Saturday-SWMM and each engine (OpenSWMM, PySWMM, EPA SWMM toolkit)
are current, installs updates in one click, and can undo an engine update.

## Run from source

Needs Python 3.10+ (3.13 tested) and Node.js 20+. OpenSWMM ships wheels for Windows x86_64 and Linux.

```powershell
# one-time setup
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
cd ..\frontend
npm ci
```

**Develop** (hot reload, two ports): `.\start-dev.ps1` → UI at <http://localhost:5280>, API on
`:8000` (Vite proxies `/api`). Stop with `.\stop-dev.ps1`. In VS Code / Cursor:
**Run Task → Saturday-SWMM: Start all**.

**Use like the release** (one port): `cd frontend; npm run build`, then
`backend\.venv\Scripts\python -m app.launcher` from `backend\`.

**Tests:** `cd backend; python -m pytest` and `cd frontend; npm test; npx tsc --noEmit`.

## Try it

- `examples/sample.inp` — tiny model, runs in a second with either engine.
- `examples/Bellinge_SWMM`, `examples/Bellinge-2D` and `examples/Bellinge_Streets_Streams` — the
  [Bellinge data set](https://doi.org/10.11583/DTU.c.5029124) (Pedersen et al., 2021, CC BY 4.0;
  see the `ATTRIBUTION.md` files). Bellinge is a multi-day continuous run with 1-minute
  reporting, so a full run takes a while.
- `examples/Exton_Stormwater` and `examples/Exton_2D` — downtown Exton, Pennsylvania, built from
  public GIS (see the `ATTRIBUTION.md` files). Exton 2D adds a 90,000-cell lidar surface along
  Valley Creek and floods it with a 100-year cloudburst; a run takes about 2 minutes.
- `examples/Exton_Groundwater` — the same valley floor with OpenSWMM 6's aquifer under the 2D
  mesh: rain soaks in, the water table rises and feeds the creeks. Two days of a 2-year storm, about
  5 minutes; compare it with its "Classic infiltration" scenario.

What you get:

- **Scenarios** — each what-if is its own complete `.inp` under `scenarios/`, with a parent. See
  what changed and pull in later parent edits (header menu next to the file name).
- **Model data** — every SWMM section as an editable table; paste from Excel.
- **Check model** before every run, with each problem linked to the map.
- **Results** — run summary, report tables, charts, profiles, and **Compare runs**: every run
  is kept per engine and scenario in `runs/`, so you can diff two and overlay observed data.
- Exports to CSV and GeoJSON, light and dark themes, keyboard shortcuts (press `?`).

On the map: switch Grid / OSM / imagery basemaps, select and edit nodes, links and subcatchments,
drag nodes, draw new objects, scrub the time slider after a run, pick two nodes for a profile, and
add DEMs (GeoTIFF) or shapefiles as background layers (copied into `{project}/gis/`). Projects
without a CRS default to `EPSG:25832`; set yours with the compass button.

## Versions and releases

The version lives in [`VERSION`](VERSION) and is shown in the app. Every change is listed in
[CHANGELOG.md](CHANGELOG.md). Merging a version bump into `main` makes GitHub Actions build, test
and publish the release, with pinned dependencies ([`backend/requirements-windows.lock`](backend/requirements-windows.lock)) — see
[docs/RELEASING.md](docs/RELEASING.md). Engines can be updated or rolled back from **About → Updates**.

## Architecture

- `frontend/` — React + Vite + TypeScript, MapLibre map, Monaco INP editor.
- `backend/` — FastAPI on `127.0.0.1`: projects and `.inp` editing, runs for every engine, results
  (`.out`, `.rpt`, 2D HDF5), GIS ingest. In the release it also serves the built UI.
- The browser never loads an engine; all file I/O and runs go through the local API, which only
  accepts `localhost` requests carrying the app's `X-Saturday-SWMM` header and refuses model edits
  while a run is in progress.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), API docs at `/docs` on the running server,
roadmap in [docs/ROADMAP.md](docs/ROADMAP.md).

## Configuration

| Variable | Effect |
|---|---|
| `PROJECTS_ROOT` | Only allow opening projects under this folder |
| `SATURDAY_SWMM_PORT` | Launcher port (default 8765) |
| `SATURDAY_SWMM_ALLOWED_HOSTS` | Extra host names the server answers to (comma separated) |
| `SATURDAY_SWMM_UI_DIR` | Serve the UI from a different folder |

## License

GPL-3.0-or-later — Copyright (C) 2026 Scott Jeffers. See [LICENSE](LICENSE) and third-party
credits in [NOTICE.md](NOTICE.md).
