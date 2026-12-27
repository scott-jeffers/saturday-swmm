"""Draw the overview pictures of the browser viewer's example models from their .inp files.

Run from anywhere: python scripts/make_example_thumbs.py (writes frontend/public/examples/thumbs/*.svg)."""
import re, sys, pathlib
EX = pathlib.Path(__file__).resolve().parent.parent / "frontend" / "public" / "examples"
OUT = EX / "thumbs"
W, H, PAD = 320, 180, 12

def sections(text):
    cur = None; out = {}
    for ln in text.splitlines():
        s = ln.strip()
        if not s or s.startswith(";"): continue
        m = re.match(r"\[(.+)\]", s)
        if m: cur = m.group(1).upper(); out.setdefault(cur, []); continue
        if cur: out[cur].append(s.split())
    return out

def draw(inp, name, flood=False):
    if not inp.exists():  # some examples (Bellinge) are only built at deploy time
        print(name, "skipped: no", inp.name); return
    sec = sections(inp.read_text(errors="replace"))
    xy = {r[0]: (float(r[1]), float(r[2])) for r in sec.get("COORDINATES", []) if len(r) >= 3}
    polys = {}
    for r in sec.get("POLYGONS", []):
        if len(r) >= 3: polys.setdefault(r[0], []).append((float(r[1]), float(r[2])))
    links = []
    for s in ("CONDUITS", "PUMPS", "ORIFICES", "WEIRS", "OUTLETS"):
        links += [(r[1], r[2]) for r in sec.get(s, []) if len(r) >= 3]
    outfalls = {r[0] for r in sec.get("OUTFALLS", [])}
    storage = {r[0] for r in sec.get("STORAGE", [])}
    pts = list(xy.values()) + [p for ps in polys.values() for p in ps]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    sc = min((W - 2 * PAD) / max(x1 - x0, 1e-9), (H - 2 * PAD) / max(y1 - y0, 1e-9))
    ox = (W - (x1 - x0) * sc) / 2; oy = (H - (y1 - y0) * sc) / 2
    nd = 0 if len(xy) > 300 else 1
    T = lambda p: (round(ox + (p[0] - x0) * sc, nd), round(H - (oy + (p[1] - y0) * sc), nd))
    big = len(links) > 200
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">']
    o.append(f'<rect width="{W}" height="{H}" fill="#eef2f5"/>')
    if flood:
        # A 2D surface mesh under the network: a light triangle grid.
        o.append('<defs><pattern id="m" width="10" height="8.66" patternUnits="userSpaceOnUse"><path d="M0 0H10L5 8.66Z M5 8.66H15 M-5 8.66H5" fill="none" stroke="#93c5fd" stroke-width="0.5"/></pattern></defs>')
        o.append(f'<rect width="{W}" height="{H}" fill="#e0efff"/><rect width="{W}" height="{H}" fill="url(#m)"/>')
    o.append(f'<g fill="#{"8fc9a3" if not flood else "7fb4e0"}" fill-opacity="{0.4 if big else 0.45}" stroke="#{"4f9d6e" if not flood else "3b82c4"}" stroke-opacity="0.45" stroke-width="0.5">')
    for ps in polys.values():
        q = list(dict.fromkeys(map(T, ps)))
        if len(q) < 3: continue
        d = " ".join(f"{a:g},{b:g}" for a, b in q)
        o.append(f'<polygon points="{d}"/>')
    o.append("</g>")
    lw = 0.9 if big else 2.2
    segs = []
    for a, b in links:
        if a in xy and b in xy:
            (p, q), (r, s) = T(xy[a]), T(xy[b])
            segs.append(f"M{p:g} {q:g}L{r:g} {s:g}")
    o.append(f'<path d="{"".join(segs)}" stroke="#2563eb" stroke-width="{lw}" stroke-linecap="round" fill="none"/>')
    if not big:
        for n, p in xy.items():
            if n in outfalls or n in storage: continue
            a, b = T(p); o.append(f'<circle cx="{a}" cy="{b}" r="2.6" fill="#2563eb" stroke="#fff" stroke-width="1"/>')
    for n in storage:
        if n in xy:
            a, b = T(xy[n]); o.append(f'<rect x="{a-3}" y="{b-3}" width="6" height="6" fill="#f59e0b" stroke="#fff" stroke-width="0.8"/>')
    for n in outfalls:
        if n in xy:
            a, b = T(xy[n]); o.append(f'<path d="M{a} {b-4.5} L{a+4.5} {b+3.5} L{a-4.5} {b+3.5} Z" fill="#dc2626" stroke="#fff" stroke-width="0.8"/>')
    o.append("</svg>")
    (OUT / f"{name}.svg").write_text("".join(o))
    print(name, len(links), "links", len(polys), "subs")

