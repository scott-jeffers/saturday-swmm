from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Query
from pydantic import BaseModel
from fastapi.responses import Response

from app.models.schemas import (
    MeshGenerateRequest,
    MeshGenerateResponse,
    MeshPreviewResponse,
    SpillTraceRequest,
    SpillTraceSummary,
    TimeSeriesResponse,
    TwoDBoundariesRenumberResponse,
    TwoDBoundariesResponse,
    TwoDBoundariesWriteRequest,
    TwoDFaceInfo,
    TwoDInfo,
    TwoDMeshResponse,
    TwoDMetadata,
    TwoDPeriodsResponse,
    TwoDSnapshotResponse,
)
from app.services.inp_model_service import inp_model_service
from app.services.mesh_generate_service import mesh_generate_service
from app.services.particle_trace_service import particle_trace_service
from app.services.project_service import project_service
from app.services.twod_mesh_service import twod_mesh_service
from app.services.twod_output_service import BinarySnapshot, twod_output_service


def _binary_response(snap: BinarySnapshot) -> Response:
    return Response(
        content=snap.body,
        media_type="application/octet-stream",
        headers={
            "X-Triangle-Count": str(snap.triangle_count),
            "X-Period": str(snap.period),
            "X-Value-Min": f"{snap.value_min:.6g}",
            "X-Value-Max": f"{snap.value_max:.6g}",
            "X-Variable": snap.variable,
            "X-Unit": snap.unit,
            "X-Time": snap.time or "",
            "Access-Control-Expose-Headers": (
                "X-Triangle-Count, X-Period, X-Value-Min, X-Value-Max, "
                "X-Variable, X-Unit, X-Time"
            ),
        },
    )

router = APIRouter(prefix="/api/2d", tags=["2d"])


@router.get("/info", response_model=TwoDInfo)
def twod_info() -> TwoDInfo:
    inp = project_service.require_inp()
    return TwoDInfo(**twod_mesh_service.info(inp, project_service.results_inp()))


@router.get("/mesh", response_model=TwoDMeshResponse)
def twod_mesh(crs: Optional[str] = Query(default=None)) -> TwoDMeshResponse:
    inp = project_service.require_inp()
    code = crs or project_service.get_crs()
    payload = twod_mesh_service.mesh_payload(inp, crs=code)
    return TwoDMeshResponse(**payload)


@router.get("/boundaries", response_model=TwoDBoundariesResponse)
def twod_boundaries(crs: Optional[str] = Query(default=None)) -> TwoDBoundariesResponse:
    inp = project_service.require_inp()
    code = crs or project_service.get_crs()
    return TwoDBoundariesResponse(**twod_mesh_service.boundaries_payload(inp, crs=code))


@router.put("/boundaries", response_model=TwoDBoundariesResponse)
def twod_boundaries_write(body: TwoDBoundariesWriteRequest) -> TwoDBoundariesResponse:
    inp = project_service.require_inp()
    code = project_service.get_crs()
    payload = inp_model_service.write_2d_boundary_conditions(
        inp,
        [item.model_dump() for item in body.items],
        write_defaults=body.write_defaults,
    )
    payload["crs"] = code
    return TwoDBoundariesResponse(
        crs=code,
        geojson=payload["geojson"],
        count=payload["count"],
        bc_types=payload.get("bc_types", []),
    )


@router.post("/boundaries/renumber", response_model=TwoDBoundariesRenumberResponse)
def twod_boundaries_renumber() -> TwoDBoundariesRenumberResponse:
    """Rewrite boundary rows saved with the old edge numbering to OpenSWMM's."""
    from app.services.edit_history import edit_history

    inp = project_service.require_inp()
    edit_history.set_label("Fix 2D boundary edge numbering")
    return TwoDBoundariesRenumberResponse(**twod_mesh_service.renumber_legacy_boundary_edges(inp))


@router.get("/metadata", response_model=TwoDMetadata)
def twod_metadata() -> TwoDMetadata:
    h5 = project_service.twod_h5_path()
    out = project_service.out_path()
    return twod_output_service.metadata(h5, out_path=out if out.is_file() else None)


@router.get("/periods", response_model=TwoDPeriodsResponse)
def twod_periods() -> TwoDPeriodsResponse:
    h5 = project_service.twod_h5_path()
    return twod_output_service.periods(h5)


@router.get("/snapshot", response_model=TwoDSnapshotResponse)
def twod_snapshot(
    period: int = Query(0, ge=0),
    variable: str = Query("depth"),
) -> TwoDSnapshotResponse:
    h5 = project_service.twod_h5_path()
    return twod_output_service.snapshot(h5, period, variable=variable)


@router.get("/envelope", response_model=TwoDSnapshotResponse)
def twod_envelope(variable: str = Query("depth")) -> TwoDSnapshotResponse:
    """Per-triangle max-over-time (Mesh2_face_max_depth when available)."""
    h5 = project_service.twod_h5_path()
    return twod_output_service.envelope(h5, variable=variable)


@router.get("/snapshot/binary")
def twod_snapshot_binary(
    period: int = Query(0, ge=0),
    variable: str = Query("depth"),
) -> Response:
    """Raw little-endian float32 × n_faces for large-mesh clients."""
    h5 = project_service.twod_h5_path()
    return _binary_response(
        twod_output_service.snapshot_binary(h5, period, variable=variable)
    )


@router.get("/envelope/binary")
def twod_envelope_binary(variable: str = Query("depth")) -> Response:
    """Raw little-endian float32 max-over-time per face."""
    h5 = project_service.twod_h5_path()
    return _binary_response(twod_output_service.envelope_binary(h5, variable=variable))


class SectionBody(BaseModel):
    #: The drawn line, lng/lat.
    coords: list[list[float]]


