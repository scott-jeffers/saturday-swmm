"""River channels on the 2D mesh: bank-following quads, their own roughness and a cut-in bed.

A channel is two bank lines drawn (or found) in the same direction, upstream to downstream.
The mesher fills the strip between them with quadrilaterals that follow the banks
(:func:`quad_region`); :func:`apply` then gives the channel's cells their Manning's n, lowers
the bed below the DEM, and optionally starts them full to the DEM's water surface.

Why the bed is cut in: lidar (USGS 3DEP and most state lidar) sees the water surface, not
the channel bottom, and is "hydro-flattened" to a flat sheet over rivers. A mesh built on it
has a flat-topped channel with no conveyance below the water. Lowering the channel's
vertices by a depth profile across the channel puts the conveyance back.

Pure Python, no NumPy or Shapely: the browser's in-page backend (Pyodide) uses the same
:func:`apply` when Saturday-SWMM Online writes a mesh made by MeshKit in WebAssembly.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from typing import Callable, Iterable, Optional, Sequence

XY = tuple[float, float]

#: Cross-section shapes for the cut-in bed (fraction of the full depth across the channel).
SHAPES = ("parabolic", "trapezoid", "flat")
#: Trapezoid: each side slope takes this share of the width.
TRAPEZOID_SIDE = 0.25
#: Default Manning's n for a natural channel (Chow: clean, winding, some pools).
DEFAULT_CHANNEL_N = 0.035


@dataclass
class Mouth:
    """Where a channel's cells turn to end on the bank of the channel it joins (see
    :mod:`app.services.channel_joins`): its last row of points of its own, and the outline of
    the cells from there to the other channel."""

    row: list[XY]
    ring: list[XY]

    def to_dict(self) -> dict:
        return {"row": [list(p) for p in self.row], "ring": [list(p) for p in self.ring]}


@dataclass
class Channel:
    """One channel reach. Banks run in the same direction; XY in the mesh's units."""

    left: list[XY]
    right: list[XY]
    mannings_n: float = DEFAULT_CHANNEL_N
    #: Deepest cut below the DEM, at the middle of the channel (model length units). 0 = none.
    depth: float = 0.0
    shape: str = "parabolic"
    #: Cells across the channel; 0 picks from the smallest cell size.
    across: int = 0
    #: Start the channel's cells with water up to the DEM (the water surface lidar saw).
    start_full: bool = True
    name: str = ""
    #: Run its quads into those of the channel its first / last point ends at (or a little short of).
    join_start: bool = True
    join_end: bool = True
    mouths: list[Mouth] = field(default_factory=list)


# ---------------------------------------------------------------- polyline helpers
def _pts(line: Iterable[Sequence[float]]) -> list[XY]:
    out: list[XY] = []
    for p in line:
        q = (float(p[0]), float(p[1]))
        if not out or (q[0] - out[-1][0]) ** 2 + (q[1] - out[-1][1]) ** 2 > 1e-18:
            out.append(q)
    return out


def length(line: Sequence[XY]) -> float:
    return sum(math.dist(line[i], line[i + 1]) for i in range(len(line) - 1))


def resample(line: Sequence[XY], n: int) -> list[XY]:
    """``n`` points spaced evenly along ``line`` (both ends kept)."""
    line = _pts(line)
    if n < 2 or len(line) < 2:
        return list(line)
    cum = [0.0]
    for i in range(len(line) - 1):
        cum.append(cum[-1] + math.dist(line[i], line[i + 1]))
    total = cum[-1]
    out: list[XY] = []
    k = 0
    for j in range(n):
        s = total * j / (n - 1)
        while k < len(line) - 2 and cum[k + 1] < s:
            k += 1
        seg = cum[k + 1] - cum[k]
        f = (s - cum[k]) / seg if seg > 0 else 0.0
        f = min(max(f, 0.0), 1.0)
        out.append((line[k][0] + f * (line[k + 1][0] - line[k][0]), line[k][1] + f * (line[k + 1][1] - line[k][1])))
    return out