FLOOD_BANDS = ((0.05, 0.3, "#93c5fd"), (0.3, 0.6, "#60a5fa"), (0.6, 1.0, "#2563eb"), (1.0, 99, "#1e3a8a"))
# Peak depths in a tidal river (m): shallows at the banks to the Delaware's shipping channel.
RIVER_BANDS = ((0.05, 2.0, "#7dd3fc"), (2.0, 5.0, "#38bdf8"), (5.0, 10.0, "#0284c7"), (10.0, 99, "#075985"))
# Shallowest depth to the water table (ft): dark where it reaches the ground, as on the map.
GW_DEPTH_BANDS = ((-1, 0.25, "#1e3a8a"), (0.25, 1.5, "#1d4ed8"), (1.5, 4.0, "#38bdf8"), (4.0, 99, "#bae6fd"))
# Peak share of a released pollutant (log scale, as on the map): a part in a million to undiluted.
WQ_BANDS = ((1e-6, 1e-4, "#0030ff"), (1e-4, 1e-3, "#00b0ff"), (1e-3, 1e-2, "#30e8b0"), (1e-2, 1e-1, "#d8f030"), (1e-1, 99, "#ff9000"))

def draw_flood(ss2d, inp, name, extra=None, bands=FLOOD_BANDS, triangles=False, peak="min", spill=None):
    """Peak flood depths (or an extra variable's envelope) from a viewer 2D package, over the network, cropped to the mesh.
    ``spill``: a saved spill's path prefix; every cell its particles reach is marked on top."""
    if not ss2d.exists():
        print(name, "skipped: no", ss2d.name); return
    import gzip, json, struct
    import numpy as np
    b = gzip.open(ss2d).read()
    n = struct.unpack("<I", b[8:12])[0]
    h = json.loads(b[12:12 + n]); off = 12 + n; off += (-off) % 8
    nv, nt = h["vertex_count"], h["triangle_count"]
    v = np.frombuffer(b, "<f8", nv * 2, off).reshape(-1, 2); off += nv * 16
    t = np.frombuffer(b, "<u4", nt * 3, off).reshape(-1, 3); off += nt * 12
    env = np.frombuffer(b, "<f4", nt, off)
    if extra:  # version 3: skip depths and velocities, then find the variable's envelope
        npd = h["period_count"]; off += nt * 4 + nt * npd * 6; off += (-off) % 4
        for x in h.get("extra", []):
            if x["id"] == extra: env = np.frombuffer(b, "<f4", nt, off); break
            off += nt * 4 * (1 + npd)
        else: raise SystemExit(f"{ss2d.name}: no {extra}")
    c = v[t].mean(axis=1)
    x0, y0 = v.min(axis=0); x1, y1 = v.max(axis=0)
    sc = min((W - 2 * PAD) / (x1 - x0), (H - 2 * PAD) / (y1 - y0))
    ox = (W - (x1 - x0) * sc) / 2; oy = (H - (y1 - y0) * sc) / 2
    T = lambda p: (round(ox + (p[0] - x0) * sc, 1), round(H - (oy + (p[1] - y0) * sc), 1))
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">', f'<rect width="{W}" height="{H}" fill="#eef2f5"/>']
    # The mesh outline, then depth on a 2 px grid in four shades.
    G = 2.0
    ix = ((ox + (c[:, 0] - x0) * sc) / G).astype(int); iy = ((H - (oy + (c[:, 1] - y0) * sc)) / G).astype(int)
    nx, ny = int(W / G) + 1, int(H / G) + 1
    mesh = np.zeros((ny, nx), bool); mesh[iy, ix] = True
    lowest = bool(extra) and peak == "min"  # depth to water table: the shallowest it got
    dep = np.full((ny, nx), np.inf if lowest else 0.0)
    (np.minimum if lowest else np.maximum).at(dep, (iy, ix), env)
    def runs(mask, fill):
        d = []
        for r in range(ny):
            row = mask[r]; k = 0
            while k < nx:
                if row[k]:
                    e = k
                    while e < nx and row[e]: e += 1
                    d.append(f"M{k*G:g} {r*G:g}h{(e-k)*G:g}v{G:g}h{-(e-k)*G:g}z"); k = e
                else: k += 1
        if d: o.append(f'<path d="{"".join(d)}" fill="{fill}"/>')
    if nt < 20000 or triangles:
        # A coarse (or graded) mesh leaves gaps on the pixel grid: draw its triangles, one path per shade.
        def tri_path(sel, fill):
            d = "".join("M{:g} {:g}L{:g} {:g}L{:g} {:g}z".format(*T(v[a]), *T(v[b_]), *T(v[c_])) for a, b_, c_ in t[sel])
            if d: o.append(f'<path d="{d}" fill="{fill}" stroke="{fill}" stroke-width="0.4"/>')
        tri_path(np.ones(nt, bool), "#dbe4ea")
        for lo, hi, col in bands:
            tri_path((env >= lo) & (env < hi), col)
    else:
        runs(mesh, "#dbe4ea")
        for lo, hi, col in bands:
            runs((dep >= lo) & (dep < hi) & mesh, col)
    sec = sections(inp.read_text(errors="replace"))
    xy = {r[0]: (float(r[1]), float(r[2])) for r in sec.get("COORDINATES", []) if len(r) >= 3}
    bends = {}
    for r in sec.get("VERTICES", []):
        if len(r) >= 3: bends.setdefault(r[0], []).append((float(r[1]), float(r[2])))
    segs = []
    for s in ("CONDUITS", "WEIRS", "ORIFICES"):
        for r in sec.get(s, []):
            if len(r) >= 3 and r[1] in xy and r[2] in xy:
                pts = [T(p) for p in [xy[r[1]], *bends.get(r[0], []), xy[r[2]]]]
                if all(0 <= a <= W and 0 <= b <= H for a, b in pts):
                    segs.append("M" + "L".join(f"{a:g} {b:g}" for a, b in pts))
    o.append(f'<path d="{"".join(segs)}" stroke="#334155" stroke-opacity="0.55" stroke-width="0.7" fill="none"/>')
    if spill:
        # The spill's path: every cell its particles were in, as on the map's particle colours.
        meta = json.loads(pathlib.Path(f"{spill}.spill.json").read_text())["summary"]
        fr = gzip.open(f"{spill}.spill.bin.gz").read()
        tri = np.frombuffer(fr, "<i4", meta["frame_count"] * meta["particle_count"], 0)
        seen = np.unique(tri[tri >= 0])
        cells = sorted({T(p) for p in c[seen]})
        o.append('<g fill="#f97316" stroke="#7c2d12" stroke-width="0.3">' + "".join(f'<circle cx="{a:g}" cy="{b_:g}" r="1.3"/>' for a, b_ in cells) + "</g>")
    o.append("</svg>")
    (OUT / f"{name}.svg").write_text("".join(o))
    print(name, int((env >= 0.05).sum()) if not extra else f"{extra} envelope", "cells")

