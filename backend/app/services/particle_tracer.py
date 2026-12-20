"""
Particle tracking on saved OpenSWMM 2D results: a spill released on the mesh,
carried by the saved flow and spread by random-walk dispersion.

Ported to NumPy from Caleb Buahin's Particle Tracking for SWMMVis
(HydroCouple/openswmm.gui, ``src/output/particletracesolver.cpp`` and
``particletracerun.cpp``, GPL-3.0-or-later). The method is his:

* Discharge inside a triangle is the RT0 (Raviart-Thomas) reconstruction of the
  cell's outward edge fluxes (``Mesh2_edge_flux``), so every edge's normal flux
  is reproduced exactly and a closed wall can't be crossed by advection.
* Depth and G = h·D are linear inside a triangle from area-weighted wet vertex
  values, so velocity q/h is continuous and the Itô drift (1/h)·div G is exact.
* A step is Itô-Euler with midpoint advection,
  X' = X + (u(X_mid) + drift)·dt + B·ξ with B·Bᵀ = 2·D·dt, sub-stepped by a
  Courant limit (0.25 of the triangle's smallest altitude) and a diffusion limit.
* The displacement walks triangle to triangle: a wet neighbour carries on, a
  dry neighbour or closed edge reflects it, an open edge with outflow lets the
  particle leave the model.

Differences from the original: every particle steps together as NumPy arrays
(one Courant sub-step per pass, each particle with its own step length), the
random numbers come from one seeded NumPy generator, the hydraulics are
re-blended at least every ``max_step`` seconds, and the dispersion choices are
none, constant and Elder. Quadrilateral cells (river channels) are tracked as two
triangles each (:class:`CellSplit`): the quad's four edge fluxes stay exact and
the flow across the diagonal is whatever keeps each half's share of the storage.

Everything here is SI: metres, seconds, m³/s, in the results file's frame.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable, Optional

import numpy as np

GRAVITY = 9.80665
STILL_SPEED = 1e-6  # m/s: below this the dispersion tensor is isotropic
MAX_REFLECTIONS = 8

# Particle states (also the wire format's codes).
PENDING = 0
ACTIVE = 1
STRANDED = 2  # on a dry cell; waits there until it rewets
EXITED_EDGE = 3  # left through an open boundary edge with outflow
EXITED_1D = 4  # drained into the coupled pipe network
UNPLACED = 5  # released off the mesh
IN_PIPES = 6  # in the pipe network (a link or a node)
EXITED_OUTFALL = 7  # left the pipes through an outfall


# ---------------------------------------------------------------------------
# Mesh
# ---------------------------------------------------------------------------


@dataclass
class TracerMesh:
    """Triangles of the results file. Edge e of a triangle is opposite corner e."""

    xy: np.ndarray  # (nv, 2) vertex coordinates, m
    tri: np.ndarray  # (nt, 3) vertex indices
    area: np.ndarray = field(init=False)  # (nt,) m²
    min_alt: np.ndarray = field(init=False)  # (nt,) smallest altitude, m
    nbr: np.ndarray = field(init=False)  # (nt, 3) triangle across edge e, -1 on the boundary
    entry: np.ndarray = field(init=False)  # (nt, 3) that neighbour's local index of the shared edge
    det: np.ndarray = field(init=False)  # (nt,) signed 2·area
    grad: np.ndarray = field(init=False)  # (nt, 3, 2) gradients of the barycentric weights, 1/m
    manning_n: Optional[np.ndarray] = None  # (nt,) for Elder dispersion
    split: Optional["CellSplit"] = None  # how a mixed mesh's cells became these triangles

    def __post_init__(self) -> None:
        xy = np.asarray(self.xy, dtype=np.float64)
        tri = np.asarray(self.tri, dtype=np.int64)
        if tri.ndim != 2 or tri.shape[1] != 3:
            raise ValueError("particle tracking needs a triangle mesh")
        if tri.size and (tri.min() < 0 or tri.max() >= len(xy)):
            raise ValueError("a triangle names a vertex that isn't in the mesh")
        self.xy, self.tri = xy, tri
        a, b, c = xy[tri[:, 0]], xy[tri[:, 1]], xy[tri[:, 2]]
        ab, ac = b - a, c - a
        det = ab[:, 0] * ac[:, 1] - ab[:, 1] * ac[:, 0]
        if np.any(~np.isfinite(det)) or np.any(np.abs(det) < 1e-20):
            raise ValueError("the mesh has a degenerate triangle")
        self.det = det
        self.area = np.abs(det) * 0.5
        longest = np.maximum.reduce(
            [np.hypot(*(b - a).T), np.hypot(*(c - b).T), np.hypot(*(a - c).T)]
        )
        self.min_alt = np.abs(det) / longest
        g1 = np.stack([ac[:, 1] / det, -ac[:, 0] / det], axis=1)
        g2 = np.stack([-ab[:, 1] / det, ab[:, 0] / det], axis=1)
        self.grad = np.stack([-g1 - g2, g1, g2], axis=1)
        self._build_neighbours()
        self._build_vertex_incidence()

    @property
    def triangle_count(self) -> int:
        return int(len(self.tri))

    def _build_neighbours(self) -> None:
        nt = len(self.tri)
        p = self.tri[:, [1, 2, 0]]  # edge e joins corners e+1 and e+2
        q = self.tri[:, [2, 0, 1]]
        lo = np.minimum(p, q).ravel()
        hi = np.maximum(p, q).ravel()
        key = lo * (int(self.tri.max()) + 1 if nt else 1) + hi
        order = np.argsort(key, kind="stable")
        ks = key[order]
        same = np.flatnonzero(ks[1:] == ks[:-1])
        nbr = np.full(nt * 3, -1, dtype=np.int64)
        entry = np.full(nt * 3, -1, dtype=np.int64)
        i, j = order[same], order[same + 1]
        nbr[i], nbr[j] = j // 3, i // 3
        entry[i], entry[j] = j % 3, i % 3
        self.nbr = nbr.reshape(nt, 3)
        self.entry = entry.reshape(nt, 3)

    def _build_vertex_incidence(self) -> None:
        self._v_idx = self.tri.ravel()
        self._t_idx = np.repeat(np.arange(len(self.tri)), 3)
        # For the cell-mean RT0 velocity: centroid minus each corner, x and y.
        P = self.xy[self.tri]
        cp = P.mean(axis=1)[:, None, :] - P
        self._cpx = np.ascontiguousarray(cp[:, :, 0])
        self._cpy = np.ascontiguousarray(cp[:, :, 1])

    def weights(self, t: np.ndarray, p: np.ndarray) -> np.ndarray:
        """Barycentric weights (n, 3) of points p (n, 2) in triangles t (negative outside)."""
        a = self.xy[self.tri[t, 0]]
        ab = self.xy[self.tri[t, 1]] - a
        ac = self.xy[self.tri[t, 2]] - a
        d = self.det[t]
        ap = p - a
        v = (ap[:, 0] * ac[:, 1] - ap[:, 1] * ac[:, 0]) / d
        w = (ab[:, 0] * ap[:, 1] - ab[:, 1] * ap[:, 0]) / d
        return np.stack([1 - v - w, v, w], axis=1)

    def locate(self, p: np.ndarray) -> np.ndarray:
        """Triangle containing each point (n, 2), or -1. Brute force in blocks; for release points."""
        p = np.atleast_2d(np.asarray(p, dtype=np.float64))
        out = np.full(len(p), -1, dtype=np.int64)
        lo = np.minimum.reduce([self.xy[self.tri[:, k]] for k in range(3)])
        hi = np.maximum.reduce([self.xy[self.tri[:, k]] for k in range(3)])
        for i, pt in enumerate(p):
            cand = np.flatnonzero(np.all((lo <= pt + 1e-9) & (hi >= pt - 1e-9), axis=1))
            if not len(cand):
                continue
            w = self.weights(cand, np.repeat(pt[None, :], len(cand), axis=0))
            inside = cand[np.min(w, axis=1) >= -1e-12]
            if len(inside):
                out[i] = inside[0]
        return out

    def vertex_mean_on(
        self, v_idx: np.ndarray, values: np.ndarray, weight: np.ndarray, wv: Optional[np.ndarray] = None
    ) -> tuple[np.ndarray, np.ndarray]:
        """vertex_mean with weight 0 off some cells: ``v_idx`` is those cells' corners
        (``tri[cells].ravel()``), ``values`` (n,) or (n, k) and ``weight`` (n,) are on those
        cells only. Sums in the same order as vertex_mean, so the result is the same.
        Also returns the per-vertex weight sums, to reuse."""
        nv = len(self.xy)
        if wv is None:
            wv = np.bincount(v_idx, weights=np.repeat(weight, 3), minlength=nv)
        pos = wv > 0
        if values.ndim == 1:
            s = np.bincount(v_idx, weights=np.repeat(values * weight, 3), minlength=nv)
            return np.divide(s, wv, out=np.zeros(s.shape), where=pos), wv
        k = values.shape[1]
        # All k columns in one pass: bin v·k + column.
        idx = (v_idx[:, None] * k + np.arange(k)).ravel()
        s = np.bincount(idx, weights=np.repeat(values * weight[:, None], 3, axis=0).ravel(), minlength=nv * k).reshape(nv, k)
        return np.divide(s, wv[:, None], out=np.zeros(s.shape), where=pos[:, None]), wv

    def vertex_mean(self, values: np.ndarray, weight: np.ndarray) -> np.ndarray:
        """Per-vertex weighted mean of per-triangle values (nt,) or (nt, k); 0 where the weight is 0."""
        wv = np.bincount(self._v_idx, weights=weight[self._t_idx], minlength=len(self.xy))
        if values.ndim == 1:
            s = np.bincount(self._v_idx, weights=(values * weight)[self._t_idx], minlength=len(self.xy))
            return np.divide(s, wv, out=np.zeros_like(s), where=wv > 0)
        out = np.zeros((len(self.xy), values.shape[1]))
        for k in range(values.shape[1]):
            s = np.bincount(self._v_idx, weights=(values[:, k] * weight)[self._t_idx], minlength=len(self.xy))
            out[:, k] = np.divide(s, wv, out=np.zeros_like(s), where=wv > 0)
        return out


class CellSplit:
    """A mixed mesh's cells as triangles: every triangle cell, then each quad (a, b, c, d) as
    (a, b, c) and (a, c, d), the order the map draws them in (twod_mesh_service.display_split).

    OpenSWMM numbers a cell's edges k = (v[k+1], v[k+2]); for a triangle that is the side
    opposite corner k, as :class:`TracerMesh` wants. Per-cell values go to both halves;
    a quad's edge fluxes go to the half that owns each side, and the diagonal carries
    the flux that gives each half its share (by area) of the quad's net outflow."""

    def __init__(self, nodes: np.ndarray, nv: Optional[np.ndarray], xy: np.ndarray) -> None:
        nodes = np.asarray(nodes, dtype=np.int64)
        if nodes.ndim != 2 or nodes.shape[1] not in (3, 4):
            raise ValueError("particle tracking needs triangle or quadrilateral cells")
        if nv is None:
            nv = np.full(len(nodes), nodes.shape[1], dtype=np.int64)
        nv = np.asarray(nv, dtype=np.int64)
        if np.any((nv != 3) & (nv != 4)):
            raise ValueError("particle tracking needs triangle or quadrilateral cells")
        self.cell_count = len(nodes)
        self.tri_cells = np.flatnonzero(nv == 3)
        self.quad_cells = np.flatnonzero(nv == 4)
        q = nodes[self.quad_cells] if len(self.quad_cells) else np.zeros((0, 4), dtype=np.int64)
        self.tri = nodes[self.tri_cells, :3]
        nq = len(q)
        # Halves interleaved: quad j -> rows nt + 2j and nt + 2j + 1.
        nt = len(self.tri_cells)
        if nq:
            halves = np.empty((2 * nq, 3), dtype=np.int64)
            halves[0::2] = q[:, [0, 1, 2]]
            halves[1::2] = q[:, [0, 2, 3]]
            self.tri = np.concatenate([nodes[self.tri_cells, :3], halves])
        self.cell_of = np.concatenate([self.tri_cells, np.repeat(self.quad_cells, 2)])
        self.quads = len(self.quad_cells) > 0
        self._nt = nt
        if nq:
            P = np.asarray(xy, dtype=np.float64)[q]

            def area(a, b, c):
                return 0.5 * np.abs((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0]))

            a1 = area(P[:, 0], P[:, 1], P[:, 2])
            a2 = area(P[:, 0], P[:, 2], P[:, 3])
            self._share = a1 / np.maximum(a1 + a2, 1e-30)

    @property
    def triangle_count(self) -> int:
        return int(len(self.tri))

    def per_cell(self, values: np.ndarray) -> np.ndarray:
        """A per-cell value (depth, rate per area) on every triangle."""
        return np.asarray(values)[self.cell_of]

    def flux(self, f: np.ndarray) -> np.ndarray:
        """Outward edge fluxes (cells, 3 or 4) as the triangles' (triangles, 3)."""
        f = np.asarray(f, dtype=np.float64)
        out = np.empty((self.triangle_count, 3))
        out[: self._nt] = f[self.tri_cells, :3]
        if self.quads:
            fq = f[self.quad_cells, :4]
            fq = np.where(np.isfinite(fq), fq, 0.0)
            d = self._share * fq.sum(axis=1) - (fq[:, 0] + fq[:, 3])
            # (a, b, c): edge 0 = b-c (quad edge 0), 1 = c-a (diagonal), 2 = a-b (quad edge 3).
            out[self._nt :: 2] = np.stack([fq[:, 0], d, fq[:, 3]], axis=1)
            # (a, c, d): edge 0 = c-d (quad edge 1), 1 = d-a (quad edge 2), 2 = a-c (diagonal).
            out[self._nt + 1 :: 2] = np.stack([fq[:, 1], fq[:, 2], -d], axis=1)
        return out


