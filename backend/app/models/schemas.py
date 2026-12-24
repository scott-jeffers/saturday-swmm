from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator


class RunStatus(str, Enum):
    idle = "idle"
    running = "running"
    completed = "completed"
    failed = "failed"
    cancelled = "cancelled"


class OpenProjectRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a project folder containing an .inp file")


class CreateProjectRequest(BaseModel):
    path: str = Field(..., description="Absolute path to an empty or new project folder")
    name: Optional[str] = Field(
        default=None,
        description="Optional INP file name (defaults to <folder>.inp)",
    )
    flow_units: str = "CFS"
    infiltration: str = "HORTON"
    routing: str = "DYNWAVE"
    start_date: Optional[str] = Field(default=None, description="ISO date the simulation starts (one day long)")
    crs: Optional[str] = Field(default=None, description="Coordinate system, e.g. EPSG:2272")


class BrowseFolderRequest(BaseModel):
    title: str = Field(default="Select project folder")
    allow_new_folder: bool = True


class BrowseFolderResponse(BaseModel):
    path: Optional[str] = None
    cancelled: bool = False


class BrowseFileRequest(BaseModel):
    title: str = Field(default="Select file")
    filetypes: list[str] = Field(
        default_factory=lambda: ["*.*"],
        description="File dialog filters, e.g. ['*.tif', '*.tiff'] or ['*.zip']",
    )


class BrowseFileResponse(BaseModel):
    path: Optional[str] = None
    cancelled: bool = False


SimulationEngine = Literal["openswmm", "pyswmm", "flow_accum"]


class ProjectInfo(BaseModel):
    path: str
    inp_name: str
    inp_path: str
    scenario_id: str = "base"
    scenario_name: str = "Base"
    storm_id: str = "model"
    storm_name: str = "Model rainfall"
    flow_units: Optional[str] = None
    infiltration: Optional[str] = None
    files: list[str]
    out_path: Optional[str] = None
    rpt_path: Optional[str] = None
    has_out: bool = False
    has_rpt: bool = False
    has_2d_mesh: bool = False
    has_2d_results: bool = False
    twod_path: Optional[str] = None
    crs: str = "EPSG:25832"
    crs_proj4: Optional[str] = None
    crs_area: Optional[list[float]] = Field(
        default=None, description="Where the CRS is meant to be used, [west, south, east, north] in degrees"
    )
    crs_confirmed: bool = Field(
        default=True, description="False when the CRS is only the default guess (prompt the user)"
    )
    simulation_engine: SimulationEngine = "pyswmm"
    simulation_engine_choice: Literal["auto", "openswmm", "pyswmm", "flow_accum"] = Field(
        default="auto", description="What the user picked; 'auto' resolves per model"
    )
    simulation_engine_reason: str = ""
    has_flow_accum_results: bool = False
    results_stale: bool = Field(
        default=False, description="True when the .inp changed after the results file was written"
    )


class ProjectCrsRequest(BaseModel):
    crs: str = Field(..., description="EPSG code, e.g. EPSG:2272 or EPSG:25832")


class ProjectSimulationEngineRequest(BaseModel):
    simulation_engine: Literal["auto", "openswmm", "pyswmm", "flow_accum"] = Field(
        ...,
        description=(
            "'auto' (default: EPA SWMM 5.2 for 1D models, OpenSWMM 6 when the model has a 2D mesh), "
            "'openswmm' (OpenSWMM 6), 'pyswmm' (EPA SWMM 5 via PySWMM), "
            "or 'flow_accum' (DEM-only flow accumulation)"
        ),
    )


class CrsSearchHit(BaseModel):
    auth_code: str = Field(..., description="e.g. EPSG:2272")
    name: str
    area_of_use: Optional[str] = None
    proj4: Optional[str] = None
    source: Literal["local", "epsg.io"] = "local"


class CrsSearchResponse(BaseModel):
    query: str
    online: bool = False
    hits: list[CrsSearchHit] = Field(default_factory=list)
    warning: Optional[str] = None


class CrsPreset(BaseModel):
    auth_code: str
    label: str
    name: Optional[str] = None


class CrsPresetList(BaseModel):
    presets: list[CrsPreset]


class InpContent(BaseModel):
    text: str


class SaveInpRequest(BaseModel):
    text: str


class RunStatusResponse(BaseModel):
    status: RunStatus
    engine: Optional[str] = Field(
        default=None, description="Engine that produced this status (openswmm | pyswmm | flow_accum)"
    )
    progress: float = 0.0
    message: str = ""
    error: Optional[str] = None
    inp_path: Optional[str] = None
    rpt_path: Optional[str] = None
    out_path: Optional[str] = None
    step_count: Optional[int] = None
    expected_steps: Optional[int] = None
    live_rendering: bool = False


