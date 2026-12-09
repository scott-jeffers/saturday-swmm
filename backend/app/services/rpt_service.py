"""Read the SWMM status report (.rpt) into structured data.

Works for EPA SWMM 5 and OpenSWMM 6 reports (same layout). Gives the run
summary modellers check first (continuity errors, flooding, surcharge,
warnings and errors) and every "... Summary" table as columns + rows so the
UI can sort them and link rows to map objects.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Optional

# Column names for the standard summary tables (data rows split on whitespace).
COLUMNS: dict[str, list[str]] = {
    "Subcatchment Runoff Summary": [
        "Subcatchment", "Total Precip", "Total Runon", "Total Evap", "Total Infil",
        "Imperv Runoff", "Perv Runoff", "Total Runoff", "Total Runoff Volume",
        "Peak Runoff", "Runoff Coeff",
    ],
    "LID Performance Summary": [
        "Subcatchment", "LID Control", "Total Inflow", "Evap Loss", "Infil Loss",
        "Surface Outflow", "Drain Outflow", "Initial Storage", "Final Storage", "Continuity Error",
    ],
    "Groundwater Summary": [
        "Subcatchment", "Total Infil", "Total Evap", "Total Lower Seepage", "Total Lateral Outflow",
        "Maximum Lateral Outflow", "Average Upper Moist", "Average Water Table",
        "Final Upper Moist", "Final Water Table",
    ],
    # One column per pollutant follows the ID (see POLLUTANT_COLUMNS).
    "Subcatchment Washoff Summary": ["Subcatchment"],
    "Node Depth Summary": [
        "Node", "Type", "Average Depth", "Maximum Depth", "Maximum HGL",
        "Days", "Time of Max", "Reported Max Depth",
    ],
    "Node Inflow Summary": [
        "Node", "Type", "Max Lateral Inflow", "Max Total Inflow", "Days", "Time of Max",
        "Lateral Inflow Volume", "Total Inflow Volume", "Flow Balance Error",
    ],
    "Node Surcharge Summary": [
        "Node", "Type", "Hours Surcharged", "Max Height Above Crown", "Min Depth Below Rim",
    ],
    "Node Flooding Summary": [
        "Node", "Hours Flooded", "Max Rate", "Days", "Time of Max",
        "Total Flood Volume", "Max Ponded Depth",
    ],
    "Storage Volume Summary": [
        "Storage Unit", "Average Volume", "Avg Pcnt Full", "Evap Pcnt Loss", "Exfil Pcnt Loss",
        "Maximum Volume", "Max Pcnt Full", "Days", "Time of Max", "Maximum Outflow",
    ],
    "Outfall Loading Summary": ["Outfall Node", "Flow Freq", "Avg Flow", "Max Flow", "Total Volume"],
    "Link Flow Summary": [
        "Link", "Type", "Maximum Flow", "Days", "Time of Max", "Maximum Velocity",
        "Max/Full Flow", "Max/Full Depth",
    ],
    "Flow Classification Summary": [
        "Conduit", "Adjusted/Actual Length", "Dry", "Up Dry", "Down Dry", "Sub Crit",
        "Sup Crit", "Up Crit", "Down Crit", "Norm Ltd", "Inlet Ctrl",
    ],
    "Conduit Surcharge Summary": [
        "Conduit", "Hours Full Both Ends", "Hours Full Upstream", "Hours Full Dnstream",
        "Hours Above Full Normal Flow", "Hours Capacity Limited",
    ],
    "Pumping Summary": [
        "Pump", "Percent Utilized", "Number of Start-Ups", "Min Flow", "Avg Flow", "Max Flow",
        "Total Volume", "Power Usage", "% Time Off Pump Curve Low", "% Time Off Pump Curve High",
    ],
    "Link Pollutant Load Summary": ["Link"],
}

# Tables that end with one column per pollutant, named in the header line above the units.
POLLUTANT_COLUMNS = {"Subcatchment Washoff Summary", "Outfall Loading Summary", "Link Pollutant Load Summary"}

# Which map object each table's first column names.
OBJECT_KIND = {
    "Subcatchment Runoff Summary": "subcatchment",
    "LID Performance Summary": "subcatchment",
    "Groundwater Summary": "subcatchment",
    "Subcatchment Washoff Summary": "subcatchment",
    "Node Depth Summary": "node",
    "Node Inflow Summary": "node",
    "Node Surcharge Summary": "node",
    "Node Flooding Summary": "node",
    "Storage Volume Summary": "node",
    "Outfall Loading Summary": "node",
    "Link Flow Summary": "link",
    "Flow Classification Summary": "link",
    "Conduit Surcharge Summary": "link",
    "Pumping Summary": "link",
    "Link Pollutant Load Summary": "link",
}

# The status report's continuity blocks, in report order.
CONTINUITY_TITLES = (
    "Runoff Quantity Continuity",
    "Runoff Quality Continuity",
    "Groundwater Continuity",
    "Flow Routing Continuity",
    "Quality Routing Continuity",
    # OpenSWMM 6 with a 2D surface, and with an aquifer under it ([2D_AQUIFER]).
    "2D Surface Routing Continuity",
    "2D Aquifer Continuity",
)
# The status report's routing notes, shown as they are written.
DIAGNOSTIC_TITLES = (
    "Highest Continuity Errors",
    "Time-Step Critical Elements",
    "Highest Flow Instability Indexes",
    "Most Frequent Nonconverging Nodes",
    "Routing Time Step Summary",
)

_STAR = re.compile(r"^\s*\*{5,}\s*$")
_DASH = re.compile(r"^\s*-{10,}\s*$")
_UNIT = re.compile(
    r"^(Feet|Meters|in|mm|CFS|CMS|LPS|MGD|GPM|MLD|ft/sec|m/sec|10\^6 (gal|ltr)|Percent|kW-hr|"
    r"1000 ft3|1000 m3|acre-feet|hectare-m|ft|m|%|lbs|kg|LOGN)$"
)
_NUM = re.compile(r"^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$")


def _num(tok: str) -> Any:
    return float(tok) if _NUM.match(tok) else tok


def _sections(lines: list[str]) -> dict[str, list[str]]:
    """Split the report at its ``*****\\nTitle\\n*****`` banners."""
    out: dict[str, list[str]] = {}
    i, n = 0, len(lines)
    title: Optional[str] = None
    buf: list[str] = []
    while i < n:
        if _STAR.match(lines[i]) and i + 2 < n and _STAR.match(lines[i + 2]):
            if title:
                out[title] = buf
            title, buf = lines[i + 1].strip(), []
            i += 3
            continue
        # continuity blocks: "****  Volume  Depth" / "Runoff Quantity Continuity ..." / "****"
        if lines[i].strip().startswith("*****") and i + 2 < n and lines[i + 2].strip().startswith("*****"):
            if title:
                out[title] = buf
            title, buf = re.split(r"\s{2,}", lines[i + 1].strip())[0], []
            i += 3
            continue
        buf.append(lines[i])
        i += 1
    if title:
        out[title] = buf
    return out


def _ends(line: str) -> list[int]:
    return [m.end() for m in re.finditer(r"\S+", line)]


def _units_at(line: str) -> list[tuple[str, int]]:
    """Unit tokens with the column where each ends, "10^6 gal" kept as one."""
    out: list[tuple[str, int]] = []
    for m in re.finditer(r"\S+", line):
        if out and out[-1][0] == "10^6":
            out[-1] = (f"10^6 {m.group()}", m.end())
        else:
            out.append((m.group(), m.end()))
    return out


def _table(title: str, body: list[str]) -> Optional[dict[str, Any]]:
    dashes = [k for k, ln in enumerate(body) if _DASH.match(ln)]
    if len(dashes) < 2:
        return None
    head = body[dashes[0] + 1 : dashes[1]]
    units_line = head[-1] if head else ""
    rows: list[list[Any]] = []
    first_row = ""
    for ln in body[dashes[1] + 1 :]:
        if not ln.strip():
            if rows:
                break
            continue
        if _DASH.match(ln):
            break  # e.g. the System total under Outfall Loading
        first_row = first_row or ln
        toks = ln.split()
        rows.append([_num(t) for t in toks])
    cols = COLUMNS.get(title) or [f"Col {k + 1}" for k in range(max((len(r) for r in rows), default=0))]
    extra = max((len(r) for r in rows), default=0) - len(cols)
    if title in POLLUTANT_COLUMNS and extra > 0 and len(head) >= 2:
        names = head[-2].split()
        cols = cols + (names[-extra:] if len(names) >= extra else [f"Pollutant {k + 1}" for k in range(extra)])
    rows = [r + [None] * (len(cols) - len(r)) if len(r) < len(cols) else r[: len(cols)] for r in rows]
    utoks = units_line.split()
    merged: list[str] = []
    for t in utoks:
        if merged and merged[-1] == "10^6":
            merged[-1] = f"10^6 {t}"
        else:
            merged.append(t)
    if len(merged) == len(cols):
        units = [u if _UNIT.match(u) else "" for u in merged]
    elif first_row:
        # Headings and numbers are right-aligned: give each column the unit that ends where it ends.
        at = {end: u for u, end in _units_at(units_line) if _UNIT.match(u)}
        units = [next((at[e] for e in (end, end - 1, end + 1) if e in at), "") for end in _ends(first_row)][: len(cols)]
        units += [""] * (len(cols) - len(units))
    else:
        units = [""] * len(cols)
    units[0] = ""
    return {"title": title, "object": OBJECT_KIND.get(title), "columns": cols, "units": units, "rows": rows}


def _continuity(body: list[str]) -> Optional[float]:
    for ln in body:
        if "Continuity Error" in ln:
            m = re.search(r"([-+]?\d+\.\d+)\s*$", ln)
            if m:
                return float(m.group(1))
    return None


_DOTS = re.compile(r"^\s*(.+?)\s*\.+\s+(\S.*)$")  # "Saturation Excess Return ." has one dot


def _continuity_tables(lines: list[str]) -> list[dict[str, Any]]:
    """Each continuity block as rows of (item, value per column), with its column names and units."""
    out: list[dict[str, Any]] = []
    for i, ln in enumerate(lines):
        title = next((t for t in CONTINUITY_TITLES if ln.strip().startswith(t)), None)
        if not title or i == 0 or not lines[i - 1].strip().startswith("****"):
            continue
        units = re.split(r"\s{2,}", ln.strip()[len(title) :].strip()) if ln.strip() != title else []
        names = re.split(r"\s{2,}", lines[i - 1].strip().lstrip("*").strip()) if lines[i - 1].strip().lstrip("*").strip() else []
        n = max(len(units), len(names))
        names = names + [""] * (n - len(names))
        units = units + [""] * (n - len(units))
        rows: list[list[Any]] = []
        for body in lines[i + 2 :]:
            if not body.strip():
                if rows:
                    break
                continue
            m = _DOTS.match(body)
            if not m:
                break
            rows.append([m.group(1).strip(), *[_num(t) for t in m.group(2).split()]])
        if rows:
            out.append({"title": title, "columns": names, "units": units, "rows": rows})
    return out


def parse_report(text: str) -> dict[str, Any]:
    lines = text.splitlines()
    secs = _sections(lines)
    tables = {t: tb for t, body in secs.items() if t in COLUMNS and (tb := _table(t, body))}

    warnings = [ln.strip() for ln in lines if re.match(r"^\s*WARNING\b", ln)]
    errors = [ln.strip() for ln in lines if re.match(r"^\s*ERROR\b", ln)]
    engine = next((ln.strip() for ln in lines[:6] if "VERSION" in ln.upper()), None)

    flood = tables.get("Node Flooding Summary")
    flooded = flood["rows"] if flood else []
    vol_idx = 5
    flood_volume = sum(r[vol_idx] for r in flooded if isinstance(r[vol_idx], float)) if flooded else 0.0
    flood_units = (flood["units"][vol_idx] if flood else "") or ""
    surch = tables.get("Node Surcharge Summary")
    csurch = tables.get("Conduit Surcharge Summary")
    elapsed = next((ln.split(":", 1)[1].strip() for ln in lines if "Total elapsed time" in ln), None)

    return {
        "engine": engine,
        "runoff_continuity_pct": _continuity(secs.get("Runoff Quantity Continuity", [])),
        "routing_continuity_pct": _continuity(secs.get("Flow Routing Continuity", [])),
        "flooded_nodes": len(flooded),
        "flood_volume": round(flood_volume, 4),
        "flood_volume_units": flood_units,
        "surcharged_nodes": len(surch["rows"]) if surch else 0,
        "surcharged_conduits": len(csurch["rows"]) if csurch else 0,
        "warnings": warnings[:200],
        "errors": errors[:200],
        "elapsed": elapsed,
        "highest_continuity_errors": [
            ln.strip() for ln in secs.get("Highest Continuity Errors", []) if ln.strip()
        ][:10],
        "continuity": _continuity_tables(lines),
        "diagnostics": [
            {"title": t, "lines": [ln.strip() for ln in secs[t] if ln.strip()][:20]}
            for t in DIAGNOSTIC_TITLES
            if t in secs and any(ln.strip() for ln in secs[t])
        ],
        "tables": list(tables.values()),
    }


def summarize_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"available": False}
    data = parse_report(path.read_text(encoding="utf-8", errors="replace"))
    data["available"] = True
    return data