# ---------------------------------------------------------------------------
# Hydraulic field at one instant
# ---------------------------------------------------------------------------


@dataclass
class Dispersion:
    """How particles spread. ``elder``: D_L = 5.93·u*·h, D_T = 0.15·u*·h with u* from Manning's n."""

    kind: str = "elder"  # none | constant | elder
    longitudinal: float = 0.0  # m²/s, constant
    transverse: float = 0.0  # m²/s, constant
    elder_longitudinal: float = 5.93
    elder_transverse: float = 0.15


class TracerField:
    """Hydraulics blended linearly between two saved frames, with the dispersion tensor."""

    def __init__(self, mesh: TracerMesh, dry_depth: float, dispersion: Dispersion) -> None:
        self.mesh = mesh
        self.dry_depth = dry_depth
        self.dispersion = dispersion
        nt = mesh.triangle_count
        self.depth = np.zeros(nt)
        self.wet = np.zeros(nt, dtype=bool)
        self.flux = np.zeros((nt, 3))
        self.coupling = np.zeros(nt)
        self.v_depth = np.zeros(len(mesh.xy))
        self.v_g = np.zeros((len(mesh.xy), 3))  # xx, xy, yy
        self.max_d = np.zeros(nt)

    def set(
        self,
        depth_a: np.ndarray,
        depth_b: np.ndarray,
        flux_a: np.ndarray,
        flux_b: np.ndarray,
        theta: float,
        coupling_a: Optional[np.ndarray] = None,
        coupling_b: Optional[np.ndarray] = None,
    ) -> None:
        m = self.mesh
        h = depth_a + theta * (depth_b - depth_a)
        h = np.where(np.isfinite(h), h, 0.0)
        fl = flux_a + theta * (flux_b - flux_a)
        fl = np.where(np.isfinite(fl), fl, 0.0)
        self.depth = h
        self.wet = h > self.dry_depth
        self.flux = np.where(self.wet[:, None], fl, 0.0)
        if coupling_a is not None and coupling_b is not None:
            c = coupling_a + theta * (coupling_b - coupling_a)
            self.coupling = np.where(np.isfinite(c), c, 0.0)
        else:
            self.coupling = np.zeros_like(h)

        # Everything below is zero off the wet cells (their weight is 0), so it is
        # worked out on the wet cells only: a flood usually wets a fraction of the mesh.
        cells = np.flatnonzero(self.wet)
        if len(cells) == len(h):
            cells = slice(None)  # all wet: views, not copies
        hw = h[cells]
        area_w = m.area[cells]
        tw = m.tri[cells]
        v_idx = tw.ravel()
        self.v_depth, wv = m.vertex_mean_on(v_idx, hw, area_w)

        d = self.dispersion
        if d.kind == "none":
            self.v_g[:] = 0.0
            self.max_d[:] = 0.0
            return
        # Cell-mean velocity from the RT0 discharge at the centroid.
        a = fl[cells] / (2 * area_w)[:, None]
        cpx, cpy = m._cpx[cells], m._cpy[cells]
        u = np.empty((len(hw), 2))
        u[:, 0] = a[:, 0] * cpx[:, 0] + a[:, 1] * cpx[:, 1] + a[:, 2] * cpx[:, 2]
        u[:, 1] = a[:, 0] * cpy[:, 0] + a[:, 1] * cpy[:, 1] + a[:, 2] * cpy[:, 2]
        hs = np.maximum(hw, self.dry_depth if self.dry_depth > 0 else 1e-6)
        u /= hs[:, None]
        speed = np.hypot(u[:, 0], u[:, 1])
        if d.kind == "constant":
            dl = np.full_like(hw, d.longitudinal)
            dt = np.full_like(hw, d.transverse)
        else:  # elder
            n = m.manning_n[cells] if m.manning_n is not None else np.full_like(hw, 0.03)
            shear = np.sqrt(GRAVITY) * n * speed / np.power(hs, 1 / 6)
            dl = d.elder_longitudinal * shear * hs
            dt = d.elder_transverse * shear * hs
        dl = np.where(np.isfinite(dl), np.maximum(dl, 0), 0.0)
        dt = np.where(np.isfinite(dt), np.maximum(dt, 0), 0.0)
        moving = speed >= STILL_SPEED
        ux = np.where(moving, u[:, 0] / np.where(moving, speed, 1), 0.0)
        uy = np.where(moving, u[:, 1] / np.where(moving, speed, 1), 0.0)
        delta = np.where(moving, dl - dt, 0.0)
        G = np.stack([dt + delta * ux * ux, delta * ux * uy, dt + delta * uy * uy], axis=1) * hw[:, None]
        self.v_g, _ = m.vertex_mean_on(v_idx, G, area_w, wv)
        floor = self.dry_depth if self.dry_depth > 0 else 1e-6
        vd = np.maximum(self.v_depth, floor)
        gxx, gxy, gyy = self.v_g[:, 0], self.v_g[:, 1], self.v_g[:, 2]
        mean, half = (gxx + gyy) * 0.5, (gxx - gyy) * 0.5
        eig_v = (mean + np.sqrt(half * half + gxy * gxy)) / vd
        corner = np.maximum(np.maximum(eig_v[tw[:, 0]], eig_v[tw[:, 1]]), eig_v[tw[:, 2]])
        self.max_d = np.zeros(len(h))
        self.max_d[cells] = np.maximum(np.maximum(dl, dt), corner)

    # --- point queries (vectorized over particles) ---

    def point_depth(self, t: np.ndarray, w: np.ndarray) -> np.ndarray:
        h = np.einsum("nk,nk->n", self.v_depth[self.mesh.tri[t]], w)
        return np.maximum(h, self.dry_depth if self.dry_depth > 0 else 1e-6)

    def velocity(self, t: np.ndarray, w: np.ndarray) -> np.ndarray:
        """q/h at barycentric w; zero in a dry triangle."""
        m = self.mesh
        V = m.xy[m.tri[t]]  # (n, 3, 2)
        p = np.einsum("nk,nkd->nd", w, V)
        q = np.einsum("nk,nkd->nd", self.flux[t] / (2 * m.area[t])[:, None], p[:, None, :] - V)
        u = q / self.point_depth(t, w)[:, None]
        u[~self.wet[t]] = 0.0
        return u

    def tensor(self, t: np.ndarray, w: np.ndarray) -> np.ndarray:
        g = np.einsum("nk,nkc->nc", w, self.v_g[self.mesh.tri[t]])
        D = g / self.point_depth(t, w)[:, None]
        D[:, 0] = np.maximum(D[:, 0], 0)
        D[:, 2] = np.maximum(D[:, 2], 0)
        D[~self.wet[t]] = 0.0
        return D

    def drift(self, t: np.ndarray, w: np.ndarray) -> np.ndarray:
        """(1/h)·div G, m/s."""
        g = self.v_g[self.mesh.tri[t]]  # (n, 3, 3)
        gr = self.mesh.grad[t]  # (n, 3, 2)
        dx = np.einsum("nk,nk->n", g[:, :, 0], gr[:, :, 0]) + np.einsum("nk,nk->n", g[:, :, 1], gr[:, :, 1])
        dy = np.einsum("nk,nk->n", g[:, :, 1], gr[:, :, 0]) + np.einsum("nk,nk->n", g[:, :, 2], gr[:, :, 1])
        a = np.stack([dx, dy], axis=1) / self.point_depth(t, w)[:, None]
        a[~self.wet[t]] = 0.0
        return a


