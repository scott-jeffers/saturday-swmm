"""Version history: compare restore points, optional Git, project package."""

from __future__ import annotations

import io
import json
import shutil
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

INP = "[OPTIONS]\nFLOW_UNITS CFS\n\n[JUNCTIONS]\nJ1 10 5\nJ2 9 5\n\n[OUTFALLS]\nO1 8 FREE\n\n[CONDUITS]\nC1 J1 J2 100 0.013 0 0\nC2 J2 O1 100 0.013 0 0\n\n[XSECTIONS]\nC1 CIRCULAR 1 0 0 0 1\nC2 CIRCULAR 1 0 0 0 1\n\n[COORDINATES]\nJ1 0 0\nJ2 100 0\nO1 200 0\n"
H = {"X-Saturday-SWMM": "1"}


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    (tmp_path / "m.inp").write_text(INP, encoding="utf-8")
    (tmp_path / "rain.dat").write_text("RG1 2024 6 1 0 0 0.1\n", encoding="utf-8")
    (tmp_path / "m.out").write_bytes(b"x" * 100)
    c = TestClient(app, headers=H)
    assert c.post("/api/projects/open", json={"path": str(tmp_path)}).status_code == 200
    return c


def test_compare_a_version_with_now(client: TestClient, tmp_path: Path) -> None:
    v = client.post("/api/snapshots", json={"label": "Design 1"}).json()
    assert client.patch("/api/model/objects/node/J1", json={"elevation": 12}).status_code == 200
    r = client.get(f"/api/snapshots/{v['id']}/compare").json()
    assert r["counts"]["modified"] == 1
    assert r["changes"][0]["id"] == "J1" and r["changes"][0]["object"] == "node"


def test_project_package_model_only(client: TestClient, tmp_path: Path) -> None:
    client.post("/api/snapshots", json={"label": "Keep me"})
    (tmp_path / "runs" / "r1").mkdir(parents=True)
    (tmp_path / "runs" / "r1" / "run.json").write_text('{"out": "m.out", "rpt": "m.rpt"}', encoding="utf-8")
    z = zipfile.ZipFile(io.BytesIO(client.get("/api/projects/package/full?results=false").content))
    names = [n.split("/", 1)[1] for n in z.namelist()]
    assert "m.inp" in names and "rain.dat" in names
    assert "m.out" not in names and not any(n.startswith("runs/") for n in names)
    assert any(n.startswith("snapshots/") and n.endswith(".inp.z") for n in names)
    manifest = json.loads(z.read(f"{tmp_path.name}/saturday-swmm-project.json"))
    assert manifest["format"] == 1 and manifest["results"] is False and manifest["model"] == "m.inp"


def test_project_package_round_trip_with_results(client: TestClient, tmp_path: Path) -> None:
    (tmp_path / "runs" / "r1").mkdir(parents=True)
    (tmp_path / "runs" / "r1" / "run.json").write_text('{"out": "m.out", "rpt": "m.rpt"}', encoding="utf-8")
    (tmp_path / "runs" / "r1" / "m.out").write_bytes(b"y" * 50)
    (tmp_path / "site-data").mkdir()
    (tmp_path / "site-data" / "nlcd_2021_impervious.tif").write_bytes(b"II*\x00")
    client.post("/api/projects/files", json={"filename": "view.json", "content": '{"c": [-75, 40, 14, 0, 0]}'})
    data = client.get("/api/projects/package/full").content
    z = zipfile.ZipFile(io.BytesIO(data))
    names = [n.split("/", 1)[1] for n in z.namelist()]
    assert {"m.out", "runs/r1/m.out", "runs/r1/run.json", "view.json", "site-data/nlcd_2021_impervious.tif"} <= set(names)
    manifest = json.loads(z.read(f"{tmp_path.name}/saturday-swmm-project.json"))
    assert manifest["results"] is True and manifest["runs"] == 1 and manifest["view"] is True and manifest["site_data"] is True

    # Opening the .zip unpacks it into a new folder beside it and opens that.
    zpath = tmp_path.parent / f"{tmp_path.name}-project.zip"
    zpath.write_bytes(data)
    info = client.post("/api/projects/open", json={"path": str(zpath)}).json()
    folder = Path(info["path"])
    assert folder.parent == tmp_path.parent and folder != tmp_path
    assert (folder / "m.inp").read_text(encoding="utf-8") == INP
    assert (folder / "runs" / "r1" / "m.out").read_bytes() == b"y" * 50
    assert info["has_out"] is True
    runs = client.get("/api/runs/archive").json()["runs"]
    assert [r["id"] for r in runs] == ["r1"]


def test_open_zip_never_writes_outside_its_folder(tmp_path: Path) -> None:
    from app.services import project_bundle

    zpath = tmp_path / "evil.zip"
    with zipfile.ZipFile(zpath, "w") as z:
        z.writestr("m.inp", INP)
        z.writestr("../escape.txt", "no")
        z.writestr("sub/../../escape2.txt", "no")
    folder = project_bundle.unpack(zpath)
    assert (folder / "m.inp").is_file()
    assert not (tmp_path / "escape.txt").exists() and not (tmp_path / "escape2.txt").exists()


@pytest.mark.skipif(not shutil.which("git"), reason="git not installed")
def test_git_commit_on_save(client: TestClient, tmp_path: Path) -> None:
    assert client.get("/api/snapshots/git").json()["repo"] is False
    st = client.post("/api/snapshots/git/init").json()
    assert st["repo"] is True and "*.out" in (tmp_path / ".gitignore").read_text()
    r = client.post("/api/snapshots", json={"label": "First design", "git_commit": True}).json()
    assert r["git"]["commits"][0]["message"] == "First design"


def test_new_model_with_options(tmp_path: Path) -> None:
    c = TestClient(app, headers=H)
    r = c.post(
        "/api/projects/create",
        json={"path": str(tmp_path / "Mill Creek"), "name": "Mill_Creek", "flow_units": "CMS", "infiltration": "GREEN_AMPT", "routing": "KINWAVE", "start_date": "2025-06-01", "crs": "EPSG:32618"},
    )
    assert r.status_code == 200, r.text
    info = r.json()
    assert info["inp_name"] == "Mill_Creek.inp" and info["crs"] == "EPSG:32618"
    text = (tmp_path / "Mill Creek" / "Mill_Creek.inp").read_text()
    assert "FLOW_UNITS           CMS" in text and "GREEN_AMPT" in text and "KINWAVE" in text
    assert "START_DATE           06/01/2025" in text and "END_DATE             06/02/2025" in text
    assert text.startswith("[TITLE]\nMill Creek\n")


def test_import_project_zip_into_documents(client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    home = tmp_path / "home"
    (home / "Documents").mkdir(parents=True)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: home))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Mill Creek/m.inp", INP)
        z.writestr("Mill Creek/.saturday-swmm.json", "{}")
    r = client.post("/api/projects/import?name=Mill%20Creek", content=buf.getvalue(), headers={"Content-Type": "application/zip"})
    assert r.status_code == 200, r.text
    folder = Path(r.json()["path"])
    assert folder == home / "Documents" / "Saturday-SWMM" / "Mill Creek"
    assert (folder / "m.inp").read_text(encoding="utf-8") == INP
    # Opening it again makes a second copy, never overwriting the first.
    r2 = client.post("/api/projects/import?name=Mill%20Creek", content=buf.getvalue(), headers={"Content-Type": "application/zip"})
    assert Path(r2.json()["path"]).name == "Mill Creek (2)"
