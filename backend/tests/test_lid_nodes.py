"""OpenSWMM storage-node LIDs: Check model, EPA SWMM runs, engine choice, deletes."""

import re
import shutil
from pathlib import Path

from fastapi.testclient import TestClient

from app.services.epa_inp import node_lid_designs, sanitize_for_pyswmm
from app.services.lid_reports import without_engine_rejected_comments

EX = Path(__file__).resolve().parents[2] / "examples" / "Storage_LID"
H = {"X-Saturday-SWMM": "1"}


def _open(tmp_path: Path) -> tuple[TestClient, Path]:
    from app.main import app

    proj = tmp_path / "p"
    proj.mkdir()
    shutil.copy(EX / "Storage_LID.inp", proj / "p.inp")
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    assert c.post("/api/projects/open", json={"path": str(proj)}, headers=H).status_code == 200
    return c, proj / "p.inp"


def _msgs(c: TestClient) -> str:
    return " | ".join(i["message"] for i in c.get("/api/model/check").json()["issues"])


def test_example_checks_clean_and_picks_openswmm(tmp_path):
    c, _ = _open(tmp_path)
    r = c.get("/api/model/check").json()
    assert r["errors"] == 0, r["issues"]
    from app.services.project_service import project_service

    assert project_service.get_simulation_engine_choice() == "auto"
    eng, why = project_service.resolve_simulation_engine()
    assert eng == "openswmm" and "storage-node LID" in why


def test_check_catches_depth_routing_and_anchor_mistakes(tmp_path):
    c, p = _open(tmp_path)
    t = p.read_text()
    t = re.sub(r"^(BIO1\s+100\s+)3\.5", r"\g<1>3.0", t, flags=re.M)
    t = re.sub(r"^FLOW_ROUTING\s+DYNWAVE", "FLOW_ROUTING KINWAVE", t, flags=re.M)
    t = t.replace("UD               3          BOTTOM", "UD               7          BOTTOM\nC1 1 TOP")
    p.write_text(t)
    m = _msgs(c)
    assert "max depth (3 ft) must equal the LID layers' total (42 in = 3.5 ft)" in m
    assert "need dynamic wave routing" in m
    assert "has layers 1 to 3; the anchor names layer 7" in m
    assert "Link C1 has a layer anchor but neither end is" in m


def test_check_catches_bad_designs_and_assignments(tmp_path):
    c, p = _open(tmp_path)
    t = p.read_text()
    t = t.replace("Bioretention     MEDIA      18         0.45       0.20", "Bioretention     MEDIA      18         0.45       0.50")
    t = t.replace("BIO1             Bioretention     10", "BIO1             Bioretention     10\nJ1 Bioretention 0\nBIO1 Missing 0")
    p.write_text(t)
    m = _msgs(c)
    assert "wilting point < field capacity < porosity" in m
    assert "J1 has a storage-node LID but isn't a storage node" in m
    assert "BIO1 is given more than one LID" in m
    assert "uses LID Missing, which isn't in LID controls" in m


def test_epa_run_copy_drops_node_lids_but_keeps_the_storage(tmp_path):
    text = (EX / "Storage_LID.inp").read_text()
    assert node_lid_designs(text) == {"Bioretention"}
    body, rep = sanitize_for_pyswmm(text)
    for sec in ("LID_NODES", "LID_NODE_OUTLETS", "LID_LAYER_TREATMENT"):
        assert f"[{sec}]" not in body and sec in rep.removed_sections
    data = [ln for ln in body.splitlines() if ln.strip() and not ln.lstrip().startswith(";")]
    assert not any(ln.startswith("Bioretention") for ln in data) and rep.removed_node_lids == ["Bioretention"]
    assert "QUALITY_SOLVER" not in body and rep.removed_options == ["QUALITY_SOLVER"]
    assert re.search(r"^BIO1\s+100\s+3\.5", body, re.M)
    assert "[LID_CONTROLS]" in body  # the (now empty) section stays harmless


def test_epa_swmm_runs_the_example_as_plain_storage(tmp_path):
    import pytest

    pyswmm = pytest.importorskip("pyswmm")
    body, _ = sanitize_for_pyswmm((EX / "Storage_LID.inp").read_text())
    inp = tmp_path / "epa.inp"
    inp.write_text(body)
    with pyswmm.Simulation(str(inp)) as sim:
        for _ in sim:
            pass