class StartRunRequest(BaseModel):
    """Optional body for POST /api/runs."""

    live_rendering: bool = False
    simulation_engine: Optional[SimulationEngine] = Field(
        default=None,
        description="Override project engine for this run (openswmm | pyswmm | flow_accum)",
    )


class LiveSnapshotResponse(BaseModel):
    """Solver-memory snapshot while a run is in progress (live rendering)."""

    available: bool = False
    time: Optional[str] = None
    node_ids: list[str] = Field(default_factory=list)
    link_ids: list[str] = Field(default_factory=list)
    subcatchment_ids: list[str] = Field(default_factory=list)
    node_depths: list[float] = Field(default_factory=list)
    link_flows: list[float] = Field(default_factory=list)
    subcatchment_runoffs: list[float] = Field(default_factory=list)
    node_depth_min: float = 0.0
    node_depth_max: float = 0.0
    link_flow_min: float = 0.0
    link_flow_max: float = 0.0
    subcatchment_runoff_min: float = 0.0
    subcatchment_runoff_max: float = 0.0
    # Optional 2D surface depths (triangle-ordered); absent when 2D inactive
    has_twod: bool = False
    twod_triangle_count: int = 0
    twod_values: list[float] = Field(default_factory=list)
    twod_value_min: float = 0.0
    twod_value_max: float = 0.0


class RptContent(BaseModel):
    text: str
    path: str


class OutMetadata(BaseModel):
    node_count: int
    link_count: int
    subcatchment_count: int = 0
    period_count: int
    report_step_sec: float
    path: str


class IdList(BaseModel):
    ids: list[str]


class OutVariableInfo(BaseModel):
    id: str
    label: str
    unit: str = ""


class VariableListResponse(BaseModel):
    kind: str
    variables: list[OutVariableInfo]


class TimeSeriesResponse(BaseModel):
    object_id: str
    variable: str
    variable_label: str = ""
    unit: str = ""
    report_step_sec: float
    values: list[float]
    times_sec: list[float]
    times: list[str] = Field(default_factory=list)


class EngineUpdateRequest(BaseModel):
    """Optional pin; omit / null to install the latest PyPI version when newer."""

    version: Optional[str] = None


class MapBounds(BaseModel):
    minx: float
    miny: float
    maxx: float
    maxy: float


class ModelNetwork(BaseModel):
    crs: str = "EPSG:25832"
    bounds: Optional[MapBounds] = None
    geojson: dict[str, Any]
    counts: dict[str, int]


class ModelObjectResponse(BaseModel):
    object_type: Literal["node", "link", "subcatchment"]
    id: str
    attributes: dict[str, Any]
    geometry: Optional[dict[str, Any]] = None


class ModelObjectPatch(BaseModel):
    # Node common / coordinates
    x: Optional[float] = None
    y: Optional[float] = None
    elevation: Optional[float] = None
    max_depth: Optional[float] = None
    # Junction
    init_depth: Optional[float] = None
    sur_depth: Optional[float] = None
    aponded: Optional[float] = None
    ponded_area: Optional[float] = None
    # Outfall
    type: Optional[str] = None
    outfall_type: Optional[str] = None
    stage_data: Optional[str] = None
    gated: Optional[str] = None
    route_to: Optional[str] = None
    # Storage
    shape: Optional[str] = None
    curve: Optional[str] = None
    coeff_a: Optional[float] = None
    coeff_b: Optional[float] = None
    coeff_c: Optional[float] = None
    coeff_d: Optional[float] = None
    fevap: Optional[float] = None
    # Link common
    link_kind: Optional[Literal["conduit", "pump", "orifice", "weir", "outlet"]] = None
    from_node: Optional[str] = None
    to_node: Optional[str] = None
    # Conduit
    length: Optional[float] = None
    roughness: Optional[float] = None
    in_offset: Optional[float] = None
    out_offset: Optional[float] = None
    init_flow: Optional[float] = None
    max_flow: Optional[float] = None
    diameter: Optional[float] = None
    geom1: Optional[float] = None
    geom2: Optional[float] = None
    geom3: Optional[float] = None
    geom4: Optional[float] = None
    barrels: Optional[float] = None
    # Irregular channel: the [TRANSECTS] name (sets the shape to IRREGULAR)
    transect: Optional[str] = None
    vertices: Optional[list[list[float]]] = None
    # Pump
    pump_curve: Optional[str] = None
    status: Optional[str] = None
    startup: Optional[float] = None
    shutoff: Optional[float] = None
    # Orifice
    orifice_type: Optional[str] = None
    offset: Optional[float] = None
    qcoeff: Optional[float] = None
    close_time: Optional[float] = None
    # Weir
    weir_type: Optional[str] = None
    crest_height: Optional[float] = None
    end_con: Optional[float] = None
    end_coeff: Optional[float] = None
    # Outlet
    outlet_type: Optional[str] = None
    qcoeff_or_curve: Optional[str] = None
    qexpon: Optional[float] = None
    # Subcatchment
    area: Optional[float] = None
    pct_imperv: Optional[float] = None
    outlet: Optional[str] = None
    raingage: Optional[str] = None
    width: Optional[float] = None
    slope: Optional[float] = None
    curb_len: Optional[float] = None
    snow_pack: Optional[str] = None
    n_imperv: Optional[float] = None
    n_perv: Optional[float] = None
    s_imperv: Optional[float] = None
    s_perv: Optional[float] = None
    pct_zero: Optional[float] = None
    subarea_route_to: Optional[str] = None
    pct_routed: Optional[float] = None
    infil_p1: Optional[float] = None
    infil_p2: Optional[float] = None
    infil_p3: Optional[float] = None
    infil_p4: Optional[float] = None
    infil_p5: Optional[float] = None


