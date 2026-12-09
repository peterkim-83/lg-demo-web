import asyncio
import importlib
import json
import sys
import types
from pathlib import Path

import httpx
import pytest


def _install_stubs():
    """Stub FastAPI, firebase_admin, and fetchdoc when running outside OCI."""
    if "fastapi" not in sys.modules:
        fastapi = types.ModuleType("fastapi")

        class HTTPException(Exception):
            def __init__(self, status_code, detail=None, headers=None):
                super().__init__(detail)
                self.status_code = status_code
                self.detail = detail
                self.headers = headers

        class APIRouter:
            def post(self, _path):
                return lambda fn: fn

        def Depends(dep):
            return dep

        fastapi.APIRouter = APIRouter
        fastapi.Depends = Depends
        fastapi.HTTPException = HTTPException

        responses = types.ModuleType("fastapi.responses")

        class JSONResponse:
            def __init__(self, content, status_code=200, headers=None):
                self.body = content
                self.status_code = status_code
                self.headers = headers or {}

        responses.JSONResponse = JSONResponse
        fastapi.responses = responses
        sys.modules["fastapi"] = fastapi
        sys.modules["fastapi.responses"] = responses

    if "firebase_admin" not in sys.modules:
        firebase_admin = types.ModuleType("firebase_admin")
        firebase_admin.get_app = lambda name=None: object()
        firebase_admin.initialize_app = lambda *args, **kwargs: object()
        auth_mod = types.ModuleType("firebase_admin.auth")
        auth_mod.InvalidIdTokenError = type("InvalidIdTokenError", (Exception,), {})
        auth_mod.RevokedIdTokenError = type("RevokedIdTokenError", (Exception,), {})
        auth_mod.UserDisabledError = type("UserDisabledError", (Exception,), {})
        auth_mod.verify_id_token = lambda *args, **kwargs: {}
        cred_mod = types.ModuleType("firebase_admin.credentials")
        cred_mod.Certificate = lambda path: path
        firebase_admin.auth = auth_mod
        firebase_admin.credentials = cred_mod
        sys.modules["firebase_admin"] = firebase_admin
        sys.modules["firebase_admin.auth"] = auth_mod
        sys.modules["firebase_admin.credentials"] = cred_mod

    if "fetchdoc.browser_admin_routes" not in sys.modules:
        fetchdoc = types.ModuleType("fetchdoc")
        routes = types.ModuleType("fetchdoc.browser_admin_routes")
        routes.extract_fetchdoc_browser_admin_bearer_token = lambda: "stub-token"
        fetchdoc.browser_admin_routes = routes
        sys.modules["fetchdoc"] = fetchdoc
        sys.modules["fetchdoc.browser_admin_routes"] = routes


_install_stubs()
REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

liam_calls = importlib.import_module("server.liam_calls")
_REAL_ASYNC_CLIENT = httpx.AsyncClient


def _patch_async_client(monkeypatch, handler):
    def factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return _REAL_ASYNC_CLIENT(*args, **kwargs)

    monkeypatch.setattr(liam_calls.httpx, "AsyncClient", factory)


def test_start_simli_missing_config_returns_503(monkeypatch, tmp_path):
    monkeypatch.setenv("UC3_SIMLI_CONFIG_PATH", str(tmp_path / "missing.json"))
    with pytest.raises(liam_calls.HTTPException) as exc_info:
        asyncio.run(liam_calls.start_simli_sessions({"allowedEmails": []}))
    assert exc_info.value.status_code == 503


