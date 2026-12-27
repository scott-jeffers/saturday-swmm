"""Roads on the 2D mesh: strips of quadrilaterals that follow the pavement, with a crown and curbs.

A road is two pavement edges (the curb lines) or a centerline and a width. Triangles sized for
the ground around a street (20 ft and up) can't hold its gutters: they average the crown, the
gutter and the lawn behind the curb. :func:`strips` lays rows of quads along the road instead,
split at the crown, with a narrow strip behind each curb; MeshKit takes them as fixed patches
and fills around them with triangles. :func:`apply` then sets the heights the DEM can't show
(the crown and the 6 inch curb step) and the pavement's Manning's n.

The layout comes from straight-street tests in the engine: two cells across, split at the
crown, is the coarsest that keeps the gutter's depth; four is closer, and what wide arterials
need. Along the road a cell can be 40 ft long, less on a grade (about 0.8 ft of fall per cell; 0.4 is no closer at the corners).

Where a side street meets one that runs on, :func:`layout` keeps the through street's quads
going, crown and all, and opens its curb across the side street's mouth. The side street's
quads run straight into them; where they can't, small triangles
fill just the mouth (a :class:`Corner`), between curbs that join the two streets. Where no street
runs on (a Y), every strip ends at the corner and triangles fill the pavement between them.
Without the curbs carried round, too much water can turn down the wrong street. Corners that
can't be drawn (streets meeting at a sliver of an angle, or packed together), cul-de-sac bulbs
and bends too tight for a row of quads are left to triangles, on the DEM: no curb crosses the
mouth of a side street.

Pure Python, no NumPy or Shapely: Saturday-SWMM Online runs the same code in the page
(Pyodide) and hands the strips to MeshKit's WebAssembly build.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Callable, Optional, Sequence

from app.services import river_channels as rc

XY = tuple[float, float]

#: Manning's n for asphalt and concrete pavement (HEC-22, Table 4-3: 0.013 to 0.016).
DEFAULT_ROAD_N = 0.016
#: Split at the crown: the fewest that keep the gutter's depth, for models of whole cities.
DEFAULT_ACROSS = 2
DEFAULT_CROSS_SLOPE = 0.02
#: All in feet; the callers give the project's units per foot.
DEFAULT_CURB_FT = 0.5
CURB_STRIP_FT = 4.0  # the strip behind the curb that carries its rise
LONGEST_FT, SHORTEST_FT = 40.0, 12.0  # cells along the road
FALL_FT = 0.8  # most fall along one cell
STATION_FT = 10.0
SHORTEST_STRIP_FT = 40.0
#: Corners: the curb's radius (less where there's no room, down to the smallest), the length of
#: the curb's cells, the spacing of the pavement's triangles, the smallest angle between streets.
CORNER_RADIUS_FT, SMALLEST_RADIUS_FT = 25.0, 8.0
CORNER_CELL_FT = 10.0
SHARPEST_CORNER = math.radians(35.0)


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
    #: Where the curb opens onto a side street: (side, first row, last row), side 0 for the left
    #: and 1 for the right. The curb strip has no cells between those rows.
    mouths: list[tuple[int, int, int]] = field(default_factory=list)
    #: The end of a side street, from the through street's gutter (its first row) to the side
    #: street's own strip (its last): it takes its heights from those two.
    joins: bool = False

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
        p = self.patch()
        after = dict(p["boundary"])
        at = p["boundary"][0][0]
        out = []
        for _ in after:
            out.append(p["xy"][at])
            at = after[at]
        return out

    def _open(self, i: int, j: int) -> bool:
        """Is point ``j`` of row ``i`` one that a mouth leaves out?"""
        return any(a < i < b and j == (len(self.rows[0]) - 1 if side else 0) for side, a, b in self.mouths)

    def patch(self) -> dict[str, Any]:
        """The strip as a MeshKit fixed patch: ``xy``, counter-clockwise ``quads``, ``boundary`` edges."""
        nr, nc = len(self.rows), len(self.rows[0])
        ids: dict[tuple[int, int], int] = {}
        for i in range(nr):
            for j in range(nc):
                if not self._open(i, j):
                    ids[i, j] = len(ids)
        shut = {(i, nc - 2 if side else 0) for side, a, b in self.mouths for i in range(a, b)}
        # Rows run left to right looking along the road, so this winding is counter-clockwise.
        quads = [
            [ids[i, j], ids[i, j + 1], ids[i + 1, j + 1], ids[i + 1, j]]
            for i in range(nr - 1)
            for j in range(nc - 1)
            if (i, j) not in shut
        ]
        sides = {(a, b): None for q in quads for a, b in zip(q, q[1:] + q[:1])}
        return {
            "xy": [self.rows[i][j] for i, j in ids],
            "quads": quads,
            "boundary": [[a, b] for a, b in sides if (b, a) not in sides],
            "tag": self.name or "road",
        }

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "rows": [[list(p) for p in row] for row in self.rows],
            "mannings_n": self.mannings_n,
            "curb": self.curb,
            "cross_slope": self.cross_slope,
            "mouths": [list(m) for m in self.mouths],
            "joins": self.joins,
        }


def strip_from_dict(d: dict) -> Strip:
    rows = [[(float(p[0]), float(p[1])) for p in row] for row in d.get("rows") or []]
    curb = float(d.get("curb") or 0.0)
    if len(rows) < 2 or len({len(r) for r in rows}) != 1 or len(rows[0]) < (4 if curb > 0 else 2):
        raise ValueError("A road strip needs two or more rows with the same number of points.")
    mouths = [(int(m[0]), int(m[1]), int(m[2])) for m in d.get("mouths") or [] if len(m) == 3]
    if len(mouths) != len(d.get("mouths") or []) or any(m[0] not in (0, 1) or not 0 <= m[1] < m[2] < len(rows) or curb <= 0 for m in mouths):
        raise ValueError("A road strip's mouths need a side and two of its rows, and a curb to open.")
    return Strip(
        rows=rows,
        name=str(d.get("name") or ""),
        mannings_n=float(d.get("mannings_n") or DEFAULT_ROAD_N),
        curb=curb,
        cross_slope=float(d.get("cross_slope") or 0.0),
        mouths=mouths,
        joins=bool(d.get("joins")),
    )


@dataclass
class Corner:
    """Pavement meshed with triangles where streets meet, and the curbs round it: a side
    street's mouth, or a whole intersection that no street runs through."""

    #: The pavement's edge, counter-clockwise.
    ring: list[XY]
    #: Curbs from one street round to the next: rows of (gutter, behind the curb).
    curbs: list[list[tuple[XY, XY]]]
    #: Points for the mesh to pass through, so that the pavement's triangles stay small.
    seeds: list[XY] = field(default_factory=list)
    name: str = ""
    mannings_n: float = DEFAULT_ROAD_N
    #: Curb rise in height units, for each of ``curbs``.
    rises: list[float] = field(default_factory=list)

    def patches(self) -> list[dict[str, Any]]:
        """Each curb as a MeshKit fixed patch; it shares its ends with the streets' strips."""
        return [Strip(rows=[list(row) for row in c], name=self.name).patch() for c in self.curbs]

    def outlines(self) -> list[list[XY]]:
        """The pavement and the strips behind the curbs, as rings."""
        return [self.ring, *(_loop([list(row) for row in c]) for c in self.curbs)]

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "ring": [list(p) for p in self.ring],
            "curbs": [[[list(p) for p in row] for row in c] for c in self.curbs],
            "rises": self.rises,
            "mannings_n": self.mannings_n,
        }


