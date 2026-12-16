"""Pass Saturday-SWMM Online's requests on to NEER's API (https://api.neer.ai/v1).

NEER's API answers browsers only from its own website, so a page on saturday-swmm.com
can't call it. The Runner on the person's computer can: the page sends each request here
with the person's NEER API key in ``X-NEER-Key``, and it goes on to NEER as
``Authorization: Bearer <key>``. The key is used for that one request and kept nowhere:
not on disk, not in memory after the request, not in any log.

Only NEER's API is reachable this way, plus the signed upload addresses NEER itself handed
out in an answer that came through here (so a page can't use the Runner to reach anything
else).
"""

from __future__ import annotations

import http.client
import json
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Optional
from urllib.parse import urlparse

NEER_API = "https://api.neer.ai/v1"
TIMEOUT_S = 120
_UPLOAD_TTL_S = 6 * 3600

_lock = threading.Lock()
_upload_urls: dict[str, float] = {}  # signed part address -> when it was handed out


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:  # noqa: D401
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _remember_upload_urls(body: bytes) -> None:
    try:
        data = json.loads(body)
    except Exception:
        return
    parts = data.get("parts") if isinstance(data, dict) else None
    if not isinstance(parts, list):
        return
    now = time.time()
    with _lock:
        for k in [u for u, t in _upload_urls.items() if now - t > _UPLOAD_TTL_S]:
            _upload_urls.pop(k, None)
        for p in parts:
            if isinstance(p, dict) and isinstance(p.get("url"), str) and p["url"].startswith("https://"):
                _upload_urls[p["url"]] = now


def forward(method: str, path: str, query: str, key: str, body: Optional[bytes]) -> tuple[int, bytes, str]:
    """One request to NEER's API. Follows a download redirect without the key."""
    if not key:
        return 401, json.dumps({"title": "Add your NEER API key first", "status": 401}).encode(), "application/problem+json"
    clean = "/".join(p for p in path.split("/") if p not in ("", ".", ".."))
    url = f"{NEER_API}/{clean}" + (f"?{query}" if query else "")
    headers = {"Authorization": f"Bearer {key}", "Accept": "application/json, */*", "User-Agent": "Saturday-SWMM Runner"}
    if body:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body or None, method=method, headers=headers)
    try:
        with _opener.open(req, timeout=TIMEOUT_S) as r:
            data, status, ctype = r.read(), r.status, r.headers.get("Content-Type", "application/json")
    except urllib.error.HTTPError as e:
        if e.code in (301, 302, 303, 307, 308) and e.headers.get("Location"):
            # A file: NEER points at its storage for a few minutes. The key stays here.
            loc = e.headers["Location"]
            if urlparse(loc).scheme != "https":
                return 502, b'{"title":"Unexpected download address"}', "application/problem+json"
            with urllib.request.urlopen(urllib.request.Request(loc, headers={"User-Agent": "Saturday-SWMM Runner"}), timeout=TIMEOUT_S) as r2:
                return 200, r2.read(), r2.headers.get("Content-Type", "application/octet-stream")
        return e.code, e.read(), e.headers.get("Content-Type", "application/problem+json")
    except urllib.error.URLError as e:
        return 502, json.dumps({"title": f"Couldn't reach NEER: {e.reason}", "status": 502}).encode(), "application/problem+json"
    if method == "POST" and clean == "uploads" and status < 300:
        _remember_upload_urls(data)
    return status, data, ctype


def put_part(url: str, body: bytes) -> tuple[int, Optional[str]]:
    """Send one part of an upload to the signed address NEER gave for it. Returns its ETag."""
    with _lock:
        known = url in _upload_urls
    if not known:
        return 403, None
    # http.client, not urllib: urllib adds a Content-Type, and the address is signed without one.
    u = urlparse(url)
    if u.scheme != "https" or not u.hostname:
        return 400, None
    conn = http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=TIMEOUT_S * 5)
    try:
        conn.request("PUT", u.path + (f"?{u.query}" if u.query else ""), body=body, headers={"Content-Length": str(len(body))})
        r = conn.getresponse()
        r.read()
        return r.status, r.getheader("ETag")
    except OSError:
        return 502, None
    finally:
        conn.close()