# ---------------------------------------------------------------------------
# Moving particles
# ---------------------------------------------------------------------------


def walk(mesh: TracerMesh, fld: TracerField, t: np.ndarray, x: np.ndarray, d: np.ndarray):
    """Move points x by displacement d across triangles.

    Returns (t, x, exited, held, exit_tri, exit_edge). Inputs aren't modified."""
    t = t.copy()
    x = x.copy()
    d = d.copy()
    n = len(t)
    exited = np.zeros(n, dtype=bool)
    held = np.zeros(n, dtype=bool)
    exit_tri = np.full(n, -1, dtype=np.int64)
    exit_edge = np.full(n, -1, dtype=np.int64)
    from_edge = np.full(n, -1, dtype=np.int64)
    reflections = np.zeros(n, dtype=np.int64)
    live = np.flatnonzero(np.hypot(d[:, 0], d[:, 1]) > 0)
    for _ in range(100_000):
        if not len(live):
            break
        tl, xl, dl = t[live], x[live], d[live]
        w0 = mesh.weights(tl, xl)
        w1 = mesh.weights(tl, xl + dl)
        dw = w1 - w0
        cross = (dw < 0) & (w1 < 0)
        cross[np.arange(len(live)), np.maximum(from_edge[live], 0)] &= from_edge[live] < 0
        s = np.where(cross, np.clip(w0 / np.where(cross, -dw, 1), 0, 1), np.inf)
        edge = np.argmin(s, axis=1)
        s_min = s[np.arange(len(live)), edge]
        none = ~np.isfinite(s_min)
        # No edge crossed: the move ends inside this triangle.
        x[live[none]] = xl[none] + dl[none]
        hitting = ~none
        if not np.any(hitting):
            break
        idx = live[hitting]
        e = edge[hitting]
        sm = s_min[hitting][:, None]
        hit = xl[hitting] + dl[hitting] * sm
        rest = dl[hitting] * (1 - sm)
        tt = t[idx]
        nb = mesh.nbr[tt, e]
        open_ = nb >= 0
        open_[open_] = fld.wet[nb[open_]]
        # Into a wet neighbour.
        go = idx[open_]
        t[go] = nb[open_]
        x[go] = hit[open_]
        d[go] = rest[open_]
        from_edge[go] = mesh.entry[tt[open_], e[open_]]
        # Out through an open boundary edge carrying outflow.
        out = (~open_) & (nb < 0) & (fld.flux[tt, e] > 0)
        oi = idx[out]
        exited[oi] = True
        x[oi] = hit[out]
        exit_tri[oi] = tt[out]
        exit_edge[oi] = e[out]
        # Otherwise reflect off the wall or the dry neighbour.
        ref = (~open_) & ~out
        ri = idx[ref]
        reflections[ri] += 1
        over = reflections[ri] > MAX_REFLECTIONS
        held[ri[over]] = True
        x[ri[over]] = hit[ref][over]
        keep = ~over
        rk = ri[keep]
        if len(rk):
            er = e[ref][keep]
            trr = tt[ref][keep]
            pa = mesh.xy[mesh.tri[trr, (er + 1) % 3]]
            pb = mesh.xy[mesh.tri[trr, (er + 2) % 3]]
            tang = pb - pa
            tang /= np.hypot(tang[:, 0], tang[:, 1])[:, None]
            nrm = np.stack([-tang[:, 1], tang[:, 0]], axis=1)
            r = rest[ref][keep]
            r = r - nrm * (2 * np.einsum("nd,nd->n", r, nrm))[:, None]
            x[rk] = hit[ref][keep]
            d[rk] = r
            from_edge[rk] = er
        live = np.concatenate([go, rk])
    return t, x, exited, held, exit_tri, exit_edge


