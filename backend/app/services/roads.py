"""Roads on the 2D mesh: strips of quadrilaterals that follow the pavement, with a crown and curbs.

A road is two pavement edges (the curb lines) or a centerline and a width. Triangles sized for
the ground around a street (20 ft and up) can't hold its gutters: they average the crown, the
gutter and the lawn behind the curb. :func:`strips` lays rows of quads along the road instead,
split at the crown, with a narrow strip behind each curb; MeshKit takes them as fixed patches
and fills around them with triangles. :func:`apply` then sets the heights the DEM can't show
(the crown and the 6 inch curb step) and the pavement's Manning's n.

The layout comes from straight-street tests in the engine: two cells across, split at the
crown, is the coarsest that keeps the gutter's depth; four is closer, and what wide arterials
need. Along the road a cell can be 40 ft long, less on a grade (about 0.4 ft of fall per cell).

Intersections, cul-de-sac bulbs and bends too tight for a row of quads are left to triangles,
on the DEM: no curb crosses the mouth of a side street.

Pure Python, no NumPy or Shapely: Saturday-SWMM Online runs the same code in the page
(Pyodide) and hands the strips to MeshKit's WebAssembly build.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Optional, Sequence

from app.services import river_channels as rc

XY = tuple[float, float]

#: Manning's n for asphalt and concrete pavement (HEC-22, Table 4-3: 0.013 to 0.016).
DEFAULT_ROAD_N = 0.016
DEFAULT_ACROSS = 4
DEFAULT_CROSS_SLOPE = 0.02
#: All in feet; the callers give the project's units per foot.
DEFAULT_CURB_FT = 0.5
CURB_STRIP_FT = 4.0  # the strip behind the curb that carries its rise
LONGEST_FT, SHORTEST_FT = 40.0, 12.0  # cells along the road
FALL_FT = 0.4  # most fall along one cell
STATION_FT = 10.0
SHORTEST_STRIP_FT = 40.0


@dataclass
class Road:
    """One road. Edges run the same way; XY in the mesh's units, heights in the model's."""

    left: list[XY]
    right: list[XY]
    name: str = ""
    mannings_n: float = DEFAULT_ROAD_N
    across: int = DEFAULT_ACROSS
    #: Curb rise above the gutter; 0 = no curb. None = 6 inches.
    curb: Optional[float] = None
    #: Fall from the crown to each gutter; 0 keeps the DEM's own cross-section.
    cross_slope: float = DEFAULT_CROSS_SLOPE
    #: Typical slope along the road (same length units up and along), for the cells' length.
    grade: float = 0.0


@dataclass
class Strip:
    """A run of road as rows of vertices across it: curb strip, pavement edge to edge, curb strip."""

    rows: list[list[XY]]
    name: str = ""
    mannings_n: float = DEFAULT_ROAD_N
    #: Curb rise in height units; 0 = no curb strips, the rows are pavement only.
    curb: float = 0.0
    #: Fall from crown to gutter, height units per XY unit.
    cross_slope: float = 0.0

    @property
    def pavement(self) -> range:
        """Columns on the pavement, gutter to gutter."""
        n = len(self.rows[0])
        return range(1, n - 1) if self.curb > 0 else range(n)

    @property
    def length(self) -> float:
        mid = [((r[0][0] + r[-1][0]) / 2, (r[0][1] + r[-1][1]) / 2) for r in self.rows]
        return rc.length(mid)

    def outline(self) -> list[XY]:
        """The strip's outline, counter-clockwise."""
        return _loop(self.rows)

    def patch(self) -> dict[str, Any]:
        """The strip as a MeshKit fixed patch: ``xy``, counter-clockwise ``quads``, ``boundary`` edges."""
        nr, nc = len(self.rows), len(self.rows[0])
        ids = [[i * nc + j for j in range(nc)] for i in range(nr)]
        # Rows run left to right looking along the road, so this winding is counter-clockwise.
        quads = [
            [ids[i][j], ids[i][j + 1], ids[i + 1][j + 1], ids[i + 1][j]] for i in range(nr - 1) for j in range(nc - 1)
        ]
        loop = _loop(ids)
        return {
            "xy": [p for row in self.rows for p in row],
            "quads": quads,
            "boundary": [[a, b] for a, b in zip(loop, loop[1:] + loop[:1])],
            "tag": self.name or "road",
        }

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "rows": [[list(p) for p in row] for row in self.rows],
            "mannings_n": self.mannings_n,
            "curb": self.curb,
            "cross_slope": self.cross_slope,
        }