def test_start_simli_shared_key_liam_only_defaults(monkeypatch, tmp_path):
    cfg_path = tmp_path / "simli.json"
    cfg_path.write_text(
        json.dumps(
            {
                "apiKey": "simli-shared-key",
                "liam": {"faceId": "face-liam-1"},
                "sarah": None,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_SIMLI_CONFIG_PATH", str(cfg_path))

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(
            (
                str(request.url),
                request.headers.get("x-simli-api-key"),
                json.loads(request.content),
            )
        )
        return httpx.Response(200, json={"session_token": "tok-liam-1", "warnings": []})

    _patch_async_client(monkeypatch, handler)
    res = asyncio.run(liam_calls.start_simli_sessions({"allowedEmails": []}))
    assert res.status_code == 200
    assert res.body["maxSessionLength"] == 300
    assert res.body["sessions"]["liam"] == {
        "sessionToken": "tok-liam-1",
        "faceId": "face-liam-1",
    }
    assert res.body["sessions"]["sarah"] is None
    assert res.body["errors"] == {}
    assert len(seen) == 1
    url, api_key, payload = seen[0]
    assert url == "https://api.simli.ai/compose/token"
    assert api_key == "simli-shared-key"
    assert payload == {
        "faceId": "face-liam-1",
        "handleSilence": True,
        "maxSessionLength": 300,
        "maxIdleTime": 300,
    }


def test_start_simli_selective_characters_and_missing_slot(monkeypatch, tmp_path):
    cfg_path = tmp_path / "simli.json"
    cfg_path.write_text(
        json.dumps(
            {
                "liam": {"apiKey": "key-a", "faceId": "face-a"},
                "sarah": {"apiKey": "key-b", "faceId": "face-b"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_SIMLI_CONFIG_PATH", str(cfg_path))

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        key = request.headers.get("x-simli-api-key")
        seen.append(key)
        suffix = "liam" if key == "key-a" else "sarah"
        return httpx.Response(200, json={"session_token": f"tok-{suffix}"})

    _patch_async_client(monkeypatch, handler)
    res_liam = asyncio.run(
        liam_calls.start_simli_sessions(
            {"allowedEmails": []},
            liam_calls.AvatarStartRequest(characters=["liam"]),
        )
    )
    assert res_liam.status_code == 200
    assert seen == ["key-a"]
    assert res_liam.body["sessions"]["liam"]["sessionToken"] == "tok-liam"
    assert res_liam.body["sessions"]["sarah"] is None

    res_sarah = asyncio.run(
        liam_calls.start_simli_sessions(
            {"allowedEmails": []},
            liam_calls.AvatarStartRequest(characters=["sarah"]),
        )
    )
    assert res_sarah.status_code == 200
    assert seen == ["key-a", "key-b"]
    assert res_sarah.body["sessions"]["liam"] is None
    assert res_sarah.body["sessions"]["sarah"]["sessionToken"] == "tok-sarah"

    # Unconfigured requested slot returns 503
    cfg_path.write_text(
        json.dumps({"liam": {"apiKey": "key-a", "faceId": "face-a"}, "sarah": None}),
        encoding="utf-8",
    )
    with pytest.raises(liam_calls.HTTPException) as exc_info:
        asyncio.run(
            liam_calls.start_simli_sessions(
                {"allowedEmails": []},
                liam_calls.AvatarStartRequest(characters=["sarah"]),
            )
        )
    assert exc_info.value.status_code == 503


def test_start_simli_dual_key_custom_timeouts(monkeypatch, tmp_path):
    cfg_path = tmp_path / "simli.json"
    cfg_path.write_text(
        json.dumps(
            {
                "maxSessionLength": 120,
                "maxIdleTime": 45,
                "liam": {"apiKey": "key-a", "faceId": "face-a", "handleSilence": True},
                "sarah": {"apiKey": "key-b", "faceId": "face-b", "handleSilence": False},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_SIMLI_CONFIG_PATH", str(cfg_path))

    calls_by_key = {}

    def handler(request: httpx.Request) -> httpx.Response:
        key = request.headers.get("x-simli-api-key")
        body = json.loads(request.content)
        calls_by_key[key] = body
        suffix = "liam" if key == "key-a" else "sarah"
        return httpx.Response(200, json={"session_token": f"tok-{suffix}"})

    _patch_async_client(monkeypatch, handler)
    res = asyncio.run(liam_calls.start_simli_sessions({"allowedEmails": []}))
    assert res.status_code == 200
    assert res.body["maxSessionLength"] == 120
    assert res.body["sessions"]["liam"]["sessionToken"] == "tok-liam"
    assert res.body["sessions"]["sarah"]["sessionToken"] == "tok-sarah"
    assert calls_by_key["key-a"] == {
        "faceId": "face-a",
        "handleSilence": True,
        "maxSessionLength": 120,
        "maxIdleTime": 45,
    }
    assert calls_by_key["key-b"] == {
        "faceId": "face-b",
        "handleSilence": False,
        "maxSessionLength": 120,
        "maxIdleTime": 45,
    }


def test_start_simli_partial_and_total_failure(monkeypatch, tmp_path):
    cfg_path = tmp_path / "simli.json"
    cfg_path.write_text(
        json.dumps(
            {
                "apiKey": "key-shared",
                "liam": {"faceId": "face-a"},
                "sarah": {"faceId": "face-b"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_SIMLI_CONFIG_PATH", str(cfg_path))

    def partial_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if body["faceId"] == "face-a":
            return httpx.Response(200, json={"session_token": "tok-a"})
        return httpx.Response(429, json={"error": "rate limited"})

    _patch_async_client(monkeypatch, partial_handler)
    res = asyncio.run(liam_calls.start_simli_sessions({"allowedEmails": []}))
    assert res.status_code == 200
    assert res.body["sessions"]["liam"]["sessionToken"] == "tok-a"
    assert res.body["sessions"]["sarah"] is None
    assert res.body["errors"] == {"sarah": "failed"}

    def total_fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "upstream down"})

    _patch_async_client(monkeypatch, total_fail_handler)
    with pytest.raises(liam_calls.HTTPException) as exc_info:
        asyncio.run(liam_calls.start_simli_sessions({"allowedEmails": []}))
    assert exc_info.value.status_code == 502
