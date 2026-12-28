#!/usr/bin/env python3
"""Write hydrocouple-component.json, which describes a release to the HydroCouple Registry.

The registry (https://github.com/HydroCouple/hydrocouple.registry) lists Saturday-SWMM and
reads this file from the release GitHub marks Latest, so every release must carry it. The
Release workflow attaches it. The id is permanent: it must stay the one in the registry's
components/com.saturday-swmm.app.toml.

    python scripts/component_manifest.py dist/hydrocouple-component.json
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def manifest() -> dict:
    return {
        "schema": "hydrocouple.component/1",
        "id": "com.saturday-swmm.app",
        "caption": "Saturday-SWMM",
        "description": (
            "Open, edit and run SWMM models on a map in a web browser: scenarios, design storms, "
            "charts, profiles and 2D flooding results. In the browser, 1D models run with EPA SWMM 5.2. "
            "OpenSWMM 6, 2D included, runs on your own computer through the free Windows desktop "
            "version, which the browser version can also use. EPANET models open too."
        ),
        "version": (ROOT / "VERSION").read_text(encoding="utf-8").strip(),
        "vendor": "Scott Jeffers",
        "license": "GPL-3.0-or-later",
        "url": "https://saturday-swmm.com",
        "parts": [{"kind": "web-app", "launch": "https://saturday-swmm.com/app/"}],
    }


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    out = Path(sys.argv[1])
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(manifest(), indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
