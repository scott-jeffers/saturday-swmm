"""Ground heights of each 2D example's mesh, for Saturday-SWMM Online.

    python scripts/build_viewer_mesh_z.py

The .ss2d packages hold the mesh's plan position only. The cross-section tool
needs the ground the mesh holds too, so this writes one small file per mesh:

    frontend/public/examples/meshz/<mesh file stem>.z.gz

    b"SSZ1", uint32 vertex count, float64 x and y of the first vertex,
    then float32 z per vertex (model length unit), little-endian.

The viewer fetches it by the package's ``source`` (the .2dm name) and checks the
count and the first vertex before using it. Every package whose source matches
is checked against the mesh here, vertex by vertex.
"""

from __future__ import annotations

import gzip
import json
import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
PUBLIC = ROOT / "frontend" / "public" / "examples"


def mesh_z_bytes(verts: np.ndarray) -> bytes:
    """verts: (n, 3) x, y, z."""
    head = b"SSZ1" + struct.pack("<I", len(verts)) + struct.pack("<dd", float(verts[0, 0]), float(verts[0, 1]))
    return head + verts[:, 2].astype("<f4").tobytes()


def write_mesh_z(verts: np.ndarray, source: str, out_root: Path = PUBLIC) -> Path:
    out = out_root / "meshz" / f"{Path(source).stem}.z.gz"
    out.parent.mkdir(parents=True, exist_ok=True)
    with gzip.GzipFile(out, "wb", compresslevel=9, mtime=0) as f:
        f.write(mesh_z_bytes(verts))
    return out


def package_vertices(pkg: Path) -> tuple[dict, np.ndarray]:
    b = gzip.open(pkg).read()
    hlen = struct.unpack("<I", b[8:12])[0]
    header = json.loads(b[12:12 + hlen])
    off = -(-(12 + hlen) // 8) * 8
    xy = np.frombuffer(b, dtype="<f8", count=header["vertex_count"] * 2, offset=off).reshape(-1, 2)
    return header, xy


def main() -> int:
    from app.services.twod_mesh_service import twod_mesh_service

    packages = [(p, *package_vertices(p)) for p in sorted(PUBLIC.glob("*/*.ss2d.gz"))]
    for mesh_file in sorted((ROOT / "examples").glob("*/*.2dm")):
        inps = [p for p in mesh_file.parent.glob("*.inp") if mesh_file.name in p.read_text(errors="ignore")]
        if not inps:
            print(f"{mesh_file.name}: no .inp uses it, skipped")
            continue
        mesh = twod_mesh_service.load(inps[0])
        verts = np.asarray(mesh.vertices, dtype=np.float64)[:, :3]
        users = [(p, xy) for p, h, xy in packages if Path(str(h.get("source") or "")).name == mesh_file.name]
        for p, xy in users:
            if xy.shape[0] != len(verts) or not np.allclose(xy, verts[:, :2], atol=1e-6):
                raise SystemExit(f"{p.name} is not on {mesh_file.name}'s vertices")
        if not users:
            print(f"{mesh_file.name}: no online package uses it, skipped")
            continue
        out = write_mesh_z(verts, mesh_file.name)
        print(f"{out.relative_to(ROOT)}: {len(verts):,} vertices, {out.stat().st_size / 1e3:.0f} kB, for {', '.join(p.name for p, _ in users)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