def draw_roof_block(ss2d, inp, name):
    """The blue-green roof example: each street's roofs in its roof colour, and the peak flood in the streets."""
    import gzip, json, struct
    import numpy as np
    b = gzip.open(ss2d).read()
    n = struct.unpack("<I", b[8:12])[0]
    h = json.loads(b[12:12 + n]); off = 12 + n; off += (-off) % 8
    nv, nt = h["vertex_count"], h["triangle_count"]
    v = np.frombuffer(b, "<f8", nv * 2, off).reshape(-1, 2); off += nv * 16
    t = np.frombuffer(b, "<u4", nt * 3, off).reshape(-1, 3); off += nt * 12
    env = np.frombuffer(b, "<f4", nt, off)
    sec = sections(inp.read_text(errors="replace"))
    polys = {}
    for r in sec.get("POLYGONS", []):
        if len(r) >= 3 and "STREET" not in r[0]: polys.setdefault(r[0], []).append((float(r[1]), float(r[2])))
    pts = np.array([p for ps in polys.values() for p in ps] + v.tolist())
    x0, y0 = pts.min(axis=0); x1, y1 = pts.max(axis=0)
    sc = min((W - 2 * PAD) / (x1 - x0), (H - 2 * PAD) / (y1 - y0))
    ox = (W - (x1 - x0) * sc) / 2; oy = (H - (y1 - y0) * sc) / 2
    T = lambda p: (round(ox + (p[0] - x0) * sc, 1), round(H - (oy + (p[1] - y0) * sc), 1))
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">', f'<rect width="{W}" height="{H}" fill="#eef2f5"/>']
    col = {"CONV": "#9aa0a8", "GREEN": "#4f9d4a", "BLUE": "#2c9fb8"}
    # The streets, then peak depth (m) on a 2 px grid in three shades.
    G = 2.0
    c = v[t].mean(axis=1)
    ix = ((ox + (c[:, 0] - x0) * sc) / G).astype(int); iy = ((H - (oy + (c[:, 1] - y0) * sc)) / G).astype(int)
    nx, ny = int(W / G) + 1, int(H / G) + 1
    mesh = np.zeros((ny, nx), bool); mesh[iy, ix] = True
    dep = np.zeros((ny, nx)); np.maximum.at(dep, (iy, ix), env)
    def runs(mask, fill):
        d = []
        for r in range(ny):
            row = mask[r]; k = 0
            while k < nx:
                if row[k]:
                    e = k
                    while e < nx and row[e]: e += 1
                    d.append(f"M{k*G:g} {r*G:g}h{(e-k)*G:g}v{G:g}h{-(e-k)*G:g}z"); k = e
                else: k += 1
        if d: o.append(f'<path d="{"".join(d)}" fill="{fill}"/>')
    runs(mesh, "#cbd5dd")
    for lo, hi, fill in ((0.03, 0.15, "#93c5fd"), (0.15, 0.3, "#3b82f6"), (0.3, 99, "#1e3a8a")):
        runs((dep >= lo) & (dep < hi), fill)
    for k, ps in polys.items():
        q = [T(p) for p in ps]
        o.append(f'<path d="M{"L".join(f"{a} {b}" for a, b in q)}Z" fill="{col[k.split("_")[0]]}" stroke="#eef2f5" stroke-width="0.8"/>')
    o.append("</svg>")
    (OUT / f"{name}.svg").write_text("".join(o))
    print(name, int((env >= 0.03).sum()), "flooded cells")