def corner_from_dict(d: dict) -> Corner:
    ring = [(float(p[0]), float(p[1])) for p in d.get("ring") or []]
    curbs = [[((float(a[0]), float(a[1])), (float(b[0]), float(b[1]))) for a, b in c] for c in d.get("curbs") or []]
    rises = [float(v) for v in d.get("rises") or []]
    if len(ring) < 3 or len(rises) != len(curbs) or any(len(c) < 2 for c in curbs):
        raise ValueError("A road corner needs its outline, and a rise for each of its curbs.")
    return Corner(ring=ring, curbs=curbs, rises=rises, name=str(d.get("name") or ""), mannings_n=float(d.get("mannings_n") or DEFAULT_ROAD_N))


@dataclass
class Layout:
    strips: list[Strip]
    corners: list[Corner]
    warnings: list[str]
    #: Intersections whose streets are joined, by quads or by corners.
    meetings: int = 0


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
        self.cells: dict[tuple[int, int], list[tuple[float, float, float, int]]] = defaultdict(list)

    def add(self, p: XY, s: float = 0.0, owner: int = -1) -> None:
        self.cells[math.floor(p[0] / self.d), math.floor(p[1] / self.d)].append((p[0], p[1], s, owner))

    def hit(self, p: XY, s: float = 0.0, beyond: float = -1.0, but: frozenset[int] | set[int] = frozenset()) -> bool:
        """Anything within ``d`` of ``p`` (whose station is further than ``beyond`` from ``s``),
        other than what the owners in ``but`` put there."""
        cx, cy = math.floor(p[0] / self.d), math.floor(p[1] / self.d)
        for i in (cx - 1, cx, cx + 1):
            for j in (cy - 1, cy, cy + 1):
                for x, y, t, o in self.cells.get((i, j), ()):
                    if (x - p[0]) ** 2 + (y - p[1]) ** 2 < self.d * self.d and abs(t - s) > beyond and o not in but:
                        return True
        return False


def _bbox(line: Sequence[XY]) -> tuple[float, float, float, float]:
    return min(p[0] for p in line), min(p[1] for p in line), max(p[0] for p in line), max(p[1] for p in line)


def _reaches(p: XY, q: XY, box: tuple[float, float, float, float]) -> bool:
    return max(p[0], q[0]) >= box[0] and min(p[0], q[0]) <= box[2] and max(p[1], q[1]) >= box[1] and min(p[1], q[1]) <= box[3]


def _crossings(a: Sequence[XY], b: Sequence[XY]) -> list[XY]:
    out = []
    # Only the pieces of each line that reach the other's box can cross it.
    box_a, box_b = _bbox(a), _bbox(b)
    near_b = [(r, s) for r, s in zip(b, b[1:]) if _reaches(r, s, box_a)]
    for p, q in zip(a, a[1:]):
        if not near_b or not _reaches(p, q, box_b):
            continue
        for r, s in near_b:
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


def _junctions(mids: list[list[XY]], half: list[float], reach: float) -> list[tuple[int, int, XY]]:
    """Where roads meet: (road, other road, point) rows.

    Roads meet where their middles cross or one ends on the other. Two roads that carry on
    from one another end to end (a street whose name or width changes) don't."""
    out: list[tuple[int, int, XY]] = []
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
            out += [(i, j, p) for p in found]
    return out


# ---------------------------------------------------------------- corners
Section = tuple[XY, XY, XY, XY]  # behind the left curb, left gutter, right gutter, behind the right curb


@dataclass
class _Plan:
    """A corner being laid out."""

    corners: list[Corner]
    #: Road -> the stations its corner covers, first and last; its strips end on those that aren't the road's own ends.
    covers: dict[int, tuple[int, int]]
    #: The road whose strip runs on through, and its curb's openings.
    through: Optional[int] = None
    mouths: list[_Mouth] = field(default_factory=list)
    #: Side streets' ends, as quads that share the through street's gutter.
    joins: list[Strip] = field(default_factory=list)

    def outlines(self) -> list[list[XY]]:
        return [r for c in self.corners for r in c.outlines()] + [s.outline() for s in self.joins]


@dataclass
class _Mouth:
    """Where a side street opens the through street's curb, between two places along it
    (stations and a fraction), with the points there: at the gutter and, if a curb joins it, behind."""

    side: int  # 0 left, 1 right
    first: float
    last: float
    ends: tuple[tuple[XY, Optional[XY]], tuple[XY, Optional[XY]]]
    #: Where the side street's quads meet the gutter between the ends: (station, point).
    #: None = triangles fill the mouth.
    shared: Optional[list[tuple[float, XY]]] = None


@dataclass
class _Arm:
    """One street leaving a corner: ``way`` is +1 or -1 along its stations, ``k`` where its strip starts."""

    road: int
    way: int
    k: int


def _groups(meets: list[tuple[int, int, XY]], half: list[float]) -> list[list[int]]:
    """Meetings that belong to one intersection: closer together than half its widest road."""
    left = list(range(len(meets)))
    out = []
    while left:
        group = [left.pop(0)]
        for g in group:
            i, j, p = meets[g]
            near = [m for m in left if math.dist(p, meets[m][2]) < max(half[r] for r in (i, j, *meets[m][:2]))]
            group += near
            left = [m for m in left if m not in near]
        out.append(group)
    return out


