"""Run in NEER through the Runner: the page's NEER key goes on to NEER for that one request
and is kept nowhere; only a paired site may use it; only NEER's own upload addresses."""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.request

import pytest

from app.services import neer_relay

from .test_runner import H, SITE, _pair, client  # noqa: F401  (fixture)

KEY = "neer_test_key_123"


class _Resp(io.BytesIO):
    def __init__(self, body: bytes, status: int = 200, ctype: str = "application/json"):
        super().__init__(body)
        self.status = status
        self.headers = {"Content-Type": ctype}

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture()
def fake_neer(monkeypatch):
    seen: list[urllib.request.Request] = []

    def open_(req, timeout=None):
        seen.append(req)
        if req.full_url.endswith("/uploads"):
            return _Resp(json.dumps({"upload": "u1", "parts": [{"number": 1, "url": "https://store.example/part1?sig=abc"}]}).encode())
        return _Resp(b'{"id":"me"}')

    monkeypatch.setattr(neer_relay._opener, "open", open_)
    neer_relay._upload_urls.clear()
    return seen


def test_relay_needs_a_paired_site(client, fake_neer):
    r = client.get("/api/runner/neer/me", headers={**H, "Origin": SITE, "X-NEER-Key": KEY})
    assert r.status_code in (401, 403)
    assert fake_neer == []


def test_relay_passes_the_key_on_and_keeps_nothing(client, fake_neer, tmp_path):
    token = _pair(client)
    hdr = {**H, "Origin": SITE, "X-Runner-Token": token, "X-NEER-Key": KEY}
    r = client.get("/api/runner/neer/me", headers=hdr)
    assert r.status_code == 200 and r.json() == {"id": "me"}
    req = fake_neer[-1]
    assert req.full_url == "https://api.neer.ai/v1/me"
    assert req.get_header("Authorization") == f"Bearer {KEY}"
    # Climbing out of the API is cut off.
    client.get("/api/runner/neer/../../etc/passwd", headers=hdr)
    assert all(q.full_url.startswith("https://api.neer.ai/v1/") for q in fake_neer)
    # The key is in no module state and no file the Runner wrote.
    assert KEY not in repr(vars(neer_relay))
    for f in tmp_path.rglob("*"):
        if f.is_file():
            assert KEY.encode() not in f.read_bytes()


def test_no_key_no_request(client, fake_neer):
    token = _pair(client)
    r = client.get("/api/runner/neer/me", headers={**H, "Origin": SITE, "X-Runner-Token": token})
    assert r.status_code == 401
    assert fake_neer == []


def test_parts_go_only_to_addresses_neer_gave(client, fake_neer, monkeypatch):
    token = _pair(client)
    hdr = {**H, "Origin": SITE, "X-Runner-Token": token}
    sent: list[tuple[str, str]] = []

    class Conn:
        def __init__(self, host, port, timeout=None):
            self.host = host

        def request(self, method, path, body=None, headers=None):
            sent.append((self.host, path))
            assert headers and "Content-Type" not in headers and "Authorization" not in headers

        def getresponse(self):
            class R:
                status = 200

                def read(self):
                    return b""

                def getheader(self, k):
                    return '"etag-1"' if k == "ETag" else None

            return R()

        def close(self):
            pass

    monkeypatch.setattr(neer_relay.http.client, "HTTPSConnection", Conn)
    url = "https://store.example/part1?sig=abc"
    assert client.put("/api/runner/neer-part", params={"url": url}, content=b"x", headers=hdr).status_code == 403
    client.post("/api/runner/neer/uploads", json={"name": "model.zip", "size": 1}, headers={**hdr, "X-NEER-Key": KEY})
    r = client.put("/api/runner/neer-part", params={"url": url}, content=b"x", headers=hdr)
    assert r.status_code == 200 and r.json() == {"etag": '"etag-1"'}
    assert sent == [("store.example", "/part1?sig=abc")]
    assert client.put("/api/runner/neer-part", params={"url": "https://elsewhere.example/x"}, content=b"x", headers=hdr).status_code == 403


def test_download_redirect_drops_the_key(monkeypatch):
    got: list[urllib.request.Request] = []

    def open_(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 302, "Found", {"Location": "https://files.example/out?sig=1"}, io.BytesIO(b""))

    def urlopen(req, timeout=None):
        got.append(req)
        return _Resp(b"OUT", ctype="application/octet-stream")

    monkeypatch.setattr(neer_relay._opener, "open", open_)
    monkeypatch.setattr(neer_relay.urllib.request, "urlopen", urlopen)
    status, data, _ = neer_relay.forward("GET", "simulations/s1/files/f1", "", KEY, None)
    assert (status, data) == (200, b"OUT")
    assert got[0].full_url == "https://files.example/out?sig=1" and got[0].get_header("Authorization") is None