def offset(center: Sequence[XY], d: float) -> list[XY]:
    """``center`` moved ``d`` to its left (negative: right), with mitred normals."""
    c = _pts(center)
    if len(c) < 2:
        raise ValueError("A centerline needs two points.")
    out: list[XY] = []
    for i, p in enumerate(c):
        a = c[max(i - 1, 0)]
        b = c[min(i + 1, len(c) - 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        L = math.hypot(tx, ty) or 1.0
        out.append((p[0] - ty / L * d, p[1] + tx / L * d))
    return out


def without_hooks(center: Sequence[XY], width: float) -> list[XY]:
    """``center`` without a short last leg that turns sharply (or doubles back) at either end.

    Mapped lines snapped to one another often end in one; shorter than the channel is wide, it
    can only fold the banks over."""
    c = _pts(center)
    for _ in range(2):
        while len(c) > 2:
            a, b, d = c[-1], c[-2], c[-3]
            leg = math.dist(a, b)
            along = ((a[0] - b[0]) * (b[0] - d[0]) + (a[1] - b[1]) * (b[1] - d[1])) / (leg * math.dist(b, d))
            if leg >= width or along > 0.5:
                break
            c.pop()
        c.reverse()
    return c


def banks_from_centerline(center: Sequence[Sequence[float]], width: float) -> tuple[list[XY], list[XY]]:
    """(left bank, right bank) ``width`` apart, centred on ``center`` (looking downstream)."""
    if width <= 0:
        raise ValueError("The channel width must be positive.")
    c = without_hooks(center, width)
    return offset(c, width / 2.0), offset(c, -width / 2.0)


def oriented(left: Sequence[XY], right: Sequence[XY]) -> tuple[list[XY], list[XY]]:
    """Banks drawn in opposite directions are turned to run the same way."""
    left, right = _pts(left), _pts(right)
    if len(left) >= 2 and len(right) >= 2:
        same = math.dist(left[0], right[0]) + math.dist(left[-1], right[-1])
        flip = math.dist(left[0], right[-1]) + math.dist(left[-1], right[0])
        if flip < same:
            right = right[::-1]
    return left, right


def stations(ch: Channel, along: float) -> tuple[list[XY], list[XY]]:
    """Both banks resampled to the same number of stations, about ``along`` apart.

    Station j sits the same share of the way down each bank. (Pairing each midline station
    with the bank points square across from it looked better on paper, but uneven station
    spacing along the banks made MeshKit repair, and so halve, the channel's quads.)
    """
    left, right = oriented(ch.left, ch.right)
    if len(left) < 2 or len(right) < 2:
        raise ValueError(f"Channel {ch.name or ''} needs two bank lines of two or more points.".replace("  ", " "))
    span = max(length(left), length(right))
    n = max(2, int(math.ceil(span / max(along, 1e-9))) + 1)
    return resample(left, n), resample(right, n)


def ring(left: Sequence[XY], right: Sequence[XY]) -> list[XY]:
    """The channel's outline: down the left bank, back up the right."""
    return list(left) + list(reversed(right))


def mean_width(left: Sequence[XY], right: Sequence[XY]) -> float:
    """Average distance from points along the left bank to the right bank."""
    if len(left) < 2 or len(right) < 2:
        return 0.0
    pts = resample(left, 17)[1:-1]
    return sum(dist_to_line(p[0], p[1], right) for p in pts) / len(pts)


def quad_regions(ch: Channel, *, min_size: float, max_size: float) -> dict:
    """The mesher's view of a channel: four-cornered pieces of it, and the spacings.

    A long, winding channel is cut into pieces about one and a half widths long, each a
    four-sided region with its corners at the banks: a mapped patch over a whole meander
    gives skewed cells (MeshKit then halves the spacing to repair them), one per piece stays
    square to the banks. Neighbouring pieces share their cut line, so the quads run on
    through. Returns ``{"regions": [{"ring", "corners", "along_angle"}], "h_across",
    "h_along", "across", "left", "right"}``.
    """
    rough_l, rough_r = oriented(ch.left, ch.right)
    w = mean_width(rough_l, rough_r)
    if w <= 0:
        raise ValueError("The channel's banks are on top of each other.")
    across = int(ch.across) if ch.across and ch.across > 0 else max(2, min(12, int(round(w / max(min_size, 1e-9)))))
    h_across = w / across
    h_along = min(max(2.0 * h_across, min_size), max_size)
    left, right = stations(ch, h_along)
    n = len(left)
    per = max(2, int(round(1.5 * w / h_along)))
    cuts = list(range(0, n - 1, per)) + [n - 1]
    if len(cuts) > 2 and cuts[-1] - cuts[-2] < max(1, per // 2):
        cuts.pop(-2)
    regions = []
    for a, b in zip(cuts[:-1], cuts[1:]):
        L, R = left[a : b + 1], right[a : b + 1]
        m = len(L)
        mx = (L[-1][0] + R[-1][0] - L[0][0] - R[0][0]) / 2
        my = (L[-1][1] + R[-1][1] - L[0][1] - R[0][1]) / 2
        regions.append({"ring": ring(L, R), "corners": [0, m - 1, m, 2 * m - 1], "along_angle": math.degrees(math.atan2(my, mx))})
    return {"regions": regions, "h_across": h_across, "h_along": h_along, "across": across, "left": left, "right": right}


def ring_is_simple(r: Sequence[XY]) -> bool:
    """No two non-adjacent edges of the closed ring cross (O(n²), rings are a few hundred points)."""
    n = len(r)

    def cross(a: XY, b: XY, c: XY, d: XY) -> bool:
        def o(p: XY, q: XY, s: XY) -> float:
            return (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0])

        d1, d2, d3, d4 = o(c, d, a), o(c, d, b), o(a, b, c), o(a, b, d)
        return ((d1 > 0) != (d2 > 0)) and ((d3 > 0) != (d4 > 0)) and d1 * d2 < 0 and d3 * d4 < 0

    for i in range(n):
        a, b = r[i], r[(i + 1) % n]
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if cross(a, b, r[j], r[(j + 1) % n]):
                return False
    return True


# ---------------------------------------------------------------- geometry tests
def point_in_ring(x: float, y: float, r: Sequence[XY]) -> bool:
    inside = False
    n = len(r)
    j = n - 1
    for i in range(n):
        xi, yi = r[i]
        xj, yj = r[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-300) + xi:
            inside = not inside
        j = i
    return inside


def dist_to_line(x: float, y: float, line: Sequence[XY]) -> float:
    best = math.inf
    for i in range(len(line) - 1):
        ax, ay = line[i]
        bx, by = line[i + 1]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = 0.0 if L2 <= 0 else max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / L2))
        d = math.hypot(x - (ax + t * dx), y - (ay + t * dy))
        if d < best:
            best = d
    return best