class NodeCreateRequest(BaseModel):
    id: Optional[str] = None
    node_kind: Literal["junction", "outfall", "storage"] = "junction"
    x: float
    y: float
    elevation: float = 0.0
    max_depth: float = 0.0


class LinkCreateRequest(BaseModel):
    id: Optional[str] = None
    link_kind: Literal["conduit", "pump", "orifice", "weir", "outlet"] = "conduit"
    from_node: str
    to_node: str
    length: Optional[float] = None
    roughness: float = 0.01
    diameter: Optional[float] = None


class SubcatchmentCreateRequest(BaseModel):
    id: Optional[str] = None
    outlet: str
    raingage: str = "RG1"
    area: Optional[float] = None
    pct_imperv: float = 50.0
    width: Optional[float] = None
    slope: float = 0.5
    polygon: list[list[float]] = Field(..., min_length=3)


class DeleteObjectResponse(BaseModel):
    deleted: bool
    object_type: Literal["node", "link", "subcatchment"]
    id: str
    cascaded_link_ids: list[str] = Field(default_factory=list)


class OutPeriodsResponse(BaseModel):
    period_count: int
    report_step_sec: float
    times: list[str]
    peak_depth_period: Optional[int] = None
    peak_depth_max: Optional[float] = None
    peak_time: Optional[str] = None
    # Simulation-wide scalar maxima (for static legend / color scales)
    peak_flow_max: Optional[float] = None
    peak_runoff_max: Optional[float] = None


class OutSnapshotResponse(BaseModel):
    period: int
    time: Optional[str] = None
    node_ids: list[str]
    link_ids: list[str]
    subcatchment_ids: list[str] = Field(default_factory=list)
    node_depths: list[float]
    link_flows: list[float]
    subcatchment_runoffs: list[float] = Field(default_factory=list)
    node_depth_min: float
    node_depth_max: float
    link_flow_min: float
    link_flow_max: float
    subcatchment_runoff_min: float = 0.0
    subcatchment_runoff_max: float = 0.0


class OutEnvelopeResponse(BaseModel):
    """Per-element max-over-time (same array layout as OutSnapshotResponse)."""

    period: int = -1
    time: Optional[str] = "max envelope"
    node_ids: list[str]
    link_ids: list[str]
    subcatchment_ids: list[str] = Field(default_factory=list)
    node_depths: list[float]
    link_flows: list[float]
    subcatchment_runoffs: list[float] = Field(default_factory=list)
    node_depth_min: float
    node_depth_max: float
    link_flow_min: float
    link_flow_max: float
    subcatchment_runoff_min: float = 0.0
    subcatchment_runoff_max: float = 0.0


class WriteProjectFileRequest(BaseModel):
    filename: str = Field(..., description="Basename only, e.g. design_storm.dat")
    content: str


class ProjectFileContent(BaseModel):
    filename: str
    content: str
    truncated: bool = False
    size_bytes: int = 0
    exists: bool = True


class ProjectDatFileInfo(BaseModel):
    filename: str
    size_bytes: int


class FileRaingageRequest(BaseModel):
    name: str = Field(default="RG1", description="Raingage ID")
    filename: str = Field(..., description="Rain FILE basename in the project folder")
    format: Literal["INTENSITY", "VOLUME"] = "VOLUME"
    interval: str = Field(default="0:05", description="SWMM time interval, e.g. 0:05")
    scf: float = Field(default=1.0)
    units: Literal["IN", "MM"] = "IN"


class FileRaingageResponse(BaseModel):
    name: str
    filename: str
    line: str


class SaveRaingageRequest(BaseModel):
    new_name: Optional[str] = None
    format: Literal["INTENSITY", "VOLUME", "CUMULATIVE"] = "INTENSITY"
    interval: str = "0:05"
    scf: float = 1.0
    source: Literal["TIMESERIES", "FILE"] = "TIMESERIES"
    timeseries: Optional[str] = None
    filename: Optional[str] = None
    station: Optional[str] = None
    units: Optional[Literal["IN", "MM"]] = None


