#!/usr/bin/env python3
"""Compare the engine versions Saturday-SWMM ships with the newest upstream releases.

Checked:
  * OpenSWMM, PySWMM, swmm-toolkit: pins in backend/requirements-windows.lock vs PyPI
    (OpenSWMM is only published as pre-releases, so those count for it)
  * EPA SWMM (browser viewer's WebAssembly build): tag in tools/wasm/build-swmm-wasm.sh
    vs the tags of USEPA/Stormwater-Management-Model
  * Pyodide (browser viewer's Python): PYODIDE in scripts/build_browser_backend.py vs npm

Prints a Markdown report. With --github-output FILE also writes ``outdated=<n>``
and the report (``report<<EOF``) for a GitHub Actions step. Exits 0 either way;
exits 2 only when nothing could be checked (e.g. offline).
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "backend" / "requirements-windows.lock"
WASM_SCRIPT = ROOT / "tools" / "wasm" / "build-swmm-wasm.sh"
BROWSER_BACKEND = ROOT / "scripts" / "build_browser_backend.py"
EPA_REPO = "https://github.com/USEPA/Stormwater-Management-Model"

# (lock name, display name, follow pre-releases, how to update)
PYPI_ENGINES = [
    ("openswmm", "OpenSWMM 6", True, "desktop engine"),
    ("pyswmm", "PySWMM", False, "desktop, runs EPA SWMM 5"),
    ("swmm-toolkit", "swmm-toolkit (EPA SWMM 5 solver)", False, "desktop, used by PySWMM"),
]

LOCK_CMD = (
    "cd backend && uv pip compile requirements.txt --python-platform x86_64-pc-windows-msvc "
    "--python-version 3.13 --generate-hashes --no-header --prerelease=if-necessary-or-explicit "
    "-o requirements-windows.lock --upgrade-package <name>==<version>"
)


def _vkey(v: str):
    from packaging.version import InvalidVersion, Version

    try:
        return Version(v.lstrip("vV"))
    except InvalidVersion:
        return None


def _get_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "saturday-swmm-engine-watch", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def lock_pins() -> dict[str, str]:
    text = LOCK.read_text(encoding="utf-8")
    return {
        re.sub(r"[-_.]+", "-", n).lower(): v
        for n, v in re.findall(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s\\;]+)", text, re.M)
    }


def pypi_latest(name: str, prereleases: bool) -> tuple[str, str | None]:
    data = _get_json(f"https://pypi.org/pypi/{name}/json")
    best = None
    for v, files in (data.get("releases") or {}).items():
        k = _vkey(v)
        if k is None or not files or all(f.get("yanked") for f in files):
            continue
        if k.is_prerelease and not prereleases:
            continue
        if best is None or k > _vkey(best):
            best = v
    date = None
    if best:
        date = min((f.get("upload_time") or "")[:10] for f in data["releases"][best]) or None
    return best or data["info"]["version"], date


def epa_pinned() -> str | None:
    m = re.search(r"--branch v([0-9][0-9.]*)", WASM_SCRIPT.read_text(encoding="utf-8"))
    return m.group(1) if m else None


def epa_latest() -> str | None:
    out = subprocess.run(
        ["git", "ls-remote", "--tags", "--refs", EPA_REPO], capture_output=True, text=True, timeout=60, check=True
    ).stdout
    tags = [t.rsplit("/", 1)[-1] for t in re.findall(r"refs/tags/(\S+)", out)]
    vs = [t.lstrip("v") for t in tags if re.fullmatch(r"v?\d+\.\d+\.\d+", t)]
    return max(vs, key=_vkey) if vs else None


def pyodide_pinned() -> str | None:
    m = re.search(r'^PYODIDE\s*=\s*"([^"]+)"', BROWSER_BACKEND.read_text(encoding="utf-8"), re.M)
    return m.group(1) if m else None


def pyodide_latest() -> str | None:
    return _get_json("https://registry.npmjs.org/pyodide")["dist-tags"].get("latest")


def check() -> tuple[list[dict], list[str]]:
    rows: list[dict] = []
    errors: list[str] = []
    pins = lock_pins()
    for name, label, pre, where in PYPI_ENGINES:
        try:
            latest, date = pypi_latest(name, pre)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{label}: couldn't reach PyPI ({exc})")
            continue
        rows.append(
            {
                "name": label,
                "where": where,
                "shipped": pins.get(name),
                "latest": latest,
                "released": date,
                "how": LOCK_CMD.replace("<name>", name).replace("<version>", latest),
            }
        )
    try:
        rows.append(
            {
                "name": "EPA SWMM",
                "where": "browser viewer (WebAssembly)",
                "shipped": epa_pinned(),
                "latest": epa_latest(),
                "released": None,
                "how": "Change --branch in tools/wasm/build-swmm-wasm.sh, run it, commit frontend/src/viewer/engine/swmm5.wasm",
            }
        )
    except Exception as exc:  # noqa: BLE001
        errors.append(f"EPA SWMM: couldn't list tags ({exc})")
    try:
        rows.append(
            {
                "name": "Pyodide",
                "where": "browser viewer (Python)",
                "shipped": pyodide_pinned(),
                "latest": pyodide_latest(),
                "released": None,
                "how": "Change PYODIDE (and the FastAPI/Starlette wheels it supports) in scripts/build_browser_backend.py, run it",
            }
        )
    except Exception as exc:  # noqa: BLE001
        errors.append(f"Pyodide: couldn't reach npm ({exc})")
    for r in rows:
        a, b = _vkey(r["latest"] or ""), _vkey(r["shipped"] or "")
        r["outdated"] = bool(a and b and a > b)
    return rows, errors


def report(rows: list[dict], errors: list[str]) -> str:
    out = [
        "| Engine | Used for | Shipped | Newest upstream | Status |",
        "|---|---|---|---|---|",
    ]
    for r in rows:
        status = "**update available**" if r["outdated"] else "current"
        newest = r["latest"] or "?"
        if r["released"]:
            newest += f" ({r['released']})"
        out.append(f"| {r['name']} | {r['where']} | {r['shipped'] or '?'} | {newest} | {status} |")
    todo = [r for r in rows if r["outdated"]]
    if todo:
        out += ["", "### How to update", ""]
        for r in todo:
            out.append(f"- **{r['name']} {r['latest']}**: `{r['how']}`")
        out += [
            "",
            "Then run the tests. The new versions reach users as *tested* engines when the next "
            "Saturday-SWMM release ships with them (the app's updater offers the versions pinned in "
            "the latest release's lock).",
        ]
    if errors:
        out += ["", "### Couldn't check", ""] + [f"- {e}" for e in errors]
    return "\n".join(out) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--github-output", help="append outdated=<n> and report to this file")
    args = ap.parse_args()
    rows, errors = check()
    text = report(rows, errors)
    print(text)
    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as f:
            f.write(f"outdated={sum(r['outdated'] for r in rows)}\n")
            f.write(f"checked={len(rows)}\n")
            f.write("report<<ENGINE_REPORT_EOF\n" + text + "ENGINE_REPORT_EOF\n")
    return 0 if rows else 2


if __name__ == "__main__":
    sys.exit(main())
