#!/usr/bin/env bash
# Build OWA EPANET 2.3.5 (MIT licence) as WebAssembly (WASI) for the EPANET viewer.
# Needs: git, python3 with `pip install ziglang`. Output: frontend/src/epanet/engine/epanet.wasm
# The .wasm is committed, so CI and releases never compile C.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/../../frontend/src/epanet/engine/epanet.wasm"
WORK="$(mktemp -d)"
git clone -q --depth 1 --branch v2.3.5 https://github.com/OpenWaterAnalytics/EPANET.git "$WORK/epanet"
# WASI has no mkstemp(): name temp files with a counter instead.
python3 - "$WORK/epanet/src/project.c" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
old = '''    strcpy(fname, "enXXXXXX");
    FILE *f = fdopen(mkstemp(fname), "r");
    if (f == NULL) strcpy(fname, "");
    else fclose(f);
    remove(fname);
#endif'''
new = '''#ifdef __wasi__
    {
        static int wasiTmpCount = 0;
        snprintf(fname, MAXFNAME, "en%06d.tmp", ++wasiTmpCount);
    }
#else
    strcpy(fname, "enXXXXXX");
    FILE *f = fdopen(mkstemp(fname), "r");
    if (f == NULL) strcpy(fname, "");
    else fclose(f);
    remove(fname);
#endif
#endif'''
assert old in s, "project.c changed upstream; update the patch"
open(p, "w").write(s.replace(old, new))
PY
# Fast symbolic factorization (same matrix, same results): see the script's notes.
python3 "$HERE/epanet-fast-factorize.py" "$WORK/epanet/src/smatrix.c"
python3 -m ziglang cc -target wasm32-wasi -O2 -w \
  -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS \
  -lwasi-emulated-process-clocks -lwasi-emulated-signal \
  -I"$WORK/epanet/include" -I"$WORK/epanet/src" \
  "$WORK"/epanet/src/*.c "$WORK/epanet/run/main.c" -lm -o "$OUT"
rm -rf "$WORK"
echo "built $OUT ($(wc -c < "$OUT") bytes)"
