"""Where one river channel runs into another: the side channel's quads end on the main channel's.

:func:`join` takes channels already cut back to the 2D area. Where a channel ends at the bank
of another (or a little short of it, or inside it), the main channel's rows of quads run on
unbroken, with rows added where the side channel's cells meet its bank, and the side channel's
last cells turn from square across it to lying along that bank. Channels that meet at a slant
are cut back until there is room for that turn, and bend toward the bank if they must. A channel drawn right across another is split
into a side channel on each bank.

Where the quads can't be made to meet (a sliver of an angle, two side channels almost
opposite one another, the very end of the main channel), the side channel stops short and
ordinary triangles fill the gap.

The bed at a join is set by :func:`river_channels.apply`: it carries the side channel's bed on
to the main channel's bank, through whatever the DEM shows between the two.

Pure Python, no NumPy or Shapely: Saturday-SWMM Online runs the same code in the page.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from typing import Any, Optional, Sequence

from app.services import river_channels as rc

XY = tuple[float, float]

#: A channel that stops short of another is run on to it over this many smallest cells (or its own width).
REACH = 3.0
#: The sharpest corner a cell may have at a join (as its sine): the first is tried first. MeshKit
#: refuses cells sharper than the triangles' smallest angle, 28 degrees.
CORNERS = (0.75, 0.5)
#: And anywhere along a channel whose rows are laid here (a slanted row on a tight bend).
SHARPEST = 0.48
#: The side channel opens onto the main one no wider than if they met at this angle.
WIDEST_MOUTH = math.sin(math.radians(40.0))


@dataclass
class Reach:
    """A channel in the area: banks as paired stations, and its cells' spacings."""

    channel: rc.Channel
    across: int
    h_along: float
    label: str = ""


@dataclass
class Meshed:
    """A channel after joining. ``rows`` (left bank to right, going downstream) when its quads are
    made here; None leaves them to the mesher."""

    channel: rc.Channel
    across: int
    h_along: float
    label: str
    source: int  # which of the channels given
    rows: Optional[list[list[XY]]] = None
    #: Was it cut back or split? (Its banks aren't the ones given.)
    changed: bool = False

    def patch(self) -> dict[str, Any]:
        """The rows as a MeshKit fixed patch: ``xy``, counter-clockwise ``quads``, ``boundary`` edges."""
        assert self.rows
        nr, nc = len(self.rows), len(self.rows[0])
        quads = [
            [i * nc + j, (i + 1) * nc + j, (i + 1) * nc + j + 1, i * nc + j + 1] for i in range(nr - 1) for j in range(nc - 1)
        ]
        # Banks may be named the wrong way round: the winding decides.
        if _area([self.rows[i][j] for i, j in ((0, 0), (1, 0), (1, 1), (0, 1))]) < 0:
            quads = [q[::-1] for q in quads]
        sides = {(a, b): None for q in quads for a, b in zip(q, q[1:] + q[:1])}
        return {
            "xy": [p for row in self.rows for p in row],
            "quads": quads,
            "boundary": [[a, b] for a, b in sides if (b, a) not in sides],
            "tag": self.label or "channel",
        }


@dataclass
class Joined:
    channels: list[Meshed]
    warnings: list[str] = field(default_factory=list)
    joins: int = 0


# ---------------------------------------------------------------- small geometry
def _lerp(a: XY, b: XY, f: float) -> XY:
    return a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])


def _unit(a: XY, b: XY) -> XY:
    d = math.dist(a, b) or 1.0
    return (b[0] - a[0]) / d, (b[1] - a[1]) / d


def _cross(u: XY, v: XY) -> float:
    return u[0] * v[1] - u[1] * v[0]


def _area(r: Sequence[XY]) -> float:
    return sum(_cross(r[k - 1], r[k]) for k in range(len(r))) / 2


def _sound(rows: Sequence[Sequence[XY]], sharpest: float) -> bool:
    """Every cell convex, all wound the same way, no corner sharper than ``sharpest`` (a sine)."""
    way = 0.0
    for r, q in zip(rows, rows[1:]):
        for j in range(len(r) - 1):
            c = (r[j], q[j], q[j + 1], r[j + 1])
            for k in range(4):
                u = c[k][0] - c[k - 1][0], c[k][1] - c[k - 1][1]
                v = c[(k + 1) % 4][0] - c[k][0], c[(k + 1) % 4][1] - c[k][1]
                s = _cross(u, v)
                way = way or s
                if s * way <= 0 or abs(s) <= sharpest * math.hypot(*u) * math.hypot(*v):
                    return False
    return True