def _turn(a: XY, u: XY, b: XY, v: XY, radius: float) -> tuple[list[XY], float, float]:
    """The curb from ``a``, heading along ``u``, to ``b``, arriving along ``v``: straight, round an
    arc where the two lines cross, straight again. Also how much further back each end must
    start for the arc to fit (0 or less when it does)."""
    cross = u[0] * v[1] - u[1] * v[0]
    angle = math.atan2(cross, u[0] * v[0] + u[1] * v[1])
    if abs(angle) < math.radians(12):
        return [a, b], 0.0, 0.0
    dx, dy = b[0] - a[0], b[1] - a[1]
    s, t = (dx * v[1] - dy * v[0]) / cross, (dx * u[1] - dy * u[0]) / cross
    reach = radius * math.tan(abs(angle) / 2)
    if reach > s or reach > -t:
        return [], reach - s, reach + t
    side = 1.0 if angle > 0 else -1.0
    x0, y0 = a[0] + u[0] * (s - reach), a[1] + u[1] * (s - reach)
    cx, cy = x0 - side * u[1] * radius, y0 + side * u[0] * radius
    n = max(2, math.ceil(abs(angle) / (math.pi / 8)))
    out = [a]
    for k in range(n + 1):
        c, d = math.cos(angle * k / n), math.sin(angle * k / n)
        p = (cx + (x0 - cx) * c - (y0 - cy) * d, cy + (x0 - cx) * d + (y0 - cy) * c)
        if math.dist(p, out[-1]) > 0.1 * radius and math.dist(p, b) > 0.1 * radius:
            out.append(p)
    return [*out, b], 0.0, 0.0


def _behind(gutter: list[XY], first: XY, last: XY, w: float) -> Optional[list[XY]]:
    """The line ``w`` to the right of a gutter, with its ends where the streets' strips have them."""
    out = [first]
    for a, p, b in zip(gutter, gutter[1:], gutter[2:]):
        d, e = math.dist(a, p) or 1.0, math.dist(p, b) or 1.0
        n, m = ((p[1] - a[1]) / d, -(p[0] - a[0]) / d), ((b[1] - p[1]) / e, -(b[0] - p[0]) / e)
        k = 1 + n[0] * m[0] + n[1] * m[1]
        if k < 0.3:
            return None
        out.append((p[0] + w * (n[0] + m[0]) / k, p[1] + w * (n[1] + m[1]) / k))
    return [*out, last]


def _simple(r: Sequence[XY]) -> bool:
    """A ring that runs counter-clockwise and doesn't cross itself."""
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, [*r[1:], r[0]])) <= 0:
        return False
    n = len(r)
    sides = [[r[i], r[(i + 1) % n]] for i in range(n)]
    return not any(_crossings(sides[i], sides[j]) for i in range(n) for j in range(i + 2, n - (i == 0)))


def _seeds(ring: Sequence[XY], step: float) -> list[XY]:
    """Points about ``step`` apart in staggered rows inside a ring, clear of its edge."""
    x0, y0, x1, y1 = _bbox(ring)
    closed = [*ring, ring[0]]
    out = []
    dy = step * math.sqrt(3) / 2
    rows, cols = math.ceil((y1 - y0) / dy), math.ceil((x1 - x0) / step)
    for i in range(rows + 1):
        for j in range(cols + 2):
            p = ((x0 + x1) / 2 + (j - (cols + 1) / 2 + 0.5 * (i % 2)) * step, (y0 + y1) / 2 + (i - rows / 2) * dy)
            if rc.point_in_ring(p[0], p[1], ring) and rc.dist_to_line(p[0], p[1], closed) >= 0.6 * step:
                out.append(p)
    return out


def _cross(u: XY, v: XY) -> float:
    return u[0] * v[1] - u[1] * v[0]


def _meet(p: XY, u: XY, q: XY, v: XY) -> Optional[XY]:
    """Where the line through ``p`` along ``u`` crosses the one through ``q`` along ``v``."""
    c = _cross(u, v)
    if abs(c) < 0.05:
        return None
    t = _cross((q[0] - p[0], q[1] - p[1]), v) / c
    return p[0] + t * u[0], p[1] + t * u[1]


def _unit(a: XY, b: XY) -> XY:
    d = math.dist(a, b) or 1.0
    return (b[0] - a[0]) / d, (b[1] - a[1]) / d


def _between(a: XY, b: XY, f: float) -> XY:
    return a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])


