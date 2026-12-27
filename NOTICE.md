# Third-party notices

Saturday-SWMM is GPL-3.0-or-later. It depends on (and ships example data from) other projects that keep their own licenses. This file is the project-level credit list; package managers retain full license texts for installed dependencies.

## Simulation engine

**OpenSWMM Engine** — [HydroCouple/openswmm.engine](https://github.com/HydroCouple/openswmm.engine)  
Author: **Caleb Buahin** (HydroCouple)  
License: [MIT](https://opensource.org/licenses/MIT)  
PyPI: [`openswmm`](https://pypi.org/project/openswmm/)

Saturday-SWMM uses the OpenSWMM Python package (`openswmm.engine`) as its local solver. OpenSWMM is a community-driven continuation of the EPA Storm Water Management Model (SWMM). Original EPA SWMM material is in the public domain (17 U.S.C. § 105).

Copyright (c) HydroCouple / Caleb Buahin. See the OpenSWMM repository for the full MIT license text.

**HydroCouple MeshKit** — [HydroCouple/Meshkit](https://github.com/HydroCouple/Meshkit)  
Author: **Caleb Buahin** (HydroCouple) and contributors  
License: [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)  
PyPI: [`hydrocouple.meshkit`](https://pypi.org/project/hydrocouple.meshkit/)

Saturday-SWMM generates its 2D surface meshes with MeshKit, the mesher extracted from the OpenSWMM GUI. MeshKit includes Jonathan Richard Shewchuk's robust geometric predicates (public domain). See MeshKit's LICENSE and NOTICE for the full text.

**Particle Tracking (SWMMVis)** — [HydroCouple/openswmm.gui](https://github.com/HydroCouple/openswmm.gui), branch `swmm6_3d`, `src/output/particletracesolver.cpp` and `particletracerun.cpp`  
Author: **Caleb Buahin** (HydroCouple)  
License: [GPL-3.0-or-later](https://www.gnu.org/licenses/gpl-3.0.html)

Saturday-SWMM's spill tracking (`backend/app/services/particle_tracer.py`) is a NumPy port of this method: RT0 velocity from the saved edge fluxes, the Itô random walk with Elder dispersion, and the triangle-to-triangle walk with reflection at walls and dry cells.

**EPA SWMM 5 via PySWMM** — [pyswmm/pyswmm](https://github.com/pyswmm/pyswmm) (BSD-2-Clause) and [`swmm-toolkit`](https://github.com/pyswmm/swmm-python) (CC0 / public domain). The EPA SWMM 5 engine is public domain (U.S. EPA). Used by the "EPA SWMM 5" engine.


**EPANET 2.3** — [OpenWaterAnalytics/EPANET](https://github.com/OpenWaterAnalytics/EPANET) (MIT). Compiled to WebAssembly by `tools/wasm/build-epanet-wasm.sh` for the EPANET viewer. The example networks Net1, Net2 and Net3 ship with it. Copyright (c) 2019 the EPANET authors (see the repository's AUTHORS and LICENSE).

## Portable release

The Windows portable zip bundles the official **CPython** embeddable distribution (PSF License) and the exact Python packages listed in `backend/requirements-windows.lock`, each under its own license (kept in `python/Lib/site-packages/*.dist-info`).

## Example data

**Bellinge data set** (Pedersen et al., 2021) — CC BY 4.0  
See [examples/Bellinge_SWMM/ATTRIBUTION.md](examples/Bellinge_SWMM/ATTRIBUTION.md), [examples/Bellinge-2D/ATTRIBUTION.md](examples/Bellinge-2D/ATTRIBUTION.md) and [examples/Bellinge_Streets_Streams/ATTRIBUTION.md](examples/Bellinge_Streets_Streams/ATTRIBUTION.md).

**SWMM model collection** — [SWMMBobSWMM6/1729-SWMM5-Models-2030](https://github.com/SWMMBobSWMM6/1729-SWMM5-Models-2030)  
Author: **Bob Dickinson**  
License: [Unlicense](https://unlicense.org/) (public domain)

The Model library in Saturday-SWMM Online reads this collection live from GitHub.

## Other runtime dependencies (summary)

These are pulled in via `pip` / `npm` and are not re-licensed by this project. All listed licenses are permissive and compatible with using them from a GPL application as separate dependencies.

| Component | Typical license | Role |
|-----------|-----------------|------|
| FastAPI, Starlette, Uvicorn, Pydantic | MIT / BSD | Backend API |
| rasterio, pyogrio, shapely, pyproj, geopandas, Pillow, h5py | MIT / BSD / Apache-2.0 (as published by each project) | GIS / 2D I/O |
| React, React DOM, Vite, TypeScript | MIT / Apache-2.0 | Frontend toolchain |
| MapLibre GL JS | BSD-3-Clause | Map rendering |
| maplibre-contour | BSD-3-Clause | Topo basemap contour lines |
| react-map-gl, Turf.js, proj4, Recharts | MIT / ISC / BSD | Map / geo / charts |
| Radix UI, Tailwind CSS, Lucide, Monaco Editor, TanStack Query | MIT | UI |
| Inter (`@fontsource/inter`) | OFL-1.1 | UI font |

**Voice** — `frontend/src/epanet/mission/voice/*.mp3` (the Kylie Saves Downingtown game) were made with Kokoro-82M (Apache-2.0), by `scripts/build_mission_voice.py`. The model itself is not distributed.

**Audio** — `frontend/public/audio/coastal-starlight.mp3` (broadcast mode background track). *Source and license to be confirmed before redistribution.*

Basemap tiles (when OSM or other remote styles are used) are subject to the tile provider’s terms (for example OpenStreetMap contributors’ data under ODbL).

If you redistribute binary wheels or minified bundles that embed third-party code, keep each upstream copyright and license notice intact as required by that license.
