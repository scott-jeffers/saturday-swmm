"""Network editing tools (services/network_tools_service.py)."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from app.services.network_tools_service import network_tools_service

router = APIRouter(prefix="/api/model/tools", tags=["network tools"])


class Links(BaseModel):
    links: list[str] = []


class Interpolate(BaseModel):
    nodes: list[str]
    links: list[str]
    keep_rims: bool = True


class Split(BaseModel):
    link: str
    fraction: float = 0.5
    node_id: Optional[str] = None


class Rims(BaseModel):
    nodes: list[str] = []
    dem_unit: Optional[str] = None
    layer_id: Optional[str] = None


class SampleDem(BaseModel):
    points: list[list[float]]
    dem_unit: Optional[str] = None
    layer_id: Optional[str] = None


class Merge(BaseModel):
    keep: str
    remove: str


class Geometry(BaseModel):
    nodes: dict[str, list[float]] = {}
    vertices: dict[str, list[list[float]]] = {}
    polygons: dict[str, list[list[float]]] = {}
    label: Optional[str] = None


class Reconnect(BaseModel):
    link: str
    end: str
    node: str


@router.post("/geometry")
def geometry(body: Geometry) -> dict[str, Any]:
    return network_tools_service.set_geometry(body.nodes, body.vertices, body.polygons, body.label)


@router.post("/reconnect")
def reconnect(body: Reconnect) -> dict[str, Any]:
    return network_tools_service.reconnect(body.link, body.end, body.node)


@router.post("/reverse")
def reverse(body: Links) -> dict[str, Any]:
    return network_tools_service.reverse(body.links)


@router.post("/lengths")
def lengths(body: Links) -> dict[str, Any]:
    return network_tools_service.set_lengths(body.links or None)


@router.post("/rims-from-dem")
def rims_from_dem(body: Rims) -> dict[str, Any]:
    return network_tools_service.rims_from_dem(body.nodes or None, body.dem_unit, body.layer_id)


@router.post("/sample-dem")
def sample_dem(body: SampleDem) -> dict[str, Any]:
    return network_tools_service.sample_dem(body.points, body.dem_unit, body.layer_id)


@router.post("/interpolate")
def interpolate(body: Interpolate) -> dict[str, Any]:
    return network_tools_service.interpolate(body.nodes, body.links, body.keep_rims)


@router.post("/split")
def split(body: Split) -> dict[str, Any]:
    return network_tools_service.split(body.link, body.fraction, body.node_id)


@router.post("/merge")
def merge(body: Merge) -> dict[str, Any]:
    return network_tools_service.merge(body.keep, body.remove)
