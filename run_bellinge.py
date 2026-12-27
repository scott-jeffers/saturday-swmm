"""Run the two Bellinge scenarios side by side and shrink their 2D results. python run_bellinge.py"""
import subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
N = "Bellinge_Streets_Streams"
RUNS = [HERE / "model", HERE / "model" / "scenarios" / "cloudburst"]
ONE = ("import sys,time;from openswmm.engine import Solver;t=time.time();p=sys.argv[1];"
       "s=Solver(p,p[:-4]+'.rpt',p[:-4]+'.out');s.run();s.close();print('ran',round(time.time()-t),'s')")

if __name__ == "__main__":
    t = time.time()
    procs = [subprocess.Popen([sys.executable, "-c", ONE, f"{N}.inp"], cwd=r) for r in RUNS]
    codes = [p.wait() for p in procs]
    print("exit codes", codes, "minutes", round((time.time() - t) / 60, 1))
    import h5py
    for r in RUNS:
        src, dst = r / f"{N}.2d.h5", r / f"{N}.small.h5"
        with h5py.File(src) as a, h5py.File(dst, "w") as b:
            b.attrs.update(a.attrs)

            def copy(name, o):
                if isinstance(o, h5py.Group):
                    b.require_group(name).attrs.update(o.attrs)
                else:
                    kw = dict(compression="gzip", compression_opts=9, shuffle=True) if o.ndim else {}
                    d = b.create_dataset(name, data=o[()], **kw)
                    d.attrs.update({k: v for k, v in o.attrs.items() if k not in ("DIMENSION_LIST", "REFERENCE_LIST")})
            a.visititems(copy)
        print(dst, round(dst.stat().st_size / 1e6, 1), "MB")
