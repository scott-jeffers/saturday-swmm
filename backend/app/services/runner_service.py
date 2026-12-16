"""Saturday-SWMM Runner: run models for Saturday-SWMM Online on this computer.

Saturday-SWMM Online runs 1D models in the browser (EPA SWMM 5.2 in WebAssembly). A 2D
model needs OpenSWMM 6, which can't run in a page. The Runner is this same local server
(Desktop counts as a Runner), letting the website hand it a model, run it here on all
cores, and fetch the results back. Nothing leaves the computer.

Who may use it:

* Only pages from :data:`ALLOWED_ORIGINS` (saturday-swmm.com, plus any in
  ``SATURDAY_SWMM_RUNNER_ORIGINS``) can reach it from the browser at all (CORS).
* Even they must be **paired** first: the page asks, the Runner shows a short code on its
  own page (http://127.0.0.1:<port>/runner) and in its console, and the person clicks
  Allow there. Only a request from the Runner's own page can approve. The page then gets a
  token it sends as ``X-Runner-Token`` on every job call.

Jobs run one at a time, each in its own process (``python -m app.runner_job``), so a run
started here never touches a project open in Desktop and two runs never fight for cores.
"""

from __future__ import annotations

import io
import json
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from collections import deque
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException

#: Websites that may use the Runner (after pairing).
DEFAULT_ORIGINS = ("https://saturday-swmm.com", "https://www.saturday-swmm.com")
#: Finished jobs kept on disk (results fetched or not); older ones are deleted.
KEEP_JOBS = 30


