"""Temporary: summary of the quad-corners run, small enough to send back."""
import sys
import h5py, numpy as np
from pathlib import Path
d = Path(__file__).resolve().parents[1] / "examples/Exton_Roads_Creek/scenarios/quad-corners"
h = h5py.File(next(d.glob("*.2d.h5")), "r")
D = h["Mesh2_face_depth"]
peak = np.zeros(D.shape[1], np.float32)
for i in range(D.shape[0]):
    peak = np.maximum(peak, D[i])
mb = {k: np.array(v).ravel()[-1] for k, v in h["mass_balance_2d"].items() if getattr(v, "ndim", 0)}
np.savez_compressed(d / "summary.npz", peak=peak, last=D[-1], steps=D.shape[0], **{"mb_" + k: v for k, v in mb.items()})
print(D.shape, {k: round(float(v), 1) for k, v in mb.items()}, "peak depth m", peak.max())
