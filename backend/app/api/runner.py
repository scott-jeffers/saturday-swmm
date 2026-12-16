"""Saturday-SWMM Runner API: pairing, jobs and results for Saturday-SWMM Online.

See app/services/runner_service.py for what the Runner is and who may use it. Only the
paths under ``/api/runner/`` are open to the website (RunnerCorsMiddleware below); the rest
of the local API stays same-origin.
"""

from __future__ import annotations

from typing import Any, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response

from app.services.runner_service import allowed_origins, is_local_origin, runner_service

router = APIRouter(prefix="/api/runner", tags=["runner"])
PREFIX = "/api/runner/"


def _origin(request: Request) -> Optional[str]:
    """The calling page. Another page served from this computer (a different port) is refused
    unless it is an allowed website: only the Runner's own page counts as local."""
    origin = request.headers.get("origin")
    if origin and origin not in allowed_origins() and is_local_origin(origin):
        if urlparse(origin).netloc != request.headers.get("host", ""):
            raise HTTPException(status_code=403, detail="Only the Runner's own page or an allowed website may use the Runner")
    return origin


@router.get("/hello")
def hello(request: Request, x_runner_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
    """What this Runner can run, and whether the calling page is paired. No pairing needed."""
    return runner_service.hello(x_runner_token, _origin(request))


@router.post("/pair")
def pair(request: Request) -> dict[str, Any]:
    """A page asks to be paired: returns a request id and the code the Runner shows."""
    return runner_service.request_pair(_origin(request))


@router.get("/pair/{pid}")
def pair_status(pid: str, request: Request) -> dict[str, Any]:
    """pending, denied, expired, or approved with the token (handed over once)."""
    return runner_service.pair_status(pid, _origin(request))


def _local_only(request: Request) -> None:
    if not is_local_origin(_origin(request)):
        raise HTTPException(status_code=403, detail="Only the Runner's own page can do this")


@router.get("/pending")
def pending(request: Request) -> dict[str, Any]:
    _local_only(request)
    return {"pending": runner_service.pending(), "paired": runner_service.paired_sites()}


@router.post("/pair/{pid}/{answer}")
def answer(pid: str, answer: str, request: Request) -> dict[str, Any]:
    _local_only(request)
    if answer not in ("allow", "deny"):
        raise HTTPException(status_code=400, detail="allow or deny")
    return runner_service.answer_pair(pid, answer == "allow")


@router.delete("/paired/{short_id}")
def forget(short_id: str, request: Request) -> dict[str, Any]:
    _local_only(request)
    return runner_service.forget(short_id)


@router.post("/jobs")
async def submit(
    request: Request,
    scenario: str = Query(default="base"),
    storm: str = Query(default="model"),
    engine: str = Query(default="auto"),
    label: str = Query(default=""),
    like: str = Query(default=""),
    x_runner_token: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    """Run a model: the body is the project folder as a .zip (no results needed), or empty with
    ``like`` = an earlier run's id to run the same folder again (another scenario or storm)."""
    runner_service.require(x_runner_token, _origin(request))
    return runner_service.submit(await request.body(), scenario=scenario, storm=storm, engine=engine, label=label, like=like)


@router.get("/jobs")
def jobs(request: Request, x_runner_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
    runner_service.require(x_runner_token, _origin(request))
    return {"jobs": runner_service.jobs()}


@router.get("/jobs/{jid}")
def job(jid: str, request: Request, x_runner_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
    runner_service.require(x_runner_token, _origin(request))
    return runner_service.job(jid)


@router.post("/jobs/{jid}/cancel")
def cancel(jid: str, request: Request, x_runner_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
    runner_service.require(x_runner_token, _origin(request))
    return runner_service.cancel(jid)


@router.get("/jobs/{jid}/files/{name}")
def file(jid: str, name: str, request: Request, x_runner_token: Optional[str] = Header(default=None)) -> FileResponse:
    runner_service.require(x_runner_token, _origin(request))
    return FileResponse(runner_service.file(jid, name), media_type="application/octet-stream")


@router.api_route("/neer/{path:path}", methods=["GET", "POST", "PATCH", "DELETE"], include_in_schema=False)
async def neer(
    path: str,
    request: Request,
    x_runner_token: Optional[str] = Header(default=None),
    x_neer_key: Optional[str] = Header(default=None),
) -> Response:
    """NEER's API for a paired page that NEER doesn't answer itself (services/neer_relay.py).
    The page's NEER key comes in X-NEER-Key, goes on to NEER, and is kept nowhere."""
    import asyncio

    from app.services import neer_relay

    runner_service.require(x_runner_token, _origin(request))
    body = await request.body() if request.method in ("POST", "PATCH") else None
    status, data, ctype = await asyncio.to_thread(neer_relay.forward, request.method, path, request.url.query, x_neer_key or "", body)
    return Response(content=data, status_code=status, media_type=ctype)


@router.put("/neer-part", include_in_schema=False)
async def neer_part(request: Request, url: str = Query(...), x_runner_token: Optional[str] = Header(default=None)) -> JSONResponse:
    """One part of a NEER upload, to the signed address NEER gave for it (and only such an address)."""
    import asyncio

    from app.services import neer_relay

    runner_service.require(x_runner_token, _origin(request))
    status, etag = await asyncio.to_thread(neer_relay.put_part, url, await request.body())
    if status == 403:
        raise HTTPException(status_code=403, detail="Not an upload address NEER gave out")
    if status >= 300 or not etag:
        raise HTTPException(status_code=502, detail=f"NEER's storage answered {status}")
    return JSONResponse({"etag": etag})


page_router = APIRouter()


@page_router.get("/runner", response_class=HTMLResponse, include_in_schema=False)
def runner_page() -> str:
    """The Runner's own page: who asks to pair (Allow / Deny), paired sites and runs."""
    from app.version import APP_VERSION

    return RUNNER_PAGE.replace("{{VERSION}}", APP_VERSION)


class RunnerCorsMiddleware:
    """CORS and Chrome's Local Network Access for ``/api/runner/*`` only, and only for
    allowed websites. Outermost, so even refusals reach the page readable."""

    ALLOW_HEADERS = "Content-Type, X-Saturday-SWMM, X-Runner-Token, X-NEER-Key"

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope.get("type") != "http" or not scope.get("path", "").startswith(PREFIX):
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers") or []}
        origin = headers.get("origin")
        if not origin or origin not in allowed_origins():
            await self.app(scope, receive, send)
            return
        cors = [
            (b"access-control-allow-origin", origin.encode("latin-1")),
            (b"vary", b"Origin"),
        ]
        if scope.get("method") == "OPTIONS" and "access-control-request-method" in headers:
            out = cors + [
                (b"access-control-allow-methods", b"GET, POST, PUT, PATCH, DELETE, OPTIONS"),
                (b"access-control-allow-headers", self.ALLOW_HEADERS.encode()),
                (b"access-control-max-age", b"600"),
                (b"content-length", b"0"),
            ]
            # Chrome's Local Network Access / Private Network Access preflight.
            if "access-control-request-private-network" in headers:
                out.append((b"access-control-allow-private-network", b"true"))
            await send({"type": "http.response.start", "status": 204, "headers": out})
            await send({"type": "http.response.body", "body": b""})
            return

        async def send_with_cors(message: dict) -> None:
            if message["type"] == "http.response.start":
                message = {**message, "headers": [*message.get("headers", []), *cors]}
            await send(message)

        await self.app(scope, receive, send_with_cors)


RUNNER_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Saturday-SWMM Runner</title>
<style>
body{font:14px/1.5 Inter,'Segoe UI',system-ui,sans-serif;margin:0;background:#f5f6f4;color:#16202a}
main{max-width:720px;margin:40px auto;padding:0 20px}
h1{font-size:20px;margin:0 0 4px} h2{font-size:15px;margin:28px 0 8px}
.muted{color:#66717b} .card{background:#fff;border:1px solid #e3e6e4;border-radius:10px;padding:14px 16px;margin:8px 0}
.code{font:600 22px ui-monospace,Consolas,monospace;letter-spacing:3px}
button{font:inherit;padding:6px 14px;border-radius:7px;border:1px solid #cdd2cf;background:#fff;cursor:pointer;margin-left:6px}
button.pri{background:#0a62c2;border-color:#0a62c2;color:#fff}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.bar{height:6px;background:#e3e6e4;border-radius:3px;overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;background:#0a62c2}
</style></head><body><main>
<h1>Saturday-SWMM Runner</h1>
<div class="muted">Version {{VERSION}}. Runs models for Saturday-SWMM Online on this computer. Models and results stay here. Keep this window open while you work.</div>
<h2>Asking to run models here</h2><div id="pending"><div class="muted">No requests. Press Run in Saturday-SWMM Online to pair it.</div></div>
<h2>Runs</h2><div id="jobs"><div class="muted">None yet.</div></div>
<h2>Allowed websites</h2><div id="paired"><div class="muted">None.</div></div>
</main><script>
const H={'X-Saturday-SWMM':'1'};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function answer(id,a){await fetch('/api/runner/pair/'+id+'/'+a,{method:'POST',headers:H});tick()}
async function forget(id){await fetch('/api/runner/paired/'+id,{method:'DELETE',headers:H});tick()}
async function cancel(id){await fetch('/api/runner/jobs/'+id+'/cancel',{method:'POST',headers:H});tick()}
let asked=0;
async function tick(){
 try{
  const p=await (await fetch('/api/runner/pending')).json();
  document.getElementById('pending').innerHTML=p.pending.length?p.pending.map(x=>`<div class="card row"><div><div class="code">${esc(x.code)}</div><div class="muted">${esc(x.origin)} wants to run models on this computer. Check this code matches the one on that page.</div></div><div><button onclick="answer('${x.id}','deny')">Deny</button><button class="pri" onclick="answer('${x.id}','allow')">Allow</button></div></div>`).join(''):'<div class="muted">No requests. Press Run in Saturday-SWMM Online to pair it.</div>';
  if(p.pending.length>asked){try{window.focus()}catch(e){}} asked=p.pending.length;
  document.getElementById('paired').innerHTML=p.paired.length?p.paired.map(x=>`<div class="card row"><div>${esc(x.origin)}<div class="muted">since ${esc(x.since)}</div></div><button onclick="forget('${x.id}')">Remove</button></div>`).join(''):'<div class="muted">None.</div>';
  const j=await (await fetch('/api/runner/jobs')).json();
  document.getElementById('jobs').innerHTML=j.jobs.length?j.jobs.slice(0,12).map(x=>`<div class="card"><div class="row"><div><b>${esc(x.label||x.id)}</b> <span class="muted">${esc(x.engine)} · ${esc(x.scenario)} · ${esc(x.storm)}</span></div><div>${esc(x.status)}${x.status==='running'||x.status==='queued'?`<button onclick="cancel('${x.id}')">Stop</button>`:''}</div></div>${x.status==='running'?`<div class="bar"><i style="width:${Math.max(2,x.progress||0)}%"></i></div><div class="muted">${esc(x.message)}</div>`:''}${x.error?`<div class="muted">${esc(x.error)}</div>`:''}</div>`).join(''):'<div class="muted">None yet.</div>';
 }catch(e){}
}
tick();setInterval(tick,1000);
</script></body></html>
"""
