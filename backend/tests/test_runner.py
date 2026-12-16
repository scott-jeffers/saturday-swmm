"""Saturday-SWMM Runner: only allowed, paired websites may run models; a job runs and returns results."""

from __future__ import annotations

import io
import time
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

SAMPLE = Path(__file__).resolve().parents[2] / "examples" / "sample.inp"
SITE = "https://saturday-swmm.com"
H = {"X-Saturday-SWMM": "1"}


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("SATURDAY_SWMM_RUNNER_DIR", str(tmp_path / "jobs"))
    from app.main import app
    from app.services import runner_service as rs

    monkeypatch.setattr(rs, "runner_service", rs.RunnerService())
    import app.api.runner as api

    monkeypatch.setattr(api, "runner_service", rs.runner_service)
    return TestClient(app, base_url="http://127.0.0.1:8765")


def _pair(c: TestClient) -> str:
    r = c.post("/api/runner/pair", headers={**H, "Origin": SITE})
    assert r.status_code == 200, r.text
    pid, code = r.json()["id"], r.json()["code"]
    assert len(code) == 7 and code[3] == "-"
    assert c.get(f"/api/runner/pair/{pid}", headers={"Origin": SITE}).json() == {"status": "pending"}
    # The website itself can't approve; the Runner's own page can.
    assert c.post(f"/api/runner/pair/{pid}/allow", headers={**H, "Origin": SITE}).status_code == 403
    pend = c.get("/api/runner/pending").json()["pending"]
    assert [p["code"] for p in pend] == [code]
    assert c.post(f"/api/runner/pair/{pid}/allow", headers=H).status_code == 200
    r = c.get(f"/api/runner/pair/{pid}", headers={"Origin": SITE}).json()
    assert r["status"] == "approved" and r["token"]
    # Handed over once.
    assert c.get(f"/api/runner/pair/{pid}", headers={"Origin": SITE}).json()["status"] == "expired"
    return r["token"]


def test_cors_and_private_network_preflight_only_for_runner_paths(client):
    r = client.options(
        "/api/runner/hello",
        headers={"Origin": SITE, "Access-Control-Request-Method": "GET", "Access-Control-Request-Private-Network": "true"},
    )
    assert r.status_code == 204
    assert r.headers["access-control-allow-origin"] == SITE
    assert r.headers["access-control-allow-private-network"] == "true"
    # Other sites and other API paths get nothing.
    r = client.options("/api/runner/hello", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in r.headers
    r = client.get("/api/projects/current", headers={"Origin": SITE})
    assert "access-control-allow-origin" not in r.headers


def test_pairing_is_required(client):
    hello = client.get("/api/runner/hello", headers={"Origin": SITE}).json()
    assert hello["name"] == "Saturday-SWMM Runner" and hello["paired"] is False and hello["cores"] >= 1
    assert client.get("/api/runner/jobs", headers={"Origin": SITE}).status_code == 401
    assert client.post("/api/runner/pair", headers={**H, "Origin": "https://evil.example"}).status_code == 403
    token = _pair(client)
    assert client.get("/api/runner/hello", headers={"Origin": SITE, "X-Runner-Token": token}).json()["paired"] is True
    assert client.get("/api/runner/jobs", headers={"Origin": SITE, "X-Runner-Token": token}).status_code == 200
    # A token only works for the site it was given to.
    assert client.get("/api/runner/jobs", headers={"Origin": "https://evil.example", "X-Runner-Token": token}).status_code == 403


def test_job_runs_and_returns_results(client, tmp_path, monkeypatch):
    token = _pair(client)
    hdr = {**H, "Origin": SITE, "X-Runner-Token": token}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("model.inp", SAMPLE.read_text())
        z.writestr("../escape.txt", "no")
    r = client.post("/api/runner/jobs?engine=pyswmm&label=Base", content=buf.getvalue(), headers=hdr)
    assert r.status_code == 200, r.text
    jid = r.json()["id"]
    for _ in range(600):
        st = client.get(f"/api/runner/jobs/{jid}", headers=hdr).json()
        if st["status"] in ("completed", "failed", "cancelled"):
            break
        time.sleep(0.2)
    assert st["status"] == "completed", st
    assert {"model.out", "model.rpt", "run.json"} <= set(st["files"])
    assert st["run"]["engine"] == "pyswmm" and st["run"]["inputs"]["model.inp"]
    out = client.get(f"/api/runner/jobs/{jid}/files/model.out", headers=hdr)
    assert out.status_code == 200 and len(out.content) > 1000
    assert client.get(f"/api/runner/jobs/{jid}/files/..%2Fjob.json", headers=hdr).status_code in (400, 404)
    # A path that climbs out of the package was never written.
    assert not list((tmp_path / "jobs").rglob("escape.txt"))

    # A power run sends the model once: later cells run "like" the first, two at a time.
    monkeypatch.setenv("SATURDAY_SWMM_RUNNER_PARALLEL", "2")
    ids = [client.post(f"/api/runner/jobs?engine=pyswmm&like={jid}&label=again", headers=hdr).json()["id"] for _ in range(2)]
    assert client.get("/api/runner/hello", headers=hdr).json()["parallel"] == 2
    from app.services import runner_service as rs

    assert len([w for w in rs.runner_service._workers if w.is_alive()]) == 2
    for i in ids:
        for _ in range(600):
            st = client.get(f"/api/runner/jobs/{i}", headers=hdr).json()
            if st["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.2)
        assert st["status"] == "completed", st
    assert client.post("/api/runner/jobs?like=nope", headers=hdr).status_code == 404


def test_other_local_pages_are_refused_and_allowed_local_sites_must_pair(client, monkeypatch):
    # Another page on this computer (another port) can't use the Runner or approve pairings.
    other = {"Origin": "http://localhost:5173"}
    assert client.get("/api/runner/hello", headers=other).status_code == 403
    assert client.get("/api/runner/pending", headers=other).status_code == 403
    # The Runner's own page is local.
    assert client.get("/api/runner/hello", headers={"Origin": "http://127.0.0.1:8765"}).json()["paired"] is True
    # A local site allowed for testing pairs like the real website.
    monkeypatch.setenv("SATURDAY_SWMM_RUNNER_ORIGINS", "http://localhost:4173")
    test_site = {"Origin": "http://localhost:4173"}
    assert client.get("/api/runner/hello", headers=test_site).json()["paired"] is False
    assert client.get("/api/runner/jobs", headers=test_site).status_code == 401
    assert client.get("/api/runner/pending", headers=test_site).status_code == 403


def test_side_by_side_runs_share_the_cores(tmp_path):
    from app.runner_job import cap_threads

    (tmp_path / "s").mkdir()
    (tmp_path / "m.inp").write_bytes(b"[OPTIONS]\r\nTHREADS              8\r\nFLOW_UNITS CFS\r\n")
    (tmp_path / "s" / "m.inp").write_bytes(b"[OPTIONS]\nthreads 1\n")
    cap_threads(tmp_path, "2")
    assert (tmp_path / "m.inp").read_bytes() == b"[OPTIONS]\r\nTHREADS              2\r\nFLOW_UNITS CFS\r\n"
    assert (tmp_path / "s" / "m.inp").read_bytes() == b"[OPTIONS]\nthreads 1\n"
