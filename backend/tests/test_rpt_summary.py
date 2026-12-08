from pathlib import Path

from app.services.rpt_service import parse_report

RPT = (Path(__file__).parent / "fixtures" / "sample_report.txt").read_text()


def test_summary_numbers():
    d = parse_report(RPT)
    assert d["runoff_continuity_pct"] == -0.005
    assert d["routing_continuity_pct"] == 0.11
    assert d["flooded_nodes"] == 1 and d["flood_volume"] == 0.143
    assert d["flood_volume_units"] == "10^6 gal"
    assert d["surcharged_conduits"] == 0


def test_tables_have_columns_units_and_object_kind():
    t = {x["title"]: x for x in parse_report(RPT)["tables"]}
    depth = t["Node Depth Summary"]
    assert depth["object"] == "node"
    assert depth["columns"][3] == "Maximum Depth" and depth["units"][3] == "Feet"
    assert depth["rows"][0][:4] == ["J1", "JUNCTION", 0.19, 0.45]
    link = t["Link Flow Summary"]
    assert link["object"] == "link" and link["units"][5] == "ft/sec"


WQ = (Path(__file__).parent / "fixtures" / "wq_gw_report.txt").read_text()


def test_pollutant_groundwater_and_flow_class_tables():
    t = {x["title"]: x for x in parse_report(WQ)["tables"]}
    out = t["Outfall Loading Summary"]
    assert out["columns"][-2:] == ["TSS", "Lead"] and out["units"][-3:] == ["10^6 gal", "lbs", "lbs"]
    assert len(out["rows"][0]) == len(out["columns"])
    assert t["Subcatchment Washoff Summary"]["columns"] == ["Subcatchment", "TSS", "Lead"]
    assert t["Link Pollutant Load Summary"]["object"] == "link"
    gw = t["Groundwater Summary"]
    assert gw["object"] == "subcatchment" and gw["units"][5] == "CFS"
    assert t["Flow Classification Summary"]["columns"][1] == "Adjusted/Actual Length"
    # Units found by position when the heading row has more words than columns.
    assert t["Subcatchment Runoff Summary"]["units"][8:10] == ["10^6 gal", "CFS"]


def test_continuity_blocks_and_routing_notes():
    d = parse_report(WQ)
    c = {x["title"]: x for x in d["continuity"]}
    assert list(c) == [
        "Runoff Quantity Continuity", "Runoff Quality Continuity", "Groundwater Continuity",
        "Flow Routing Continuity", "Quality Routing Continuity",
    ]
    assert c["Runoff Quality Continuity"]["columns"] == ["TSS", "Lead"]
    assert c["Flow Routing Continuity"]["units"] == ["acre-feet", "10^6 gal"]
    assert c["Runoff Quantity Continuity"]["rows"][-1] == ["Continuity Error (%)", -0.032]
    assert "Routing Time Step Summary" in [n["title"] for n in d["diagnostics"]]