@router.post("/section")
def twod_section(body: SectionBody) -> dict:
    """Ground, cell beds and peak depths along a line across the 2D surface."""
    from app.services.twod_section_service import twod_section_service

    inp = project_service.require_inp()
    try:
        h5 = project_service.twod_h5_path()
    except Exception:
        h5 = None
    return twod_section_service.section(inp, body.coords, project_service.get_crs(), h5)


class RegionBody(BaseModel):
    #: The drawn area's outline, lng/lat.
    coords: list[list[float]]
    #: Depth below which a cell counts as dry (model units).
    dry: float = 0.01


@router.post("/region")
def twod_region(body: RegionBody) -> dict:
    """Water stored, area flooded and deepest water inside a drawn area, at every 2D frame."""
    from app.services.twod_section_service import twod_section_service

    inp = project_service.require_inp()
    return twod_section_service.region(inp, body.coords, project_service.get_crs(), project_service.twod_h5_path(), body.dry)


@router.post("/spill", response_model=SpillTraceSummary)
def twod_spill(body: SpillTraceRequest) -> SpillTraceSummary:
    """Release particles on the mesh and track them through the saved 2D results."""
    h5 = project_service.twod_h5_path()
    return SpillTraceSummary(
        **particle_trace_service.run(
            h5,
            points=[(float(x), float(y)) for x, y in body.points],
            start_sec=body.start_sec,
            duration_sec=body.duration_sec,
            particles=body.particles,
            dispersion=body.dispersion,
            seed=body.seed,
            node=body.node,
            inp_path=_optional(project_service.require_inp),
            out_path=_optional(project_service.out_path),
        )
    )


def _optional(get):
    try:
        return get()
    except Exception:
        return None


@router.get("/spill/frames")
def twod_spill_frames() -> Response:
    """The last spill trace: int32 triangle, float32 (w1, w2), uint8 state, float32 pipe (x, y), each [F*N]."""
    h5 = project_service.twod_h5_path()
    return Response(content=particle_trace_service.frames_binary(h5), media_type="application/octet-stream")


@router.delete("/spill")
def twod_spill_clear() -> dict[str, bool]:
    particle_trace_service.clear()
    return {"ok": True}


@router.get("/faces/{face_index}/series", response_model=TimeSeriesResponse)
def twod_face_series(
    face_index: int,
    variable: str = Query("depth"),
) -> TimeSeriesResponse:
    """Per-triangle timeseries from *.2d.h5 (same shape as 1D object series)."""
    h5 = project_service.twod_h5_path()
    return twod_output_service.face_series(h5, face_index, variable=variable)


@router.get("/faces/{face_index}", response_model=TwoDFaceInfo)
def twod_face_info(face_index: int) -> TwoDFaceInfo:
    """Static mesh properties for one triangle (inspector)."""
    inp = project_service.require_inp()
    return TwoDFaceInfo(**twod_mesh_service.face_info(inp, face_index))


def _build_from_request(body: MeshGenerateRequest):
    from app.services.mesh_generate_service import bbox_polygon, normalize_polygon

    inp = project_service.require_inp()
    if body.polygon:
        poly_pts = normalize_polygon(body.polygon)
    elif body.bbox is not None:
        poly_pts = bbox_polygon(body.bbox.minx, body.bbox.miny, body.bbox.maxx, body.bbox.maxy)
    else:
        from fastapi import HTTPException

        raise HTTPException(
            status_code=400, detail="Provide polygon and/or bbox for the mesh AOI"
        )

    return mesh_generate_service.build_for_project(
        inp,
        polygon=poly_pts,
        max_size=body.cell_size,
        min_size=body.min_cell_size,
        mannings_n=body.mannings_n,
        dem_layer_id=body.dem_layer_id,
        constant_z=body.constant_z,
        terrain_tolerance=body.terrain_tolerance,
        follow_channels=body.follow_channels,
        pin_nodes=body.pin_nodes,
        breakline_layer_ids=body.breakline_layer_ids,
        crs=project_service.get_crs(),
        channels=_channels(body.channels),
        roads=[r.model_dump() for r in body.roads],
    )


def _channels(rows):
    from fastapi import HTTPException

    from app.services import river_channels as rc

    out = []
    for i, row in enumerate(rows or []):
        try:
            out.append(rc.from_dict(row.model_dump()))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"{row.name or f'Channel {i + 1}'}: {exc}") from exc
    return out


@router.post("/mesh/preview", response_model=MeshPreviewResponse)
def mesh_preview(body: MeshGenerateRequest) -> MeshPreviewResponse:
    project_service.require_inp()
    mesh = _build_from_request(body)
    payload = mesh_generate_service.preview_payload(mesh, crs=project_service.get_crs())
    return MeshPreviewResponse(**payload)


@router.post("/mesh/generate", response_model=MeshGenerateResponse)
def mesh_generate(body: MeshGenerateRequest) -> MeshGenerateResponse:
    inp = project_service.require_inp()
    mesh = _build_from_request(body)
    written = inp_model_service.write_2d_mesh(
        inp,
        vertices=mesh.vertices,
        triangles=mesh.triangles,
        vertex_node_map=[(vid, node, mesh_generate_service.coupling_cd) for node, vid in mesh.node_vertices.items()],
        replace=body.replace,
        quads=mesh.quads,
        initial_hgl=mesh.initial_hgl,
    )
    info = TwoDInfo(**twod_mesh_service.info(inp, project_service.results_inp()))
    mesh_payload = TwoDMeshResponse(
        **twod_mesh_service.mesh_payload(inp, crs=project_service.get_crs())
    )
    return MeshGenerateResponse(
        info=info,
        mesh=mesh_payload,
        warnings=mesh.warnings,
        written=written,
    )