class RaingageInfo(BaseModel):
    name: str
    format: str
    interval: str
    scf: float = 1.0
    source: str
    filename: Optional[str] = None
    station: Optional[str] = None
    units: Optional[str] = None
    timeseries: Optional[str] = None
    subcatchments: int = 0
    subcatchments_total: int = 0


class ApplyRaingageRequest(BaseModel):
    name: str = Field(..., description="Raingage ID to assign to all subcatchments")


class ApplyRaingageResponse(BaseModel):
    raingage: str
    updated: int


class SnapRaingageToMeshRequest(BaseModel):
    name: str = Field(default="RG1", description="Raingage ID to place on the 2D mesh")


class SnapRaingageToMeshResponse(BaseModel):
    raingage: str
    x: float
    y: float
    removed_orphan_symbols: list[str] = Field(default_factory=list)
    has_mesh: bool = True
    rain_fix: Optional[dict[str, Any]] = None


class ClimateTemperatureRequest(BaseModel):
    filename: str = Field(default="climate.dat", description="Climate FILE basename")
    dry_only: bool = Field(
        default=True,
        description="EVAPORATION DRY_ONLY YES when true (recommended for continuous)",
    )
    latitude: Optional[float] = Field(
        default=None,
        description="Site latitude for Hargreaves evaporation (the SNOWMELT line's latitude)",
    )


class ClimateTemperatureResponse(BaseModel):
    filename: str
    dry_only: bool
    temperature: str
    evaporation: str


class SimulationWindow(BaseModel):
    start: Optional[str] = None
    end: Optional[str] = None
    report_start: Optional[str] = None
    start_date: Optional[str] = None
    start_time: Optional[str] = None
    end_date: Optional[str] = None
    end_time: Optional[str] = None
    threads: int = Field(
        default=1,
        description="OpenSWMM THREADS option: 0=all cores, 1=serial, N=use N threads",
    )
    cpu_count: int = Field(
        default=1,
        description="Logical CPU count on this machine (for UI limits)",
    )
    report_step: Optional[str] = Field(
        default=None, description="OPTIONS REPORT_STEP, e.g. 00:05:00"
    )
    routing_step: Optional[str] = Field(
        default=None, description="OPTIONS ROUTING_STEP, e.g. 0:00:30"
    )
    flow_routing: Optional[str] = Field(
        default=None, description="OPTIONS FLOW_ROUTING (DYNWAVE, KINWAVE, STEADY)"
    )


class SimulationWindowUpdate(BaseModel):
    start_date: str = Field(..., description="MM/DD/YYYY")
    start_time: str = Field(default="00:00:00", description="HH:MM:SS")
    end_date: str = Field(..., description="MM/DD/YYYY")
    end_time: str = Field(default="00:00:00", description="HH:MM:SS")
    sync_report_start: bool = True
    threads: Optional[int] = Field(
        default=None,
        description="If set, write OPTIONS THREADS (0=all, 1=serial, N=N threads)",
    )
    report_step: Optional[str] = Field(default=None, description="e.g. 00:05:00")
    routing_step: Optional[str] = Field(default=None, description="e.g. 0:00:30")
    flow_routing: Optional[str] = Field(
        default=None, description="DYNWAVE | KINWAVE | STEADY"
    )


class TwoDOptionsSettings(BaseModel):
    report_2d: bool = True
    output_file: Optional[str] = None
    dry_depth: Optional[float] = 0.001
    max_timestep: Optional[float] = 10.0
    min_timestep: Optional[float] = 0.001
    rel_tolerance: Optional[float] = 5.0e-3
    abs_tolerance: Optional[float] = 1.0e-4
    has_mesh: bool = False
    length_unit: str = Field(default="m", description="m or ft from FLOW_UNITS / CRS")
    flow_units: Optional[str] = None
    defaults: Optional[dict[str, Any]] = Field(
        default=None,
        description="Recommended fast defaults for the detected length unit",
    )


class TwoDOptionsUpdate(BaseModel):
    report_2d: Optional[bool] = None
    dry_depth: Optional[float] = None
    max_timestep: Optional[float] = None
    min_timestep: Optional[float] = None
    rel_tolerance: Optional[float] = None
    abs_tolerance: Optional[float] = None


class RainFileSpan(BaseModel):
    filename: str
    start_date: Optional[str] = None
    start_time: Optional[str] = None
    end_date: Optional[str] = None
    end_time: Optional[str] = None
    start: Optional[str] = None
    end: Optional[str] = None
    records: int = 0