def _plan_mouths(
    starts: Sequence[_Arm],
    roads: Sequence[Road],
    mids: Sequence[list[XY]],
    half: Sequence[float],
    curbs: Sequence[float],
    section: Callable[[int, int], Optional[Section]],
    step: float,
    unit_ft: float,
    quads: bool,
) -> Optional[_Plan]:
    """An intersection that the widest through street crosses in one piece, or None if there's no
    such street or no room. Each side street's quads run into the through street's (``quads``),
    or stop at a corner in its mouth."""
    both = [i for i in dict.fromkeys(a.road for a in starts) if sum(a.road == i for a in starts) == 2]
    if not both:
        return None
    # The widest; of two about as wide, the longer one.
    widest = max(half[i] for i in both)
    main = max((i for i in both if half[i] > 0.9 * widest), key=lambda i: (len(mids[i]), half[i]))
    near = [a for a in starts if a.road == main]
    reach = math.ceil(3 * CORNER_RADIUS_FT * unit_ft / step)
    k0 = max(1, min(a.k for a in near) - reach)
    k1 = min(len(mids[main]) - 2, max(a.k for a in near) + reach)
    street = [section(main, k) for k in range(k0, k1 + 1)]
    # Only the stretch around the middle that has all its sections.
    mid = (near[0].k + near[1].k) // 2 - k0
    if not 0 <= mid < len(street) or not street[mid]:
        return None
    lo = hi = mid
    while lo > 0 and street[lo - 1]:
        lo -= 1
    while hi + 1 < len(street) and street[hi + 1]:
        hi += 1
    if hi - lo < 2:
        return None
    street, k0 = street[lo : hi + 1], k0 + lo
    w = CURB_STRIP_FT * unit_ft

    def at(f: float, c: int) -> XY:
        n = min(int(f), len(street) - 2)
        return _between(street[n][c], street[n + 1][c], f - n)  # type: ignore[index]

    arms = []
    for arm in (a for a in starts if a.road != main):
        found = None
        for radius in (CORNER_RADIUS_FT * unit_ft, 0.6 * CORNER_RADIUS_FT * unit_ft, SMALLEST_RADIUS_FT * unit_ft):
            found = _mouth(arm, street, mids[arm.road], section, radius, step, quads)
            if found:
                break
        if not found:
            return None
        arms.append(found)
    # Curbs that end across the street from one another do so on one row of its cells.
    ends = sorted((e for m in arms for e in m.ends), key=lambda e: e.f)
    k = 0
    while k < len(ends):
        same = [e for e in ends[k:] if e.f - ends[k].f < 0.8]
        if len({e.side for e in same}) != len(same) and len(same) > 1:
            return None
        f = sum(e.f for e in same) / len(same)
        for e in same:
            e.f = f
        k += len(same)
    corners, mouths, joins_ = [], [], []
    covers: dict[int, tuple[int, int]] = {}
    for m in arms:
        if not all(1 <= e.f <= len(street) - 2 for e in m.ends):
            return None
        lefts, rights = [], []
        joins: dict[bool, tuple[XY, Optional[XY]]] = {}
        gutter, behind = (1, 0) if m.side == 0 else (2, 3)
        curbed = curbs[main] > 0 and curbs[m.arm.road] > 0
        for e, rows in zip(m.ends, (lefts, rights)):
            g = at(e.f, gutter)
            line = [g, *([e.bend] if e.bend else []), e.gutter]
            path = [g]
            for a, b in zip(line, line[1:]):
                path += [b] if quads else _spread(a, b, 1.25 * CORNER_CELL_FT * unit_ft)[1:]
            if curbed:
                # Its back meets the back of the through street's curb: one shared, mitred edge.
                u = _unit(path[0], path[1])
                away = (-u[1], u[0]) if e.left else (u[1], -u[0])  # from the pavement
                n = min(int(e.f), len(street) - 2)
                along = _unit(street[n][behind], street[n + 1][behind])  # type: ignore[index]
                back = _meet(at(e.f, behind), along, (g[0] + w * away[0], g[1] + w * away[1]), u)
                if back is None or math.dist(back, g) > 2.5 * w:
                    return None
                # _behind looks to the right of a line: run it so that the pavement is on the left.
                inward = path[::-1] if e.left else path
                ends_ = (e.back, back) if e.left else (back, e.back)
                line_b = _behind(inward, *ends_, w)
                if line_b is None:
                    return None
                rows += list(zip(inward, line_b))
                joins[e.first] = g, back
            else:
                rows += [(p, p) for p in (path[::-1] if e.left else path)]
                joins[e.first] = g, None
        a, b = sorted(e.f for e in m.ends)
        if b - a < 0.5:
            return None
        if quads:
            road = roads[m.arm.road]
            if curbed != (curbs[main] > 0) or curbed != (curbs[m.arm.road] > 0):
                return None
            shared = [(f, at(f, gutter)) for f in (a + (b - a) * j / road.across for j in range(1, road.across))]
            # The through street's gutter and the side street's first row, left to right looking away from the corner.
            left, right = m.ends
            (g0, back0), (g1, back1) = joins[left.first], joins[right.first]
            here = [g0, *(p for _, p in (shared if left.first else shared[::-1])), g1]
            there = [_between(left.gutter, right.gutter, j / road.across) for j in range(road.across + 1)]
            if back0 and back1:
                here, there = [back0, *here, back1], [left.back, *there, right.back]
            n = math.ceil(max(math.dist(p, q) for p, q in zip(here, there)) / (LONGEST_FT * unit_ft))
            between = [[_between(p, q, i / n) for p, q in zip(here, there)] for i in range(n + 1)]
            join = Strip(between, road.name, road.mannings_n, curbs[m.arm.road], joins=True)
            if not _sound(join):
                return None
            joins_.append(join)
            mouths.append(_Mouth(m.side, k0 + a, k0 + b, (joins[True], joins[False]), [(k0 + f, p) for f, p in shared]))
            continue
        across = [at(n, gutter) for n in range(math.floor(a) + 1, math.ceil(b))]
        if not m.ends[0].first:
            across = across[::-1]
        # Counter-clockwise: in along the side street's left curb, across its mouth, out along the right.
        ring = [p for p, _ in lefts] + across + [p for p, _ in rights]
        rows_ = [lefts, rights] if curbed else []
        if not _simple(ring) or not all(_sound(Strip([list(r) for r in c])) for c in rows_):
            return None
        rise = (curbs[main] + curbs[m.arm.road]) / 2
        road = roads[m.arm.road]
        names = " and ".join(dict.fromkeys(n for n in (roads[main].name, road.name) if n))
        corners.append(Corner(ring, rows_, _seeds(ring, CORNER_CELL_FT * unit_ft), names, road.mannings_n, [rise] * len(rows_)))
        mouths.append(_Mouth(m.side, k0 + a, k0 + b, (joins[True], joins[False])))
    # A side street that crosses is covered from one strip to the other; one that ends here, to its end.
    for i in {a.arm.road for a in arms}:
        ks = {a.arm.way: a.arm.k for a in arms if a.arm.road == i}
        covers[i] = (ks.get(-1, 0), ks.get(1, len(mids[i]) - 1))
    for side in (0, 1):
        spans = sorted((m.first, m.last) for m in mouths if m.side == side)
        if any(b[0] - a[1] < 1 for a, b in zip(spans, spans[1:])):
            return None
    if quads and any(_split(m, q) for m in mouths for q in mouths if m is not q):
        return None
    covers[main] = (math.floor(min(m.first for m in mouths)), math.ceil(max(m.last for m in mouths)))
    return _Plan(corners, covers, main, mouths, joins_)


@dataclass
class _End:
    """One curb of a side street, from the through street's gutter to the side street's strip."""

    left: bool  # the side street's left, looking away from the corner
    side: int
    f: float  # where it leaves the through street's gutter, in stations
    first: bool  # the end nearer the through street's start
    bend: Optional[XY]
    gutter: XY
    back: XY


@dataclass
class _Side:
    """A side street at the through street: which side, and its left and right curbs."""

    arm: _Arm
    side: int
    ends: list[_End]


def _mouth(
    arm: _Arm,
    street: Sequence[Optional[Section]],
    mid: Sequence[XY],
    section: Callable[[int, int], Optional[Section]],
    radius: float,
    step: float,
    square: bool,
) -> Optional[_Side]:
    """Side street ``arm`` where it opens onto ``street``. Each of its curbs cuts the corner on a
    line that touches a curb of the given radius at its middle: an arc would leave the through
    street's gutter at a sliver of an angle. With ``square`` they run straight to it: a flared
    mouth of cells this large draws too much of the gutter's water into the side street."""
    furthest = arm.k + arm.way * math.ceil(4 * radius / step + 3)
    k = arm.k
    while 0 <= k < len(mid) and (furthest - k) * arm.way >= 0:
        sec = section(arm.road, k)
        k += arm.way
        if not sec:
            continue
        here = k - arm.way
        a, b = mid[max(here - 1, 0)], mid[min(here + 1, len(mid) - 1)]
        u = _unit(a, b) if arm.way > 0 else _unit(b, a)
        looking = sec if arm.way > 0 else sec[::-1]
        middle = _between(looking[1], looking[2], 0.5)
        n = min(range(len(street)), key=lambda q: math.dist(_between(street[q][1], street[q][2], 0.5), middle))  # type: ignore[index]
        n = min(n, len(street) - 2)
        side = 0 if _cross(_unit(street[n][1], street[n + 1][1]), (middle[0] - street[n][1][0], middle[1] - street[n][1][1])) > 0 else 1  # type: ignore[index]
        line = [s[1 + side] for s in street]  # type: ignore[index]
        ends = []
        for left in (True, False):
            gutter, back = (looking[1], looking[0]) if left else (looking[2], looking[3])
            far = (gutter[0] - 8 * radius * u[0] - 20 * step * u[0], gutter[1] - 8 * radius * u[1] - 20 * step * u[1])
            hits = [(q, p) for q in range(len(line) - 1) for p in _crossings([gutter, far], [line[q], line[q + 1]])]
            if not hits:
                break  # still inside the through street
            q, p = min(hits, key=lambda h: math.dist(h[1], gutter))
            along = _unit(line[q], line[q + 1])
            # Going down the through street, one on its left shows its own left curb first.
            first = left == (side == 0)
            way = -1 if first else 1
            turn = math.acos(max(-1.0, min(1.0, -way * (along[0] * u[0] + along[1] * u[1]))))
            if turn > math.pi - SHARPEST_CORNER:
                return None
            cut = radius * (math.tan(turn / 2) - math.tan(turn / 4)) if turn > math.radians(70) and not square else 0.0
            room = math.dist(p, gutter)
            if room < cut + (1.0 if square else 0.3) * step:
                break  # further back
            f = q + math.dist(line[q], p) / (math.dist(line[q], line[q + 1]) or 1.0) + way * cut / (math.dist(line[q], line[q + 1]) or 1.0)
            bend = (p[0] + cut * u[0], p[1] + cut * u[1]) if cut else None
            ends.append(_End(left, side, f, first, bend, gutter, back))
        if len(ends) == 2:
            return _Side(_Arm(arm.road, arm.way, here), side, ends)
    return None


