import asyncio
import importlib
import json
import sys
import time
import types
from pathlib import Path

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

        fastapi.APIRouter = APIRouter
        fastapi.Depends = lambda dep: dep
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
    sys.path.insert(0, str(repo_root := REPO_ROOT))

liam_calls = importlib.import_module("server.liam_calls")


def test_start_talking_avatar_missing_config_returns_503(monkeypatch, tmp_path):
    monkeypatch.setenv("UC3_TALKING_AVATAR_CONFIG_PATH", str(tmp_path / "missing.json"))
    with pytest.raises(liam_calls.HTTPException) as exc_info:
        asyncio.run(liam_calls.start_talking_avatar_sessions({"allowedEmails": []}))
    assert exc_info.value.status_code == 503


def test_start_talking_avatar_dual_key_selective_and_ticket_verify(monkeypatch, tmp_path):
    cfg_path = tmp_path / "talking-avatar.json"
    cfg_path.write_text(
        json.dumps(
            {
                "maxSessionLength": 300,
                "sampleRate": 24000,
                "liam": {"apiKey": "tav_liam_secret", "avatarId": "ava19"},
                "sarah": {"apiKey": "tav_sarah_secret", "avatarId": "ava7"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_TALKING_AVATAR_CONFIG_PATH", str(cfg_path))
    monkeypatch.setenv("UC3_TALKING_AVATAR_PUBLIC_WS_BASE", "wss://api.example.org")

    res_liam = asyncio.run(
        liam_calls.start_talking_avatar_sessions(
            {"allowedEmails": []},
            liam_calls.AvatarStartRequest(characters=["liam"]),
        )
    )
    assert res_liam.status_code == 200
    assert res_liam.body["maxSessionLength"] == 300
    liam_entry = res_liam.body["sessions"]["liam"]
    assert res_liam.body["sessions"]["sarah"] is None
    assert liam_entry["avatarId"] == "ava19"
    assert liam_entry["sampleRate"] == 24000
    assert liam_entry["wsUrl"].startswith("wss://api.example.org/uc3/talking-avatar/ws/liam?ticket=")
    assert "tav_liam_secret" not in liam_entry["wsUrl"]

    ticket = liam_entry["wsUrl"].split("ticket=", 1)[1]
    cfg = liam_calls._load_talking_avatar_config()
    claims = liam_calls._verify_talking_avatar_ticket(ticket, "liam", cfg["signingKey"])
    assert claims is not None
    assert claims["a"] == "ava19"
    assert liam_calls._verify_talking_avatar_ticket(ticket, "sarah", cfg["signingKey"]) is None
    assert liam_calls._verify_talking_avatar_ticket(ticket + "tamper", "liam", cfg["signingKey"]) is None

    # Expired ticket rejected
    expired_ticket = liam_calls._mint_talking_avatar_ticket(
        "liam", "ava19", 300, cfg["signingKey"], ttl_seconds=-10
    )
    assert liam_calls._verify_talking_avatar_ticket(expired_ticket, "liam", cfg["signingKey"]) is None

    # Selective sarah start
    res_sarah = asyncio.run(
        liam_calls.start_talking_avatar_sessions(
            {"allowedEmails": []},
            liam_calls.AvatarStartRequest(characters=["sarah"]),
        )
    )
    assert res_sarah.status_code == 200
    assert res_sarah.body["sessions"]["liam"] is None
    assert res_sarah.body["sessions"]["sarah"]["avatarId"] == "ava7"


def test_start_talking_avatar_unconfigured_slot_and_invalid_sample_rate(monkeypatch, tmp_path):
    cfg_path = tmp_path / "talking-avatar.json"
    cfg_path.write_text(
        json.dumps(
            {
                "liam": {"apiKey": "tav_liam", "avatarId": "ava19"},
                "sarah": None,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC3_TALKING_AVATAR_CONFIG_PATH", str(cfg_path))

    with pytest.raises(liam_calls.HTTPException) as exc_info:
        asyncio.run(
            liam_calls.start_talking_avatar_sessions(
                {"allowedEmails": []},
                liam_calls.AvatarStartRequest(characters=["sarah"]),
            )
        )
    assert exc_info.value.status_code == 503

    cfg_path.write_text(
        json.dumps(
            {
                "sampleRate": 44100,
                "liam": {"apiKey": "tav_liam", "avatarId": "ava19"},
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(liam_calls.HTTPException) as exc_rate:
        asyncio.run(liam_calls.start_talking_avatar_sessions({"allowedEmails": []}))
    assert exc_rate.value.status_code == 503