class ProfileNode(BaseModel):
    id: str
    distance: float
    elevation: float
    max_depth: Optional[float] = None
    ground: Optional[float] = None
    water_surface: Optional[float] = None
    hgl: Optional[float] = None
    x: Optional[float] = None
    y: Optional[float] = None
    node_kind: Optional[str] = None
    max_hgl: Optional[float] = None
    flooding: Optional[float] = None


class ProfileLink(BaseModel):
    id: str
    from_node: str
    to_node: str
    length: float
    start_distance: float
    end_distance: float
    invert_us: float
    invert_ds: float
    diameter: Optional[float] = None
    crown_us: Optional[float] = None
    crown_ds: Optional[float] = None
    link_kind: Optional[str] = None
    shape: Optional[str] = None
    flow: Optional[float] = None
    max_flow: Optional[float] = None
    velocity: Optional[float] = None
    capacity: Optional[float] = None
    max_capacity: Optional[float] = None
    reversed: bool = False


class ProfileResponse(BaseModel):
    start: str
    end: str
    via: list[str] = []
    length_unit: str = "m"
    flow_unit: str = "CMS"
    total_length: float
    nodes: list[ProfileNode]
    links: list[ProfileLink]
    path_node_ids: list[str]
    path_link_ids: list[str]


class GisBounds(BaseModel):
    """WGS84 southwest / northeast corners for MapLibre image sources."""

    west: float
    south: float
    east: float
    north: float


class FlowAccumInfo(BaseModel):
    """DEM-only flow accumulation / HAND floodplain overlay status."""

    available: bool = False
    bounds: Optional[GisBounds] = None
    png_url: Optional[str] = None
    geojson_url: Optional[str] = None
    width: Optional[int] = None
    height: Optional[int] = None
    cell_area_m2: Optional[float] = None
    max_area_m2: Optional[float] = None
    hand_max: Optional[float] = None
    polygon_count: Optional[int] = None


class GisLayerStyle(BaseModel):
    """How a vector layer is drawn. Colours are #rrggbb."""

    color: Optional[str] = None
    line_width: Optional[float] = None
    fill_opacity: Optional[float] = None
    point_radius: Optional[float] = None
    label_field: Optional[str] = None
    # Colour by a numeric field: {attr, palette, reverse, mode, classes, method,
    # scale: {mode, edges, colors}}. An empty dict (or no attr) turns it off.
    graduated: Optional[dict[str, Any]] = None


class GisWebSource(BaseModel):
    """A layer drawn from a web service rather than a file."""

    kind: Literal["xyz", "wms", "arcgis"]
    url: str
    wms_layers: Optional[str] = None
    attribution: Optional[str] = None


class GisLayer(BaseModel):
    id: str
    name: str
    type: Literal["dem", "vector", "tiles"]
    crs: str
    source_crs: Optional[str] = None
    visible: bool = True
    opacity: float = 0.7
    z_order: int = 0
    bounds: Optional[GisBounds] = None
    feature_count: Optional[int] = None
    geometry_types: list[str] = Field(default_factory=list)
    cell_size: Optional[float] = None
    warning: Optional[str] = None
    preview_url: Optional[str] = None
    style: Optional[GisLayerStyle] = None
    web: Optional[GisWebSource] = None
    fields: list[str] = Field(default_factory=list)


class GisLayerList(BaseModel):
    layers: list[GisLayer]
    project_crs: str = "EPSG:25832"


class GisIngestRequest(BaseModel):
    source_path: str = Field(..., description="Absolute path to DEM or shapefile zip")
    name: Optional[str] = None
    source_crs: Optional[str] = Field(
        default=None,
        description="EPSG code when source has no CRS (e.g. EPSG:25832)",
    )
    copy_to_project: bool = Field(
        default=True,
        description=(
            "If true (default), copy/reproject DEM into project gis/source. "
            "If false, reference the absolute path without duplicating (same CRS required)."
        ),
    )


class GisLayerPatch(BaseModel):
    visible: Optional[bool] = None
    opacity: Optional[float] = None
    z_order: Optional[int] = None
    name: Optional[str] = None
    style: Optional[GisLayerStyle] = None


class GisWebLayerRequest(BaseModel):
    name: str
    web: GisWebSource


class GisGeoJsonLayerRequest(BaseModel):
    """GeoJSON in WGS84 (e.g. features fetched from an ArcGIS feature service)."""

    name: str
    geojson: dict[str, Any]
    source: Optional[str] = None


class GisLayerInfo(BaseModel):
    id: str
    name: str
    type: Literal["dem", "vector", "tiles"]
    crs: str
    source_crs: Optional[str] = None
    bounds: Optional[GisBounds] = None
    feature_count: Optional[int] = None
    geometry_types: list[str] = Field(default_factory=list)
    cell_size: Optional[float] = None
    source_path: Optional[str] = None
    warning: Optional[str] = None