def _eased(r: Reach) -> Optional[Reach]:
    """The channel with the bends that are too sharp for its cells rounded off a little, as little
    as makes them fit; None if it needs nothing (or nothing helps)."""
    left, right = list(r.channel.left), list(r.channel.right)
    n = min(len(left), len(right))

    def sharp() -> set[int]:
        rows = [[_lerp(a, b, j / r.across) for j in range(r.across + 1)] for a, b in zip(left, right)]
        # The way the cells wind, for one that folds over.
        way = 1.0 if _area(rc.ring(left, right)) > 0 else -1.0
        return {
            k
            for k in range(n - 1)
            if not _sound(rows[k : k + 2], SHARPEST) or _area([left[k], left[k + 1], right[k + 1], right[k]]) * way <= 0
        }

    bad = sharp()
    if not bad:
        return None
    for _ in range(100):
        middle = [_lerp(a, b, 0.5) for a, b in zip(left, right)]
        near = {i for k in bad for i in range(k - 2, k + 4) if 0 < i < n - 1}
        moved = [_lerp(p, _lerp(middle[i - 1], middle[i + 1], 0.5), 0.5) if i in near else p for i, p in enumerate(middle)]
        for i in near:
            u = _unit(moved[i - 1], moved[i + 1])
            # Square across it: a row that lies at a slant is longer than the channel is wide.
            half = abs(_cross(u, (left[i][0] - right[i][0], left[i][1] - right[i][1]))) / 2
            side = 1.0 if _cross(u, (left[i][0] - middle[i][0], left[i][1] - middle[i][1])) >= 0 else -1.0
            p, d = moved[i], half * side
            left[i], right[i] = (p[0] - d * u[1], p[1] + d * u[0]), (p[0] + d * u[1], p[1] - d * u[0])
        bad = sharp()
        if not bad:
            return replace(r, channel=replace(r.channel, left=left, right=right))
    return None


class _Line:
    """A channel's stations with places along it as decimals: 2.5 is halfway from the third to the fourth."""

    def __init__(self, r: Reach, source: int, ring: Optional[list[XY]] = None) -> None:
        self.r = r
        self.source = source
        self.left, self.right = r.channel.left, r.channel.right
        self.n = min(len(self.left), len(self.right)) - 1
        self.width = rc.mean_width(self.left, self.right)
        self.ring = ring or rc.ring(self.left, self.right)
        xs, ys = [p[0] for p in self.ring], [p[1] for p in self.ring]
        self.box = min(xs), min(ys), max(xs), max(ys)
        self.length = (rc.length(self.left) + rc.length(self.right)) / 2
        #: One station, in length.
        self.step = self.length / self.n

    def at(self, f: float, side: float) -> XY:
        """At ``f`` along and ``side`` across: 0 is the left bank, 1 the right."""
        k = min(max(int(f), 0), self.n - 1)
        a = _lerp(self.left[k], self.left[k + 1], f - k)
        b = _lerp(self.right[k], self.right[k + 1], f - k)
        return a if side == 0 else b if side == 1 else _lerp(a, b, side)

    def near(self, p: XY, d: float) -> bool:
        x0, y0, x1, y1 = self.box
        return x0 - d <= p[0] <= x1 + d and y0 - d <= p[1] <= y1 + d

    def gap(self, p: XY, most: float) -> float:
        """How far ``p`` is outside the channel (0 inside, ``most`` when further)."""
        if not self.near(p, most):
            return most
        if rc.point_in_ring(p[0], p[1], self.ring):
            return 0.0
        return min(most, rc.dist_to_line(p[0], p[1], [*self.ring, self.ring[0]]))