def _plan_corner(
    at: Sequence[XY],
    members: Sequence[int],
    roads: Sequence[Road],
    mids: Sequence[list[XY]],
    half: Sequence[float],
    curbs: Sequence[float],
    section: Callable[[int, int], Optional[Section]],
    fits: Callable[[_Plan], bool],
    step: float,
    unit_ft: float,
    run_on: bool = True,
    by_quads: bool = True,
) -> Optional[_Plan]:
    """The corner where ``members`` meet (at the points ``at``), its curbs as round as there's
    room for, or None if it can't be drawn. With ``run_on``, a street that goes through keeps
    its quads if it can, and with ``by_quads`` the side streets' run into them."""
    J = (sum(p[0] for p in at) / len(at), sum(p[1] for p in at) / len(at))
    centers = {i: min(range(len(mids[i])), key=lambda k: math.dist(mids[i][k], J)) for i in members}
    least = SMALLEST_RADIUS_FT * unit_ft
    # Each way each road leaves. A stub that ends inside the other road isn't one.
    starts: list[_Arm] = []
    for i in members:
        across = max(half[m] for m in members if m != i)
        for way in (1, -1):
            stations = len(mids[i]) - 1 - centers[i] if way > 0 else centers[i]
            if stations * step > across + 2 * least:
                starts.append(_Arm(i, way, centers[i] + way * math.ceil(across / step)))
    if len(starts) < 3:
        return None
    if run_on:
        for quads in (True, False) if by_quads else (False,):
            plan = _plan_mouths(starts, roads, mids, half, curbs, section, step, unit_ft, quads)
            if plan and fits(plan):
                return plan

    def out_along(arm: _Arm) -> XY:
        line = mids[arm.road]
        a, b = line[max(arm.k - 1, 0)], line[min(arm.k + 1, len(line) - 1)]
        d = (math.dist(a, b) or 1.0) * arm.way
        return (b[0] - a[0]) / d, (b[1] - a[1]) / d

    furthest = math.ceil(6 * CORNER_RADIUS_FT * unit_ft / step)
    for radius in (CORNER_RADIUS_FT * unit_ft, 0.6 * CORNER_RADIUS_FT * unit_ft, least):
        arms = [_Arm(a.road, a.way, a.k) for a in starts]
        for _ in range(12):
            ends = []
            for arm in arms:
                sec = None
                while 0 <= arm.k < len(mids[arm.road]) and abs(arm.k - centers[arm.road]) <= furthest:
                    sec = section(arm.road, arm.k)
                    if sec:
                        break
                    arm.k += arm.way
                if not sec:
                    break
                # (behind the left curb, left gutter, right gutter, behind the right curb), looking away from the corner.
                ends.append((arm, sec if arm.way > 0 else sec[::-1], out_along(arm)))
            if len(ends) < len(arms):
                break
            mid = lambda e: ((e[1][1][0] + e[1][2][0]) / 2, (e[1][1][1] + e[1][2][1]) / 2)
            ends.sort(key=lambda e: math.atan2(mid(e)[1] - J[1], mid(e)[0] - J[0]))
            sides = []
            further: dict[int, float] = {}
            for n, (arm, sec, u) in enumerate(ends):
                nxt, sec2, v = ends[(n + 1) % len(ends)]
                between = (math.atan2(v[1], v[0]) - math.atan2(u[1], u[0])) % (2 * math.pi)
                if between < SHARPEST_CORNER:
                    return None
                if arm.road == nxt.road and abs(between - math.pi) < math.radians(40):
                    # The far side of a T: the through road's own edge.
                    c = 1 if arm.way > 0 else 2
                    own = [section(arm.road, k) for k in range(arm.k, nxt.k + nxt.way, nxt.way)]
                    if not all(own):
                        return None
                    sides.append(([s[c] for s in own], [s[0 if c == 1 else 3] for s in own]))
                    continue
                path, back, back2 = _turn(sec[1], (-u[0], -u[1]), sec2[2], v, radius)
                if not path:
                    for m, need in ((n, back), ((n + 1) % len(ends), back2)):
                        if need > 0:
                            further[m] = max(further.get(m, 0.0), need)
                    continue
                line = [path[0]]
                for a, b in zip(path, path[1:]):
                    line += _spread(a, b, 1.25 * CORNER_CELL_FT * unit_ft)[1:]
                sides.append((line, _behind(line, sec[0], sec2[3], CURB_STRIP_FT * unit_ft)))
            if further:
                for m, need in further.items():
                    a = ends[m][0]
                    a.k += a.way * math.ceil(need / step)
                continue
            if any(back is None for _, back in sides):
                break
            ring = [p for (_, sec, _), (line, _) in zip(ends, sides) for p in (sec[2], *line[:-1])]
            rows, rises = [], []
            for n, (line, back) in enumerate(sides):
                rise = [curbs[ends[m][0].road] for m in (n, (n + 1) % len(ends))]
                if min(rise) > 0:
                    rows.append(list(zip(line, back)))
                    rises.append(sum(rise) / 2)
            widest = max(members, key=lambda i: half[i])
            names = list(dict.fromkeys(roads[i].name for i in members if roads[i].name))
            corner = Corner(ring, rows, _seeds(ring, CORNER_CELL_FT * unit_ft), " and ".join(names), roads[widest].mannings_n, rises)
            if not _simple(ring) or not all(_sound(Strip([list(r) for r in c])) for c in rows):
                break
            covers = {}
            for i in members:
                ks = [a.k for a, _, _ in ends if a.road == i]
                ways = {a.way for a, _, _ in ends if a.road == i}
                covers[i] = (min(ks) if -1 in ways else 0, max(ks) if 1 in ways else len(mids[i]) - 1)
            plan = _Plan([corner], covers)
            if fits(plan):
                return plan
            break
    return None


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
    """The roads as strips of quads that stop short of every intersection, and warnings
    (:func:`layout` without its corners)."""
    laid = layout(roads, outer, holes, gap=gap, max_size=max_size, unit_ft=unit_ft, z_unit_ft=z_unit_ft, avoid=avoid, corners=False)
    return laid.strips, laid.warnings


