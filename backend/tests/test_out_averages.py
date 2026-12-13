"""Run-averaged hydraulics for the flow share and travel time analysis."""

from pathlib import Path

import pytest

from app.services.output_service import OutputService

OUT = Path(__file__).resolve().parents[2] / "examples" / "Exton_Stormwater" / "Exton_Stormwater.out"


@pytest.mark.skipif(not OUT.is_file(), reason="example results not present")
def test_averages_match_a_direct_mean():
    from openswmm.engine import OutLinkVar, OutputReader

    svc = OutputService()
    r = svc.averages(OUT)
    assert len(r["link_mean_flow"]) == len(r["link_ids"]) > 0
    assert r["period_count"] > 1
    assert r["duration_hours"] > 0
    i = r["link_ids"].index("VC_R70") if "VC_R70" in r["link_ids"] else 0
    with OutputReader(str(OUT)) as out:
        n = int(out.period_count)
        q = [float(out.link_result(p, OutLinkVar.FLOW)[i]) for p in range(n)]
    trap = (sum(q) - 0.5 * (q[0] + q[-1])) / (n - 1)
    assert r["link_mean_flow"][i] == pytest.approx(trap, rel=1e-4)
    assert all(s >= 0 for s in r["link_mean_speed"])
    assert all(0 <= x <= 1 for x in r["link_reversed_share"])
    # Cached on the file
    assert svc.averages(OUT) is r