class TwoDInfo(BaseModel):
    has_mesh: bool = False
    vertex_count: int = 0
    triangle_count: int = 0
    #: River channel cells ([2D_QUADS]), numbered after the triangles.
    quad_count: int = 0
    output_file: Optional[str] = None
    report_2d: bool = True
    dry_depth: Optional[float] = None
    twod_path: Optional[str] = None
    has_results: bool = False
    mesh_file: Optional[str] = None
    boundary_edge_count: int = 0
    legacy_edge_numbering: bool = False


class TwoDBoundaryFeatureProps(BaseModel):
    object_type: Literal["2d_boundary"] = "2d_boundary"
    id: str
    triangle_index: int
    edge: int
    bc_type: str
    param1: Optional[float] = None
    param2: Optional[str] = None
    group: Optional[str] = None
    is_default: bool = False


class TwoDBoundaryItem(BaseModel):
    triangle_index: int
    edge: int = Field(..., ge=0, le=3)
    bc_type: str = "WALL"
    param1: Optional[float] = None
    param2: Optional[str] = None
    group: Optional[str] = None


class TwoDBoundariesResponse(BaseModel):
    crs: str = "EPSG:25832"
    geojson: dict[str, Any]
    count: int = 0
    bc_types: list[str] = Field(default_factory=list)


class TwoDBoundariesRenumberResponse(BaseModel):
    files: list[dict[str, Any]] = Field(default_factory=list)
    rows: int = 0


class TwoDBoundariesWriteRequest(BaseModel):
    """Replace [2D_BOUNDARY_CONDITIONS]. Omit defaults (WALL) to keep the section small."""

    items: list[TwoDBoundaryItem] = Field(default_factory=list)
    write_defaults: bool = False


class TwoDMeshResponse(BaseModel):
    crs: str = "EPSG:25832"
    bounds: Optional[MapBounds] = None
    geojson: dict[str, Any]
    counts: dict[str, int]
    options: dict[str, Any] = Field(default_factory=dict)
    vertices: Optional[list[list[float]]] = None
    triangles: Optional[list[list[int]]] = None
    #: Cell of each drawn triangle when quads are drawn as two triangles (else None).
    cell_of: Optional[list[int]] = None
    mesh_file: Optional[str] = None


class TwoDMetadata(BaseModel):
    path: str
    period_count: int
    triangle_count: int = 0
    variables: list[OutVariableInfo] = Field(default_factory=list)
    report_step_sec: Optional[float] = None
    out_period_count: Optional[int] = None
    periods_match_out: Optional[bool] = None


class SpillTraceRequest(BaseModel):
    """Release particles on the 2D mesh and follow them through the saved run."""

    # Release points in the model's coordinates (project CRS units).
    points: list[tuple[float, float]] = Field(default_factory=list, max_length=50)
    # Or release into this node (manhole, inlet) and follow the pipes.
    node: Optional[str] = None
    start_sec: float = 0.0  # seconds after the first saved 2D frame
    duration_sec: float = 0.0  # 0 = all at once
    particles: int = Field(default=1000, ge=1, le=5000)
    dispersion: str = "elder"  # none | elder
    seed: int = 1


class SpillTraceSummary(BaseModel):
    particle_count: int
    frame_count: int
    times_sec: list[float] = Field(default_factory=list)
    # Particles in each state at each frame: pending, active, stranded,
    # exited_edge, exited_pipes, unplaced.
    counts: dict[str, list[int]] = Field(default_factory=dict)
    first_exit_sec: Optional[float] = None
    median_exit_sec: Optional[float] = None
    dispersion: str = "elder"
    tracks_pipes: bool = False
    held_warnings: int = 0
    unplaced: int = 0
    elapsed_sec: float = 0.0
    triangle_count: int = 0
    # Pipe positions in the frames are model units relative to this point.
    pipe_origin: list[float] = Field(default_factory=lambda: [0.0, 0.0])
    # Why pipes aren't tracked (None when they are).
    pipes_note: Optional[str] = None
    # Outfalls particles left through, most first: {"id", "particles"}.
    outfalls: list[dict[str, Any]] = Field(default_factory=list)


class TwoDPeriodsResponse(BaseModel):
    period_count: int
    times: list[str] = Field(default_factory=list)
    times_sec: list[float] = Field(default_factory=list)
    peak_depth_max: Optional[float] = None
    # The report period with the largest flooded area (cells deeper than
    # FLOOD_PEAK_DEPTH_M), or the most water on the surface if nothing floods.
    peak_period: Optional[int] = None
    peak_time: Optional[str] = None
    peak_flooded_area: Optional[float] = None


class TwoDSnapshotResponse(BaseModel):
    period: int
    time: Optional[str] = None
    triangle_count: int
    values: list[float]
    value_min: float
    value_max: float
    variable: str
    unit: str = ""


