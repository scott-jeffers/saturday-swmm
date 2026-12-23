"""Run the corner test models (OpenSWMM 6 with 2D) and print where the water leaves. usage: run.py [--read] a.inp ..."""
import re, sys, time
import h5py, numpy as np

read = "--read" in sys.argv
for inp in [a for a in sys.argv[1:] if a != "--read"]:
    tag = inp[:-4]
    if not read:
        from openswmm.engine import Solver
        t = time.time(); s = Solver(inp, tag + ".rpt", tag + ".out"); s.run(); s.close(); took = time.time() - t
    else:
        took = 0
    sec, rows = "", {}
    for line in open(inp):
        line = line.strip()
        if line.startswith("["):
            sec = line.strip("[]"); rows[sec] = []
        elif line and not line.startswith(";"):
            rows[sec].append(line.split())
    xy = np.array([[float(v) for v in r[:2]] for r in rows["2D_VERTICES"]])
    cells = [[int(v) for v in r[:3]] for r in rows.get("2D_TRIANGLES", [])] + [[int(v) for v in r[:4]] for r in rows["2D_QUADS"]]
    h = h5py.File(tag + ".2d.h5", "r")
    f = np.array(h["Mesh2_edge_flux"][-6:]).mean(0) * 35.3147
    out = dict(E=0.0, W=0.0, N=0.0, S=0.0)
    for r in rows["2D_BOUNDARY_CONDITIONS"]:
        c, e = int(r[0]), int(r[1]); v = cells[c]; n = len(v)
        x, y = xy[[v[(e + 1) % n], v[(e + 2) % n]]].mean(0)
        side = "E" if x > 299 else "W" if x < -299 else "N" if y > 299 else "S"
        out[side] += f[c, e]
    tot = sum(out.values())
    mb = {k: float(np.array(h["mass_balance_2d/" + k]).ravel()[-1]) * 35.3147 for k in ("outfall_in", "boundary_out", "final_storage")}
    side = out["N"] / (out["N"] + out["E"])
    head = np.array(h["Mesh2_face_head"][-1]) / 0.3048
    dep = np.array(h["Mesh2_face_depth"][-1]) / 0.3048
    # water level (and depth) at the last step: main gutter upstream and downstream, side gutter, 15 ft behind the curbs
    spots = {"up": (-120, 14), "down": (120, 14), "side": (10, 120), "lawnW": (-120, 33), "lawnE": (120, 33), "lawnN": (29, 120)}
    got = []
    for k, (px, py) in spots.items():
        for i, c in enumerate(cells):
            p = xy[c]; q = np.roll(p, -1, 0)
            if ((q[:, 0] - p[:, 0]) * (py - p[:, 1]) - (q[:, 1] - p[:, 1]) * (px - p[:, 0]) >= -1e-9).all():
                got.append(f"{k} {head[i]:.2f}/{dep[i]:.2f}")
                break
    err = re.findall(r"(ERROR.*|WARNING.*)", open(tag + ".rpt", errors="replace").read())[:3]
    print(tag, "cells", len(cells), "run %.0f s" % took, "total %.2f cfs" % tot, " ".join(f"{k} {v / tot:.3f}" for k, v in out.items()),
          "side/(side+main) %.3f" % side, "volume in %.0f out %.0f stored %.0f ft3" % tuple(mb.values()), "| level/depth ft:", ", ".join(got), err)