def transport(
    mesh: TracerMesh,
    fld: TracerField,
    t: np.ndarray,
    x: np.ndarray,
    duration: np.ndarray,
    rng: np.random.Generator,
    courant: float = 0.25,
    diffusion_number: float = 0.1,
    max_passes: int = 100_000,
):
    """Advance particles for their own durations (s). Returns (t, x, exited, held, exit_tri, exit_edge)."""
    t = t.copy()
    x = x.copy()
    n = len(t)
    exited = np.zeros(n, dtype=bool)
    held = np.zeros(n, dtype=bool)
    exit_tri = np.full(n, -1, dtype=np.int64)
    exit_edge = np.full(n, -1, dtype=np.int64)
    remaining = duration.astype(np.float64).copy()
    disperse = fld.dispersion.kind != "none"
    for _ in range(max_passes):
        live = np.flatnonzero((remaining > 0) & ~exited & ~held)
        if not len(live):
            break
        tl, xl = t[live], x[live]
        w = mesh.weights(tl, xl)
        u = fld.velocity(tl, w)
        a = fld.drift(tl, w) if disperse else np.zeros_like(u)
        speed = np.hypot(*(u + a).T)
        max_d = fld.max_d[tl]
        still = (speed <= 0) & (max_d <= 0)
        remaining[live[still]] = 0
        mv = ~still
        if not np.any(mv):
            break
        live, tl, xl, w, u, a, speed, max_d = live[mv], tl[mv], xl[mv], w[mv], u[mv], a[mv], speed[mv], max_d[mv]
        alt = mesh.min_alt[tl]
        sub = remaining[live].copy()
        sub = np.where(speed > 0, np.minimum(sub, courant * alt / np.where(speed > 0, speed, 1)), sub)
        sub = np.where(max_d > 0, np.minimum(sub, diffusion_number * alt * alt / (2 * np.where(max_d > 0, max_d, 1))), sub)
        wm = mesh.weights(tl, xl + (u + a) * (sub * 0.5)[:, None])
        inside = wm.min(axis=1) >= 0
        if np.any(inside):
            u[inside] = fld.velocity(tl[inside], wm[inside])
        disp = (u + a) * sub[:, None]
        if disperse:
            D = fld.tensor(tl, w)
            b11 = np.sqrt(2 * D[:, 0] * sub)
            b21 = np.divide(2 * D[:, 1] * sub, b11, out=np.zeros_like(b11), where=b11 > 0)
            b22 = np.sqrt(np.maximum(0, 2 * D[:, 2] * sub - b21 * b21))
            xi = rng.standard_normal((len(live), 2))
            spread = max_d > 0
            disp[:, 0] += np.where(spread, b11 * xi[:, 0], 0)
            disp[:, 1] += np.where(spread, b21 * xi[:, 0] + b22 * xi[:, 1], 0)
        nt, nx, ex, hd, et, ee = walk(mesh, fld, tl, xl, disp)
        t[live], x[live] = nt, nx
        exited[live] |= ex
        held[live] |= hd
        exit_tri[live[ex]] = et[ex]
        exit_edge[live[ex]] = ee[ex]
        remaining[live] -= sub
    held |= remaining > 1e-9
    return t, x, exited, held, exit_tri, exit_edge


