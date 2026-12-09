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


def test_start_tavus_missing_config_returns_503(monkeypatch, tmp_path):
    monkeypatch.setenv("UC3_TAVUS_CONFIG_PATH", str(tmp_path / "missing.json"))
    with pytest.raises(liam_calls.HTTPException) as exc_info:
        asyncio.run(liam_calls.start_tavus_sessions({"allowedEmails": []}))
    assert exc_info.value.status_code == 503


def test_start_tavus_single_key_sarah_null_defaults(monkeypatch, tmp_path):
    cfg_path = tmp_path / "tavus.json"
    cfg_path.write_text(
        json.dumps(
            {
                "liam": {"apiKey": "key-liam", "replicaId": "rep-liam"},
                "sarah": None,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_TAVUS_CONFIG_PATH", str(cfg_path))

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((str(request.url), request.headers.get("x-api-key"), json.loads(request.content)))
        return httpx.Response(
            200,
            json={
                "conversation_id": "conv-liam-1",
                "conversation_url": "https://tavus.daily.co/conv-liam-1",
            },
        )

    _patch_async_client(monkeypatch, handler)
    res = asyncio.run(liam_calls.start_tavus_sessions({"allowedEmails": []}))
    assert res.status_code == 200
    assert res.body["maxCallDuration"] == 300
    assert res.body["sessions"]["liam"] == {
        "conversationId": "conv-liam-1",
        "conversationUrl": "https://tavus.daily.co/conv-liam-1",
    }
    assert res.body["sessions"]["sarah"] is None
    assert res.body["errors"] == {}
    assert len(seen) == 1
    url, api_key, payload = seen[0]
    assert url == "https://tavusapi.com/v2/conversations"
    assert api_key == "key-liam"
    assert payload["persona_id"] == "pipecat0"
    assert payload["properties"] == {
        "max_call_duration": 300,
        "participant_left_timeout": 5,
        "participant_absent_timeout": 30,
    }


def test_start_tavus_selective_characters(monkeypatch, tmp_path):
    cfg_path = tmp_path / "tavus.json"
    cfg_path.write_text(
        json.dumps(
            {
                "liam": {"apiKey": "key-a", "replicaId": "rep-a"},
                "sarah": {"apiKey": "key-b", "replicaId": "rep-b"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_TAVUS_CONFIG_PATH", str(cfg_path))

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        key = request.headers.get("x-api-key")
        seen.append(key)
        suffix = "liam" if key == "key-a" else "sarah"
        return httpx.Response(
            200,
            json={
                "conversation_id": f"conv-{suffix}",
                "conversation_url": f"https://tavus.daily.co/{suffix}",
            },
        )

    _patch_async_client(monkeypatch, handler)
    res_liam = asyncio.run(
        liam_calls.start_tavus_sessions(
            {"allowedEmails": []},
            liam_calls.AvatarStartRequest(characters=["liam"]),
        )
    )
    assert res_liam.status_code == 200
    assert seen == ["key-a"]
    assert res_liam.body["sessions"]["liam"]["conversationId"] == "conv-liam"
    assert res_liam.body["sessions"]["sarah"] is None

    res_sarah = asyncio.run(
        liam_calls.start_tavus_sessions(
            {"allowedEmails": []},
            liam_calls.AvatarStartRequest(characters=["sarah"]),
        )
    )
    assert res_sarah.status_code == 200
    assert seen == ["key-a", "key-b"]
    assert res_sarah.body["sessions"]["liam"] is None
    assert res_sarah.body["sessions"]["sarah"]["conversationId"] == "conv-sarah"


def test_start_tavus_dual_key_custom_duration(monkeypatch, tmp_path):
    cfg_path = tmp_path / "tavus.json"
    cfg_path.write_text(
        json.dumps(
            {
                "maxCallDuration": 60,
                "liam": {"apiKey": "key-a", "replicaId": "rep-a", "personaId": "pal-a"},
                "sarah": {"apiKey": "key-b", "replicaId": "rep-b", "personaId": "pal-b"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_TAVUS_CONFIG_PATH", str(cfg_path))

    calls_by_key = {}

    def handler(request: httpx.Request) -> httpx.Response:
        key = request.headers.get("x-api-key")
        body = json.loads(request.content)
        calls_by_key[key] = body
        suffix = "liam" if key == "key-a" else "sarah"
        return httpx.Response(
            200,
            json={
                "conversation_id": f"conv-{suffix}",
                "conversation_url": f"https://tavus.daily.co/{suffix}",
            },
        )

    _patch_async_client(monkeypatch, handler)
    res = asyncio.run(liam_calls.start_tavus_sessions({"allowedEmails": []}))
    assert res.status_code == 200
    assert res.body["maxCallDuration"] == 60
    assert res.body["sessions"]["liam"]["conversationId"] == "conv-liam"
    assert res.body["sessions"]["sarah"]["conversationId"] == "conv-sarah"
    assert calls_by_key["key-a"]["persona_id"] == "pal-a"
    assert calls_by_key["key-b"]["persona_id"] == "pal-b"
    assert calls_by_key["key-a"]["properties"]["max_call_duration"] == 60
    assert calls_by_key["key-b"]["properties"]["max_call_duration"] == 60


def test_start_tavus_partial_and_total_failure(monkeypatch, tmp_path):
    cfg_path = tmp_path / "tavus.json"
    cfg_path.write_text(
        json.dumps(
            {
                "liam": {"apiKey": "key-a", "replicaId": "rep-a"},
                "sarah": {"apiKey": "key-b", "replicaId": "rep-b"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_TAVUS_CONFIG_PATH", str(cfg_path))

    def partial_handler(request: httpx.Request) -> httpx.Response:
        if request.headers.get("x-api-key") == "key-a":
            return httpx.Response(
                200,
                json={"conversation_id": "conv-a", "conversation_url": "https://tavus.daily.co/a"},
            )
        return httpx.Response(429, json={"error": "rate limited"})

    _patch_async_client(monkeypatch, partial_handler)
    res = asyncio.run(liam_calls.start_tavus_sessions({"allowedEmails": []}))
    assert res.status_code == 200
    assert res.body["sessions"]["liam"]["conversationId"] == "conv-a"
    assert res.body["sessions"]["sarah"] is None
    assert res.body["errors"] == {"sarah": "failed"}

    def total_fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "upstream down"})

    _patch_async_client(monkeypatch, total_fail_handler)
    with pytest.raises(liam_calls.HTTPException) as exc_info:
        asyncio.run(liam_calls.start_tavus_sessions({"allowedEmails": []}))
    assert exc_info.value.status_code == 502


def test_end_tavus_idempotent_dedup_and_isolated_errors(monkeypatch, tmp_path):
    cfg_path = tmp_path / "tavus.json"
    cfg_path.write_text(
        json.dumps(
            {
                "liam": {"apiKey": "key-a", "replicaId": "rep-a"},
                "sarah": {"apiKey": "key-b", "replicaId": "rep-b"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_TAVUS_CONFIG_PATH", str(cfg_path))

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((str(request.url), request.headers.get("x-api-key")))
        if "conv-1" in str(request.url):
            return httpx.Response(200, json={})
        if "conv-2" in str(request.url):
            return httpx.Response(404, json={"error": "not found"})
        if "conv-3" in str(request.url):
            return httpx.Response(400, json={"error": "Conversation already ended"})
        return httpx.Response(500, json={"error": "boom"})

    _patch_async_client(monkeypatch, handler)
    req = liam_calls.TavusEndRequest(
        sessions=[
            {"character": "liam", "conversationId": "conv-1"},
            {"character": "liam", "conversationId": "conv-1"},  # duplicate
            {"character": "sarah", "conversationId": "conv-2"},
            {"character": "liam", "conversationId": "conv-3"},
            {"character": "sarah", "conversationId": "conv-4"},
        ]
    )
    res = asyncio.run(liam_calls.end_tavus_sessions(req, {"allowedEmails": []}))
    assert res.status_code == 200
    assert len(seen) == 4
    assert seen[0] == ("https://tavusapi.com/v2/conversations/conv-1/end", "key-a")
    assert seen[1] == ("https://tavusapi.com/v2/conversations/conv-2/end", "key-b")
    assert res.body["results"] == [
        {"character": "liam", "conversationId": "conv-1", "status": "ended"},
        {"character": "sarah", "conversationId": "conv-2", "status": "already_ended"},
        {"character": "liam", "conversationId": "conv-3", "status": "already_ended"},
        {"character": "sarah", "conversationId": "conv-4", "status": "failed"},
    ]


def test_existing_create_call_remains_intact(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == liam_calls._webhook
        assert request.headers.get("X-Call-Key") == "secret-call-key"
        return httpx.Response(
            200,
            json={
                "callId": "11111111-2222-3333-4444-555555555555",
                "joinUrl": "wss://voice.ultravox.ai/calls/abc",
            },
        )

    _patch_async_client(monkeypatch, handler)
    lead = liam_calls.Lead(enquiry="Looking for 55XS4P window display")
    res = asyncio.run(liam_calls.create_call(lead, "secret-call-key"))
    assert res.status_code == 201
    assert res.body == {
        "callId": "11111111-2222-3333-4444-555555555555",
        "joinUrl": "wss://voice.ultravox.ai/calls/abc",
    }