def _overlaps(a: _Line, b: _Line) -> bool:
    """Do the channels cover some of the same ground? Sharing an edge or an end isn't that."""
    tol = 1e-3 * min(a.width, b.width)
    if a.box[0] > b.box[2] or b.box[0] > a.box[2] or a.box[1] > b.box[3] or b.box[1] > a.box[3]:
        return False
    for one, two in ((a, b), (b, a)):
        edge = [*two.ring, two.ring[0]]
        for k in range(one.n + 1):
            # (An end lies along the other's bank where they join, and a bank can curve.)
            middle = [one.at(k, 0.5)] if 0 < k < one.n else []
            for p in (one.left[k], *middle, one.right[k]):
                if two.near(p, 0) and rc.point_in_ring(p[0], p[1], two.ring) and rc.dist_to_line(p[0], p[1], edge) > tol:
                    return True
    ra, rb = a.ring, b.ring
    for i in range(len(ra)):
        p, q = ra[i - 1], ra[i]
        if not (max(p[0], q[0]) >= b.box[0] and min(p[0], q[0]) <= b.box[2] and max(p[1], q[1]) >= b.box[1] and min(p[1], q[1]) <= b.box[3]):
            continue
        u = _unit(p, q)
        for j in range(len(rb)):
            s, t = rb[j - 1], rb[j]
            v = _unit(s, t)
            d = _cross(u, (s[0] - p[0], s[1] - p[1])), _cross(u, (t[0] - p[0], t[1] - p[1]))
            e = _cross(v, (p[0] - s[0], p[1] - s[1])), _cross(v, (q[0] - s[0], q[1] - s[1]))
            if d[0] * d[1] < 0 and e[0] * e[1] < 0 and min(map(abs, (*d, *e))) > tol:
                return True
    return False


# ---------------------------------------------------------------- finding the joins
@dataclass
class _Mouth:
    """Where a side channel opens onto a main one."""

    side: "_Piece"
    end: int  # which end of the side channel: 0 its first station, 1 its last
    main: "_Piece"
    bank: int  # of the main channel: 0 left, 1 right
    a: float  # along the main channel, a < b
    b: float
    left_first: bool  # looking out of the side channel, is its left bank at a?
    cut: float  # the side channel's own rows stop here
    added: float  # how far it was run on past where it was drawn to
    bent: bool = False  # does it curve in toward the bank?


@dataclass(eq=False)
class _Piece:
    """A channel, or what is left of one that another cuts through."""

    line: _Line
    lo: float
    hi: float
    ends: list[Optional[_Mouth]] = field(default_factory=lambda: [None, None])

    @property
    def label(self) -> str:
        return self.line.r.label

    @property
    def gone(self) -> bool:
        """Cut back until nothing was left."""
        return self.hi - self.lo < 0.05

    def span(self) -> tuple[float, float]:
        a, b = self.ends
        return (a.cut if a else self.lo), (b.cut if b else self.hi)


def _covered(s: _Line, m: _Line, lo: float, hi: float) -> list[tuple[float, float]]:
    """The stretches of ``s`` between ``lo`` and ``hi`` that touch channel ``m``."""
    n = max(2, math.ceil((hi - lo) * s.step / max(0.2 * min(m.width, s.step), 1e-9)))
    n = min(n, 4000)
    out: list[tuple[float, float]] = []
    start = last = None
    for i in range(n + 1):
        f = lo + (hi - lo) * i / n
        hit = any(m.gap(s.at(f, t), 1e-9) == 0.0 for t in (0, 0.5, 1))
        if hit:
            start, last = (f if start is None else start), f
        if start is not None and last is not None and (not hit or i == n):
            out.append((start, last))
            start = None
    return out


def _mouth(piece: _Piece, end: int, main: _Piece, min_size: float, sharpest: float) -> Optional[_Mouth]:
    """The join of one end of ``piece`` with ``main``, or None if it doesn't reach it or can't be
    turned to its bank without a corner sharper than ``sharpest``."""
    s, m = piece.line, main.line
    way = 1 if end else -1
    tip = piece.hi if end else piece.lo
    far = piece.lo if end else piece.hi
    reach = max(REACH * min_size, s.width)
    if m.gap(s.at(tip, 0.5), 1.01 * reach) > reach:
        return None
    out = tip
    while m.gap(s.at(out, 0), 1e-9) == 0.0 or m.gap(s.at(out, 1), 1e-9) == 0.0 or m.gap(s.at(out, 0.5), 1e-9) == 0.0:
        out -= 0.1 * way
        if (out - far) * way < 0.5:
            return None
    # One drawn into the other (or up to it) may need cutting back a good way to turn; one that
    # stops well short gives up little of its own line, and must be heading there.
    room = (3.0 if m.gap(s.at(tip, 0.5), 2 * s.width) <= s.width else 1.5) * max(s.width, s.r.h_along)
    f = out
    while (f - far) * way >= 1.0 and abs(f - out) * s.step <= room:
        found = _turn(piece, end, main, f, reach, min_size, sharpest)
        if found:
            if out != tip:
                found.added = 0.0  # drawn right into it
            return found
        f -= 0.25 * way
    return None