def strip_from_dict(d: dict) -> Strip:
    rows = [[(float(p[0]), float(p[1])) for p in row] for row in d.get("rows") or []]
    curb = float(d.get("curb") or 0.0)
    if len(rows) < 2 or len({len(r) for r in rows}) != 1 or len(rows[0]) < (4 if curb > 0 else 2):
        raise ValueError("A road strip needs two or more rows with the same number of points.")
    return Strip(
        rows=rows,
        name=str(d.get("name") or ""),
        mannings_n=float(d.get("mannings_n") or DEFAULT_ROAD_N),
        curb=curb,
        cross_slope=float(d.get("cross_slope") or 0.0),
    )


def _loop(rows: list[list[Any]]) -> list[Any]:
    """The outside of a grid of points, counter-clockwise (rows left to right, going forward)."""
    return (
        list(rows[0])
        + [r[-1] for r in rows[1:]]
        + list(reversed(rows[-1][:-1]))
        + [r[0] for r in reversed(rows[1:-1])]
    )


# ---------------------------------------------------------------- reading a road
def _smoothed(line: Sequence[XY], half: int) -> list[XY]:
    """A moving average over ``half`` points each way, less near the ends (which stay put)."""
    out = []
    n = len(line)
    for i in range(n):
        h = min(half, i, n - 1 - i)
        w = line[i - h : i + h + 1]
        out.append((sum(p[0] for p in w) / len(w), sum(p[1] for p in w) / len(w)))
    return out


def from_dict(d: dict, *, unit_ft: float = 1.0) -> Road:
    """A :class:`Road` from the API's JSON: pavement edges, or a centerline and a width.

    ``unit_ft`` is project length units per foot (1 in feet, 0.3048 in metres).
    """
    left, right = rc._pts(d.get("left") or []), rc._pts(d.get("right") or [])
    if len(left) < 2 or len(right) < 2:
        center = rc._pts(d.get("centerline") or [])
        width = float(d.get("width") or 0)
        if len(center) < 2:
            raise ValueError("A road needs two pavement edges, or a centerline and a width.")
        if width <= 0:
            raise ValueError("A road needs a width.")
        # Round the corners of a hand-drawn line enough for its inside edge not to fold.
        step = STATION_FT * unit_ft / 2
        n = max(3, math.ceil(rc.length(center) / step) + 1)
        center = _smoothed(rc.resample(center, n), max(1, round(width / 2 / step)))
        left, right = rc.offset(center, width / 2), rc.offset(center, -width / 2)
    n_road = float(d.get("mannings_n") or DEFAULT_ROAD_N)
    if not (0.001 <= n_road <= 1.0):
        raise ValueError("A road's Manning's n must be between 0.001 and 1.")
    across = int(d.get("across") or DEFAULT_ACROSS)
    if not (1 <= across <= 20):
        raise ValueError("Cells across a road must be between 1 and 20.")
    curb = d.get("curb_height")
    slope = d.get("cross_slope")
    slope = DEFAULT_CROSS_SLOPE if slope is None else float(slope)
    if (curb is not None and float(curb) < 0) or slope < 0:
        raise ValueError("The curb height and cross slope can't be negative.")
    left, right = rc.oriented(left, right)
    # Left really is left, looking along the road (edges come in either order).
    r = rc.ring(left, right)
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1])) > 0:
        left, right = right, left
    return Road(
        left=left,
        right=right,
        name=str(d.get("name") or ""),
        mannings_n=n_road,
        across=across,
        curb=None if curb is None else float(curb),
        cross_slope=slope,
        grade=max(0.0, float(d.get("grade") or 0.0)),
    )


