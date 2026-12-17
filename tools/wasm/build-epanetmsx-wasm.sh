#!/usr/bin/env bash
# Build EPANET-MSX 2.0 (MIT licence, USEPA) with OWA EPANET 2.3.5 (MIT) as one
# WebAssembly (WASI) command: runepanetmsx <inp> <msx> <rpt> [<out>].
# Needs: git, python3 with `pip install ziglang`. Output: frontend/src/epanet/engine/epanetmsx.wasm
# The .wasm is committed, so CI and releases never compile C.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${OUT:-$HERE/../../frontend/src/epanet/engine/epanetmsx.wasm}"
WORK="$(mktemp -d)"
git clone -q --depth 1 --branch v2.3.5 https://github.com/OpenWaterAnalytics/EPANET.git "$WORK/epanet"
git clone -q https://github.com/USEPA/EPANETMSX.git "$WORK/msx"
git -C "$WORK/msx" checkout -q "${MSX_COMMIT:-85a303d}"
python3 "$HERE/epanet-fast-factorize.py" "$WORK/epanet/src/smatrix.c"
python3 - "$WORK" <<'PY'
import sys
w = sys.argv[1]
def patch(path, old, new):
    s = open(path).read()
    assert old in s, f"{path} changed upstream; update the patch: {old[:50]}"
    open(path, "w").write(s.replace(old, new, 1))
# EPANET: WASI has no mkstemp().
patch(f"{w}/epanet/src/project.c", '''    strcpy(fname, "enXXXXXX");
    FILE *f = fdopen(mkstemp(fname), "r");
    if (f == NULL) strcpy(fname, "");
    else fclose(f);
    remove(fname);
#endif''', '''#ifdef __wasi__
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
#endif''')
# MSX: temp names without mkstemp, and no run-time compiling of chemistry (no compiler or dlopen in a browser).
patch(f"{w}/msx/src/solver/msxutils.c", "    mkstemp(s);", '''#ifdef __wasi__
    { static int n = 0; sprintf(s, "msx%06d.tmp", ++n); }
#else
    mkstemp(s);
#endif''')
patch(f"{w}/msx/src/solver/msxfuncs.c", "    hDLL = dlopen(libName, RTLD_LAZY);", '''#ifdef __wasi__
    return 1;
#endif
    hDLL = dlopen(libName, RTLD_LAZY);''')
# MSX declares two functions with the wrong return type in other files: on wasm a mismatched call traps.
patch(f"{w}/msx/src/solver/msxqual.c", "char*  MSXerr_writeMathErrorMsg(void);", "void   MSXerr_writeMathErrorMsg(void);")
patch(f"{w}/msx/src/solver/msxtoolkit.c", "int    MSXproj_close(void);", "void   MSXproj_close(void);")
# No shell in a browser: compiled chemistry (COMPILER option) reports failure and MSX falls back to the interpreter.
patch(f"{w}/msx/src/solver/msxcompiler.c", "#include", "#ifdef __wasi__\n#define system(c) ((void)(c), -1)\n#endif\n#include")
PY
cat > "$WORK/dlfcn_stub.h" <<'H'
#pragma once
#define RTLD_LAZY 1
static inline void *dlopen(const char *f, int m) { (void)f; (void)m; return 0; }
static inline void *dlsym(void *h, const char *s) { (void)h; (void)s; return 0; }
static inline int dlclose(void *h) { (void)h; return 0; }
H
mkdir -p "$WORK/inc" && cp "$WORK/dlfcn_stub.h" "$WORK/inc/dlfcn.h"
FLAGS=(-target wasm32-wasi -O2 -w -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS -DL_tmpnam=64 -include stdlib.h -I"$WORK/inc")
mkdir -p "$WORK/o/en" "$WORK/o/msx"
# EPANET and MSX both define Q_STAGNANT: rename MSX's.
# zig cc -c writes only one object when given several sources: compile one at a time.
for f in "$WORK"/epanet/src/*.c; do
  python3 -m ziglang cc "${FLAGS[@]}" -I"$WORK/epanet/include" -I"$WORK/epanet/src" -c "$f" -o "$WORK/o/en/$(basename "$f" .c).o"
done
for f in "$WORK"/msx/src/solver/*.c "$WORK/msx/src/run/msxmain.c"; do
  python3 -m ziglang cc "${FLAGS[@]}" -DQ_STAGNANT=MSX_Q_STAGNANT -I"$WORK/epanet/include" -I"$WORK/msx/src/solver/include" -I"$WORK/msx/src/solver" -c "$f" -o "$WORK/o/msx/$(basename "$f" .c).o"
done
python3 -m ziglang cc "${FLAGS[@]}" -lwasi-emulated-process-clocks -lwasi-emulated-signal "$WORK"/o/en/*.o "$WORK"/o/msx/*.o -lm -o "$OUT"
rm -rf "$WORK"
echo "built $OUT ($(wc -c < "$OUT") bytes)"