def layout(
    roads: Sequence[Road],
    outer: Sequence[XY],
    holes: Sequence[Sequence[XY]] = (),
    *,
    gap: float,
    max_size: float,
    unit_ft: float = 1.0,
    z_unit_ft: float = 1.0,
    avoid: Sequence[Sequence[XY]] = (),
    corners: bool = True,
) -> Layout:
    """The roads as strips of quads inside the area, joined at the intersections by corners.

    ``gap`` keeps strips apart from one another (away from their corners), from the area's edge and ``holes``, and from
    the ``avoid`` rings (river channels), so triangles fit between. ``max_size`` is the
    longest a cell may be. ``unit_ft`` / ``z_unit_ft`` are XY and height units per foot.
    """

    def settle(by_triangles: set[tuple[int, ...]]) -> tuple[Layout, set[tuple[int, ...]]]:
        ended: set[tuple[int, ...]] = set()
        crowding: set[tuple[int, ...]] = set()
        while True:
            laid, broken, near = _lay_out(roads, outer, holes, gap, max_size, unit_ft, z_unit_ft, avoid, corners, ended, by_triangles)
            crowding |= near
            if not broken:
                return laid, crowding
            ended |= broken

    laid, crowding = settle(set())
    if crowding:
        # Side streets nearly opposite one another can't both run quads into the through street
        # (their rows across it would cut each other's cells); with triangles in the mouths they fit.
        other, _ = settle(crowding)
        if other.meetings > laid.meetings:
            return other
    return laid

def _lay_out(
    roads: Sequence[Road],
    outer: Sequence[XY],
    holes: Sequence[Sequence[XY]],
    gap: float,
    max_size: float,
    unit_ft: float,
    z_unit_ft: float,
    avoid: Sequence[Sequence[XY]],
    corners: bool,
    ended: set[tuple[int, ...]],
    by_triangles: set[tuple[int, ...]],
) -> tuple[Layout, set[tuple[int, ...]], set[tuple[int, ...]]]:
    """One pass of :func:`layout`; the intersections whose through street didn't get its strip all
    the way across (in the next pass, ``ended``, every street ends there); and those whose side
    streets' quads may have kept a neighbor from being joined (``by_triangles`` has none)."""
    warnings: list[str] = []
    step = STATION_FT * unit_ft
    area = list(outer)
    out_of = [(r, _bbox(r)) for r in (*holes, *avoid) if len(r) >= 3]
    edge = [*area, area[0]]

    def clear(p: XY) -> bool:
        if not rc.point_in_ring(p[0], p[1], area) or rc.dist_to_line(p[0], p[1], edge) < gap:
            return False
        return not any(
            x0 - gap < p[0] < x1 + gap
            and y0 - gap < p[1] < y1 + gap
            and (rc.point_in_ring(p[0], p[1], r) or rc.dist_to_line(p[0], p[1], [*r, r[0]]) < gap)
            for r, (x0, y0, x1, y1) in out_of
        )

    curbs = [(DEFAULT_CURB_FT * z_unit_ft if r.curb is None else r.curb) for r in roads]
    side = [CURB_STRIP_FT * unit_ft if c > 0 else 0.0 for c in curbs]
    widths = [rc.mean_width(r.left, r.right) for r in roads]
    stations = [sections_of(r, step) for r in roads]
    mids = [m for _, m, _ in stations]
    half = [w / 2 + s for w, s in zip(widths, side)]
    pairs = _junctions(mids, half, gap)

    def section(i: int, k: int) -> Optional[Section]:
        """Across road ``i`` at station ``k``, with the strips behind its curbs."""
        l, r = stations[i][0][k], stations[i][2][k]
        d = math.dist(l, r)
        if d <= 0.25 * widths[i]:
            return None
        ux, uy = (l[0] - r[0]) / d * side[i], (l[1] - r[1]) / d * side[i]
        return (l[0] + ux, l[1] + uy), l, r, (r[0] - ux, r[1] - uy)

    # Sections stand a station apart, so ask for half a station more to be sure of the gap.
    taken = _Near(gap + step / 2)
    plans: list[_Plan] = []
    keys: list[tuple[int, ...]] = []
    crowding: set[tuple[int, ...]] = set()
    #: Meetings the strips stop short of: those no corner was drawn for.
    meets: list[list[tuple[XY, float]]] = [[] for _ in roads]
    groups = _groups(pairs, half)
    groups.sort(key=lambda g: -max(half[i] for m in g for i in pairs[m][:2]))
    for group in groups:
        members = sorted({i for m in group for i in pairs[m][:2]})
        key = tuple(sorted(group))
        plan = None
        if corners and all(widths[i] > 0 for i in members):
            at = [pairs[m][2] for m in group]
            fits = lambda p: _fits(p, plans, clear, mids, half, gap)
            plan = _plan_corner(at, members, roads, mids, half, curbs, section, fits, step, unit_ft, key not in ended, key not in by_triangles)
        if plan:
            for ring in plan.outlines():
                for a, b in zip(ring, [*ring[1:], ring[0]]):
                    for p in _spread(a, b, gap / 2):
                        taken.add(p, owner=-2 - len(plans))
            plans.append(plan)
            keys.append(key)
            continue
        if corners:
            around = 4 * CORNER_RADIUS_FT * unit_ft + max(half[i] for i in members)
            crowding |= {k for k, q in zip(keys, plans) if q.joins and q.through in members and any(math.dist(pairs[m][2], pairs[n][2]) < around for m in group for n in k)}
        for m in group:
            i, j, p = pairs[m]
            meets[i].append((p, half[j]))
            meets[j].append((p, half[i]))
    # Streets that share a corner close in on one another there, and touch the corner itself.
    beside = math.ceil(80.0 * unit_ft / step)

    def friends(i: int, k: int) -> set[int]:
        out: set[int] = set()
        for c, plan in enumerate(plans):
            if i in plan.covers:
                out.add(-2 - c)
                if plan.covers[i][0] - beside <= k <= plan.covers[i][1] + beside:
                    out |= set(plan.covers)
        return out

    out: list[Strip] = []
    empty: list[str] = []
    whole: set[int] = set()
    tight = 0
    order = sorted(range(len(roads)), key=lambda i: (-widths[i], -rc.length(mids[i])))
    for i in order:
        road, w, s = roads[i], widths[i], side[i]
        label = road.name or f"Road {i + 1}"
        if w <= 0:
            warnings.append(f"{label}'s edges are on top of each other; it was left out.")
            continue
        n = len(mids[i])
        covers = [p.covers[i] for p in plans if i in p.covers and p.through != i]
        cuts = {k for c in covers for k in c if 0 < k < n - 1}
        sections: list[Optional[Section]] = []
        own = _Near(gap + step / 2)
        for k in range(n):
            sec = section(i, k)
            if sec is None or any((a < k or a == 0) and (k < b or b == n - 1) and a <= k <= b for a, b in covers):
                sections.append(None)
                continue
            lo, _, _, ro = sec
            m = mids[i][k]
            d = math.dist(sec[1], sec[2])
            at = k * step
            near = friends(i, k)
            across = _spread(lo, ro, gap / 2)
            ok = (
                not any(math.dist(m, p) < h + gap for p, h in meets[i])
                and clear(lo)
                and clear(ro)
                and clear(m)
                and not any(taken.hit(p, but=near) for p in across)
                and not any(own.hit(p, at, 3 * (d + 2 * s) + 2 * gap) for p in across)
            )
            if ok:
                for p in across:
                    own.add(p, at)
            sections.append(sec if ok else None)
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
            start = k
            runs_on = [c for c, p in enumerate(plans) if p.through == i and k < p.covers[i][0] and p.covers[i][1] < e]
            openings = [m for c in runs_on for m in plans[c].mouths]
            at_corner = k in cuts or e in cuts
            k = e + 1
            if len(run) < 2:
                continue
            size = rc.length([((q[1][0] + q[2][0]) / 2, (q[1][1] + q[2][1]) / 2) for q in run])
            if size < (step / 2 if at_corner else shortest):
                continue
            spans = [[f - start for f in (m.first, *(f for f, _ in m.shared or ()), m.last)] for m in openings]
            by_quads = [m.shared is not None for m in openings]
            stops = _stops(len(run) - 1, size, along, spans, by_quads, 1.3 * CORNER_CELL_FT * unit_ft)
            rows = _rows(run, stops, road.across, s > 0)
            mouths = []
            for m in openings if s > 0 else ():
                a, b = stops.index(m.first - start), stops.index(m.last - start)
                mouths.append((m.side, a, b))
                for f, p in m.shared or ():
                    rows[stops.index(f - start)][-2 if m.side else 1] = p
                for q, (gutter, back) in zip((a, b), m.ends):
                    rows[q][-2 if m.side else 1] = gutter
                    if back:
                        rows[q][-m.side] = back
            strip = Strip(
                rows=rows,
                name=label,
                mannings_n=road.mannings_n,
                curb=curbs[i],
                cross_slope=road.cross_slope * z_unit_ft / unit_ft,
                mouths=mouths,
            )
            if not _sound(strip):
                tight += 1
                continue
            made += 1
            whole.update(runs_on)
            out.append(strip)
            for sec in run:
                for p in _spread(sec[0], sec[3], gap / 2):
                    taken.add(p, owner=i)
            # The next stretch of this road keeps its distance too.
            for q in range(k, n):
                sec = sections[q]
                if sec and any(taken.hit(p, but=friends(i, q)) for p in _spread(sec[0], sec[3], gap / 2)):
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
    broken = {keys[c] for c, p in enumerate(plans) if p.through is not None and c not in whole}
    return Layout(out + [j for p in plans for j in p.joins], [k for p in plans for k in p.corners], warnings, len(plans)), broken, crowding