draw(EX / "bellinge.inp", "bellinge")
draw(EX / "bellinge-2d/bellinge-2d.inp", "bellinge-2d", flood=True)
draw(EX / "lid-sample/lid-sample.inp", "lid")
draw(EX / "drexel/drexel.inp", "drexel")
draw(EX / "tools-tour/tools-tour.inp", "tools-tour")
draw(EX / "philly-sanitary/philly-sanitary.inp", "philly-sanitary")
draw(EX / "exton/exton.inp", "exton")
draw(EX / "storage-lid/storage-lid.inp", "storage-lid")
draw(EX / "green-roof/green-roof.inp", "green-roof")
draw_flood(EX / "exton-2d/exton-2d.ss2d.gz", EX / "exton-2d/exton-2d.inp", "exton-2d")
draw_flood(EX / "valley-creek/valley-creek.ss2d.gz", EX / "valley-creek/valley-creek.inp", "valley-creek")
draw_flood(EX / "valley-creek-spill/valley-creek-spill.ss2d.gz", EX / "valley-creek-spill/valley-creek-spill.inp", "valley-creek-spill", spill=EX / "valley-creek-spill/valley-creek-spill")
draw_flood(EX / "norfolk-coastal/norfolk-coastal.ss2d.gz", EX / "norfolk-coastal/norfolk-coastal.inp", "norfolk-coastal")
draw_flood(EX / "graettinger-2d/graettinger-2d.ss2d.gz", EX / "graettinger-2d/graettinger-2d.inp", "graettinger-2d")
draw_flood(EX / "northern-liberties-roofs/northern-liberties-roofs.ss2d.gz", EX / "northern-liberties-roofs/northern-liberties-roofs.inp", "northern-liberties-roofs")
draw_flood(EX / "bellinge-streets/bellinge-streets-copenhagen-2011.ss2d.gz", EX / "bellinge-streets/bellinge-streets.inp", "bellinge-streets")
draw_flood(EX / "exton-roads/exton-roads.ss2d.gz", EX / "exton-roads/exton-roads.inp", "exton-roads")
draw_flood(EX / "philly-rivers/philly-rivers.ss2d.gz", EX / "philly-rivers/philly-rivers.inp", "philly-rivers", bands=RIVER_BANDS)
draw_flood(EX / "philly-citywide/philly-citywide.ss2d.gz", EX / "philly-citywide/philly-citywide.inp", "philly-citywide", bands=RIVER_BANDS)
draw_flood(EX / "asheville-helene/asheville-helene.ss2d.gz", EX / "asheville-helene/asheville-helene.inp", "asheville-helene", bands=RIVER_BANDS)
draw_flood(EX / "brandywine-ida/brandywine-ida.ss2d.gz", EX / "brandywine-ida/brandywine-ida.inp", "brandywine-ida", bands=RIVER_BANDS)
draw_flood(EX / "exton-groundwater/exton-groundwater.ss2d.gz", EX / "exton-groundwater/exton-groundwater.inp", "exton-groundwater", extra="gw_depth", bands=GW_DEPTH_BANDS)
draw_flood(EX / "tampa-bay-piney-point/tampa-bay-piney-point.ss2d.gz", EX / "tampa-bay-piney-point/tampa-bay-piney-point.inp", "tampa-bay-piney-point", extra="wq", bands=WQ_BANDS, peak="max")
draw_roof_block(EX / "blue-green-roof/blue-green-roof.ss2d.gz", EX / "blue-green-roof/blue-green-roof.inp", "blue-green-roof")
