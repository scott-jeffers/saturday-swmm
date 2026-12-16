from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query, Request, HTTPException

from app.models.schemas import (
    BrowseFileRequest,
    BrowseFileResponse,
    BrowseFolderRequest,
    BrowseFolderResponse,
    CreateProjectRequest,
    InpContent,
    OpenProjectRequest,
    ProjectCrsRequest,
    ProjectDatFileInfo,
    ProjectFileContent,
    ProjectInfo,
    ProjectSimulationEngineRequest,
    RainFileSpan,
    SaveInpRequest,
    WriteProjectFileRequest,
)
from app.services.folder_dialog import pick_file, pick_folder
from app.services.project_service import project_service

router = APIRouter(prefix="/api/projects", tags=["projects"])


@router.post("/browse", response_model=BrowseFolderResponse)
def browse_folder(body: BrowseFolderRequest | None = None) -> BrowseFolderResponse:
    """Open a native OS folder picker on the local machine (blocks until dismissed)."""
    req = body or BrowseFolderRequest()
    try:
        path = pick_folder(req.title, allow_new_folder=req.allow_new_folder)
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Folder picker failed: {exc}"
        ) from exc
    if not path:
        return BrowseFolderResponse(path=None, cancelled=True)
    return BrowseFolderResponse(path=path, cancelled=False)


@router.post("/browse-file", response_model=BrowseFileResponse)
def browse_file(body: BrowseFileRequest | None = None) -> BrowseFileResponse:
    """Open a native OS file picker for DEM / shapefile selection."""
    req = body or BrowseFileRequest()
    try:
        path = pick_file(req.title, filetypes=req.filetypes)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"File picker failed: {exc}") from exc
    if not path:
        return BrowseFileResponse(path=None, cancelled=True)
    return BrowseFileResponse(path=path, cancelled=False)


@router.post("/open", response_model=ProjectInfo)
def open_project(body: OpenProjectRequest) -> ProjectInfo:
    """Open a project folder, or a project .zip: that is unpacked into a new folder beside
    it (named after the project) first, and the folder opened."""
    from pathlib import Path

    p = Path(body.path.strip().strip('"'))
    if p.suffix.lower() == ".zip" and p.is_file():
        from app.services import project_bundle

        return project_service.open_project(str(project_bundle.unpack(p)))
    return project_service.open_project(body.path)


@router.post("/import", response_model=ProjectInfo)
async def import_project(request: Request, name: str = Query(default="project", max_length=120)) -> ProjectInfo:
    """Open a project .zip sent in the request body (e.g. a project fetched from GitHub):
    it is unpacked into a new folder under Documents/Saturday-SWMM and opened."""
    import tempfile
    from pathlib import Path

    from app.services import project_bundle

    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="No project file was sent")
    home = Path.home()
    parent = (home / "Documents" if (home / "Documents").is_dir() else home) / "Saturday-SWMM"
    parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(suffix=".zip")
    import os

    os.close(fd)
    zpath = Path(tmp)
    try:
        zpath.write_bytes(body)
        folder = project_bundle.unpack(zpath, parent, name=name)
    finally:
        zpath.unlink(missing_ok=True)
    return project_service.open_project(str(folder))


@router.post("/create", response_model=ProjectInfo)
def create_project(body: CreateProjectRequest) -> ProjectInfo:
    return project_service.create_project(
        body.path, name=body.name, flow_units=body.flow_units, infiltration=body.infiltration,
        routing=body.routing, start_date=body.start_date, crs=body.crs,
    )


@router.get("/current", response_model=ProjectInfo)
def current_project() -> ProjectInfo:
    return project_service.current()


@router.put("/crs", response_model=ProjectInfo)
def set_project_crs(body: ProjectCrsRequest) -> ProjectInfo:
    """Set the active project's engineering CRS (stored in saturday-swmm-project.json)."""
    return project_service.set_crs(body.crs)


@router.put("/simulation-engine", response_model=ProjectInfo)
def set_simulation_engine(body: ProjectSimulationEngineRequest) -> ProjectInfo:
    """Set simulation engine: auto (default), openswmm, pyswmm (EPA SWMM 5.2) or flow_accum."""
    return project_service.set_simulation_engine(body.simulation_engine)


@router.get("/graphs")
def get_graphs() -> dict[str, Any]:
    """Saved graphs, kept in the project folder (graphs.json)."""
    return {"graphs": project_service.get_graphs()}


@router.put("/graphs")
def put_graphs(body: dict[str, Any]) -> dict[str, Any]:
    graphs = body.get("graphs")
    if not isinstance(graphs, list):
        raise HTTPException(status_code=400, detail="graphs must be a list")
    return {"graphs": project_service.set_graphs(graphs)}


@router.get("/profiles")
def get_profiles() -> dict[str, Any]:
    """Saved profiles, kept in the project folder (profiles.json)."""
    return {"profiles": project_service.get_profiles()}


@router.put("/profiles")
def put_profiles(body: dict[str, Any]) -> dict[str, Any]:
    profiles = body.get("profiles")
    if not isinstance(profiles, list):
        raise HTTPException(status_code=400, detail="profiles must be a list")
    return {"profiles": project_service.set_profiles(profiles)}