def _turn(
    piece: _Piece, end: int, main: _Piece, f: float, reach: float, min_size: float, sharpest: float
) -> Optional[_Mouth]:
    s, m = piece.line, main.line
    way = 1 if end else -1
    tip = piece.hi if end else piece.lo
    p = s.at(f, 0.5)
    u = _unit(s.at(f - 0.5 * way, 0.5), p)
    left, right = (s.at(f, 0), s.at(f, 1)) if end else (s.at(f, 1), s.at(f, 0))  # looking out of it
    w = math.dist(left, right)
    # Leave room for a cell between its last row and the bank.
    if min(m.gap(q, w + min_size) for q in (left, p, right)) < 0.3 * min(s.r.h_along, max(w, min_size)):
        return None
    ahead = reach + abs(tip - f) * s.step
    end_of_ray = p[0] + ahead * u[0], p[1] + ahead * u[1]
    spots: list[tuple[float, int, float]] = []  # distance, bank, place
    nearest: Optional[tuple[float, int, float]] = None
    for bank, line in ((0, m.left), (1, m.right)):
        for k in range(m.n):
            a, b = line[k], line[k + 1]
            ab = b[0] - a[0], b[1] - a[1]
            ap = p[0] - a[0], p[1] - a[1]
            L2 = ab[0] ** 2 + ab[1] ** 2
            t = min(1.0, max(0.0, (ap[0] * ab[0] + ap[1] * ab[1]) / L2)) if L2 else 0.0
            d = math.dist(p, _lerp(a, b, t))
            if d <= ahead and (nearest is None or d < nearest[0]):
                nearest = d, bank, k + t
            r = end_of_ray[0] - p[0], end_of_ray[1] - p[1]
            den = _cross(r, ab)
            if abs(den) > 1e-12 * ahead * math.sqrt(L2 or 1.0):
                along = _cross((a[0] - p[0], a[1] - p[1]), ab) / den
                t = _cross((a[0] - p[0], a[1] - p[1]), r) / den
                if 0 <= along <= 1 and 0 <= t <= 1:
                    spots.append((along * ahead, bank, k + t))
    spots = [min(spots)] if spots else []
    if nearest:
        to = _unit(p, m.at(nearest[2], nearest[1]))
        if m.gap(s.at(tip, 0.5), 1e-9) > 0 and not spots and u[0] * to[0] + u[1] * to[1] < 0.7:
            return None
        if u[0] * to[0] + u[1] * to[1] > 0.3:
            spots.append(nearest)
    lo, hi = main.span()
    for d, bank, at in spots:
        # The way it meets the bank, and how wide it opens there.
        k = min(int(at), m.n - 1)
        line = m.left if bank == 0 else m.right
        t = _unit(line[k], line[k + 1])
        square = abs(_cross(_unit(p, m.at(at, bank)), t))
        half = 0.5 * w / max(square, WIDEST_MOUTH) / max(math.dist(line[k], line[k + 1]), 1e-9)
        a, b = at - half, at + half
        # Beside the main channel's end (a bend drawn as two channels): flush with it.
        if lo - 2 * half <= a < lo + 0.25:
            a, b = lo, lo + 2 * half
        elif hi - 0.25 < b <= hi + 2 * half:
            a, b = hi - 2 * half, hi
        if (a < lo + 0.25 and a != lo) or (b > hi - 0.25 and b != hi):
            continue
        left_first = _cross(u, t) < 0
        found = _Mouth(piece, end, main, bank, a, b, left_first, f, max(0.0, d - abs(tip - f) * s.step))
        for found.bent in (False, True):
            if _sound(_last_rows(found), sharpest) and _clear_of(found):
                return found
    return None