def _split(m: _Mouth, q: _Mouth) -> bool:
    """Would ``q``'s rows across the through street cut the cells that ``m`` shares with it?"""
    own = [m.first, *(f for f, _ in m.shared or ()), m.last]
    rows = [q.first, *(f for f, _ in q.shared or ()), q.last]
    return m.shared is not None and any(m.first < f < m.last and min(abs(f - o) for o in own) > 1e-6 for f in rows)

def _side_by_side(a: Sequence[_Mouth], b: Sequence[_Mouth]) -> bool:
    """Can one street have the mouths of both: apart on each side, and no slivers of cells across it?"""
    return not any(
        (m.side == q.side and m.first < q.last + 1 and q.first < m.last + 1)
        or _split(m, q)
        or _split(q, m)
        or any(1e-9 < abs(x - y) < 0.5 for x in (m.first, m.last) for y in (q.first, q.last))
        for m in a
        for q in b
    )

def _fits(
    plan: _Plan,
    others: Sequence[_Plan],
    clear: Callable[[XY], bool],
    mids: Sequence[list[XY]],
    half: Sequence[float],
    gap: float,
) -> bool:
    """Is there room for a corner: inside the area, clear of other streets and other corners?"""
    rings = plan.outlines()
    if not all(clear(p) for r in rings for p in r):
        return False
    points = [p for r in rings for p in r]
    x0, y0, x1, y1 = _bbox(points)
    pavements = [c.ring for c in plan.corners] + [s.outline() for s in plan.joins]
    for i, line in enumerate(mids):
        if i in plan.covers:
            continue
        near = half[i] + gap
        for p in line:
            if x0 - near < p[0] < x1 + near and y0 - near < p[1] < y1 + near:
                # The end of another side street, inside the through street.
                if plan.through is not None and rc.dist_to_line(p[0], p[1], mids[plan.through]) < half[plan.through]:
                    continue
                if any(rc.point_in_ring(p[0], p[1], r) or rc.dist_to_line(p[0], p[1], [*r, r[0]]) < near for r in pavements):
                    return False
    for other in others:
        shared = plan.covers.keys() & other.covers.keys()
        both = {plan.through} & {other.through} & shared
        if both and not _side_by_side(plan.mouths, other.mouths):
            return False
        if any(plan.covers[i][0] <= other.covers[i][1] and other.covers[i][0] <= plan.covers[i][1] for i in shared - both):
            return False
        near = 0.0 if shared else gap
        theirs = [p for r in other.outlines() for p in r]
        ox0, oy0, ox1, oy1 = _bbox(theirs)
        if ox0 - near < x1 and x0 < ox1 + near and oy0 - near < y1 and y0 < oy1 + near:
            if any(rc.point_in_ring(p[0], p[1], r) for p in theirs for r in rings) or any(math.dist(p, q) < near for p in points for q in theirs):
                return False
    return True

def _spread(a: XY, b: XY, step: float) -> list[XY]:
    """Points from ``a`` to ``b``, at most ``step`` apart."""
    n = max(1, math.ceil(math.dist(a, b) / step))
    return [(a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n) for t in range(n + 1)]