# ---------------------------------------------------------------------------
# A whole run
# ---------------------------------------------------------------------------


@dataclass
class Release:
    """Where and when the spill goes in. Points are released evenly, in turn."""

    points: np.ndarray  # (k, 2) m; ignored when ``node`` is set
    start: float = 0.0  # s after the first results frame
    duration: float = 0.0  # s; 0 = all at once
    particles: int = 1000
    node: Optional[int] = None  # release into this pipe-network node instead of on the surface


@dataclass
class TraceSettings:
    dry_depth: float = 0.001
    dispersion: Dispersion = field(default_factory=Dispersion)
    max_step: float = 60.0  # s: re-blend the hydraulics at least this often
    seed: int = 1


@dataclass
class TraceResult:
    times: np.ndarray  # (F,) s after the first frame
    tri: np.ndarray  # (F, N) triangle of each particle, -1 when not on the surface
    pos: np.ndarray  # (F, N, 2) m
    state: np.ndarray  # (F, N) state codes
    released_at: np.ndarray  # (N,) s
    held_warnings: int = 0
    unplaced: int = 0
    edge_exits: dict = field(default_factory=dict)  # (tri, edge) -> particles
    pipe_pos: Optional[np.ndarray] = None  # (F, N, 2) m along the pipes, NaN elsewhere
    outfall_exits: dict = field(default_factory=dict)  # node -> particles