def sections_of(road: Road, step: float) -> tuple[list[XY], list[XY], list[XY]]:
    """(left edge, middle, right edge) at stations about ``step`` apart, square across the road.

    Points the same share of the way down each edge drift out of line on a winding road, so
    each station's edges are found straight across from the middle."""
    n = max(3, math.ceil(max(rc.length(road.left), rc.length(road.right)) / step) + 1)
    left, right = rc.resample(road.left, n), rc.resample(road.right, n)
    mid = rc.resample([((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(left, right)], n)
    reach = rc.mean_width(road.left, road.right)
    lo, ro = [], []
    for k, m in enumerate(mid):
        a, b = mid[max(k - 1, 0)], mid[min(k + 1, n - 1)]
        d = math.dist(a, b) or 1.0
        ux, uy = -(b[1] - a[1]) / d, (b[0] - a[0]) / d
        lo.append(_across(m, (ux, uy), road.left, reach) or left[k])
        ro.append(_across(m, (-ux, -uy), road.right, reach) or right[k])
    return lo, mid, ro


def _across(p: XY, u: XY, line: Sequence[XY], reach: float) -> Optional[XY]:
    """The first point of ``line`` straight out from ``p`` along ``u``, within ``reach``."""
    best = None
    for (ax, ay), (bx, by) in zip(line, line[1:]):
        # Signed distance of each end from the ray's line: a crossing changes sign.
        da = (ax - p[0]) * u[1] - (ay - p[1]) * u[0]
        db = (bx - p[0]) * u[1] - (by - p[1]) * u[0]
        if da == db or da * db > 0:
            continue
        f = da / (da - db)
        x, y = ax + f * (bx - ax), ay + f * (by - ay)
        t = (x - p[0]) * u[0] + (y - p[1]) * u[1]
        if 0 < t <= reach and (best is None or t < best[0]):
            best = (t, (x, y))
    return best[1] if best else None


# ---------------------------------------------------------------- laying the strips
class _Near:
    """Points on a grid, for "is anything within d of here"."""

    def __init__(self, d: float) -> None:
        self.d = d
        self.cells: dict[tuple[int, int], list[tuple[float, float, float]]] = defaultdict(list)

    def add(self, p: XY, s: float = 0.0) -> None:
        self.cells[math.floor(p[0] / self.d), math.floor(p[1] / self.d)].append((p[0], p[1], s))

    def hit(self, p: XY, s: float = 0.0, beyond: float = -1.0) -> bool:
        """Anything within ``d`` of ``p`` (whose station is further than ``beyond`` from ``s``)."""
        cx, cy = math.floor(p[0] / self.d), math.floor(p[1] / self.d)
        for i in (cx - 1, cx, cx + 1):
            for j in (cy - 1, cy, cy + 1):
                for x, y, t in self.cells.get((i, j), ()):
                    if (x - p[0]) ** 2 + (y - p[1]) ** 2 < self.d * self.d and abs(t - s) > beyond:
                        return True
        return False


def _bbox(line: Sequence[XY]) -> tuple[float, float, float, float]:
    return min(p[0] for p in line), min(p[1] for p in line), max(p[0] for p in line), max(p[1] for p in line)


def _crossings(a: Sequence[XY], b: Sequence[XY]) -> list[XY]:
    out = []
    for p, q in zip(a, a[1:]):
        for r, s in zip(b, b[1:]):
            if max(p[0], q[0]) < min(r[0], s[0]) or max(r[0], s[0]) < min(p[0], q[0]):
                continue
            if max(p[1], q[1]) < min(r[1], s[1]) or max(r[1], s[1]) < min(p[1], q[1]):
                continue
            dx, dy, ex, ey = q[0] - p[0], q[1] - p[1], s[0] - r[0], s[1] - r[1]
            den = dx * ey - dy * ex
            if abs(den) < 1e-12:
                continue
            t = ((r[0] - p[0]) * ey - (r[1] - p[1]) * ex) / den
            u = ((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / den
            if 0 <= t <= 1 and 0 <= u <= 1:
                out.append((p[0] + t * dx, p[1] + t * dy))
    return out


def _heading_out(line: Sequence[XY], end: int) -> XY:
    """Unit direction off the end of a line (end 0 or -1)."""
    a, b = (line[min(3, len(line) - 1)], line[0]) if end == 0 else (line[-min(4, len(line))], line[-1])
    d = math.dist(a, b) or 1.0
    return (b[0] - a[0]) / d, (b[1] - a[1]) / d


def _junctions(mids: list[list[XY]], half: list[float], reach: float) -> list[list[tuple[XY, float]]]:
    """Where each road meets another: (point, the other road's half width) rows per road.

    Roads meet where their middles cross or one ends on the other. Two roads that carry on
    from one another end to end (a street whose name or width changes) don't."""
    out: list[list[tuple[XY, float]]] = [[] for _ in mids]
    boxes = [_bbox(m) for m in mids]
    for i in range(len(mids)):
        for j in range(i + 1, len(mids)):
            pad = max(half[i], half[j]) + reach
            a, b = boxes[i], boxes[j]
            if a[0] - pad > b[2] or b[0] - pad > a[2] or a[1] - pad > b[3] or b[1] - pad > a[3]:
                continue
            found = _crossings(mids[i], mids[j])
            for k, m in ((i, j), (j, i)):
                for e in (0, -1):
                    p = mids[k][e]
                    if any(math.dist(p, q) < pad for q in found):
                        continue
                    if rc.dist_to_line(p[0], p[1], mids[m]) > half[m] + reach:
                        continue
                    f = next((f for f in (0, -1) if math.dist(p, mids[m][f]) <= half[m] + reach), None)
                    if f is not None:
                        u, v = _heading_out(mids[k], e), _heading_out(mids[m], f)
                        if u[0] * v[0] + u[1] * v[1] < -0.8:
                            continue
                    found.append(p)
            for p in found:
                out[i].append((p, half[j]))
                out[j].append((p, half[i]))
    return out


def strips(
    roads: Sequence[Road],
    outer: Sequence[XY],
    holes: Sequence[Sequence[XY]] = (),
    *,
    gap: float,
    max_size: float,
    unit_ft: float = 1.0,
    z_unit_ft: float = 1.0,
    avoid: Sequence[Sequence[XY]] = (),
) -> tuple[list[Strip], list[str]]:
    """The roads as strips of quads inside the area, and warnings.

    ``gap`` keeps strips apart from one another, from the area's edge and ``holes``, and from
    the ``avoid`` rings (river channels), so triangles fit between. ``max_size`` is the
    longest a cell may be. ``unit_ft`` / ``z_unit_ft`` are XY and height units per foot.
    """
    warnings: list[str] = []
    step = STATION_FT * unit_ft
    area = list(outer)
    out_of = [r for r in (*holes, *avoid) if len(r) >= 3]
    closed = [[*r, r[0]] for r in (area, *out_of)]

    def clear(p: XY) -> bool:
        return (
            rc.point_in_ring(p[0], p[1], area)
            and not any(rc.point_in_ring(p[0], p[1], r) for r in out_of)
            and all(rc.dist_to_line(p[0], p[1], r) >= gap for r in closed)
        )

    curbs = [(DEFAULT_CURB_FT * z_unit_ft if r.curb is None else r.curb) for r in roads]
    side = [CURB_STRIP_FT * unit_ft if c > 0 else 0.0 for c in curbs]
    widths = [rc.mean_width(r.left, r.right) for r in roads]
    stations = [sections_of(r, step) for r in roads]
    mids = [m for _, m, _ in stations]
    meets = _junctions(mids, [w / 2 + s for w, s in zip(widths, side)], gap)

    # Sections stand a station apart, so ask for half a station more to be sure of the gap.
    taken = _Near(gap + step / 2)
    out: list[Strip] = []
    empty: list[str] = []
    tight = 0
    order = sorted(range(len(roads)), key=lambda i: (-widths[i], -rc.length(mids[i])))
    for i in order:
        road, w, s = roads[i], widths[i], side[i]
        label = road.name or f"Road {i + 1}"
        if w <= 0:
            warnings.append(f"{label}'s edges are on top of each other; it was left out.")
            continue
        L, _, R = stations[i]
        n = len(L)
        sections: list[Optional[tuple[XY, XY, XY, XY]]] = []
        own = _Near(gap + step / 2)
        for k in range(n):
            l, r, m = L[k], R[k], mids[i][k]
            d = math.dist(l, r)
            if d <= 0.25 * w:
                sections.append(None)
                continue
            ux, uy = (l[0] - r[0]) / d, (l[1] - r[1]) / d
            lo, ro = (l[0] + ux * s, l[1] + uy * s), (r[0] - ux * s, r[1] - uy * s)
            at = k * step
            across = _spread(lo, ro, gap / 2)
            ok = (
                not any(math.dist(m, p) < h + gap for p, h in meets[i])
                and clear(lo)
                and clear(ro)
                and clear(m)
                and not any(taken.hit(p) for p in across)
                and not any(own.hit(p, at, 3 * (d + 2 * s) + 2 * gap) for p in across)
            )
            if ok:
                for p in across:
                    own.add(p, at)
            sections.append((lo, l, r, ro) if ok else None)
        # A bend too tight for a row of quads: its inside edge hardly moves, or runs back.
        for k in range(1, n):
            a, b = sections[k - 1], sections[k]
            if a and b:
                fx, fy = mids[i][k][0] - mids[i][k - 1][0], mids[i][k][1] - mids[i][k - 1][1]
                f2 = fx * fx + fy * fy
                if any((b[c][0] - a[c][0]) * fx + (b[c][1] - a[c][1]) * fy < 0.3 * f2 for c in (0, 3)):
                    sections[k] = None
        shortest = max(SHORTEST_STRIP_FT * unit_ft, w)
        # Cells short enough to follow the grade (the engine gives each one flat water).
        fall = FALL_FT * unit_ft / max(road.grade, 1e-6)
        along = min(max(min(fall, LONGEST_FT * unit_ft), SHORTEST_FT * unit_ft), max_size)
        made = 0
        k = 0
        while k < n:
            if sections[k] is None:
                k += 1
                continue
            e = k
            while e + 1 < n and sections[e + 1] is not None:
                e += 1
            run = sections[k : e + 1]
            k = e + 1
            if len(run) < 2:
                continue
            size = rc.length([((q[1][0] + q[2][0]) / 2, (q[1][1] + q[2][1]) / 2) for q in run])
            if size < shortest:
                continue
            strip = Strip(
                rows=_rows(run, max(2, math.ceil(size / along - 1e-6)), road.across, s > 0),
                name=label,
                mannings_n=road.mannings_n,
                curb=curbs[i],
                cross_slope=road.cross_slope * z_unit_ft / unit_ft,
            )
            if not _sound(strip):
                tight += 1
                continue
            made += 1
            out.append(strip)
            for sec in run:
                for p in _spread(sec[0], sec[3], gap / 2):
                    taken.add(p)
            # The next stretch of this road keeps its distance too.
            for q in range(k, n):
                sec = sections[q]
                if sec and any(taken.hit(p) for p in _spread(sec[0], sec[3], gap / 2)):
                    sections[q] = None
        if not made:
            empty.append(label)
    if empty:
        names = ", ".join(empty[:6]) + ("…" if len(empty) > 6 else "")
        warnings.append(
            f"{len(empty)} road{'s have' if len(empty) > 1 else ' has'} no stretch in the 2D area long enough for road cells "
            f"and {'stay' if len(empty) > 1 else 'stays'} ordinary mesh: {names}"
        )
    if tight:
        warnings.append(f"{tight} stretch{'es' if tight > 1 else ''} of road bend too tightly for road cells and stay ordinary mesh.")
    return out, warnings


def _spread(a: XY, b: XY, step: float) -> list[XY]:
    """Points from ``a`` to ``b``, at most ``step`` apart."""
    n = max(1, math.ceil(math.dist(a, b) / step))
    return [(a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n) for t in range(n + 1)]


def _rows(run: Sequence[tuple[XY, XY, XY, XY]], cells: int, across: int, curbed: bool) -> list[list[XY]]:
    """``cells`` + 1 evenly spaced rows of points over a run of sections."""
    rows = []
    for i in range(cells + 1):
        at = i * (len(run) - 1) / cells
        k = min(int(at), len(run) - 2)
        f = at - k
        lo, l, r, ro = ((p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])) for p, q in zip(run[k], run[k + 1]))
        row = [(l[0] + (r[0] - l[0]) * j / across, l[1] + (r[1] - l[1]) * j / across) for j in range(across + 1)]
        rows.append([lo, *row, ro] if curbed else row)
    return rows


def _sound(strip: Strip) -> bool:
    """Every cell convex, right way round and not needle-sharp."""
    p = strip.patch()
    xy = p["xy"]
    for q in p["quads"]:
        c = [xy[v] for v in q]
        for k in range(4):
            a, b, d = c[k - 1], c[k], c[(k + 1) % 4]
            ux, uy, vx, vy = b[0] - a[0], b[1] - a[1], d[0] - b[0], d[1] - b[1]
            if ux * vy - uy * vx <= 0.35 * math.hypot(ux, uy) * math.hypot(vx, vy):
                return False
    return True


# ---------------------------------------------------------------- after meshing
@dataclass
class Applied:
    vertices: list[tuple[float, float, float]]
    quads: list[tuple[int, int, int, int, float]]
    #: Pavement cells.
    road_cells: int = 0
    #: Mesh vertices along the gutters (the pavement's two edges), where inlets are.
    gutters: list[int] = field(default_factory=list)


def apply(
    vertices: Sequence[Sequence[float]],
    quads: Sequence[Sequence[float]],
    strips_: Sequence[Strip],
) -> Applied:
    """Shape the roads: crown, curbs and pavement n. Vertices come in at the DEM's heights.

    Each row keeps the DEM's mean height and side-to-side tilt (superelevation) over the
    pavement, and takes the road's cross slope as its crown. The outer side of each curb
    strip stands the curb's height above the gutter, or at the DEM where that's higher.
    """
    verts = [(float(v[0]), float(v[1]), float(v[2])) for v in vertices]
    qs = [(int(q[0]), int(q[1]), int(q[2]), int(q[3]), float(q[4])) for q in quads]
    if not strips_:
        return Applied(verts, qs)
    # MeshKit keeps a patch's points where they are; find them again by place.
    cell = min(math.dist(r[0], r[1]) for s in strips_ for r in s.rows) / 4
    where: dict[tuple[int, int], list[int]] = defaultdict(list)
    for v in {v for q in qs for v in q[:4]}:
        where[math.floor(verts[v][0] / cell), math.floor(verts[v][1] / cell)].append(v)

    def find(p: XY) -> Optional[int]:
        cx, cy = math.floor(p[0] / cell), math.floor(p[1] / cell)
        near = [v for i in (-1, 0, 1) for j in (-1, 0, 1) for v in where.get((cx + i, cy + j), ())]
        best = min(near, key=lambda v: math.dist(verts[v][:2], p), default=None)
        return best if best is not None and math.dist(verts[best][:2], p) < 0.1 * cell else None

    paved: dict[int, int] = {}
    gutters: list[int] = []
    for k, s in enumerate(strips_):
        cols = s.pavement
        for row in s.rows:
            ids = [find(p) for p in row]
            if any(v is None for v in ids):
                continue
            on = [ids[c] for c in cols]
            w = math.dist(row[cols[0]], row[cols[-1]])
            m = len(on) - 1
            z = [verts[v][2] for v in on]
            if s.cross_slope > 0 and m >= 2:
                tilt = z[-1] - z[0]
                t = [j / m for j in range(m + 1)]
                shape = [tilt * (q - 0.5) + s.cross_slope * w * min(q, 1 - q) for q in t]
                # Same mean height as the DEM, by area: the end points count half.
                wt = [0.5 if j in (0, m) else 1.0 for j in range(m + 1)]
                shift = sum(a * (b - c) for a, b, c in zip(wt, z, shape)) / sum(wt)
                z = [q + shift for q in shape]
            for v, q in zip(on, z):
                verts[v] = (verts[v][0], verts[v][1], q)
                paved[v] = k
            gutters += [on[0], on[-1]]
            if s.curb > 0:
                for v, gutter in ((ids[0], z[0]), (ids[-1], z[-1])):
                    verts[v] = (verts[v][0], verts[v][1], max(verts[v][2], gutter + s.curb))
    cells = 0
    for i, (a, b, c, d, _) in enumerate(qs):
        k = paved.get(a)
        if k is not None and paved.get(b) == k and paved.get(c) == k and paved.get(d) == k:
            qs[i] = (a, b, c, d, strips_[k].mannings_n)
            cells += 1
    return Applied(verts, qs, cells, gutters)


def couple(points: dict[str, XY], vertices: Sequence[Sequence[float]], gutters: Sequence[int]) -> dict[str, int]:
    """Junctions in a road -> the gutter vertex nearest each (its inlet), a vertex of its own."""
    out: dict[str, int] = {}
    free = set(gutters)
    for name, (x, y) in points.items():
        if not free:
            break
        v = min(free, key=lambda g: (vertices[g][0] - x) ** 2 + (vertices[g][1] - y) ** 2)
        out[name] = v
        free.discard(v)
    return out