def _mouth_row(j: _Mouth) -> list[XY]:
    """The points the two channels share on the main one's bank, in the order of the side one's rows."""
    n = j.side.line.r.across
    row = [j.main.line.at(j.a + (j.b - j.a) * i / n, j.bank) for i in range(n + 1)]
    # Looking out of the side channel, its rows run left to right at its last end, right to left at its first.
    return row if j.left_first == (j.end == 1) else row[::-1]


def _across(line: _Line, f: float, n: int) -> list[XY]:
    return [line.at(f, 0 if i == 0 else 1 if i == n else i / n) for i in range(n + 1)]


def _last_rows(j: _Mouth) -> list[list[XY]]:
    """From the side channel's last row of its own out to the main channel's bank."""
    s = j.side.line
    here, there = _across(s, j.cut, s.r.across), _mouth_row(j)
    furthest = max(math.dist(p, q) for p, q in zip(here, there))
    n = max(1, math.ceil(furthest / s.r.h_along - 0.05))
    if j.bent:
        # Curves that leave the last row the way the channel runs and come in to the bank
        # halfway between that and square to it.
        n = max(3, n)
        way = 0.5 if j.end else -0.5
        u = _unit(s.at(j.cut - way, 0.5), s.at(j.cut, 0.5))
        t = _unit(there[0], there[-1])
        out = -t[1], t[0]
        if out[0] * u[0] + out[1] * u[1] < 0:
            out = t[1], -t[0]
        v = _unit((0.0, 0.0), (u[0] + out[0], u[1] + out[1]))
        rows = [here]
        for i in range(1, n):
            f = i / n
            row = []
            for p, q in zip(here, there):
                d = math.dist(p, q) / 3
                k0, k1, k2, k3 = (1 - f) ** 3, 3 * f * (1 - f) ** 2, 3 * f * f * (1 - f), f**3
                row.append(tuple(k0 * p[c] + k1 * (p[c] + d * u[c]) + k2 * (q[c] - d * v[c]) + k3 * q[c] for c in (0, 1)))
            rows.append(row)
        return rows + [there]
    return [here] + [[_lerp(p, q, i / n) for p, q in zip(here, there)] for i in range(1, n)] + [there]


def _clear_of(j: _Mouth) -> bool:
    """The turn stays outside the main channel (a bend in its bank can bring it back in)."""
    m = j.main.line
    edge = [*m.ring, m.ring[0]]
    rows = _last_rows(j)
    for a, b in ((r[c], q[c]) for r, q in zip(rows, rows[1:]) for c in (0, -1)):
        for i in range(1, 8):
            p = _lerp(a, b, i / 8)
            if rc.point_in_ring(p[0], p[1], m.ring) and rc.dist_to_line(p[0], p[1], edge) > 0.02 * m.width:
                return False
    return True


# ---------------------------------------------------------------- the whole network
def _settle(mouths: list[_Mouth]) -> list[_Mouth]:
    """The joins on one main channel that can't all be had: those to leave out. Two that open
    opposite one another are lined up, so that the main channel's rows serve both."""
    out: list[_Mouth] = []
    kept: list[_Mouth] = []
    for m in sorted(mouths, key=lambda m: -m.side.line.width):
        lo, hi = m.main.span()
        ok = (m.a >= lo + 0.2 or m.a == lo) and (m.b <= hi - 0.2 or m.b == hi)
        twin = None
        for k in kept:
            if not ok:
                break
            if m.b + 0.25 < k.a or k.b + 0.25 < m.a:
                continue
            wide = max(m.b - m.a, k.b - k.a)
            if m.bank == k.bank or m.side.line.r.across != k.side.line.r.across or max(abs(m.a - k.a), abs(m.b - k.b)) > 0.5 * wide:
                ok = False
            elif twin is not None:
                ok = False
            else:
                twin = k
        if ok and twin:
            a, b = (m.a + twin.a) / 2, (m.b + twin.b) / 2
            if any(k is not twin and a < k.b + 0.25 and k.a < b + 0.25 for k in kept):
                ok = False
            else:
                m.a = twin.a = a
                m.b = twin.b = b
        (kept if ok else out).append(m)
    return out