class TwoDFaceInfo(BaseModel):
    """Static properties for one 2D mesh triangle (inspector)."""

    triangle_index: int
    #: The cell the drawn triangle belongs to (a quad is drawn as two triangles).
    cell_index: Optional[int] = None
    cell_kind: str = "triangle"
    mannings_n: float = 0.0
    z_min: float = 0.0
    z_max: float = 0.0
    z_mean: float = 0.0
    area: Optional[float] = None
    coupled_node: Optional[str] = None
    cd: Optional[float] = None
    coupling_area: Optional[float] = None
    vertices: list[list[float]] = Field(default_factory=list)


class MeshBBox(BaseModel):
    minx: float
    miny: float
    maxx: float
    maxy: float


class ChannelMouth(BaseModel):
    """Where a channel's quads turn to end on another channel's bank."""

    row: list[list[float]] = Field(..., min_length=2, description="Its last row of points of its own, bank to bank")
    ring: list[list[float]] = Field(..., min_length=3, description="Outline of its cells from there to the other channel")


class RiverChannel(BaseModel):
    """A river channel meshed with bank-following quads. Give both banks, or a centerline and
    a width. XY in the project CRS, drawn upstream to downstream."""

    name: str = ""
    left: list[list[float]] = Field(default_factory=list, description="Left bank looking downstream")
    right: list[list[float]] = Field(default_factory=list, description="Right bank looking downstream")
    centerline: list[list[float]] = Field(default_factory=list)
    width: Optional[float] = Field(default=None, gt=0, description="With a centerline: bank to bank, model length units")
    mannings_n: float = Field(0.035, ge=0.001, le=1.0)
    depth: float = Field(0.0, ge=0, description="Bed cut below the DEM at the deepest point, model length units")
    shape: str = Field("parabolic", description="parabolic, trapezoid or flat")
    across: int = Field(0, ge=0, le=50, description="Cells across the channel; 0 picks from the smallest cell")
    start_full: bool = Field(True, description="Start the channel full to the DEM's water surface")
    join_start: bool = Field(
        True, description="Where the first point ends in or near another channel, run the quads into its quads; false keeps them apart (a levee, a gate)"
    )
    join_end: bool = Field(True, description="As join_start, for the last point")
    mouths: list[ChannelMouth] = Field(default_factory=list, description="Set by the mesher where the channel joins another")

    @field_validator("left", "right", "centerline", mode="before")
    @classmethod
    def _no_line_is_empty(cls, v):
        return [] if v is None else v


class MeshRoad(BaseModel):
    """A road meshed with rows of quads along it, with a crown and curbs. Give both pavement
    edges (curb lines), or a centerline and a width. XY in the project CRS."""

    name: str = ""
    left: list[list[float]] = Field(default_factory=list, description="One pavement edge")
    right: list[list[float]] = Field(default_factory=list, description="The other pavement edge")
    centerline: list[list[float]] = Field(default_factory=list)
    width: Optional[float] = Field(default=None, gt=0, description="With a centerline: curb to curb, project CRS units")
    mannings_n: float = Field(0.016, ge=0.001, le=1.0)
    across: int = Field(2, ge=1, le=20, description="Cells across the pavement; an even number splits at the crown")
    curb_height: Optional[float] = Field(
        default=None, ge=0, description="Curb above the gutter, model length units (default 0.5 ft); 0 = no curbs"
    )
    cross_slope: float = Field(0.02, ge=0, le=0.2, description="Fall from crown to gutter; 0 keeps the DEM's cross-section")
    grade: float = Field(0.0, ge=0, description="Typical slope along the road, for the cells' length (the desktop reads it off the DEM)")

    @field_validator("left", "right", "centerline", mode="before")
    @classmethod
    def _no_line_is_empty(cls, v):
        return [] if v is None else v


class MeshRoadStrip(BaseModel):
    """A stretch of road as it was meshed: rows of points across it (services/roads.py)."""

    name: str = ""
    rows: list[list[list[float]]]
    mannings_n: float = 0.016
    curb: float = Field(0.0, ge=0)
    cross_slope: float = Field(0.0, ge=0)
    mouths: list[list[int]] = Field(default_factory=list, description="Where the curb opens: [side, first row, last row]")
    joins: bool = Field(False, description="A side street's end, from the through street's gutter to its own strip")


class MeshRoadCorner(BaseModel):
    """An intersection as it was meshed: its pavement and the curbs round it (services/roads.py)."""

    name: str = ""
    ring: list[list[float]]
    curbs: list[list[list[list[float]]]] = Field(default_factory=list, description="Rows of [gutter, behind the curb]")
    rises: list[float] = Field(default_factory=list, description="Curb rise above the gutter, for each of curbs")
    mannings_n: float = 0.016