@router.get("/package")
def review_package():
    """The model, its results and a small manifest in one .zip for the browser viewer."""
    import io
    import json
    import zipfile
    from datetime import datetime, timezone

    from fastapi.responses import Response

    from app.version import APP_VERSION

    info = project_service.current()
    inp = project_service.require_inp()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(inp, inp.name)
        for p in (inp.with_suffix(".rpt"), inp.with_suffix(".out")):
            if p.is_file():
                z.write(p, p.name)
        z.writestr(
            "saturday-swmm-review.json",
            json.dumps(
                {
                    "model": inp.name,
                    "scenario": info.scenario_name,
                    "crs": info.crs,
                    "crs_proj4": info.crs_proj4,
                    "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "app_version": APP_VERSION,
                    "results_stale": info.results_stale,
                },
                indent=2,
            ),
        )
    name = f"{inp.stem}-{info.scenario_name}-review.zip".replace(" ", "_")
    return Response(buf.getvalue(), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/package/full")
def project_package(results: bool = Query(default=True, description="Include results: .out/.rpt, saved runs, storm runs and 2D results")):
    """The whole project as one .zip that opens again here or in Saturday-SWMM Online:
    model, scenarios, storms, rain files, GIS layers, site data, named restore points,
    the map view (view.json) and, unless ``results=false``, every result. Automatic
    restore points are left out. A manifest (saturday-swmm-project.json) says what's in it."""
    from fastapi.responses import FileResponse
    from starlette.background import BackgroundTask

    from app.services import project_bundle

    root = project_service.require_root()
    inp = project_service.require_inp()
    path = project_bundle.write_package(root, inp, results=results, crs=project_service.current().crs)
    name = f"{root.name or inp.stem}-project.zip".replace(" ", "_")
    return FileResponse(path, media_type="application/zip", filename=name, background=BackgroundTask(lambda: path.unlink(missing_ok=True)))


@router.get("/files/dat", response_model=list[ProjectDatFileInfo])
def list_dat_files() -> list[ProjectDatFileInfo]:
    return [ProjectDatFileInfo(**f) for f in project_service.list_dat_files()]


@router.get("/files/{filename}/span", response_model=RainFileSpan)
def rain_file_span(filename: str) -> RainFileSpan:
    return RainFileSpan(**project_service.rain_file_span(filename))


@router.get("/files/{filename}", response_model=ProjectFileContent)
def read_project_file(
    filename: str,
    optional: bool = Query(default=False, description="Answer exists=false instead of 404 when the file is absent"),
) -> ProjectFileContent:
    try:
        return ProjectFileContent(**project_service.read_project_file(filename))
    except HTTPException as exc:
        if optional and exc.status_code == 404:
            return ProjectFileContent(filename=filename, content="", exists=False)
        raise


@router.delete("/files/{filename}", response_model=ProjectInfo)
def delete_project_file(filename: str) -> ProjectInfo:
    return project_service.delete_project_file(filename)


@router.post("/files", response_model=ProjectInfo)
def write_project_file(body: WriteProjectFileRequest) -> ProjectInfo:
    """Write a text file (e.g. design_storm.dat) into the open project folder."""
    return project_service.write_project_file(body.filename, body.content)


inp_router = APIRouter(prefix="/api", tags=["inp"])


_INP_CACHE: dict[str, tuple[bytes, bytes]] = {}


@inp_router.get("/inp", response_model=InpContent)
def get_inp(request: Request):
    """The model text for the editor. Cached and compressed once per file
    content, with an ETag, so reopening the editor on a big model is instant."""
    import gzip
    import json

    from fastapi.responses import Response

    from app.services.inp_model_service import inp_model_service

    inp = project_service.require_inp()
    key = inp_model_service.content_key(inp)
    etag = f'"inp-{key}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    entry = _INP_CACHE.get(key)
    if entry is None:
        raw = json.dumps({"text": project_service.read_inp()}).encode()
        entry = (raw, gzip.compress(raw, compresslevel=1, mtime=0))
        _INP_CACHE.clear()
        _INP_CACHE[key] = entry
    headers = {"ETag": etag, "Cache-Control": "no-cache", "Vary": "Accept-Encoding"}
    if "gzip" in request.headers.get("accept-encoding", "").lower():
        headers["Content-Encoding"] = "gzip"
        return Response(content=entry[1], media_type="application/json", headers=headers)
    return Response(content=entry[0], media_type="application/json", headers=headers)


@inp_router.get("/inp/scenario/{sid}")
def get_scenario_inp(sid: str) -> dict[str, str]:
    """Another scenario's model text, for comparing the open one with its parent."""
    from app.services.scenario_service import scenario_service

    path = scenario_service.inp_path(sid)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"The scenario's model file is missing: {path.name}")
    return {"id": sid, "text": path.read_text(encoding="utf-8", errors="replace")}


@inp_router.put("/inp", response_model=InpContent)
def save_inp(body: SaveInpRequest) -> InpContent:
    from app.services.inp_model_service import inp_model_service

    project_service.write_inp(body.text)
    inp_model_service.invalidate()
    return InpContent(text=body.text)