def _rows(piece: _Piece, mouths: Sequence[_Mouth]) -> list[list[XY]]:
    """All of a channel's rows: evenly spaced, but with one wherever a side channel's cells meet it."""
    line = piece.line
    n = line.r.across
    lo, hi = piece.span()
    shared = sorted({(m.a, m.b, m.side.line.r.across) for m in mouths})
    stops = [lo]

    def fill(to: float) -> None:
        a = stops[-1]
        if to - a < 1e-9:
            return
        cells = max(1, math.ceil((to - a) * line.step / line.r.h_along - 0.05))
        stops.extend(a + (to - a) * i / cells for i in range(1, cells))
        stops.append(to)

    for a, b, k in shared:
        fill(a)
        stops.extend(a + (b - a) * i / k for i in range(1, k + 1))
    fill(hi)
    rows = [_across(line, f, n) for f in stops]
    first, last = piece.ends
    if first:
        rows = _last_rows(first)[::-1][:-1] + rows
    if last:
        rows = rows + _last_rows(last)[1:]
    return rows


def _outline(rows: Sequence[Sequence[XY]]) -> list[XY]:
    """Down the left bank, across the last row, up the right bank, back across the first."""
    return [r[0] for r in rows] + list(rows[-1][1:-1]) + [r[-1] for r in reversed(rows)] + list(rows[0][-2:0:-1])


def _channel(piece: _Piece, rows: Sequence[Sequence[XY]]) -> rc.Channel:
    opens = []
    for j in piece.ends:
        if j:
            turn = _last_rows(j)
            opens.append(rc.Mouth(row=list(turn[0]), ring=rc.ring([r[0] for r in turn], [r[-1] for r in turn])))
    return replace(piece.line.r.channel, left=[r[0] for r in rows], right=[r[-1] for r in rows], mouths=opens)


def _pieces(lines: list[_Line], end_reach: float) -> list[_Piece]:
    """The channels, split where a bigger one cuts through them; ends drawn through a channel and
    out of the far side lose the stub. Raises ValueError where two run along one another."""
    pieces = [_Piece(line, 0.0, float(line.n)) for line in lines]
    todo = [(i, j) for i in range(len(lines)) for j in range(i + 1, len(lines)) if _overlaps(lines[i], lines[j])]
    for i, j in todo:
        # The smaller gives way, unless only the bigger one ends there.
        order = sorted((i, j), key=lambda k: (lines[k].width, lines[k].length))

        def stub(k: int, o: int) -> bool:
            s, m = lines[k], lines[o]
            c = _covered(s, m, 0.0, float(s.n))
            short = 1.5 * max(s.width, s.r.h_along) / s.step
            return bool(c) and (c[0][0] < short or c[-1][1] > s.n - short)

        small, big = order
        if not stub(small, big) and stub(big, small):
            small, big = big, small
        s, m = lines[small], lines[big]
        longest = 3.0 * (s.width + m.width) + end_reach
        short = 1.5 * max(s.width, s.r.h_along) / s.step
        for p in [p for p in pieces if p.line is s]:
            cover = _covered(s, m, p.lo, p.hi)
            if any((b - a) * s.step > longest for a, b in cover):
                one, two = sorted((small, big), reverse=True)
                raise ValueError(f"{lines[one].r.label} overlaps {lines[two].r.label}. Channels can't run along one another.")
            if not cover:
                continue
            pieces.remove(p)
            at = p.lo
            # Each piece runs a little way into the channel, where its join (or its cut) starts from.
            for a, b in [*cover, (p.hi, p.hi)]:
                if a - at > short:
                    pieces.append(_Piece(s, at, min(a + 0.02, p.hi)))
                at = max(at, b - 0.02)
    return pieces