class RoadStripsRequest(BaseModel):
    """Lay roads out as strips of quads (Saturday-SWMM Online, before it meshes in the page)."""

    roads: list[MeshRoad]
    area: list[list[float]] = Field(..., min_length=3)
    avoid: list[list[list[float]]] = Field(default_factory=list, description="Rings to keep clear of (river channels)")
    gap: float = Field(..., gt=0)
    max_size: float = Field(..., gt=0)
    unit_ft: float = Field(1.0, gt=0, description="Project CRS units per foot")
    z_unit_ft: float = Field(1.0, gt=0, description="Model length units per foot")


class ChannelReach(RiverChannel):
    """A channel fitted into the 2D area: both banks as the same number of stations."""

    left: list[list[float]] = Field(..., min_length=2)
    right: list[list[float]] = Field(..., min_length=2)
    across: int = Field(..., ge=1, le=50)
    h_along: float = Field(..., gt=0)


class ChannelJoinsRequest(BaseModel):
    """Join river channels where they meet (Saturday-SWMM Online, before it meshes in the page)."""

    channels: list[ChannelReach]
    min_size: float = Field(..., gt=0)
    max_size: float = Field(..., gt=0)
    gap: float = Field(..., gt=0)


class MeshGenerateRequest(BaseModel):
    """A 2D mesh made by HydroCouple MeshKit. Provide `polygon` (preferred) or `bbox`.

    Sizes are nominal cell edge lengths in project CRS units.
    """

    bbox: Optional[MeshBBox] = None
    polygon: Optional[list[list[float]]] = Field(
        default=None,
        description="AOI ring in project CRS [[x,y], ...] (open or closed, ≥3 verts)",
    )
    cell_size: float = Field(..., gt=0, description="Largest cell size, in project CRS units")
    min_cell_size: Optional[float] = Field(
        default=None,
        gt=0,
        description="Smallest cell size, used along break lines; default half the largest",
    )
    terrain_tolerance: Optional[float] = Field(
        default=None,
        ge=0,
        description="Largest gap allowed between the mesh surface and the DEM, in model length units "
        "(default 0.1 m / 0.33 ft); 0 sizes cells without looking at the terrain",
    )
    follow_channels: bool = Field(
        default=True, description="Keep cell edges along open-channel links (creeks, ditches, swales)"
    )
    pin_nodes: bool = Field(
        default=True,
        description="Put a vertex on each junction inside the area and couple it to the surface",
    )
    breakline_layer_ids: list[str] = Field(
        default_factory=list,
        description="GIS vector layers whose lines the mesh follows (streets, curbs, walls)",
    )
    dem_layer_id: Optional[str] = None
    mannings_n: float = Field(0.03, gt=0)
    constant_z: Optional[float] = Field(
        default=None,
        description="If set, skip DEM and use this elevation for all vertices",
    )
    replace: bool = True
    channels: list[RiverChannel] = Field(
        default_factory=list, description="River channels: bank-following quads, their own n and a cut-in bed"
    )
    roads: list[MeshRoad] = Field(
        default_factory=list, description="Roads: rows of quads along the pavement, with a crown and curbs"
    )


class MeshWriteRequest(BaseModel):
    """A mesh made elsewhere (Saturday-SWMM Online meshes in the browser), to write into the model.

    Cells are zero-based vertex indices. The channels get their n, cut-in bed and starting
    water here, as on the desktop."""

    vertices: list[list[float]] = Field(..., description="[x, y, z] in the project CRS and model length units")
    triangles: list[list[int]] = Field(default_factory=list)
    quads: list[list[int]] = Field(default_factory=list)
    mannings_n: float = Field(0.03, gt=0)
    channels: list[RiverChannel] = Field(default_factory=list)
    road_strips: list[MeshRoadStrip] = Field(default_factory=list)
    road_corners: list[MeshRoadCorner] = Field(default_factory=list)
    #: Junctions inside a road, coupled to the gutter vertex nearest each: name -> [x, y].
    road_nodes: dict[str, list[float]] = Field(default_factory=dict)
    #: [vertex, node] pairs: junctions placed on the mesh.
    node_vertices: list[tuple[int, str]] = Field(default_factory=list)


class MeshPreviewResponse(BaseModel):
    crs: str = "EPSG:25832"
    bounds: Optional[MapBounds] = None
    geojson: dict[str, Any]
    counts: dict[str, int]
    sizes: dict[str, float] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    cell_size: float
    min_cell_size: Optional[float] = None
    terrain_tolerance: Optional[float] = None
    mannings_n: float
    dem_layer_id: Optional[str] = None
    mesher: str = ""


class MeshGenerateResponse(BaseModel):
    info: TwoDInfo
    mesh: TwoDMeshResponse
    warnings: list[str] = Field(default_factory=list)
    written: dict[str, Any] = Field(default_factory=dict)
