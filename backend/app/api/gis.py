from __future__ import annotations

import json
from typing import Any, Optional

from pydantic import BaseModel

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response

from app.models.schemas import (
    FlowAccumInfo,
    GisIngestRequest,
    GisLayer,
    GisLayerInfo,
    GisLayerList,
    GisLayerPatch,
    GisGeoJsonLayerRequest,
    GisWebLayerRequest,
)
from app.services.flow_accum_service import (
    flow_accum_bounds_path,
    flow_accum_meta_path,
    flow_accum_png_path,
    flow_floodplain_geojson_path,
    has_flow_accum_results,
)
from app.services.fs_utils import atomic_write_text, finite_json
from app.services.gis_service import NeedsCrsError, gis_service
from app.services.project_service import project_service

router = APIRouter(prefix="/api/gis", tags=["gis"])


def _needs_crs_http(exc: NeedsCrsError) -> HTTPException:
    return HTTPException(
        status_code=409,
        detail={"needs_crs": True, "message": exc.message},
    )


@router.get("/layers", response_model=GisLayerList)
def list_layers() -> GisLayerList:
    return GisLayerList(**gis_service.list_layers())


class DemSampleRequest(BaseModel):
    layer_id: Optional[str] = None
    points: list[list[float]]


@router.post("/dem/sample")
def sample_dem(body: DemSampleRequest) -> dict[str, Any]:
    """Ground heights at points (project CRS) from a DEM layer, nearest cell; null where it
    has no data. Also the DEM's cell size. Used to read a river's width off a lidar DEM."""
    import math

    import numpy as np
    import rasterio

    if len(body.points) > 200_000:
        raise HTTPException(status_code=400, detail="Too many points (at most 200,000).")
    path = gis_service._resolve_dem_path(body.layer_id)
    with rasterio.open(path) as src:
        nd = src.nodata
        z: list[Optional[float]] = []
        coords = [(float(p[0]), float(p[1])) for p in body.points if len(p) >= 2]
        for (v,) in src.sample(coords, indexes=[1], masked=True):
            f = None if v is None or np.ma.is_masked(v) else float(v)
            if f is not None and (not math.isfinite(f) or (nd is not None and f == nd) or f < -1e30):
                f = None
            z.append(f)
        cell = (abs(src.transform.a) + abs(src.transform.e)) / 2
    return {"z": z, "cell": cell}


@router.get("/layers/{layer_id}", response_model=GisLayerInfo)
def get_layer(layer_id: str) -> GisLayerInfo:
    return GisLayerInfo(**gis_service.get_layer(layer_id))


@router.get("/layers/{layer_id}/features")
def layer_features(layer_id: str, minx: float, miny: float, maxx: float, maxy: float) -> Response:
    """A vector layer's features that touch a box, in the project CRS and as precise as the file
    (the map's preview is simplified): road edges are read off them."""
    from app.services.mesh_generate_service import layer_frame

    df = layer_frame(layer_id, (minx, miny, maxx, maxy))
    return Response(json.dumps(finite_json(json.loads(df.to_json(drop_id=True, default=str)))), media_type="application/geo+json")


@router.post("/layers/dem", response_model=GisLayer)
def ingest_dem(body: GisIngestRequest) -> GisLayer:
    try:
        return GisLayer(
            **gis_service.ingest_dem(
                body.source_path,
                name=body.name,
                source_crs=body.source_crs,
                copy=body.copy_to_project,
            )
        )
    except NeedsCrsError as exc:
        raise _needs_crs_http(exc) from exc


@router.post("/layers/vector", response_model=GisLayer)
def ingest_vector(body: GisIngestRequest) -> GisLayer:
    try:
        return GisLayer(
            **gis_service.ingest_vector(
                body.source_path,
                name=body.name,
                source_crs=body.source_crs,
            )
        )
    except NeedsCrsError as exc:
        raise _needs_crs_http(exc) from exc


@router.post("/layers/web", response_model=GisLayer)
def add_web_layer(body: GisWebLayerRequest) -> GisLayer:
    return GisLayer(**gis_service.add_web_layer(body.name, body.web.model_dump()))


@router.post("/layers/geojson", response_model=GisLayer)
def add_geojson_layer(body: GisGeoJsonLayerRequest) -> GisLayer:
    return GisLayer(**gis_service.add_geojson_layer(body.name, body.geojson, body.source))