def _stops(n: int, size: float, along: float, mouths: Sequence[Sequence[float]], shared: Sequence[bool], beside: float) -> list[float]:
    """Where the rows of cells go over ``n`` stations (``size`` long): evenly spaced ``along``
    apart, but with a row at each end of every mouth and rows ``beside`` apart across it, or where the side street's own cells meet it (``shared``)."""
    if not mouths:
        cells = max(2, math.ceil(size / along - 1e-6))
        return [i * n / cells for i in range(cells + 1)]
    fixed = sorted({0.0, float(n), *(f for m in mouths for f in m)})
    out = [0.0]
    for a, b in zip(fixed, fixed[1:]):
        across = [q for m, q in zip(mouths, shared) if m[0] <= a and b <= m[-1]]
        longest = along if not across else min(along, beside)
        cells = 1 if any(across) else max(1, math.ceil((b - a) * size / n / longest - 0.05))
        out += [a + (b - a) * i / cells for i in range(1, cells)] + [b]
    return out

def _rows(run: Sequence[tuple[XY, XY, XY, XY]], stops: Sequence[float], across: int, curbed: bool) -> list[list[XY]]:
    """Rows of points at the given places along a run of sections."""
    rows = []
    for at in stops:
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
    triangles: list[tuple[int, int, int, float]] = field(default_factory=list)

def apply(
    vertices: Sequence[Sequence[float]],
    quads: Sequence[Sequence[float]],
    strips_: Sequence[Strip],
    corners: Sequence[Corner] = (),
    triangles: Sequence[Sequence[float]] = (),
) -> Applied:
    """Shape the roads: crown, curbs and pavement n. Vertices come in at the DEM's heights.

    Each row keeps the DEM's mean height (away from the curbs) and side-to-side tilt
    (superelevation) over the pavement, and takes the road's cross slope as its crown. The outer side of each curb
    strip stands the curb's height above the gutter, or at the DEM where that's higher.
    Where a side street's quads run into a through street, they slope from its own strip to the gutter.
    Round a corner the gutter follows the DEM from one street's to the next, and the pavement
    inside keeps the DEM.
    """
    verts = [(float(v[0]), float(v[1]), float(v[2])) for v in vertices]
    qs = [(int(q[0]), int(q[1]), int(q[2]), int(q[3]), float(q[4])) for q in quads]
    ts = [(int(t[0]), int(t[1]), int(t[2]), float(t[3])) for t in triangles]
    if not strips_ and not corners:
        return Applied(verts, qs, triangles=ts)
    # MeshKit keeps a patch's points where they are; find them again by place.
    cell = min(math.dist(r[0], r[1]) for s in (*(s.rows for s in strips_), *(k for c in corners for k in c.curbs)) for r in s) / 4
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
        if s.joins:
            continue
        cols = s.pavement
        for i, row in enumerate(s.rows):
            ids = [find(p) for p in row]
            on = [ids[c] for c in cols]
            if any(v is None for v in on):
                continue
            w = math.dist(row[cols[0]], row[cols[-1]])
            m = len(on) - 1
            z = [verts[v][2] for v in on]
            if s.cross_slope > 0 and m >= 2:
                tilt = z[-1] - z[0]
                t = [j / m for j in range(m + 1)]
                shape = [tilt * (q - 0.5) + s.cross_slope * w * min(q, 1 - q) for q in t]
                # Same mean height as the DEM, by area: the end points count half. Beside a curb
                # they don't count: a DEM blurs the curb's face into the gutter, a few inches high.
                end = 0.0 if s.curb > 0 else 0.5
                wt = [end if j in (0, m) else 1.0 for j in range(m + 1)]
                shift = sum(a * (b - c) for a, b, c in zip(wt, z, shape)) / sum(wt)
                z = [q + shift for q in shape]
            for v, q in zip(on, z):
                verts[v] = (verts[v][0], verts[v][1], q)
                paved[v] = k
            gutters += [on[0], on[-1]]
            if s.curb > 0:
                for j, v, gutter in ((0, ids[0], z[0]), (len(row) - 1, ids[-1], z[-1])):
                    if v is None or s._open(i, j):
                        continue
                    verts[v] = (verts[v][0], verts[v][1], max(verts[v][2], gutter + s.curb))
    cells = 0
    joined: dict[frozenset[int], float] = {}
    for s in strips_:
        if not s.joins:
            continue
        ids = [[find(p) for p in row] for row in s.rows]
        if any(v is None for row in ids for v in row):
            continue
        last = len(ids) - 1
        for i, row in enumerate(ids[1:-1], 1):
            for v, a, b in zip(row, ids[0], ids[-1]):
                verts[v] = (verts[v][0], verts[v][1], verts[a][2] + (verts[b][2] - verts[a][2]) * i / last)
        for a, b in zip(ids, ids[1:]):
            for j in s.pavement[:-1]:
                joined[frozenset((a[j], a[j + 1], b[j], b[j + 1]))] = s.mannings_n
        gutters += [v for row in ids[1:-1] for v in (row[s.pavement[0]], row[s.pavement[-1]])]
    for i, (a, b, c, d, _) in enumerate(qs):
        if joined and frozenset((a, b, c, d)) in joined:
            qs[i] = (a, b, c, d, joined[frozenset((a, b, c, d))])
            cells += 1
            continue
        k = paved.get(a)
        if k is not None and paved.get(b) == k and paved.get(c) == k and paved.get(d) == k:
            qs[i] = (a, b, c, d, strips_[k].mannings_n)
            cells += 1
    for corner in corners:
        for curb, rise in zip(corner.curbs, corner.rises):
            ids = [(find(a), find(b)) for a, b in curb]
            if any(v is None for pair in ids for v in pair):
                continue
            along = [0.0]
            for (a, _), (b, _) in zip(curb, curb[1:]):
                along.append(along[-1] + math.dist(a, b))
            # The DEM's own gutter, less what its blurred curb adds there: that shows at the ends,
            # where the streets' strips have their gutters' heights.
            over = [float(vertices[ids[k][0]][2]) - verts[ids[k][0]][2] for k in (0, -1)]
            for k, (g, back) in enumerate(ids):
                z = float(vertices[g][2]) - over[0] - (over[1] - over[0]) * along[k] / along[-1]
                verts[g] = (verts[g][0], verts[g][1], z)
                verts[back] = (verts[back][0], verts[back][1], max(verts[back][2], z + rise))
            gutters += [g for g, _ in ids[1:-1]]
        x0, y0, x1, y1 = _bbox(corner.ring)
        for i, (a, b, c, _) in enumerate(ts):
            x, y = sum(verts[v][0] for v in (a, b, c)) / 3, sum(verts[v][1] for v in (a, b, c)) / 3
            if x0 < x < x1 and y0 < y < y1 and rc.point_in_ring(x, y, corner.ring):
                ts[i] = (a, b, c, corner.mannings_n)
                cells += 1
    return Applied(verts, qs, cells, gutters, ts)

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