def test_treatment_comments_are_removed_for_the_engine():
    text = "[LID_LAYER_TREATMENT]\n;;Control Layer\n; note\nCell 1 TSS 30 0 -\n[LID_NODES]\n;;keep\nS Cell 0\n"
    out, changed = without_engine_rejected_comments(text)
    assert changed and ";;Control" not in out and "; note" not in out
    assert "Cell 1 TSS 30 0 -" in out and ";;keep" in out


def test_deleting_the_node_or_link_removes_its_lid_rows(tmp_path):
    c, p = _open(tmp_path)
    assert c.delete("/api/model/objects/link/UD", headers=H).status_code == 200
    assert not re.search(r"^UD\s", p.read_text().split("[LID_NODE_OUTLETS]")[1].split("[")[0], re.M)
    r = c.delete("/api/model/objects/node/BIO1?cascade=true", headers=H)
    # subcatchments drain to BIO1, so the delete is refused until they are re-pointed
    assert r.status_code == 409
    t = re.sub(r"^(LOT|ROOF)(\s+RG1\s+)BIO1", r"\1\2J1", p.read_text(), flags=re.M)
    p.write_text(t)
    assert c.delete("/api/model/objects/node/BIO1?cascade=true", headers=H).status_code == 200
    body = p.read_text().split("[LID_NODES]")[1].split("[")[0]
    assert "BIO1" not in body


def test_openswmm_runs_the_example(tmp_path):
    import pytest

    pytest.importorskip("openswmm")
    from openswmm.engine import Solver

    proj = tmp_path / "r"
    proj.mkdir()
    shutil.copy(EX / "Storage_LID.inp", proj / "m.inp")
    text = (proj / "m.inp").read_text()
    text = re.sub(r"^END_DATE\s+\S+", "END_DATE 06/01/2024", text, flags=re.M)
    text = re.sub(r"^END_TIME\s+\S+", "END_TIME 14:00:00", text, flags=re.M)
    (proj / "m.inp").write_text(text)
    with Solver(str(proj / "m.inp"), str(proj / "m.rpt"), str(proj / "m.out")) as s:
        while True:
            e = s.step()
            if not e or e.total_seconds() <= 0:
                break
    rpt = (proj / "m.rpt").read_text(errors="replace")
    assert "LID Storage Moisture Profile: BIO1" in rpt


def _richards_issues(lines: str) -> list[str]:
    from app.services import lid_nodes
    from app.services.inp_model_service import InpModelService
    import tempfile, pathlib

    with tempfile.TemporaryDirectory() as d:
        p = pathlib.Path(d) / "m.inp"
        p.write_text(
            "[LID_CONTROLS]\nRoof NODE\nRoof SURFACE 25 0.8\nRoof MEDIA 100 0.45 0.30 0.10 150 10 60\n"
            "Roof AGGREGATE 25 0.40 2000\nRoof BOTTOM 0 0\n\n[LID_RICHARDS]\n" + lines + "\n"
        )
        model = InpModelService().parse_file_uncached(p)
    out: list[str] = []
    lid_nodes.check_richards(model, lambda sev, msg, *a: out.append(msg), lid_nodes.lid_designs(model))
    return out


def test_richards_rows_that_the_engine_accepts_pass():
    assert _richards_issues("Roof OPTIONS 8 1e-7 1e-5 30\nRoof 2 0.05 25 2.0 0.5 1e-4\nRoof 3 0.02 30 2.5 0.5 1e-4") == []


def test_richards_rows_the_engine_refuses_are_reported():
    msgs = _richards_issues("Roof OPTIONS 0 1e-7 1e-5 30\nRoof 2 0.2 25 1.0 0.5 1e-4\nRoof 1 0.05 25 2 0.5 1e-4\nGhost 2 0.05 25 2 0.5 1e-4")
    text = " | ".join(msgs)
    assert "OPTIONS row needs cells" in text
    assert "below the wilting point" in text
    assert "n > 1" in text
    assert "layer 1, which isn't a media or aggregate layer" in text
    assert "Ghost, which isn't a storage-node" in text
    assert "layer(s) 3 have no retention values" in text