def _solve(
    pieces: list[_Piece], banned: set[tuple[int, int, int]], min_size: float, longest: float
) -> tuple[list[_Mouth], dict[int, list[list[XY]]]]:
    """Every join that can be made by quads, and the rows of the channels that take part. Joins
    that don't work out go into ``banned`` (side channel, its end, main channel) and it tries again."""
    index = {id(p): i for i, p in enumerate(pieces)}
    fits = [not p.gone and p.line.width / p.line.r.across <= longest for p in pieces]
    # The narrowest first: of two that end at one another, it's the side channel.
    order = sorted(range(len(pieces)), key=lambda i: pieces[i].line.width)
    while True:
        for p in pieces:
            p.ends = [None, None]
        for i in order:
            p = pieces[i]
            for e in (0, 1):
                for sharpest in CORNERS:
                    tried = [
                        _mouth(p, e, m, min_size, sharpest)
                        for k, m in enumerate(pieces)
                        if fits[i] and fits[k] and m.line.source != p.line.source and (i, e, k) not in banned
                        # Two ends that meet: neither is the other's bank.
                        and not any(x and x.main is p for x in m.ends)
                    ]
                    p.ends[e] = min((j for j in tried if j), key=lambda j: j.added, default=None)
                    if p.ends[e]:
                        break
        made = [j for p in pieces for j in p.ends if j]
        bad = [j for m in pieces for j in _settle([j for j in made if j.main is m])]
        for p in pieces:
            lo, hi = p.span()
            if hi - lo < 0.5:
                bad += [j for j in p.ends if j]
        rows: dict[int, list[list[XY]]] = {}
        if not bad:
            for i, p in enumerate(pieces):
                on, own = [j for j in made if j.main is p], [j for j in p.ends if j]
                if on or own:
                    rows[i] = _rows(p, on)
                    if not _sound(rows[i], SHARPEST):
                        bad += [j for j in own if not _sound(_last_rows(j), SHARPEST)] or own + on
        if not bad:
            for i in rows:
                bad += _on_a_third(pieces[i], rows[i], pieces, made)
        if not bad:
            return made, rows
        banned |= {(index[id(j.side)], j.end, index[id(j.main)]) for j in bad}


def _on_a_third(p: _Piece, rows: list[list[XY]], pieces: Sequence[_Piece], made: Sequence[_Mouth]) -> list[_Mouth]:
    """The channel's joins, if running it on to them puts it on some other channel."""
    own = [j for j in p.ends if j]
    if not own:
        return []
    shape = _Line(replace(p.line.r, channel=_channel(p, rows)), p.line.source, _outline(rows))
    mine = [j.main for j in own] + [j.side for j in made if j.main is p]
    for o in pieces:
        if o is not p and not o.gone and not any(o is m for m in mine) and _overlaps(shape, _cut_line(o)) and not _overlaps(_cut_line(p), _cut_line(o)):
            return own
    return []


def _cut_back(pieces: Sequence[_Piece], gap: float) -> list[tuple[int, int]]:
    """Cut every end that lies in another channel without being joined to it back until it is
    ``gap`` clear. Returns those ends: (which piece, 0 or 1)."""

    def in_(p: _Piece, e: int, o: _Piece) -> bool:
        return any(o.line.gap(p.line.at(p.hi if e else p.lo, t), 1e-9) == 0.0 for t in (0, 0.5, 1))

    cut = []
    for i, p in enumerate(pieces):
        if p.gone:
            continue
        s = p.line
        others = [o for o in pieces if not o.gone and o.line.source != s.source and _overlaps(_cut_line(p), _cut_line(o))]
        for e in (0, 1):
            if p.ends[e] or p.gone:
                continue
            # Of two whose ends overlap, the narrower gives way.
            at = [
                o
                for o in others
                if in_(p, e, o) and not (any(in_(o, k, p) for k in (0, 1)) and (s.width, s.length, s.source) > (o.line.width, o.line.length, o.line.source))
            ]
            if not at:
                continue
            way = 1 if e else -1
            f, far = (p.hi, p.lo) if e else (p.lo, p.hi)
            while (f - far) * way > 0 and any(o.line.gap(s.at(f, t), gap) < gap for o in at for t in (0, 0.5, 1)):
                f -= 0.1 * way
            if e:
                p.hi = max(f, p.lo)
            else:
                p.lo = min(f, p.hi)
            cut.append((i, e))
    return cut