def profile(t: float, shape: str) -> float:
    """Share of the full depth at ``t`` across the channel (0 at one bank, 1 at the other)."""
    t = min(max(t, 0.0), 1.0)
    if shape == "flat":
        return 1.0 if 0.0 < t < 1.0 else 0.0
    if shape == "trapezoid":
        return min(1.0, min(t, 1.0 - t) / TRAPEZOID_SIDE)
    return 4.0 * t * (1.0 - t)


# ---------------------------------------------------------------- after meshing
@dataclass
class Applied:
    vertices: list[tuple[float, float, float]]
    triangles: list[tuple[int, int, int, float]]
    quads: list[tuple[int, int, int, int, float]]
    #: Unified cell index (triangles first, then quads) -> starting water surface.
    initial_hgl: dict[int, float]
    channel_cells: int
    lowered_vertices: int
    deepest_cut: float


def apply(
    vertices: Sequence[Sequence[float]],
    triangles: Sequence[Sequence[float]],
    quads: Sequence[Sequence[float]],
    channels: Sequence[Channel],
) -> Applied:
    """Give the channels' cells their n, cut in their beds and set their starting water.

    A cell belongs to a channel when its centroid is inside the channel's outline. A vertex
    on a bank stays at the DEM; one inside is lowered by ``depth`` times :func:`profile` of
    where it sits across the channel (its distance to each bank). Where a channel runs on to
    another's bank (:class:`Mouth`), its bed and banks are no higher than at its last row of its
    own: the DEM there may show a bank, a berm or a track that would dam it.
    """
    verts = [(float(v[0]), float(v[1]), float(v[2])) for v in vertices]
    tris = [(int(t[0]), int(t[1]), int(t[2]), float(t[3])) for t in triangles]
    qs = [(int(q[0]), int(q[1]), int(q[2]), int(q[3]), float(q[4])) for q in quads]
    if not channels:
        return Applied(verts, tris, qs, {}, 0, 0, 0.0)
    z0 = [v[2] for v in verts]
    nt = len(tris)
    cells: list[tuple[int, ...]] = [t[:3] for t in tris] + [q[:4] for q in qs]
    cx = [sum(verts[i][0] for i in c) / len(c) for c in cells]
    cy = [sum(verts[i][1] for i in c) / len(c) for c in cells]
    owner: dict[int, int] = {}
    hgl: dict[int, float] = {}
    new_z = list(z0)
    lowered = 0
    deepest = 0.0
    for k, ch in enumerate(channels):
        left, right = oriented(ch.left, ch.right)
        if len(left) < 2 or len(right) < 2:
            continue
        r = ring(left, right)
        x0 = min(p[0] for p in r)
        x1 = max(p[0] for p in r)
        y0 = min(p[1] for p in r)
        y1 = max(p[1] for p in r)
        mine = [
            i
            for i in range(len(cells))
            if i not in owner and x0 <= cx[i] <= x1 and y0 <= cy[i] <= y1 and point_in_ring(cx[i], cy[i], r)
        ]
        if not mine:
            continue
        w = mean_width(resample(left, 16), resample(right, 16))
        eps = 1e-6 * max(w, 1.0)
        vset = {v for i in mine for v in cells[i]}
        if ch.depth > 0:
            for v in vset:
                x, y = verts[v][0], verts[v][1]
                dl = dist_to_line(x, y, left)
                dr = dist_to_line(x, y, right)
                if dl <= eps or dr <= eps:
                    continue
                cut = ch.depth * profile(dl / (dl + dr), ch.shape)
                if cut > 0 and z0[v] - cut < new_z[v]:
                    new_z[v] = z0[v] - cut
                    deepest = max(deepest, cut)
        for i in mine:
            owner[i] = k
            if ch.start_full and ch.depth > 0:
                # The lowest corner: lidar flattens water, and a bank corner can sit above it.
                hgl[i] = min(z0[v] for v in cells[i])
        for m in ch.mouths:
            turn = [i for i in mine if point_in_ring(cx[i], cy[i], m.ring)]
            at = [min(vset, key=lambda v: math.dist(verts[v][:2], p)) for p in m.row]
            water = min(z0[v] for v in at)
            for v in {v for i in turn for v in cells[i]}:
                dl = dist_to_line(verts[v][0], verts[v][1], left)
                dr = dist_to_line(verts[v][0], verts[v][1], right)
                f = dl / ((dl + dr) or 1.0) * (len(at) - 1)
                j = min(int(f), len(at) - 2)
                bed = new_z[at[j]] + (f - j) * (new_z[at[j + 1]] - new_z[at[j]])
                new_z[v] = min(new_z[v], bed)
            for i in turn:
                if i in hgl:
                    hgl[i] = min(hgl[i], water)
    for v in range(len(verts)):
        if new_z[v] != z0[v]:
            lowered += 1
            verts[v] = (verts[v][0], verts[v][1], new_z[v])
    n_cells = 0
    for i, k in owner.items():
        n_cells += 1
        n = float(channels[k].mannings_n)
        if i < nt:
            a, b, c, _ = tris[i]
            tris[i] = (a, b, c, n)
        else:
            a, b, c, d, _ = qs[i - nt]
            qs[i - nt] = (a, b, c, d, n)
    return Applied(verts, tris, qs, hgl, n_cells, lowered, deepest)