def parallel_runs() -> int:
    """How many runs go at once (a power run's scenario x storm cells): half the cores, up to 4,
    or SATURDAY_SWMM_RUNNER_PARALLEL."""
    try:
        n = int(os.environ.get("SATURDAY_SWMM_RUNNER_PARALLEL", "0"))
    except ValueError:
        n = 0
    return max(1, n or min(4, (os.cpu_count() or 2) // 2))
#: Largest model package accepted (the model, scenarios, storms and a 2D mesh; no results).
MAX_PACKAGE_BYTES = 2_000_000_000
#: A pairing request nobody answered expires.
PAIR_TTL_S = 600
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I


def allowed_origins() -> set[str]:
    extra = os.environ.get("SATURDAY_SWMM_RUNNER_ORIGINS", "")
    return set(DEFAULT_ORIGINS) | {o.strip().rstrip("/") for o in extra.split(",") if o.strip()}


def is_local_origin(origin: Optional[str]) -> bool:
    """No Origin (same-origin GET, curl) or the Runner's own page. A website allowed to use
    the Runner (even one on localhost, while testing) is not local: it pairs like any other.
    The API refuses other local pages (api/runner.py _origin), so this needs no port check."""
    if not origin:
        return True
    if origin in allowed_origins():
        return False
    try:
        from urllib.parse import urlparse

        host = urlparse(origin).hostname or ""
    except Exception:
        return False
    return host in ("127.0.0.1", "localhost", "::1")


def _jobs_root() -> Path:
    base = os.environ.get("SATURDAY_SWMM_RUNNER_DIR")
    root = Path(base) if base else Path.home() / "Saturday-SWMM" / "runner-jobs"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _engine_versions() -> dict[str, Optional[str]]:
    from app.services.run_archive_service import engine_version

    return {"openswmm": engine_version("openswmm"), "pyswmm": engine_version("pyswmm")}


class RunnerService:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._pairs: dict[str, dict[str, Any]] = {}  # id -> {code, origin, at, status, token}
        self._tokens: dict[str, dict[str, Any]] = {}  # token -> {origin, at}
        self._jobs: dict[str, dict[str, Any]] = {}  # id -> {dir, proc, queued_at, ...}
        self._queue: deque[str] = deque()
        self._workers: list[threading.Thread] = []
        self._tokens_path: Optional[Path] = None

    # ------------------------------------------------------------- pairing
    def _token_file(self) -> Path:
        return _jobs_root().parent / "runner-tokens.json"

    def _load_tokens(self) -> None:
        if self._tokens_path is not None:
            return
        self._tokens_path = self._token_file()
        try:
            data = json.loads(self._tokens_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                self._tokens = {k: v for k, v in data.items() if isinstance(v, dict)}
        except Exception:
            self._tokens = {}

    def _save_tokens(self) -> None:
        try:
            self._token_file().write_text(json.dumps(self._tokens, indent=1), encoding="utf-8")
        except OSError:
            pass

    def token_ok(self, token: Optional[str], origin: Optional[str]) -> bool:
        if is_local_origin(origin):
            return True  # the Runner's own page and Desktop itself
        if not token:
            return False
        with self._lock:
            self._load_tokens()
            t = self._tokens.get(token)
            return bool(t) and t.get("origin") == origin

    def require(self, token: Optional[str], origin: Optional[str]) -> None:
        if origin and not is_local_origin(origin) and origin not in allowed_origins():
            raise HTTPException(status_code=403, detail="This website may not use the Runner")
        if not self.token_ok(token, origin):
            raise HTTPException(status_code=401, detail="Pair this page with the Runner first")

    def request_pair(self, origin: Optional[str]) -> dict[str, Any]:
        if not origin or origin not in allowed_origins():
            raise HTTPException(status_code=403, detail="This website may not use the Runner")
        code = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
        pid = secrets.token_urlsafe(16)
        with self._lock:
            self._expire_pairs()
            self._pairs[pid] = {"code": code, "origin": origin, "at": time.time(), "status": "pending"}
        print(f"Saturday-SWMM Runner: {origin} asks to run models here. Code {code[:3]}-{code[3:]}. "
              f"Allow it on the Runner page.", flush=True)
        return {"id": pid, "code": f"{code[:3]}-{code[3:]}"}

    def _expire_pairs(self) -> None:
        now = time.time()
        for pid in [p for p, v in self._pairs.items() if now - v["at"] > PAIR_TTL_S]:
            self._pairs.pop(pid, None)

    def pair_status(self, pid: str, origin: Optional[str]) -> dict[str, Any]:
        with self._lock:
            self._expire_pairs()
            p = self._pairs.get(pid)
            if not p or p["origin"] != origin:
                return {"status": "expired"}
            if p["status"] == "approved":
                self._pairs.pop(pid, None)  # the token is handed over once
                return {"status": "approved", "token": p["token"]}
            return {"status": p["status"]}

    def pending(self) -> list[dict[str, Any]]:
        with self._lock:
            self._expire_pairs()
            return [
                {"id": k, "code": f"{v['code'][:3]}-{v['code'][3:]}", "origin": v["origin"], "asked": datetime.fromtimestamp(v["at"]).isoformat(timespec="seconds")}
                for k, v in self._pairs.items()
                if v["status"] == "pending"
            ]

    def answer_pair(self, pid: str, allow: bool) -> dict[str, Any]:
        with self._lock:
            p = self._pairs.get(pid)
            if not p or p["status"] != "pending":
                raise HTTPException(status_code=404, detail="That request has expired")
            if not allow:
                p["status"] = "denied"
                return {"status": "denied"}
            self._load_tokens()
            token = secrets.token_urlsafe(32)
            self._tokens[token] = {"origin": p["origin"], "at": datetime.now().isoformat(timespec="seconds")}
            self._save_tokens()
            p.update(status="approved", token=token)
            return {"status": "approved"}

    def paired_sites(self) -> list[dict[str, Any]]:
        with self._lock:
            self._load_tokens()
            return [{"origin": v.get("origin"), "since": v.get("at"), "id": k[:6]} for k, v in self._tokens.items()]

    def forget(self, short_id: str) -> dict[str, Any]:
        with self._lock:
            self._load_tokens()
            for k in [k for k in self._tokens if k[:6] == short_id]:
                self._tokens.pop(k, None)
            self._save_tokens()
        return {"paired": self.paired_sites()}

    # ---------------------------------------------------------------- jobs
    def hello(self, token: Optional[str], origin: Optional[str]) -> dict[str, Any]:
        from app.version import APP_VERSION

        with self._lock:
            running = sum(1 for j in self._jobs.values() if j.get("state") == "running")
            queued = len(self._queue)
        return {
            "name": "Saturday-SWMM Runner",
            "version": APP_VERSION,
            "engines": _engine_versions(),
            "cores": os.cpu_count() or 1,
            "paired": self.token_ok(token, origin) if not is_local_origin(origin) else True,
            "running": running,
            "queued": queued,
            "parallel": parallel_runs(),
        }

    def submit(self, data: bytes, *, scenario: str, storm: str, engine: str, label: str = "", like: str = "") -> dict[str, Any]:
        """Queue a run of the project folder sent as a .zip, or (``like``, no body) of the same
        folder as an earlier run: a power run sends the model once for all its cells."""
        if like and not data:
            return self._submit_like(like, scenario=scenario, storm=storm, engine=engine, label=label)
        if len(data) > MAX_PACKAGE_BYTES:
            raise HTTPException(status_code=413, detail="The model package is too large")
        if engine not in ("auto", "openswmm", "pyswmm"):
            raise HTTPException(status_code=400, detail=f"Unknown engine {engine!r}")
        jid = datetime.now().strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(3)
        d = _jobs_root() / jid
        proj = d / "project"
        proj.mkdir(parents=True)
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                base = proj.resolve()
                for info in z.infolist():
                    if info.is_dir():
                        continue
                    parts = [p for p in info.filename.replace("\\", "/").split("/") if p not in ("", ".")]
                    if not parts or ".." in parts or ":" in parts[0]:
                        continue
                    target = base.joinpath(*parts)
                    if not target.resolve().is_relative_to(base):
                        continue
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with z.open(info) as src, open(target, "wb") as out:
                        shutil.copyfileobj(src, out)
        except zipfile.BadZipFile as exc:
            shutil.rmtree(d, ignore_errors=True)
            raise HTTPException(status_code=400, detail="The model package isn't a .zip") from exc
        if not any(proj.glob("*.inp")):
            shutil.rmtree(d, ignore_errors=True)
            raise HTTPException(status_code=400, detail="The package has no model (.inp) at its top")
        return self._queue_job(jid, d, scenario=scenario, storm=storm, engine=engine, label=label)

    def _submit_like(self, like: str, *, scenario: str, storm: str, engine: str, label: str) -> dict[str, Any]:
        if engine not in ("auto", "openswmm", "pyswmm"):
            raise HTTPException(status_code=400, detail=f"Unknown engine {engine!r}")
        src = self._get(like)["dir"] / "package"
        if not src.is_dir():
            raise HTTPException(status_code=404, detail="That run's model is no longer kept: send the model again")
        jid = datetime.now().strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(3)
        d = _jobs_root() / jid
        shutil.copytree(src, d / "project")
        return self._queue_job(jid, d, scenario=scenario, storm=storm, engine=engine, label=label)

    def _queue_job(self, jid: str, d: Path, *, scenario: str, storm: str, engine: str, label: str) -> dict[str, Any]:
        # A clean copy of the folder as sent, for later runs "like" this one (the run writes into project/).
        shutil.copytree(d / "project", d / "package")
        job = {"scenario": scenario or "base", "storm": storm or "model", "engine": engine, "label": label}
        (d / "job.json").write_text(json.dumps(job, indent=1), encoding="utf-8")
        (d / "status.json").write_text(json.dumps({"status": "queued", "progress": 0.0, "message": "Waiting for a free slot"}), encoding="utf-8")
        with self._lock:
            self._jobs[jid] = {"dir": d, "state": "queued", "proc": None, **job}
            self._queue.append(jid)
            self._kick()
        return self.job(jid)

    def _kick(self) -> None:
        self._workers = [w for w in self._workers if w.is_alive()]
        busy = sum(1 for j in self._jobs.values() if j.get("state") == "running")
        while len(self._workers) < min(parallel_runs(), busy + len(self._queue)):
            w = threading.Thread(target=self._work, name=f"runner-jobs-{len(self._workers)}", daemon=True)
            self._workers.append(w)
            w.start()

    def _work(self) -> None:
        while True:
            with self._lock:
                if not self._queue:
                    self._workers = [w for w in self._workers if w is not threading.current_thread()]
                    return
                jid = self._queue.popleft()
                j = self._jobs.get(jid)
                if not j or j["state"] != "queued":
                    continue
                j["state"] = "running"
            root = Path(__file__).resolve().parents[2]
            env = {**os.environ, "PYTHONPATH": os.pathsep.join([str(root), os.environ.get("PYTHONPATH", "")]).rstrip(os.pathsep)}
            # OpenSWMM's 2D solver is multithreaded (OpenMP): runs side by side share the cores
            # instead of each taking all of them, which slows every run many times over.
            share = str(max(1, (os.cpu_count() or 1) // parallel_runs()))
            env.setdefault("OMP_NUM_THREADS", share)
            env.setdefault("OMP_WAIT_POLICY", "PASSIVE")
            env["SATURDAY_SWMM_RUN_THREADS"] = share  # runner_job caps the model's THREADS option
            log = open(j["dir"] / "job.log", "wb")
            try:
                proc = subprocess.Popen([sys.executable, "-m", "app.runner_job", str(j["dir"])], cwd=str(root), env=env, stdout=log, stderr=subprocess.STDOUT)
                with self._lock:
                    j["proc"] = proc
                proc.wait()
            finally:
                log.close()
            with self._lock:
                st = self._read_status(j["dir"])
                if st.get("status") in (None, "running", "queued"):
                    st.update(status="failed", error=st.get("error") or "The engine stopped without finishing")
                    (j["dir"] / "status.json").write_text(json.dumps(st), encoding="utf-8")
                j["state"] = st["status"]
                j["proc"] = None
                self._prune()

    @staticmethod
    def _read_status(d: Path) -> dict[str, Any]:
        try:
            data = json.loads((d / "status.json").read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _get(self, jid: str) -> dict[str, Any]:
        with self._lock:
            j = self._jobs.get(jid)
        if not j:
            raise HTTPException(status_code=404, detail="No such run")
        return j

    def job(self, jid: str) -> dict[str, Any]:
        j = self._get(jid)
        st = self._read_status(j["dir"])
        st.pop("trace", None)
        with self._lock:
            ahead = list(self._queue).index(jid) if jid in self._queue else 0
        return {"id": jid, "scenario": j["scenario"], "storm": j["storm"], "engine": st.get("engine") or j["engine"], "label": j.get("label", ""), "ahead": ahead, **st}

    def jobs(self) -> list[dict[str, Any]]:
        with self._lock:
            ids = list(self._jobs)
        return [self.job(i) for i in reversed(ids)]

    def cancel(self, jid: str) -> dict[str, Any]:
        j = self._get(jid)
        with self._lock:
            if j["state"] == "queued":
                j["state"] = "cancelled"
                if jid in self._queue:
                    self._queue.remove(jid)
                (j["dir"] / "status.json").write_text(json.dumps({"status": "cancelled", "progress": 0.0, "message": "Cancelled"}), encoding="utf-8")
            elif j["state"] == "running":
                (j["dir"] / "cancel").write_text("1")
        return self.job(jid)

    def file(self, jid: str, name: str) -> Path:
        j = self._get(jid)
        if "/" in name or "\\" in name or name.startswith("."):
            raise HTTPException(status_code=400, detail="Bad file name")
        f = j["dir"] / "results" / name
        if not f.is_file():
            raise HTTPException(status_code=404, detail="No such result file")
        return f

    def _prune(self) -> None:
        done = [k for k, v in self._jobs.items() if v["state"] in ("completed", "failed", "cancelled")]
        for k in done[:-KEEP_JOBS]:
            shutil.rmtree(self._jobs[k]["dir"], ignore_errors=True)
            self._jobs.pop(k, None)


runner_service = RunnerService()
