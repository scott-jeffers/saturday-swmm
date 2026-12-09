"""The worst case over several runs (envelope) picks each element's largest value and its run."""

from __future__ import annotations

from app.services.run_archive_service import envelope_of


def _rep(depths: dict[str, float], flooded: dict[str, float], flood_volume: float) -> dict:
    return {
        "flood_volume": flood_volume,
        "flood_volume_units": "10^6 gal",
        "tables": [
            {
                "title": "Node Depth Summary",
                "columns": ["Node", "Type", "Average Depth", "Maximum Depth", "Maximum HGL"],
                "units": ["", "", "Feet", "Feet", "Feet"],
                "rows": [[k, "JUNCTION", 0.1, v, 100 + v] for k, v in depths.items()],
            },
            {
                "title": "Node Flooding Summary",
                "columns": ["Node", "Hours Flooded", "Max Rate", "Days", "Time of Max", "Total Flood Volume"],
                "units": ["", "", "CFS", "", "", "10^6 gal"],
                "rows": [[k, 1.0, 2.0, 0, "01:00", v] for k, v in flooded.items()],
            },
        ],
    }


def test_envelope_picks_worst_and_governing_run():
    env = envelope_of(
        [
            ("short", _rep({"J1": 3.0, "J2": 1.0}, {"J1": 0.5}, 0.5)),
            ("long", _rep({"J1": 2.0, "J2": 4.0}, {"J2": 0.2}, 0.2)),
        ],
        missing=["gone"],
    )
    assert env["runs"] == ["short", "long"] and env["missing"] == ["gone"]
    assert {s["key"]: (s["value"], s["run"]) for s in env["summary"]}["flood_volume"] == (0.5, "short")
    depth = next(t for t in env["tables"] if t["title"] == "Node Depth Summary")
    by = {r["id"]: r["values"] for r in depth["rows"]}
    assert by["J1"][0] == {"value": 3.0, "run": "short"}
    assert by["J2"][0] == {"value": 4.0, "run": "long"}
    assert [r["id"] for r in depth["rows"]] == ["J2", "J1"]  # worst first
    flood = next(t for t in env["tables"] if t["title"] == "Node Flooding Summary")
    fby = {r["id"]: r["values"] for r in flood["rows"]}
    assert fby["J1"][0] == {"value": 0.5, "run": "short"}
    assert fby["J2"][0] == {"value": 0.2, "run": "long"}
    assert flood["columns"][0] == "Flood volume" and flood["units"][0] == "10^6 gal"


def test_health_groups_report_notes_by_element():
    from app.services.run_archive_service import health_of

    def rep(*notes: tuple[str, list[str]]) -> dict:
        return {"diagnostics": [{"title": t, "lines": ls} for t, ls in notes]}

    h = health_of(
        [
            ("a", rep(("Highest Continuity Errors", ["Node O1 (-50.00%)", "Node J2 (3.1%)"]), ("Highest Flow Instability Indexes", ["Link C1 (4)"]))),
            ("b", rep(("Highest Continuity Errors", ["Node O1 (12.0%)"]), ("Most Frequent Nonconverging Nodes", ["Convergence obtained at all time steps."]))),
        ],
        [],
    )
    first = h["elements"][0]
    assert (first["object_type"], first["id"], first["runs"]) == ("node", "O1", ["a", "b"])
    assert first["issues"]["continuity"] == {"value": -50.0, "run": "a", "count": 2}
    c1 = next(e for e in h["elements"] if e["id"] == "C1")
    assert c1["object_type"] == "link" and c1["issues"]["instability"]["value"] == 4.0
    assert len(h["elements"]) == 3