def from_dict(d: dict) -> Channel:
    """A :class:`Channel` from the API's JSON: banks, or a centerline and a width."""
    left = d.get("left") or []
    right = d.get("right") or []
    center = d.get("centerline") or []
    if (not left or not right) and center:
        left, right = banks_from_centerline(center, float(d.get("width") or 0))
    shape = str(d.get("shape") or "parabolic").lower()
    if shape not in SHAPES:
        raise ValueError(f"Unknown channel shape {shape!r}: use {', '.join(SHAPES)}.")
    n = float(d.get("mannings_n") or DEFAULT_CHANNEL_N)
    if not (0.001 <= n <= 1.0):
        raise ValueError("A channel's Manning's n must be between 0.001 and 1.")
    depth = float(d.get("depth") or 0.0)
    if depth < 0:
        raise ValueError("The channel depth can't be negative.")
    return Channel(
        left=_pts(left),
        right=_pts(right),
        mannings_n=n,
        depth=depth,
        shape=shape,
        across=int(d.get("across") or 0),
        start_full=bool(d.get("start_full", True)),
        name=str(d.get("name") or ""),
        join_start=bool(d.get("join_start", True)),
        join_end=bool(d.get("join_end", True)),
        mouths=[Mouth(_pts(m["row"]), _pts(m["ring"])) for m in d.get("mouths") or [] if len(m.get("row") or []) >= 2],
    )


def clip_to(ch: Channel, inside: Callable[[float, float], bool], *, along: float) -> Optional[Channel]:
    """The longest run of paired stations whose two bank points both pass ``inside(x, y)``.

    Channels drawn past the edge of the 2D area are cut back to it. None when nothing is left.
    """
    left, right = stations(ch, along)
    best = (0, -1)
    start = None
    for i in range(len(left) + 1):
        ok = i < len(left) and inside(*left[i]) and inside(*right[i])
        if ok and start is None:
            start = i
        if not ok and start is not None:
            if i - start > best[1] - best[0] + 1:
                best = (start, i - 1)
            start = None
    a, b = best
    if b - a < 1:
        return None
    return replace(ch, left=left[a : b + 1], right=right[a : b + 1])