def join(reaches: Sequence[Reach], *, min_size: float, max_size: float, gap: float) -> Joined:
    """Run side channels' quads into the main channels they meet.

    ``gap`` is how far a channel that can't be joined stays from the other, for the triangles
    between; so does one whose own end isn't to be joined (``join_start`` / ``join_end``).
    Raises ValueError when two channels run along one another.
    """
    # MeshKit refuses quads made here that are larger than the largest cell.
    longest = 0.9 * max_size
    eased = [_eased(r) for r in reaches]
    lines = [_Line(replace(e or r, h_along=min(r.h_along, longest)), i) for i, (r, e) in enumerate(zip(reaches, eased))]
    pieces = _pieces(lines, REACH * min_size)
    # The ends to keep apart: a channel's own, not those where another cuts through it.
    apart = {
        (i, e)
        for i, p in enumerate(pieces)
        for e in (0, 1)
        if not (p.line.r.channel.join_end if e else p.line.r.channel.join_start)
        and not any(q.line is p.line and (q.lo > p.lo if e else q.lo < p.lo) for q in pieces)
    }
    banned = {(i, e, k) for i, e in apart for k in range(len(pieces))}
    warnings: list[str] = []
    short: list[str] = []
    while True:
        made, rows = _solve(pieces, banned, min_size, longest)
        # What couldn't be joined and overlaps is cut back (which can move the joins on it).
        cut = _cut_back(pieces, gap)
        short += [pieces[i].label for i, e in cut if (i, e) not in apart]
        if not cut:
            break

    out: list[Meshed] = []
    for i, p in enumerate(pieces):
        r = p.line.r
        if i in rows:
            out.append(Meshed(_channel(p, rows[i]), r.across, r.h_along, r.label, p.line.source, rows[i], True))
        elif p.lo > 0 or p.hi < p.line.n:
            if (p.hi - p.lo) * p.line.step < max(min_size, 0.5 * p.line.width):
                if not any(q.line is p.line and q is not p and not q.gone for q in pieces):
                    warnings.append(f"{p.label} runs too close beside another channel to be meshed apart from it, and was left out.")
                    short = [n for n in short if n != p.label]
                continue
            cut = _cut_line(p)
            out.append(Meshed(replace(r.channel, left=cut.left, right=cut.right), r.across, r.h_along, r.label, p.line.source, None, True))
        elif eased[p.line.source]:
            rows_ = [_across(p.line, float(k), r.across) for k in range(p.line.n + 1)]
            out.append(Meshed(r.channel, r.across, r.h_along, r.label, p.line.source, rows_, True))
        else:
            out.append(Meshed(r.channel, r.across, r.h_along, r.label, p.line.source))
    _touching(out)
    out.sort(key=lambda m: m.source)

    shapes = [_Line(Reach(m.channel, m.across, m.h_along, m.label), m.source, _outline(m.rows) if m.rows else None) for m in out]
    for i, a in enumerate(shapes):
        for b in shapes[i + 1 :]:
            if a.source != b.source and _overlaps(a, b):
                raise ValueError(f"{b.r.label} overlaps {a.r.label}. Channels can't overlap.")
    for j in made:
        if j.added > 0.5 * min_size:
            warnings.append(f"{j.side.label} stops short of {j.main.label}; it was run on {j.added:,.0f} to its bank, its bed level with its end.")
    if short:
        names = ", ".join(dict.fromkeys(short))
        warnings.append(f"Couldn't join by quads where it meets another channel, so triangles fill the gap: {names}.")
    coarse = list(dict.fromkeys(p.label for p in pieces if short and p.line.width / p.line.r.across > longest))
    if coarse:
        warnings.append(f"Cells across these channels are wider than nine tenths of the largest cell, so none can join them by quads: {', '.join(coarse)}. Use more cells across, or a larger largest cell.")
    return Joined(out, warnings, len(made))


def _cut_line(p: _Piece) -> _Line:
    """What is left of a channel's own stations."""
    lo, hi = p.lo, p.hi
    if lo <= 0 and hi >= p.line.n:
        return p.line
    n = max(1, round(hi - lo))
    at = [lo + (hi - lo) * i / n for i in range(n + 1)]
    ch = replace(p.line.r.channel, left=[p.line.at(f, 0) for f in at], right=[p.line.at(f, 1) for f in at])
    return _Line(replace(p.line.r, channel=ch), p.line.source)


def _touching(out: list[Meshed]) -> None:
    """A channel that runs end to end with one whose quads were made here gets its own made here
    too: along the edge they share, both must have the same points."""
    def corners(ch: rc.Channel) -> list[XY]:
        return [ch.left[0], ch.left[-1], ch.right[0], ch.right[-1]]

    while True:
        ends = [p for m in out if m.rows for p in corners(m.channel)]
        more = [
            m for m in out if m.rows is None and any(math.dist(p, q) < 1e-6 * m.h_along for p in corners(m.channel) for q in ends)
        ]
        for m in more:
            line = _Line(Reach(m.channel, m.across, m.h_along, m.label), m.source)
            m.rows = [_across(line, float(k), m.across) for k in range(line.n + 1)]
        if not more:
            return