FrameReader = Callable[[int], tuple[np.ndarray, np.ndarray, Optional[np.ndarray]]]


def run_trace(
    mesh: TracerMesh,
    times: np.ndarray,
    frame: FrameReader,
    release: Release,
    settings: TraceSettings,
    progress: Optional[Callable[[float], None]] = None,
    network: Optional["PipeNetwork"] = None,
    pipe_frame: Optional[Callable[[int], "PipeFrame"]] = None,
) -> TraceResult:
    """Track particles through the saved frames.

    ``frame(k)`` returns (depth (nt,), edge flux (nt, 3) outward m³/s, coupling (nt,) m/s or None).
    With a ``network`` and ``pipe_frame(k)``, particles that drain off the surface go into the
    pipes, ride them, and come back up where manholes overflow onto the mesh."""
    from app.services.pipe_tracer import PipeWalker

    times = np.asarray(times, dtype=np.float64)
    if len(times) < 2:
        raise ValueError("particle tracking needs at least two saved 2D frames")
    pts = np.atleast_2d(np.asarray(release.points, dtype=np.float64))
    n = int(release.particles)
    if n <= 0 or (release.node is None and not len(pts)):
        raise ValueError("nothing to release")
    if release.node is not None and network is None:
        raise ValueError("releasing into a manhole needs the pipe results")
    rng = np.random.default_rng(settings.seed)
    k = np.arange(n)
    release_time = release.start + (
        release.duration * (k + 0.5) / n if release.duration > 0 else np.zeros(n)
    )
    state = np.full(n, PENDING, dtype=np.uint8)
    tri = np.full(n, -1, dtype=np.int64)
    if release.node is None:
        home = mesh.locate(pts)
        src = k % len(pts)
        pos = pts[src].copy()
        unplaced = home[src] < 0
        state[unplaced] = UNPLACED
    else:
        home = np.zeros(0, dtype=np.int64)
        src = np.zeros(n, dtype=np.int64)
        pos = np.full((n, 2), np.nan)
        unplaced = np.zeros(n, dtype=bool)
    pipes = PipeWalker(network, n, rng, disperse=settings.dispersion.kind != "none") if network is not None else None
    if pipes is not None:
        pipes.attach_mesh(mesh.xy[mesh.tri])
    use_pipes = pipes is not None and pipe_frame is not None

    F = len(times)
    out_tri = np.full((F, n), -1, dtype=np.int32)
    out_pos = np.full((F, n, 2), np.nan, dtype=np.float64)
    out_state = np.zeros((F, n), dtype=np.uint8)
    out_pipe = np.full((F, n, 2), np.nan, dtype=np.float64) if use_pipes else None
    fld = TracerField(mesh, settings.dry_depth, settings.dispersion)
    held_warnings = 0
    edge_exits: dict[tuple[int, int], int] = {}
    cell_area = mesh.area

    def record(fi: int) -> None:
        on = (state == ACTIVE) | (state == STRANDED)
        out_tri[fi, on] = tri[on]
        out_pos[fi, on] = pos[on]
        out_state[fi] = state
        if out_pipe is not None and pipes is not None:
            ip = np.flatnonzero(state == IN_PIPES)
            if len(ip):
                out_pipe[fi, ip] = pipes.positions(ip)

    def births(t0: float, t1: float) -> None:
        due = (state == PENDING) & (release_time < t1)
        if not np.any(due):
            return
        if release.node is not None and pipes is not None:
            idx = np.flatnonzero(due)
            pipes.place_at_node(idx, int(release.node))
            state[idx] = IN_PIPES
            return
        tri[due] = home[src[due]]
        state[due] = np.where(fld.wet[tri[due]], ACTIVE, STRANDED)

    def surface(idx: np.ndarray, cells: np.ndarray, where: np.ndarray) -> None:
        """Particles coming up out of the pipes onto these cells at these points."""
        tri[idx] = cells
        pos[idx] = where
        state[idx] = np.where(fld.wet[cells], ACTIVE, STRANDED)

    da, fa, ca = frame(0)
    pa = pipe_frame(0) if use_pipes else None
    fld.set(da, da, fa, fa, 0.0, ca, ca)
    births(0.0, 1e-9)  # released at the very start
    record(0)
    for fi in range(F - 1):
        db, fb, cb = frame(fi + 1)
        pb = pipe_frame(fi + 1) if use_pipes else None
        t_a, t_b = times[fi] - times[0], times[fi + 1] - times[0]
        span = t_b - t_a
        steps = max(1, int(np.ceil(span / settings.max_step))) if settings.max_step > 0 else 1
        dt = span / steps
        for s in range(steps):
            t0 = t_a + s * dt
            t1 = t_b if s + 1 == steps else t0 + dt
            theta = ((t0 + t1) * 0.5 - t_a) / span if span > 0 else 0.0
            fld.set(da, db, fa, fb, theta, ca, cb)
            births(t0, t1)
            # Stranding and rewetting on this step's field.
            act = (state == ACTIVE) | (state == STRANDED)
            idx = np.flatnonzero(act)
            wet_here = fld.wet[tri[idx]]
            state[idx] = np.where(wet_here, ACTIVE, STRANDED)
            mv = idx[wet_here]
            if len(mv):
                dur = t1 - np.maximum(t0, release_time[mv])
                nt_, nx_, ex, hd, et, ee = transport(mesh, fld, tri[mv], pos[mv], dur, rng)
                tri[mv], pos[mv] = nt_, nx_
                held_warnings += int(hd.sum())
                gone = mv[ex]
                state[gone] = EXITED_EDGE
                for a_, b_ in zip(et[ex].tolist(), ee[ex].tolist()):
                    edge_exits[(a_, b_)] = edge_exits.get((a_, b_), 0) + 1
                # Water draining into the pipes takes particles with it.
                still = mv[~ex]
                sink = fld.coupling[tri[still]]
                draining = sink < 0
                if np.any(draining):
                    di = still[draining]
                    h = np.maximum(fld.depth[tri[di]], settings.dry_depth)
                    lived = t1 - np.maximum(t0, release_time[di])
                    p_remove = 1 - np.exp(-(-sink[draining]) * lived / h)
                    taken = di[rng.random(len(di)) < p_remove]
                    if use_pipes and pipes is not None and len(taken):
                        inlet = pipes.node_for_cells(tri[taken])
                        known = inlet >= 0
                        pipes.place_at_nodes(taken[known], inlet[known])
                        state[taken[known]] = IN_PIPES
                        state[taken[~known]] = EXITED_1D
                    else:
                        state[taken] = EXITED_1D
            # The pipes, on this step's blend of the saved pipe results.
            if use_pipes and pipes is not None and pa is not None and pb is not None:
                ip = np.flatnonzero(state == IN_PIPES)
                if len(ip):
                    pf = pa.blend(pb, theta)
                    up = np.maximum(fld.coupling, 0.0) * cell_area  # m³/s out of manholes onto each cell
                    dur = t1 - np.maximum(t0, release_time[ip])
                    out = pipes.advance(ip, dur, pf, up)
                    state[out.outfall] = EXITED_OUTFALL
                    if len(out.surfaced):
                        surface(out.surfaced, out.cells, out.where)
        da, fa, ca = db, fb, cb
        pa = pb
        record(fi + 1)
        if progress:
            progress((fi + 1) / (F - 1))
    return TraceResult(
        times=times - times[0],
        tri=out_tri,
        pos=out_pos,
        state=out_state,
        released_at=release_time,
        held_warnings=held_warnings,
        unplaced=int(unplaced.sum()),
        edge_exits=edge_exits,
        pipe_pos=out_pipe,
        outfall_exits=pipes.outfall_counts if pipes is not None else {},
    )