@router.patch("/layers/{layer_id}", response_model=GisLayer)
def patch_layer(layer_id: str, body: GisLayerPatch) -> GisLayer:
    patch = body.model_dump(exclude_none=True)
    return GisLayer(**gis_service.patch_layer(layer_id, patch))


@router.delete("/layers/{layer_id}", response_model=GisLayerList)
def delete_layer(layer_id: str) -> GisLayerList:
    return GisLayerList(**gis_service.delete_layer(layer_id))


@router.get("/preview/{layer_id}/hillshade.png")
def preview_hillshade(layer_id: str) -> FileResponse:
    path = gis_service.preview_path(layer_id, "hillshade")
    return FileResponse(path, media_type="image/png", filename=f"{layer_id}_hillshade.png")


@router.get("/preview/{layer_id}/vector.geojson", response_model=None)
def preview_vector(layer_id: str) -> FileResponse | Response:
    path = gis_service.preview_path(layer_id, "vector")
    # Layers added before empty attribute cells were written as null hold bare NaN,
    # which browsers can't parse: send those cleaned (and fix the file).
    raw = path.read_bytes()
    if b"NaN" in raw or b"Infinity" in raw:
        try:
            text = json.dumps(finite_json(json.loads(raw)))
        except ValueError:
            text = None
        if text is not None:
            try:
                atomic_write_text(path, text)
            except OSError:
                pass
            return Response(text, media_type="application/geo+json")
    return FileResponse(path, media_type="application/geo+json", filename=f"{layer_id}.geojson")


@router.get("/preview/{layer_id}/bounds.json")
def preview_bounds(layer_id: str) -> FileResponse:
    path = gis_service.preview_path(layer_id, "bounds")
    return FileResponse(path, media_type="application/json", filename=f"{layer_id}_bounds.json")


@router.get("/flow/info", response_model=FlowAccumInfo)
def flow_accum_info() -> FlowAccumInfo:
    """Status + WGS84 bounds for the DEM flow-accumulation overlay."""
    root = project_service.require_root()
    if not has_flow_accum_results(root):
        return FlowAccumInfo(available=False)
    bounds_raw: dict[str, Any] = json.loads(
        flow_accum_bounds_path(root).read_text(encoding="utf-8")
    )
    meta: dict[str, Any] = {}
    meta_path = flow_accum_meta_path(root)
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
    geojson = flow_floodplain_geojson_path(root)
    return FlowAccumInfo(
        available=True,
        bounds=bounds_raw,  # type: ignore[arg-type]
        png_url="/api/gis/flow/accum.png",
        geojson_url="/api/gis/flow/floodplain.geojson" if geojson.is_file() else None,
        width=meta.get("width"),
        height=meta.get("height"),
        cell_area_m2=meta.get("cell_area_m2"),
        max_area_m2=meta.get("max_area_m2"),
        hand_max=meta.get("hand_max"),
        polygon_count=meta.get("polygon_count"),
    )


@router.get("/flow/accum.png")
def flow_accum_png() -> FileResponse:
    root = project_service.require_root()
    path = flow_accum_png_path(root)
    if not path.is_file():
        raise HTTPException(
            status_code=404,
            detail="No flow accumulation overlay. Run with DEM flow accumulation engine first.",
        )
    return FileResponse(
        path,
        media_type="image/png",
        filename="flow_accum.png",
        headers={"Cache-Control": "no-cache"},
    )


@router.get("/flow/floodplain.geojson")
def flow_floodplain_geojson() -> FileResponse:
    root = project_service.require_root()
    path = flow_floodplain_geojson_path(root)
    if not path.is_file():
        raise HTTPException(
            status_code=404,
            detail="No floodplain polygons. Run with DEM flow accumulation engine first.",
        )
    return FileResponse(
        path,
        media_type="application/geo+json",
        filename="flow_floodplain.geojson",
        headers={"Cache-Control": "no-cache"},
    )


class _DelineateBody(BaseModel):
    x: float
    y: float
    snap: Optional[float] = None


@router.post("/delineate")
def delineate(body: _DelineateBody) -> dict[str, Any]:
    """The area draining to a point (project coordinates), from the project's DEM."""
    from app.services.delineate_service import delineate as run

    return run(body.x, body.y, body.snap)
