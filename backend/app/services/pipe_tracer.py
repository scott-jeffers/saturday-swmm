"""
Particles in the pipe network, for spill tracking (see particle_tracer.py).

A particle in a link moves along it at the link's saved velocity, in the
direction of its flow. At a node it leaves by one of the ways water is leaving
the node at that moment, picked in proportion to the flow: down a link, up
onto the 2D surface where the node overflows into a mesh cell, or out of the
model at an outfall. An outfall that discharges onto the mesh (a culvert's
outlet on a 2D creek) puts the particle back on the surface instead. A node holding water (a storage unit, or a flooded
junction) is treated as fully mixed: the particle waits there an exponential
time with mean volume ÷ outflow.

With spreading on, a particle in a link also takes a random step along it,
for longitudinal (Taylor) dispersion D = 10.1·r·u* (Fischer et al. 1979, pipe
flow) with u* ≈ 0.05·|V|, i.e. D ≈ 0.25·depth·|V| using the link's full
depth. That is the pipe value; natural channels spread more.

This part is Saturday-SWMM's own; the surface part is Caleb Buahin's method.
The pipe results are SWMM's report-step averages blended linearly in time, so
a particle's time in a pipe is only as good as the report step is short.

Everything is SI: metres, seconds, m³/s.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import numpy as np

MIN_SPEED = 0.01  # m/s: a link carrying flow at a reported speed below this still moves particles
TAYLOR = 0.25  # D = TAYLOR · full depth · |V|  (10.1 · r · 0.05 |V| with r = depth / 2)


@dataclass
class PipeFrame:
    """Saved pipe results at one report time (or a blend of two)."""

    flow: np.ndarray  # (L,) m³/s, positive from → to
    speed: np.ndarray  # (L,) m/s, magnitude
    volume: np.ndarray  # (N,) m³ held at each node

    def blend(self, other: "PipeFrame", theta: float) -> "PipeFrame":
        return PipeFrame(
            self.flow + theta * (other.flow - self.flow),
            self.speed + theta * (other.speed - self.speed),
            self.volume + theta * (other.volume - self.volume),
        )


@dataclass
class PipeNetwork:
    node_ids: list[str]
    link_ids: list[str]
    link_from: np.ndarray  # (L,) node index
    link_to: np.ndarray  # (L,) node index
    length: np.ndarray  # (L,) m; 0 for pumps, orifices, weirs and outlets (passed at once)
    outfall: np.ndarray  # (N,) bool
    node_xy: np.ndarray  # (N, 2) m
    link_paths: list[np.ndarray]  # per link, (k, 2) m from its from-node to its to-node
    # Node ↔ mesh: the cells each node exchanges water with, and the nodes each cell drains to.
    node_cells: dict[int, np.ndarray] = field(default_factory=dict)
    cell_nodes: dict[int, np.ndarray] = field(default_factory=dict)
    depth: Optional[np.ndarray] = None  # (L,) m, full depth of each link, for dispersion

    def __post_init__(self) -> None:
        self.link_from = np.asarray(self.link_from, dtype=np.int64)
        self.link_to = np.asarray(self.link_to, dtype=np.int64)
        self.length = np.asarray(self.length, dtype=np.float64)
        self.outfall = np.asarray(self.outfall, dtype=bool)
        n = len(self.node_ids)
        incident: list[list[int]] = [[] for _ in range(n)]
        for li, (a, b) in enumerate(zip(self.link_from.tolist(), self.link_to.tolist())):
            incident[a].append(li)
            if b != a:
                incident[b].append(li)
        self.incident = [np.asarray(x, dtype=np.int64) for x in incident]
        # Cumulative lengths along each display path, to place a particle by its distance.
        self._cum = []
        for path in self.link_paths:
            seg = np.hypot(*np.diff(path, axis=0).T) if len(path) > 1 else np.zeros(0)
            self._cum.append(np.concatenate([[0.0], np.cumsum(seg)]))

    def point_along(self, link: int, frac: float) -> np.ndarray:
        path, cum = self.link_paths[link], self._cum[link]
        if len(path) < 2 or cum[-1] <= 0:
            return path[0] if len(path) else self.node_xy[self.link_from[link]]
        d = min(max(frac, 0.0), 1.0) * cum[-1]
        i = int(np.clip(np.searchsorted(cum, d, side="right") - 1, 0, len(path) - 2))
        f = (d - cum[i]) / (cum[i + 1] - cum[i]) if cum[i + 1] > cum[i] else 0.0
        return path[i] + f * (path[i + 1] - path[i])


@dataclass
class PipeStepResult:
    outfall: np.ndarray  # particle indices that left through an outfall
    surfaced: np.ndarray  # particle indices that came up onto the mesh
    cells: np.ndarray  # the cell each surfaced into
    where: np.ndarray  # (k, 2) m, a point in that cell


class PipeWalker:
    """Pipe positions of every particle: a link and the distance along it, or a node."""

    def __init__(self, net: PipeNetwork, n: int, rng: np.random.Generator, disperse: bool = False) -> None:
        self.net = net
        self.rng = rng
        self.disperse = disperse and net.depth is not None
        self.link = np.full(n, -1, dtype=np.int64)
        self.node = np.full(n, -1, dtype=np.int64)
        self.s = np.zeros(n)
        # Whether the particle reached its node down a link: only then does an outfall take it out
        # of the model. One put at an outfall (released there, or drained in from the surface)
        # follows the flow, inland when the tide pushes back up the pipe.
        self.arrived = np.zeros(n, dtype=bool)
        self.outfall_counts: dict[int, int] = {}
        self._mesh_xy: Optional[np.ndarray] = None  # (nt, 3, 2) for placing surfaced particles

    def attach_mesh(self, corners: np.ndarray) -> None:
        self._mesh_xy = corners

    # ---- placing ----

    def place_at_node(self, idx: np.ndarray, node: int) -> None:
        self.arrived[idx] = False
        self.link[idx] = -1
        self.node[idx] = node
        self.s[idx] = 0.0

    def place_at_nodes(self, idx: np.ndarray, nodes: np.ndarray) -> None:
        self.arrived[idx] = False
        self.link[idx] = -1
        self.node[idx] = nodes
        self.s[idx] = 0.0

    def node_for_cells(self, cells: np.ndarray) -> np.ndarray:
        """The node each cell drains into, or -1 (picked at random when a cell has several)."""
        out = np.full(len(cells), -1, dtype=np.int64)
        for i, c in enumerate(cells.tolist()):
            cand = self.net.cell_nodes.get(int(c))
            if cand is not None and len(cand):
                out[i] = cand[0] if len(cand) == 1 else cand[self.rng.integers(len(cand))]
        return out

    def positions(self, idx: np.ndarray) -> np.ndarray:
        out = np.empty((len(idx), 2))
        for j, i in enumerate(idx.tolist()):
            li = int(self.link[i])
            if li >= 0:
                L = self.net.length[li]
                out[j] = self.net.point_along(li, self.s[i] / L if L > 0 else 0.5)
            else:
                out[j] = self.net.node_xy[self.node[i]]
        return out

    # ---- moving ----

    def _random_point_in(self, cell: int) -> np.ndarray:
        if self._mesh_xy is None:
            raise RuntimeError("attach_mesh() first")
        a, b, c = self._mesh_xy[cell]
        u, v = self.rng.random(2)
        r = np.sqrt(u)
        return a * (1 - r) + b * (r * (1 - v)) + c * (r * v)

    def advance(self, idx: np.ndarray, duration: np.ndarray, pf: PipeFrame, up: np.ndarray) -> PipeStepResult:
        """Move particles ``idx`` for their own ``duration`` (s) on the pipe results ``pf``.

        ``up`` is the flow (m³/s) coming up out of the pipes onto each mesh cell."""
        net = self.net
        q = pf.flow
        v = np.sign(q) * np.maximum(np.abs(pf.speed), np.where(np.abs(q) > 1e-9, MIN_SPEED, 0.0))
        outfall: list[int] = []
        surfaced: list[int] = []
        cells: list[int] = []
        where: list[np.ndarray] = []
        for i, rem in zip(idx.tolist(), duration.tolist()):
            li0 = int(self.link[i])
            if self.disperse and rem > 0 and li0 >= 0 and v[li0] != 0 and net.depth[li0] > 0:  # type: ignore[index]
                # The random step along the pipe, once per step, as more (or less) time carried by the flow.
                a = abs(float(v[li0]))
                sigma = np.sqrt(2.0 * TAYLOR * float(net.depth[li0]) * a * rem)  # type: ignore[index]
                rem = max(0.0, rem + float(self.rng.standard_normal()) * sigma / a)
            for _ in range(10_000):
                if self.link[i] < 0 and net.outfall[self.node[i]] and self.arrived[i]:
                    nd = int(self.node[i])
                    onto = net.node_cells.get(nd)
                    if onto is not None and len(onto):
                        # An outfall onto the 2D surface (a culvert's end, a storm outfall on the
                        # creek): the water goes on across the mesh, and the particle with it.
                        w = np.maximum(up[onto], 0.0)
                        pick = self.rng.random() * float(w.sum())
                        j = int(np.searchsorted(np.cumsum(w), pick, side="right")) if w.sum() > 0 else int(self.rng.integers(len(onto)))
                        cell = int(onto[min(j, len(onto) - 1)])
                        surfaced.append(i)
                        cells.append(cell)
                        where.append(self._random_point_in(cell))
                        self.link[i] = -1
                        self.node[i] = -1
                        break
                    outfall.append(i)
                    self.outfall_counts[nd] = self.outfall_counts.get(nd, 0) + 1
                    break
                if rem <= 1e-9:
                    break
                li = int(self.link[i])
                if li >= 0:
                    L = net.length[li]
                    vi = v[li]
                    if L <= 0:  # a pump, orifice, weir or outlet: through at once, with the flow
                        if q[li] == 0:
                            rem = 0.0
                            break
                        self.node[i] = net.link_to[li] if q[li] > 0 else net.link_from[li]
                        self.link[i] = -1
                        self.arrived[i] = True
                        continue
                    if vi == 0:
                        rem = 0.0
                        break
                    s_new = self.s[i] + vi * rem
                    if 0.0 < s_new < L:
                        self.s[i] = s_new
                        rem = 0.0
                        break
                    end = L if vi > 0 else 0.0
                    rem -= (end - self.s[i]) / vi
                    self.node[i] = net.link_to[li] if vi > 0 else net.link_from[li]
                    self.link[i] = -1
                    self.arrived[i] = True
                    continue
                # At a node.
                nd = int(self.node[i])
                inc = net.incident[nd]
                leaving = np.where(net.link_from[inc] == nd, q[inc], -q[inc])
                leaving = np.maximum(leaving, 0.0)
                deliver = net.node_cells.get(nd)
                up_q = np.maximum(up[deliver], 0.0) if deliver is not None and len(deliver) else np.zeros(0)
                total = float(leaving.sum() + up_q.sum())
                if total <= 1e-9:
                    if net.outfall[nd]:  # nothing goes inland: out to sea
                        self.arrived[i] = True
                        continue
                    rem = 0.0  # nothing leaves: it waits here
                    break
                vol = float(pf.volume[nd])
                if vol > 1e-6:
                    wait = self.rng.exponential(vol / total)
                    if wait >= rem:
                        rem = 0.0
                        break
                    rem -= wait
                pick = self.rng.random() * total
                if pick < leaving.sum():
                    j = int(np.searchsorted(np.cumsum(leaving), pick, side="right"))
                    li = int(inc[min(j, len(inc) - 1)])
                    self.link[i] = li
                    self.s[i] = 0.0 if net.link_from[li] == nd else net.length[li]
                    continue
                assert deliver is not None
                j = int(np.searchsorted(np.cumsum(up_q), pick - leaving.sum(), side="right"))
                cell = int(deliver[min(j, len(deliver) - 1)])
                surfaced.append(i)
                cells.append(cell)
                where.append(self._random_point_in(cell))
                self.link[i] = -1
                self.node[i] = -1
                break
        return PipeStepResult(
            outfall=np.asarray(outfall, dtype=np.int64),
            surfaced=np.asarray(surfaced, dtype=np.int64),
            cells=np.asarray(cells, dtype=np.int64),
            where=np.asarray(where, dtype=np.float64).reshape(-1, 2),
        )
